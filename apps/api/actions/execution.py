"""Execute one action — the single place bindings, credentials, SSRF vetting and the
external call meet, for every engine and every trigger.

Callers: the in-call door (`in_call.run_in_call_action`, reached by the engines' in-call
action route), the background job that finishes a slow
in-call write (`workers/client_actions.py`), and the client's Test button. ONE executor, so an
action behaves the same however it was invoked (D-700).

THE BUDGET. A caller is waiting on an in-call action, in silence. Each external request here is
bounded by `REQUEST_TIMEOUT_S` and the whole action by the caller's `budget_s`; a write whose
result the agent does not need to speak (a CRM push, a sheet row) is acknowledged at once and
finished in the background by the caller of this module.

WHAT THE MODEL SEES. Every answer handed back passes `for_model`: clipped to
`MAX_ANSWER_CHARS` and run through the platform's redaction pass, so a client API that
returns a card number, an email or another customer's phone never reaches a prompt (and so
never the caller's ear). A custom API's response body is read to at most
`MAX_RESPONSE_BYTES` before it is parsed, and redirects are never followed (a 3xx is
reported as that status), so a redirect cannot carry a request past the egress guard.

THE CALLER'S NUMBER is `CallFacts.caller_e164`, our record of who is on the line — the voice
platform's `phone` on the call, or the call row. A `lead_var` binding is filled from it and
NOTHING the engine or the model sent can override it.

HARD RULE 6. Nothing here logs a phone number, a message body or an external payload. The
audit summary carries ids, the kind/provider, the outcome and the duration — never a value.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import secrets
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Collection, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, Final, cast
from urllib.parse import urlencode, urlsplit, urlunsplit
from uuid import UUID, uuid4
from weakref import WeakValueDictionary

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words
from whyb_shared.lead_fields import NAME_KEY
from whyb_shared.spoken_numbers import said_at, said_when, spoken_clock
from whyb_shared.spoken_style import SpokenDates, has_spoken_dates, spoken_dates

from apps.api.actions import calendar as gcal
from apps.api.actions import crm, oauth
from apps.api.actions import payment_links as rzp
from apps.api.actions import sheets as gsheets
from apps.api.actions import whatsapp as wa
from apps.api.actions.credentials import (
    CredentialUnusableError,
    ResolvedCredential,
    resolve_credential,
    rotate_credential,
)
from apps.api.actions.schema import (
    BOOKING_DAYS,
    BookingDay,
    BookingWindow,
    CalendarConfig,
    CallerLookupConfig,
    CrmConfig,
    CustomApiConfig,
    ParamSpec,
    PaymentLinkConfig,
    PreparedRequest,
    SheetsConfig,
    WhatsAppConfig,
    lead_field_key,
)
from apps.api.actions.service import LoadedTool, kept_in_a_sheet
from apps.api.agents.business_hours import UNTIL_MIDNIGHT, day_sittings
from apps.api.compliance.trial_access import restricting_trial
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.core.redis import get_redis, release_lease
from apps.api.core.settings import get_settings
from apps.api.core.storable import storable
from apps.api.crm.note_language import callers_words, shown_note
from apps.api.ingest.service import normalize_phone
from apps.api.integrations.egress_guard import (
    EgressRefusedError,
    assert_public_http_url,
    egress_client,
    read_capped,
)
from apps.api.reliability.service import enqueue_outbox
from apps.workers.google_sheets import asked_too_often
from apps.workers.redaction import redact

log = get_logger(__name__)

# The ARQ job that appends the audit row. Spelled here (with the enqueuer) rather than
# imported from the worker, following `integrations.service.OUTBOUND_WEBHOOK_JOB`. Asserted
# equal to `apps.workers.action_audit.ACTION_AUDIT_JOB` by a test.
ACTION_AUDIT_JOB = "record_action_invocation"

#: One external request. Inside a call the outer `in_call.IN_CALL_BUDGET_S` (6 s) still caps a
#: request plus a token refresh, so a second slow request is cut short there.
REQUEST_TIMEOUT_S: Final = 4.0
#: The most of an external response we read before parsing it.
MAX_RESPONSE_BYTES: Final = 64 * 1024
#: The most of a Google Sheet. `MAX_RESPONSE_BYTES` cut a sheet of a few hundred rows in half,
#: and half a JSON answer reads as an empty sheet.
MAX_SHEET_BYTES: Final = 4 * 1024 * 1024
#: Wall-clock ceiling on ONE request, connect to last byte. `REQUEST_TIMEOUT_S` is httpx's
#: per-phase timeout, which a server dripping one byte every few seconds never trips; the
#: Test button and the background/after-call runs pass no `budget_s`, so without this a
#: client's endpoint could hold an API request (and its DB session) open for hours.
SEND_DEADLINE_S: Final = 3 * REQUEST_TIMEOUT_S
#: The most answer text handed to the model: what the voice platform reads (~4,000).
MAX_ANSWER_CHARS: Final = 4000
#: How many free slots a calendar check offers.
FREE_SLOTS_OFFERED: Final = 3
#: How far past its start an availability check looks. The end is what the model made of the
#: caller's words, and walking a window of centuries slot by slot stops every call on the server.
CHECK_AHEAD: Final = timedelta(days=60)


#: Outcomes where the request may have left us and no answer came back: the other side may
#: have done it. Saying "nothing was done", or sending it again, would then be wrong.
UNANSWERED: Final = frozenset(
    {"timeout", "ReadTimeout", "WriteTimeout", "ReadError", "WriteError", "RemoteProtocolError"}
)


#: Outcomes worth another attempt: the vendor was slow, busy or broken, not refusing us.
#: The httpx names are the transport failures `execute_action` reports by type: a timeout,
#: a connection that could not be made or was dropped mid-exchange, or a full pool.
_PASSING_PREFIXES: Final = (
    "http_5",
    # Refused for its rate, so nothing was sent or saved and a repeat is safe.
    "http_429",
    # Another save of the same call's sheet row was still running.
    "sheet_busy",
    # Another save of the same caller was still running.
    "crm_busy",
    "timeout",
    "unreachable",
    "ReadTimeout",
    "WriteTimeout",
    "PoolTimeout",
    "ConnectTimeout",
    "ConnectError",
    "ReadError",
    "WriteError",
    "RemoteProtocolError",
)
_PASSING_CODES: Final = frozenset({"crm_error", "sheet_error", "auth_unavailable"})


def failed_in_passing(status: str, payload: dict[str, Any]) -> bool:
    """Did this run fail for something that may be over soon? `may_have_acted` says apart from this
    whether a repeat could do it twice."""
    if status.startswith(_PASSING_PREFIXES):
        return True
    code = payload.get("status_code")
    return status in _PASSING_CODES and (code == 429 or (isinstance(code, int) and code >= 500))


def may_have_acted(tool: LoadedTool, status: str) -> bool:
    """Did this run end without an answer, on an action a repeat would do a second time: a
    message, a payment link, a booking, a POST to the client's own system? A CRM record and a
    sheet row are keyed on the caller or the call, and a lookup changes nothing."""
    if status not in UNANSWERED:
        return False
    return (
        tool.kind in ("whatsapp", "payment_link")
        or (tool.kind == "calendar" and tool.config.get("operation") == "book")
        or (tool.kind == "custom_api" and tool.config.get("method") == "POST")
    )


@dataclass(frozen=True, slots=True)
class CallFacts:
    """What we know about the call an action runs on, from OUR records — never the model."""

    #: The engine's call id (or our calls.id on a test). Ids only; safe to audit.
    call_ref: str | None
    #: The other party on the line, E.164.
    caller_e164: str | None
    direction: str | None = None
    #: Our `calls.id`, when the call has a row. A spoken WhatsApp opt-in names it
    #: (`consent_ledger.call_id`), so a call without one cannot record a grant.
    call_id: UUID | None = None
    #: The campaign or line it ran for, where no call of ours says so (a look-up before the
    #: dial, a test). Logged as the run's reference (`JOB_REF_PREFIX`).
    job_id: UUID | None = None


#: `action_invocations.call_ref` of a run no call names: `job:<campaign or line>`.
#: `crm/attention.py` reads it to tell whose settings a run used.
JOB_REF_PREFIX: Final = "job:"


@dataclass(frozen=True, slots=True)
class ExecutionResult:
    """What an execution returns. `ok` is for our own accounting; `payload` is the JSON the
    model reads (already redacted and clipped); `status` is the outcome code the audit row
    and the spoken answer key on."""

    ok: bool
    payload: dict[str, Any]
    status: str
    #: The WhatsApp it sent, by `whatsapp/webhooks.message_ref`, and whether that went to the
    #: person on the call. For the run log only: never the model's.
    message_ref: str | None = None
    to_caller: bool | None = None


def _refused(status: str, **payload: Any) -> ExecutionResult:
    return ExecutionResult(ok=False, payload={"error": status, **payload}, status=status)


def resolve_values(params: list[dict[str, Any]], received: dict[str, Any]) -> dict[str, Any]:
    """The value of every binding by name: static from the spec, ai/lead_var from what was
    received. A missing value resolves to None and the field is dropped downstream rather
    than sent as the string "None"."""
    values: dict[str, Any] = {}
    for raw in params:
        spec = ParamSpec.model_validate(raw)
        if spec.source == "static":
            values[spec.name] = spec.value
        else:
            values[spec.name] = received.get(spec.name)
    return values


def lead_values(params: list[dict[str, Any]], call: CallFacts) -> dict[str, Any]:
    """`lead_var` bindings filled from our record of the call."""
    inbound = call.direction != "outbound"
    facts = {
        "caller_phone": call.caller_e164,
        "from_number": call.caller_e164 if inbound else None,
        "to_number": None if inbound else call.caller_e164,
        "call_sid": call.call_ref,
    }
    out: dict[str, Any] = {}
    for raw in params:
        spec = ParamSpec.model_validate(raw)
        if spec.source == "lead_var" and spec.lead_var in facts:
            out[spec.name] = facts.get(spec.lead_var)
    return out


#: The kinds of action whose words reach the caller: they say what the caller said in the
#: caller's own words (`leads.data_said`), where every other kind sends the account's language.
MESSAGES_THE_CALLER: Final = frozenset({"whatsapp", "payment_link"})

#: The details this agent captured about this caller on earlier calls. `leads` is unique on
#: (tenant_id, phone_e164, agent_id) and RLS scopes the tenant, so this is one row or none.
_LEAD_DATA_SQL = (
    "SELECT data, data_said, name FROM leads WHERE agent_id = :aid AND phone_e164 = :phone "
    "AND deleted_at IS NULL LIMIT 1"
)


async def captured_values(
    session: AsyncSession, *, tool: LoadedTool, call: CallFacts
) -> dict[str, Any]:
    """`field:<key>` bindings filled from what the agent has already captured about the caller
    (`leads.data`). A caller the agent has never captured anything for, or a detail it did not
    get, resolves to None and the field is dropped downstream. No query when the action binds
    no captured detail, so an ordinary in-call action pays nothing for this."""
    wanted = {
        spec.name: key
        for spec in (ParamSpec.model_validate(raw) for raw in tool.params)
        if spec.source == "lead_var" and (key := lead_field_key(spec.lead_var)) is not None
    }
    if not wanted:
        return {}
    row: Any = None
    if call.caller_e164:
        row = (
            await session.execute(
                text(_LEAD_DATA_SQL), {"aid": tool.agent_id, "phone": call.caller_e164}
            )
        ).one_or_none()
    stored = (
        callers_words(row[0], row[1] if tool.kind in MESSAGES_THE_CALLER else None)
        if row is not None
        else {}
    )
    if row is not None and tool.kind == "whatsapp" and not str(stored.get(NAME_KEY) or "").strip():
        # The name the account has for them, where no call of theirs gave one.
        stored = {**stored, NAME_KEY: row[2]}
    return {name: stored.get(key) for name, key in wanted.items()}


def _stringify(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def for_model(value: Any) -> Any:
    """Redact every string the model will read (phones, emails, cards, OTPs, …), recursively,
    then bound the whole answer. Names and ordinary words pass untouched."""
    if isinstance(value, str):
        return redact(value).text
    if isinstance(value, dict):
        return {str(k): for_model(v) for k, v in value.items()}
    if isinstance(value, list):
        return [for_model(v) for v in value]
    return value


def _bounded(payload: dict[str, Any]) -> dict[str, Any]:
    redacted = for_model(payload)
    encoded = json.dumps(redacted, ensure_ascii=False, default=str)
    if len(encoded) <= MAX_ANSWER_CHARS:
        return dict(redacted)
    return {"truncated": True, "text": encoded[:MAX_ANSWER_CHARS]}


async def _send(
    request: PreparedRequest, *, client: httpx.AsyncClient, max_bytes: int = MAX_RESPONSE_BYTES
) -> httpx.Response:
    """Put one `PreparedRequest` on the wire after vetting its host, reading at most
    `max_bytes` of the answer. Never follows a redirect."""
    vetted = await assert_public_http_url(request.url, field="url")
    req = client.build_request(
        request.method,
        vetted.url,
        # As UTF-8 bytes: httpx encodes a text value as ASCII and raises on a Telugu name.
        headers=[
            (key.encode("ascii"), value.encode("utf-8"))
            for key, value in (request.headers or {}).items()
        ],
        json=request.json_body,
        data=request.form_body,
        timeout=REQUEST_TIMEOUT_S,
    )
    capped = await read_capped(client, req, max_bytes=max_bytes, deadline_s=SEND_DEADLINE_S)
    if capped.response.status_code == 401:
        _forget_access_token(request.headers or {})
    return capped.response


async def send_prepared(
    request: PreparedRequest, *, client: httpx.AsyncClient, max_bytes: int = MAX_RESPONSE_BYTES
) -> httpx.Response:
    """`_send` for a caller outside this module (the leads screen's WhatsApp follow-up,
    `crm/swipe.py`), so there is one way a prepared vendor request reaches the wire."""
    return await _send(request, client=client, max_bytes=max_bytes)


def _with_query(url: str, query: dict[str, str]) -> str:
    """`url` with `query` added to whatever query string the client already put in it."""
    if not query:
        return url
    parts = urlsplit(url)
    joined = "&".join(q for q in (parts.query, urlencode(query)) if q)
    return urlunsplit(parts._replace(query=joined))


def _json(response: httpx.Response) -> Any:
    try:
        return storable(response.json())
    except (ValueError, RecursionError):
        return None


def _ok(response: httpx.Response) -> bool:
    return 200 <= response.status_code < 300


async def execute_action(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    received: dict[str, Any],
    source: str,
    client: httpx.AsyncClient | None = None,
    audit: bool = True,
    call: CallFacts | None = None,
    budget_s: float | None = None,
    spoken: wa.SpokenConsent | None = None,
) -> ExecutionResult:
    """Run one action end to end and return the result for the model.

    `received` holds AI-extracted arguments keyed by param name; `call` is our record of the
    call (its `lead_var` values win over anything received). `source` is `in_call` /
    `background` / `after_call` / `test` for the audit trail. Raises nothing for an ordinary
    failure — a refusal is an `ExecutionResult` the agent can relay rather than an exception
    that would surface to the caller as dead air.
    """
    started = time.monotonic()
    facts = call or CallFacts(call_ref=None, caller_e164=None)
    # With a call in hand its values are the only ones a call variable may take; without
    # one (a caller that supplies its own, such as a unit of the executor) `received` is used.
    merged = {**received, **lead_values(tool.params, call)} if call is not None else received
    if call is not None:
        captured = await captured_values(session, tool=tool, call=call)
        if source == "test":
            # The Test button's caller is the business's own number, which usually has no
            # lead: the sample value typed for the detail stands in unless one was captured.
            captured = {k: v for k, v in captured.items() if v is not None}
        merged = {**merged, **captured}
    owns = client is None
    http = client or egress_client(timeout=REQUEST_TIMEOUT_S, follow_redirects=False)
    try:
        result = await _outcome(
            _dispatch(session, tool=tool, received=merged, call=facts, client=http, spoken=spoken),
            budget_s=budget_s,
        )
    finally:
        if owns:
            await http.aclose()
    result = replace(result, payload=_bounded(result.payload))

    if audit:
        await _record_run(
            session, tool=tool, result=result, source=source, call=facts, began=started
        )
    return result


async def run_beside(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    doing: Callable[[httpx.AsyncClient], Awaitable[ExecutionResult]],
    job_id: UUID | None,
) -> ExecutionResult:
    """Something done on an action's own account apart from any call (a booking moved in our app),
    refused in `execute_action`'s words. Only one that did not work is put in the action's run log,
    where Needs attention reads what is lost: the log's other outcomes are those of a call."""
    began = time.monotonic()
    async with egress_client(timeout=REQUEST_TIMEOUT_S, follow_redirects=False) as client:
        result = await _outcome(doing(client))
    if not result.ok:
        call = CallFacts(call_ref=None, caller_e164=None, job_id=job_id)
        await _record_run(
            session, tool=tool, result=result, source="background", call=call, began=began
        )
    return result


