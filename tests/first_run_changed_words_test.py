"""An owner who goes back to "Your business" after the first work is drafted, and changes what
they said, is heard on calls: the facts every call carries, the work's main task and the
ready-made script all follow. What the owner wrote on the work's own page is theirs."""

from __future__ import annotations

import uuid

import pytest
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from apps.api.teach.pinned import list_pinned
from sqlalchemy import text
from tests.first_run_test import _client, _owner, _tenant
from tests.first_run_work_test import _no_allowance, _no_voice  # noqa: F401

FIRST = "We run a hotel near the bus stand. AC room is 1800 a night."
AFTER = "We run a hotel near the bus stand. AC room is 2000 a night. We have free parking."


async def _brief(headers: dict[str, str], words: str) -> None:
    async with _client() as http:
        saved = await http.put("/v1/first-run/brief", headers=headers, json={"brief": words})
    assert saved.status_code == 200, saved.text


async def _drafted(headers: dict[str, str], job: str) -> uuid.UUID:
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Anjali", "language_primary": "te-IN", "languages_extra": []},
        )
        out = await http.post("/v1/first-run/work", headers=headers, json={"job": job})
    assert out.status_code == 200, out.text
    return uuid.UUID(out.json()["line_id" if job == "answer_calls" else "campaign_id"])


async def _facts(tenant_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        return "\n".join(f.answer for f in await list_pinned(session))


async def test_a_price_put_right_after_the_agent_is_made_is_what_calls_carry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _no_allowance(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers, FIRST)
    line_id = await _drafted(headers, "answer_calls")
    assert "1800" in await _facts(tenant_id)
    await _brief(headers, AFTER)
    facts = await _facts(tenant_id)
    assert "2000" in facts and "1800" not in facts and "free parking" in facts
    async with tenant_session(tenant_id) as session:
        assert (await lines.read_line(session, line_id)).main_task == AFTER


async def test_a_price_added_later_frees_the_ready_made_script_to_quote_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _no_allowance(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers, "We run a hotel near the bus stand. Our rooms are clean.")
    line_id = await _drafted(headers, "answer_calls")
    await _brief(headers, FIRST)
    async with tenant_session(tenant_id) as session:
        line = await lines.read_line(session, line_id)
        assert line.script is not None and line.script.policies.share_prices is True
    # Saying the same again writes no new version of the script.
    await _brief(headers, FIRST)
    async with tenant_session(tenant_id) as session:
        assert (await lines.read_line(session, line_id)).version == line.version


async def test_a_goal_the_owner_wrote_on_its_page_is_left_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _no_allowance(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers, FIRST)
    line_id = await _drafted(headers, "answer_calls")
    async with tenant_session(tenant_id) as session:
        await lines.update_line(session, line_id, main_task="Only take the room enquiry.")
    await _brief(headers, AFTER)
    async with tenant_session(tenant_id) as session:
        assert (await lines.read_line(session, line_id)).main_task == "Only take the room enquiry."


async def test_an_answer_given_later_reaches_the_campaign_with_the_earlier_ones(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _no_allowance(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    # Too short for the model, so the fixed questions are there at once.
    await _brief(headers, "Flats")

    async def _answer(said: str) -> None:
        async with _client() as http:
            asked = (await http.get("/v1/first-run", headers=headers)).json()["questions"]["items"]
            one = next(q for q in asked if q["kind"] == "text" and not q["maps_to"])
            given = await http.post(
                "/v1/first-run/answers",
                headers=headers,
                json={"answers": [{"id": one["id"], "text": said}]},
            )
        assert given.status_code == 200, given.text

    await _answer("We finished 12 projects")
    campaign_id = await _drafted(headers, "call_leads")
    await _answer("We finished 14 projects")
    async with tenant_session(tenant_id) as session:
        task = (
            await session.execute(
                text("SELECT main_task FROM campaigns WHERE id = :c"), {"c": campaign_id}
            )
        ).scalar_one()
    assert task.startswith("Flats\n\n") and "14 projects" in task and "12 projects" not in task
    facts = await _facts(tenant_id)
    assert "14 projects" in facts and "12 projects" not in facts
