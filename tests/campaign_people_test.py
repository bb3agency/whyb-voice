"""D-1373: an account that rings businesses and the public carries the health and danger rules on
its campaigns to the public, and only on those.

No model is asked: each test hands the reading an answer a model can give.
"""

from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents.business_fit import PUBLIC_RAILS, UNKNOWN, business_fit
from apps.api.agents.call_rules import sensitive_rules
from apps.api.campaigns import people_read, workspace
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers import campaign_people, campaign_script, script_heal
from apps.workers.script_context import holder_context
from sqlalchemy import text
from tests.ai_writing_audit_2026_12_30_test import _written_for_the_public
from tests.business_copy_test import copy_dict
from tests.first_run_reading_test import _described
from tests.first_run_test import _client

TO_PATIENTS = "Call our partner clinics' patients who missed a visit and find them a new day."


async def _seller(monkeypatch: pytest.MonkeyPatch) -> tuple[UUID, UUID]:
    """An account read as ringing clinic owners, in a trade with health and danger rules, and the
    campaign its description gave it."""
    tenant, headers, _ = await _described(monkeypatch)
    raw = {**copy_dict(), "sensitive": ["urgent_danger", "health_advice"]}
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO business_copies (id, tenant_id, generated, language) "
                "VALUES (:id, :t, CAST(:g AS jsonb), 'en-IN') ON CONFLICT (tenant_id) "
                "DO UPDATE SET generated = excluded.generated"
            ),
            {"id": uuid7(), "t": tenant, "g": json.dumps(raw)},
        )
        campaign = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        await session.execute(text("UPDATE campaigns SET script_proposal = NULL"))
    return tenant, campaign


def _answers(monkeypatch: pytest.MonkeyPatch, kind: str | None) -> list[str]:
    """The model names `kind`, or cannot answer for None. What it was asked is returned."""
    asked: list[str] = []

    async def ask(request: str, instruction: str, **kwargs: Any) -> Any:
        assert instruction == campaign_people.INSTRUCTION
        asked.append(request)
        if kind is None:
            raise ProblemError.business_rule("assist_unavailable", "No model answered.")
        return SimpleNamespace(value=kwargs["parse"]({"people_kind": kind}))

    async def meter(*_a: Any) -> None:
        return None

    monkeypatch.setattr(campaign_people, "ask_json", ask)
    monkeypatch.setattr("apps.workers.script_writer.meter", meter)
    return asked


async def _task(tenant: UUID, campaign: UUID, words: str) -> None:
    async with tenant_session(tenant) as session:
        await workspace.save_main_task(session, campaign, words)


async def _rails(tenant: UUID, campaign: UUID) -> frozenset[str]:
    context = await holder_context(tenant, "campaign", campaign)
    return PUBLIC_RAILS & (context.brief.fit.sensitive or frozenset())


