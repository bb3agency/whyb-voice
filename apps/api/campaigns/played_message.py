"""What a campaign plays instead of its agent talking (D-1335, `docs/PLAY-A-MESSAGE.md`).

The choice is the campaign's and hides the goal, files, script and notes without touching them.
A message is made by `workers/campaign_messages` and never changed: a new one is a new row, and it
takes over only once it is ready, so no call ever waits for one or plays half of one.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.phone_sound import seconds_of

from apps.api.agents.engine_choice import require_engine_choice
from apps.api.agents.voice_names import client_voice_names
from apps.api.agents.voice_tuning import take_client_preview
from apps.api.billing.rates import PREPAID_TIERS
from apps.api.billing.service import plan_tier_of
from apps.api.compliance.call_notices import read_account_notices
from apps.api.compliance.call_purpose import ScriptPart, lint
from apps.api.core.client_features import refuse_switched_off
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.engine import get_engine
from apps.api.engine.played import PlayedMessage, PlaysMessages, steps_of
from apps.api.reliability.service import enqueue_outbox

log = get_logger(__name__)

#: `workers/campaign_messages.make_campaign_message`.
MAKE_JOB: Final = "make_campaign_message"
#: Making one takes seconds. Past this its job is gone, and the screen must not wait for good.
STALE_AFTER: Final = timedelta(minutes=10)
FILE_NAME_MAX: Final = 120
#: The browser sends one channel of 16-bit sound at 16,000 samples a second; 24,000 is taken too.
_BYTES_A_SECOND: Final = 48_000

State = Literal["making", "ready", "failed"]
Problem = Literal["not_made", "too_long", "no_words", "part_unheard", "unreadable"]

#: Why a message could not be made, as its owner reads it.
PROBLEMS: Final[Mapping[Problem, str]] = {
    "not_made": "We could not make this message. Try again.",
    "too_long": "This message is too long. Make it shorter.",
    "no_words": "We could not hear any words in this recording. Try another one.",
    "part_unheard": ("We could not hear the words in part of this recording. Try a clearer one."),
    "unreadable": "We could not read this file. Try another one.",
}

MESSAGE_MISSING: Final = "message_missing"
MESSAGE_MAKING: Final = "message_making"
MESSAGE_PROMOTIONAL: Final = "message_promotional"
MESSAGE_NEEDS_NOTICE: Final = "message_needs_notice"
MESSAGE_CANNOT_PLAY: Final = "message_cannot_play"
MESSAGE_NEEDS_CREDIT: Final = "message_needs_credit"

_REASONS: Final[Mapping[str, str]] = {
    MESSAGE_MISSING: "Add the message this campaign plays.",
    MESSAGE_MAKING: "The message is still being made.",
    MESSAGE_PROMOTIONAL: (
        "The message talks about offers or selling. WHYB Voice places service calls only. Take "
        "the offer out of the message."
    ),
    MESSAGE_NEEDS_NOTICE: (
        "Your calls now say they are from an AI assistant. Make this message again so that it "
        "says so too."
    ),
    MESSAGE_CANNOT_PLAY: "Messages cannot be played right now. Let the agent talk, or try later.",
    MESSAGE_NEEDS_CREDIT: (
        "Message calls are paid from a credit balance, and this account pays by invoice. Contact "
        "us to set them up."
    ),
}

CAMPAIGN_DELETED: Final = "message_campaign_deleted"
CAMPAIGN_ARCHIVED: Final = "message_campaign_archived"
CAMPAIGN_STOPPED: Final = "message_campaign_stopped"
#: Why the message cannot be played to somebody again, and what to do; a rule not here has its
#: sentence in `_REASONS`.
_NOT_AGAIN: Final[Mapping[str, str]] = {
    CAMPAIGN_DELETED: (
        "This campaign was deleted, so there is no message to play. To have your agent talk to "
        "them, use Make a call."
    ),
    CAMPAIGN_ARCHIVED: (
        "This campaign is archived, so its message is not played. Restore the campaign first."
    ),
    CAMPAIGN_STOPPED: (
        "This campaign was stopped, so its message is not played. Start the campaign again first."
    ),
    MESSAGE_MISSING: "This campaign has no message to play. Add one to the campaign first.",
    MESSAGE_MAKING: "This campaign's message is still being made. Try again in a minute.",
}


@dataclass(frozen=True, slots=True)
class Message:
    id: UUID
    source: Literal["typed", "recording"]
    state: State
    problem: Problem | None
    body: str | None
    begins_with: str | None
    voice_id: str | None
    voice_name: str | None
    file_name: str | None
    audio_key: str | None
    seconds: Decimal | None
    bars: tuple[int, ...]
    created_at: datetime


@dataclass(frozen=True, slots=True)
class View:
    plays_message: bool
    message: Message | None
    making: Message | None
    can_change: bool
    begins_with: str | None


_COLUMNS: Final = (
    "m.id, m.source, m.state, m.problem, m.body, m.begins_with, m.voice_id, m.file_name, "
    "m.audio_key, m.seconds, m.bars, m.created_at"
)
_CURRENT_SQL: Final = (
    f"SELECT {_COLUMNS} FROM campaigns c JOIN campaign_messages m ON m.id = c.message_id "
    "WHERE c.id = :cid"
)
_NEWEST_SQL: Final = (
    f"SELECT {_COLUMNS} FROM campaign_messages m WHERE m.campaign_id = :cid "
    "ORDER BY m.created_at DESC, m.id DESC LIMIT 1"
)


async def _read(session: AsyncSession, statement: str, campaign_id: UUID) -> Message | None:
    row = (await session.execute(text(statement), {"cid": campaign_id})).first()
    if row is None:
        return None
    state, problem = row.state, row.problem
    if state == "making" and row.created_at < datetime.now(UTC) - STALE_AFTER:
        state, problem = "failed", "not_made"
    names = await client_voice_names(session, [row.voice_id]) if row.voice_id else {}
    return Message(
        id=row.id,
        source=row.source,
        state=state,
        problem=problem,
        body=row.body,
        begins_with=row.begins_with,
        voice_id=row.voice_id,
        voice_name=names.get(row.voice_id),
        file_name=row.file_name,
        audio_key=row.audio_key,
        seconds=row.seconds,
        bars=tuple(row.bars or ()),
        created_at=row.created_at,
    )


async def notice_for(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID
) -> tuple[str | None, str]:
    """The AI sentence a typed message begins with, None while the account's notice is off, and
    the campaign's language. One of our voices says the typed words, so the notice is owed as on a
    talked call (hard rule 5). A recording is the owner's own voice."""
    # Imported here: `agents.service` reaches this package.
    from apps.api.agents.service import campaign_agent_row

    row = await campaign_agent_row(session, tenant_id=tenant_id, campaign_id=campaign_id)
    notices = await read_account_notices(session, tenant_id=tenant_id)
    said = str(row["ai_disclosure_line"] or "").strip()
    return (said or None) if notices.ai else None, str(row["language_primary"])


