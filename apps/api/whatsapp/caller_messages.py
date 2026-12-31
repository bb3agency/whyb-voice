"""The two WhatsApps a client's CALLERS get from WHYB Voice, sent from the client's own
WhatsApp and never from ours (founder, 19 Dec 2026; D-1152):

* `missed_call`: a campaign rang a person on every try and nobody answered;
* `save_number`: a caller booked, and the next call comes from our agent's number.

Each is a switch of the client account, off until its owner turns it on, because Meta charges
the client's own card for every message.

WHO CARRIES IT. A WhatsApp connected through Meta, when there is one: its ready-made template
(`templates.STANDARD`) is submitted for the client and may be used once Meta approves it.
Otherwise a key the client pasted. With a key the template lives in the client's account at that
company, and neither AiSensy nor Interakt documents a way for us to create or read one
(aisensy.com/tutorials/api-reference-docs and interakt.shop/resource-center/
how-to-send-whatsapp-templates-using-apis-webhooks, read 19 Dec 2026), so the owner adds our
words there and gives its name here (`caller_message_providers`). With neither, nothing is sent
and the reason is recorded: WHYB Voice's own number is no fallback.

ONCE. Meta takes no idempotency key, so a send is three steps: the sender commits a claim, then
`put` asks the network with no transaction open, then the outcome is written. Only an answer that
proves nothing was sent (`retry`) may be tried again. Silence is `unanswered`: the message may be
on the person's phone.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal, get_args
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import whatsapp as wa
from apps.api.actions.credentials import CredentialUnusableError, resolve_credential
from apps.api.actions.execution import REQUEST_TIMEOUT_S, send_prepared
from apps.api.actions.schema import PreparedRequest, WhatsAppConfig
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.crm.swipe import NOT_DELIVERED_RULE, connected_account, sent_message_id
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.integrations.egress_guard import EgressRefusedError, egress_client
from apps.api.whatsapp import accounts, graph, sends, signup, template_users, templates
from apps.api.whatsapp.caller_locale import ENGLISH, caller_locale
from apps.api.whatsapp.webhooks import message_ref

log = get_logger(__name__)

CallerMessage = Literal["missed_call", "save_number"]
CALLER_MESSAGES: Final[tuple[CallerMessage, ...]] = get_args(CallerMessage)
#: What the owner's screens call them (`components/whatsapp/CallerMessages`).
MESSAGE_NAMES: Final[dict[CallerMessage, str]] = {
    "missed_call": "Missed your call",
    "save_number": "Save our number",
}
#: `lead_events.payload.kind` of a missed-call message, the name its rows have always had.
MISSED_CALL_KIND: Final = "campaign_escalation"

Provider = Literal["meta", "meta_cloud", "aisensy", "interakt"]
#: The keys a client can paste that carry a WhatsApp template.
KEY_KINDS: Final = ("aisensy", "interakt", "meta_cloud")

State = Literal[
    "ready",
    "payment",  # Meta refused the last message over payment; the next is still tried
    "waiting",  # Meta is reviewing the message, or it is on its way there
    "unsent",  # Meta never got the message
    "refused",  # Meta refused the message
    "paused",  # Meta holds it back for some hours and lets it go again by itself
    "removed",  # deleted, archived or turned off for good at Meta
    "account_problem",  # the connected number cannot send yet
    "reconnect",  # Meta refuses our key
    "provider_setup",  # a key is saved and the message is not set up at that company
    "not_connected",
]

#: Why a message did not go, as recorded and shown. The owner can clear those in `OWNER_CLEARS`.
NOT_CONNECTED: Final = "whatsapp_not_connected"
RECONNECT: Final = "whatsapp_reconnect_needed"
NOT_READY: Final = "whatsapp_account_not_ready"
TEMPLATE_WAITING: Final = "whatsapp_template_waiting"
TEMPLATE_REFUSED: Final = "whatsapp_template_refused"
TEMPLATE_UNSENT: Final = "whatsapp_template_unsent"
TEMPLATE_REMOVED: Final = "whatsapp_template_removed"
PAYMENT: Final = "whatsapp_payment_problem"
#: Something the message says is not known, such as a number to call.
DETAIL_MISSING: Final = "whatsapp_detail_missing"
KEY_REFUSED: Final = "whatsapp_key_refused"
NOT_REACHED: Final = "whatsapp_not_reached"
UNANSWERED: Final = "whatsapp_unanswered"
HTTP_REFUSED_PREFIX: Final = "whatsapp_http_"
OWNER_CLEARS: Final = (
    NOT_CONNECTED,
    RECONNECT,
    NOT_READY,
    TEMPLATE_WAITING,
    TEMPLATE_REFUSED,
    TEMPLATE_UNSENT,
    TEMPLATE_REMOVED,
    PAYMENT,
    KEY_REFUSED,
)

_REFUSAL_OF: Final[dict[State, str]] = {
    "waiting": TEMPLATE_WAITING,
    "unsent": TEMPLATE_UNSENT,
    "refused": TEMPLATE_REFUSED,
    "paused": TEMPLATE_WAITING,
    "removed": TEMPLATE_REMOVED,
    "payment": PAYMENT,
    "account_problem": NOT_READY,
    "reconnect": RECONNECT,
    "provider_setup": NOT_CONNECTED,
    "not_connected": NOT_CONNECTED,
}

#: The template is missing, paused or disabled (Meta's error page, as `graph.TRY_AGAIN_CODES`).
_TEMPLATE_CODES: Final = frozenset({132001, 132015, 132016})


def standard(message: CallerMessage) -> templates.StandardTemplate:
    return next(t for t in templates.STANDARD if t.purpose == message)


# --- the switches ---------------------------------------------------------------------

_READ: Final[dict[CallerMessage, str]] = {
    "missed_call": "SELECT missed_call_message_enabled FROM organizations",
    "save_number": "SELECT save_number_message_enabled FROM organizations",
}
_LOCK: Final[dict[CallerMessage, str]] = {
    "missed_call": "SELECT missed_call_message_enabled FROM organizations FOR NO KEY UPDATE",
    "save_number": "SELECT save_number_message_enabled FROM organizations FOR NO KEY UPDATE",
}
_WRITE: Final[dict[CallerMessage, str]] = {
    "missed_call": (
        "UPDATE organizations SET missed_call_message_enabled = :enabled, updated_at = now()"
    ),
    "save_number": (
        "UPDATE organizations SET save_number_message_enabled = :enabled, "
        # Whoever uses the switch has its panel in front of them, which says who pays.
        "save_number_moved_at = NULL, updated_at = now()"
    ),
}


async def read_switch(session: AsyncSession, message: CallerMessage) -> bool:
    """RLS scopes it to the session's account (`organizations` matches on `id`)."""
    row = (await session.execute(text(_READ[message]))).first()
    if row is None:
        raise ProblemError.not_found("Business")
    return bool(row[0])


