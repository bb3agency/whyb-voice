"""Settling the calls of our own loop: what the phone companies said, and what nobody said
(D-1097).

The loop's report settles an answered call (`api/worker/voice_service.record_report`). These
jobs settle everything else:

* `settle_carrier_event`: one callback. A call nobody picked up ends here. So does one that was
  picked up and never reached the loop, which is an outage and is said so.
* `sweep_voice_calls`: calls whose ending never came. Each is asked of the phone company, and
  an answered one whose loop never reported is closed on the phone company's account of it: the
  minutes are real, only the words are lost.
  One whose loop was lost in the middle has what the loop had said so far
  (`voice_service.keep_so_far`).
* `prune_voice_calls`: the sealed half of a call is cleared three days after it settled, and the
  row a month after. By then the client's own call, transcript and recording are the record.
  Audio that reached our store after its call was settled is put on the call first.

A settled call is handed to the pipeline every engine's calls go through.
"""

from __future__ import annotations

import json
import time
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.events import CallStatus
from whyb_shared.voice_session import CarrierName

from apps.api.agents import handoff_attempts
from apps.api.campaigns import played_message
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.db.session import dialled_number_session, tenant_session, untenanted_session
from apps.api.engine import acting_on, plivo_calls, ringing_lines
from apps.api.engine import voice_records as records
from apps.api.engine.carriers import (
    Carrier,
    CarrierEvent,
    PlivoCarrier,
    carrier,
    ended_by_itself,
    line_of_number,
    lines_were_full,
    read_event,
    refused_for_account_lines,
    refused_for_balance,
    refused_for_our_account,
    was_told_nothing,
)
from apps.api.engine.dial_lines import start_dial_backoff
from apps.api.engine.hand_over_try import HandOverTry, RungPerson
from apps.api.engine.health import count_engine_failure
from apps.api.engine.line_events import ask_for_refill, lines_refused
from apps.api.engine.outage import note_call_taken, note_call_untaken
from apps.api.engine.vendor_http import EngineRejectedError
from apps.api.engine.voice_records import CallFacts, CallRow, PlayedFacts
from apps.api.integrations import service as integrations
from apps.api.reliability.blocked_callers import count_ring, was_turned_away
from apps.api.reliability.call_claims import played_since_key
from apps.api.reliability.engine_intake_keys import open_delivery
from apps.api.reliability.loop_awake import rings_no_more
from apps.api.reliability.service import mark_inbox_processed
from apps.api.reliability.untaken_callers import note_phone_talked, phone_rung, why_untaken
from apps.api.worker.voice_service import answering, ended_as, queue_ingest, record_inbound_call
from apps.workers import carrier_charges
from apps.workers.job_failure import note_inbox_failed
from apps.workers.storage import object_exists, recording_key

log = get_logger(__name__)

#: How long the loop's report may take once the phone company says the call is over. Longer
#: than the loop's own worst case, `SETTLE_BUDGET_S` in `apps/voice-worker/voice_worker/call.py`
#: (the recording's patience, then the report's ladder: about twelve minutes), or a report still
#: on its way is closed as lost, raises `voice_report_lost` and the call is filed without its
#: words first. Pinned by `voice_worker_failure_test`.
REPORT_GRACE: Final = timedelta(minutes=15)
#: How many times its ringing a dial nothing was heard of is left before the phone company is
#: asked.
_UNHEARD_RINGS: Final = 4
#: How long past its own limit a call is left before the phone company is asked.
OVERRUN: Final = timedelta(minutes=5)
#: How long a call the loop has reported, and may have lost rather than finished, waits for the
#: phone company to say it is over. They say so within a second; this is for one that did not.
OVER_WAIT: Final = timedelta(minutes=2)
#: The longest a call the phone company has no record of stays open.
GIVE_UP_AFTER: Final = timedelta(minutes=15)
SWEEP_CAP: Final = 1000
PRUNE_CAP: Final = 2000
CONTENT_KEPT: Final = timedelta(days=3)
ROW_KEPT: Final = timedelta(days=30)

#: Every minute divisible by two.
SWEEP_MINUTES: Final = set(range(0, 60, 2))
PRUNE_HOUR: Final = 21
PRUNE_MINUTE: Final = 37


# --- one callback ---------------------------------------------------------------------------


#: Waits between tries of one callback: long enough for a database restart.
CALLBACK_BACKOFF_S: Final[tuple[float, ...]] = (15.0, 60.0)


def _opened(payload: Mapping[str, Any]) -> dict[str, Any]:
    body = open_delivery(
        payload["delivery"], engine=records.ENGINE, execution_id=str(payload["key_id"])
    )
    fields = json.loads(body)
    return fields if isinstance(fields, dict) else {}


