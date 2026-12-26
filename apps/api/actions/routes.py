"""ACTIONS routes — the client-realm config API (the Actions and Connections screens).

`/v1/agents/{agent_id}/actions` is an agent's Actions area; `/v1/integrations/credentials`
and `/v1/integrations/oauth/*` are the account's connections. `org:manage` on the writes,
`org:read` on the reads, so only the account OWNER changes them (D-700).

VIEW-AS (D-587, D-700). An operator viewing the account may set actions up and switch them
OFF, never connect an account (`integrations.connect`) or switch an action ON
(`actions.switch_on`): both are the owner's decisions, and a credential is never shown to
anyone in any case — `CredentialOut` has a fingerprint, never a value.

THE VOICE PLATFORM FOLLOWS. Every change to an agent's actions, and every removed
connection, re-syncs that agent's vendor actions at once when it is live on an engine that
hosts them (`reliability/engine_actions.sync_client_actions_now`), so a switched-off action
leaves the live agent in the same request. Every change is audited.

Secrets never appear in a response and never reach an engine: the executor applies the
credential, on our side.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Annotated, Any, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, Header, Path, Query, Request
from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import agent_tools, crm, jobs, oauth, service, setups
from apps.api.actions import credentials as creds
from apps.api.actions import payment_links as rzp
from apps.api.actions import sheets as gsheets
from apps.api.actions.calendar import (
    calendar_configured,
)
from apps.api.actions.crm import zoho_api_domain
from apps.api.actions.execution import (
    CallFacts,
    TokenRefreshUnavailableError,
    access_token_for,
    execute_action,
)
from apps.api.actions.schema import PreparedRequest
from apps.api.authn.subjects import load_subject
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import TYPED_PHONE_MAX, Strict
from apps.api.core.settings import get_settings
from apps.api.core.stepup import ClientActionCode, client_confirmation
from apps.api.crm.attention import stopped_actions
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.ingest.service import normalize_phone
from apps.api.integrations import leadsquared as lsq
from apps.api.integrations.egress_guard import egress_client

log = get_logger(__name__)

router = APIRouter(prefix="/v1", tags=["actions"])
Session = Annotated[AsyncSession, Depends(db, scope="function")]
#: Storing, replacing or removing a credential is the client's own act, so it is declared on
#: the CLIENT realm and a view-as session meets `impersonation_not_available_here` before
#: anything is read (D-730), as a top-up does.
CredentialOwner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]
ConfirmAction = Annotated[str | None, Header(alias="X-Confirm-Action")]

#: How many runs the per-action call log shows.
INVOCATION_LOG_LIMIT = 50


# ============================================================= credentials ====


class CreateCredentialIn(Strict):
    # The OAuth kinds (`zoho_crm`, `hubspot`) are created only by their consent flow;
    # `google_calendar` stays accepted for the screens that pasted a token before D-700.
    kind: Literal["aisensy", "meta_cloud", "interakt", "custom_api", "google_calendar", "razorpay"]
    label: str = Field(min_length=1, max_length=200)
    secret: str = Field(min_length=1, max_length=8192)
    non_secret: dict[str, Any] | None = None


class RotateCredentialIn(Strict):
    secret: str = Field(min_length=1, max_length=8192)
    expected_version: int = Field(ge=1)
    #: The Key ID made with the new secret, for a Razorpay connection.
    key_id: str | None = Field(default=None, max_length=64)


class CredentialOut(Strict):
    id: UUID
    kind: str
    label: str
    last_four: str
    version: int
    non_secret: dict[str, Any] | None
    created_at: str
    updated_at: str


def _cred_out(r: creds.CredentialRecord) -> CredentialOut:
    return CredentialOut(
        id=r.id,
        kind=r.kind,
        label=r.label,
        last_four=r.last_four,
        version=r.version,
        non_secret=r.non_secret,
        created_at=r.created_at,
        updated_at=r.updated_at,
    )


def _owner_only(principal: Principal) -> UUID:
    """The tenant, after refusing an operator in view-as: connecting is the owner's act."""
    assert principal.tenant_id is not None
    assert_view_as_may(principal, "integrations.connect")
    return principal.tenant_id


def _checked_non_secret(kind: str, non_secret: dict[str, Any] | None) -> dict[str, Any] | None:
    """The non-secret half a kind needs: a Razorpay key pair is a key id beside the secret."""
    if kind != "razorpay":
        return non_secret
    key_id = str((non_secret or {}).get("key_id") or "").strip()
    if not key_id or len(key_id) > 64 or not key_id.isascii():
        raise ProblemError(
            kind="validation",
            code="razorpay_key_id_required",
            title="Add your Razorpay Key ID",
            detail="A Razorpay connection needs the Key ID as well as the Key Secret.",
            remediation="Copy both from Razorpay Dashboard → Account & Settings → API Keys.",
        )
    return {"key_id": key_id}


async def resync_agents(session: AsyncSession, agent_ids: list[UUID]) -> None:
    await agent_tools.sync_agents(session, agent_ids)


async def reconnect(session: AsyncSession, *, kind: str, credential_id: UUID) -> dict[str, int]:
    """`service.reconnect_lost`, then the live agents that got an action back. Returns the
    counts for the connection's audit row."""
    found = await service.reconnect_lost(session, kind=kind, credential_id=credential_id)
    await resync_agents(session, list(found.agent_ids))
    return {"agents_reconnected": len(found.agent_ids), "sheets_reconnected": found.sheets}


@router.get(
    "/integrations/credentials",
    response_model=list[CredentialOut],
    openapi_extra=permission_meta("org:read"),
    summary="Saved integration credentials — fingerprints only, never the secret",
)
async def list_credentials(
    session: Session, _: Principal = Depends(requires("org:read"))
) -> list[CredentialOut]:
    return [_cred_out(r) for r in await creds.list_credentials(session)]


class AgentRef(Strict):
    id: UUID
    name: str


class CredentialUsageOut(Strict):
    """What stops if one connected account stops."""

    credential_id: UUID
    #: The agents with an action that uses it, switched on or off.
    agents: list[AgentRef]
    #: Those actions by what they are on the screen (`send_app_link`), without repeats.
    actions: list[str]
    #: Spreadsheets on Integrations that call results are sent to with it.
    sheets: int
    #: The switched-on messages to callers that go out through it.
    caller_messages: list[Literal["missed_call", "save_number"]]
    #: Team WhatsApp numbers told of calls through it.
    team_numbers: int
    #: Live Follow-ups that send one of its messages.
    follow_ups: int


@router.get(
    "/integrations/credentials/usage",
    response_model=list[CredentialUsageOut],
    openapi_extra=permission_meta("org:read"),
    summary="Which agents use each connected account",
)
async def credentials_usage(
    session: Session, _: Principal = Depends(requires("org:read"))
) -> list[CredentialUsageOut]:
    return [
        CredentialUsageOut(
            credential_id=u.credential_id,
            agents=[AgentRef(id=i, name=n) for i, n in u.agents],
            actions=list(u.actions),
            sheets=u.sheets,
            caller_messages=list(u.caller_messages),
            team_numbers=u.team_numbers,
            follow_ups=u.follow_ups,
        )
        for u in await setups.credential_usage(session)
    ]


