"""One account with a bit of everything, for the tests of Pip's "ask anything" tool (D-1317).

Two campaigns, an inbound line and two agents over the last ten weeks: calls on both sides of
midnight IST and of a month's end, people rung more than once, people in both campaigns, calls we
cut short, the owner's own test calls, leads by the after-call rules and by a person, call-backs,
people who said stop, and credit that left for calls, AI help and a number. Synthetic throughout.
"""

from __future__ import annotations

import json
import random
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

from apps.api.compliance.optout import OPTOUT_PURPOSE
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.analytics_test import _agent, _ist, _today_ist
from tests.api_security_test import _make_tenant

#: The outcomes the first campaign's owner wrote; "Booked a visit" is its goal.
OWN_OUTCOMES = [
    {
        "key": "booked",
        "label": "Booked a visit",
        "meaning": "They took a time.",
        "lead_status": "hot",
    },
    {
        "key": "thinking",
        "label": "Thinking about it",
        "meaning": "Not yet.",
        "lead_status": "interested",
    },
]
NOTED = [
    {
        "key": "size",
        "label": "Size wanted",
        "type": "enum",
        "enum_values": ["Small", "Large"],
        "required": False,
    }
]


@dataclass
class Account:
    id: uuid.UUID
    agent: uuid.UUID
    second_agent: uuid.UUID
    diwali: uuid.UUID
    arrivals: uuid.UUID
    line: uuid.UUID
    file_list: uuid.UUID
    calls: list[uuid.UUID] = field(default_factory=list)


async def put(session: AsyncSession, tenant: uuid.UUID, table: str, **row: Any) -> uuid.UUID:
    row = {"id": uuid7(), "tenant_id": tenant, **row}
    values = {
        name: json.dumps(value) if isinstance(value, dict | list) else value
        for name, value in row.items()
    }
    names = ", ".join(row)
    binds = ", ".join(
        f"CAST(:{name} AS jsonb)" if isinstance(value, dict | list) else f":{name}"
        for name, value in row.items()
    )
    await session.execute(text(f"INSERT INTO {table} ({names}) VALUES ({binds})"), values)
    return uuid.UUID(str(row["id"]))


async def _second_agent(session: AsyncSession, first: uuid.UUID) -> uuid.UUID:
    """The receptionist again under another name: an agent has more columns than this needs."""
    second = uuid7()
    row = (
        await session.execute(
            text("SELECT to_jsonb(a) FROM agents a WHERE id = :id"), {"id": first}
        )
    ).scalar_one()
    row |= {
        "id": str(second),
        "name": "Sales desk",
        "engine_agent_ref": None,
        "language_primary": "hi-IN",
    }
    await session.execute(
        text(
            "INSERT INTO agents SELECT * "
            "FROM jsonb_populate_record(NULL::agents, CAST(:r AS jsonb))"
        ),
        {"r": json.dumps(row)},
    )
    return second


async def make_account(*, calls: int = 260, seed: int = 7) -> Account:
    tenant, _slug, _token = await _make_tenant()
    rng = random.Random(seed)
    today = _today_ist()
    async with tenant_session(tenant) as session:
        agent = await _agent(session)
        second = await _second_agent(session, agent)
        diwali = await put(
            session, tenant, "campaigns", agent_id=agent, name="Diwali offer", status="completed",
            classification="service", goal="Take a time to visit", business_outcomes=OWN_OUTCOMES,
            extraction_fields=NOTED,
        )  # fmt: skip
        arrivals = await put(
            session, tenant, "campaigns", agent_id=second, name="New arrivals", status="running",
            classification="service",
        )  # fmt: skip
        line = await put(session, tenant, "inbound_lines", agent_id=agent, name="Front desk")
        file_list = await put(
            session, tenant, "contact_lists", campaign_id=diwali, name="Visitors", source="file",
            state="ready",
        )  # fmt: skip
        account = Account(tenant, agent, second, diwali, arrivals, line, file_list)
        people = [f"+9198{n:08d}" for n in range(1, 71)]
        contacts: dict[tuple[uuid.UUID, str], uuid.UUID] = {}
        leads: dict[tuple[uuid.UUID, str], uuid.UUID] = {}
        for n in range(calls):
            await _one_call(session, account, rng, today, people, contacts, leads, n)
        await _edges(session, account, today)
        await _credit(session, account, rng, today)
    return account