async def write_switch(
    session: AsyncSession, message: CallerMessage, *, tenant_id: UUID, enabled: bool
) -> bool:
    """Set the switch; True when it moved. Turning it on is refused while nothing could carry
    the message, so an "on" switch never stands for a message that cannot exist."""
    row = (await session.execute(text(_LOCK[message]))).first()
    if row is None:
        raise ProblemError.not_found("Business")
    if enabled:
        ready = await readiness(session, message)
        if ready.state in ("not_connected", "provider_setup"):
            raise ProblemError.business_rule(
                NOT_CONNECTED,
                "Connect your WhatsApp first. This message goes from your own number."
                if ready.state == "not_connected"
                else "Add this message at your WhatsApp provider first.",
                remediation="Open Integrations and finish WhatsApp.",
            )
        if ready.account is not None and await templates.standard_missing(
            session, tenant_id=tenant_id, account_id=ready.account.id
        ):
            await signup.queue_templates(
                session, account_id=ready.account.id, tenant_id=tenant_id, again=True
            )
    await session.execute(text(_WRITE[message]), {"enabled": enabled})
    return bool(row[0]) != enabled


# --- what can carry it ----------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Route:
    """One template in one language that can be sent now, and the key it is sent with."""

    provider: Provider
    credential_id: UUID
    template: str
    language: str
    phone_number_id: str | None = None
    #: The connected Meta account; None for a pasted key.
    account_id: UUID | None = None
    #: Which standard message the template is, where it is one of ours.
    purpose: str | None = None


@dataclass(frozen=True, slots=True)
class Readiness:
    state: State
    routes: tuple[Route, ...] = ()
    account: accounts.Account | None = None
    #: Why the English message cannot go while another language can; None when it can. English is
    #: also what a caller gets whose own language has no message, so they get nothing.
    english: State | None = None

    @property
    def refusal(self) -> str:
        """Why this caller gets nothing: `choose` found no route for them."""
        return _REFUSAL_OF[self.english if self.routes and self.english else self.state]


def _account_state(account: accounts.Account) -> State:
    return "reconnect" if account.token_state() == "invalid" else "account_problem"


