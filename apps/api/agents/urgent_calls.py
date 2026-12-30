"""Urgent callers (D-1380): who may use them, what the agent is told, and when the AI is asked what
is urgent for one business.

Nothing here knows an emergency, a trade or a number. What counts as urgent is written per agent by
the AI from what its business does (`workers/urgent_judgement`), kept in `agents.urgent_signs`, and
is the owner's from then on: they add, edit and remove signs, and a later judgement only ever
replaces the AI's own. The help number is the owner's, else the console's `emergency_number`.

`agents.urgent_judgement` holds the AI's whole answer and the state of the asking (`Judgement`).
Its `wrote` is what tells a sign the owner took off from one the AI never wrote: a sign it wrote
that is no longer stored was removed by a person, and goes to `removed` for good.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal, cast, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import UrgentCalls

from apps.api.agents.handoff import MAX_URGENT_SIGNS
from apps.api.core.settings import get_settings, tenant_id_list
from apps.api.reliability.service import enqueue_outbox, enqueue_outbox_once

#: The ARQ job (`workers/urgent_judgement`).
JOB: Final = "judge_urgent_calls"
#: Bumped when the question asked of the AI changes; a judgement of an older version is asked again.
JUDGEMENT_VERSION: Final = 1
#: `urgent_hand_over_for` naming every business.
EVERYBODY: Final = "all"

#: A judgement asked for, or running, longer than this has no live job behind it.
STALE_AFTER: Final = timedelta(minutes=15)

State = Literal["queued", "running", "done", "failed", "skipped"]
#: `opened`: the owner is looking at the setting. `changed`: what the judgement reads changed.
#: `scheduled`: the daily check found it behind the question we ask now, or never answered.
Trigger = Literal["opened", "changed", "scheduled"]


def urgent_open_to(tenant_id: UUID) -> bool:
    """May this business's agents put urgent callers through? The console's gate."""
    named = get_settings().urgent_hand_over_for or ""
    if EVERYBODY in (entry.strip().casefold() for entry in named.split(",")):
        return True
    return tenant_id in tenant_id_list(named, unreadable="urgent_hand_over_tenant_unparseable")


def help_number_of(stored: str | None) -> str:
    """The number a caller in danger is told first."""
    return (stored or "").strip() or get_settings().emergency_number


def signs_of(stored: object) -> tuple[str, ...]:
    """`agents.urgent_signs` as plain texts, in order. Read defensively: a call is composed from
    it, and one malformed entry must not cost a caller the rest."""
    if not isinstance(stored, list):
        return ()
    said = (sign.get("text") for sign in stored if isinstance(sign, dict))
    return tuple(text_ for text_ in said if isinstance(text_, str) and text_.strip())


_CONFIG_SQL: Final = (
    "SELECT a.urgent_signs, a.urgent_help_number FROM agents a WHERE a.id = :aid "
    "AND a.urgent_enabled AND EXISTS (SELECT 1 FROM agent_handoff_members m "
    "WHERE m.agent_id = a.id AND m.active AND m.takes_urgent)"
)


async def urgent_config(
    session: AsyncSession, agent_id: UUID, tenant_id: UUID
) -> UrgentCalls | None:
    """What the agent is told about urgent callers, or None: switched off, not open to this
    business, or nobody to ring. Whoever could be rung at this minute is not asked: the prompt is
    composed at publish, and each call is offered the tool only while somebody can be."""
    if not urgent_open_to(tenant_id):
        return None
    row = (await session.execute(text(_CONFIG_SQL), {"aid": agent_id})).first()
    if row is None:
        return None
    return UrgentCalls(signs=signs_of(row[0]), help_number=help_number_of(row[1]))


# --- the judgement --------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class JudgedSign:
    """One sign as the AI wrote it."""

    text: str
    #: The owner's own words it came from.
    evidence: str = ""
    #: How a caller with it might begin, in the agent's language, for the practice callers.
    said: str = ""


@dataclass(frozen=True, slots=True)
class Judgement:
    """`agents.urgent_judgement`."""

    state: State
    #: When the state last moved.
    at: datetime
    version: int = 0
    #: What the last finished judgement read, as a hash.
    inputs: str = ""
    #: Whether this business's callers can have something urgent; None when nothing it says tells.
    applies: bool | None = None
    #: One sentence to the owner on why, or why not.
    reason: str = ""
    #: The signs of the last answer.
    signs: tuple[JudgedSign, ...] = ()
    #: The agent's language when it was judged, which `JudgedSign.said` is written in.
    language: str = ""
    #: The signs of the AI's that were stored, as they were stored.
    wrote: tuple[str, ...] = ()
    #: Signs of the AI's a person took off or rewrote. Never written again.
    removed: tuple[str, ...] = ()
    #: Why the last one stopped without an answer.
    stop: str = ""

    @property
    def under_way(self) -> bool:
        return self.state in ("queued", "running")

    def as_json(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "at": self.at.isoformat(),
            "version": self.version,
            "inputs": self.inputs,
            "applies": self.applies,
            "reason": self.reason,
            "signs": [asdict(sign) for sign in self.signs],
            "language": self.language,
            "wrote": list(self.wrote),
            "removed": list(self.removed),
            "stop": self.stop,
        }


def _texts(raw: object) -> tuple[str, ...]:
    return tuple(t for t in raw if isinstance(t, str)) if isinstance(raw, list) else ()


def read_judgement(raw: object) -> Judgement | None:
    """The stored judgement; None for an agent nobody asked about, or a shape no longer read."""
    if not isinstance(raw, dict) or raw.get("state") not in get_args(State):
        return None
    try:
        at = datetime.fromisoformat(str(raw.get("at")))
    except ValueError:
        return None
    version, applies = raw.get("version"), raw.get("applies")
    signs = raw.get("signs")
    return Judgement(
        state=cast(State, raw["state"]),
        at=at if at.tzinfo is not None else at.replace(tzinfo=UTC),
        version=version if isinstance(version, int) else 0,
        inputs=str(raw.get("inputs") or ""),
        applies=applies if isinstance(applies, bool) else None,
        reason=str(raw.get("reason") or ""),
        signs=tuple(
            JudgedSign(s["text"], str(s.get("evidence") or ""), str(s.get("said") or ""))
            for s in (signs if isinstance(signs, list) else [])
            if isinstance(s, dict) and isinstance(s.get("text"), str)
        ),
        language=str(raw.get("language") or ""),
        wrote=_texts(raw.get("wrote")),
        removed=_texts(raw.get("removed")),
        stop=str(raw.get("stop") or ""),
    )


def folded(sign: str) -> str:
    """A sign with case, spacing and a closing mark gone: the same sign written twice."""
    return " ".join(sign.casefold().split()).rstrip(" .;,!")


@dataclass(frozen=True, slots=True)
class SignList:
    """What an agent's list becomes after a judgement."""

    stored: list[dict[str, str]]
    wrote: tuple[str, ...]
    removed: tuple[str, ...]


