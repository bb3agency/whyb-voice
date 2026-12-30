"""An AI pass cut off when its worker stopped is finished by arq's retry of the same job.

arq runs a job again after `CancelledError`, or once the lease of a worker that died lapses, with
`job_try` one higher. The pass had left its row "running", which a first delivery may never take
(two would run at once), and with the retry refused as well the screen went on saying it was being
written until the row went stale, and an answer nobody had to ask for again never came.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

import pytest
from apps.api.agents import lead_fields
from apps.api.db.session import tenant_session
from apps.workers import business_outcomes_draft, first_run, lead_fields_draft
from apps.workers import caller_help as passer
from apps.workers.extraction import AssistCapability
from apps.workers.script_assist import JsonAnswer
from sqlalchemy import text
from tests import business_outcomes_test as outcomes
from tests import caller_help_test as helps
from tests import first_run_test as brief
from tests import lead_fields_test as fields
from tests.api_security_test import _make_tenant
from tests.caller_help_test import _priced as _priced  # every test here meters that model

Job = Callable[[dict[str, Any], dict[str, Any]], Awaitable[str]]


async def _cut_off(*_a: Any, **_k: Any) -> Any:
    raise asyncio.CancelledError


async def _cut_off_then_retried(
    monkeypatch: pytest.MonkeyPatch, module: Any, asks: str, job: Job, payload: dict[str, Any]
) -> str:
    """Cancel `job` inside its one outside request, then run it as arq does next."""
    answers = getattr(module, asks)
    monkeypatch.setattr(module, asks, _cut_off)
    with pytest.raises(asyncio.CancelledError):
        await job({"job_try": 1}, payload)
    monkeypatch.setattr(module, asks, answers)
    assert await job({"job_try": 1}, payload) == "not_queued", "a second delivery ran beside it"
    return await job({"job_try": 2}, payload)


async def test_the_caller_help_judgement(monkeypatch: pytest.MonkeyPatch) -> None:
    model = helps._setup(monkeypatch, trial=True)
    tenant_id, slug, token, agent_id = await helps._agent()
    await helps._save(tenant_id, agent_id, helps.RECEPTIONIST)
    payload = {"tenant_id": str(tenant_id), "agent_id": str(agent_id)}
    ended = await _cut_off_then_retried(
        monkeypatch, passer, "ask_json", passer.judge_caller_help, payload
    )
    assert ended == "stored" and len(model.calls) == 1
    body = (await helps._http("GET", f"/v1/agents/{agent_id}/caller-help", token, slug)).json()
    assert body["state"] == "done"


async def test_the_call_outcomes_draft(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(business_outcomes_draft, "ask_json", outcomes._Model())
    outcomes._trial(monkeypatch, False)
    tenant_id, _slug, _token = await _make_tenant()
    job = await outcomes._job_of(tenant_id)
    await outcomes._queue(tenant_id, job)
    ended = await _cut_off_then_retried(
        monkeypatch,
        business_outcomes_draft,
        "ask_json",
        business_outcomes_draft.draft_business_outcomes,
        {"tenant_id": str(tenant_id), "kind": job.kind, "job_id": str(job.id)},
    )
    assert ended == "stored"
    assert (await outcomes._job_row(tenant_id, job))[1] == "done"


async def test_the_lead_details_draft(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _ = await fields._tenant("custom")
    async with tenant_session(tenant_id) as session:
        await lead_fields.request_draft(session, tenant_id=tenant_id, requested_by=None)

    async def drafted(_description: str, _leg: object, **_kw: object) -> Any:
        return JsonAnswer(
            value=list(fields.DRAFTED),
            capability=AssistCapability(available=True, provider="sarvam"),
            model="sarvam-105b",
        )

    monkeypatch.setattr(lead_fields_draft, "_draft", drafted)
    ended = await _cut_off_then_retried(
        monkeypatch,
        lead_fields_draft,
        "_draft",
        lead_fields_draft.draft_lead_fields,
        {"tenant_id": str(tenant_id)},
    )
    assert ended == "done"
    async with tenant_session(tenant_id) as session:
        draft = await lead_fields.read_draft(session, tenant_id=tenant_id)
    assert draft is not None and draft.status == "done"


async def test_a_spoken_brief(monkeypatch: pytest.MonkeyPatch, s3: Any) -> None:
    tenant_id = await brief._tenant()
    recording_id, key = await brief._posted_clip(tenant_id)

    async def heard(_data: bytes, _type: str, *, language: str | None = None) -> str:
        return "We sell flats"

    monkeypatch.setattr(first_run, "transcribe", heard)
    monkeypatch.setattr(first_run, "meter_clip", brief._no_meter)
    ended = await _cut_off_then_retried(
        monkeypatch,
        first_run,
        "transcribe",
        first_run.hear_first_run_recording,
        {"tenant_id": str(tenant_id), "recording_id": str(recording_id)},
    )
    assert ended == "heard" and key not in s3.objects
    async with tenant_session(tenant_id) as session:
        row = await session.execute(
            text("SELECT status, words FROM first_run_recordings WHERE id = :id"),
            {"id": recording_id},
        )
        assert tuple(row.one()) == ("heard", "We sell flats")