def _unapproved(statuses: set[str]) -> State:
    """What Meta has done with a message none of these templates can carry."""
    if not statuses or statuses & {"draft", "pending"}:
        return "waiting"
    if "submit_failed" in statuses:
        return "unsent"
    if statuses & {"deleted", "disabled"}:
        return "removed"
    return "paused" if "paused" in statuses and "rejected" not in statuses else "refused"


async def _through_meta(
    session: AsyncSession, purpose: str, account: accounts.Account
) -> Readiness:
    if account.send_block_code is not None:
        # Meta says this number cannot send. The code goes when Meta says otherwise: at the
        # hourly re-read, at Check now, or with a message delivered since (`sends`).
        unpaid = account.send_block_code == str(sends.PAYMENT_ERROR_CODE)
        return Readiness("payment" if unpaid else "account_problem", account=account)
    rows = (
        await session.execute(
            text(
                "SELECT name, language, status FROM whatsapp_templates "
                "WHERE account_id = :a AND origin = 'whyb' AND purpose = :p ORDER BY language"
            ),
            {"a": account.id, "p": purpose},
        )
    ).all()
    credential_id = account.credential_id
    routes = tuple(
        Route(
            provider="meta",
            credential_id=credential_id,
            template=str(r.name),
            language=str(r.language),
            phone_number_id=account.phone_number_id,
            account_id=account.id,
            purpose=purpose,
        )
        for r in rows
        if r.status == "approved" and credential_id is not None
    )
    if not routes:
        return Readiness(_unapproved({str(r.status) for r in rows}), account=account)
    english = (
        None
        if any(route.language == ENGLISH for route in routes)
        else _unapproved({str(r.status) for r in rows if r.language == ENGLISH})
    )
    state: State = "payment" if account.payment == "problem" else "ready"
    return Readiness(state, routes, account, english)


async def send_again(session: AsyncSession, message: CallerMessage, *, tenant_id: UUID) -> None:
    """The owner wants a message back that Meta no longer holds, or never got."""
    ready = await readiness(session, message)
    if ready.account is None or not {"unsent", "removed"} & {ready.state, ready.english}:
        raise ProblemError.conflict(
            "whatsapp_message_not_missing",
            "Meta already has this message.",
            remediation="Refresh the page to see where it is.",
        )
    await templates.send_standard_again(
        session,
        tenant_id=tenant_id,
        account_id=ready.account.id,
        waba_id=ready.account.waba_id,
        token=await accounts.account_token(session, tenant_id=tenant_id, account=ready.account),
        template=standard(message),
    )


async def through_meta(session: AsyncSession, purpose: str) -> Readiness | None:
    """Whether the WhatsApp connected through Meta can carry a standard message now; None when
    there is none."""
    account = await connected_account(session)
    if account is not None:
        return await _through_meta(session, purpose, account)
    live = await accounts.list_accounts(session)
    return Readiness(_account_state(live[0]), account=live[0]) if live else None


async def readiness(session: AsyncSession, message: CallerMessage) -> Readiness:
    """Whether this client's own WhatsApp can carry the message now, and through what."""
    connected = await through_meta(session, message)
    if connected is not None:
        return connected
    chosen = await provider_choice(session, message)
    if chosen is not None:
        return Readiness("ready", (chosen,))
    if await keys(session):
        return Readiness("provider_setup")
    return Readiness("not_connected")


async def going_through(session: AsyncSession) -> dict[UUID, list[CallerMessage]]:
    """The messages that go out now, by the saved key or connection that carries them: what
    stops when that one is disconnected."""
    through: dict[UUID, list[CallerMessage]] = {}
    for message in CALLER_MESSAGES:
        if not await read_switch(session, message):
            continue
        ready = await readiness(session, message)
        for credential_id in dict.fromkeys(route.credential_id for route in ready.routes):
            through.setdefault(credential_id, []).append(message)
    return through


def choose(
    ready: Readiness,
    *,
    call_language: str | None,
    agent_language: str | None,
    call_summarised: bool = False,
) -> Route | None:
    """The caller's language when the message can go in it, else English. A template set up at
    another company is in the one language its owner gave."""
    if ready.routes and ready.account is None:
        return ready.routes[0]
    by_language = {route.language: route for route in ready.routes}
    wanted = caller_locale(
        by_language,
        call_language=call_language,
        agent_language=agent_language,
        call_summarised=call_summarised,
    )
    return by_language.get(wanted)


