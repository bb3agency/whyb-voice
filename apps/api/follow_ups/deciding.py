"""The ready-made Follow-up for people a call left undecided (D-1418).

Messages and not calls: an enquiry lets a business call for seven days, and this goes on for weeks.
It starts from what the call meant (`standing.undecided`), sends each approved message on its day,
then tells the team and stops. The days a client starts with are the console's; the messages are its
own, or the ones of ours that are not sent by themselves.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import service, starters
from apps.api.follow_ups.models import DECIDING_STARTER
from apps.api.whatsapp import graph, templates

NAME: Final = "Still deciding"
#: What the team reads when the messages are over.
WHY_TOLD: Final = "Still deciding after every message. Ring them if you want to."
MAX_MESSAGES: Final = 5
#: Days past the last message a run may still need: quiet time and nights move a message on.
_SPARE_DAYS: Final = 7


@dataclass(frozen=True, slots=True)
class Message:
    """One message and its day, counted from the call."""

    after_days: int
    template_id: UUID
    values: list[d.TemplateValue]


@dataclass(frozen=True, slots=True)
class Choice:
    """An approved message it may send."""

    template_id: UUID
    name: str
    language: str
    body: str
    replies: tuple[str, ...]
    values: list[d.TemplateValue]
    #: Every blank of it can be filled by itself; one that cannot is not offered as a start.
    fills_itself: bool


def _refuse(detail: str, remediation: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code="situation_choice_invalid",
        title="These messages cannot be used",
        detail=detail,
        remediation=remediation,
    )


def definition_for(messages: Sequence[Message]) -> tuple[d.AnyTrigger, list[d.AnyStep], d.Settings]:
    """Each message after a wait from the one before it, then the team is told."""
    if not 1 <= len(messages) <= MAX_MESSAGES:
        raise _refuse(f"Choose between one and {MAX_MESSAGES} messages.", "Choose at least one.")
    days = [m.after_days for m in messages]
    if days != sorted(set(days)) or days[0] < 1:
        raise _refuse("Each message needs a later day than the one before it.", "Change the days.")
    if len({m.template_id for m in messages}) != len(messages):
        raise _refuse(
            "Nobody gets the same message twice, so each day needs its own.",
            "Choose another message for one of the days.",
        )
    raw: list[dict[str, Any]] = []
    before = 0
    for place, message in enumerate(messages, start=1):
        following = f"w{place + 1}" if place < len(messages) else "told"
        raw.append(
            {
                "id": f"w{place}",
                "kind": "wait",
                "days": message.after_days - before,
                "next": f"m{place}",
            }
        )
        raw.append(
            {
                "id": f"m{place}",
                "kind": "whatsapp",
                "template_id": str(message.template_id),
                "values": [v.model_dump(mode="json") for v in message.values],
                "next": {"sent": following, "not_sent": following},
            }
        )
        before = message.after_days
    raw.append({"id": "told", "kind": "tell_team", "why": WHY_TOLD, "next": None})
    trigger = d.CallEndedTrigger(kind="call_ended", answers=["undecided"])
    last = days[-1]
    settings = d.Settings(max_days=max(last + 1, min(d.day_limit(), last + _SPARE_DAYS)))
    return trigger, d.load_steps(raw), settings


def messages_of(steps: Sequence[d.AnyStep]) -> list[tuple[int, d.WhatsAppStep]]:
    """Its messages with their days from the call, as somebody may have changed them since."""
    found, day = [], 0
    for step in steps:
        if isinstance(step, d.WaitStep):
            day += step.days or 0
        elif isinstance(step, d.WhatsAppStep):
            found.append((day, step))
    return found


async def choices(session: AsyncSession) -> list[Choice]:
    """The approved messages of the connected WhatsApp, the business's own first."""
    from apps.api.campaigns.notes import account_fields
    from apps.api.crm.swipe import connected_account

    account = await connected_account(session)
    if account is None:
        return []
    rows = (
        await session.execute(
            text(
                "SELECT id, name, language, body, variables, "
                "CASE WHEN origin = 'client' THEN button END AS button FROM whatsapp_templates "
                "WHERE account_id = :aid AND status = 'approved' "
                "AND coalesce(purpose, '') <> ALL(:by_us) "
                "ORDER BY origin = 'whyb', name, language LIMIT :n"
            ),
            {
                "aid": account.id,
                "by_us": list(templates.SENT_BY_US),
                "n": templates.MAX_TEMPLATES_PER_ACCOUNT,
            },
        )
    ).all()
    fields = starters.date_fields(await account_fields(session)) if rows else ()
    out = []
    for row in rows:
        raw = starters.template_values(
            list(row.variables or []), str(row.body), fields, account.display_phone_number
        )
        out.append(
            Choice(
                template_id=row.id,
                name=str(row.name),
                language=str(row.language),
                body=str(row.body),
                replies=graph.replies(row.button),
                values=[d.TemplateValue.model_validate(one) for one in raw],
                fills_itself=all(one["source"] != "text" or one.get("text") for one in raw),
            )
        )
    return out


def days_to_start_with() -> list[int]:
    platform = get_settings()
    days = (
        platform.still_deciding_first_days,
        platform.still_deciding_second_days,
        platform.still_deciding_third_days,
    )
    return sorted({min(day, d.day_limit() - 1) for day in days if day >= 1})


def start_with(offered: Sequence[Choice]) -> list[Message]:
    """What a client that chose nothing begins with: as many of its messages as there are days, one
    language of each, and only those every blank of which can be filled."""
    ready: dict[str, Choice] = {}
    for choice in offered:
        if choice.fills_itself:
            ready.setdefault(choice.name, choice)
    return [
        Message(day, choice.template_id, choice.values)
        for day, choice in zip(days_to_start_with(), ready.values(), strict=False)
    ]


async def find(session: AsyncSession) -> service.Row | None:
    found = await session.scalar(
        text("SELECT id FROM follow_ups WHERE starter = :key ORDER BY created_at, id LIMIT 1"),
        {"key": DECIDING_STARTER},
    )
    return None if found is None else await service.get(session, UUID(str(found)), lock=True)


async def save(
    session: AsyncSession, *, tenant_id: UUID, messages: Sequence[Message], user_id: UUID | None
) -> service.Row:
    """Make it, or give it these messages, as a draft. Two presses at once make one."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"follow-up-deciding:{tenant_id}"},
    )
    trigger, steps, settings = definition_for(messages)
    held = await find(session)
    if held is None:
        return await service.create(
            session,
            tenant_id=tenant_id,
            name=NAME,
            trigger=trigger,
            steps=steps,
            settings=settings,
            starter=DECIDING_STARTER,
            user_id=user_id,
        )
    return await service.save_draft(
        session,
        held.id,
        trigger=held.trigger,
        steps=steps,
        settings=held.settings.model_copy(update={"max_days": settings.max_days}),
    )


__all__ = [
    "MAX_MESSAGES",
    "NAME",
    "WHY_TOLD",
    "Choice",
    "Message",
    "choices",
    "days_to_start_with",
    "definition_for",
    "find",
    "messages_of",
    "save",
    "start_with",
]
