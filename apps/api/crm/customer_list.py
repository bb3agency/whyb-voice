"""Bring in the customers a business already has, by a file (D-1306).

The agent greets a caller by the name on their lead (`crm/caller_lookup`), so a business that
begins with us had to be told every regular's name again. A list went into a campaign only.

They are people the business knows, not enquiries we brought it: each goes in as `customer_list`
at "contacted", which no count of leads reads (`lead_definition.LEAD_BAND`), and the business's
own CRM, which most often is where the file came from, is not sent them as new leads. Nobody is
called and no Follow-up starts.

Somebody on file already, under any agent, stays as they are; one without a name is given the
file's. Somebody whose record was deleted is not brought back.
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.worklist import register_planned_work
from apps.api.core.errors import ProblemError
from apps.api.core.schemas import Strict
from apps.api.crm.add_lead import lead_agent
from apps.api.crm.one_call import NAME_MAX
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.ingest.service import normalize_phone

SOURCE: Final = "customer_list"
MAX_PER_UPLOAD: Final = 5_000
#: Brought in this way by one account. Every one is a row the Leads screen counts and searches.
MAX_CUSTOMERS: Final = 50_000


class CustomerIn(Strict):
    phone: str = Field(min_length=1, max_length=32)
    name: str | None = Field(default=None, max_length=NAME_MAX)


class CustomersIn(Strict):
    customers: list[CustomerIn] = Field(min_length=1, max_length=MAX_PER_UPLOAD)


class CustomersOut(Strict):
    added: int
    #: On file already, and given the file's name because they had none.
    named: int
    #: On file already with a name, or the same number twice in the file.
    already: int
    #: No phone number we can read.
    unreadable: int


_ADD: Final = text(
    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, data, "
    "created_at, updated_at) "
    "SELECT given.id, :tid, :aid, given.phone, given.name, :source, 'contacted', '{}'::jsonb, "
    "now(), now() FROM unnest(CAST(:ids AS uuid[]), CAST(:phones AS text[]), "
    "CAST(:names AS text[])) AS given(id, phone, name) "
    "WHERE NOT EXISTS (SELECT 1 FROM leads held WHERE held.tenant_id = :tid "
    "AND held.phone_e164 = given.phone) ON CONFLICT DO NOTHING"
)
_NAME: Final = text(
    "UPDATE leads SET name = given.name, updated_at = now() "
    "FROM unnest(CAST(:phones AS text[]), CAST(:names AS text[])) AS given(phone, name) "
    "WHERE leads.tenant_id = :tid AND leads.phone_e164 = given.phone "
    "AND leads.deleted_at IS NULL AND NULLIF(btrim(leads.name), '') IS NULL "
    "AND given.name IS NOT NULL"
)


async def add_customers(
    session: AsyncSession, *, tenant_id: UUID, customers: list[CustomerIn]
) -> CustomersOut:
    people: dict[str, str | None] = {}
    unreadable = 0
    for customer in customers:
        phone = normalize_phone(customer.phone)
        if phone is None:
            unreadable += 1
            continue
        name = " ".join((customer.name or "").split()) or None
        people[phone] = people.get(phone) or name
    if not people:
        return CustomersOut(added=0, named=0, already=0, unreadable=unreadable)
    # Two files at once would each count the same people as room that is left.
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended('customer-list:' || :tid, 0))"),
        {"tid": str(tenant_id)},
    )
    held = await session.scalar(
        text("SELECT count(*) FROM leads WHERE tenant_id = :tid AND source = :source"),
        {"tid": tenant_id, "source": SOURCE},
    )
    if int(held or 0) + len(people) > MAX_CUSTOMERS:
        raise ProblemError.business_rule(
            "customer_list_full",
            f"You can bring in {MAX_CUSTOMERS:,} customers, and this file goes past that.",
            remediation="Bring in the people who call most, or ask us for more room.",
        )
    agent_id = await lead_agent(session)
    given = {"tid": tenant_id, "phones": list(people), "names": list(people.values())}
    # Named first: whoever the next statement adds has the file's name already.
    named = rowcount_of(await session.execute(_NAME, given))
    added = rowcount_of(
        await session.execute(
            _ADD, {**given, "aid": agent_id, "source": SOURCE, "ids": [uuid7() for _ in people]}
        )
    )
    await register_planned_work(session, tenant_id=tenant_id)
    return CustomersOut(
        added=added,
        named=named,
        already=max(0, len(customers) - unreadable - added - named),
        unreadable=unreadable,
    )


__all__ = [
    "MAX_CUSTOMERS",
    "MAX_PER_UPLOAD",
    "SOURCE",
    "CustomerIn",
    "CustomersIn",
    "CustomersOut",
    "add_customers",
]
