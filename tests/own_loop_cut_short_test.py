"""Which ends of a call of our own loop are a fault of ours (D-1149).

`engine/pipecat._cut_short` decides it from what the loop reported and what the phone company's
side saw: a stream that closed while the person was still on the line, which the loop itself can
only report as the person hanging up."""

from __future__ import annotations

import time
from typing import Any

import httpx
import pytest
from apps.api.core.settings import get_settings
from apps.api.engine import voice_records as records
from apps.api.engine.pipecat import PipecatEngine, call_ending
from apps.api.worker import voice_service as service
from apps.workers import voice_calls
from tests.call_aftermath_2026_12_19_test import _ledger, _our_loop_selected, _told
from tests.own_call_loop_test import (
    Place,
    _asks,
    _document,
    _file,
    _path,
    _reopened,
    _so_far,
    callback,
    carrier,
    dial,
    hooks,
    ingests,
    loop,
    place,
    report,
    webhook_routes,
)

__all__ = ["_our_loop_selected", "carrier", "hooks", "loop", "place"]


@pytest.mark.parametrize(
    ("cause", "said", "more", "cut"),
    [
        ("provider_failed", "provider_failed", {}, True),
        ("shut_down", "shut_down", {}, True),
        ("report_lost", None, {}, True),
        ("report_lost", "caller_hung_up", {}, True),
        ("report_lost", "shut_down", {}, True),
        # Its last word was already an end of the conversation's own.
        ("report_lost", "agent_finished", {}, False),
        ("report_lost", "time_limit", {}, False),
        ("caller_hung_up", "caller_hung_up", {}, False),
        ("caller_hung_up", "caller_hung_up", {"line_lost": True}, True),
        ("agent_finished", "agent_finished", {"line_lost": True}, False),
        ("time_limit", "time_limit", {}, False),
        ("handed_over", "handed_over", {}, False),
        ("provider_failed", "provider_failed", {"with_a_person": True}, False),
        ("loop_unreachable", None, {}, False),
    ],
)
def test_only_a_fault_that_ended_the_conversation_is_ours(
    cause: str, said: Any, more: dict[str, bool], cut: bool
) -> None:
    told = _told(end_reason=said) if said else None
    ending = call_ending(cause, told, reported=False, **more)
    assert ending is not None and ending.cut_short is cut


@pytest.mark.parametrize(
    ("cause", "said", "spoke", "line_lost", "free"),
    [
        ("shut_down", "shut_down", False, False, True),
        ("shut_down", "shut_down", True, False, False),
        # The loop calls a broken line a hang-up; the phone company still had the person.
        ("caller_hung_up", "caller_hung_up", False, True, True),
        ("caller_hung_up", "caller_hung_up", True, True, False),
        # A person who hung up is nobody's fault.
        ("caller_hung_up", "caller_hung_up", False, False, False),
        ("report_lost", "caller_hung_up", False, False, True),
        # Nothing was heard from the loop, so nobody can say whether the agent spoke.
        ("report_lost", None, None, False, False),
    ],
)
def test_a_call_any_fault_of_ours_ended_before_the_agent_spoke_is_free(
    cause: str, said: Any, spoke: bool | None, line_lost: bool, free: bool
) -> None:
    told = _told(end_reason=said, agent_spoke=spoke) if said else None
    ending = call_ending(cause, told, reported=False, line_lost=line_lost)
    assert ending is not None and ending.unserved is free


def test_a_fault_the_conversation_went_on_through_is_not_one() -> None:
    """A provider failed, the stand-in spoke, and the call ended as calls do."""
    told = _told(end_reason="agent_finished", failed_provider="speaking", stand_in_why="busy")
    ending = call_ending("agent_finished", told, reported=True)
    assert ending is not None and ending.stood_in == "busy" and ending.cut_short is False