async def _outcome(
    running: Awaitable[ExecutionResult], *, budget_s: float | None = None
) -> ExecutionResult:
    """What came of it, an ordinary failure told as a refusal."""
    try:
        async with asyncio.timeout(budget_s):
            return await running
    except TimeoutError:
        return _refused("timeout")
    except EgressRefusedError as exc:
        return _refused(exc.code)
    except CredentialUnusableError:
        return _refused("credential_unusable")
    except TokenRefreshUnavailableError as exc:
        # Not `auth_failed`: that one asks the client to reconnect. This is retried
        # (`workers/client_actions._transient`) and the connection is left alone.
        return _refused("auth_unavailable", status_code=exc.status_code)
    except ProblemError as exc:
        # A refusal of ours mid-action (the platform's sign-in app was removed, a builder
        # refused a config): an answer the agent can say, never a 500 on a live call.
        return _refused(exc.code)
    except UnicodeError:
        # A header name or a value that cannot be written as a request at all.
        return _refused("misconfigured")
    except httpx.HTTPError as exc:
        # The error TYPE is safe to surface; the URL/body never are (hard rule 6).
        return ExecutionResult(
            ok=False, payload={"error": "unreachable"}, status=type(exc).__name__
        )


async def _record_run(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    result: ExecutionResult,
    source: str,
    call: CallFacts,
    began: float,
) -> None:
    """DEFERRED so a call's path writes no DB row (hard rule 3). Ids and outcome only."""
    record = {
        "tenant_id": str(tool.tenant_id),
        "agent_id": str(tool.agent_id),
        "tool_id": str(tool.id),
        "kind": tool.kind,
        "provider": tool.provider or "",
        "status": result.status,
        "source": source,
        "call_ref": f"{JOB_REF_PREFIX}{call.job_id}" if call.job_id else call.call_ref or "",
        "credential_id": None if tool.credential_id is None else str(tool.credential_id),
        "duration_ms": int((time.monotonic() - began) * 1000),
        "message_ref": result.message_ref,
        "to_caller": result.to_caller,
    }
    try:
        await enqueue(ACTION_AUDIT_JOB, record)
    except Exception as exc:
        # The booking is made or the message sent by now. Raised, it would undo our own record
        # of it, tell the caller it failed, and have it done a second time.
        log.warning("action_record_not_queued", extra={"error": type(exc).__name__})
        await enqueue_outbox(session, job=ACTION_AUDIT_JOB, payload=record)


async def _dispatch(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    received: dict[str, Any],
    call: CallFacts,
    client: httpx.AsyncClient,
    spoken: wa.SpokenConsent | None = None,
) -> ExecutionResult:
    values = resolve_values(tool.params, received)
    if tool.kind == "custom_api":
        return await _run_custom_api(session, tool=tool, values=values, client=client)
    if tool.kind == "whatsapp":
        return await _run_whatsapp(
            session, tool=tool, values=values, client=client, call=call, spoken=spoken
        )
    if tool.kind == "calendar":
        return await _run_calendar(session, tool=tool, values=values, client=client, call=call)
    if tool.kind == "sheets":
        return await _run_sheets(session, tool=tool, values=values, client=client, call=call)
    if tool.kind == "payment_link":
        return await _run_payment_link(
            session, tool=tool, values=values, client=client, call=call, spoken=spoken
        )
    if tool.kind == "crm":
        return await _run_crm(session, tool=tool, values=values, client=client, call=call)
    if tool.kind == "caller_lookup":
        return await _run_caller_lookup(session, tool=tool, client=client, call=call)
    return _refused("misconfigured")


async def _credential(
    session: AsyncSession, tool: LoadedTool, credential_id: UUID | None = None
) -> ResolvedCredential | None:
    cid = credential_id or tool.credential_id
    if cid is None:
        return None
    return await resolve_credential(session, tenant_id=tool.tenant_id, credential_id=cid)


# --- OAuth access tokens ---------------------------------------------------------------

#: Access tokens minted from a stored refresh token, keyed by (credential id, version): a
#: rotation bumps the version and so never reuses a token from the old grant. Process-local
#: and short-lived; the refresh token stays the only durable credential.
_ACCESS: dict[tuple[str, int], tuple[str, float, dict[str, Any]]] = {}
_ACCESS_SKEW_S: Final = 60.0


#: One refresh of a connection at a time: calls that start together would each ask for a token,
#: and Zoho gives a connection ten in ten minutes (crm/developer/docs/api/v8/
#: token-validity.html, read 19 Dec 2026).
#: Weak, so a lock lasts exactly as long as somebody holds it or waits for it.
_REFRESHING: WeakValueDictionary[tuple[str, int], asyncio.Lock] = WeakValueDictionary()

#: A refresh token a vendor replaced ours with, by the connection as it was read, until a row
#: holding it is read instead. The vendor may already have ended the old one, so a save that
#: fails must leave the next action able to use this one and to save it.
_REPLACED: dict[tuple[str, int], str] = {}

#: In a token's extras: the refresh token it belongs with, when that was not yet in the row.
_BELONGS_WITH: Final = "belongs_with"


def reset_access_cache() -> None:
    _ACCESS.clear()
    _REFRESHING.clear()
    _REPLACED.clear()
    gsheets.forget_call_columns()


def _forget_access_token(headers: dict[str, str]) -> None:
    """Drop a cached access token the provider has just refused. Without this a token revoked
    before its expiry is sent, and refused, until the cache times it out (up to an hour), and
    no run refreshes to learn whether the connection itself still holds."""
    scheme, _, token = (headers.get("Authorization") or "").partition(" ")
    if not token or scheme not in ("Bearer", "Zoho-oauthtoken"):
        return
    for key in [key for key, held in _ACCESS.items() if held[0] == token]:
        del _ACCESS[key]


#: How long a booking may hold its calendar between reading it free and writing the event:
#: longer than those requests together, short enough that a crashed holder frees it.
CALENDAR_LEASE_S: Final = 15
#: How long a booking waits for another booking on the same calendar: inside the in-call
#: budget, with room left for the requests themselves.
CALENDAR_LEASE_WAIT_S: Final = 2.0
#: How long a sheet save holds the call's row: one save is at most four requests.
SHEET_LEASE_S: Final = 60
#: How long a CRM save holds its caller: up to six requests (a remembered record tried first, then
#: a search, a write and a note), each ended by `SEND_DEADLINE_S`.
CRM_LEASE_S: Final = 90
_LEASE_POLL_S: Final = 0.2


