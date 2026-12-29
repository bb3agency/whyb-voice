"""What a client may ask WHYB Voice for, and what our yes does (D-1225).

The one list behind every "Ask us" in the client console. A kind is one of three:

- `opens`: the answered request IS the permission. The feature asks `client_requests.is_open`
  and serves more once we said yes (older credit history, bigger downloads, every lead filter).
- `applies`: our yes makes the change itself, in the transaction that answers the request.
- `work`: a person does it on the screen `admin_path` names, then marks it done.

A kind whose yes would change nothing the client can see does not belong here: what is only a
question stays a mail link in the console.

The words an operator and the client's bell read are here; the question the client answers yes or
no to is the console's (`apps/web/src/lib/api/clientRequests.ts`), whose table is typed by
`RequestKind`, so a kind without its words fails the build.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Final, Literal, get_args
from urllib.parse import urlsplit
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError

RequestKind = Literal[
    "older_credit_history",
    "bigger_downloads",
    "all_lead_filters",
    "full_numbers",
    "not_finance",
    "email_block",
    "connect_service",
    "model_tier",
    "phone_number",
    "business_details",
    "gst_details",
    "dlt_registration",
    "lead_ads_answers",
    "identity_check",
    "ai_notice_check",
    "change_email",
    "commitment",
]
How = Literal["opens", "applies", "work"]
NoteRule = Literal["none", "optional", "required"]

#: (session, tenant, the subject as sent) -> the subject as kept, and how it reads.
Subject = Callable[[AsyncSession, UUID, str], Awaitable[tuple[str, str]]]
#: (session, tenant, the subject, what the operator wrote) -> None.
Apply = Callable[[AsyncSession, UUID, str, str | None], Awaitable[None]]


def _refuse_subject() -> ProblemError:
    return ProblemError(
        kind="validation",
        code="client_request_subject",
        title="We could not tell what you are asking for",
        detail="Reload the page and ask again.",
        fields=[{"field": "subject", "rule": "unknown", "message": "Not something to ask for."}],
    )


#: The services a client connects, by the name the client knows them by. `other` is told in the
#: note.
_SERVICES: Final[dict[str, str]] = {
    "google_sheets": "Google Sheets",
    "google_calendar": "Google Calendar",
    "zoho_crm": "Zoho CRM",
    "hubspot": "HubSpot",
    "other": "Another service",
}


async def _service(_s: AsyncSession, _t: UUID, subject: str) -> tuple[str, str]:
    if subject not in _SERVICES:
        raise _refuse_subject()
    return subject, _SERVICES[subject]


async def _tier(_s: AsyncSession, _t: UUID, subject: str) -> tuple[str, str]:
    from apps.api.agents.llm_tiers import LLM_TIER_LABELS

    label = next((name for tier, name in LLM_TIER_LABELS.items() if tier == subject), None)
    if label is None:
        raise _refuse_subject()
    return subject, label


def _uuid(subject: str) -> UUID:
    try:
        return UUID(subject)
    except ValueError:
        raise _refuse_subject() from None


async def _endpoint(session: AsyncSession, _t: UUID, subject: str) -> tuple[str, str]:
    row = (
        await session.execute(
            text("SELECT url, kind FROM outbound_webhooks WHERE id = :id AND active"),
            {"id": _uuid(subject)},
        )
    ).first()
    if row is None:
        raise _refuse_subject()
    # The host alone: the rest of a webhook address often carries the client's own secret.
    host = urlsplit(str(row[0] or "")).hostname
    return subject, host or str(row[1])


async def _call(session: AsyncSession, _t: UUID, subject: str) -> tuple[str, str]:
    found = (
        await session.execute(text("SELECT id FROM calls WHERE id = :id"), {"id": _uuid(subject)})
    ).first()
    if found is None:
        raise _refuse_subject()
    return subject, f"Call {subject}"


async def _own_blocked_address(
    session: AsyncSession, tenant_id: UUID, subject: str
) -> tuple[str, str]:
    from apps.api.notifications.email_events import account_addresses, blocked_among

    address = subject.strip().lower()
    if address not in await account_addresses(session, tenant_id):
        raise _refuse_subject()
    if not await blocked_among(session, [address]):
        raise _refuse_subject()
    return address, address


async def _send_full_numbers(
    session: AsyncSession, _tenant_id: UUID, subject: str, _note: str | None
) -> None:
    changed = (
        await session.execute(
            text(
                "UPDATE outbound_webhooks SET mapping = COALESCE(mapping, '{}'::jsonb) "
                "|| '{\"include_raw_phone\": true}'::jsonb, updated_at = now() "
                "WHERE id = :id AND active RETURNING id"
            ),
            {"id": _uuid(subject)},
        )
    ).first()
    if changed is None:
        raise ProblemError.conflict(
            "client_request_target_gone",
            "The client has stopped this destination, so there is nothing to change.",
            remediation="Decline it and tell the client why.",
        )


async def _lift_finance_rule(
    session: AsyncSession, tenant_id: UUID, _subject: str, note: str | None
) -> None:
    from apps.api.compliance.call_backs import call_backs_off, republish_if_changed
    from apps.api.compliance.regulated_caller import set_regulated_caller

    offered = await call_backs_off(session, tenant_id=tenant_id)
    await set_regulated_caller(session, tenant_id=tenant_id, decision=False, reason=note)
    await republish_if_changed(session, tenant_id=tenant_id, before=offered)


async def _unblock_address(
    session: AsyncSession, _tenant_id: UUID, subject: str, _note: str | None
) -> None:
    from apps.api.notifications.email_events import clear_by_owner

    await clear_by_owner(session, subject)


@dataclass(frozen=True, slots=True)
class Kind:
    how: How
    #: What is asked for, as the operator's list, bell and email name it.
    title: str
    #: What a yes does, or for `work` what to do before marking it done. The operator's.
    then: str
    #: The client's bell once we said yes, and once we said no.
    done: str
    declined: str
    #: Where the client sees it, under `/c/<slug>`.
    client_path: str
    #: Where an operator does the work, under `/admin/tenants/<id>`; None where nothing opens.
    admin_path: str | None = None
    note: NoteRule = "none"
    #: The operator must write what they checked before saying yes.
    answer_required: bool = False
    #: A yes asks the operator for a fresh second factor (`X-Confirm-Action`).
    guarded: bool = False
    subject: Subject | None = None
    apply: Apply | None = None
    #: The audit row this change leaves when it is made on its own screen, as (action, object
    #: type): that trail is where somebody looks for who changed it, so a yes writes it too.
    audited_as: tuple[str, str] | None = None


KINDS: Final[dict[RequestKind, Kind]] = {
    "older_credit_history": Kind(
        "opens",
        "Older credit history",
        "They can open every entry in Billing, not only the latest ones.",
        "Your older credit history is open.",
        "We could not open your older credit history.",
        "/billing?tab=transactions",
    ),
    "bigger_downloads": Kind(
        "opens",
        "Bigger downloads",
        "Their leads and calls files may hold more rows.",
        "You can download bigger files now.",
        "We could not allow bigger files.",
        "/leads",
    ),
    "all_lead_filters": Kind(
        "opens",
        "Every lead filter",
        "The Leads page offers a filter for every detail their agents note.",
        "Every filter is on your Leads page.",
        "We could not add more filters.",
        "/leads",
    ),
    "full_numbers": Kind(
        "applies",
        "Full phone numbers to a destination",
        "Callers' full numbers go to this destination from now on.",
        "Full phone numbers are on again.",
        "We could not send full phone numbers.",
        "/integrations#send-results",
        guarded=True,
        subject=_endpoint,
        apply=_send_full_numbers,
        audited_as=("integration_endpoint.updated", "outbound_webhook"),
    ),
    "not_finance": Kind(
        "applies",
        "Calling out: not a finance business",
        "Their calls out no longer need a 1600 number. Check first that no finance or "
        "insurance regulator licenses them.",
        "Your business can call out now.",
        "Your business can only answer calls for now.",
        "/campaigns",
        admin_path="",
        note="optional",
        answer_required=True,
        guarded=True,
        apply=_lift_finance_rule,
        audited_as=("organization.regulated_caller_set", "organization"),
    ),
    "email_block": Kind(
        "applies",
        "Send email to an address again",
        "We send to this address again. Check first that it is theirs.",
        "We are sending to that address again.",
        "We cannot send to that address.",
        "/settings/alerts",
        subject=_own_blocked_address,
        apply=_unblock_address,
    ),
    "connect_service": Kind(
        "work",
        "A service to connect",
        "Switch it on for them, or tell them when it comes.",
        "The service you asked for is ready.",
        "We could not add that service.",
        "/integrations",
        note="optional",
        subject=_service,
    ),
    "model_tier": Kind(
        "work",
        "An AI model switched on",
        "Switch the model on in Platform configuration, then mark this done.",
        "The AI model you asked for is on.",
        "We could not switch that model on.",
        "/settings/models",
        subject=_tier,
    ),
    "phone_number": Kind(
        "work",
        "A phone number",
        "Add the number to their account, then mark this done.",
        "Your new number is here.",
        "We could not get you that number.",
        "/phone-number",
        admin_path="/numbers",
        note="required",
    ),
    "business_details": Kind(
        "work",
        "Business details to correct",
        "See to it from the client's identity page, then mark this done.",
        "Your business details are corrected.",
        "We could not change your business details.",
        "/verify-business",
        admin_path="/kyc",
        note="required",
    ),
    "gst_details": Kind(
        "work",
        "GST registration for their number",
        "Add it to their number application, then mark this done.",
        "Your GST details are in.",
        "We could not use those GST details.",
        "/phone-number",
        admin_path="/kyc",
        note="required",
    ),
    "dlt_registration": Kind(
        "work",
        "DLT registration",
        "File it or find out what the registrar needs, record it, then mark this done.",
        "Your DLT registration has moved on.",
        "We could not file your DLT registration.",
        "/verify-business",
        admin_path="/kyc",
    ),
    "lead_ads_answers": Kind(
        "work",
        "Answers from Meta lead ads",
        "Add their Page's access token in Platform configuration, Keys, then mark this done.",
        "We now collect the answers from your lead ads.",
        "We could not collect the answers from your lead ads.",
        "/lead-sources",
        admin_path="",
    ),
    "identity_check": Kind(
        "work",
        "Another way to check their identity",
        "Take the DigiLocker request back or check them yourself, then mark this done.",
        "You can finish your verification now.",
        "We could not check your business another way.",
        "/verify-business",
        admin_path="/kyc",
    ),
    "ai_notice_check": Kind(
        "work",
        "The AI notice did not play on a call",
        "Check the agent's opening and the call, then mark this done.",
        "We checked the agent whose AI notice did not play.",
        "We could not check that call.",
        "/calls",
        admin_path="",
        subject=_call,
    ),
    "change_email": Kind(
        "work",
        "An email address to change",
        # An address is a sign-in, so we never edit it: the person changes their own, or the new one
        # is invited and proves itself, and only then does the old one lose its access, or an only
        # owner would be locked out.
        "If it is their own, they can change it themselves under Your account. If not: under Team, "
        "invite the new address with the same role. Once they have signed in with it, "
        "remove the old one, then mark this done.",
        "Your new email address works. Sign in with it from now on.",
        "We could not change that email address.",
        "/settings/alerts",
        admin_path="/members",
        note="required",
    ),
    "commitment": Kind(
        "work",
        "A lower price for a monthly amount",
        "Call them. Then send an offer under Committed usage on their Money page, which marks "
        "this done.",
        "Your offer is ready in Billing.",
        "We could not offer a lower price for now.",
        "/billing?tab=commitment",
        admin_path="/credits?focus=committed-usage",
        note="required",
    ),
}

assert set(KINDS) == set(get_args(RequestKind)), "every kind says what our yes does"


def kind_of(key: str) -> tuple[RequestKind, Kind] | None:
    """The kind a stored row names; None for one this build no longer offers."""
    return next(((name, kind) for name, kind in KINDS.items() if name == key), None)


__all__ = ["KINDS", "How", "Kind", "NoteRule", "RequestKind", "kind_of"]
