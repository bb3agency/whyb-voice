"""Tell every operator about the call mistakes the healer could not settle (D-1224).

Founder, 26 Dec 2026: the healer fixes the mistakes on real calls, "and when something can not be
fixed the admins have to be notified over a whatsapp message or a mail too".

Run by the hourly watch once it has opened and closed its items (`workers/call_mistake_watch`): one
email to every operator naming what is new, and the founder's WhatsApp where that is set up. The
ledger's `notify` row is what stops a second telling, written only once somebody was reached, so a
mail nobody got is sent again the next hour. The console's bell shows the same list
(`agents/mistakes_waiting`) until each is decided.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Final

from sqlalchemy import text

from apps.api.agents.mistake_board import ITEM_PLAYBOOK
from apps.api.agents.mistake_fixes import PLAYBOOK as SCRIPT_PLAYBOOK
from apps.api.agents.mistakes_waiting import Waiting, read_waiting
from apps.api.core.alerting import alert
from apps.api.core.brand import PRODUCT
from apps.api.core.console_links import admin_call_mistakes_link, admin_healer_link
from apps.api.core.logging import get_logger
from apps.api.core.rbac import ADMIN_ROLES
from apps.api.core.settings import get_settings
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import admin_session, untenanted_session
from apps.api.healer import ledger
from apps.workers.email_render import OPERATOR_REASON, Email, product_email

log = get_logger(__name__)

#: The code the founder's WhatsApp names, which the alarm index explains.
CODE: Final = "call_mistake_needs_you"
#: Mistakes named in the mail; the page holds the rest.
NAMED: Final = 6


def waiting_email(new: Sequence[Waiting]) -> Email:
    one = len(new) == 1
    heading = f"“{new[0].label}” needs you" if one else f"{len(new)} call mistakes need you"
    facts = [
        (w.label, "Its opening causes it" if w.where == "script" else "Every fix we had was tried")
        for w in new[:NAMED]
    ]
    decide = any(w.where == "decide" for w in new)
    return product_email(
        subject=f"{PRODUCT}: {heading}",
        preheader="The automatic fixes did not settle it.",
        heading=heading,
        lines=[
            "Agents still make "
            + ("this mistake" if one else "these mistakes")
            + " on real calls, and the automatic fixes did not settle "
            + ("it." if one else "them."),
            "Open the page to read what was tried, then use the fix we propose or dismiss it."
            if decide
            else "A repair may not change an opening, so the line's owner or our team rewrites it.",
        ],
        facts=facts,
        cta="Open call mistakes" if decide else "Open the healer",
        url=admin_call_mistakes_link() if decide else admin_healer_link(),
        reason=OPERATOR_REASON,
    )


async def _mail(message: Email) -> int:
    async with untenanted_session() as session:
        operators = [
            str(r[0])
            for r in await session.execute(
                text(
                    "SELECT email FROM admin_users WHERE role = ANY(:roles) "
                    "AND deactivated_at IS NULL AND email IS NOT NULL"
                ),
                {"roles": list(ADMIN_ROLES)},
            )
        ]
    transport = get_transport(EmailPurpose.OPERATOR)
    reached = 0
    for address in operators:
        # Off the event loop: the transport is synchronous.
        reached += await asyncio.to_thread(
            transport.send,
            to=address,
            subject=message.subject,
            body=message.text,
            html=message.html,
        )
    return reached


async def _whatsapp() -> bool:
    """The founder's WhatsApp, on the approved alarm template. False where it is not set up."""
    from apps.workers.healer import founder_destination
    from apps.workers.whatsapp import WhatsAppMessage, get_whatsapp_transport

    settings = get_settings()
    if not settings.whatsapp_enabled:
        return False
    destination = await founder_destination()
    if destination is None or destination.opt_in_at is None:
        return False
    result = await get_whatsapp_transport().send(
        WhatsAppMessage(
            to_e164=destination.to_e164,
            template=settings.whatsapp_template_healer_page,
            locale=settings.whatsapp_template_locale,
            variables=(CODE, settings.app_env),
        )
    )
    return bool(result.delivered)


async def tell_operators() -> int:
    """Tell them of every open item nobody was told of yet; how many were told of."""
    async with admin_session() as session:
        new = [w for w in await read_waiting(session) if not w.told]
    if not new:
        return 0
    mailed = await _mail(waiting_email(new))
    messaged = await _whatsapp()
    if not mailed and not messaged:
        alert(
            "WORKER_DELIVERY",
            "call_mistake_notice_undelivered",
            detail=f"{len(new)} call mistake(s) wait for a person and nobody could be told",
        )
        return 0
    how = " and ".join(
        part
        for part in (f"email to {mailed}" if mailed else "", "WhatsApp" if messaged else "")
        if part
    )
    async with untenanted_session() as session:
        for waiting in new:
            await ledger.record(
                session,
                playbook=ITEM_PLAYBOOK if waiting.where == "decide" else SCRIPT_PLAYBOOK,
                step="notify",
                outcome="ok",
                incident_id=waiting.incident_id,
                detail=f"kind={waiting.kind}: {how}",
            )
    log.info("call_mistake_operators_told", extra={"items": len(new), "mailed": mailed})
    return len(new)


__all__ = ["CODE", "tell_operators", "waiting_email"]
