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
#: The business took its statement back. The later of the two entries of a number stands.
WITHDRAWN_ACTION: Final = "handoff.whatsapp_withdrawn"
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
            "SELECT object_id, at, action FROM audit_log WHERE tenant_id = :tid "
            "AND action = ANY(:actions) AND object_id = ANY(:named) ORDER BY at"
        ),
        {
            "tid": tenant_id,
            "actions": [AGREED_ACTION, WITHDRAWN_ACTION],
            "named": list(named),
        },
    )
    last = {named[str(row[0])]: (row[1], row[2]) for row in rows}
    return {phone: at for phone, (at, action) in last.items() if action == AGREED_ACTION}


async def record_answer(
    session: AsyncSession,
    *,
    actor: Principal,
    phones: Iterable[str],
    agreed: bool,
    notice_version: str | None,
    ip: str | None,
) -> None:
    """The box beside `NOTICE_TEXT`, ticked or cleared, for everybody listed. A tick beside any
    other wording, or none, records nothing."""
    if actor.is_admin or actor.tenant_id is None or (agreed and notice_version != NOTICE_VERSION):
        return
    listed = list(dict.fromkeys(phones))
    held = await agreed_at(session, tenant_id=actor.tenant_id, phones=listed)
    for phone in listed:
        if agreed is not (phone in held):
            await write_audit(
                session,
                actor=actor,
                tenant_id=actor.tenant_id,
                action=AGREED_ACTION if agreed else WITHDRAWN_ACTION,
                object_type=_OBJECT_TYPE,
                object_id=f"{NOTICE_VERSION}:{active_caller_ref(actor.tenant_id, phone).ref}",
                ip=ip,
            )


__all__ = [
    "AGREED_ACTION",
    "NOTICE_TEXT",
    "NOTICE_VERSION",
    "WITHDRAWN_ACTION",
    "agreed_at",
    "record_answer",
]
