"""What we are told about one call comes in requests of their own: our loop's report, the person's
leg, the caller's leg. Whatever order they come in, twice, or one of them lost, it is one call with
one end, one charge and one word to the client's system."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from apps.api.engine import voice_records as records
from apps.workers import pipeline, voice_calls
from tests.one_caller_walk_2026_12_25_test import _our_loop_selected, _reads, _rows, _said, place
from tests.own_call_loop_test import (
    SESSIONS_PATH,
    Place,
    _somebody_on_duty,
    callback,
    carrier,
    ingests,
    loop,
    report,
    rings,
    set_call,
)
from tests.postcall_crm_events_test import subscribe

__all__ = ["_our_loop_selected", "carrier", "loop", "place"]

pytestmark = pytest.mark.rls

TALK = _said(
    ("agent", "Hello, this is an AI assistant and the call is recorded."),
    ("caller", "I want to talk to a person about my order please."),
    ("agent", "One moment, I am putting you through."),
)


class _Told:
    """One transferred call, and each thing we can be told of it."""

    def __init__(
        self, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, opened: dict[str, Any]
    ) -> None:
        self.loop, self.patch = loop, monkeypatch
        self.handle, self.leg = opened["engine_call_id"], opened["_carrier_call_id"]
        self.call = str(records.parse_call_ref(self.handle)[1])
        self.read = 0

    async def word(self, which: str) -> None:
        """R the loop's report, A the person answers, H the person hangs up, N nobody answers,
        O the caller's leg is over."""
        ended = datetime.now(UTC)
        person = {"DialALegUUID": self.leg}
        if which == "R":
            told = await report(
                self.loop,
                self.handle,
                turns=TALK,
                recorded=False,
                end_reason="handed_over",
                answered_at=ended - timedelta(seconds=42),
                ended_at=ended,
            )
            assert told.is_success, told.text
        elif which == "A":
            await callback(self.handle, {**person, "DialAction": "answer"}, kind="person")
        elif which == "H":
            hung_up = {"DialAction": "hangup", "DialBLegDuration": "90"}
            await callback(self.handle, {**person, **hung_up}, kind="person")
        elif which == "N":
            await callback(self.handle, {**person, "DialStatus": "no-answer"}, kind="person")
        else:
            over = {"CallStatus": "completed", "Duration": "140", "AnswerTime": "x"}
            await callback(self.handle, {"CallUUID": self.leg, **over})
        await self.workers()

    async def workers(self) -> None:
        """What the workers do each time the call is handed to them."""
        waiting = await ingests(self.handle)
        if waiting == self.read:
            return
        self.read = waiting
        queued: list[tuple[str, dict[str, Any]]] = []

        async def _hold(job: str, payload: dict[str, Any], **_kw: Any) -> str:
            queued.append((job, payload))
            return job

        self.patch.setattr(pipeline, "enqueue", _hold)
        await pipeline.ingest_engine_event(
            {}, {"engine": "pipecat", "execution_id": self.handle, "source": "voice_call"}
        )
        for job, payload in queued:
            if job == pipeline.POSTCALL_JOB:
                assert await pipeline.run_post_call_pipeline({}, payload) == "ok"

    async def ends_as(self, tenant: Any) -> dict[str, Any]:
        async def rows(sql: str) -> list[tuple[str, ...]]:
            return [tuple(str(v) for v in r) for r in await _rows(tenant, sql, c=self.call)]

        return {
            "call": await rows("SELECT status, duration_s, outcome_tag FROM calls WHERE id = :c"),
            "charged": await rows("SELECT delta FROM credit_ledger WHERE ref = :c"),
            "person": await rows(
                "SELECT outcome, leg_duration_s FROM handoff_attempts WHERE source_call_id = :c"
            ),
            "call_back": await rows(
                "SELECT status FROM scheduled_callbacks WHERE source_call_id = :c"
            ),
            "told": await rows(
                "SELECT event_type, data ->> 'outcome' FROM integration_events "
                "WHERE call_id = :c ORDER BY created_at, id"
            ),
        }


async def _put_through(
    place: Place, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, caller: int
) -> _Told:
    opened = await rings(loop, place.e164, caller=f"+9198760{caller:05d}")
    moved = await loop.post(f"{SESSIONS_PATH}/{opened['engine_call_id']}/hand-over")
    assert moved.json()["status"] == "connecting"
    return _Told(loop, monkeypatch, opened)


TALKED = {
    "call": [("completed", "140", "transferred")],
    "charged": [("-11.2500",)],
    "person": [("connected", "90")],
    "call_back": [],
    "told": [("call.completed", "transferred")],
}
NOBODY = {
    "call": [("completed", "140", "call_back_booked")],
    "charged": [("-11.2500",)],
    "person": [("unreached", "None")],
    "call_back": [("scheduled",)],
    "told": [("call.completed", "call_back_booked")],
}


async def test_a_transfer_ends_the_same_in_whatever_order_it_is_told(
    place: Place, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """RHO, and every order with A last: the word that the person answered was lost, or came after
    the call was filed."""
    await _somebody_on_duty(place)
    await subscribe(place.tenant, ["call.completed", "call.updated"])
    _reads(monkeypatch, data={}, summary="They asked for a person.")
    orders = ["RAHO", "OAHR", "AHOR", "RRAAHHOO", "RHO", "RHOA", "OHRA", "HORA"]
    for number, order in enumerate([*orders, "RNO", "ONR", "NNRROO"]):
        told = await _put_through(place, loop, monkeypatch, number)
        for which in order:
            await told.word(which)
        wanted = NOBODY if "N" in order else TALKED
        assert await told.ends_as(place.tenant) == wanted, order


async def test_word_of_the_person_after_the_call_was_filed_puts_its_end_right(
    place: Place, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The sweep files a transferred call whose person nobody has told us of. Told later that they
    talked, the owner is not left with a caller who still needs them."""
    await _somebody_on_duty(place)
    await subscribe(place.tenant, ["call.completed", "call.updated"])
    _reads(monkeypatch, data={}, summary="They asked for a person.")
    told = await _put_through(place, loop, monkeypatch, 700)
    for which in "RO":
        await told.word(which)
    hour_ago = "now() - interval '1 hour'"
    await set_call(told.handle, f"created_at = {hour_ago}, carrier_over_at = {hour_ago}")
    await voice_calls.sweep_voice_calls({})
    await told.workers()
    filed = await told.ends_as(place.tenant)
    assert filed["person"] == [("unknown", "None")] and filed["call"][0][2] == "needs_you"
    await told.word("H")
    after = await told.ends_as(place.tenant)
    assert after["person"] == TALKED["person"] and after["call"] == TALKED["call"]
    assert after["charged"] == TALKED["charged"]
    assert after["told"][-1] == ("call.updated", "transferred")