def removed_by_owner(stored: object, before: Judgement | None) -> tuple[str, ...]:
    """Every sign of the AI's that a person has taken off or rewritten so far."""
    if before is None:
        return ()
    kept = {folded(sign) for sign in signs_of(stored)}
    gone = [sign for sign in before.wrote if folded(sign) not in kept]
    return tuple({folded(sign): sign for sign in (*before.removed, *gone)}.values())


def with_judged_signs(
    stored: object, before: Judgement | None, judged: tuple[str, ...]
) -> SignList:
    """The owner's signs as they stand, then the AI's new ones in place of its old ones.

    A list the owner emptied stays empty: they read what the AI wrote and wanted none of it. One
    empty because the AI had found nothing, or saved before it had answered, is filled."""
    removed = removed_by_owner(stored, before)
    rows = [
        {"text": str(sign["text"]).strip(), "by": "ai" if sign.get("by") == "ai" else "owner"}
        for sign in (stored if isinstance(stored, list) else [])
        if isinstance(sign, dict) and isinstance(sign.get("text"), str) and sign["text"].strip()
    ]
    if not rows and removed:
        return SignList([], (), removed)
    owners = [row for row in rows if row["by"] == "owner"]
    taken = {folded(row["text"]) for row in owners} | {folded(sign) for sign in removed}
    wrote: list[str] = []
    for sign in judged:
        if folded(sign) in taken or len(owners) + len(wrote) >= MAX_URGENT_SIGNS:
            continue
        taken.add(folded(sign))
        wrote.append(sign)
    return SignList(
        [*owners, *({"text": sign, "by": "ai"} for sign in wrote)], tuple(wrote), removed
    )