async def settle_carrier_event(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Tried again when it fails. The sweep asks about every call that has a row, and a caller
    our service never took has none until this job writes it: for them the callback, sent once
    and already accepted, is the only word of the call."""
    attempt = job_try(ctx)
    inbox_row_id = payload.get("inbox_row_id")
    try:
        outcome = await _apply_callback(payload)
    except Exception as exc:
        await note_inbox_failed(inbox_row_id, exc)
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(CALLBACK_BACKOFF_S, attempt)) from exc
        raise
    if inbox_row_id:
        async with untenanted_session() as session:
            await mark_inbox_processed(session, row_id=UUID(str(inbox_row_id)))
    return outcome


async def _apply_callback(payload: Mapping[str, Any]) -> str:
    name = cast("CarrierName", payload["carrier"])
    fields = _opened(payload)
    ref = str(payload.get("ref") or "")
    if payload["kind"] == "person":
        return await _apply_person(ref, fields)
    if payload["kind"] == "lost":
        return await _apply_lost(ref, fields)
    if payload["kind"] == "phoned":
        return await _apply_phoned(ref, fields)
    if payload["kind"] == "phone":
        return await _apply_phone(ref, fields)
    if payload["kind"] == "machine":
        return await _apply_machine(ref, fields)
    if payload["kind"] == "relayed":
        return await _apply_relayed(name, fields)
    event = read_event(name, fields)
    if event is None:
        return "unreadable"
    if event.terminal:
        # Somebody who gave up on the ringing and rings again must not wait for two copies.
        await rings_no_more(event.carrier_call_id, *([ref] if ref else []))
    found = records.parse_call_ref(ref) if ref else await records.find_call(event.carrier_call_id)
    if found is None:
        return await _unopened_caller(event) if event.terminal else "unknown"
    return await apply_event(*found, event)


async def _playing_for(ref: str) -> float | None:
    """How long the message has played, or None where nobody can say."""
    since = await get_redis().get(played_since_key(ref))
    return None if since is None else time.time() - int(since)


async def _apply_machine(ref: str, fields: Mapping[str, Any]) -> str:
    """A voicemail picked up a call that plays a message: stop it, so that its ending files it as a
    voicemail, charged to nobody, whose person is tried again (`_close_played`).

    THE WORD COUNTS ONLY WHERE IT STOPS THE MESSAGE. It can be wrong, and then a person is cut off
    in the middle of a sentence and rung again: so not once they have heard much of it
    (`played_message_detect_until_seconds`), nor when nobody can say how much. And never after the
    call is settled, which it is under the lock taken here: that one was charged as a message
    heard, and stays so. The charge is made once, from how the call was settled, so neither order
    of the two words leaves a voicemail charged or gives money back."""
    if not ref:
        return "unknown"
    tenant_id, call_id = records.parse_call_ref(ref)
    playing = await _playing_for(ref)
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None:
            return "unknown"
        if row.settled_at is not None:
            return "already_settled"
        facts = row.facts()
        if facts.plays is None:
            return "not_a_message"
        # Already said: this is a second try of stopping it.
        if not facts.machine:
            if playing is None or playing > get_settings().played_message_detect_until_seconds:
                log.info("played_message_machine_late", extra={"call_id": str(call_id)})
                return "too_late"
            facts = facts.model_copy(update={"machine": True})
            await records.save_facts(session, facts, call_id)
    line = await line_of_number(carrier(row.carrier), facts.ours)
    stopped = await line.hang_up(str(fields.get("CallUUID") or row.carrier_call_id or ""))
    log.info("played_message_machine", extra={"call_id": str(call_id), "stopped": stopped})
    return "stopped"


#: What Exotel says of a person's leg when the caller is gone with it: they talked, and nothing
#: follows in our flow, or the caller hung up on the ringing. After the rest they come back.
_EXOTEL_OVER: Final = frozenset({"completed", "canceled"})


def _all_in(row: CallRow) -> bool:
    """Everything about a reported call is in: the caller's leg and, when one was asked for, the
    person's. Their callbacks race each other, so whichever is last closes it; the sweep closes
    one whose last never comes."""
    return (
        row.settled_at is None
        and row.reported_at is not None
        and row.carrier_over_at is not None
        and (row.handed_over_at is None or row.person_heard_of)
        and not row.facts().phone_unheard
    )


async def _close_whole(
    session: AsyncSession, row: CallRow, *, seconds: int | None = None, recorded: bool = False
) -> None:
    """Settle a transferred call at the caller's whole leg, the person's part included: what the
    client is billed for. What our loop's part and each leg cost is `pipeline._transferred_line`."""
    row = await _last_word_of_the_ringing(session, row)
    length = row.carrier_s or seconds
    if length is None and row.answered_at is not None:
        over = row.carrier_over_at or datetime.now(UTC)
        length = max(0, round((over - row.answered_at).total_seconds()))
    await _close(
        session,
        row,
        status=ended_as(row.report()),
        cause=row.cause if row.reported_at is not None else "report_lost",
        seconds=length or 0,
        ended_at=row.carrier_over_at,
        recorded=recorded,
    )


async def _last_word_of_the_ringing(session: AsyncSession, row: CallRow) -> CallRow:
    """The call is over and closing without it being known that anybody took the caller. For an
    urgent one that is as good as nobody: the people chosen for them are told."""
    facts = row.facts()
    if facts.trying is None or row.handed_over_at is None:
        return row
    if row.hand_over_status is None:
        await _follow(session, row, facts, facts.trying.closed_unheard())
    await ringing_lines.let_go(session, row.carrier_call_id)
    held = await records.load_call(session, row.id)
    return row if held is None else held


async def _follow(
    session: AsyncSession, row: CallRow, facts: CallFacts, trying: HandOverTry
) -> bool:
    """Keep what is known of the phones being rung, on the call and in the client's own record, and
    tell the people it is news to. True when it settled that somebody took the caller."""
    trying = await handoff_attempts.follow(session, trying)
    before = facts.trying
    if trying != before:
        await records.save_facts(session, facts.model_copy(update={"trying": trying}), row.id)
    await _note_person(session, row.id, trying.status, trying.talked_s)
    if trying.taker is not None or trying.status in records.PERSON_UNREACHED:
        await ringing_lines.let_go(session, row.carrier_call_id)
    return trying.taker is not None and (before is None or before.taker is None)


async def close_if_whole(session: AsyncSession, call_id: UUID) -> bool:
    """Settle a transferred call once its last account is in. Asked after each of the three."""
    row = await records.load_call(session, call_id, lock=True)
    if row is None or not _all_in(row):
        return False
    await _close_whole(session, row)
    return True


async def _note_person(
    session: AsyncSession, call_id: UUID, status: str | None, seconds: int | None
) -> None:
    await session.execute(
        text(
            "UPDATE voice_calls SET hand_over_status = COALESCE(:status, hand_over_status), "
            "hand_over_s = COALESCE(:seconds, hand_over_s), updated_at = now() "
            "WHERE id = :id AND handed_over_at IS NOT NULL"
        ),
        {"id": call_id, "status": status, "seconds": seconds},
    )


async def _apply_person(ref: str, fields: Mapping[str, Any]) -> str:
    """What became of a person a caller was put through to (`Dial` results,
    `own-loop-findings/2026-12-02/plivo/voice_xml_routing.md`)."""
    if not ref:
        return "unknown"
    tenant_id, call_id = records.parse_call_ref(ref)
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None or str(fields.get("transfer") or "1") != str(row.facts().transfers + 1):
            # Word of a transfer the caller has since come back from.
            return "person:earlier"
        facts = row.facts()
        if facts.trying is not None:
            trying = facts.trying.heard(fields)
            status, talked = trying.status, trying.talked_s
            joined = await _follow(session, row, facts, trying)
        else:
            status, talked = _one_phone(fields)
            joined = False
            await _note_person(session, call_id, status, talked)
        rung = row.handed_over_at is not None or facts.phoned_at is not None
        if facts.phoned_at is not None:
            heard = 0 if status in records.PERSON_UNREACHED else talked
            await records.save_facts(session, facts.model_copy(update={"phone_s": heard}), call_id)
        if row.carrier == "exotel" and (
            status in _EXOTEL_OVER or status in records.PERSON_UNREACHED
        ):
            # Its flow tells us of no other end of the business's own phone.
            await session.execute(_RELAYED_OVER_SQL, {"ccid": row.carrier_call_id})
        if row.carrier == "exotel" and status in _EXOTEL_OVER and rung:
            await session.execute(
                text(
                    "UPDATE voice_calls SET carrier_over_at = COALESCE(carrier_over_at, now()) "
                    "WHERE id = :id"
                ),
                {"id": call_id},
            )
        if row.settled_at is None:
            await close_if_whole(session, call_id)
        elif row.handed_over_at is not None and row.hand_over_status is None and status is not None:
            # Filed as a transfer nobody knew the end of; the pipeline reads it again.
            await queue_ingest(session, row)
    if status in records.PERSON_UNREACHED or talked is not None or joined:
        # A person's own line is free, whatever becomes of the caller's.
        await ask_for_refill()
    return f"person:{status or 'heard'}"


def _one_phone(fields: Mapping[str, Any]) -> tuple[str | None, int | None]:
    """(the word for it, how long they talked) of the business's own phone, rung in our loop's place
    on Exotel, and of a caller put through before `CallFacts.trying` was kept."""
    known = HandOverTry(people=[RungPerson(to="")]).heard({**fields, "turn": 0})
    return known.status, known.talked_s


async def _apply_lost(ref: str, fields: Mapping[str, Any]) -> str:
    """The person was on the line when our loop's stream closed. Kept until they are connected
    again (`records.take_back`); a word of a break that was since mended says nothing."""
    stated = str(fields.get("lost_at") or "")
    if not ref or not stated.isdigit():
        return "unknown"
    tenant_id, call_id = records.parse_call_ref(ref)
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None or row.dial_sealed is None:
            return "unknown"
        facts = row.facts()
        if int(stated) <= facts.again_at:
            return "lost:mended"
        await records.save_facts(session, facts.model_copy(update={"line_lost": True}), row.id)
        if row.settled_at is not None:
            # Filed as a person who hung up; the pipeline reads it again.
            await queue_ingest(session, row)
    return "lost"


async def _apply_phoned(ref: str, fields: Mapping[str, Any]) -> str:
    """Our loop lost a caller and the business's own phone was rung for them. From here on no agent
    is on the call, though the phone company still has it."""
    stated = str(fields.get("phoned_at") or "")
    if not ref or not stated.isdigit():
        return "unknown"
    tenant_id, call_id = records.parse_call_ref(ref)
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None or row.settled_at is not None:
            return "unknown"
        facts = row.facts()
        if facts.phoned_at is None:
            at = datetime.fromtimestamp(int(stated), UTC)
            await records.save_facts(session, facts.model_copy(update={"phoned_at": at}), row.id)
        if row.carrier_over_at is None and row.carrier_call_id is not None:
            await _write_relayed(session, tenant_id, row.carrier, row.carrier_call_id, legs=1)
    return "phoned"


async def _write_relayed(
    session: AsyncSession, tenant_id: UUID, name: str, carrier_call_id: str, *, legs: int
) -> None:
    await session.execute(
        text(
            "INSERT INTO relayed_calls (id, tenant_id, carrier, carrier_call_id, legs) "
            "VALUES (:id, :tid, :carrier, :ccid, :legs) ON CONFLICT DO NOTHING"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "carrier": name,
            "ccid": carrier_call_id,
            "legs": legs,
        },
    )
    await session.execute(
        text("DELETE FROM relayed_calls WHERE began_at < now() - make_interval(days => :kept)"),
        {"kept": ROW_KEPT.days},
    )


async def _tenant_of_number(e164: str) -> tuple[UUID, UUID] | None:
    """(business, number) of a number rented for one."""
    async with dialled_number_session(e164) as session:
        found = (
            await session.execute(
                text(
                    "SELECT n.tenant_id, n.id FROM phone_numbers n "
                    "WHERE n.e164 = :e AND n.released_at IS NULL"
                ),
                {"e": e164},
            )
        ).first()
    return None if found is None else (UUID(str(found[0])), UUID(str(found[1])))


async def _apply_relayed(name: str, fields: Mapping[str, Any]) -> str:
    """The business's own phone is taking a caller no call of ours is on (`relayed_calls`). Word
    that comes after the call has ended writes nothing."""
    carrier_call_id = str(fields.get("CallUUID") or "")
    held = await _tenant_of_number(str(fields.get("To") or ""))
    if held is None or not carrier_call_id:
        return "unknown"
    if await records.find_call(carrier_call_id) is not None:
        return "relayed:over"
    async with tenant_session(held[0]) as session:
        await _write_relayed(session, held[0], name, carrier_call_id, legs=2)
    return "relayed"


def _phone_seconds(fields: Mapping[str, Any]) -> int | None:
    """`DialBLegDuration` of the hang-up ("Dial Callback URL Parameters",
    `own-loop-findings/2026-12-02/plivo/voice_xml_routing.md`), or 0 for a phone nobody took."""
    if str(fields.get("DialStatus") or "").lower() in records.PERSON_UNREACHED:
        return 0
    stated = str(fields.get("DialBLegDuration") or "")
    return int(stated) if stated.isdigit() else None


async def _apply_phone(ref: str, fields: Mapping[str, Any]) -> str:
    """How long the business's own phone, rung in our loop's place, was on the call."""
    seconds = _phone_seconds(fields)
    caller = str(fields.get("DialALegUUID") or fields.get("CallUUID") or "")
    if seconds is None:
        return "phone:untold"
    found = records.parse_call_ref(ref) if ref else await records.find_call(caller)
    if found is None:
        await note_phone_talked(caller, seconds)
        return "phone:kept"
    tenant_id, call_id = found
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None or row.dial_sealed is None:
            return "unknown"
        facts = row.facts()
        if facts.phone_s is not None:
            return "phone:known"
        await records.save_facts(
            session, facts.model_copy(update={"rung": True, "phone_s": seconds}), call_id
        )
        if row.settled_at is not None:
            # Metered without it: the pipeline adds what it finds is missing, once.
            await queue_ingest(session, row)
        elif row.opened_at is None and row.carrier_over_at is not None:
            await _close_unopened(session, row, _was_connected(row, caller))
        else:
            await close_if_whole(session, call_id)
    return "phone:heard"


def _was_connected(row: CallRow, carrier_call_id: str) -> CarrierEvent:
    """Only a call with seconds on the line waits for word of a phone (`_phone_awaited`)."""
    return CarrierEvent(
        carrier=row.carrier, carrier_call_id=carrier_call_id, status="completed", terminal=True
    )


async def _phone_awaited(session: AsyncSession, before: CallRow, event: CarrierEvent) -> bool:
    """For a caller our loop never had: is the business's phone still to be heard of? `before` is
    the row as it was before this word of the call's end; the second such word, which is the
    sweep's, waits no longer."""
    rung, told = await phone_rung(event.carrier_call_id)
    row = await records.load_call(session, before.id)
    if not rung or row is None or row.dial_sealed is None:
        return False
    if told is None and not event.duration_s:
        told = 0  # nobody spoke on a call that was never connected
    facts = row.facts()
    if facts.phone_s is None:
        facts = facts.model_copy(update={"rung": True, "phone_s": told})
        await records.save_facts(session, facts, row.id)
    return facts.phone_unheard and before.carrier_over_at is None


#: The caller of a call the business's own phone was rung for is gone, and that phone with them.
_RELAYED_OVER_SQL: Final = text(
    "UPDATE relayed_calls SET over_at = now(), updated_at = now() "
    "WHERE carrier_call_id = :ccid AND over_at IS NULL"
)


async def apply_event(tenant_id: UUID, call_id: UUID, event: CarrierEvent) -> str:
    """What the phone company says about a call we hold, applied once and never backwards. Word
    that it is over frees its lines, and the first such word has the next calls placed."""
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        outcome = await _apply(session, row, event)
    if (
        row is None
        or not event.terminal
        or outcome in ("unknown", "another_call")
        or row.carrier_over_at is not None
    ):
        return outcome
    if row.direction == "outbound" and lines_were_full(row.carrier, event.cause):
        await lines_refused(about_account=refused_for_account_lines(event.cause, row.facts().ours))
    else:
        await ask_for_refill()
    return outcome


async def _apply(session: AsyncSession, row: CallRow | None, event: CarrierEvent) -> str:
    if row is None or row.carrier != event.carrier:
        return "unknown"
    call_id = row.id
    if row.carrier_call_id not in (None, event.carrier_call_id) and row.opened_at is not None:
        return "another_call"
    if not event.terminal:
        await _progress(session, row, event)
        return "progress"
    await session.execute(
        text(
            "UPDATE voice_calls SET carrier_over_at = COALESCE(carrier_over_at, now()), "
            "carrier_s = COALESCE(carrier_s, :seconds), "
            "carrier_call_id = COALESCE(carrier_call_id, :ccid), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": call_id, "ccid": event.carrier_call_id, "seconds": event.duration_s or None},
    )
    await session.execute(_RELAYED_OVER_SQL, {"ccid": event.carrier_call_id})
    await carrier_charges.on_call_over(session, row, event)
    if row.settled_at is not None:
        if row.carrier_s is None and event.duration_s and row.facts().phone_was_rung:
            await queue_ingest(session, row)
        return "already_settled"
    if row.handed_over_at is not None and (event.person_status or event.person_s):
        await _note_person_of_the_call(session, row, event)
    if row.opened_at is None:
        if await _phone_awaited(session, row, event):
            return "awaiting_phone"
        await _close_unopened(session, row, event)
        return "closed"
    with acting_on(records.ENGINE):
        await note_call_taken()
    if await close_if_whole(session, call_id):
        return "closed_after_hand_over"
    # The loop's report, or word of the person, is on its way, or the sweep takes over.
    return "awaiting_report" if row.reported_at is None else "awaiting_person"


async def _note_person_of_the_call(
    session: AsyncSession, row: CallRow, event: CarrierEvent
) -> None:
    """Exotel's word that a call is over says what became of the person as well."""
    facts = row.facts()
    if facts.trying is None:
        await _note_person(session, row.id, event.person_status or None, event.person_s)
        return
    told = {"DialCallStatus": event.person_status, "DialCallDuration": event.person_s}
    await _follow(session, row, facts, facts.trying.heard(told))


async def _progress(session: AsyncSession, row: CallRow, event: CarrierEvent) -> None:
    if row.over or row.opened_at is not None:
        return
    await session.execute(
        text(
            "UPDATE voice_calls SET carrier_call_id = COALESCE(carrier_call_id, :ccid), "
            "status = 'ringing', updated_at = now() WHERE id = :id AND status = 'queued'"
        ),
        {"id": row.id, "ccid": event.carrier_call_id},
    )


def _alarm_unanswered(row: CallRow) -> None:
    alert(
        "WORKER_TERMINAL",
        "voice_loop_did_not_answer",
        detail="somebody picked up, or rang in, and our call service never took the call: they "
        "heard nothing. Check that it is running and reachable at its address, and that the "
        "phone company can open a connection to it.",
        episode="voice_loop_did_not_answer",
        tenant_id=str(row.tenant_id),
        call_id=str(row.id),
    )


def _alarm_refused(row: CallRow, cause: str) -> None:
    """A dial the phone company took and then would not place for our account. No client is named:
    every client calling from that account meets it."""
    alert(
        "CORE_LOGIC",
        "engine_dial_setup_refused",
        detail=f"Plivo took a dial and did not place it: {cause}. Nobody was rung, and every dial "
        "meets the same refusal until our account there, its balance or the calling number is "
        "fixed (runbook: carriers, Plivo).",
        episode=f"{row.carrier}:{cause.strip().lower()}",
    )


#: How long somebody has to have been on a call nobody took before it says that calls do not reach
#: our loop: one who picks up and puts the phone down at once is gone before any stream opens.
HEARD_NOTHING_S: Final = 5
#: A person on the line for less than this can be gone before their stream has opened, so a call
#: nobody took that was over sooner says nothing against our loop.
GONE_AT_ONCE_S: Final = 3
#: How long dials wait after the phone company took one and would not place it for our account:
#: one reading of the balance (`workers/carrier_balance`), so money added is met soon.
OUR_REFUSAL_HOLD: Final = timedelta(minutes=5)


async def _hold_after_refusal(session: AsyncSession, row: CallRow, cause: str) -> None:
    """Every dial would meet the same refusal, and each one frees its line at once: without a hold
    a campaign goes down its whole list at our calls a second, leaves a call that rang nobody for
    each person on it, and starts again. The first dials after the hold find out whether it is
    mended. Only an empty balance stops everybody: any other refusal can be one number's or one
    client's, so it holds the campaign it met."""
    seconds = OUR_REFUSAL_HOLD.total_seconds()
    if refused_for_balance(row.carrier, cause):
        with acting_on(records.ENGINE):
            await start_dial_backoff(seconds)
        return
    await _hold_its_campaign(session, row, seconds)


async def _hold_its_campaign(session: AsyncSession, row: CallRow, seconds: float) -> None:
    await session.execute(
        text(
            "UPDATE campaigns SET dial_held_until = now() + make_interval(secs => :held) "
            "WHERE id = (SELECT campaign_id FROM calls WHERE id = :call)"
        ),
        {"held": seconds, "call": row.id},
    )


async def _close_unopened(session: AsyncSession, row: CallRow, event: CarrierEvent) -> None:
    """A call the loop never took: nobody picked up, or somebody did and was refused, or met
    silence. A refusal left its reason in `cause`, and only silence is an outage."""
    connected = event.status == "completed"
    facts = row.facts()
    if connected and facts.machine:
        await _close(
            session,
            row,
            status="voicemail",
            cause="machine_detected",
            seconds=event.duration_s or 0,
            ended_at=event.ended_at,
        )
        return
    if connected and facts.plays is not None:
        await _close_played(session, row, event, facts.plays)
        return
    refused = row.cause
    gone_at_once = event.duration_s is not None and event.duration_s < GONE_AT_ONCE_S
    if connected and not refused and not gone_at_once:
        _alarm_unanswered(row)
        await count_engine_failure(records.ENGINE, kind="unreachable")
        if row.direction == "outbound" and (event.duration_s or 0) >= HEARD_NOTHING_S:
            with acting_on(records.ENGINE):
                await note_call_untaken()
    if row.direction == "outbound" and refused_for_our_account(row.carrier, event.cause):
        _alarm_refused(row, event.cause)
        await _hold_after_refusal(session, row, event.cause)
    await _close(
        session,
        row,
        status="failed" if connected else event.status,
        cause=refused or ("loop_unreachable" if connected else event.cause),
    )


async def _close_played(
    session: AsyncSession, row: CallRow, event: CarrierEvent, plays: PlayedFacts
) -> None:
    """A call that played a message, over with the phone company's word alone: our loop was never
    on it. One that ended by itself before the message could have, or for which the phone company
    got nothing from us to play, was a person who heard silence: ours, so it is a failed call,
    charged to nobody, and its campaign waits for a while instead of ringing its whole list to say
    nothing."""
    seconds = event.duration_s or 0
    silent = was_told_nothing(event) or (
        ended_by_itself(event)
        and not played_message.heard_all(duration_s=seconds, played_s=plays.seconds)
    )
    if silent:
        alert(
            "WORKER_TERMINAL",
            "played_message_not_heard",
            detail="somebody picked up a call that plays a message and the phone company ended it "
            "before the message was over: they heard nothing, or only part. Check that "
            "voice-runtime answers and that the phone company can fetch the sound from our "
            "storage.",
            episode="played_message_not_heard",
            tenant_id=str(row.tenant_id),
            call_id=str(row.id),
        )
        await _hold_its_campaign(session, row, OUR_REFUSAL_HOLD.total_seconds())
    await _close(
        session,
        row,
        status="failed" if silent else "completed",
        cause="message_not_heard" if silent else event.cause,
        seconds=seconds,
        ended_at=event.ended_at,
    )


async def _close(
    session: AsyncSession,
    row: CallRow,
    *,
    status: CallStatus,
    cause: str,
    seconds: int | None = None,
    ended_at: datetime | None = None,
    recorded: bool = False,
) -> None:
    done = await session.execute(
        text(
            "UPDATE voice_calls SET status = :status, cause = :cause, "
            "duration_s = COALESCE(duration_s, :seconds), recorded = recorded OR :recorded, "
            "ended_at = COALESCE(ended_at, :ended, now()), settled_at = now(), updated_at = now() "
            "WHERE id = :id AND settled_at IS NULL"
        ),
        {
            "id": row.id,
            "status": status,
            "cause": cause[:64],
            "seconds": seconds,
            "ended": ended_at,
            "recorded": recorded,
        },
    )
    if rowcount_of(done):
        await queue_ingest(session, row)


async def _unopened_caller(event: CarrierEvent) -> str:
    """Somebody rang a client's number and our loop never saw the call. It is recorded, so the
    client sees who rang and can ring back, also when their own phone was rung in its place. It is
    never charged: no agent of ours was on it. A number the client stopped answering (D-1288) is
    only counted: no call, no lead, no call-back and no missed call."""
    if event.direction == "outbound" or not event.to_number:
        return "unknown"
    held = await _tenant_of_number(event.to_number)
    if held is None:
        return "unknown"
    tenant_id, number_id = held
    call_id = uuid7()
    why = await why_untaken(event.carrier_call_id)
    turned_away = await was_turned_away(event.carrier_call_id)
    async with tenant_session(tenant_id) as session:
        counted = await count_ring(
            session, caller=event.from_number, carrier_call_id=event.carrier_call_id
        )
        if counted or turned_away:
            return "turned_away"
        found_answer = await answering(session, number_id)
        # An account being erased or closed records nothing more (`retention._WITHDRAW_ROUTES_SQL`),
        # and a call nothing of ours could have answered has nobody to record it against.
        if (
            found_answer.refusal == "account_closed"
            or found_answer.agent_id is None
            or found_answer.ref is None
        ):
            await session.execute(_RELAYED_OVER_SQL, {"ccid": event.carrier_call_id})
            return "unknown"
        fresh = await records.insert_call(
            session,
            call_id=call_id,
            tenant_id=tenant_id,
            engine_agent_ref=found_answer.ref,
            direction="inbound",
            carrier=event.carrier,
            carrier_call_id=event.carrier_call_id,
            status="queued",
            time_limit_s=0,
            facts=CallFacts(person=event.from_number, ours=event.to_number),
        )
        if fresh:
            await session.execute(
                text("UPDATE voice_calls SET cause = :cause WHERE id = :id"),
                {"id": call_id, "cause": found_answer.refusal or why},
            )
            await record_inbound_call(
                session,
                tenant_id=tenant_id,
                agent_id=found_answer.agent_id,
                line_id=found_answer.line_id,
                ref=found_answer.ref,
                call_id=call_id,
                person=event.from_number,
                ours=event.to_number,
                carrier_call_id=event.carrier_call_id,
            )
    if not fresh:
        found = await records.find_call(event.carrier_call_id)
        return "unknown" if found is None else await apply_event(*found, event)
    return await apply_event(tenant_id, call_id, event)


# --- what nobody told us --------------------------------------------------------------------


def _nobody_known_to_answer(row: CallRow) -> bool:
    trying = row.facts().trying
    return trying is not None and trying.status is None


def _due(row: CallRow, now: datetime) -> bool:
    if row.carrier_over_at is not None and (
        row.opened_at is None
        or (
            row.reported_at is not None
            and (row.handed_over_at is None or _nobody_known_to_answer(row))
        )
    ):
        # Only word of the business's own phone is missing, or of phones that were ringing when the
        # caller hung up: the team of an urgent one is not kept waiting for it.
        return now - row.carrier_over_at >= OVER_WAIT
    if row.opened_at is None:
        ringing = timedelta(seconds=get_settings().own_loop_ring_seconds)
        return now - row.created_at >= ringing * _UNHEARD_RINGS
    if row.handed_over_at is not None and row.carrier_over_at is None:
        return now - row.handed_over_at >= OVERRUN
    if row.carrier_over_at is not None:
        return now - row.carrier_over_at >= REPORT_GRACE
    if (phoned := row.facts().phoned_at) is not None:
        talk = timedelta(minutes=get_settings().hand_over_max_minutes)
        return now - phoned >= talk + OVERRUN
    if row.reported_at is not None:
        return now - row.reported_at >= OVER_WAIT
    return now - row.opened_at >= timedelta(seconds=row.time_limit_s) + OVERRUN


async def sweep_voice_calls(ctx: dict[str, Any]) -> str:
    """Every call still open past the time something should have been heard about it."""
    del ctx
    now = datetime.now(UTC)
    wanted = await records.scan_calls("unsettled", since=now, cap=SWEEP_CAP)
    by_tenant: dict[UUID, list[UUID]] = {}
    for tenant_id, call_id in wanted:
        by_tenant.setdefault(tenant_id, []).append(call_id)
    closed = unreached = unreported = 0
    for tenant_id, ids in by_tenant.items():
        for row in await records.load_calls(tenant_id, ids):
            if not _due(row, now):
                continue
            try:
                outcome = await _settle_silent(row, now)
            except Exception as exc:  # one call's phone company must not stop the rest
                unreached += 1
                log.warning(
                    "voice_call_not_settled",
                    extra={"call_id": str(row.id), "error": type(exc).__name__},
                )
                continue
            closed += outcome != "open"
            unreported += outcome == "unreported"
    if closed:
        await ask_for_refill()
    if unreported:
        alert(
            "WORKER_TERMINAL",
            "voice_report_lost",
            detail=f"{unreported} answered call(s) were never reported by our call service, so "
            "their minutes are recorded and the end of their transcripts is lost. Check whether "
            "it restarted or ran out of memory while calls were live.",
            episode="voice_report_lost",
        )
    if unreached:
        alert(
            "WORKER_DELIVERY",
            "voice_calls_not_settled",
            detail=f"{unreached} open call(s) could not be asked of the phone company; the next "
            "sweep asks again.",
            episode="voice_calls_not_settled",
        )
    return f"closed={closed} unreached={unreached}"


async def _look_for(row: CallRow, now: datetime) -> CarrierEvent | str:
    """What became of a dial that was never heard of: the phone company's call for it, when its
    answer to the dial was lost and its own lists hold one, or why the dial is given up.
    `NEVER_PLACED` is proof nobody was rung, so it spends none of the person's tries."""
    given_up = "never_heard_of"
    line = carrier(row.carrier)
    if (
        row.direction != "outbound"
        or row.carrier_call_id is not None
        or not isinstance(line, PlivoCarrier)
    ):
        return given_up
    facts = row.facts()
    try:
        # Strict: a dial searched for on the wrong account would read as never placed. An account
        # that does not answer raises, and the next sweep asks again.
        account = cast("PlivoCarrier", await line_of_number(line, facts.ours, strict=True))
        found = await plivo_calls.find_dial(
            account, ours=facts.ours, person=facts.person, dialled_at=row.created_at, now=now
        )
    except plivo_calls.DialNotRuledOutError:
        return given_up
    except EngineRejectedError as exc:
        if exc.object_absent:
            return given_up
        raise
    if found is None:
        return records.NEVER_PLACED
    stated = await account.call(found.call_id) if found.over else None
    return stated or CarrierEvent(
        carrier="plivo", carrier_call_id=found.call_id, status="ringing", terminal=False
    )


async def _account_of(row: CallRow) -> Carrier:
    """The account `row` is on: a call on a client's number is its own sub-account's (D-1126), read
    and ended as that. One that does not answer raises, and the next sweep asks again: our main
    account holds no such call, and one nobody holds is closed without its minutes. Ours is asked
    only for a number that is no longer rented."""
    line = carrier(row.carrier)
    try:
        return await line_of_number(line, row.facts().ours, strict=True)
    except EngineRejectedError as exc:
        if exc.object_absent:
            return line
        raise


async def _settle_silent(row: CallRow, now: datetime) -> str:
    line = await _account_of(row)
    stated = await line.call(row.carrier_call_id) if row.carrier_call_id else None
    if stated is not None and not stated.terminal:
        if row.opened_at is not None and row.handed_over_at is None and row.carrier_call_id:
            # Past the agent's own limit and nobody has taken the caller: the loop has hung, and
            # the phone company's limit leaves room for a transfer, so it would not end this.
            await line.hang_up(row.carrier_call_id)
            log.warning("voice_call_hung_up_overrun", extra={"call_id": str(row.id)})
        return "open"
    if stated is None and now - row.created_at < GIVE_UP_AFTER:
        # A dial whose answer was lost: its callback carries our id and may still be coming.
        return "open"
    if (
        stated is not None
        and row.opened_at is not None
        and row.carrier_over_at is None
        and row.reported_at is None
        and row.handed_over_at is None
    ):
        # The phone company's word that the call ended was lost, so the loop's report has had
        # no grace yet: it gets `REPORT_GRACE` from now, as if that word had just come.
        await apply_event(row.tenant_id, row.id, stated)
        return "open"
    if row.opened_at is None:
        if stated is not None:
            await apply_event(row.tenant_id, row.id, stated)
            return "closed"
        found = await _look_for(row, now)
        if isinstance(found, CarrierEvent):
            await apply_event(row.tenant_id, row.id, found)
            return "closed" if found.terminal else "open"
        async with tenant_session(row.tenant_id) as session:
            await _close(session, row, status="failed", cause=row.cause or found)
        return "closed"
    # Asked before the lock: a store that does not answer leaves the call for the next sweep.
    uploaded = row.recorded or await object_exists(recording_key(row.tenant_id, row.id))
    async with tenant_session(row.tenant_id) as session:
        held = await records.load_call(session, row.id, lock=True)
        if held is None or held.settled_at is not None:
            return "closed"
        seconds = stated.duration_s if stated is not None else None
        if held.handed_over_at is not None or held.reported_at is not None:
            await _close_whole(session, held, seconds=seconds, recorded=uploaded)
            return "closed" if held.reported_at is not None else "unreported"
        ended = stated.ended_at if stated is not None else None
        ended = ended or held.carrier_over_at
        if ended is None and (told := held.report()) is not None:
            # The phone company holds no such call: it lasted at least as long as our loop said.
            ended = told.ended_at
        if not seconds and ended is not None and held.answered_at is not None:
            seconds = max(0, round((ended - held.answered_at).total_seconds()))
        seconds = seconds or held.carrier_s or 0
        phoned = held.facts().phoned_at
        if phoned is not None and held.answered_at is not None:
            # The rest was talked with a person of theirs, for want of our agent.
            seconds = min(seconds, max(0, round((phoned - held.answered_at).total_seconds())))
        await _close(
            session,
            held,
            # What the loop had said so far may already name a mailbox.
            status=ended_as(held.report()),
            cause="report_lost",
            seconds=seconds,
            ended_at=ended,
            recorded=uploaded,
        )
    return "unreported"


# --- clearing -------------------------------------------------------------------------------


async def prune_voice_calls(ctx: dict[str, Any]) -> str:
    del ctx
    now = datetime.now(UTC)
    cleared = await _clear(
        "clearable",
        now - CONTENT_KEPT,
        "UPDATE voice_calls SET dial_sealed = NULL, report_sealed = NULL, updated_at = now() "
        "WHERE id = ANY(:ids)",
        link_audio=True,
    )
    gone = await _clear("expired", now - ROW_KEPT, "DELETE FROM voice_calls WHERE id = ANY(:ids)")
    return f"cleared={cleared} deleted={gone}"


#: An erased call's audio is left to the hold its erasure scheduled.
_UNLINKED_SQL: Final = (
    "SELECT c.id FROM calls c JOIN voice_calls v ON v.id = c.id "
    "WHERE c.id = ANY(:ids) AND c.recording_url IS NULL AND v.opened_at IS NOT NULL "
    "AND c.erased_subject_ref IS NULL "
    "AND NOT EXISTS (SELECT 1 FROM recording_erasure_holds h WHERE h.call_id = c.id)"
)


async def _link_late_audio(session: AsyncSession, *, tenant_id: UUID, ids: list[UUID]) -> None:
    """Name, on its call, audio that arrived after the call was settled without it: a loop we had
    given up on can still finish its upload. Unnamed, the client never hears it and no retention
    clock reaches it. Run long after the upload link has ended, so nothing arrives after this. A
    store that does not answer raises, and the job is retried with these calls still to clear."""
    for (call_id,) in (await session.execute(text(_UNLINKED_SQL), {"ids": ids})).all():
        key = recording_key(tenant_id, call_id)
        if await object_exists(key):
            linked = (
                await session.execute(
                    text(
                        "UPDATE calls SET recording_url = :key, updated_at = now() "
                        "WHERE id = :id AND recording_url IS NULL AND erased_subject_ref IS NULL "
                        "RETURNING forwarding_test_id IS NULL"
                    ),
                    {"key": key, "id": call_id},
                )
            ).scalar()
            if linked:
                # The client's systems are told of it as of any other recording.
                await integrations.enqueue_event(
                    session,
                    tenant_id=tenant_id,
                    event=integrations.RECORDING_READY_EVENT,
                    data={"call_id": str(call_id)},
                )
            log.warning("voice_recording_linked_late", extra={"call_id": str(call_id)})


async def _clear(
    wanted: records.Wanted, before: datetime, statement: str, *, link_audio: bool = False
) -> int:
    done = 0
    while True:
        batch = await records.scan_calls(wanted, since=before, cap=PRUNE_CAP)
        by_tenant: dict[UUID, list[UUID]] = {}
        for tenant_id, call_id in batch:
            by_tenant.setdefault(tenant_id, []).append(call_id)
        for tenant_id, ids in by_tenant.items():
            async with tenant_session(tenant_id) as session:
                if link_audio:
                    await _link_late_audio(session, tenant_id=tenant_id, ids=ids)
                done += rowcount_of(await session.execute(text(statement), {"ids": ids})) or 0
        if len(batch) < PRUNE_CAP:
            return done


__all__ = [
    "CONTENT_KEPT",
    "PRUNE_HOUR",
    "PRUNE_MINUTE",
    "REPORT_GRACE",
    "ROW_KEPT",
    "SWEEP_MINUTES",
    "apply_event",
    "close_if_whole",
    "prune_voice_calls",
    "settle_carrier_event",
    "sweep_voice_calls",
]