@asynccontextmanager
async def _lease(name: str, *, ttl_s: int, wait_s: float = 0.0) -> AsyncIterator[bool | None]:
    """Hold `name` across processes while the body runs: True when held, False when another
    holder kept it past `wait_s`, None when Redis could not say, in which case the body runs
    unguarded rather than every action being refused while Redis is down."""
    key = f"actions:lease:{hashlib.sha256(name.encode()).hexdigest()}"
    token = secrets.token_hex(16)
    deadline = time.monotonic() + wait_s
    held: bool | None = False
    while True:
        try:
            if await get_redis().set(key, token, nx=True, ex=ttl_s):
                held = True
                break
        except Exception as exc:
            log.warning("action_lease_unavailable", extra={"error": type(exc).__name__})
            held = None
            break
        if time.monotonic() >= deadline:
            break
        await asyncio.sleep(_LEASE_POLL_S)
    try:
        yield held
    finally:
        if held:
            try:
                await release_lease(get_redis(), key, token)
            except Exception as exc:
                log.warning("action_lease_not_released", extra={"error": type(exc).__name__})


class TokenRefreshUnavailableError(Exception):
    """The OAuth token endpoint answered 429 or 5xx: try again later, not reconnect."""

    def __init__(self, status_code: int) -> None:
        super().__init__(f"token endpoint answered {status_code}")
        self.status_code = status_code


async def _access_token(
    cred: ResolvedCredential,
    *,
    credential_id: UUID,
    client: httpx.AsyncClient,
    force: bool = False,
    min_left_s: float = 0.0,
) -> tuple[str, dict[str, Any]] | None:
    """(access token, token response extras such as Zoho's `api_domain`), or None when the
    grant is gone. `force` skips the cache: the vendor refused the cached token.
    `min_left_s` renews one that would not last that much longer."""
    key = (str(credential_id), cred.version)

    def kept() -> tuple[str, dict[str, Any]] | None:
        held = None if force else _ACCESS.get(key)
        if held is None or held[1] <= time.monotonic() + min_left_s:
            return None
        # Kept for a row that was never saved, and the owner has since connected another account.
        if held[2].get(_BELONGS_WITH, cred.secret) != cred.secret:
            return None
        return held[0], held[2]

    if (cached := kept()) is not None:
        return cached
    if cred.kind not in oauth.OAUTH_KINDS:
        return None
    turn = _REFRESHING.setdefault(key, asyncio.Lock())
    async with turn:
        # Whoever held the turn may have just renewed it.
        return kept() or await _refreshed(cred, key=key, client=client)


async def _refreshed(
    cred: ResolvedCredential, *, key: tuple[str, int], client: httpx.AsyncClient
) -> tuple[str, dict[str, Any]] | None:
    """A new access token from the connection's refresh token, kept in `_ACCESS`."""
    now = time.monotonic()
    kind = cast("oauth.OAuthKind", cred.kind)
    accounts = cred.non_secret.get("accounts_server")
    ours = _REPLACED.get(key, cred.secret)
    request = oauth.refresh_request(
        kind,
        refresh_token=ours,
        accounts_server=accounts if isinstance(accounts, str) else None,
    )
    response = await _send(request, client=client)
    body = _json(response)
    outcome = oauth.refresh_outcome(response.status_code, body)
    if outcome == "busy":
        # The provider's token endpoint is busy or broken, which says nothing about the
        # grant: telling the client to reconnect would be wrong, so this is a retryable
        # outcome rather than the `None` that means the connection lapsed. A busy answer
        # that came as a 200 is reported as 429 so the retry ladder treats it as one.
        log.info(
            "action_token_refresh_unavailable",
            extra={"kind": kind, "status": response.status_code},
        )
        raise TokenRefreshUnavailableError(
            response.status_code if response.status_code != 200 else 429
        )
    if outcome == "our_app":
        # The client's grant is intact: tried again until our key is mended, never "reconnect".
        oauth.tell_us_our_app_is_refused(kind)
        raise TokenRefreshUnavailableError(503)
    if outcome == "refused" or not isinstance(body, dict):
        _ACCESS.pop(key, None)
        log.info(
            "action_token_refresh_refused", extra={"kind": kind, "status": response.status_code}
        )
        return None
    token = str(body.get("access_token"))
    try:
        ttl = float(body.get("expires_in") or 1800)
    except (TypeError, ValueError):
        ttl = 1800.0
    extras = {"api_domain": body.get("api_domain") or cred.non_secret.get("api_domain")}
    _ACCESS[key] = (token, now + max(ttl - _ACCESS_SKEW_S, 0.0), extras)
    renewed = body.get("refresh_token")
    if isinstance(renewed, str) and renewed and renewed != ours:
        _REPLACED[key] = renewed
    return token, extras


async def access_for_call(
    cred: ResolvedCredential, *, credential_id: UUID, client: httpx.AsyncClient, min_left_s: float
) -> tuple[str, dict[str, Any]] | None:
    """`_access_token` ahead of need (`actions/ready.py`), good for at least `min_left_s`."""
    return await _access_token(
        cred, credential_id=credential_id, client=client, min_left_s=min_left_s
    )


async def access_token_for(
    cred: ResolvedCredential,
    *,
    credential_id: UUID,
    client: httpx.AsyncClient,
    raise_unavailable: bool = False,
) -> str | None:
    """A live access token for a stored OAuth connection, or None when there is none.

    None also covers a busy token endpoint, for the callers outside an action (the sheet
    delivery treats None as transient already); actions read `_access_token` directly so
    they can tell the two apart."""
    try:
        access = await _access_token(cred, credential_id=credential_id, client=client)
    except TokenRefreshUnavailableError:
        if raise_unavailable:
            raise
        return None
    return access[0] if access is not None else None


# --------------------------------------------------------------- custom API ----


async def _run_custom_api(
    session: AsyncSession, *, tool: LoadedTool, values: dict[str, Any], client: httpx.AsyncClient
) -> ExecutionResult:
    config = CustomApiConfig.model_validate(tool.config)
    headers = {
        # One line: a header cannot hold a line break, which would refuse the whole request.
        f.key: " ".join(_stringify(values.get(f.param)).split())
        for f in config.headers
        if values.get(f.param) is not None
    }
    query = {
        f.key: _stringify(values.get(f.param))
        for f in config.query
        if values.get(f.param) is not None
    }
    # Auth from the saved credential — never a static param (see `CustomApiConfig`).
    if tool.credential_id is not None:
        cred = await _credential(session, tool)
        if cred is None:
            return _refused("no_credential")
        headers[config.auth_header] = f"{config.auth_scheme}{cred.secret}"
    body: dict[str, Any] | None = None
    if config.method == "POST":
        body = {f.key: values.get(f.param) for f in config.body if values.get(f.param) is not None}
        headers.setdefault("Content-Type", "application/json")
    url = _with_query(config.url, query)
    response = await _send(
        PreparedRequest(method=config.method, url=url, headers=headers, json_body=body),
        client=client,
    )
    data = _json(response)
    payload: dict[str, Any] = (
        {"status_code": response.status_code, "data": data}
        if data is not None
        else {
            "status_code": response.status_code,
            "body": storable(response.text)[:MAX_ANSWER_CHARS],
        }
    )
    return ExecutionResult(ok=_ok(response), payload=payload, status=f"http_{response.status_code}")


# ----------------------------------------------------------------- whatsapp ----


async def _messaging_gate(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    recipient: str,
    test_recipient: bool,
    spoken: wa.SpokenConsent | None,
) -> str | ExecutionResult:
    """The dispatch gate and the caller's consent (or their answer on this call): the
    normalized number, or the refusal the agent relays."""
    try:
        if test_recipient:
            return await wa.assert_business_contact_may_be_messaged(
                session, tenant_id=tool.tenant_id, agent_id=tool.agent_id, recipient_e164=recipient
            )
        return await wa.assert_recipient_may_be_messaged(
            session,
            tenant_id=tool.tenant_id,
            agent_id=tool.agent_id,
            recipient_e164=recipient,
            spoken=spoken,
        )
    except wa.WhatsAppBlockedError as exc:
        return ExecutionResult(ok=False, payload={"error": exc.code}, status="blocked")
    except wa.WhatsAppReaskLockedError as exc:
        return ExecutionResult(ok=False, payload={"error": exc.code}, status="reask_locked")
    except wa.WhatsAppNotOptedInError as exc:
        return ExecutionResult(ok=False, payload={"error": exc.code}, status="not_opted_in")
    except wa.WhatsAppConsentNotAskedError as exc:
        return ExecutionResult(ok=False, payload={"error": exc.code}, status="consent_not_asked")
    except wa.WhatsAppCallerDeclinedError as exc:
        return ExecutionResult(ok=False, payload={"error": exc.code}, status="caller_declined")


#: The detail keys an agent may have captured as the caller's name, in the order tried. The
#: core lead fields name it `name`; older schemas used the other two.
_NAME_KEYS: Final = ("name", "caller_name", "full_name")


async def _recipient_name(
    session: AsyncSession, *, tool: LoadedTool, phone_e164: str
) -> str | None:
    """The caller's name as this agent captured it, letters and spaces only, or None."""
    data = (
        await session.execute(text(_LEAD_DATA_SQL), {"aid": tool.agent_id, "phone": phone_e164})
    ).scalar_one_or_none()
    if not isinstance(data, dict):
        return None
    for key in _NAME_KEYS:
        value = data.get(key)
        if isinstance(value, str):
            cleaned = " ".join("".join(c for c in value if c.isalpha() or c.isspace()).split())
            if cleaned:
                return cleaned[:60]
    return None


async def _note_refused_by_meta(
    session: AsyncSession, *, credential_id: UUID, response: httpx.Response
) -> None:
    """What the refusal says about a WhatsApp connected through Meta (`whatsapp/sends`): a dead
    key or a payment problem reaches its owner now, not at the next set-up step."""
    from apps.api.whatsapp import sends

    await sends.note_response(session, credential_id=credential_id, response=response)


async def _send_template(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    provider: str | None,
    credential_id: UUID | None,
    config: WhatsAppConfig,
    recipient: str,
    header_value: str | None,
    body_values: list[str],
    client: httpx.AsyncClient,
    call: CallFacts,
    spoken: wa.SpokenConsent | None = None,
) -> ExecutionResult:
    """The one WhatsApp send: the dispatch gate and the caller's messaging consent, then the
    provider's template request. Used by WhatsApp actions and by payment links."""
    from apps.api.crm.swipe import sent_message_id
    from apps.api.whatsapp import graph, template_users
    from apps.api.whatsapp.webhooks import message_ref

    gate = await _messaging_gate(
        session,
        tool=tool,
        recipient=recipient,
        test_recipient=call.direction == "test",
        spoken=spoken,
    )
    if isinstance(gate, ExecutionResult):
        return gate
    normalized = gate
    if provider == "custom":
        return _refused("misconfigured")
    cred = await _credential(session, tool, credential_id)
    if cred is None:
        return _refused("no_credential")
    if provider == "aisensy":
        request = wa.build_aisensy(
            config,
            api_key=cred.secret,
            recipient_e164=normalized,
            body_values=body_values,
            recipient_name=await _recipient_name(session, tool=tool, phone_e164=normalized),
        )
    elif provider == "meta_cloud":
        fitted = await template_users.values_for(
            session,
            credential_id=credential_id,
            name=config.template,
            language=config.language,
            values=body_values,
        )
        if fitted is None:
            return _refused("misconfigured")
        body_values = fitted
        connected = cred.non_secret.get("phone_number_id")
        request = wa.build_meta_cloud(
            config,
            access_token=cred.secret,
            recipient_e164=normalized,
            header_value=header_value,
            body_values=body_values,
            connected_number_id=connected if isinstance(connected, str) else None,
        )
    elif provider == "interakt":
        request = wa.build_interakt(
            config,
            api_key=cred.secret,
            recipient_e164=normalized,
            header_value=header_value,
            body_values=body_values,
        )
    else:
        return _refused("misconfigured")
    response = await _send(request, client=client)
    if _ok(response):
        # Only Meta reports back on a message by an id it gave us.
        message_id = sent_message_id(response) if provider == "meta_cloud" else None
        return ExecutionResult(
            ok=True,
            payload={"status": "sent"},
            status="delivered",
            message_ref=message_ref(message_id) if message_id else None,
            to_caller=normalized == call.caller_e164 if message_id else None,
        )
    if provider == "meta_cloud" and credential_id is not None:
        await _note_refused_by_meta(session, credential_id=credential_id, response=response)
    body = _json(response) if provider == "meta_cloud" else None
    if graph.token_refused(response.status_code, body):
        # The key itself: the same outcome as any lapsed account, which Needs attention reads.
        return _refused("auth_failed", status_code=response.status_code)
    # Too much at once, whichever status it came under: tried again, not dropped as a refusal.
    busy = graph.error_code(body) in graph.TRY_AGAIN_CODES
    status_code = 429 if busy else response.status_code
    return ExecutionResult(
        ok=False,
        payload={"error": "send_failed", "status_code": status_code},
        status=f"http_{status_code}",
    )


