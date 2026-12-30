"""Have the people a business puts callers through to agreed to our WhatsApp messages? (D-1380)

They are the business's staff and not its console users, so `whatsapp_optin`'s ledger, which names
a user, has no row for them, and unlike a team alert's number (`team_alerts/whatsapp`) theirs was
never confirmed with a code. What stands for their agreement is their employer's statement:
`NOTICE_TEXT` is on the screen beside the switch, the save says which wording was shown, and each
number it covers is one `audit_log` entry, which holds who said it and when and is append-only. The
switch is on for an agent from the start, so the entry and not the switch lets a message go.

By NUMBER, as a keyed reference and never the number itself: a contact given another mobile is asked
about again. Nothing is recorded for an operator inside the account, who cannot speak for its staff.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.compliance.caller_ref import active_caller_ref, caller_refs
from apps.api.core.context import Principal

#: Change the version with the words. An entry names the version it was made under, and one made
#: under an older wording stands: add the old version to `_STANDING`.
NOTICE_VERSION: Final = "hand-over-whatsapp-v1"
NOTICE_TEXT: Final = "The people listed have agreed to get these messages from WHYB Voice."
_STANDING: Final = (NOTICE_VERSION,)

AGREED_ACTION: Final = "handoff.whatsapp_agreed"
_OBJECT_TYPE: Final = "handoff_whatsapp_optin"


async def agreed_at(
    session: AsyncSession, *, tenant_id: UUID, phones: Iterable[str]
) -> dict[str, datetime]:
    """When the business said each of these numbers agreed. One it never said it of is absent."""
    named = {
        f"{version}:{ref}": phone
        for phone in phones
        for ref in caller_refs(tenant_id, phone)
        for version in _STANDING
    }
    if not named:
        return {}
    rows = await session.execute(
        # By tenant, which is indexed: the log is never pruned and holds every client.
        text(
            "SELECT object_id, max(at) FROM audit_log WHERE tenant_id = :tid AND action = :action "
            "AND object_id = ANY(:named) GROUP BY object_id"
        ),
        {"tid": tenant_id, "action": AGREED_ACTION, "named": list(named)},
    )
    return {named[str(row[0])]: row[1] for row in rows}


async def record_agreed(
    session: AsyncSession,
    *,
    actor: Principal,
    phones: Iterable[str],
    notice_version: str | None,
    ip: str | None,
) -> None:
    """The save that carried `NOTICE_TEXT`. Any other wording, or none, records nothing."""
    if notice_version != NOTICE_VERSION or actor.is_admin or actor.tenant_id is None:
        return
    listed = list(dict.fromkeys(phones))
    held = await agreed_at(session, tenant_id=actor.tenant_id, phones=listed)
    for phone in listed:
        if phone not in held:
            await write_audit(
                session,
                actor=actor,
                tenant_id=actor.tenant_id,
                action=AGREED_ACTION,
                object_type=_OBJECT_TYPE,
                object_id=f"{NOTICE_VERSION}:{active_caller_ref(actor.tenant_id, phone).ref}",
                ip=ip,
            )


__all__ = ["AGREED_ACTION", "NOTICE_TEXT", "NOTICE_VERSION", "agreed_at", "record_agreed"]