@router.post(
    "/integrations/credentials",
    response_model=CredentialOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Save a reusable integration credential (envelope-encrypted, shown once)",
)
async def create_credential(
    payload: CreateCredentialIn,
    session: Session,
    request: Request,
    principal: CredentialOwner,
    code: ClientActionCode,
    x_confirm_action: ConfirmAction = None,
) -> CredentialOut:
    # A code typed for this act (D-730): a stored key lets the agent act in the business's
    # own systems, so a session left open must not be enough to plant one.
    await code.require(x_confirm_action, client_confirmation(request, "create_credential"))
    tenant_id = _owner_only(principal)
    record = await creds.create_credential(
        session,
        tenant_id=tenant_id,
        kind=payload.kind,
        label=payload.label,
        secret=payload.secret,
        non_secret=_checked_non_secret(payload.kind, payload.non_secret),
    )
    taken_up = await reconnect(session, kind=payload.kind, credential_id=record.id)
    await write_audit(
        session,
        action="integration_credential.created",
        actor=principal,
        tenant_id=tenant_id,
        object_type="integration_credential",
        object_id=str(record.id),
        ip=client_request_ip(request),
        summary={"kind": payload.kind, "last_four": record.last_four, **taken_up},
    )
    return _cred_out(record)


@router.post(
    "/integrations/credentials/{credential_id}/rotate",
    response_model=CredentialOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Rotate a credential in place — every tool using it picks up the new value",
)
async def rotate_credential(
    credential_id: UUID,
    payload: RotateCredentialIn,
    session: Session,
    request: Request,
    principal: CredentialOwner,
    code: ClientActionCode,
    x_confirm_action: ConfirmAction = None,
) -> CredentialOut:
    await code.require(x_confirm_action, f"rotate_credential:{credential_id}")
    tenant_id = _owner_only(principal)
    held = next((c for c in await creds.list_credentials(session) if c.id == credential_id), None)
    if held is None:
        raise ProblemError.not_found("Credential")
    paired = _checked_non_secret(held.kind, {"key_id": payload.key_id})
    record = await creds.rotate_credential(
        session,
        tenant_id=tenant_id,
        credential_id=credential_id,
        secret=payload.secret,
        expected_version=payload.expected_version,
        razorpay_key_id=paired["key_id"] if held.kind == "razorpay" and paired else None,
    )
    await write_audit(
        session,
        action="integration_credential.rotated",
        actor=principal,
        tenant_id=tenant_id,
        object_type="integration_credential",
        object_id=str(credential_id),
        ip=client_request_ip(request),
        summary={"version": record.version},
    )
    return _cred_out(record)


async def revocable(
    session: AsyncSession, resolved: creds.ResolvedCredential | None
) -> creds.ResolvedCredential | None:
    """The deleted connection if our access may be withdrawn at its vendor, else None.

    Not while the account keeps another Google connection: Google revokes the person's whole
    grant to our app, every scope "simultaneously" (developers.google.com/identity/protocols/
    oauth2/web-server, read 13 Dec 2026), so revoking one would cut off the other."""
    if resolved is None or resolved.kind not in oauth.OAUTH_KINDS:
        return None
    if resolved.kind in oauth.GOOGLE_KINDS and await creds.any_of_kinds(
        session, oauth.GOOGLE_KINDS
    ):
        return None
    return resolved


async def revoke_at_vendor(resolved: creds.ResolvedCredential | None) -> None:
    """Withdraw our access at the vendor, best effort, once the row is deleted: it is gone
    either way, and a vendor that did not answer still holds a token nothing of ours can use.
    Give it what `revocable` answered."""
    if resolved is None or resolved.kind not in oauth.OAUTH_KINDS:
        return
    accounts = resolved.non_secret.get("accounts_server")
    request = oauth.revoke_request(
        resolved.kind,
        refresh_token=resolved.secret,
        accounts_server=accounts if isinstance(accounts, str) else None,
    )
    if request is None:
        return
    try:
        async with egress_client(timeout=5.0) as http:
            response = await http.request(
                request.method, request.url, headers=request.headers, data=request.form_body
            )
        log.info("oauth_revoked", extra={"kind": resolved.kind, "status": response.status_code})
    except httpx.HTTPError as exc:
        log.warning(
            "oauth_revoke_failed", extra={"kind": resolved.kind, "error": type(exc).__name__}
        )


@router.delete(
    "/integrations/credentials/{credential_id}",
    status_code=204,
    openapi_extra=permission_meta("org:manage"),
    summary="Disconnect an account: its actions leave the live agents and say they cannot help",
)
async def delete_credential(
    credential_id: UUID,
    request: Request,
    principal: CredentialOwner,
) -> None:
    tenant_id = _owner_only(principal)
    async with tenant_session(tenant_id) as session:
        agents = await service.agents_using_credential(session, credential_id=credential_id)
        try:
            resolved = await creds.resolve_credential(
                session, tenant_id=tenant_id, credential_id=credential_id
            )
        except creds.CredentialUnusableError:
            resolved = None
        if not await creds.delete_credential(session, credential_id=credential_id):
            raise ProblemError.not_found("Credential")
        await resync_agents(session, agents)
        resolved = await revocable(session, resolved)
        # Last, because it holds the platform's one audit lock to commit, and the vendor is
        # asked to revoke only once that is let go.
        await write_audit(
            session,
            action="integration_credential.deleted",
            actor=principal,
            tenant_id=tenant_id,
            object_type="integration_credential",
            object_id=str(credential_id),
            ip=client_request_ip(request),
            summary={"agents_resynced": len(agents)},
        )
    await revoke_at_vendor(resolved)


class CredentialTestOut(Strict):
    ok: bool
    #: What the client is told, in their words.
    message: str
    #: The account itself refused us: the fix is signing in to it again, which the screen
    #: offers as the one button, rather than waiting and testing again.
    reconnect: bool = False