@pytest.fixture
def noted(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """The jobs the phone company's side queued."""
    jobs: list[dict[str, Any]] = []

    async def enqueue(_job: str, payload: dict[str, Any], *_a: Any, **_k: Any) -> str:
        jobs.append(payload)
        return "job"

    monkeypatch.setattr(webhook_routes, "enqueue", enqueue)
    return jobs


async def _rung(place: Place, loop: httpx.AsyncClient, hooks: httpx.AsyncClient) -> tuple[str, Any]:
    """Somebody we rang, on the line with a loop that says when it leaves."""
    handle = await dial(place)
    call = str((await records.read_call(handle)).carrier_call_id)
    live = {"CallUUID": call, "CallStatus": "in-progress"}
    first = _document(await hooks.post(_asks("plivo/answer", ref=handle), data=live))
    assert (await _reopened(loop, first, call)).status_code == 200
    return handle, first


async def _stream_closed(
    hooks: httpx.AsyncClient, document: Any, handle: str, noted: list[dict[str, Any]]
) -> Any:
    call = str((await records.read_call(handle)).carrier_call_id)
    live = {"CallUUID": call, "CallStatus": "in-progress"}
    noted.clear()
    return _document(await hooks.post(_path(document.findtext("Redirect")), data=live))


async def test_a_line_that_broke_for_good_is_ours_though_the_loop_says_they_hung_up(
    place: Place,
    loop: httpx.AsyncClient,
    hooks: httpx.AsyncClient,
    noted: list[dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "own_loop_reconnects", 0)
    handle, first = await _rung(place, loop, hooks)
    # The loop is alive and files the call before the note of the break is read.
    over = await _stream_closed(hooks, first, handle, noted)
    assert [part.tag for part in over] == ["Hangup"]
    await report(loop, handle, cut_off=True, recorded=False)
    await _file(handle)
    _, call = await _ledger(place.tenant, handle)
    assert (call.ending["how"], call.ending["cut_short"]) == ("caller_hung_up", False)
    before = await ingests(handle)
    [job] = noted
    assert job["kind"] == "lost"
    assert await voice_calls.settle_carrier_event({}, job) == "lost"
    assert await ingests(handle) == before + 1, "filed again with what is now known"
    await _file(handle)
    _, call = await _ledger(place.tenant, handle)
    assert (call.ending["how"], call.ending["cut_short"]) == ("caller_hung_up", True)


async def test_a_break_that_was_mended_is_forgotten(
    place: Place,
    loop: httpx.AsyncClient,
    hooks: httpx.AsyncClient,
    noted: list[dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handle, first = await _rung(place, loop, hooks)
    await _so_far(loop, handle)
    again = await _stream_closed(hooks, first, handle, noted)
    assert again.find("Stream") is not None
    [job] = noted
    assert await voice_calls.settle_carrier_event({}, job) == "lost"
    assert (await records.read_call(handle)).facts().line_lost is True
    monkeypatch.setattr(service, "PART_REPORT_WAIT_S", -2.0)
    call = str((await records.read_call(handle)).carrier_call_id)
    assert (await _reopened(loop, again, call)).json()["part"] == 1
    assert (await records.read_call(handle)).facts().line_lost is False
    # The same word read late says nothing of the line they are on now.
    assert await voice_calls.settle_carrier_event({}, job) == "lost:mended"
    await report(loop, handle, part=1, recorded=False)
    await callback(handle, {"CallUUID": call, "CallStatus": "completed", "Duration": "60"})
    told = await PipecatEngine().get_execution(handle)
    assert told.ending is not None and told.ending.cut_short is False


async def test_a_word_of_a_break_on_a_call_we_do_not_hold_is_dropped(place: Place) -> None:
    handle = await dial(place)
    told = {"CallUUID": "x", "CallStatus": "in-progress"}
    assert await callback(handle, told, kind="lost") == "unknown"
    late = {**told, "lost_at": str(int(time.time()))}
    assert await callback("", late, kind="lost") == "unknown"
    gone = f"{handle.rsplit(':', 1)[0]}:00000000-0000-7000-8000-000000000000"
    assert await callback(gone, late, kind="lost") == "unknown"
