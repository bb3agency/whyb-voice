"""A change of a client's booking settings, and everything that follows one: the same for the page's
own form and for the cards of Follow-ups that switch a part of it (D-1418)."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.appointments import calendar_sync, messages, rules, service
from apps.api.appointments import settings as own
from apps.api.appointments.agents import agents_follow
from apps.api.core.errors import ProblemError
from apps.api.whatsapp import booking_messages


async def apply(session: AsyncSession, changes: Mapping[str, Any], *, tenant_id: UUID) -> None:
    """Save the named settings, refuse what cannot go together, and plan every booking again."""
    was = await own.resolve(session, tenant_id=tenant_id)
    before = (was.shown, await messages.uses_whatsapp(session, was))
    await own.save(session, tenant_id=tenant_id, changes=changes)
    await _whatsapp_can_go(session, changes, tenant_id=tenant_id)
    if changes.keys() & {"reminder_on", "reminder_by", "reminder_minutes", "reply_wait_minutes"}:
        the_call_still_fits((await own.resolve(session, tenant_id=tenant_id)).figures)
    await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    await calendar_sync.ensure_rows(session, tenant_id=tenant_id)
    now_is = await own.resolve(session, tenant_id=tenant_id)
    if (now_is.shown, await messages.uses_whatsapp(session, now_is)) != before:
        await agents_follow(session)


#: The settings that decide whether a WhatsApp is sent.
_ABOUT_WHATSAPP: Final = frozenset(
    {
        "booked_message_on",
        "reminder_on",
        "reminder_by",
        "late_on",
        "late_by",
        "after_on",
        "after_by",
    }
)


async def _whatsapp_can_go(
    session: AsyncSession, changes: Mapping[str, Any], *, tenant_id: UUID
) -> None:
    """A WhatsApp is chosen only where one can be sent, so a choice never stands for messages that
    cannot exist; and Meta is sent the messages this account does not have yet."""
    if not _ABOUT_WHATSAPP & changes.keys():
        return
    if not messages.wants_whatsapp(await own.resolve(session, tenant_id=tenant_id)):
        return
    if (await messages.connection(session))["state"] in ("not_connected", "provider_setup"):
        raise ProblemError.business_rule(
            "whatsapp_not_connected",
            "Connect your WhatsApp first. These messages go from your own number.",
            remediation="Open Integrations and connect WhatsApp.",
        )
    await booking_messages.ensure_submitted(session, tenant_id=tenant_id)


def the_call_still_fits(figures: rules.Figures) -> None:
    """With both chosen, the wait for a reply has to leave time for the call after it."""
    if not figures.reminder_on or figures.reminder_by != "both":
        return
    if figures.reply_wait_minutes > figures.longest_wait:
        raise ProblemError.business_rule(
            "appointment_reply_wait_too_long",
            "That leaves no time for the call after the WhatsApp.",
            remediation="Remind them earlier, or wait less for their reply.",
        )


__all__ = ["apply", "the_call_still_fits"]