async def _run_whatsapp(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
    spoken: wa.SpokenConsent | None = None,
) -> ExecutionResult:
    config = WhatsAppConfig.model_validate(tool.config)
    recipient = values.get(config.recipient_param)
    if not recipient:
        return _refused("no_recipient")
    # Template variables are positional ({{1}}, {{2}}...): sending without one would move
    # every later value into its slot. Refused with the names, so the model can ask for them.
    template_bindings = ([config.header_param] if config.header_param else []) + list(
        config.body_params
    )
    # The person's own name is ours to know, never the model's to ask for again: with none on file
    # they are greeted without it.
    for raw in tool.params:
        spec = ParamSpec.model_validate(raw)
        if (
            spec.name in template_bindings
            and lead_field_key(spec.lead_var) == NAME_KEY
            and not str(values.get(spec.name) or "").strip()
        ):
            values = {**values, spec.name: wa.UNKNOWN_NAME}
    # A blank counts as missing: a template sent with an empty variable is refused by the
    # provider for good, where a refusal here lets the model ask the caller.
    missing = [
        name
        for name in template_bindings
        if values.get(name) is None or not wa.template_text(_stringify(values[name]))
    ]
    if missing:
        return _refused("missing_template_value", missing=missing)
    if spoken is not None and normalize_phone(_stringify(recipient)) != call.caller_e164:
        # The caller answered for the number they are on. Their yes is not another person's,
        # so a message to any other number needs that person's own consent on file.
        spoken = None
    return await _send_template(
        session,
        tool=tool,
        provider=tool.provider,
        credential_id=tool.credential_id,
        config=config,
        recipient=_stringify(recipient),
        header_value=_stringify(values[config.header_param]) if config.header_param else None,
        body_values=[_stringify(values[name]) for name in config.body_params],
        client=client,
        call=call,
        spoken=spoken,
    )


# ----------------------------------------------------------------- calendar ----


def _rfc3339(value: Any) -> datetime | None:
    """A model-supplied time as an aware instant, or None when it is not an ISO 8601 time.

    RFC 3339 §5.6 requires an offset and a model often omits it. A time with none is read
    as IST — the caller's own clock in this India-only product — rather than sent bare for
    Google to guess at or refuse.
    """
    try:
        parsed = datetime.fromisoformat(_stringify(value).strip())
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=IST)


def _busy(body: Any, calendar_id: str) -> list[tuple[datetime, datetime]] | None:
    """The busy intervals freeBusy answered, or None when it answered an error for the
    calendar (a calendar we cannot read is not a free one)."""
    calendars = body.get("calendars") if isinstance(body, dict) else None
    entry = calendars.get(calendar_id) if isinstance(calendars, dict) else None
    rows = entry.get("busy", []) if isinstance(entry, dict) and not entry.get("errors") else None
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return None
    out: list[tuple[datetime, datetime]] = []
    for row in rows:
        start, end = _rfc3339(row.get("start")), _rfc3339(row.get("end"))
        if start is not None and end is not None:
            out.append((start, end))
    return out


def _calendar_gone(body: Any, calendar_id: str) -> bool:
    """freeBusy answers 200 for a calendar that was deleted or is no longer shared with the
    account, with `notFound` among that calendar's own `errors`
    (developers.google.com/workspace/calendar/api/v3/reference/freebusy/query, Dec 2026)."""
    calendars = body.get("calendars") if isinstance(body, dict) else None
    entry = calendars.get(calendar_id) if isinstance(calendars, dict) else None
    errors = entry.get("errors") if isinstance(entry, dict) else None
    return isinstance(errors, list) and any(
        isinstance(one, dict) and one.get("reason") == "notFound" for one in errors
    )


def _day_windows(config: CalendarConfig, day: date) -> list[tuple[datetime, datetime]]:
    """The booking hours around `day`, as IST instants: the windows of the day before, of `day`
    and of the day after, one that begins as another ends joined to it, so a business open round
    the clock takes a booking across midnight. A window closing at or before it opens ends the
    next day, and one closing at 23:59 ends at midnight (`agents/business_hours`)."""
    assert config.hours is not None
    windows: list[tuple[datetime, datetime]] = []
    for starts_on in (day - timedelta(days=1), day, day + timedelta(days=1)):
        window = config.hours.get(BOOKING_DAYS[starts_on.weekday()])
        if window is None:
            continue
        for opens_at, closes_at in _sittings(window):
            opens = datetime.combine(starts_on, clock.fromisoformat(opens_at), IST)
            closes = datetime.combine(starts_on, _closing(closes_at), IST)
            if closes <= opens:
                closes += timedelta(days=1)
            if windows and opens <= windows[-1][1]:
                opens, closes = windows[-1][0], max(windows.pop()[1], closes)
            windows.append((opens, closes))
    return windows


def _sittings(window: BookingWindow) -> tuple[tuple[str, str], ...]:
    """The opening and closing pairs of one day: one, or two for a day that shuts in between."""
    if window.shut_from is None or window.opens_again is None:
        return ((window.opens, window.closes),)
    return (window.opens, window.shut_from), (window.opens_again, window.closes)


def inside_the_sittings(
    config: CalendarConfig, business: Mapping[str, Any] | None
) -> CalendarConfig:
    """`config` taking no booking while the business is shut between its two openings.

    The booking hours are the action's own, copied from the opening hours when it was set up, so
    a second opening added since is not in them: read here on every use, a caller is never booked
    into the afternoon a clinic is shut. A day whose booking hours lie wholly in the gap takes
    none, and booking hours that all do become the business's own."""
    openings = {day: day_sittings((business or {}).get(day)) for day in BOOKING_DAYS}
    shut = {
        day: (sittings[0][1], sittings[1][0])
        for day, sittings in openings.items()
        if sittings is not None and len(sittings) == 2
    }
    if not shut:
        return config
    whole = BookingWindow(opens=config.opens or "00:00", closes=config.closes or "00:00")
    held: Mapping[BookingDay, BookingWindow | None] = (
        config.hours
        if config.hours is not None
        else {
            day: whole
            for number, day in enumerate(BOOKING_DAYS, start=1)
            if config.open_days is None or number in config.open_days
        }
    )
    hours = {
        day: _without(window, shut[day]) if window is not None and day in shut else window
        for day, window in held.items()
    }
    if not any(hours.values()):
        return within_the_week(config, business)
    return config.model_copy(
        update={"hours": hours, "opens": None, "closes": None, "open_days": None}
    )


def within_the_week(config: CalendarConfig, business: Mapping[str, Any] | None) -> CalendarConfig:
    """`config` taking bookings whenever the business is open; unchanged when its week is not
    known."""
    hours = {
        day: BookingWindow(
            opens=f"{sittings[0][0]:%H:%M}",
            closes=f"{sittings[-1][1]:%H:%M}",
            shut_from=f"{sittings[0][1]:%H:%M}" if len(sittings) == 2 else None,
            opens_again=f"{sittings[1][0]:%H:%M}" if len(sittings) == 2 else None,
        )
        for day in BOOKING_DAYS
        if (sittings := day_sittings((business or {}).get(day))) is not None
    }
    if not hours:
        return config
    return config.model_copy(
        update={"hours": hours, "opens": None, "closes": None, "open_days": None}
    )


def _without(window: BookingWindow, gap: tuple[clock, clock]) -> BookingWindow | None:
    """One day's booking hours with the business's gap taken out, in place of any gap they were
    copied with; None when nothing is left."""
    opens, closes = clock.fromisoformat(window.opens), clock.fromisoformat(window.closes)
    past_midnight = closes <= opens
    starts_before = opens < gap[0]
    ends_after = past_midnight or closes > gap[1]
    shut_from, opens_again = (f"{at:%H:%M}" for at in gap)
    if starts_before and ends_after:
        return BookingWindow(
            opens=window.opens,
            closes=window.closes,
            shut_from=shut_from,
            opens_again=opens_again,
        )
    if starts_before:
        return BookingWindow(opens=window.opens, closes=min(window.closes, shut_from))
    if ends_after:
        return BookingWindow(opens=max(window.opens, opens_again), closes=window.closes)
    return None


def _closing(stored: str) -> clock:
    """A closing time as the time of day it is; "23:59" is midnight, the end of the day."""
    at = clock.fromisoformat(stored)
    return clock(0) if at == UNTIL_MIDNIGHT else at


def within_booking_hours(config: CalendarConfig, start: datetime, end: datetime) -> bool:
    """Does `start` to `end` sit inside the business's booking hours and days, in India time?
    Under one window for every day (`opens`/`closes`), a booking that runs past midnight is
    never inside them; under per-day hours it may, where the hours themselves do."""
    local_start, local_end = start.astimezone(IST), end.astimezone(IST)
    if local_end.year == date.max.year:  # the day after it may not exist
        return False
    if config.hours is not None:
        return any(
            opens <= local_start and local_end <= closes
            for opens, closes in _day_windows(config, local_start.date())
        )
    if config.open_days is not None and local_start.isoweekday() not in config.open_days:
        return False
    if config.opens is None or config.closes is None:
        return True
    day = local_start.date()
    opens = datetime.combine(day, clock.fromisoformat(config.opens), IST)
    closes = datetime.combine(day, _closing(config.closes), IST)
    if closes <= opens:
        closes += timedelta(days=1)
    return opens <= local_start and local_end <= closes


def takes_booking(
    config: CalendarConfig, closed: Collection[date], start: datetime, end: datetime
) -> bool:
    """`within_booking_hours`, on a day the business is not shut. `closed`: its holidays, once its
    callers are told of them (`tenancy/closed_days.closed_on`). The evening before one may still
    run past midnight; the holiday's own may not begin."""
    from apps.api.tenancy.closed_days import hours_in_force

    day = start.astimezone(IST).date()
    if closed and config.hours is None and day in closed:
        return False
    if config.hours is not None and (day in closed or day - timedelta(days=1) in closed):
        config = config.model_copy(
            update={"hours": hours_in_force(cast("Any", config.hours), closed, at=start)}
        )
    return within_booking_hours(config, start, end)


def _hour_text(stored: str, language: str | None) -> str:
    """ "18:00", as an action keeps it, the way it is said in the language of the sentence."""
    said = clock_words(clock.fromisoformat(stored))
    return spoken_clock(said, language) if language and has_spoken_dates(language) else said