async def _one_call(
    session: AsyncSession,
    account: Account,
    rng: random.Random,
    today: Any,
    people: list[str],
    contacts: dict[tuple[uuid.UUID, str], uuid.UUID],
    leads: dict[tuple[uuid.UUID, str], uuid.UUID],
    n: int,
) -> None:
    kind = rng.choices(["diwali", "arrivals", "line", "loose"], [5, 4, 3, 1])[0]
    campaign = {"diwali": account.diwali, "arrivals": account.arrivals}.get(kind)
    agent = account.second_agent if kind == "arrivals" else account.agent
    person = rng.choice(people)
    at = _ist(today - timedelta(days=rng.randint(1, 69)), rng.choice([0, 5, 9, 10, 11, 18, 23]),
              rng.choice([0, 15, 59]))  # fmt: skip
    status = rng.choices(
        ["completed", "no_answer", "busy", "failed", "voicemail"], [55, 25, 8, 7, 5]
    )[0]
    talked = status == "completed"
    ours = "+914000000001"
    outbound = kind != "line"
    row: dict[str, Any] = {
        "agent_id": agent,
        "engine_call_id": f"dq-{uuid.uuid4().hex}",
        "direction": "outbound" if outbound else "inbound",
        "from_e164": ours if outbound else person,
        "to_e164": person if outbound else ours,
        "status": status,
        "started_at": at,
        "created_at": at,
        "duration_s": rng.randint(8, 400) if talked else (12 if status == "voicemail" else None),
        "campaign_id": campaign,
        "inbound_line_id": account.line if kind == "line" else None,
        "summary_state": "ready" if talked else "pending",
        "trial_call": kind == "loose" and n % 3 == 0,
        "paid_test_call": kind == "loose" and n % 3 == 1,
    }
    if talked:
        row["outcome_tag"] = rng.choice(["answered", "needs_you", "call_back_booked", None])
        row["sentiment"] = rng.choice(["positive", "neutral", "negative", None])
        row["summary_language"] = rng.choice(["te-IN", "hi-IN", None])
        if kind == "diwali":
            row["goal_reached"] = rng.choice(["yes", "no", "unclear", None])
            own = rng.choice([*OWN_OUTCOMES, None])
            row["business_outcome"] = own and own["key"]
            row["business_outcome_label"] = own and own["label"]
        if rng.random() < 0.15:
            row["ending"] = {"how": "provider_failed", "cut_short": True}
    call = await put(session, account.id, "calls", **row)
    account.calls.append(call)
    await _lead(session, account, rng, agent, person, call, at, talked, leads)
    if campaign is not None:
        key = (campaign, person)
        if key not in contacts:
            contacts[key] = await put(
                session, account.id, "campaign_contacts", campaign_id=campaign, phone_e164=person,
                status="pending", attempts=1, last_call_id=call,
                list_id=account.file_list if kind == "diwali" and int(person[-1]) % 2 else None,
            )  # fmt: skip
        else:
            await session.execute(
                text(
                    "UPDATE campaign_contacts SET attempts = attempts + 1, last_call_id = :c "
                    "WHERE id = :id"
                ),
                {"c": call, "id": contacts[key]},
            )
    if talked and rng.random() < 0.2:
        waiting = rng.random() < 0.4
        await put(
            session, account.id, "scheduled_callbacks", agent_id=agent, source_call_id=call,
            source_execution_id=f"dq-{uuid.uuid4().hex}", phone_e164=person, booked_at=at,
            requested_at=at + timedelta(days=1), status="scheduled" if waiting else "completed",
            settled_at=None if waiting else at + timedelta(days=1),
        )  # fmt: skip
    if talked and rng.random() < 0.08:
        await put(
            session, account.id, "consent_ledger", call_id=call, phone_e164=person,
            purpose=OPTOUT_PURPOSE, status="withdrawn", consent_source="inbound_call_verbal",
            captured_at=at, evidence={},
        )  # fmt: skip