@router.post(
    "/integrations/credentials/{credential_id}/test",
    response_model=CredentialTestOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Check a connection works without sending anything to anyone",
)
async def test_credential(
    credential_id: UUID, session: Session, principal: Principal = Depends(requires("org:manage"))
) -> CredentialTestOut:
    """A read-only proof per kind: Razorpay lists one payment, an OAuth connection mints an
    access token. A WhatsApp key cannot be proved without sending, so it says to use the
    action's "send a test WhatsApp to my number" instead."""
    assert principal.tenant_id is not None
    tenant_id = principal.tenant_id
    try:
        resolved = await creds.resolve_credential(
            session, tenant_id=tenant_id, credential_id=credential_id
        )
    except creds.CredentialUnusableError:
        return CredentialTestOut(
            ok=False, message="This connection can't be read. Connect it again."
        )
    if resolved is None:
        raise ProblemError.not_found("Credential")

    async def keep(renewed: str) -> None:
        """Save the refresh token the vendor replaced ours with: it may already have ended
        the old one, so a test that dropped it would break the connection it proved."""
        try:
            await creds.rotate_credential(
                session,
                tenant_id=tenant_id,
                credential_id=credential_id,
                secret=renewed,
                expected_version=resolved.version,
            )
        except ProblemError as exc:
            # An action renewed it at the same moment and kept its own.
            log.info("credential_test_token_not_kept", extra={"code": exc.code})

    try:
        return await _probe_credential(resolved, keep=keep)
    except httpx.HTTPError as exc:
        # No answer is not a verdict on the connection: saying "not accepted, reconnect"
        # here would send the owner to redo a connection that works.
        log.warning(
            "credential_test_unreachable",
            extra={"kind": resolved.kind, "error": type(exc).__name__},
        )
        return CredentialTestOut(ok=False, message=UNREACHABLE_TEST_MESSAGE)


#: The connection test's answer when the provider did not reply.
UNREACHABLE_TEST_MESSAGE = "We couldn't reach it just now. Try the test again in a minute."


def vendor_unreachable(label: str) -> ProblemError:
    """A provider that did not answer an owner's request, as a refusal they can act on
    rather than a 500."""
    return ProblemError(
        kind="dependency",
        code="integration_unreachable",
        title=f"{label} did not answer",
        detail=f"We couldn't reach {label} just now. Nothing was changed.",
        remediation="Try again in a minute.",
    )


def _vendor_busy(response: httpx.Response) -> bool:
    """An answer about the provider, not about the key: telling an owner to disconnect a
    connection that works would be wrong (`execution._access_token` reads it the same way)."""
    return response.status_code == 429 or response.status_code >= 500


async def _probe_credential(
    resolved: creds.ResolvedCredential, *, keep: Callable[[str], Awaitable[None]]
) -> CredentialTestOut:
    async with egress_client(timeout=8.0) as http:
        if resolved.kind == "razorpay":
            req = rzp.probe(
                key_id=str(resolved.non_secret.get("key_id") or ""), key_secret=resolved.secret
            )
            response = await http.request(req.method, req.url, headers=req.headers)
            if _vendor_busy(response):
                return CredentialTestOut(ok=False, message=UNREACHABLE_TEST_MESSAGE)
            ok = response.status_code == 200
            message = (
                "Razorpay accepted these keys."
                if ok
                else "Razorpay did not accept these keys. Check the Key ID and Key Secret."
            )
            return CredentialTestOut(ok=ok, message=message)
        if resolved.kind in oauth.OAUTH_KINDS:
            accounts = resolved.non_secret.get("accounts_server")
            req = oauth.refresh_request(
                resolved.kind,
                refresh_token=resolved.secret,
                accounts_server=accounts if isinstance(accounts, str) else None,
            )
            response = await http.request(
                req.method, req.url, data=req.form_body, headers=req.headers
            )
            try:
                body = response.json()
            except ValueError:
                body = None
            outcome = oauth.refresh_outcome(response.status_code, body)
            label = oauth.label(resolved.kind)
            if outcome == "busy":
                return CredentialTestOut(ok=False, message=UNREACHABLE_TEST_MESSAGE)
            if outcome == "our_app":
                ours = oauth.our_app_refused_problem(resolved.kind)
                return CredentialTestOut(ok=False, message=f"{ours.detail} {ours.remediation}")
            if outcome == "refused" or not isinstance(body, dict):
                return CredentialTestOut(
                    ok=False,
                    message=f"{label} no longer lets us in. Reconnect it.",
                    reconnect=True,
                )
            renewed = body.get("refresh_token")
            if isinstance(renewed, str) and renewed and renewed != resolved.secret:
                await keep(renewed)
            if resolved.kind in ("zoho_crm", "hubspot"):
                return await _probe_crm(http, resolved, label, body)
            return CredentialTestOut(ok=True, message=f"{label} is connected.")
        if resolved.kind == lsq.KIND:
            return await _probe_leadsquared(http, resolved)
    return CredentialTestOut(
        ok=True,
        message=(
            "This key is saved. To check it end to end, use the test on an action that uses it."
        ),
    )


async def _probe_leadsquared(
    http: httpx.AsyncClient, resolved: creds.ResolvedCredential
) -> CredentialTestOut:
    """The same read-only field list the connect check reads, against the saved region."""
    host = lsq.host_of(resolved.non_secret.get("api_host"))
    keys = lsq.open_keys(resolved.secret)
    if host is None or keys is None:
        return CredentialTestOut(
            ok=False,
            message="These keys are incomplete. Connect LeadSquared again.",
            reconnect=True,
        )
    check = await lsq.check_connection(host=host, keys=keys, client=http)
    if check.verdict == "ok":
        return CredentialTestOut(ok=True, message="LeadSquared accepted these keys.")
    if check.verdict == "keys_refused":
        return CredentialTestOut(
            ok=False,
            message="LeadSquared did not accept these keys. Connect it again with new keys.",
            reconnect=True,
        )
    return CredentialTestOut(ok=False, message=UNREACHABLE_TEST_MESSAGE)


async def _probe_crm(
    http: httpx.AsyncClient,
    resolved: creds.ResolvedCredential,
    label: str,
    token_answer: dict[str, Any],
) -> CredentialTestOut:
    """A token alone does not prove the CRM lets us read it (a narrower consent, a user who
    lost access to the module): read one record, which changes nothing."""
    token = str(token_answer["access_token"])
    if resolved.kind == "zoho_crm":
        domain = zoho_api_domain(
            token_answer.get("api_domain") or resolved.non_secret.get("api_domain")
        )
        if domain is None:
            return CredentialTestOut(
                ok=False,
                message=f"{label} answered from a place we don't know. Reconnect it.",
                reconnect=True,
            )
        req = crm.zoho_probe(api_domain=domain, token=token, module="Leads")
    else:
        req = crm.hubspot_probe(token=token)
    response = await http.request(req.method, req.url, headers=req.headers)
    if _vendor_busy(response):
        return CredentialTestOut(ok=False, message=UNREACHABLE_TEST_MESSAGE)
    if response.status_code in (401, 403):
        return CredentialTestOut(
            ok=False,
            message=f"{label} lets us in but not read your records. Reconnect and allow access.",
            reconnect=True,
        )
    if response.status_code not in (200, 204):
        return CredentialTestOut(ok=False, message=UNREACHABLE_TEST_MESSAGE)
    return CredentialTestOut(ok=True, message=f"{label} is connected and we can read it.")


# ======================================================== oauth connections ====


class ConnectOut(Strict):
    authorize_url: str


class OAuthCallbackIn(Strict):
    code: str = Field(min_length=1, max_length=2048)
    #: The `state` the connect step put in the consent URL. Required: a signed-in session
    #: alone does not stop a planted code — the attack is getting THIS session to redeem a
    #: code from somebody else's consent.
    state: str = Field(min_length=1, max_length=2048)
    label: str | None = Field(default=None, min_length=1, max_length=200)
    #: Zoho's `accounts-server` from the redirect; checked against Zoho's own hosts.
    accounts_server: str | None = Field(default=None, max_length=256)
    #: Reconnect: the connection this sign-in renews. Its token is replaced in place, so
    #: every action that uses it keeps working without being set up again.
    replaces: UUID | None = None


