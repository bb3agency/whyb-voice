"""Looking after the people already on a campaign: correct one, move some to another campaign,
take the list away as a file (D-1313). Leaving out and removing are in `controls`."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import lists, results
from apps.api.campaigns.list_table import RESERVED
from apps.api.campaigns.service import add_contacts, assert_takes_people
from apps.api.compliance.service import INDIA_E164_PREFIX
from apps.api.core.errors import ProblemError
from apps.api.ingest.service import normalize_phone

#: The most people one request may move or remove (`controls.MAX_CONTACTS_PER_REMOVE`).
MAX_PER_REQUEST: Final = 1000


async def correct(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    contact_id: UUID,
    phone: str | None,
    name: str | None,
    details: Mapping[str, str] | None,
) -> None:
    """A person's number, name or details as their owner now has them.

    The number only while nobody has tried it: afterwards the row is the record of the calls made
    to it. Nothing while their call is in progress, so the call and the row agree."""
    row = (
        await session.execute(
            text(
                "SELECT status, attempts, phone_e164, custom FROM campaign_contacts "
                "WHERE id = :id AND campaign_id = :cid FOR UPDATE"
            ),
            {"id": contact_id, "cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Person")
    status, attempts, held, custom = row
    if status == "dialing":
        raise ProblemError.business_rule(
            "campaign_person_on_a_call",
            "This person is on a call now.",
            remediation="Change it when the call ends.",
        )
    number = held
    if phone is not None:
        read = normalize_phone(phone)
        if read is None or not read.startswith(INDIA_E164_PREFIX):
            raise ProblemError.business_rule(
                "campaign_person_phone",
                "That is not a phone number we can call.",
                remediation="Check it has all ten digits.",
            )
        number = read
    if number != held and (attempts or status != "pending"):
        raise ProblemError.business_rule(
            "campaign_person_called",
            "We have already called this number, so it can't be changed.",
            remediation="Add the new number as a new person.",
        )
    told = {str(k): v for k, v in dict(custom or {}).items()}
    for header, value in (details or {}).items():
        if header.strip().lower() in RESERVED:
            continue
        if value.strip():
            told[header] = value.strip()
        else:
            told.pop(header, None)
    try:
        async with session.begin_nested():
            await session.execute(
                text(
                    "UPDATE campaign_contacts SET phone_e164 = :phone, "
                    "name = CASE WHEN :named THEN CAST(:name AS text) ELSE name END, "
                    "custom = CAST(:custom AS jsonb), updated_at = now() WHERE id = :id"
                ),
                {
                    "id": contact_id,
                    "phone": number,
                    "named": name is not None,
                    "name": " ".join((name or "").split()) or None,
                    "custom": json.dumps(told, ensure_ascii=False),
                },
            )
    except IntegrityError as same:
        raise ProblemError.business_rule(
            "campaign_person_twice", "Somebody with that number is already on this campaign."
        ) from same


async def move(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    to_campaign_id: UUID,
    contact_ids: list[UUID],
) -> dict[str, int]:
    """Take people nobody has called yet to another campaign. Whoever was called stays, because
    that is this campaign's record; somebody already on the other one is only taken off this."""
    if to_campaign_id == campaign_id:
        raise ProblemError.business_rule("campaign_move_same", "They are on this campaign already.")
    await assert_takes_people(session, campaign_id=to_campaign_id)
    rows = (
        await session.execute(
            text(
                "DELETE FROM campaign_contacts WHERE campaign_id = :cid AND id = ANY(:ids) "
                "AND attempts = 0 AND status = 'pending' RETURNING phone_e164, name, custom"
            ),
            {"cid": campaign_id, "ids": contact_ids},
        )
    ).all()
    if rows:
        await add_contacts(
            session,
            tenant_id=tenant_id,
            campaign_id=to_campaign_id,
            contacts=[
                {**dict(custom or {}), "phone": phone, "name": name} for phone, name, custom in rows
            ],
        )
    return {"moved": len(rows), "stayed": len(set(contact_ids)) - len(rows)}


async def as_csv(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    list_id: UUID | None,
    outcome: results.ContactOutcome | None,
    search: str | None,
) -> tuple[str, int]:
    """The people the screen shows, every page of them, with their details as columns."""
    rows = await results.people_shown(
        session, campaign_id=campaign_id, list_id=list_id, outcome=outcome, search=search
    )
    return await asyncio.to_thread(lists.csv_of, rows)


__all__ = ["MAX_PER_REQUEST", "as_csv", "correct", "move"]
