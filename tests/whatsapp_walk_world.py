"""The clients of the WhatsApp walk (`scripts/walk_whatsapp.py`): two businesses with a signed-in
owner each, printed as JSON for the browser to be them, and what happens on their phones
(`happen`). Run inside the walk's own stack only."""

from __future__ import annotations

import asyncio
import json
import uuid
from typing import Any
from uuid import UUID

from apps.api.authn.cookies import cookie_name
from apps.api.authn.sessions import issue_session
from apps.api.authn.stepup import record_action_proof
from apps.api.compliance.consent import record_messaging_consent
from apps.api.core.queue import enqueue
from apps.api.db.session import credential_session, tenant_session, untenanted_session
from apps.api.forwarding import save_number
from apps.api.reliability.service import enqueue_outbox
from apps.workers import campaign_dispatch, whatsapp_meta
from sqlalchemy import text
from tests.campaign_escalation_test import _campaign, dialled
from tests.conftest import accept_agreements, create_org_with_receptionist, fund_wallet
from tests.forwarding_fixtures import give_whyb_number


async def _business(name: str, slug: str) -> dict[str, Any]:
    made = await create_org_with_receptionist(
        name=name,
        slug=f"{slug}-{uuid.uuid4().hex[:6]}",
        vertical_template="clinic",
        billing_email=f"owner@{slug}.example",
        language="te-IN",
        created_by=None,
    )
    tenant, user = uuid.UUID(str(made["id"])), uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:i, :e, now(), now())"
            ),
            {"i": user, "e": f"{user}@example.com"},
        )
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:i, :t, :u, 'owner', now(), now())"
            ),
            {"i": uuid.uuid4(), "t": tenant, "u": user},
        )
    await accept_agreements(tenant)
    await fund_wallet(tenant)
    await give_whyb_number(tenant, uuid.UUID(str(made["agent_id"])))
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE agents SET status = 'live', direction = 'outbound'"))
    async with credential_session() as session:
        issued = await issue_session(session, realm="client", subject_id=user)
    return {
        "name": name,
        "tenant": str(tenant),
        "user": str(user),
        "slug": made["slug"],
        "cookie": {"name": cookie_name("client", secure=False), "value": issued.token},
    }


# --- what happens to a client while the walk looks at its screen ---------------------------------


async def _agreed(tenant: UUID, phone: str) -> None:
    async with tenant_session(tenant) as session:
        await record_messaging_consent(
            session,
            tenant_id=tenant,
            raw_phone=phone,
            status="granted",
            source="web_form_optin",
            evidence={"form": "walk"},
        )


async def _typed_a_code(*, user: str, action: str) -> dict[str, Any]:
    """Stands in for the emailed code: the proof the API keeps once one was typed for the act."""
    await record_action_proof(realm="client", subject_id=UUID(user), action=action)
    return {}


async def _missed(*, tenant: str, phone: str, agreed: bool = True) -> dict[str, Any]:
    """A campaign's last try rings out, closed as the post-call pipeline closes it."""
    client = UUID(tenant)
    if agreed:
        await _agreed(client, phone)
    async with tenant_session(client) as session:
        agent = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
    # Paused, so the walk's own dispatcher does not ring the contact first.
    campaign = await _campaign(
        client, agent, phone=phone, status="paused", classification="service"
    )
    contact = await dialled(client, agent, campaign, phone=phone)
    async with tenant_session(client) as session:
        ended = await campaign_dispatch.resolve_campaign_contact(
            session, tenant_id=client, call_id=contact.call_id, call_status="no_answer"
        )
    assert ended == "failed", ended
    return {"job": "escalate_campaign_contact", "payload": contact.payload}


async def _booked(*, tenant: str, phone: str) -> dict[str, Any]:
    """An inbound call that ended in a booking, as the pipeline's last step sees it."""
    client, call = UUID(tenant), uuid.uuid4()
    await _agreed(client, phone)
    async with tenant_session(client) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                "from_e164, to_e164, status, outcome_tag, summary_language, started_at, "
                "created_at, updated_at) SELECT :id, n.tenant_id, a.id, :e, 'inbound', :f, "
                "n.e164, 'completed', 'call_back_booked', 'hi-IN', now(), now(), now() "
                "FROM phone_numbers n, agents a LIMIT 1"
            ),
            {"id": call, "e": f"walk_{call}", "f": phone},
        )
        queued = await save_number.queue_if_booked(session, tenant_id=client, call_id=call)
    payload = {"tenant_id": tenant, "call_id": str(call)}
    return {"job": "send_save_number_message", "payload": payload, "queued": queued}


async def _same_job_again(*, job: str, payload: dict[str, Any]) -> dict[str, Any]:
    """The queue hands a worker a job it has already done."""
    await enqueue(job, payload)
    return {}


async def _a_day_passes(*, tenant: str) -> dict[str, Any]:
    """Templates still waiting were submitted 26 hours ago, so their daily check is due."""
    async with tenant_session(UUID(tenant)) as session:
        due = (
            await session.execute(
                text(
                    "UPDATE whatsapp_templates SET submitted_at = now() - interval '26 hours' "
                    "WHERE status = 'pending' RETURNING id"
                )
            )
        ).all()
        for (template,) in due:
            await enqueue_outbox(
                session,
                job="check_whatsapp_template",
                payload={"tenant_id": tenant, "template_id": str(template), "check": 0},
            )
    return {"due": len(due)}


async def _connected_before(*, tenant: str, names: list[str]) -> dict[str, Any]:
    """The account as one connected before these messages existed, then the hourly walk."""
    async with tenant_session(UUID(tenant)) as session:
        await session.execute(
            text("DELETE FROM whatsapp_templates WHERE name = ANY(:n)"), {"n": names}
        )
    return {"walk": await whatsapp_meta.queue_missing_whatsapp_templates({})}


async def _pasted_key(*, tenant: str, kind: str) -> dict[str, Any]:
    from apps.api.actions.credentials import create_credential

    async with tenant_session(UUID(tenant)) as session:
        await create_credential(
            session, tenant_id=UUID(tenant), kind=kind, label="Sri Homes", secret=f"walk-{kind}"
        )
    return {}


_HAPPENINGS = {
    "code": _typed_a_code,
    "missed": _missed,
    "booked": _booked,
    "again": _same_job_again,
    "day": _a_day_passes,
    "before": _connected_before,
    "key": _pasted_key,
}


async def happen(what: str, **about: Any) -> dict[str, Any]:
    return await _HAPPENINGS[what](**about)


async def main() -> None:
    world = [
        await _business("Lakshmi Traders", "lakshmi"),
        await _business("Sri Homes", "srihomes"),
    ]
    print("WORLD " + json.dumps(world), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