OAuthKindPath = Literal["google_calendar", "google_sheets", "zoho_crm", "hubspot"]


@router.get(
    "/integrations/oauth/{kind}/connect",
    response_model=ConnectOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Begin connecting a Google, Zoho CRM or HubSpot account — returns the consent URL",
)
async def oauth_connect(
    kind: OAuthKindPath, principal: Principal = Depends(requires("org:manage"))
) -> ConnectOut:
    tenant_id = _owner_only(principal)
    assert principal.user_id is not None
    oauth.require_configured(kind)
    state = oauth.mint_state(kind, tenant_id=tenant_id, user_id=principal.user_id)
    hint = None
    if kind in oauth.GOOGLE_KINDS:
        # The owner's own sign-in address, so Google offers the account they use with us.
        subject = await load_subject("client", principal.user_id)
        hint = subject.email if subject is not None else None
    return ConnectOut(authorize_url=oauth.authorize_url(kind, state=state, login_hint=hint))


def _exchange_refused(kind: oauth.OAuthKind, label: str) -> ProblemError:
    """The vendor did not turn the code into a connection."""
    if kind == "google_calendar":
        return ProblemError(
            kind="dependency",
            code="calendar_oauth_failed",
            title=f"{label} did not accept the connection",
            detail=f"The {label} authorization could not be completed.",
            remediation="Try connecting again.",
        )
    if kind == "google_sheets":
        return ProblemError(
            kind="dependency",
            code="sheets_oauth_failed",
            title=f"{label} did not accept the connection",
            detail=f"The {label} authorization could not be completed.",
            remediation="Try connecting again.",
        )
    # The CRMs refuse a code for ordinary reasons (it expired, it was used twice); a
    # refusal the client retries, not a page.
    return ProblemError(
        kind="business_rule",
        code="crm_oauth_failed",
        title=f"{label} did not accept the connection",
        detail=f"The {label} authorization could not be completed.",
        remediation="Try connecting again.",
    )


async def complete_oauth(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    *,
    kind: oauth.OAuthKind,
    payload: OAuthCallbackIn,
) -> CredentialOut:
    """Exchange the code and seal the refresh token as this account's connection. The state
    is checked BEFORE the exchange, so a code from a consent this person did not start is
    never redeemed at all."""
    tenant_id = _owner_only(principal)
    assert principal.user_id is not None
    refused = oauth.state_refused(kind)
    jti = oauth.verify_state(
        kind,
        payload.state,
        tenant_id=tenant_id,
        user_id=principal.user_id,
        refusal=refused,
    )
    await oauth.spend_state(kind, jti, refusal=refused)
    # Before the code is redeemed: a reconnect of a connection that is gone, or of another
    # kind, must not leave a fresh grant at the vendor that nothing of ours holds.
    if payload.replaces is not None and (
        await creds.credential_kind(session, credential_id=payload.replaces) != kind
    ):
        raise ProblemError.not_found("Connection")
    accounts = oauth.zoho_accounts_server(payload.accounts_server) if kind == "zoho_crm" else None
    if kind == "zoho_crm" and payload.accounts_server and accounts is None:
        raise ProblemError(
            kind="validation",
            code="zoho_accounts_server_unknown",
            title="Zoho sent you back from an address we don't recognise",
            detail="The connection was not completed.",
            remediation="Start the connection again from the Integrations screen.",
        )
    req = oauth.exchange_request(kind, code=payload.code, accounts_server=accounts)
    label = oauth.label(kind)
    try:
        async with egress_client(timeout=10.0) as http:
            resp = await http.post(req.url, headers=req.headers, data=req.form_body)
    except httpx.HTTPError as exc:
        log.warning("oauth_exchange_unreachable", extra={"kind": kind, "error": type(exc).__name__})
        raise vendor_unreachable(label) from exc
    body: Any
    try:
        body = resp.json()
    except ValueError:
        body = None
    # A 200 whose body is not a JSON object (a maintenance page, a proxy's answer) has not
    # completed the connection either, and reading it as one raised past every handler.
    # Zoho answers a spent or expired code with a 200 carrying `error`: refused, not "no
    # long-lived connection", whose advice (remove the app and retry) would be wrong.
    if resp.status_code != 200 or not isinstance(body, dict) or body.get("error"):
        log.info("oauth_exchange_refused", extra={"kind": kind, "status": resp.status_code})
        if oauth.our_app_refused(body):
            raise oauth.our_app_refused_problem(kind)
        raise _exchange_refused(kind, label)
    refresh_token = str(body.get("refresh_token") or "")
    if not refresh_token:
        raise ProblemError(
            kind="business_rule",
            code={
                "google_calendar": "calendar_no_refresh_token",
                "google_sheets": "sheets_no_refresh_token",
            }.get(kind, f"{kind}_no_refresh_token"),
            title=f"{label} returned no long-lived connection",
            detail="The connection did not include a refresh token.",
            remediation=(
                f"Remove WHYB Voice from your {label} account's connected apps, then connect again."
            ),
        )
    granted = oauth.granted_scopes(body)
    if oauth.missing_google_scopes(kind, granted):
        raise ProblemError(
            kind="business_rule",
            code="google_permission_missing",
            title=f"{label} needs every box ticked",
            detail="One permission was left unticked on Google's page, so it was not connected.",
            remediation=f"Connect {label} again and tick every box Google shows.",
        )
    non_secret: dict[str, Any] = {"scope": granted}
    if kind == "zoho_crm":
        domain = zoho_api_domain(body.get("api_domain"))
        if domain is None:
            raise ProblemError(
                kind="business_rule",
                code="zoho_api_domain_unknown",
                title="Zoho answered from an address we don't recognise",
                detail="The connection was not saved.",
                remediation="Contact us with the reference on this message.",
            )
        non_secret |= {"api_domain": domain, "accounts_server": accounts or ""}
    if kind == "hubspot" and body.get("hub_id") is not None:
        non_secret["hub_id"] = str(body.get("hub_id"))
    if payload.replaces is not None:
        return await _renew_in_place(
            session,
            request,
            principal,
            kind=kind,
            credential_id=payload.replaces,
            secret=refresh_token,
            non_secret=non_secret,
        )
    record = await creds.create_credential(
        session,
        tenant_id=tenant_id,
        kind=kind,
        label=payload.label or label,
        secret=refresh_token,
        non_secret=non_secret,
    )
    taken_up = await reconnect(session, kind=kind, credential_id=record.id)
    await write_audit(
        session,
        action="integration_credential.created",
        actor=principal,
        tenant_id=tenant_id,
        object_type="integration_credential",
        object_id=str(record.id),
        ip=client_request_ip(request),
        summary={"kind": kind, **taken_up},
    )
    return _cred_out(record)