# --- a message kept at AiSensy, Interakt or under the client's own Meta app -------------


@dataclass(frozen=True, slots=True)
class Key:
    id: UUID
    kind: str
    label: str


async def keys(session: AsyncSession) -> list[Key]:
    """The WhatsApp keys this client pasted, newest first. The key of an account connected
    through Meta is that account's, not one to choose here."""
    rows = (
        await session.execute(
            text(
                "SELECT c.id, c.kind, c.label FROM integration_credentials c "
                "WHERE c.kind = ANY(:kinds) AND NOT EXISTS (SELECT 1 FROM whatsapp_accounts a "
                "WHERE a.credential_id = c.id) ORDER BY c.created_at DESC LIMIT 20"
            ),
            {"kinds": list(KEY_KINDS)},
        )
    ).all()
    return [Key(UUID(str(r[0])), str(r[1]), str(r[2])) for r in rows]


async def provider_choice(session: AsyncSession, message: CallerMessage) -> Route | None:
    row = (
        await session.execute(
            text(
                "SELECT c.kind, p.credential_id, p.template, p.language, p.phone_number_id "
                "FROM caller_message_providers p "
                "JOIN integration_credentials c ON c.id = p.credential_id "
                "WHERE p.message = :m AND c.kind = ANY(:kinds)"
            ),
            {"m": message, "kinds": list(KEY_KINDS)},
        )
    ).first()
    if row is None:
        return None
    return Route(
        provider=row[0],
        credential_id=UUID(str(row[1])),
        template=str(row[2]),
        language=str(row[3]),
        phone_number_id=row[4],
    )


async def set_provider(
    session: AsyncSession,
    message: CallerMessage,
    *,
    tenant_id: UUID,
    credential_id: UUID,
    template: str,
    language: str,
    phone_number_id: str | None,
) -> None:
    """The owner says this message is set up at their provider, and under which name."""
    key = next((k for k in await keys(session) if k.id == credential_id), None)
    if key is None:
        raise ProblemError.not_found("WhatsApp key")
    if language not in standard(message).bodies:
        raise templates.template_refusal(
            "whatsapp_template_language",
            "This message is not written in that language yet.",
            "Pick a language from the list.",
        )
    if key.kind == "meta_cloud" and phone_number_id is None:
        raise templates.template_refusal(
            "meta_cloud_needs_phone_number_id",
            "Meta needs your number's Phone number ID.",
            "Copy it from WhatsApp Manager, API Setup.",
        )
    await session.execute(
        text(
            "INSERT INTO caller_message_providers (id, tenant_id, message, credential_id, "
            "template, language, phone_number_id) VALUES (:id, :tid, :m, :cid, :t, :l, :n) "
            "ON CONFLICT (tenant_id, message) DO UPDATE SET "
            "credential_id = EXCLUDED.credential_id, template = EXCLUDED.template, "
            "language = EXCLUDED.language, phone_number_id = EXCLUDED.phone_number_id, "
            "updated_at = now()"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "m": message,
            "cid": credential_id,
            "t": template,
            "l": language,
            "n": phone_number_id if key.kind == "meta_cloud" else None,
        },
    )


# --- sending --------------------------------------------------------------------------

Outcome = Literal["sent", "refused", "retry", "unanswered"]


@dataclass(frozen=True, slots=True)
class Answer:
    outcome: Outcome
    reason: str | None = None
    #: `message_ref` of Meta's id for the message, which its later reports are matched by.
    ref: str | None = None
    #: The refusal as it came, for `note`.
    status: int | None = None
    body: Any = None


class CannotSendError(Exception):
    """The key is gone or refused, so no request was built."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


async def prepare(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    route: Route,
    to_e164: str,
    values: list[str],
    reply_payloads: Sequence[str] = (),
) -> PreparedRequest:
    """The provider's request, addressed to the number the gate and the consent cleared.
    `reply_payloads` is what a tap on each reply button sends back; only Meta's own way has them."""
    try:
        cred = await resolve_credential(
            session, tenant_id=tenant_id, credential_id=route.credential_id
        )
    except CredentialUnusableError as exc:
        raise CannotSendError(RECONNECT if route.account_id else KEY_REFUSED) from exc
    if cred is None:
        raise CannotSendError(NOT_CONNECTED)
    config = WhatsAppConfig(
        recipient_param="to",
        template=route.template,
        language=route.language,
        phone_number_id=route.phone_number_id,
    )
    if route.provider == "aisensy":
        return wa.build_aisensy(
            config, api_key=cred.secret, recipient_e164=to_e164, body_values=values
        )
    if route.provider == "interakt":
        return wa.build_interakt(
            config,
            api_key=cred.secret,
            recipient_e164=to_e164,
            header_value=None,
            body_values=values,
        )
    fitted = await template_users.values_for(
        session,
        credential_id=route.credential_id,
        name=route.template,
        language=route.language,
        values=values,
    )
    if fitted is None:
        raise CannotSendError(TEMPLATE_REFUSED)
    if not all(value.strip() for value in fitted):
        # A sentence with a hole in it ("Call  to change it") helps nobody.
        raise CannotSendError(DETAIL_MISSING)
    values = fitted
    return wa.build_meta_cloud(
        config,
        access_token=cred.secret,
        recipient_e164=to_e164,
        header_value=None,
        body_values=values,
        reply_payloads=reply_payloads,
    )