def _per_day_text(config: CalendarConfig, words: SpokenDates, language: str | None) -> str:
    """Per-day hours, days that share the same hours said together in week order. A day open
    twice is said once for each opening, in the words the language already has."""
    assert config.hours is not None
    groups: dict[tuple[tuple[str, str], ...], list[str]] = {}
    for index, key in enumerate(BOOKING_DAYS):
        window = config.hours.get(key)
        if window is not None:
            groups.setdefault(_sittings(window), []).append(words.weekdays[index])
    parts = [
        words.say("day_all_day", days=words.list_separator.join(days))
        if opens == closes or (opens == "00:00" and _closing(closes) == clock(0))
        else words.say(
            "day_hours",
            days=words.list_separator.join(days),
            opens=_hour_text(opens, language),
            closes=_hour_text(closes, language),
        )
        for sittings, days in groups.items()
        for opens, closes in sittings
    ]
    return words.say("week_hours", list=words.group_separator.join(parts))


def booking_hours_text(config: CalendarConfig, language: str | None = None) -> str:
    """The hours as the agent should say them, in the call's language where its words are
    written (`spoken_style.spoken_dates`), else English: `from 9:00 AM to 6:00 PM India time, on
    Monday, ...`, or per day when the action keeps per-day hours."""
    words = spoken_dates(language)
    if config.hours is not None:
        return _per_day_text(config, words, language)
    hours = (
        words.say(
            "window",
            opens=_hour_text(config.opens, language),
            closes=_hour_text(config.closes, language),
        )
        if config.opens and config.closes
        else words.say("any_time")
    )
    if config.open_days is None or len(config.open_days) == 7:
        return words.say("every_day", hours=hours)
    days = words.list_separator.join(words.weekdays[d - 1] for d in sorted(config.open_days))
    return words.say("on_days", hours=hours, days=days)


def free_slots(
    *,
    window_start: datetime,
    window_end: datetime,
    minutes: int,
    busy: list[tuple[datetime, datetime]],
    allowed: Callable[[datetime, datetime], bool] | None = None,
) -> list[datetime]:
    """Slot starts of `minutes` inside the window that overlap no busy interval (busy end is
    exclusive, as freeBusy says) and that `allowed` accepts, stepping by the slot length."""
    step = timedelta(minutes=minutes)
    slots: list[datetime] = []
    at = window_start
    while at + step <= window_end and len(slots) < FREE_SLOTS_OFFERED:
        free = all(not (at < end and at + step > start) for start, end in busy)
        if free and (allowed is None or allowed(at, at + step)):
            slots.append(at)
        at += step
    return slots


def spoken_time(at: datetime, language: str | None = None) -> str:
    """`Tuesday 14 October, 4:00 PM` in India time, in the call's language where its words
    are written (`spoken_style`, `spoken_days` or `spoken_dates`), else English. Read aloud
    exactly as written.
    Names come from the data, not `strftime`, whose words are the process locale's."""
    written = said_when(at, language, now=datetime.now(UTC))
    if written is not None:
        return written
    local = at.astimezone(IST)
    words = spoken_dates(language)
    return words.say(
        "moment",
        weekday=words.weekdays[local.weekday()],
        day=local.day,
        month=words.months[local.month - 1],
        hour=local.hour % 12 or 12,
        minute=f"{local.minute:02d}",
        meridiem=words.meridiem[local.hour >= 12],
        time=said_at(local, language),
    )


async def agent_language(session: AsyncSession, agent_id: UUID) -> str | None:
    """The agent's primary language: the language its calls are answered in."""
    found = (
        await session.execute(
            text("SELECT language_primary FROM agents WHERE id = :id"), {"id": agent_id}
        )
    ).scalar()
    return str(found) if found else None


async def opening_hours(session: AsyncSession) -> dict[str, Any] | None:
    """The business's own week, as its profile holds it now. The tenant's session."""
    found = (await session.execute(text("SELECT hours FROM business_profiles LIMIT 1"))).scalar()
    return found if isinstance(found, dict) else None


async def _closed_on(session: AsyncSession) -> frozenset[date]:
    # Imported here: the business's details reach this module through the agents they are sent to.
    from apps.api.tenancy.closed_days import closed_on

    return await closed_on(session)