async def _renew_in_place(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    *,
    kind: oauth.OAuthKind,
    credential_id: UUID,
    secret: str,
    non_secret: dict[str, Any],
) -> CredentialOut:
    """Reconnect: the new grant replaces the old one in the SAME row, so every action and
    sheet that points at it works again with nothing to set up. Disconnect-then-connect
    makes a new row, which only reaches actions whose connection was already removed.

    The old refresh token is not revoked here: it is still the vendor's until this commit
    lands, and a lapsed one is usually what brought the owner here. A Google revoke would
    also withdraw the whole grant, the new token included."""
    assert principal.tenant_id is not None
    version = (
        await session.execute(
            text("SELECT version FROM integration_credentials WHERE id = :id AND kind = :kind"),
            {"id": credential_id, "kind": kind},
        )
    ).scalar_one_or_none()
    if version is None:
        raise ProblemError.not_found("Connection")
    record = await creds.rotate_credential(
        session,
        tenant_id=principal.tenant_id,
        credential_id=credential_id,
        secret=secret,
        expected_version=int(version),
        non_secret=non_secret,
    )
    await resync_agents(
        session, await service.agents_using_credential(session, credential_id=credential_id)
    )
    await write_audit(
        session,
        action="integration_credential.reconnected",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="integration_credential",
        object_id=str(credential_id),
        ip=client_request_ip(request),
        summary={"kind": kind, "version": record.version},
    )
    return _cred_out(record)


