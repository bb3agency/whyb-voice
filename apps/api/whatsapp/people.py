"""Whose number a WhatsApp id stands for (D-1246).

Meta gives each person an id of their own at each business portfolio, and leaves their phone
number out of what they write when they use a WhatsApp username and the business does not know
the number. A STOP then says only that id, while permission to message somebody is kept by number.
The reports that carry both are where the two are matched: a message a person writes (`from`
beside `from_user_id`) and what became of one we sent (`recipient_id` beside `recipient_user_id`,
which "will always be set to the user's BSUID", but for a failed one sent to a number).
Read through a search of developers.facebook.com/documentation/business-messaging/whatsapp/
business-scoped-user-ids and its changelog on 27 Dec 2026; the host itself is closed to us.

Only a one-way handle of the id is kept (`webhooks.person_ref`): nothing is ever sent to it. A
pair is kept only while the person's permission to be messaged lasts, because a STOP has nothing
else to end: not learned without one, dropped when they withdraw it, and swept nightly once it
has lapsed (`workers/retention`).

A person who changes their number gets a new id, so an old pair can only go unused.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.consent import (
    MESSAGING_CONSENT_VALIDITY_DAYS,
    read_messaging_consent,
)
from apps.api.compliance.deletion import erased_before_keeping
from apps.api.compliance.models import MESSAGING_PURPOSE
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of

_LAPSED: Final = text(
    "SELECT p.id FROM whatsapp_people p WHERE NOT coalesce((SELECT c.status = 'granted' "
    "AND c.captured_at > now() - CAST(:lasts AS interval) FROM consent_ledger c "
    "WHERE c.tenant_id = p.tenant_id AND c.phone_e164 = p.phone_e164 AND c.purpose = :purpose "
    "ORDER BY c.captured_at DESC, c.created_at DESC LIMIT 1), false)"
)


async def learn(
    session: AsyncSession, *, tenant_id: UUID, person_ref: str, phone_e164: str
) -> bool:
    """Keep the pair, for somebody who may be messaged. Writes nothing when it is held already:
    every message delivered or read brings it again."""
    held = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=phone_e164)
    if not held.messageable or held.captured_at is None:
        return False
    # The ledger keeps the permission of a person since deleted, and a report about an earlier
    # message can come days later: it must not put their number back.
    if await erased_before_keeping(
        session, tenant_id=tenant_id, phone_e164=phone_e164, at=held.captured_at
    ):
        return False
    written = await session.execute(
        text(
            "INSERT INTO whatsapp_people AS p (id, tenant_id, person_ref, phone_e164) "
            "VALUES (:id, :tid, :ref, :phone) ON CONFLICT (tenant_id, person_ref) DO UPDATE "
            "SET phone_e164 = EXCLUDED.phone_e164, updated_at = now() "
            "WHERE p.phone_e164 <> EXCLUDED.phone_e164"
        ),
        {"id": uuid7(), "tid": tenant_id, "ref": person_ref, "phone": phone_e164},
    )
    return rowcount_of(written) > 0


async def number_of(session: AsyncSession, *, person_ref: str) -> str | None:
    found = await session.execute(
        text("SELECT phone_e164 FROM whatsapp_people WHERE person_ref = :ref"), {"ref": person_ref}
    )
    return found.scalar_one_or_none()


async def forget(session: AsyncSession, *, phone_e164: str) -> None:
    await session.execute(
        text("DELETE FROM whatsapp_people WHERE phone_e164 = :phone"), {"phone": phone_e164}
    )


async def forget_lapsed(session: AsyncSession) -> int:
    """Drop the pairs of one client's people who may no longer be messaged. Looked for first: a
    client with none pays for no write (`workers/retention.sweep_tenant`)."""
    found = await session.execute(
        _LAPSED,
        {"lasts": timedelta(days=MESSAGING_CONSENT_VALIDITY_DAYS), "purpose": MESSAGING_PURPOSE},
    )
    lapsed = [row[0] for row in found]
    if lapsed:
        await session.execute(
            text("DELETE FROM whatsapp_people WHERE id = ANY(:ids)"), {"ids": lapsed}
        )
    return len(lapsed)


__all__ = ["forget", "forget_lapsed", "learn", "number_of"]