async def held(session: AsyncSession, agent_id: UUID) -> tuple[bool, Judgement | None]:
    """Whether the agent is there, and its judgement, the row held for the write that follows."""
    row = (
        await session.execute(
            text(
                "SELECT urgent_judgement FROM agents WHERE id = :aid AND deleted_at IS NULL "
                "FOR NO KEY UPDATE"
            ),
            {"aid": agent_id},
        )
    ).first()
    return row is not None, read_judgement(row[0]) if row is not None else None


async def write_judgement(session: AsyncSession, agent_id: UUID, judgement: Judgement) -> None:
    await session.execute(
        text("UPDATE agents SET urgent_judgement = CAST(:j AS jsonb) WHERE id = :aid"),
        {"aid": agent_id, "j": json.dumps(judgement.as_json())},
    )


def due(judgement: Judgement | None, *, now: datetime) -> bool:
    """Should the owner's opening of the setting ask the AI? Not while an answer to the present
    question is held or on its way, nor again soon after one that failed: the screen asks each time
    it is read."""
    if judgement is None:
        return True
    if judgement.under_way:
        return now - judgement.at > STALE_AFTER
    if judgement.state == "done":
        return judgement.version != JUDGEMENT_VERSION
    wait = timedelta(minutes=get_settings().urgent_judgement_retry_minutes)
    return now - judgement.at > wait


async def queue_judgement(session: AsyncSession, *, tenant_id: UUID, agent_id: UUID) -> None:
    """Ask the AI to write this agent's signs, in the caller's transaction, unless `due` says not
    to. Safe to call on every read of the setting."""
    if not urgent_open_to(tenant_id):
        return
    now = datetime.now(UTC)
    found, judgement = await held(session, agent_id)
    if not found or not due(judgement, now=now):
        return
    asked = replace(judgement or Judgement("queued", now), state="queued", at=now)
    await write_judgement(session, agent_id, asked)
    await enqueue_outbox(session, job=JOB, payload=_payload(tenant_id, agent_id, "opened"))


def _payload(tenant_id: UUID, agent_id: UUID, trigger: Trigger) -> dict[str, Any]:
    return {"tenant_id": str(tenant_id), "agent_id": str(agent_id), "trigger": trigger}


#: Agents the AI has been asked about and whose owner may still use it.
_ASKED_SQL: Final = (
    "SELECT id, urgent_judgement FROM agents WHERE urgent_judgement IS NOT NULL "
    "AND deleted_at IS NULL ORDER BY id"
)


