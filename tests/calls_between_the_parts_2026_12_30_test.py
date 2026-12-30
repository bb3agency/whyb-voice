"""What one part of a call hands the next: a caller who withheld their number, a person gone in the
first second, and dials no phone ever rang for."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from apps.api.core.alerting import alert_scope
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import voice_records as records
from apps.api.healer import health
from sqlalchemy import text
from tests.one_caller_walk_2026_12_25_test import (
    _our_loop_selected,
    _read,
    _reads,
    _rows,
    _said,
    _workers,
    owner,
    place,
)
from tests.own_call_loop_test import (
    CALLER,
    Place,
    callback,
    carrier,
    dial,
    loop,
    report,
    rings,
)

__all__ = ["_our_loop_selected", "carrier", "loop", "owner", "place"]

pytestmark = pytest.mark.rls


@pytest.mark.parametrize("shown", ["anonymous", "+266696687"])
async def test_a_withheld_caller_who_gives_a_number_is_kept_and_rung_back_on_it(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    shown: str,
) -> None:
    given = "+919876500088"
    handle = (await rings(loop, place.e164, caller=shown))["engine_call_id"]
    call_id = str(records.parse_call_ref(handle)[1])
    turns = _said(
        ("agent", "Hello, how can I help?"),
        ("caller", "I am Ravi. Please call me back on 98765 00088."),
        ("agent", "Certainly, 98765 00088. Thank you."),
        ("caller", "Okay, thank you, bye."),
    )
    assert (await report(loop, handle, turns=turns, recorded=False)).is_success
    _reads(
        monkeypatch,
        data={"name": "Ravi", "other_number": "98765 00088"},
        summary="Ravi asked to be called back.",
        callback_requested=True,
        next_step="Call Ravi back",
        next_step_by="business",
    )
    await _workers(monkeypatch, handle)

    page = await _read(owner, f"/v1/calls/{call_id}")
    assert (page["caller_e164"], page["lead_name"]) == (given, "Ravi")
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["phone_e164"], lead["last_call_id"]) == (given, call_id)
    owed = "SELECT phone_e164, status FROM scheduled_callbacks"
    assert [tuple(r) for r in await _rows(place.tenant, owed)] == [(given, "scheduled")]


async def test_a_withheld_caller_who_gives_none_is_nobodys_record(
    place: Place, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    handle = (await rings(loop, place.e164, caller="anonymous"))["engine_call_id"]
    turns = _said(("agent", "Hello."), ("caller", "I am Ravi, are you open?"), ("agent", "Yes."))
    assert (await report(loop, handle, turns=turns, recorded=False)).is_success
    _reads(monkeypatch, data={"name": "Ravi"}, summary="Ravi asked about the hours.")
    await _workers(monkeypatch, handle)
    (call,) = await _rows(place.tenant, "SELECT lead_id, caller_id_hidden FROM calls")
    assert tuple(call) == (None, False)
    assert await _rows(place.tenant, "SELECT 1 FROM leads") == []


# --- somebody gone at once ------------------------------------------------------------------


async def _failures_counted() -> int:
    async with untenanted_session() as session:
        found = await session.scalar(
            text(
                "SELECT coalesce(sum(server_errors + unreachable), 0) FROM platform_engine_health "
                "WHERE engine = 'pipecat'"
            )
        )
    return int(found or 0)


@pytest.mark.parametrize("seconds,told", [(1, []), (2, []), (3, ["voice_loop_did_not_answer"])])
async def test_who_hangs_up_in_the_first_second_is_no_outage_of_ours(
    place: Place, seconds: int, told: list[str]
) -> None:
    """Their stream had no time to open. Counted, enough of them hold every client's line."""
    before = await _failures_counted()
    handle = await dial(place)
    over = {
        "CallStatus": "completed",
        "Duration": str(seconds),
        "AnswerTime": "2026-12-02 10:00:00",
    }
    called_back = {**over, "CallUUID": (await records.read_call(handle)).carrier_call_id}
    came_in = {
        **over,
        "CallUUID": f"in-{handle}",
        "Direction": "inbound",
        "From": CALLER[1:],
        "To": place.e164[1:],
    }
    for ref, said in ((handle, called_back), (None, came_in)):
        with alert_scope() as raised:
            assert await callback(ref, said) == "closed"
        assert raised == told
    assert await _failures_counted() - before == 2 * len(told)
    row = await records.read_call(handle)
    assert (row.status, row.cause) == ("failed", "loop_unreachable")


async def test_a_call_nobody_spoke_on_says_so_and_waits_for_no_transcript(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The page said "Could not write a summary" and "No transcript yet" for good."""
    handle = (await rings(loop, place.e164))["engine_call_id"]
    assert (await report(loop, handle, turns=[], recorded=False)).is_success
    await _workers(monkeypatch, handle)
    page = await _read(owner, f"/v1/calls/{records.parse_call_ref(handle)[1]}")
    assert (page["status"], page["summary_state"]) == ("completed", "empty")
    assert page["transcript"] == [] and page["outcome_tag"] == "hung_up_early"


# --- numbers no phone has ---------------------------------------------------------------------


async def _dialled(place: Place, monkeypatch: pytest.MonkeyPatch, cause: str) -> None:
    handle = await dial(place)
    said = {
        "CallUUID": (await records.read_call(handle)).carrier_call_id,
        "CallStatus": "cancel" if cause == "Canceled" else "completed",
        "Direction": "outbound",
        "HangupCauseName": cause,
    }
    assert await callback(handle, said) == "closed"
    await _workers(monkeypatch, handle)


async def test_a_list_with_wrong_numbers_is_not_a_broken_agent(
    place: Place, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The healer would pause the campaign and turn the business's own callers away."""
    began = datetime.now(UTC) - timedelta(minutes=1)
    for cause in ("Unallocated number", "Invalid Destination Address", "Canceled"):
        for _ in range(2):
            await _dialled(place, monkeypatch, cause)
    async with tenant_session(place.tenant) as session:
        calls = (await session.execute(text("SELECT status, ending ->> 'how' FROM calls"))).all()
        assert len(calls) == 6 and {row[0] for row in calls} == {"failed"}
        counted = await health.count_between(
            session, start=began, end=began + timedelta(minutes=10), agent_id=place.agent
        )
        assert counted == []
        assert await health.calls_since(session, agent_id=place.agent, since=began) == (0, 0)


async def test_a_dial_picked_up_to_silence_still_counts_against_the_line(
    place: Place, monkeypatch: pytest.MonkeyPatch
) -> None:
    began = datetime.now(UTC) - timedelta(minutes=1)
    handle = await dial(place)
    said = {
        "CallUUID": (await records.read_call(handle)).carrier_call_id,
        "CallStatus": "completed",
        "Duration": "9",
        "AnswerTime": "2026-12-02 10:00:00",
    }
    await callback(handle, said)
    await _workers(monkeypatch, handle)
    async with tenant_session(place.tenant) as session:
        assert await health.calls_since(session, agent_id=place.agent, since=began) == (1, 1)