def _read_refusal(provider: Provider, status: int, body: Any) -> Answer:
    if provider in ("aisensy", "interakt"):
        # Interakt documents only the 429; AiSensy no refusal at all. A 5xx does not say
        # whether the message was taken.
        if status == 429:
            return Answer("retry", NOT_REACHED)
        if status in (401, 403):
            return Answer("refused", KEY_REFUSED)
        if status >= 500:
            return Answer("unanswered", UNANSWERED)
        return Answer("refused", f"{HTTP_REFUSED_PREFIX}{status}")
    code = graph.error_code(body)
    if graph.token_refused(status, body):
        return Answer("refused", RECONNECT if provider == "meta" else KEY_REFUSED)
    if code == sends.PAYMENT_ERROR_CODE:
        return Answer("refused", PAYMENT)
    if code in sends.NOT_REGISTERED_CODES:
        return Answer("refused", NOT_READY)
    if code in _TEMPLATE_CODES:
        return Answer("refused", TEMPLATE_REFUSED)
    if status == 429 or code in graph.TRY_AGAIN_CODES:
        return Answer("retry", NOT_REACHED)
    if status >= 500:
        # With Meta's own error in it, Meta answered and did not take the message. Without,
        # something between us answered, and Meta may have.
        return Answer("unanswered", UNANSWERED) if code is None else Answer("retry", NOT_REACHED)
    return Answer("refused", f"{HTTP_REFUSED_PREFIX}{status}")