async def _open(
    session: AsyncSession, campaign_id: UUID, *, lock: bool = False
) -> tuple[bool, bool]:
    """(plays a message, may be changed). An archived campaign is read and not changed."""
    row = (
        await session.execute(
            text(
                "SELECT plays_message, archived_at IS NULL FROM campaigns WHERE id = :cid"
                + (" FOR NO KEY UPDATE" if lock else "")
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign")
    if lock and not row[1]:
        raise ProblemError.business_rule(
            "campaign_message_closed",
            "This campaign is archived.",
            remediation="Restore it first, then change its message.",
        )
    return bool(row[0]), bool(row[1])


async def read_view(session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID) -> View:
    plays, can_change = await _open(session, campaign_id)
    current = await _read(session, _CURRENT_SQL, campaign_id)
    newest = await _read(session, _NEWEST_SQL, campaign_id)
    waiting = newest is not None and newest.state != "ready"
    begins_with, _ = await notice_for(session, tenant_id=tenant_id, campaign_id=campaign_id)
    return View(
        plays_message=plays,
        message=current,
        making=newest if waiting else None,
        can_change=can_change,
        begins_with=begins_with,
    )


async def set_plays(session: AsyncSession, *, campaign_id: UUID, plays_message: bool) -> None:
    """Changes what the next dial does, in any state of the campaign. Calls already placed are
    not touched, and neither is anything the choice hides."""
    await _open(session, campaign_id, lock=True)
    if plays_message and not offered():
        raise refuse_switched_off()
    await session.execute(
        text("UPDATE campaigns SET plays_message = :plays, updated_at = now() WHERE id = :cid"),
        {"plays": plays_message, "cid": campaign_id},
    )


async def copy_to(session: AsyncSession, *, source_id: UUID, target_id: UUID) -> None:
    """A copied campaign does on its calls what its source does, and plays the same message. The
    sound is the same object: none is deleted while the account lives."""
    await session.execute(
        text(
            "WITH copied AS (INSERT INTO campaign_messages (id, tenant_id, campaign_id, source, "
            "state, body, begins_with, voice_id, file_name, audio_key, seconds, bars, created_by) "
            "SELECT :id, m.tenant_id, :target, m.source, m.state, m.body, m.begins_with, "
            "m.voice_id, m.file_name, m.audio_key, m.seconds, m.bars, m.created_by "
            "FROM campaigns s JOIN campaign_messages m ON m.id = s.message_id "
            "WHERE s.id = :source RETURNING id) "
            "UPDATE campaigns n SET plays_message = s.plays_message, "
            "message_id = (SELECT id FROM copied) FROM campaigns s "
            "WHERE n.id = :target AND s.id = :source"
        ),
        {"id": uuid7(), "target": target_id, "source": source_id},
    )


async def _ask_for(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    message_id: UUID,
    by: UUID | None,
    **columns: str | None,
) -> None:
    held = {"voice_id": None, "file_name": None, "body": None, "begins_with": None} | columns
    await session.execute(
        text(
            "INSERT INTO campaign_messages (id, tenant_id, campaign_id, source, body, begins_with, "
            "voice_id, file_name, created_by) SELECT :id, :tid, :cid, :source, :body, "
            ":begins_with, :voice_id, :file_name, u.id FROM (SELECT 1) one "
            "LEFT JOIN users u ON u.id = :by"
        ),
        {"id": message_id, "tid": tenant_id, "cid": campaign_id, "by": by, **held},
    )
    await enqueue_outbox(
        session,
        job=MAKE_JOB,
        payload={"tenant_id": str(tenant_id), "message_id": str(message_id)},
    )


async def make_typed(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    words: str,
    voice_id: str,
    by: UUID | None,
) -> UUID:
    if not offered():
        raise refuse_switched_off()
    said = " ".join(words.split())
    most = get_settings().played_message_max_chars
    if not said:
        raise ProblemError(
            kind="validation",
            code="message_empty",
            title="The message is empty",
            detail="Type what the call should say.",
        )
    if len(said) > most:
        raise ProblemError(
            kind="validation",
            code="message_too_long",
            title="The message is too long",
            detail=f"Keep it under {most:,} characters.",
        )
    await _open(session, campaign_id, lock=True)
    await require_engine_choice(
        session, get_engine(), voice_id=voice_id, model_id=None, tenant_id=tenant_id
    )
    begins_with, _ = await notice_for(session, tenant_id=tenant_id, campaign_id=campaign_id)
    # Each one is spoken at our cost, so it counts against the day's voice samples.
    await take_client_preview(tenant_id)
    message_id = uuid7()
    await _ask_for(
        session,
        tenant_id=tenant_id,
        campaign_id=campaign_id,
        message_id=message_id,
        by=by,
        source="typed",
        body=said,
        begins_with=begins_with,
        voice_id=voice_id,
    )
    return message_id


def most_upload_bytes() -> int:
    """The largest file a recording inside the longest message can be."""
    return (get_settings().played_message_max_seconds + 2) * _BYTES_A_SECOND


def refuse_unplayable(sound: bytes) -> None:
    seconds = seconds_of(sound)
    if not seconds:
        raise ProblemError(
            kind="validation",
            code="message_not_sound",
            title="We could not read this file",
            detail="It is not a sound we can play on a call.",
            remediation="Choose another recording.",
        )
    most = get_settings().played_message_max_seconds
    if seconds > most:
        raise ProblemError(
            kind="validation",
            code="message_too_long",
            title="The recording is too long",
            detail=f"Keep it under {most} seconds.",
        )


async def make_recording(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    message_id: UUID,
    file_name: str,
    by: UUID | None,
) -> None:
    """After the sound is stored under `message_id` (`storage.campaign_message_key`)."""
    await _open(session, campaign_id, lock=True)
    name = " ".join(file_name.split())[-FILE_NAME_MAX:] or "recording"
    await _ask_for(
        session,
        tenant_id=tenant_id,
        campaign_id=campaign_id,
        message_id=message_id,
        by=by,
        source="recording",
        file_name=name,
    )


def most_a_call_costs(seconds: Decimal) -> Decimal:
    settings = get_settings()
    steps = steps_of(seconds, settings.played_message_step_seconds)
    return steps * settings.played_message_step_inr


async def to_play(session: AsyncSession, campaign_id: UUID) -> tuple[bool, PlayedMessage | None]:
    """(plays a message, the one a dial placed now plays), at the price of now. Asked for each
    person as they are dialled, so a switch or a new message holds from the next call."""
    row = (
        await session.execute(
            text(
                "SELECT c.plays_message, m.id, m.audio_key, m.seconds FROM campaigns c "
                "LEFT JOIN campaign_messages m ON m.id = c.message_id AND m.state = 'ready' "
                "WHERE c.id = :cid"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None or not row[0]:
        return False, None
    # Off for every client: nothing to play, and still never its agent in the message's place.
    if row[1] is None or not offered():
        return True, None
    settings = get_settings()
    return True, PlayedMessage(
        message_id=row[1],
        audio_key=str(row[2]),
        seconds=Decimal(row[3]),
        step_seconds=settings.played_message_step_seconds,
        step_inr=settings.played_message_step_inr,
    )


def offered() -> bool:
    """The console's master switch of this feature (D-1403)."""
    return get_settings().client_played_message_on


def can_play() -> bool:
    if not offered():
        return False
    engine = get_engine()
    return isinstance(engine, PlaysMessages) and engine.plays_messages()


async def blockers(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, classification: str
) -> list[tuple[str, str]] | None:
    """Why the message cannot be played now, by rule and reason; None for a campaign whose agent
    talks. Asked at Start and again on every tick, in place of the script's own checks."""
    plays, _ = await _open(session, campaign_id)
    if not plays:
        return None
    if not offered():
        # Nothing the client could do to its message would let it play.
        return [(MESSAGE_CANNOT_PLAY, _REASONS[MESSAGE_CANNOT_PLAY])]
    rules: list[str] = []
    if not can_play():
        rules.append(MESSAGE_CANNOT_PLAY)
    if await plan_tier_of(session, tenant_id) not in PREPAID_TIERS:
        rules.append(MESSAGE_NEEDS_CREDIT)
    current = await _read(session, _CURRENT_SQL, campaign_id)
    if current is None or current.state != "ready":
        newest = await _read(session, _NEWEST_SQL, campaign_id)
        making = newest is not None and newest.state == "making"
        rules.append(MESSAGE_MAKING if making else MESSAGE_MISSING)
    else:
        if (
            classification != "promotional"
            and lint([ScriptPart("Message", current.body or "", "opening")]).blocks_launch
        ):
            rules.append(MESSAGE_PROMOTIONAL)
        if (
            current.source == "typed"
            and current.begins_with is None
            and (await read_account_notices(session, tenant_id=tenant_id)).ai
        ):
            rules.append(MESSAGE_NEEDS_NOTICE)
    return [(rule, _REASONS[rule]) for rule in rules]


@dataclass(frozen=True, slots=True)
class Again:
    """What a call placed because of an earlier played call does: play this to them."""

    campaign_id: UUID
    #: Whose call it is, for the gate and the call's own row; nobody talks on it.
    agent_id: UUID
    message: PlayedMessage


#: The played call `:call` and its campaign as that stands now. By the message too: a call placed
#: before the campaign was written on it still names what it played.
_PLAYED_CALL_SQL: Final = text(
    "SELECT c.id, c.agent_id, c.plays_message, c.status, c.archived_at IS NOT NULL AS archived, "
    "c.classification FROM calls k LEFT JOIN campaign_messages m ON m.id = k.played_message_id "
    "LEFT JOIN campaigns c ON c.id = COALESCE(k.campaign_id, m.campaign_id) "
    "WHERE k.id = :call AND k.direction = 'outbound' AND k.played_s IS NOT NULL"
)


async def was_played(session: AsyncSession, call_id: UUID) -> bool:
    return (await session.execute(_PLAYED_CALL_SQL, {"call": call_id})).first() is not None


async def plays_again(session: AsyncSession, call_id: UUID) -> bool:
    """Would a call back about `call_id` play a message, or be refused for want of one, rather
    than have an agent talk? For what a screen says before anybody presses anything."""
    row = (await session.execute(_PLAYED_CALL_SQL, {"call": call_id})).first()
    return row is not None and (row.id is None or bool(row.plays_message))


async def again(session: AsyncSession, *, tenant_id: UUID, call_id: UUID) -> Again | None:
    """What a call placed because of the call `call_id` plays (founder, 29 Dec 2026: "they should
    hear the message again"): the campaign's message of now, not the one that call played. None
    when no message was played on it, or the campaign's agent talks since, who talks here too.

    Raises, in words for the person who pressed, when there is no message to play: an agent they
    did not expect must never ring the person instead."""
    row = (await session.execute(_PLAYED_CALL_SQL, {"call": call_id})).first()
    if row is None or (row.id is not None and not row.plays_message):
        return None
    closed = (
        CAMPAIGN_DELETED
        if row.id is None
        else CAMPAIGN_ARCHIVED
        if row.archived
        else CAMPAIGN_STOPPED
        if row.status == "cancelled"
        else None
    )
    if closed is not None:
        raise ProblemError.business_rule(closed, _NOT_AGAIN[closed])
    campaign_id = UUID(str(row.id))
    held = await blockers(
        session, tenant_id=tenant_id, campaign_id=campaign_id, classification=row.classification
    )
    if held:
        rule, reason = held[0]
        raise ProblemError.business_rule(rule, _NOT_AGAIN.get(rule, reason))
    _, message = await to_play(session, campaign_id)
    if message is None:
        raise ProblemError.business_rule(MESSAGE_MISSING, _NOT_AGAIN[MESSAGE_MISSING])
    return Again(campaign_id=campaign_id, agent_id=UUID(str(row.agent_id)), message=message)


#: A person still waiting for one of the campaign's own tries has it now: rung by hand and again by
#: the campaign, they would hear the message once more than its tries allow.
_TAKE_THEIR_TRY_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'dialing', attempts = cc.attempts + 1, "
    "last_call_id = k.id, last_attempt_at = k.created_at, next_attempt_at = NULL, "
    "waiting_rule = NULL, waiting_reason = NULL, updated_at = now() FROM calls k "
    "WHERE k.id = :call AND cc.campaign_id = :cid AND cc.phone_e164 = k.to_e164 "
    "AND cc.status = 'pending' AND cc.included AND cc.attempts > 0"
)


async def file_again(session: AsyncSession, *, campaign_id: UUID, call_id: UUID) -> None:
    """The call `call_id`, being placed, is the campaign's: its results, its spending and, for
    somebody it was still to try, that try, settled as any other
    (`campaign_dispatch.resolve_campaign_contact`)."""
    await session.execute(
        text("UPDATE calls SET campaign_id = :cid WHERE id = :call"),
        {"cid": campaign_id, "call": call_id},
    )
    await session.execute(_TAKE_THEIR_TRY_SQL, {"cid": campaign_id, "call": call_id})


@dataclass(frozen=True, slots=True)
class PlayedResults:
    answered: int
    heard_all: int
    hung_up_early: int
    average_s: int | None


def heard_all_sql(alias: str) -> str:
    """`heard_all` over a row of `calls`; `:slack` is the console's."""
    return (
        f"({alias}.duration_s >= {alias}.played_s "
        f"- LEAST(CAST(:slack AS numeric), {alias}.played_s / 2))"
    )


async def results(session: AsyncSession, campaign_id: UUID) -> PlayedResults | None:
    """How a campaign's played calls went; None when it has none."""
    row = (
        await session.execute(
            text(
                "SELECT count(*) AS played, count(*) FILTER (WHERE k.status = 'completed') AS ok, "
                f"count(*) FILTER (WHERE k.status = 'completed' AND {heard_all_sql('k')}) "
                "AS heard, "
                "round(avg(k.duration_s) FILTER (WHERE k.status = 'completed')) AS average "
                "FROM calls k WHERE k.campaign_id = :cid AND k.played_s IS NOT NULL"
            ),
            {"cid": campaign_id, "slack": get_settings().played_message_heard_slack_seconds},
        )
    ).one()
    if not row.played:
        return None
    return PlayedResults(
        answered=row.ok,
        heard_all=row.heard,
        hung_up_early=row.ok - row.heard,
        average_s=int(row.average) if row.average is not None else None,
    )


def heard_all(*, duration_s: int | None, played_s: Decimal) -> bool:
    """Whether a played call lasted as long as its message, less the console's slack: never more
    than half of it, or a message of three seconds would be heard in no time at all."""
    slack = min(Decimal(get_settings().played_message_heard_slack_seconds), played_s / 2)
    return (duration_s or 0) >= played_s - slack


async def mark_ready(
    session: AsyncSession,
    *,
    message_id: UUID,
    body: str,
    audio_key: str,
    seconds: Decimal,
    bars: list[int],
) -> bool:
    """The message is made, and its campaign plays it from the next dial, unless one asked for
    later is already in place. False when it was no longer waited for."""
    done = await session.execute(
        text(
            "UPDATE campaign_messages SET state = 'ready', problem = NULL, body = :body, "
            "audio_key = :key, seconds = :seconds, bars = :bars, updated_at = now() "
            "WHERE id = :id AND state = 'making' RETURNING campaign_id"
        ),
        {"id": message_id, "body": body, "key": audio_key, "seconds": seconds, "bars": bars},
    )
    row = done.first()
    if row is None:
        return False
    await session.execute(
        text(
            "UPDATE campaigns c SET message_id = :id, updated_at = now() WHERE c.id = :cid "
            "AND NOT EXISTS (SELECT 1 FROM campaign_messages held, campaign_messages made "
            "WHERE held.id = c.message_id AND made.id = :id "
            "AND (held.created_at, held.id) > (made.created_at, made.id))"
        ),
        {"id": message_id, "cid": row[0]},
    )
    return True


async def mark_failed(session: AsyncSession, *, message_id: UUID, problem: Problem) -> None:
    await session.execute(
        text(
            "UPDATE campaign_messages SET state = 'failed', problem = :problem, updated_at = now() "
            "WHERE id = :id AND state = 'making'"
        ),
        {"id": message_id, "problem": problem},
    )


async def asked(session: AsyncSession, message_id: UUID) -> Mapping[str, Any] | None:
    """What a message still being made was asked to be."""
    row = (
        await session.execute(
            text(
                "SELECT campaign_id, source, body, begins_with, voice_id FROM campaign_messages "
                "WHERE id = :id AND state = 'making'"
            ),
            {"id": message_id},
        )
    ).first()
    return None if row is None else dict(row._mapping)


__all__ = [
    "CAMPAIGN_ARCHIVED",
    "CAMPAIGN_DELETED",
    "CAMPAIGN_STOPPED",
    "MAKE_JOB",
    "MESSAGE_CANNOT_PLAY",
    "MESSAGE_MAKING",
    "MESSAGE_MISSING",
    "MESSAGE_NEEDS_CREDIT",
    "PROBLEMS",
    "Again",
    "Message",
    "PlayedResults",
    "Problem",
    "View",
    "again",
    "asked",
    "blockers",
    "can_play",
    "copy_to",
    "file_again",
    "heard_all",
    "heard_all_sql",
    "make_recording",
    "make_typed",
    "mark_failed",
    "mark_ready",
    "most_a_call_costs",
    "most_upload_bytes",
    "notice_for",
    "offered",
    "plays_again",
    "read_view",
    "refuse_unplayable",
    "results",
    "set_plays",
    "to_play",
    "was_played",
]
