"""Having one recorded call heard again, and reading it beside its transcript (D-1175).

For an operator judging a speech service on real calls. It is never the client's: the client is
not shown it, and what it costs is ours. `workers/recording_hearings` sends the recording and
takes the words.

A CALLER'S VOICE GOES TO ANOTHER COMPANY, so an account qualifies only as it does for having live
calls heard there: it is on the operator's test list, or clients have been told. The switch that
turns live hearing on is not asked: this is how that switch is decided.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_UP, Decimal
from typing import Any, Final, Literal, cast
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import mayna_hearing

from apps.api.billing.cost_attestations import attested_costs
from apps.api.billing.models import RECORDING_HEARING_UNIT_TYPE
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings, tenant_id_list
from apps.api.crm.hearing_compare import Compared, Line, compare
from apps.api.db.base import uuid7
from apps.api.engine.clear_companies import KOYAL
from apps.api.engine.mayna_recordings import Failure, HeardAnswer, Side
from apps.api.reliability.service import enqueue_outbox

#: The ARQ name of `workers/recording_hearings.send_recording_hearing`.
SEND_JOB: Final = "send_recording_hearing"
#: What a minute costs us (`billing/cost_attestations`), the same live and recorded.
PRICE_SUBJECT: Final = "mayna_hearing_inr_min"
#: The companies that hear, as an operator reads them.
_NAMES: Final = {mayna_hearing.PROVIDER: "Mayna", "sarvam": "Sarvam"}
SECOND_BY: Final = _NAMES[mayna_hearing.PROVIDER]
_PAISA: Final = Decimal("0.01")
_LEDGER_QTY: Final = Decimal("0.0001")

WhyNot = Literal[
    "account_not_saved",
    "account_not_allowed",
    "no_price",
    "no_recording",
    "other_engine",
]
State = Literal["off", "ready", "waiting", "heard", "failed"]

_REFUSED: Final[dict[WhyNot, str]] = {
    "account_not_saved": "The Plivo speech account is not saved yet.",
    "account_not_allowed": "This account is not on Mayna's test list, and clients have not been "
    "told about Mayna yet.",
    "no_price": "Nobody has entered what a minute of Mayna costs us.",
    "no_recording": "There is no recording of this call to hear.",
    "other_engine": "Only calls our own call service ran can be heard again: their recordings "
    "keep the two people apart.",
}


@dataclass(frozen=True, slots=True)
class Switches:
    """The three settings of Mayna's hearing that this reads."""

    test_accounts: frozenset[UUID]
    disclosed: bool


def switches() -> Switches:
    """By name with a default, because the settings are live hearing's."""
    settings = get_settings()
    return Switches(
        test_accounts=tenant_id_list(
            getattr(settings, "mayna_hearing_test_tenant_ids", None),
            unreadable="mayna_hearing_test_tenant_ids_unparseable",
        ),
        disclosed=bool(getattr(settings, "mayna_hearing_disclosed", False)),
    )


def account_refused(tenant_id: UUID) -> WhyNot | None:
    """Why this account's recordings may not be sent, or None when they may."""
    if not KOYAL.key_saved():
        return "account_not_saved"
    held = switches()
    allowed = held.disclosed or tenant_id in held.test_accounts
    return None if allowed else "account_not_allowed"


async def price_per_minute(session: AsyncSession) -> Decimal | None:
    held = (await attested_costs(session, at=datetime.now(UTC))).get(PRICE_SUBJECT)
    return held.value if held is not None else None


@dataclass(frozen=True, slots=True)
class HearingState:
    state: State
    #: What stops it being asked now; None when it can be.
    why_not: WhyNot | None
    #: About what asking costs us.
    cost_inr: Decimal | None
    failure: Failure | None = None
    #: Who heard the caller on the call itself, in turn; empty when the call does not say.
    transcript_by: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class _Askable:
    why_not: WhyNot | None
    cost_inr: Decimal | None
    languages: list[str]
    transcript_by: tuple[str, ...]