@router.post(
    "/integrations/oauth/{kind}/callback",
    response_model=CredentialOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Finish connecting Google Calendar, Zoho CRM or HubSpot",
)
async def oauth_callback(
    kind: OAuthKindPath,
    payload: OAuthCallbackIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> CredentialOut:
    return await complete_oauth(session, request, principal, kind=kind, payload=payload)


class ConnectionsStatusOut(Strict):
    """Which connections this deployment can offer, for the Connections screen."""

    google_calendar: bool
    #: Connecting Google Sheets needs the OAuth app AND the Picker's key and project number.
    google_sheets: bool
    zoho_crm: bool
    hubspot: bool


@router.get(
    "/integrations/connections/status",
    response_model=ConnectionsStatusOut,
    openapi_extra=permission_meta("org:read"),
    summary="Which accounts can be connected on this deployment",
)
async def connections_status(_: Principal = Depends(requires("org:read"))) -> ConnectionsStatusOut:
    return ConnectionsStatusOut(
        google_calendar=oauth.configured("google_calendar"),
        zoho_crm=oauth.configured("zoho_crm"),
        hubspot=oauth.configured("hubspot"),
        google_sheets=gsheets.picker_configured(),
    )


async def _sheets_token(session: AsyncSession, principal: Principal, credential_id: UUID) -> str:
    """A live token for the account's own Google Sheets connection, or the refusal that says
    what to do."""
    tenant_id = _owner_only(principal)
    # Ownership before configuration, so a neighbour's id is a 404 on every deployment.
    kind = await creds.credential_kind(session, credential_id=credential_id)
    if kind != "google_sheets":
        raise ProblemError(
            kind="not_found",
            code="not_found",
            title="Google Sheets is not connected",
            detail="We could not find a Google Sheets connection to open.",
            remediation="Connect Google Sheets first, then try again.",
        )
    if not gsheets.picker_configured():
        raise oauth.unavailable("google_sheets")
    try:
        resolved = await creds.resolve_credential(
            session, tenant_id=tenant_id, credential_id=credential_id
        )
    except creds.CredentialUnusableError:
        resolved = None
    token = None
    if resolved is not None:
        try:
            async with egress_client(timeout=10.0) as http:
                token = await access_token_for(
                    resolved, credential_id=credential_id, client=http, raise_unavailable=True
                )
        except (httpx.HTTPError, TimeoutError, TokenRefreshUnavailableError) as exc:
            # Not a lapsed connection: the token endpoint did not answer, so "reconnect"
            # below would be the wrong instruction.
            log.warning("sheets_picker_token_unreachable", extra={"error": type(exc).__name__})
            raise vendor_unreachable(oauth.label("google_sheets")) from exc
    if token is None:
        raise ProblemError(
            kind="business_rule",
            code="sheets_connection_lapsed",
            title="Google Sheets needs reconnecting",
            detail="Your Google account no longer lets WHYB Voice open its files.",
            remediation="Disconnect Google Sheets and connect it again.",
        )
    return token


class SheetsPickerOut(Strict):
    """What Google's Picker needs in the browser to show this owner their spreadsheets.

    The access token is short-lived and carries only `drive.file`, which is what the
    Picker uses to share the picked file with WHYB Voice; it is minted from the account's
    own connection and shown only to the owner who connected it.
    """

    developer_key: str
    app_id: str
    access_token: str


@router.post(
    "/integrations/google-sheets/{credential_id}/picker",
    response_model=SheetsPickerOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Open Google's file picker on the connected Google account",
)
async def sheets_picker(
    credential_id: UUID,
    session: Session,
    principal: Principal = Depends(requires("org:manage")),
) -> SheetsPickerOut:
    settings = get_settings()
    token = await _sheets_token(session, principal, credential_id)
    return SheetsPickerOut(
        developer_key=settings.google_picker_api_key or "",
        app_id=settings.google_cloud_project_number or "",
        access_token=token,
    )


class NewSpreadsheetIn(Strict):
    title: str = Field(min_length=1, max_length=120)
    worksheet: str = Field(min_length=1, max_length=100)


class SpreadsheetOut(Strict):
    spreadsheet_id: str
    url: str
    worksheet: str


class SheetTabsOut(Strict):
    tabs: list[str]


async def _ask_sheets(request: PreparedRequest) -> Any:
    """One request to Google Sheets for an owner who is waiting on it."""
    try:
        async with egress_client(timeout=10.0) as http:
            response = await http.request(
                request.method, request.url, headers=request.headers, json=request.json_body
            )
    except (httpx.HTTPError, TimeoutError) as exc:
        log.warning("google_sheets_unreachable", extra={"error": type(exc).__name__})
        raise vendor_unreachable(oauth.label("google_sheets")) from exc
    if _vendor_busy(response):
        raise vendor_unreachable(oauth.label("google_sheets"))
    if response.status_code != 200:
        log.warning("google_sheets_refused", extra={"status": response.status_code})
        raise ProblemError(
            kind="business_rule",
            code="spreadsheet_not_opened",
            title="Google did not open that spreadsheet",
            detail="It may have been deleted, or WHYB Voice was not given access to it.",
            remediation="Choose it again from Google, or make a new one.",
        )
    try:
        return response.json()
    except ValueError as exc:
        raise vendor_unreachable(oauth.label("google_sheets")) from exc


@router.post(
    "/integrations/google-sheets/{credential_id}/spreadsheets",
    response_model=SpreadsheetOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Make a new spreadsheet in the connected Google account's own Drive",
)
async def create_spreadsheet(
    credential_id: UUID,
    payload: NewSpreadsheetIn,
    session: Session,
    request: Request,
    principal: CredentialOwner,
) -> SpreadsheetOut:
    token = await _sheets_token(session, principal, credential_id)
    title, worksheet = payload.title.strip(), payload.worksheet.strip()
    if not title or not worksheet:
        raise ProblemError(
            kind="validation",
            code="spreadsheet_name_required",
            title="Give the spreadsheet a name",
            detail="A new spreadsheet needs a name and a tab name.",
        )
    made = await _ask_sheets(gsheets.new_spreadsheet(title=title, worksheet=worksheet, token=token))
    if not isinstance(made, dict) or not made.get("spreadsheetId"):
        raise vendor_unreachable(oauth.label("google_sheets"))
    await write_audit(
        session,
        action="integration.spreadsheet_created",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="integration_credential",
        object_id=str(credential_id),
        ip=client_request_ip(request),
        summary={"spreadsheet_id": str(made["spreadsheetId"])},
    )
    return SpreadsheetOut(
        spreadsheet_id=str(made["spreadsheetId"]),
        url=str(made.get("spreadsheetUrl") or ""),
        worksheet=worksheet,
    )


@router.get(
    "/integrations/google-sheets/{credential_id}/spreadsheets/{spreadsheet_id}/tabs",
    response_model=SheetTabsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="The tabs of a spreadsheet the account chose",
)
async def spreadsheet_tabs(
    credential_id: UUID,
    spreadsheet_id: Annotated[str, Path(pattern=r"^[A-Za-z0-9_-]{20,200}$")],
    session: Session,
    principal: CredentialOwner,
) -> SheetTabsOut:
    token = await _sheets_token(session, principal, credential_id)
    body = await _ask_sheets(gsheets.read_tabs(spreadsheet_id=spreadsheet_id, token=token))
    return SheetTabsOut(tabs=gsheets.tabs_of(body))


# =================================================================== tools ====


class ParamIn(Strict):
    name: str = Field(min_length=1, max_length=64)
    source: Literal["static", "lead_var", "ai"]
    value: str | None = Field(default=None, max_length=2000)
    lead_var: str | None = Field(default=None, max_length=128)
    type: Literal["string", "integer", "number", "boolean"] = "string"
    #: The model reads it on every call, like the action's own description.
    description: str = Field(default="", max_length=2000)
    required: bool = False


class ToolFields(Strict):
    kind: Literal[
        "custom_api", "whatsapp", "calendar", "sheets", "payment_link", "crm", "caller_lookup"
    ]
    provider: str | None = None
    name: str = Field(min_length=1, max_length=64)
    description: str = Field(min_length=1, max_length=2000)
    trigger: Literal["during_call", "after_call"] = "during_call"
    pre_call_message: str | None = Field(default=None, max_length=200)
    credential_id: UUID | None = None
    # A tool's parameters are a hand-authored binding list, but still caller-controlled, and
    # `ToolOut.params` echoes them in full — so the count is bounded on the request model
    # rather than left to grow (`scripts/check_list_bounds.py`, D-302).
    params: list[ParamIn] = Field(default_factory=list, max_length=service.MAX_TOOL_PARAMS)
    config: dict[str, Any]


class JobRef(Strict):
    kind: Literal["campaign", "line"]
    id: UUID
    name: str


class ToolOut(Strict):
    """One integration on one agent: may this agent use it, and who would notice if not."""

    id: UUID
    agent_id: UUID
    kind: str
    provider: str | None
    name: str
    description: str
    enabled: bool
    trigger: str
    pre_call_message: str | None
    credential_id: UUID | None
    params: list[dict[str, Any]]
    config: dict[str, Any]
    setup_id: UUID | None
    #: Settings this agent was given for itself before D-1178; empty is "as shared".
    own_settings: list[str]
    #: The other agents that use the same set-up.
    shared_with: list[AgentRef]
    #: The open campaigns and lines that use it: switching it off stops it in each.
    used_in: list[JobRef]
    #: Why it cannot run on a call now ("Google Calendar is not connected"), or null.
    stopped: str | None


class SetupTwinOut(Strict):
    """Another set-up of the business that is exactly the same."""

    id: UUID
    used_by: list[AgentRef]


class SetupOut(Strict):
    """An action as the business set it up, shared by whichever agents may use it."""

    id: UUID
    kind: str
    provider: str | None
    name: str
    description: str
    trigger: str
    pre_call_message: str | None
    credential_id: UUID | None
    params: list[dict[str, Any]]
    config: dict[str, Any]
    used_by: list[AgentRef]
    #: It is one for every agent, so a new agent starts with it.
    every_agent: bool
    #: Whether an owner may make it one for every agent (`setups.may_be_for_every_agent`).
    may_be_every_agent: bool
    twins: list[SetupTwinOut]


class SetupSavedOut(SetupOut):
    """The set-up after a save, and what the save did to the agents that use it."""

    changed_agents: int
    #: By name: kept what they had, because the change would not work for them.
    kept: list[str]
    #: By name: switched off by the change, until their owner switches it on again.
    switched_off: list[str]


class _Shared:
    """The business's set-ups and who uses them, read once for a whole answer."""

    def __init__(self, held: list[setups.Setup], uses: dict[UUID, list[setups.Use]]) -> None:
        self.setups = {s.id: s for s in held}
        self.uses = uses

    @classmethod
    async def read(cls, session: AsyncSession) -> _Shared:
        return cls(await setups.list_setups(session), await setups.live_uses(session))

    def switched_on(self, setup_id: UUID) -> list[AgentRef]:
        return [
            AgentRef(id=u.agent_id, name=u.agent_name)
            for u in self.uses.get(setup_id, [])
            if u.enabled
        ]

    def agents(self, setup_id: UUID | None, *, besides: UUID | None = None) -> list[AgentRef]:
        if setup_id is None:
            return []
        return [
            AgentRef(id=u.agent_id, name=u.agent_name)
            for u in self.uses.get(setup_id, [])
            if u.agent_id != besides
        ]

    def _twins(self, setup: setups.Setup) -> list[SetupTwinOut]:
        """Never one an agent uses beside this one: the two could not become one there."""
        mine = {a.id for a in self.agents(setup.id)}
        return [
            SetupTwinOut(id=s.id, used_by=self.agents(s.id))
            for s in self.setups.values()
            if s.id != setup.id
            and setups.alike(setup, s)
            and mine.isdisjoint(a.id for a in self.agents(s.id))
        ]

    def out(self, setup: setups.Setup) -> SetupOut:
        offerable = setups.offerable(setup.kind, setup.trigger, setup.config)
        return SetupOut(
            id=setup.id,
            kind=setup.kind,
            provider=setup.provider,
            name=setup.name,
            description=setup.description,
            trigger=setup.trigger,
            pre_call_message=setup.pre_call_message,
            credential_id=setup.credential_id,
            params=setup.params,
            config=setup.config,
            used_by=self.switched_on(setup.id),
            every_agent=setup.every_agent,
            may_be_every_agent=offerable
            and setups.may_be_for_every_agent(setup.kind, setup.config),
            twins=self._twins(setup),
        )

    def ready(self, tools: list[service.LoadedTool]) -> list[SetupOut]:
        """The set-ups an agent with these actions may start using."""
        held = {t.setup_id for t in tools}
        return [
            self.out(s)
            for s in self.setups.values()
            if s.id not in held and setups.offerable(s.kind, s.trigger, s.config)
        ]


async def _tools_out(session: AsyncSession, tools: list[service.LoadedTool]) -> list[ToolOut]:
    if not tools:
        return []
    shared = await _Shared.read(session)
    stopped = await stopped_actions(session)
    used = await jobs.used_in(session, agent_id=tools[0].agent_id)
    return [
        ToolOut(
            id=t.id,
            agent_id=t.agent_id,
            kind=t.kind,
            provider=t.provider,
            name=t.name,
            description=t.description,
            enabled=t.enabled,
            trigger=t.trigger,
            pre_call_message=t.pre_call_message,
            credential_id=t.credential_id,
            params=t.params,
            config=t.config,
            setup_id=t.setup_id,
            own_settings=list(t.own_settings),
            shared_with=shared.agents(t.setup_id, besides=t.agent_id),
            used_in=[JobRef(kind=u.kind, id=u.id, name=u.name) for u in used.get(t.id, [])],
            stopped=stopped.get((t.id, None)),
        )
        for t in tools
    ]


async def _tool_out(session: AsyncSession, tool: service.LoadedTool) -> ToolOut:
    return (await _tools_out(session, [tool]))[0]


def values_of(payload: ToolFields) -> dict[str, Any]:
    return {
        "kind": payload.kind,
        "provider": payload.provider,
        "name": payload.name,
        "description": payload.description,
        "trigger": payload.trigger,
        "pre_call_message": payload.pre_call_message,
        "credential_id": payload.credential_id,
        "params": [p.model_dump() for p in payload.params],
        "config": payload.config,
    }


class ActionsSettingsOut(Strict):
    """What an agent may use, for its Actions tab in one read."""

    #: False when every action is off for this agent whatever its own switch says; allowing
    #: one again turns this on and leaves the others off.
    api_actions_enabled: bool
    tools: list[ToolOut]
    #: Set up for the business already, and not used by this agent.
    ready: list[SetupOut]
    #: More switched-on actions than this is worth a warning (an operator's setting).
    warn_above: int
    # Whether Google Calendar can be offered on this deployment (an OAuth client exists).
    calendar_available: bool


class EnableIn(Strict):
    enabled: bool


_assert_agent = agent_tools.assert_agent


@router.get(
    "/agents/{agent_id}/actions",
    response_model=ActionsSettingsOut,
    openapi_extra=permission_meta("org:read"),
    summary="What an agent may use, and what the business has ready for it",
)
async def list_agent_actions(
    agent_id: UUID, session: Session, _: Principal = Depends(requires("org:read"))
) -> ActionsSettingsOut:
    await _assert_agent(session, agent_id)
    tools = await service.list_tools(session, agent_id=agent_id)
    shared = await _Shared.read(session)
    return ActionsSettingsOut(
        api_actions_enabled=await service.actions_enabled(session, agent_id=agent_id),
        tools=await _tools_out(session, tools),
        ready=shared.ready(tools),
        warn_above=get_settings().agent_actions_warn_above,
        calendar_available=calendar_configured(),
    )


@router.post(
    "/agents/{agent_id}/actions/use/{setup_id}",
    response_model=ToolOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Let an agent use an action already set up for the business (off in view-as)",
)
async def use_setup(
    agent_id: UUID,
    setup_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> ToolOut:
    assert principal.tenant_id is not None
    tool = await agent_tools.start_using(
        session, agent_id=agent_id, setup_id=setup_id, impersonating=principal.impersonating
    )
    await write_audit(
        session,
        action="action_setup.used",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_tool",
        object_id=str(tool.id),
        ip=client_request_ip(request),
        summary={
            "agent_id": str(agent_id),
            "setup_id": str(setup_id),
            "enabled": str(tool.enabled),
        },
    )
    return await _tool_out(session, tool)


@router.put(
    "/agents/{agent_id}/actions/{tool_id}/enabled",
    response_model=ToolOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Switch one action on or off — live calls follow at once",
)
async def set_action_enabled(
    agent_id: UUID,
    tool_id: UUID,
    payload: EnableIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> ToolOut:
    assert principal.tenant_id is not None
    if payload.enabled:
        assert_view_as_may(principal, "actions.switch_on")
    tool = await agent_tools.switch_action(
        session, agent_id=agent_id, tool_id=tool_id, enabled=payload.enabled
    )
    await write_audit(
        session,
        action="action_tool.enabled" if payload.enabled else "action_tool.disabled",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_tool",
        object_id=str(tool_id),
        ip=client_request_ip(request),
    )
    return await _tool_out(session, tool)


@router.post(
    "/agents/{agent_id}/actions/{tool_id}/use-shared",
    response_model=ToolOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Drop the settings this agent keeps for itself and use the shared ones",
)
async def use_shared_settings(
    agent_id: UUID,
    tool_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> ToolOut:
    assert principal.tenant_id is not None
    tool = await agent_tools.use_shared(
        session, agent_id=agent_id, tool_id=tool_id, impersonating=principal.impersonating
    )
    await write_audit(
        session,
        action="action_tool.shared_settings",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_tool",
        object_id=str(tool_id),
        ip=client_request_ip(request),
        summary={"setup_id": str(tool.setup_id), "enabled": str(tool.enabled)},
    )
    return await _tool_out(session, tool)


@router.get(
    "/action-setups",
    response_model=list[SetupOut],
    openapi_extra=permission_meta("org:read"),
    summary="Every action set up for the business, and which agents use each",
)
async def list_action_setups(
    session: Session, _: Principal = Depends(requires("org:read"))
) -> list[SetupOut]:
    shared = await _Shared.read(session)
    return [shared.out(s) for s in shared.setups.values()]


@router.post(
    "/action-setups",
    response_model=SetupOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Set an action up for the business; no agent uses it until one is allowed to",
)
async def create_action_setup(
    payload: ToolFields,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> SetupOut:
    assert principal.tenant_id is not None
    setup = await setups.create(session, tenant_id=principal.tenant_id, values=values_of(payload))
    await write_audit(
        session,
        action="action_setup.created",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_setup",
        object_id=str(setup.id),
        ip=client_request_ip(request),
        summary={"kind": setup.kind, "name": setup.name},
    )
    return (await _Shared.read(session)).out(setup)


@router.put(
    "/action-setups/{setup_id}",
    response_model=SetupSavedOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Change a shared set-up, for everything that has not changed it for itself",
)
async def update_action_setup(
    setup_id: UUID,
    payload: ToolFields,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> SetupSavedOut:
    assert principal.tenant_id is not None
    saved = await agent_tools.save_setup(
        session,
        setup_id=setup_id,
        impersonating=principal.impersonating,
        values=values_of(payload),
    )
    await write_audit(
        session,
        action="action_setup.updated",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_setup",
        object_id=str(setup_id),
        ip=client_request_ip(request),
        summary={
            "kind": saved.setup.kind,
            "name": saved.setup.name,
            "agents_changed": len(saved.changed),
            "agents_switched_off": len(saved.switched_off),
        },
    )
    return SetupSavedOut(
        **(await _Shared.read(session)).out(saved.setup).model_dump(),
        changed_agents=len(saved.changed),
        kept=list(saved.kept),
        switched_off=list(saved.switched_off),
    )


@router.post(
    "/action-setups/{setup_id}/merge/{into_id}",
    response_model=SetupOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Keep one set-up where two are exactly the same",
)
async def merge_action_setups(
    setup_id: UUID,
    into_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> SetupOut:
    assert principal.tenant_id is not None
    kept = await setups.merge(session, setup_id=setup_id, into=into_id)
    await write_audit(
        session,
        action="action_setup.joined",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_setup",
        object_id=str(into_id),
        ip=client_request_ip(request),
        summary={"joined": str(setup_id)},
    )
    return (await _Shared.read(session)).out(kept)


class EveryAgentOut(Strict):
    """What making a set-up one for every agent did, by agent name."""

    every_agent: bool
    switched_on: int
    #: Already do this with their own set-up, so nothing changed for them.
    has_own: list[str]
    #: Could not take it: they do not note a detail it sends, or keep their actions off.
    left: list[str]


@router.put(
    "/action-setups/{setup_id}/every-agent",
    response_model=EveryAgentOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Make a set-up one for every agent, new ones too, or stop",
)
async def set_every_agent(
    setup_id: UUID,
    payload: EnableIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> EveryAgentOut:
    assert principal.tenant_id is not None
    if payload.enabled:
        assert_view_as_may(principal, "actions.switch_on")
    spread = await agent_tools.set_every_agent(session, setup_id=setup_id, enabled=payload.enabled)
    await write_audit(
        session,
        action="action_setup.every_agent" if payload.enabled else "action_setup.chosen_agents",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_setup",
        object_id=str(setup_id),
        ip=client_request_ip(request),
        summary={"agents_switched_on": len(spread.changed)},
    )
    return EveryAgentOut(
        every_agent=payload.enabled,
        switched_on=len(spread.changed),
        has_own=spread.has_own,
        left=spread.left,
    )


@router.delete(
    "/action-setups/{setup_id}",
    status_code=204,
    openapi_extra=permission_meta("org:manage"),
    summary="Delete a set-up no agent uses",
)
async def delete_setup(
    setup_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> None:
    assert principal.tenant_id is not None
    setup = await setups.forget(session, setup_id=setup_id)
    await write_audit(
        session,
        action="action_setup.deleted",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_setup",
        object_id=str(setup_id),
        ip=client_request_ip(request),
        summary={"kind": setup.kind, "name": setup.name},
    )


@router.delete(
    "/agents/{agent_id}/actions/{tool_id}",
    status_code=204,
    openapi_extra=permission_meta("org:manage"),
    summary="Remove an in-call action",
)
async def delete_action(
    agent_id: UUID,
    tool_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> None:
    assert principal.tenant_id is not None
    await agent_tools.remove_action(session, agent_id=agent_id, tool_id=tool_id)
    await write_audit(
        session,
        action="action_tool.deleted",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="action_tool",
        object_id=str(tool_id),
        ip=client_request_ip(request),
    )


# ============================================================= test harness ====


class TestActionIn(Strict):
    """Sample values for the agent-filled params, to run the action before a caller does."""

    values: dict[str, Any] = Field(default_factory=dict, max_length=service.MAX_TOOL_PARAMS)
    #: The number a test treats as the caller's: one of the business's own contact numbers
    #: for a WhatsApp or payment-link test ("send a test WhatsApp to my number").
    test_phone: str | None = Field(default=None, max_length=TYPED_PHONE_MAX)


class TestActionOut(Strict):
    ok: bool
    status: str
    payload: dict[str, Any]


@router.post(
    "/agents/{agent_id}/actions/{tool_id}/test",
    response_model=TestActionOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Run an action once for real with sample values (audited as a test)",
)
async def test_action(
    agent_id: UUID,
    tool_id: UUID,
    payload: TestActionIn,
    session: Session,
    principal: Principal = Depends(requires("org:manage")),
) -> TestActionOut:
    """The Test button. Executes the real external call with the client's sample values so a
    misconfiguration is caught before a caller triggers it, audited as `source="test"`. A
    WhatsApp or payment-link test goes only to one of the business's own contact numbers.

    Under view-as, an action that carries a stored key runs only once the owner has
    switched it on: an operator can set an action's URL, so testing it before then would
    send the business's key to an address nobody at the business approved."""
    await _assert_agent(session, agent_id)
    tool = await service.get_agent_tool(session, agent_id=agent_id, tool_id=tool_id)
    if tool is None:
        raise ProblemError.not_found("Action")
    if tool.credential_id is not None and not tool.enabled:
        assert_view_as_may(principal, "actions.test_unapproved")
    result = await execute_action(
        session,
        tool=tool,
        received=payload.values,
        source="test",
        call=CallFacts(
            call_ref=f"test-{uuid7()}",
            # As a call's own record holds it: a lookup or a CRM record is keyed on that form.
            caller_e164=normalize_phone(payload.test_phone or "") or payload.test_phone,
            direction="test",
        ),
    )
    return TestActionOut(ok=result.ok, status=result.status, payload=result.payload)


class InvocationOut(Strict):
    at: str
    source: str
    status: str
    duration_ms: int | None


@router.get(
    "/agents/{agent_id}/actions/{tool_id}/log",
    response_model=list[InvocationOut],
    openapi_extra=permission_meta("org:read"),
    summary="The most recent runs of one action: when, from where, and the outcome",
)
async def action_log(
    agent_id: UUID,
    tool_id: UUID,
    session: Session,
    limit: Annotated[int, Query(ge=1, le=INVOCATION_LOG_LIMIT)] = INVOCATION_LOG_LIMIT,
    _: Principal = Depends(requires("org:read")),
) -> list[InvocationOut]:
    await _assert_agent(session, agent_id)
    rows = (
        await session.execute(
            text(
                "SELECT created_at, source, status, duration_ms FROM action_invocations "
                "WHERE tool_id = :tool AND agent_id = :agent ORDER BY created_at DESC LIMIT :n"
            ),
            {"tool": tool_id, "agent": agent_id, "n": limit},
        )
    ).all()
    return [
        InvocationOut(at=r[0].isoformat(), source=str(r[1]), status=str(r[2]), duration_ms=r[3])
        for r in rows
    ]


__all__ = [
    "AgentRef",
    "TestActionIn",
    "TestActionOut",
    "ToolFields",
    "router",
    "values_of",
]