async def test_the_campaign_its_description_gave_it_is_read_already(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, campaign = await _seller(monkeypatch)
    asked = _answers(monkeypatch, "public")
    assert await _rails(tenant, campaign) == frozenset()
    assert asked == []


@pytest.mark.parametrize(
    ("kind", "carried"),
    [
        ("public", PUBLIC_RAILS),
        ("both", PUBLIC_RAILS),
        ("other_businesses", frozenset()),
        ("unknown", frozenset()),
    ],
)
async def test_a_campaign_carries_the_rules_of_the_people_it_rings(
    monkeypatch: pytest.MonkeyPatch, kind: str, carried: frozenset[str]
) -> None:
    """FAILS IF: an account that sells to clinics rings patients with no health or danger rule."""
    tenant, campaign = await _seller(monkeypatch)
    asked = _answers(monkeypatch, kind)
    await _task(tenant, campaign, TO_PATIENTS)
    assert await _rails(tenant, campaign) == carried
    assert await _rails(tenant, campaign) == carried
    assert len(asked) == 1 and TO_PATIENTS in asked[0]
    # New words are read again.
    await _task(tenant, campaign, f"{TO_PATIENTS} Ask how they are.")
    await _rails(tenant, campaign)
    assert len(asked) == 2


async def test_a_campaign_nobody_could_read_keeps_the_rules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, campaign = await _seller(monkeypatch)
    asked = _answers(monkeypatch, None)
    await _task(tenant, campaign, TO_PATIENTS)
    assert await _rails(tenant, campaign) == PUBLIC_RAILS
    # Asked again the next time its script is written.
    await _rails(tenant, campaign)
    assert len(asked) == 2


async def test_a_pass_nobody_asked_for_reads_nothing_while_pip_is_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, campaign = await _seller(monkeypatch)
    asked = _answers(monkeypatch, "public")

    async def shut(*_a: Any, **_k: Any) -> bool:
        return False

    monkeypatch.setattr(campaign_people, "account_content_may_reach_models", shut)
    await _task(tenant, campaign, TO_PATIENTS)
    await campaign_people.read_campaign_people(tenant, campaign, asked=False)
    assert asked == []
    await campaign_people.read_campaign_people(tenant, campaign, asked=True)
    assert len(asked) == 1


async def test_a_script_written_before_gets_the_rules_and_keeps_them(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: the saved script of a campaign to the public waits for its next rewrite, or a
    rewrite that ends in a warning takes the rules out again."""
    tenant, campaign = await _seller(monkeypatch)
    _answers(monkeypatch, "public")
    await _task(tenant, campaign, TO_PATIENTS)
    written = _written_for_the_public()
    plain = written.model_copy(
        update={"identity": "You are Asha.", "opening_line": "Hello, is now a good time?"}
    )
    async with tenant_session(tenant) as session:
        await workspace.save_script(session, campaign, plain, author="pip_draft", reason="first")
        await session.execute(
            text(
                "UPDATE campaigns SET script_heal_state = 'queued', script_heal_inputs = NULL, "
                "script_heal_at = now() - interval '1 hour'"
            )
        )
        fit = await business_fit(session, tenant)
    monkeypatch.setattr(script_heal, "heal_findings", lambda *_a: [])

    async def pip_on(*_a: Any, **_k: Any) -> bool:
        return True

    monkeypatch.setattr(campaign_people, "account_content_may_reach_models", pip_on)

    async def no_rewrite(*_a: Any) -> bool:
        return False

    monkeypatch.setattr(script_heal, "_rewrite_wanted", no_rewrite)
    outcome = await script_heal.repair_holder_script(
        {}, {"tenant_id": str(tenant), "campaign_id": str(campaign)}
    )
    assert outcome == "repaired"
    async with tenant_session(tenant) as session:
        mended = (await workspace.read_workspace(session, campaign)).script
        assert mended is not None
        for rule in sensitive_rules(fit.sensitive, connects=False):
            assert rule.in_call in mended.identity
        asked = await workspace.request_proposal(
            session,
            tenant_id=tenant,
            campaign_id=campaign,
            requested_by=None,
            ask={"rewrite": "rules"},
        )
        holder = campaign_script._campaign(tenant, campaign, asked.id)
        await campaign_script._rails_put_right(session, holder)
        assert (await workspace.read_workspace(session, campaign)).script == mended


async def test_whom_it_rings_is_asked_only_where_it_decides_something() -> None:
    rails = replace(UNKNOWN, sensitive=PUBLIC_RAILS)
    assert not people_read.asks_whom(rails)
    assert not people_read.asks_whom(replace(UNKNOWN, calls_the_public=False))
    assert not people_read.asks_whom(
        replace(UNKNOWN, calls_the_public=False, sensitive=frozenset({"legal_advice"}))
    )
    assert people_read.asks_whom(replace(rails, calls_the_public=False))


async def test_a_campaign_with_no_words_or_none_at_all_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, campaign = await _seller(monkeypatch)
    asked = _answers(monkeypatch, "public")
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE campaigns SET main_task = NULL, goal = NULL, purpose = NULL")
        )
    await campaign_people.read_campaign_people(tenant, campaign, asked=True)
    await campaign_people.read_campaign_people(tenant, uuid7(), asked=True)
    assert asked == []
    async with tenant_session(tenant) as session:
        fit = await business_fit(session, tenant)
        for each in (campaign, uuid7()):
            assert not (await people_read.fit_for_campaign(session, fit, each)).rings_the_public


def test_an_answer_that_is_no_kind_is_no_answer() -> None:
    assert campaign_people.parsed({"people_kind": "patients"}) is None
    assert campaign_people.parsed({"people_kind": "both"}) == "both"