def heard_live(ending: object) -> tuple[str, ...]:
    """Who heard the call, from what our loop reported at its end (`calls.ending`). Never guessed:
    a call that does not say may have been heard by either."""
    told = ending if isinstance(ending, dict) else {}
    first = str(told.get("heard_by") or "")
    if not first:
        return ()
    by = [first, "sarvam"] if told.get("heard_instead") else [first]
    return tuple(_NAMES.get(company, company) for company in dict.fromkeys(by))


async def _askable(session: AsyncSession, *, tenant_id: UUID, call_id: UUID) -> _Askable:
    row = (
        await session.execute(
            text(
                "SELECT c.recording_url IS NOT NULL, c.duration_s, c.engine_call_id, "
                "a.language_primary, a.languages_extra, c.ending FROM calls c "
                "JOIN agents a ON a.id = c.agent_id WHERE c.id = :id"
            ),
            {"id": call_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Call")
    recorded, seconds, handle, language, more, ending = row
    languages = [str(language), *(more or [])]
    price = await price_per_minute(session)
    why = account_refused(tenant_id)
    if why is None:
        if price is None:
            why = "no_price"
        elif not recorded or not seconds:
            why = "no_recording"
        elif not str(handle).startswith("pipecat:"):
            why = "other_engine"
    cost = None
    if price is not None and seconds:
        cost = (price * int(seconds) / 60).quantize(_PAISA, rounding=ROUND_UP)
    return _Askable(why, cost, languages, heard_live(ending))


async def read_state(session: AsyncSession, *, tenant_id: UUID, call_id: UUID) -> HearingState:
    may = await _askable(session, tenant_id=tenant_id, call_id=call_id)
    last = (
        await session.execute(
            text(
                "SELECT status, failure FROM recording_hearings WHERE call_id = :id "
                "ORDER BY (status <> 'failed') DESC, asked_at DESC LIMIT 1"
            ),
            {"id": call_id},
        )
    ).first()
    state: State = "ready" if may.why_not is None else "off"
    failure = None
    if last is not None:
        status, failure = last
        state = "waiting" if status in ("queued", "sent") else cast("State", status)
    return HearingState(state, may.why_not, may.cost_inr, failure, may.transcript_by)


async def ask(session: AsyncSession, *, tenant_id: UUID, call_id: UUID, asked_by: UUID) -> bool:
    """Queue it. False when it is already on its way or heard: a second press costs nothing."""
    may = await _askable(session, tenant_id=tenant_id, call_id=call_id)
    if may.why_not is not None:
        raise ProblemError.business_rule(f"hearing_{may.why_not}", _REFUSED[may.why_not])
    hearing_id = await session.scalar(
        text(
            "INSERT INTO recording_hearings (id, tenant_id, call_id, languages, asked_by) "
            "VALUES (:id, :tid, :cid, :languages, :by) "
            "ON CONFLICT (call_id) WHERE status <> 'failed' DO NOTHING RETURNING id"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "cid": call_id,
            "languages": may.languages,
            "by": asked_by,
        },
    )
    if hearing_id is None:
        return False
    await enqueue_outbox(
        session,
        job=SEND_JOB,
        payload={"tenant_id": str(tenant_id), "hearing_id": str(hearing_id)},
    )
    return True


# --- the answer ---------------------------------------------------------------------------------


async def fail(session: AsyncSession, *, hearing_id: UUID, failure: Failure) -> bool:
    """Close one that is still waiting. False when it had already ended."""
    closed = await session.scalar(
        text(
            "UPDATE recording_hearings SET status = 'failed', failure = :why, ended_at = now(), "
            "updated_at = now() WHERE id = :id AND status IN ('queued', 'sent') RETURNING id"
        ),
        {"id": hearing_id, "why": failure},
    )
    return closed is not None


async def _meter(
    session: AsyncSession, *, tenant_id: UUID, hearing_id: UUID, answer: HeardAnswer
) -> None:
    """What it cost us, once. A cost nobody entered is left out rather than written as nothing."""
    await session.execute(
        text(
            "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, unit_cost_paid, "
            "ref, occurred_at, meta, created_at) VALUES (:id, :tid, NULL, :unit, :qty, :cost, "
            ":ref, now(), CAST(:meta AS jsonb), now()) "
            "ON CONFLICT (tenant_id, unit_type, ref) WHERE ref IS NOT NULL AND call_id IS NULL "
            "DO NOTHING"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "unit": RECORDING_HEARING_UNIT_TYPE,
            "qty": (Decimal(answer.seconds) / 60).quantize(_LEDGER_QTY, rounding=ROUND_UP),
            "cost": await price_per_minute(session),
            "ref": f"hearing:{hearing_id}",
            "meta": json.dumps({"provider": mayna_hearing.PROVIDER, "seconds": answer.seconds}),
        },
    )


async def take(
    session: AsyncSession, *, tenant_id: UUID, hearing_id: UUID, answer: HeardAnswer
) -> str:
    """Keep what came back. The cost is recorded whatever became of the asking: an erasure deletes
    it, and its words are then dropped here. One closed for want of an answer takes a late one."""
    if answer.failure is not None:
        closed = await fail(session, hearing_id=hearing_id, failure=answer.failure)
        return "failed" if closed else "dropped"
    await _meter(session, tenant_id=tenant_id, hearing_id=hearing_id, answer=answer)
    kept = await session.scalar(
        text(
            "UPDATE recording_hearings h SET status = 'heard', failure = NULL, "
            "words = CAST(:words AS jsonb), heard_s = :seconds, api_id = :api, "
            "ended_at = now(), updated_at = now() "
            "WHERE h.id = :id AND h.status <> 'heard' AND NOT EXISTS ("
            " SELECT 1 FROM recording_hearings o WHERE o.call_id = h.call_id AND o.id <> h.id "
            " AND o.status <> 'failed') RETURNING h.id"
        ),
        {
            "id": hearing_id,
            "words": json.dumps([piece.model_dump() for piece in answer.pieces]),
            "seconds": answer.seconds,
            "api": answer.api_id,
        },
    )
    return "heard" if kept is not None else "dropped"


# --- side by side -------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class BothHeard:
    caller: Compared
    agent: Compared


def _heard(words: Sequence[dict[str, Any]], side: Side) -> list[Line]:
    return [Line(w["text"], w["start_ms"], w["end_ms"]) for w in words if w["side"] == side]


async def side_by_side(session: AsyncSession, call_id: UUID) -> BothHeard:
    """RAW words of both hearings: only behind `calls:read_raw` and an audit row."""
    words = await session.scalar(
        text("SELECT words FROM recording_hearings WHERE call_id = :id AND status = 'heard'"),
        {"id": call_id},
    )
    if words is None:
        raise ProblemError.not_found("Second hearing")
    turns = (
        await session.execute(
            text(
                "SELECT speaker, text, CASE WHEN start_approximate THEN NULL ELSE start_ms END, "
                "end_ms FROM transcript_turns WHERE call_id = :id ORDER BY idx"
            ),
            {"id": call_id},
        )
    ).all()

    def ours(side: Side) -> list[Line]:
        return [Line(said, start, end) for speaker, said, start, end in turns if speaker == side]

    return BothHeard(
        caller=compare(ours("caller"), _heard(words, "caller")),
        agent=compare(ours("agent"), _heard(words, "agent")),
    )


__all__ = [
    "PRICE_SUBJECT",
    "SECOND_BY",
    "SEND_JOB",
    "BothHeard",
    "HearingState",
    "State",
    "Switches",
    "WhyNot",
    "account_refused",
    "ask",
    "fail",
    "heard_live",
    "price_per_minute",
    "read_state",
    "side_by_side",
    "switches",
    "take",
]