async def put(route: Route, request: PreparedRequest) -> Answer:
    """Ask the provider to send it. Called with no transaction open."""
    try:
        async with egress_client(timeout=REQUEST_TIMEOUT_S, follow_redirects=False) as client:
            response = await send_prepared(request, client=client)
    except (EgressRefusedError, httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
        # No connection was made, so nothing was sent.
        log.warning("caller_whatsapp_not_reached", extra={"error": type(exc).__name__})
        return Answer("retry", NOT_REACHED)
    except (httpx.HTTPError, TimeoutError) as exc:
        log.warning("caller_whatsapp_unanswered", extra={"error": type(exc).__name__})
        return Answer("unanswered", UNANSWERED)
    status = int(response.status_code)
    if 200 <= status < 300:
        message_id = sent_message_id(response) if route.provider.startswith("meta") else None
        return Answer("sent", ref=message_ref(message_id) if message_id else None)
    try:
        body = response.json()
    except ValueError:
        body = None
    answer = _read_refusal(route.provider, status, body)
    log.warning(
        "caller_whatsapp_refused",
        extra={"provider": route.provider, "status": status, "reason": answer.reason},
    )
    return Answer(answer.outcome, answer.reason, status=status, body=body)


async def note(session: AsyncSession, *, route: Route, answer: Answer) -> None:
    """What Meta's refusal says about the whole account, on the owner's screen (`sends`)."""
    if answer.status is None or route.account_id is None:
        return
    await sends.note_refusal(
        session, credential_id=route.credential_id, status=answer.status, body=answer.body
    )


# --- what Meta says later -------------------------------------------------------------


async def person_messaged(session: AsyncSession, *, ref: str) -> str | None:
    """The number a message of this client's went to, by its `message_ref`: who is answering when
    Meta names nobody. None for one we keep no reference of, and for one an agent's action sent to
    somebody other than the person on the call."""
    found = (
        await session.execute(
            text(
                "SELECT l.phone_e164 FROM lead_events e JOIN leads l ON l.id = e.lead_id "
                "WHERE e.type = 'notification' AND e.payload->>'message_ref' = :ref "
                "UNION ALL "
                "SELECT CASE WHEN c.direction = 'inbound' AND NOT c.caller_id_hidden "
                "THEN c.from_e164 WHEN c.direction = 'inbound' THEN l.phone_e164 "
                "ELSE c.to_e164 END FROM save_number_messages m JOIN calls c ON c.id = m.call_id "
                "LEFT JOIN leads l ON l.id = c.lead_id WHERE m.message_ref = :ref "
                "UNION ALL "
                "SELECT CASE WHEN c.direction = 'inbound' AND NOT c.caller_id_hidden "
                "THEN c.from_e164 WHEN c.direction = 'inbound' THEN l.phone_e164 "
                "ELSE c.to_e164 END FROM action_invocations i "
                "JOIN calls c ON c.engine_call_id = i.call_ref "
                "LEFT JOIN leads l ON l.id = c.lead_id "
                "WHERE i.message_ref = :ref AND i.to_caller LIMIT 1"
            ),
            {"ref": ref},
        )
    ).scalar()
    return str(found) if found else None


async def record_not_delivered(session: AsyncSession, *, ref: str, meta_code: str | None) -> bool:
    """Meta took the message and could not deliver it. The row stays the once-per-person
    claim, so the person is not messaged again; a repeated report changes nothing."""
    missed = await session.execute(
        text(
            "UPDATE lead_events SET payload = payload || jsonb_strip_nulls(jsonb_build_object("
            "'delivered', false, 'status', 'not_delivered', 'reason', CAST(:rule AS text), "
            "'meta_code', CAST(:code AS text))), updated_at = now() "
            "WHERE type = 'notification' AND payload->>'kind' = :kind "
            "AND payload->>'message_ref' = :ref AND payload->>'status' = 'delivered'"
        ),
        {"rule": NOT_DELIVERED_RULE, "code": meta_code, "kind": MISSED_CALL_KIND, "ref": ref},
    )
    if rowcount_of(missed) > 0:
        return True
    saved = await session.execute(
        text(
            "UPDATE save_number_messages SET status = 'not_delivered', refusal_code = :rule, "
            "updated_at = now() WHERE message_ref = :ref AND status = 'sent'"
        ),
        {"rule": NOT_DELIVERED_RULE, "ref": ref},
    )
    if rowcount_of(saved) > 0:
        return True
    # One an agent's action sent on a call: said in the action's own run log and in the number's
    # history (`history`).
    run = await session.execute(
        text(
            "UPDATE action_invocations SET status = 'not_delivered', updated_at = now() "
            "WHERE message_ref = :ref AND status IN ('delivered', 'link_sent')"
        ),
        {"ref": ref},
    )
    return rowcount_of(run) > 0


@dataclass(frozen=True, slots=True)
class Last:
    """The latest try of one message: when, and why it did not go when it did not."""

    at: datetime
    sent: bool
    reason: str | None


_LAST: Final[dict[CallerMessage, str]] = {
    "missed_call": (
        "SELECT updated_at, payload->>'status' = 'delivered', NULLIF(payload->>'reason', '') "
        "FROM lead_events WHERE type = 'notification' "
        "AND payload->>'kind' = 'campaign_escalation' "
        "AND payload->>'status' NOT IN ('sending', 'scheduled') "
        "ORDER BY updated_at DESC LIMIT 1"
    ),
    "save_number": (
        "SELECT updated_at, status = 'sent', refusal_code FROM save_number_messages "
        "WHERE status NOT IN ('queued', 'scheduled') ORDER BY updated_at DESC LIMIT 1"
    ),
}


async def last_try(session: AsyncSession, message: CallerMessage) -> Last | None:
    row = (await session.execute(text(_LAST[message]))).first()
    return Last(row[0], bool(row[1]), row[2]) if row is not None else None


__all__ = [
    "CALLER_MESSAGES",
    "DETAIL_MISSING",
    "HTTP_REFUSED_PREFIX",
    "MISSED_CALL_KIND",
    "NOT_CONNECTED",
    "NOT_REACHED",
    "OWNER_CLEARS",
    "UNANSWERED",
    "Answer",
    "CallerMessage",
    "CannotSendError",
    "Key",
    "Last",
    "Outcome",
    "Provider",
    "Readiness",
    "Route",
    "State",
    "choose",
    "keys",
    "last_try",
    "note",
    "person_messaged",
    "prepare",
    "provider_choice",
    "put",
    "read_switch",
    "readiness",
    "record_not_delivered",
    "send_again",
    "set_provider",
    "standard",
    "through_meta",
    "write_switch",
]
