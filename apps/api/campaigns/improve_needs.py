"""What waits for the owner on the account's Improve page: a few cards, each with one button.

A card stands only while its thing is true now, read by the rule of the screen its button opens, so
the count on the card is the count found there. They are ranked by what is already late or waiting,
then by how many people each one touches. The count on the Improve tab is the number of cards, from
this same read.

Each reader is offered only what their role may do, because a card that leads to a button they are
refused is one more thing in their way.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.mistake_fixes import Holder
from apps.api.agents.repair_map import REPAIRS
from apps.api.billing.plans import IST
from apps.api.callbacks.service import NOT_A_BOOKINGS_SQL
from apps.api.campaigns import account_improve
from apps.api.campaigns.account_improve import AccountMistake, NumberHealth
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.rbac import Permission
from apps.api.crm.lead_definition import WAITING_FOR_US_SQL
from apps.api.crm.stage_labels import stage_labels
from apps.api.teach.questions import Question, caller_questions

CardKind = Literal["ready", "callbacks", "question", "draft", "pip_off", "number"]
#: The people a card names.
NAMES_SHOWN: Final = 3
#: The kinds a caller's unanswered question may be behind (`repair_map`).
_OWNERS_KINDS: Final = tuple(k for k, r in REPAIRS.items() if "owner" in r.places)

#: Whether the reader's role holds a permission.
May = Callable[[Permission], bool]


@dataclass(frozen=True, slots=True)
class Card:
    kind: CardKind
    #: How many people it touches, which is also the number its title says.
    people: int
    #: Somebody is already waiting, or it is late.
    now: bool = False
    #: `ready`: the newest of them by first name, and the business's own name for their stage.
    names: tuple[str, ...] = ()
    stage: str | None = None
    #: `callbacks`: when the next one is due; past while `now`.
    next_at: datetime | None = None
    question: Question | None = None
    #: `draft` and `pip_off`: the mistake it is about, and for `pip_off` how many kinds wait.
    mistake: str | None = None
    mistakes: int = 0
    holder: Holder | None = None
    holder_name: str | None = None
    number: NumberHealth | None = None


def first_name(name: str) -> str:
    """What a person is called by: their first word, unless that is a title or an initial."""
    words = name.split()
    first = words[0] if words else ""
    return name.strip() if first.endswith(".") or len(first) < 3 else first


async def _ready(session: AsyncSession, tenant_id: UUID) -> list[Card]:
    """The people at the goal stage nobody of the business has got back to, whom the leads list
    filtered on `waiting` shows."""
    rows = (
        await session.execute(
            text(
                f"SELECT l.name, count(*) OVER () AS n FROM leads l "
                f"WHERE l.id IN (SELECT waiting.id FROM {WAITING_FOR_US_SQL} AS waiting) "
                "ORDER BY COALESCE(l.status_set_at, l.updated_at) DESC, l.id LIMIT :names"
            ),
            {"names": NAMES_SHOWN},
        )
    ).all()
    if not rows:
        return []
    return [
        Card(
            kind="ready",
            people=int(rows[0].n),
            now=True,
            names=tuple(first_name(str(r.name)) for r in rows if (r.name or "").strip()),
            stage=(await stage_labels(session, tenant_id=tenant_id)).get("hot"),
        )
    ]


async def _callbacks(session: AsyncSession, now: datetime) -> list[Card]:
    """The call-backs promised for today, or for a time that has passed. A later one asks nothing
    of anybody yet."""
    tomorrow = datetime.combine(now.astimezone(IST).date() + timedelta(days=1), time.min, IST)
    row = (
        await session.execute(
            text(
                "SELECT count(*) AS n, min(s.requested_at) AS next_at FROM scheduled_callbacks s "
                f"WHERE s.status = 'scheduled' AND {NOT_A_BOOKINGS_SQL} "
                "AND s.requested_at < :tomorrow"
            ),
            {"tomorrow": tomorrow},
        )
    ).one()
    if not row.n:
        return []
    return [Card(kind="callbacks", people=int(row.n), now=row.next_at <= now, next_at=row.next_at)]


async def _questions(
    session: AsyncSession, tenant_id: UUID, mistakes: list[AccountMistake]
) -> list[Card]:
    """The one question callers asked most, and each other one an agent guessed the answer to."""
    asked = await caller_questions(session, tenant_id=tenant_id)
    guessed = {m.mistake.question_key for m in mistakes if m.mistake.state == "owner_question"}
    return [
        Card(kind="question", people=q.callers, question=q)
        for at, q in enumerate(asked)
        if at == 0 or q.key in guessed
    ]


def _drafts(mistakes: list[AccountMistake], may: May) -> list[Card]:
    """A repair written for the owner to keep or discard, once per script it waits on."""
    found: dict[UUID, Card] = {}
    for m in mistakes:
        holder = m.mistake.fix_holder
        if m.mistake.state != "script_proposed" or not m.mistake.fix_waiting or holder is None:
            continue
        if may("leads:dispatch" if holder.kind == "campaign" else "org:manage"):
            found.setdefault(
                holder.id,
                Card(
                    kind="draft",
                    people=m.mistake.calls,
                    mistake=m.mistake.kind,
                    holder=holder,
                    holder_name=m.mistake.fix_holder_name,
                ),
            )
    return list(found.values())


def _pip_off(mistakes: list[AccountMistake]) -> list[Card]:
    waiting = [m.mistake for m in mistakes if m.mistake.state == "needs_pip"]
    if not waiting:
        return []
    worst = max(waiting, key=lambda m: m.calls)
    return [
        Card(
            kind="pip_off",
            people=worst.calls,
            mistake=worst.kind,
            mistakes=len({m.kind for m in waiting}),
        )
    ]


async def _numbers(session: AsyncSession, now: datetime) -> list[Card]:
    return [
        Card(kind="number", people=n.recent_placed - n.recent_answered, number=n)
        for n in await account_improve.number_health(session, now=now)
        if n.dropped
    ]


async def _mistakes(
    session: AsyncSession, tenant_id: UUID, now: datetime, may: May
) -> list[AccountMistake]:
    """The mistakes that could be the owner's. With Pip on that is a question only they can answer
    or an old draft, so only the agents that made a mistake of those kinds are read: this runs for
    the tab's count on every page of Performance."""
    if not await account_content_may_reach_models(session, tenant_id=tenant_id):
        return await account_improve.account_mistakes(session, now=now) if may("org:manage") else []
    drafted = await session.execute(
        text("SELECT DISTINCT kind FROM agent_mistake_fixes WHERE state = 'proposed'")
    )
    kinds = {*_OWNERS_KINDS, *(str(k) for k in drafted.scalars())}
    return await account_improve.account_mistakes(session, now=now, kinds=kinds)


async def needs_you(
    session: AsyncSession, *, tenant_id: UUID, may: May, now: datetime | None = None
) -> list[Card]:
    """Every card there is for this reader, the most pressing first."""
    moment = now or datetime.now(UTC)
    mistakes = await _mistakes(session, tenant_id, moment, may)
    cards = [
        *await _ready(session, tenant_id),
        *await _callbacks(session, moment),
        *(await _questions(session, tenant_id, mistakes) if may("kb:write") else []),
        *_drafts(mistakes, may),
        *(_pip_off(mistakes) if may("org:manage") else []),
        *await _numbers(session, moment),
    ]
    return sorted(cards, key=lambda c: (not c.now, -c.people))


__all__ = ["Card", "CardKind", "May", "first_name", "needs_you"]