async def _lead(
    session: AsyncSession,
    account: Account,
    rng: random.Random,
    agent: uuid.UUID,
    person: str,
    call: uuid.UUID,
    at: datetime,
    talked: bool,
    leads: dict[tuple[uuid.UUID, str], uuid.UUID],
) -> None:
    lead = leads.get((agent, person))
    if lead is None:
        lead = await put(
            session, account.id, "leads", agent_id=agent, phone_e164=person, name="A person",
            source=rng.choice(["campaign", "inbound_call"]), status="new", created_at=at,
            first_call_id=call, last_call_id=call,
            data={"size": rng.choice(["Small", "large"])} if rng.random() < 0.6 else {},
        )  # fmt: skip
        leads[(agent, person)] = lead
    await session.execute(
        text("UPDATE calls SET lead_id = :l WHERE id = :c"), {"l": lead, "c": call}
    )
    if talked and rng.random() < 0.3:
        status = rng.choice(["interested", "hot", "won", "lost"])
        await session.execute(
            text("UPDATE leads SET status = :s, status_set_at = :at WHERE id = :l"),
            {"s": status, "at": at, "l": lead},
        )
        await put(
            session, account.id, "lead_events", lead_id=lead, type="status_change",
            payload={"status": status, "by": "after_call_rules", "call_id": str(call)},
            actor="system", created_at=at + timedelta(minutes=2),
        )  # fmt: skip


async def _edges(session: AsyncSession, account: Account, today: Any) -> None:
    """A minute either side of midnight at a month's end, and a call still going on."""
    month = today.replace(day=1)
    for at in (_ist(month, 0) - timedelta(minutes=1), _ist(month, 0)):
        account.calls.append(
            await put(
                session,
                account.id,
                "calls",
                agent_id=account.agent,
                status="completed",
                engine_call_id=f"dq-{uuid.uuid4().hex}",
                direction="inbound",
                duration_s=60,
                from_e164="+919800000099",
                started_at=at,
                created_at=at,
                inbound_line_id=account.line,
            )
        )
    now = _ist(today, 0)
    await put(
        session, account.id, "calls", agent_id=account.agent, status="in_progress",
        engine_call_id=f"dq-{uuid.uuid4().hex}", direction="inbound", from_e164="+919800000098",
        started_at=now, created_at=now, inbound_line_id=account.line,
    )  # fmt: skip


async def _credit(session: AsyncSession, account: Account, rng: random.Random, today: Any) -> None:
    balance = Decimal("50000")
    rows = (
        await session.execute(
            text("SELECT id, started_at FROM calls WHERE status = 'completed' ORDER BY started_at")
        )
    ).all()
    debits: list[tuple[datetime, Decimal, str | None, dict[str, str]]] = [
        (r.started_at + timedelta(minutes=9), Decimal(rng.randint(100, 2500)) / 100, str(r.id), {})
        for r in rows
    ]
    debits += [
        (_ist(today - timedelta(days=d), 12), Decimal("7.35"), None, {"kind": "ai_assist_overage"})
        for d in (2, 20, 41)
    ]
    for at, amount, ref, meta in sorted(debits, key=lambda debit: debit[0]):
        balance -= amount
        await put(
            session, account.id, "credit_ledger", delta=-amount, reason="usage", ref=ref,
            balance_after=balance, occurred_at=at, meta=meta,
        )  # fmt: skip


__all__ = ["OWN_OUTCOMES", "Account", "make_account", "put"]