async def _run_calendar(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
) -> ExecutionResult:
    if kept_in_a_sheet(tool):
        # Imported here: it runs on this module's requests and refusals.
        from apps.api.actions import sheet_booking

        return await sheet_booking.run(session, tool=tool, values=values, client=client, call=call)
    config = CalendarConfig.model_validate(tool.config)
    raw_start = values.get(config.start_param) if config.start_param else None
    if not raw_start:
        return _refused("no_start_time")
    raw_end = values.get(config.end_param) if config.end_param else None
    if config.operation == "check" and not raw_end:
        # Not defaulted to the start: a window from a time to itself contains nothing, so
        # no calendar is busy in it and the answer would be "available" for a taken slot.
        return _refused("no_end_time")
    minutes = config.duration_min or get_settings().appointment_duration_minutes
    start_at = _rfc3339(raw_start)
    try:
        end_at = (
            _rfc3339(raw_end)
            if raw_end
            else (start_at + timedelta(minutes=minutes) if start_at else None)
        )
    except OverflowError:  # the last minutes of the year 9999
        end_at = None
    if start_at is None or end_at is None or end_at <= start_at:
        return _refused("unreadable_time")
    asked_from, now = start_at, datetime.now(UTC)
    if start_at < now - timedelta(minutes=5):
        # "Are you free today?" is asked as the whole day: what is left of it is looked at, on
        # the same slot times the whole day has.
        if config.operation == "check":
            step = timedelta(minutes=minutes)
            start_at += step * -((start_at - now) // step)
        if config.operation == "book" or start_at >= end_at:
            return _refused("time_in_past")
    if config.operation == "check" and end_at - start_at > CHECK_AHEAD:
        end_at = start_at + CHECK_AHEAD
    # Refused before the calendar is asked: a time the business does not take bookings at
    # is not bookable however free the diary is.
    language = await agent_language(session, tool.agent_id)
    config = inside_the_sittings(config, await opening_hours(session))
    closed = await _closed_on(session)
    if config.operation == "book" and not takes_booking(config, closed, start_at, end_at):
        return _refused(
            "outside_hours",
            hours=booking_hours_text(config, language),
            closed_that_day=within_booking_hours(config, start_at, end_at),
        )

    cred = await _credential(session, tool)
    if cred is None:
        return _refused("no_credential")
    access = await _access_token(cred, credential_id=tool.credential_id, client=client)  # type: ignore[arg-type]
    if access is None:
        return _refused("auth_failed")
    token = access[0]

    if config.operation == "book":
        async with calendar_turn(tool.tenant_id, config.calendar_id) as held:
            if held is False:
                return _refused("calendar_busy")
            return await _book(
                session,
                config,
                tool=tool,
                values=values,
                client=client,
                call=call,
                token=token,
                start_at=start_at,
                end_at=end_at,
                language=language,
            )

    kept = await _kept_for(session, tool, config, start_at, end_at)
    busy = await read_busy(config, client=client, token=token, start_at=start_at, end_at=end_at)
    if isinstance(busy, ExecutionResult):
        return busy
    slots = free_slots(
        window_start=start_at,
        window_end=end_at,
        minutes=minutes,
        busy=busy + kept,
        allowed=lambda start, end: takes_booking(config, closed, start, end),
    )
    return ExecutionResult(
        ok=True,
        payload={
            "available": bool(slots) and slots[0] == asked_from,
            "booking_hours": booking_hours_text(config, language),
            "free_slots": [
                {"start": s.astimezone(IST).isoformat(), "say": spoken_time(s, language)}
                for s in slots
            ],
        },
        status="checked",
    )


async def read_busy(
    config: CalendarConfig,
    *,
    client: httpx.AsyncClient,
    token: str,
    start_at: datetime,
    end_at: datetime,
) -> list[tuple[datetime, datetime]] | ExecutionResult:
    response = await _send(
        gcal.build_freebusy(
            calendar_id=config.calendar_id,
            time_min=start_at.isoformat(),
            time_max=end_at.isoformat(),
            access_token=token,
        ),
        client=client,
    )
    body = _json(response) if response.status_code == 200 else None
    if _calendar_gone(body, config.calendar_id):
        return _refused("calendar_not_found", status_code=404)
    busy = _busy(body, config.calendar_id)
    if busy is None:
        return _refused("calendar_error", status_code=response.status_code)
    return busy


@asynccontextmanager
async def calendar_turn(
    tenant_id: UUID, calendar_id: str, *, wait_s: float | None = None
) -> AsyncIterator[bool | None]:
    """One booking of a calendar at a time, across every call: two callers asking for the same
    slot at once would otherwise both read it free and both be given it. False when another held
    it all through the wait."""
    async with _lease(
        f"calendar:{tenant_id}:{calendar_id}",
        ttl_s=CALENDAR_LEASE_S,
        wait_s=CALENDAR_LEASE_WAIT_S if wait_s is None else wait_s,
    ) as held:
        yield held


async def kept_here(
    session: AsyncSession,
    *,
    credential_id: UUID,
    calendar_id: str,
    start_at: datetime,
    end_at: datetime,
    but: Collection[UUID] = (),
) -> list[tuple[datetime, datetime]]:
    """The bookings of this calendar that Google does not hold as they stand here: added or moved
    a moment ago, or refused by it. Read BEFORE the calendar is asked, so one sent in between is
    in one of the two. `but`: the bookings being moved."""
    rows = await session.execute(
        text(
            "SELECT starts_at, ends_at FROM appointments WHERE credential_id = :cred "
            "AND calendar_id = :cal AND event_synced_version IS DISTINCT FROM version "
            "AND state NOT IN ('arrived', 'cancelled') AND starts_at < :end AND ends_at > :start "
            "AND NOT (id = ANY(CAST(:but AS uuid[]))) ORDER BY starts_at LIMIT 500"
        ),
        {
            "cred": credential_id,
            "cal": calendar_id,
            "start": start_at,
            "end": end_at,
            "but": list(but),
        },
    )
    return [(row[0], row[1]) for row in rows]


async def _kept_for(
    session: AsyncSession,
    tool: LoadedTool,
    config: CalendarConfig,
    start_at: datetime,
    end_at: datetime,
) -> list[tuple[datetime, datetime]]:
    if tool.credential_id is None:
        return []
    return await kept_here(
        session,
        credential_id=tool.credential_id,
        calendar_id=config.calendar_id,
        start_at=start_at,
        end_at=end_at,
    )


async def _booked_already(
    config: CalendarConfig, *, event_id: str, client: httpx.AsyncClient, token: str
) -> bool:
    """Is the event this call's booking is created under already in the calendar?"""
    response = await _send(
        gcal.build_get_event(calendar_id=config.calendar_id, event_id=event_id, access_token=token),
        client=client,
    )
    body = _json(response) if response.status_code == 200 else None
    return isinstance(body, dict) and body.get("status") != "cancelled"


async def _book(
    session: AsyncSession,
    config: CalendarConfig,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
    token: str,
    start_at: datetime,
    end_at: datetime,
    language: str | None,
) -> ExecutionResult:
    """Book the slot if the diary has it free at this moment, not when the caller asked.

    Without a call (the Test button off a call) Google names the event; on a call it is named
    by `gcal.booking_event_id`, so asking again finds the booking already made."""
    event_id = (
        gcal.booking_event_id(tool.id, call.call_ref, start_at, end_at) if call.call_ref else None
    )
    booked = ExecutionResult(
        ok=True,
        payload={
            "status": "booked",
            "event_id": event_id or "",
            "starts_at": start_at.isoformat(),
            "ends_at": end_at.isoformat(),
            "say": spoken_time(start_at, language),
        },
        status="booked",
    )
    kept = await _kept_for(session, tool, config, start_at, end_at)
    busy = await read_busy(config, client=client, token=token, start_at=start_at, end_at=end_at)
    if isinstance(busy, ExecutionResult):
        return busy
    if any(start_at < end and end_at > start for start, end in busy + kept):
        # The slot may be busy with this very booking, made by an earlier ask on this call.
        if event_id and await _booked_already(
            config, event_id=event_id, client=client, token=token
        ):
            return booked
        return ExecutionResult(
            ok=False, payload={"error": "slot_taken", "available": False}, status="slot_taken"
        )
    summary = (
        _stringify(values.get(config.summary_param))
        if config.summary_param and values.get(config.summary_param)
        else "Booking"
    )
    description = gcal.BOOKED_ON_A_CALL
    if call.caller_e164:
        description += f" Caller: {call.caller_e164}"
    response = await _send(
        gcal.build_book(
            calendar_id=config.calendar_id,
            start=start_at.isoformat(),
            end=end_at.isoformat(),
            summary=summary[:200],
            description=description,
            access_token=token,
            event_id=event_id,
        ),
        client=client,
    )
    if response.status_code == 409 and event_id:
        # Our id is taken: the event exists unless it was made and then deleted.
        if await _booked_already(config, event_id=event_id, client=client, token=token):
            return booked
        return _refused("booking_failed", status_code=response.status_code)
    if response.status_code == 404:
        return _refused("calendar_not_found", status_code=404)
    if response.status_code == 403 and not asked_too_often(response):
        return _refused("calendar_read_only", status_code=403)
    if not _ok(response):
        return _refused("booking_failed", status_code=response.status_code)
    body = _json(response)
    made = str(body.get("id") or "") if isinstance(body, dict) else ""
    return ExecutionResult(
        ok=True, payload={**booked.payload, "event_id": made or event_id or ""}, status="booked"
    )


# ------------------------------------------------------------------- sheets ----


def _header_index(headers: list[str], name: str) -> int | None:
    wanted = name.strip().casefold()
    for index, header in enumerate(headers):
        if header.strip().casefold() == wanted:
            return index
    return None


async def _sheets_token(
    session: AsyncSession, tool: LoadedTool, client: httpx.AsyncClient
) -> str | ExecutionResult:
    """The client's own Google Sheets access token, or the refusal the agent speaks."""
    cred = await _credential(session, tool)
    if cred is None or cred.kind != "google_sheets":
        return _refused("no_credential")
    access = await _access_token(cred, credential_id=tool.credential_id, client=client)  # type: ignore[arg-type]
    return access[0] if access is not None else _refused("auth_failed")


async def _run_sheets(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
) -> ExecutionResult:
    config = SheetsConfig.model_validate(tool.config)
    token = await _sheets_token(session, tool, client)
    if not isinstance(token, str):
        return token
    if config.operation == "lookup":
        return await _sheet_lookup(
            spreadsheet_id=config.spreadsheet_id,
            worksheet=config.worksheet,
            match_header=config.match_header or "",
            return_headers=config.return_headers,
            token=token,
            client=client,
            call=call,
        )
    if not call.call_ref:
        return _refused("no_call")
    # One save of a call's row at a time: two at once (an in-call save and a repeat of it, or
    # the after-call save) would each find no row and each append one.
    async with _lease(
        f"sheet:{config.spreadsheet_id}:{config.worksheet}:{call.call_ref}", ttl_s=SHEET_LEASE_S
    ) as held:
        if held is False:
            return _refused("sheet_busy")
        return await _sheet_record(config, values=values, token=token, client=client, call=call)


def _sheet_failure(response: httpx.Response) -> ExecutionResult:
    if asked_too_often(response):
        return _refused("sheet_error", status_code=429)
    if response.status_code in (403, 404):
        return _refused("sheet_not_shared", status_code=response.status_code)
    if response.status_code == 400:
        # "Unable to parse range": the tab was renamed or deleted (`google_sheets._classify`).
        return _refused("sheet_tab_missing", status_code=400)
    return _refused("sheet_error", status_code=response.status_code)


def _call_header(headers: list[str]) -> str:
    """The header this sheet's rows are keyed by: the earlier one wherever it is there."""
    return (
        gsheets.LEGACY_CALL_COLUMN_HEADER
        if _header_index(headers, gsheets.LEGACY_CALL_COLUMN_HEADER) is not None
        else gsheets.CALL_COLUMN_HEADER
    )


async def _sheet_record(
    config: SheetsConfig,
    *,
    values: dict[str, Any],
    token: str,
    client: httpx.AsyncClient,
    call: CallFacts,
) -> ExecutionResult:
    """One row per call: the headers we need are added to row 1 if missing, the call's row
    is found by our call column, and only our cells are written."""
    sheet_id, ws = config.spreadsheet_id, config.worksheet
    read = await _sheet_at_once(config, token=token, client=client)
    if isinstance(read, ExecutionResult):
        return read
    keys: list[str] | None = None
    if read is not None:
        headers, keys = read
    else:
        response = await _send(
            gsheets.read_range(
                spreadsheet_id=sheet_id, a1=f"{gsheets.a1_sheet(ws)}!1:1", token=token
            ),
            client=client,
        )
        if response.status_code != 200:
            return _sheet_failure(response)
        rows = gsheets.rows_of(_json(response))
        headers = rows[0] if rows else []
    key_header = _call_header(headers)
    wanted = [key_header, *(c.header for c in config.columns)]
    added = [h for h in wanted if _header_index(headers, h) is None]
    if added:
        start = len(headers)
        response = await _send(
            gsheets.write_cells(
                spreadsheet_id=sheet_id,
                cells=[(gsheets.cell(ws, start + i, 1), h) for i, h in enumerate(added)],
                token=token,
            ),
            client=client,
        )
        if not _ok(response):
            return _sheet_failure(response)
        headers = [*headers, *added]
    key_col = _header_index(headers, key_header)
    assert key_col is not None
    if keys is None:
        letter = gsheets.column_letter(key_col)
        response = await _send(
            gsheets.read_range(
                spreadsheet_id=sheet_id, a1=f"{gsheets.a1_sheet(ws)}!{letter}:{letter}", token=token
            ),
            client=client,
            max_bytes=MAX_SHEET_BYTES,
        )
        if response.status_code != 200:
            return _sheet_failure(response)
        body = _json(response)
        if body is None:
            # Past the cap the column is unreadable, and reading it as empty would append a
            # second row for a call that already has one.
            return _refused("sheet_too_large")
        keys = [row[0] if row else "" for row in gsheets.rows_of(body)]
        gsheets.remember_call_column(sheet_id, ws, key_col)
    cells: dict[int, str] = {key_col: call.call_ref or ""}
    for column in config.columns:
        value = values.get(column.param)
        index = _header_index(headers, column.header)
        if value is not None and index is not None:
            cells[index] = _stringify(value)[:1000]
    if (call.call_ref or "") in keys:
        row_number = keys.index(call.call_ref or "") + 1
        response = await _send(
            gsheets.write_cells(
                spreadsheet_id=sheet_id,
                cells=[(gsheets.cell(ws, col, row_number), v) for col, v in cells.items()],
                token=token,
            ),
            client=client,
        )
        status = "row_updated"
    else:
        row = [""] * len(headers)
        for col, v in cells.items():
            row[col] = v
        response = await _send(
            gsheets.append_row(spreadsheet_id=sheet_id, worksheet=ws, row=row, token=token),
            client=client,
        )
        status = "row_added"
    if not _ok(response):
        return _sheet_failure(response)
    return ExecutionResult(ok=True, payload={"status": "saved"}, status=status)


async def _sheet_at_once(
    config: SheetsConfig, *, token: str, client: httpx.AsyncClient
) -> tuple[list[str], list[str]] | ExecutionResult | None:
    """Row 1 and our call column in one request, when an earlier save told us which column it
    is: one read of the client's sixty a minute instead of two. None when that is not known or
    no longer true (they moved a column, or an action wants a new one), and it is read in steps."""
    sheet_id, ws = config.spreadsheet_id, config.worksheet
    column = gsheets.call_column(sheet_id, ws)
    if column is None:
        return None
    letter = gsheets.column_letter(column)
    response = await _send(
        gsheets.read_ranges(
            spreadsheet_id=sheet_id,
            ranges=[f"{gsheets.a1_sheet(ws)}!1:1", f"{gsheets.a1_sheet(ws)}!{letter}:{letter}"],
            token=token,
        ),
        client=client,
        max_bytes=MAX_SHEET_BYTES,
    )
    if response.status_code == 429:
        return _sheet_failure(response)
    if response.status_code != 200:
        # The column may be gone from the grid, which the steps find out for themselves.
        gsheets.forget_call_columns(sheet_id, ws)
        return None
    body = _json(response)
    if body is None:
        return _refused("sheet_too_large")
    parts = gsheets.ranges_of(body)
    headers = parts[0][0] if len(parts) == 2 and parts[0] else []
    if _header_index(headers, _call_header(headers)) != column or any(
        _header_index(headers, c.header) is None for c in config.columns
    ):
        gsheets.forget_call_columns(sheet_id, ws)
        return None
    return headers, [row[0] if row else "" for row in parts[1]]


async def _row_further_down(
    *,
    spreadsheet_id: str,
    worksheet: str,
    column: int,
    phone_e164: str,
    token: str,
    client: httpx.AsyncClient,
) -> list[str] | ExecutionResult | None:
    """The caller's row past the first `LOOKUP_MAX_ROWS`, found by reading only the column of
    numbers and then that one row: a long list whole would not come back while somebody waits."""
    letter, first = gsheets.column_letter(column), gsheets.LOOKUP_MAX_ROWS + 1
    read = await _send(
        gsheets.read_range(
            spreadsheet_id=spreadsheet_id,
            a1=f"{gsheets.a1_sheet(worksheet)}!{letter}{first}:{letter}",
            token=token,
        ),
        client=client,
        max_bytes=MAX_SHEET_BYTES,
    )
    if read.status_code == 400:
        return None  # The tab ends where the first read did.
    if read.status_code != 200:
        return _sheet_failure(read)
    body = _json(read)
    if body is None:
        return _refused("sheet_too_large")
    at = gsheets.find_number(gsheets.rows_of(body), column=0, phone_e164=phone_e164)
    if at is None:
        return None
    number = first + at
    response = await _send(
        gsheets.read_range(
            spreadsheet_id=spreadsheet_id,
            a1=f"{gsheets.a1_sheet(worksheet)}!A{number}:ZZ{number}",
            token=token,
        ),
        client=client,
    )
    if response.status_code != 200:
        return _sheet_failure(response)
    found = gsheets.rows_of(_json(response))
    return found[0] if found else None


async def _sheet_lookup(
    *,
    spreadsheet_id: str,
    worksheet: str,
    match_header: str,
    return_headers: list[str],
    token: str,
    client: httpx.AsyncClient,
    call: CallFacts,
) -> ExecutionResult:
    if not call.caller_e164:
        return _refused("no_caller_number")
    response = await _send(
        gsheets.read_range(
            spreadsheet_id=spreadsheet_id,
            a1=f"{gsheets.a1_sheet(worksheet)}!A1:ZZ{gsheets.LOOKUP_MAX_ROWS}",
            token=token,
        ),
        client=client,
        max_bytes=MAX_SHEET_BYTES,
    )
    if response.status_code != 200:
        return _sheet_failure(response)
    body = _json(response)
    if body is None:
        return _refused("sheet_too_large")
    rows = gsheets.rows_of(body)
    headers = rows[0] if rows else []
    column = _header_index(headers, match_header)
    if column is None:
        return _refused("sheet_column_missing")
    index = gsheets.find_row(rows, column=column, phone_e164=call.caller_e164)
    row = rows[index] if index is not None else None
    if row is None and len(rows) >= gsheets.LOOKUP_MAX_ROWS:
        further = await _row_further_down(
            spreadsheet_id=spreadsheet_id,
            worksheet=worksheet,
            column=column,
            phone_e164=call.caller_e164,
            token=token,
            client=client,
        )
        if isinstance(further, ExecutionResult):
            return further
        row = further
    if row is None:
        return ExecutionResult(ok=True, payload={"found": False}, status="not_found")
    details: dict[str, str] = {}
    for header in return_headers:
        at = _header_index(headers, header)
        if at is not None and at < len(row) and row[at].strip():
            details[header] = row[at][:500]
    return ExecutionResult(ok=True, payload={"found": True, "details": details}, status="found")


# ------------------------------------------------------------- payment link ----


def _amount(raw: Any) -> Decimal | None:
    if raw is None:
        return None
    cleaned = _stringify(raw).replace(",", "").replace("₹", "").replace("Rs.", "").replace("Rs", "")
    try:
        amount = Decimal(cleaned.strip())
        # `quantize` refuses too, for an amount with more digits than a Decimal keeps.
        return (
            amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if amount.is_finite() else None
        )
    except InvalidOperation:
        return None


async def _run_payment_link(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
    spoken: wa.SpokenConsent | None = None,
) -> ExecutionResult:
    """Create the link on the client's Razorpay and send it to the caller on WhatsApp.

    The messaging gate runs BEFORE the link is created: a caller who said no, or was never
    asked, gets no link on the client's Razorpay either. The send below asks it again, and
    by then a yes given on this call is on file.
    """
    if await restricting_trial(session, tenant_id=tool.tenant_id) is not None:
        # D-700 with D-697: no money moves on a trial test call, not even a client's.
        return _refused("trial_payment_links")
    config = PaymentLinkConfig.model_validate(tool.config)
    if not call.caller_e164:
        return _refused("no_caller_number")
    gate = await _messaging_gate(
        session,
        tool=tool,
        recipient=call.caller_e164,
        test_recipient=call.direction == "test",
        spoken=spoken,
    )
    if isinstance(gate, ExecutionResult):
        return gate
    amount = config.fixed_amount_inr or _amount(values.get(config.amount_param or ""))
    if amount is None:
        return _refused("no_amount")
    if (
        not (config.min_amount_inr <= amount <= config.max_amount_inr)
        or rzp.paise(amount) < rzp.MIN_AMOUNT_PAISE
    ):
        return _refused(
            "amount_outside_rules",
            min_inr=str(config.min_amount_inr),
            max_inr=str(config.max_amount_inr),
        )
    cred = await _credential(session, tool)
    if cred is None:
        return _refused("no_credential")
    key_id = cred.non_secret.get("key_id")
    if not isinstance(key_id, str) or not key_id:
        return _refused("credential_unusable")
    # Unique per link on the client's Razorpay, also for two callers asking in one second.
    reference = f"cv-{uuid4().hex}"
    response = await _send(
        rzp.create_link(
            key_id=key_id,
            key_secret=cred.secret,
            amount_inr=amount,
            description=config.description,
            reference_id=reference,
            contact_e164=call.caller_e164,
            expire_minutes=config.expire_minutes,
        ),
        client=client,
    )
    body = _json(response)
    link = body.get("short_url") if isinstance(body, dict) else None
    if not _ok(response) or not isinstance(link, str) or not link.startswith("https://"):
        return _refused("link_not_created", status_code=response.status_code)
    message = config.message
    fills = {"link": link, "amount": f"{amount:.2f}", "description": config.description}
    sent = await _send_template(
        session,
        tool=tool,
        provider=message.provider,
        credential_id=message.credential_id,
        config=WhatsAppConfig(
            recipient_param="caller",
            template=message.template,
            language=message.language,
            phone_number_id=message.phone_number_id,
            country_code=message.country_code,
        ),
        recipient=call.caller_e164,
        header_value=None,
        body_values=[fills[name] for name in message.body_values],
        client=client,
        call=call,
    )
    if not sent.ok:
        # The link exists on the client's Razorpay and expires on its own; the caller was
        # not sent it, and the agent must not say they were.
        return ExecutionResult(
            ok=False,
            payload={"error": "link_not_sent", "reason": sent.status},
            status="link_not_sent",
        )
    return replace(
        sent, payload={"status": "sent", "amount_inr": f"{amount:.2f}"}, status="link_sent"
    )


# ---------------------------------------------------------------------- crm ----


class _CrmLink:
    """One action's session with a client's CRM: the access token, and ONE renewal of it
    when the CRM refuses it mid-action (it expired early, or was revoked and re-granted
    since we cached it). A second refusal is the connection's, and is reported as one."""

    def __init__(
        self,
        cred: ResolvedCredential,
        *,
        credential_id: UUID,
        client: httpx.AsyncClient,
        token: str,
        extras: dict[str, Any],
        keep: Callable[[], Awaitable[None]],
    ) -> None:
        self.keep = keep
        self.cred = cred
        self.credential_id = credential_id
        self.client = client
        self.token = token
        self.extras = extras
        self.renewed = False

    async def send(self, build: Callable[[str], PreparedRequest]) -> httpx.Response:
        response = await _send(build(self.token), client=self.client)
        if response.status_code != 401 or self.renewed:
            return response
        self.renewed = True
        access = await _access_token(
            self.cred, credential_id=self.credential_id, client=self.client, force=True
        )
        if access is None:
            return response
        self.token, self.extras = access
        await self.keep()
        return await _send(build(self.token), client=self.client)


async def _crm_access(
    session: AsyncSession, tool: LoadedTool, client: httpx.AsyncClient
) -> _CrmLink | ExecutionResult:
    if tool.credential_id is None:
        return _refused("no_credential")
    cred = await _credential(session, tool)
    if cred is None:
        return _refused("no_credential")
    access = await _access_token(cred, credential_id=tool.credential_id, client=client)
    if access is None:
        return _refused("auth_failed")
    token, extras = access

    async def keep() -> None:
        await keep_replaced_refresh(session, tool=tool, cred=cred)

    await keep()
    return _CrmLink(
        cred,
        credential_id=tool.credential_id,
        client=client,
        token=token,
        extras=extras,
        keep=keep,
    )


def refresh_was_replaced(credential_id: UUID, cred: ResolvedCredential) -> bool:
    return (str(credential_id), cred.version) in _REPLACED


async def keep_replaced_refresh(
    session: AsyncSession, *, tool: LoadedTool, cred: ResolvedCredential
) -> None:
    """Save the refresh token the vendor replaced ours with, if it did (RFC 6749 §6: the client
    MUST discard the old one). A concurrent run that already kept it wins the CAS, and this
    one's copy is the same grant, so a conflict is not an error.

    It stays in `_REPLACED`, because the caller's transaction commits later and may not."""
    assert tool.credential_id is not None
    credential, version = str(tool.credential_id), cred.version
    secret = _REPLACED.get((credential, version))
    if secret is None:
        return
    for old in [k for k in _REPLACED if k[0] == credential and k[1] < version]:
        del _REPLACED[old]
    try:
        await rotate_credential(
            session,
            tenant_id=tool.tenant_id,
            credential_id=tool.credential_id,
            secret=secret,
            expected_version=version,
        )
    except ProblemError as exc:
        log.info(
            "action_refresh_token_not_kept",
            extra={"credential_id": credential, "code": exc.code},
        )
        return
    # The token just minted is still good: without this every replaced refresh token cost the
    # next action another refresh. Left under the old version too, for an action that read the
    # connection before this.
    held = _ACCESS.get((credential, version))
    if held is not None:
        _ACCESS[(credential, version + 1)] = (held[0], held[1], {**held[2], _BELONGS_WITH: secret})


#: How long a caller's record is remembered in a client's CRM. Both vendors say a record just
#: made is missing from their search for a while (Zoho …/v8/search-records.html, HubSpot
#: …/crm/search-the-crm, read 19 Dec 2026), so the save after a call could make a second one;
#: past an hour the search is asked again, and the client's own changes are what counts.
CRM_RECORD_TTL_S: Final = 3600


def _crm_record_key(link: _CrmLink, module: str, phone: str) -> str:
    """A reconnect can put another CRM account in the same connection, where the id would be
    somebody else's record. HubSpot names its account; Zoho's refresh token is never replaced
    by a renewal, so there a new version means a reconnect."""
    account = link.cred.non_secret.get("hub_id") or link.cred.version
    material = json.dumps([str(link.credential_id), str(account), module, phone])
    return f"actions:crm-record:{hashlib.sha256(material.encode()).hexdigest()}"


async def _known_record(link: _CrmLink, module: str, phone: str) -> str | None:
    try:
        held = await get_redis().get(_crm_record_key(link, module, phone))
    except Exception as exc:
        log.warning("crm_record_unread", extra={"error": type(exc).__name__})
        return None
    return str(held) if held else None


async def _remember_record(link: _CrmLink, module: str, phone: str, record_id: str) -> None:
    try:
        await get_redis().set(_crm_record_key(link, module, phone), record_id, ex=CRM_RECORD_TTL_S)
    except Exception as exc:
        log.warning("crm_record_not_kept", extra={"error": type(exc).__name__})


def _refused_itself(response: httpx.Response) -> bool:
    """A refusal of what was sent, and not of the connection or the moment."""
    return (
        response.status_code not in (401, 403, 429)
        and response.status_code < 500
        and not crm.zoho_busy(_json(response))
    )


def _crm_failure(response: httpx.Response, code: str) -> ExecutionResult:
    """A CRM answer that is not a success, as the outcome the client and the retry ladder
    read: a refused token or scope is the connection's (`auth_failed`, reconnect); a busy
    CRM is a 429 whatever status carried it, so the background job retries it."""
    if response.status_code in (401, 403):
        return _refused("auth_failed", status_code=response.status_code)
    if crm.zoho_busy(_json(response)):
        return _refused(code, status_code=429)
    return _refused(code, status_code=response.status_code)


async def _call_note(session: AsyncSession, call: CallFacts) -> tuple[str, datetime] | None:
    """The note an after-call push leaves on the record: when the call was and its summary,
    through the redaction every other surface carrying `calls.summary` uses. None during a
    call (no summary yet) or for a call without one."""
    if call.call_id is None:
        return None
    from apps.api.crm.service import redacted_summary

    row = (
        await session.execute(
            text(
                f"SELECT {shown_note('c', 'summary')}, COALESCE(c.started_at, c.created_at) "
                "FROM calls c WHERE c.id = :id"
            ),
            {"id": call.call_id},
        )
    ).first()
    summary = redacted_summary(row[0]) if row is not None else None
    if row is None or not summary or not summary.strip():
        return None
    at: datetime = row[1]
    heard = "Outgoing call" if call.direction == "outbound" else "Incoming call"
    when = at.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")
    return f"{heard}, {when}\n\n{summary.strip()}", at


def _saved(action: str, note: str | None) -> ExecutionResult:
    payload: dict[str, Any] = {"status": "saved", "record": action}
    if note is not None:
        payload["note"] = note
    return ExecutionResult(ok=True, payload=payload, status="crm_saved")


async def _run_crm(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
) -> ExecutionResult:
    """Find the caller by number, update the record found or add one, then note the call
    on it. A note that does not go on leaves the record saved: the outcome says so rather
    than failing a write the CRM already took."""
    config = CrmConfig.model_validate(tool.config)
    if not call.caller_e164:
        return _refused("no_caller_number")
    link = await _crm_access(session, tool, client)
    if isinstance(link, ExecutionResult):
        return link
    fields = {
        f.crm_field: _stringify(values[f.param])[:500]
        for f in config.fields
        if values.get(f.param) is not None
    }
    note = await _call_note(session, call)
    phone = call.caller_e164
    # One save of a caller at a time: two at once would each find nobody and each make a record.
    async with _lease(
        f"crm:{tool.credential_id}:{config.module}:{phone}", ttl_s=CRM_LEASE_S
    ) as held:
        if held is False:
            return _refused("crm_busy")
        if tool.provider == "zoho":
            return await _zoho_push(
                link, module=config.module, phone=phone, fields=fields, note=note
            )
        return await _hubspot_push(link, phone=phone, fields=fields, note=note)


@dataclass(frozen=True)
class _CrmWrites:
    """One vendor's requests for one caller. Each answers with the response and the id of the
    record it found or wrote, or None."""

    find: Callable[[], Awaitable[tuple[httpx.Response, str | None]]]
    create: Callable[[], Awaitable[tuple[httpx.Response, str | None]]]
    #: None when the action has nothing to write there.
    update: Callable[[str], Awaitable[tuple[httpx.Response, str | None]]] | None
    note: Callable[[str], Awaitable[tuple[httpx.Response, str | None]]] | None


async def _crm_push(
    link: _CrmLink, *, provider: str, module: str, phone: str, writes: _CrmWrites
) -> ExecutionResult:
    """The caller's record updated or made, and the call noted on it.

    A remembered record is tried first. Neither vendor documents how a write to a deleted one is
    refused, or how that differs from a value it will not take (read 20 Dec 2026), so a refusal
    proves nothing about the record: it is looked for, and then made, with the same values. Only
    what that writes replaces what we remember, so a bad value cannot make a second person."""
    if writes.update is not None or writes.note is not None:
        known = await _known_record(link, module, phone)
        if known is not None:
            saved = await _write_known(link, provider=provider, record_id=known, writes=writes)
            if saved is not None:
                return saved
    response, found = await writes.find()
    if found is None and response.status_code not in (200, 204):
        return _crm_failure(response, "crm_error")
    written = found
    if found is None:
        response, written = await writes.create()
    elif writes.update is not None:
        response, written = await writes.update(found)
    if written is None:
        return _crm_failure(response, "crm_error")
    await _remember_record(link, module, phone, written)
    action = "created" if found is None else "updated"
    if writes.note is None:
        return _saved(action, None)
    response, noted = await writes.note(written)
    return _noted(action, provider, response, noted)


async def _write_known(
    link: _CrmLink, *, provider: str, record_id: str, writes: _CrmWrites
) -> ExecutionResult | None:
    """The save on a remembered record, or None when it has to be looked for again."""
    if writes.update is not None:
        response, written = await writes.update(record_id)
        if written is None:
            return None if _refused_itself(response) else _crm_failure(response, "crm_error")
    if writes.note is None:
        return _saved("updated", None)
    response, noted = await writes.note(record_id)
    if noted is None and writes.update is None and _refused_itself(response):
        return None
    return _noted("updated", provider, response, noted)


def _noted(
    action: str, provider: str, response: httpx.Response, noted: str | None
) -> ExecutionResult:
    if noted is None:
        log.info("crm_note_not_added", extra={"provider": provider, "status": response.status_code})
    return _saved(action, "added" if noted is not None else "not_added")


async def _zoho_push(
    link: _CrmLink,
    *,
    module: str,
    phone: str,
    fields: dict[str, str],
    note: tuple[str, datetime] | None,
) -> ExecutionResult:
    api = crm.zoho_api_domain(link.extras.get("api_domain"))
    if api is None:
        return _refused("credential_unusable")
    domain = api

    def id_of(response: httpx.Response) -> str | None:
        return crm.zoho_written_id(_json(response)) if _ok(response) else None

    async def find() -> tuple[httpx.Response, str | None]:
        response = await link.send(
            lambda t: crm.zoho_search(api_domain=domain, token=t, module=module, phone_e164=phone)
        )
        records = crm.zoho_records(_json(response)) if response.status_code == 200 else []
        latest = crm.zoho_latest(records)
        return response, (str(latest.get("id") or "") or None) if latest is not None else None

    async def create() -> tuple[httpx.Response, str | None]:
        record = {"Last_Name": crm.UNNAMED_CALLER, **fields, "Phone": phone}
        response = await link.send(
            lambda t: crm.zoho_insert(api_domain=domain, token=t, module=module, record=record)
        )
        return response, id_of(response)

    async def update(record_id: str) -> tuple[httpx.Response, str | None]:
        response = await link.send(
            lambda t: crm.zoho_update(
                api_domain=domain, token=t, module=module, record_id=record_id, record=fields
            )
        )
        return response, id_of(response)

    async def add_note(record_id: str) -> tuple[httpx.Response, str | None]:
        assert note is not None
        response = await link.send(
            lambda t: crm.zoho_note(
                api_domain=domain, token=t, module=module, record_id=record_id, text=note[0]
            )
        )
        return response, id_of(response)

    writes = _CrmWrites(find, create, update if fields else None, add_note if note else None)
    return await _crm_push(link, provider="zoho", module=module, phone=phone, writes=writes)


#: HubSpot's one kind of record here; Zoho's is the module the client chose.
_HUBSPOT_MODULE: Final = "contacts"


async def _hubspot_push(
    link: _CrmLink, *, phone: str, fields: dict[str, str], note: tuple[str, datetime] | None
) -> ExecutionResult:
    def id_of(response: httpx.Response) -> str | None:
        return crm.hubspot_written_id(_json(response)) if _ok(response) else None

    async def find() -> tuple[httpx.Response, str | None]:
        response = await link.send(lambda t: crm.hubspot_search(token=t, phone_e164=phone))
        first = crm.hubspot_first_result(_json(response)) if response.status_code == 200 else None
        return response, str(first["id"]) if first is not None else None

    async def create() -> tuple[httpx.Response, str | None]:
        properties = {**fields, "phone": phone}
        response = await link.send(lambda t: crm.hubspot_create(token=t, properties=properties))
        return response, id_of(response)

    async def update(record_id: str) -> tuple[httpx.Response, str | None]:
        response = await link.send(
            lambda t: crm.hubspot_update(token=t, record_id=record_id, properties=fields)
        )
        return response, id_of(response)

    async def add_note(record_id: str) -> tuple[httpx.Response, str | None]:
        assert note is not None
        response = await link.send(
            lambda t: crm.hubspot_note(token=t, record_id=record_id, text=note[0], at=note[1])
        )
        # Whatever the body says: an accepted note is on the record.
        return response, record_id if _ok(response) else None

    writes = _CrmWrites(find, create, update if fields else None, add_note if note else None)
    return await _crm_push(
        link, provider="hubspot", module=_HUBSPOT_MODULE, phone=phone, writes=writes
    )


# ------------------------------------------------------------ caller lookup ----


async def _run_caller_lookup(
    session: AsyncSession, *, tool: LoadedTool, client: httpx.AsyncClient, call: CallFacts
) -> ExecutionResult:
    config = CallerLookupConfig.model_validate(tool.config)
    if not call.caller_e164:
        return _refused("no_caller_number")
    if tool.provider == "sheet":
        token = await _sheets_token(session, tool, client)
        if not isinstance(token, str):
            return token
        return await _sheet_lookup(
            spreadsheet_id=config.spreadsheet_id or "",
            worksheet=config.worksheet or "",
            match_header=config.match_header or "",
            return_headers=config.return_headers,
            token=token,
            client=client,
            call=call,
        )
    if tool.provider == "api":
        headers: dict[str, str] = {}
        if tool.credential_id is not None:
            cred = await _credential(session, tool)
            if cred is None:
                return _refused("no_credential")
            headers[config.auth_header] = f"{config.auth_scheme}{cred.secret}"
        url = _with_query(config.url or "", {config.phone_query_key: call.caller_e164})
        response = await _send(
            PreparedRequest(method="GET", url=url, headers=headers), client=client
        )
        if not _ok(response):
            return _refused("lookup_failed", status_code=response.status_code)
        return ExecutionResult(
            ok=True, payload={"found": True, "data": _json(response)}, status="found"
        )
    link = await _crm_access(session, tool, client)
    if isinstance(link, ExecutionResult):
        return link
    phone = call.caller_e164
    if tool.provider == "zoho":
        domain = crm.zoho_api_domain(link.extras.get("api_domain"))
        if domain is None:
            return _refused("credential_unusable")
        response = await link.send(
            lambda t: crm.zoho_search(
                api_domain=domain, token=t, module=config.module, phone_e164=phone
            )
        )
        if response.status_code == 204:
            return ExecutionResult(ok=True, payload={"found": False}, status="not_found")
        records = crm.zoho_records(_json(response)) if response.status_code == 200 else []
        if not records:
            return _crm_failure(response, "lookup_failed")
        if len(records) == 1 and records[0].get("id"):
            # The save after this call then goes straight to it.
            await _remember_record(link, config.module, phone, str(records[0]["id"]))
        return _found(crm.zoho_lookup_details(records), len(records))
    response = await link.send(lambda t: crm.hubspot_search(token=t, phone_e164=phone))
    if response.status_code != 200:
        return _crm_failure(response, "lookup_failed")
    results = crm.hubspot_results(_json(response))
    if not results:
        return ExecutionResult(ok=True, payload={"found": False}, status="not_found")
    if len(results) == 1:
        await _remember_record(link, _HUBSPOT_MODULE, phone, str(results[0]["id"]))
    return _found(crm.hubspot_lookup_details(results), len(results))


def _found(details: dict[str, str], matches: int) -> ExecutionResult:
    """A caller found in a CRM. Several records naming different people come back with no
    details, so the agent greets nobody by a name that may not be theirs."""
    payload: dict[str, Any] = {"found": True, "details": details}
    if matches > 1:
        payload["matches"] = matches
    return ExecutionResult(ok=True, payload=payload, status="found")


async def caller_of_call(session: AsyncSession, *, engine_call_id: str) -> CallFacts | None:
    """Our record of a call by the engine's id: the background job's way back to the caller's
    number, so the number never travels in a queue payload. No number on a forwarded call that
    showed the business's own (D-746): writing under it would file every such caller as the
    business itself. The pipeline marks the row only after the call, so a live one is
    classified here, as `worker/engine_actions._tool_call` does."""
    from apps.api.forwarding.service import published_numbers
    from apps.api.forwarding.testing import classify_caller

    row = (
        await session.execute(
            text(
                "SELECT c.direction, c.from_e164, c.to_e164, c.caller_id_hidden, l.phone_e164 "
                "FROM calls c LEFT JOIN leads l ON l.id = c.lead_id "
                "WHERE c.engine_call_id = :ecid"
            ),
            {"ecid": engine_call_id},
        )
    ).first()
    if row is None:
        return None
    direction, shown, dialled, hidden, filed_under = row
    if direction == "inbound" and shown and not hidden:
        published = await published_numbers(session)
        hidden = classify_caller(str(shown), published=published) == "business_number_shown"
    caller = dialled if direction == "outbound" else filed_under if hidden else shown
    return CallFacts(call_ref=engine_call_id, caller_e164=caller, direction=str(direction))


__all__ = [
    "ACTION_AUDIT_JOB",
    "MAX_ANSWER_CHARS",
    "MAX_RESPONSE_BYTES",
    "REQUEST_TIMEOUT_S",
    "CallFacts",
    "ExecutionResult",
    "access_for_call",
    "caller_of_call",
    "execute_action",
    "failed_in_passing",
    "for_model",
    "free_slots",
    "keep_replaced_refresh",
    "lead_values",
    "refresh_was_replaced",
    "reset_access_cache",
    "resolve_values",
    "run_beside",
    "spoken_time",
]