async def queue_on_change(
    session: AsyncSession, *, tenant_id: UUID, now: datetime | None = None
) -> int:
    """What a judgement is read from changed (`tenancy/business_copy.queue_on_change`, which calls
    this): queue one for each agent already judged. A judgement whose inputs did not change stops
    without asking the AI."""
    from apps.api.tenancy.business_copy import change_bucket

    if not urgent_open_to(tenant_id):
        return 0
    index, due_at = change_bucket(now or datetime.now(UTC))
    queued = 0
    for agent_id, _judgement in (await session.execute(text(_ASKED_SQL))).all():
        message = await enqueue_outbox_once(
            session,
            job=JOB,
            payload={**_payload(tenant_id, agent_id, "changed"), "due_at": due_at.isoformat()},
            dedupe_key=f"urgent-judgement-changed:{agent_id}:{index}",
        )
        queued += message is not None
    return queued


async def queue_behind(session: AsyncSession, *, tenant_id: UUID, day: str) -> int:
    """The daily check (`workers/business_copy`): queue each judgement of an older question, or
    that never got an answer, once a day."""
    if not urgent_open_to(tenant_id):
        return 0
    now, queued = datetime.now(UTC), 0
    for agent_id, raw in (await session.execute(text(_ASKED_SQL))).all():
        judgement = read_judgement(raw)
        if judgement is None or not due(judgement, now=now):
            continue
        message = await enqueue_outbox_once(
            session,
            job=JOB,
            payload=_payload(tenant_id, agent_id, "scheduled"),
            dedupe_key=f"urgent-judgement:{agent_id}:{day}:v{JUDGEMENT_VERSION}",
        )
        queued += message is not None
    return queued


async def practice_line(session: AsyncSession, agent_id: UUID) -> tuple[str, str] | None:
    """(sign, what a caller with it might say) for the practice caller with something urgent: the
    first sign still in use that the AI wrote a line for, in the language the agent speaks now."""
    row = (
        await session.execute(
            text(
                "SELECT urgent_signs, urgent_judgement, language_primary FROM agents "
                "WHERE id = :aid"
            ),
            {"aid": agent_id},
        )
    ).first()
    judgement = read_judgement(row[1]) if row is not None else None
    if row is None or judgement is None or judgement.language != row[2]:
        return None
    kept = {folded(sign) for sign in signs_of(row[0])}
    return next(
        ((s.text, s.said) for s in judgement.signs if s.said and folded(s.text) in kept), None
    )


# --- after a call ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class CallToReview:
    """What the reading of a finished call is told of urgent callers (`workers/step_progress`)."""

    signs: tuple[str, ...]
    help_number: str
    #: The agent put this caller through to a person, by either tool, or tried to.
    put_through: bool = False
    #: It did so with the urgent tool.
    as_urgent: bool = False


_CALL_SQL: Final = (
    "SELECT c.agent_id, "
    "EXISTS (SELECT 1 FROM handoff_attempts h WHERE h.source_call_id = c.id), "
    "EXISTS (SELECT 1 FROM handoff_attempts h WHERE h.source_call_id = c.id AND h.urgent) "
    "FROM calls c WHERE c.id = :cid"
)


async def call_to_review(
    session: AsyncSession, *, tenant_id: UUID, call_id: UUID
) -> CallToReview | None:
    """None for a call of an agent whose urgent calls are not on."""
    row = (await session.execute(text(_CALL_SQL), {"cid": call_id})).first()
    if row is None or row[0] is None:
        return None
    urgent = await urgent_config(session, row[0], tenant_id)
    if urgent is None:
        return None
    return CallToReview(
        signs=urgent.signs,
        help_number=urgent.help_number,
        put_through=bool(row[1]),
        as_urgent=bool(row[2]),
    )


__all__ = [
    "EVERYBODY",
    "JOB",
    "JUDGEMENT_VERSION",
    "CallToReview",
    "JudgedSign",
    "Judgement",
    "SignList",
    "Trigger",
    "call_to_review",
    "due",
    "folded",
    "held",
    "help_number_of",
    "practice_line",
    "queue_behind",
    "queue_judgement",
    "queue_on_change",
    "read_judgement",
    "removed_by_owner",
    "signs_of",
    "urgent_config",
    "urgent_open_to",
    "with_judged_signs",
    "write_judgement",
]
