"""The client's WhatsApp screen: connect through Meta, see the account, manage templates
(D-784).

Reads are `org:read`; every write is `org:manage` and the owner's own act: an operator
viewing the account is refused (`integrations.connect`, D-587), as for every other account
connection. Each write is audited. No response carries a token; the two-step verification
PIN is returned once, by the request that set it, and is never stored.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Request, UploadFile
from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions.routes import reconnect, resync_agents
from apps.api.actions.service import agents_using_credential
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.upload_route import UploadRoute
from apps.api.db.session import tenant_session
from apps.api.whatsapp import (
    accounts,
    graph,
    history,
    profile,
    sends,
    signup,
    template_edit,
    templates,
    wording,
)
from apps.api.whatsapp.models import DETAIL_EXAMPLE_MAX, DETAIL_LABEL_MAX, TEMPLATE_BODY_MAX
from apps.api.whatsapp.signup import CONNECTED_ACTION, RECONNECTED_ACTION

router = APIRouter(prefix="/v1/whatsapp", tags=["whatsapp"], route_class=UploadRoute)
Session = Annotated[AsyncSession, Depends(db, scope="function")]

#: Meta's own pricing pages, which the client reads instead of a rate we would have to keep
#: current. Both read 15 Oct 2026; India's INR figures are in Meta's rate-card download.
PRICING_URL: Final = (
    "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
)
PAYMENT_METHOD_URL: Final = "https://business.facebook.com/wa/manage/home/"


class WhatsAppSetupOut(Strict):
    available: bool
    #: `not_configured` (WHYB Voice has not finished Meta's set-up) or `weekly_limit`.
    reason: str | None
    coexistence: bool
    pricing_url: str
    payment_method_url: str


class WhatsAppMessagesOut(Strict):
    """WHYB Voice's ready-made messages in Meta's review. `total` 0 is not submitted yet."""

    total: int
    approved: int
    waiting: int
    last_decided_at: datetime | None


class WhatsAppAccountOut(Strict):
    id: UUID
    status: str
    #: The connection agents' actions name (`/v1/integrations/credentials/usage`).
    credential_id: UUID | None
    #: When the owner last signed in with Meta for this account.
    signed_in_at: datetime
    #: Meta charges the owner's own card. `working` only once Meta has counted a message as
    #: billable (`last_charged_at`), `problem` when it has since refused one over payment
    #: (`payment_error_at`), and `unconfirmed` until either happens.
    payment: sends.PaymentState
    payment_error_at: datetime | None
    last_charged_at: datetime | None
    #: Meta's error code while it says this number cannot send (`health_status`), else null.
    send_block_code: str | None
    #: The owner removed WHYB Voice from the account on Meta's side; `account_alert_at` is when.
    removed_in_meta: bool
    #: Meta's reason code for a declined business name, when it gave one.
    name_rejection: str | None
    name_decided_at: datetime | None
    messages: WhatsAppMessagesOut
    #: The business details typed before connecting are not on the WhatsApp profile yet;
    #: `profile_error` says why the last try failed.
    profile_waiting: bool
    profile_error: str | None
    onboarding: str
    display_phone_number: str | None
    verified_name: str | None
    name_status: str | None
    quality_rating: str | None
    messaging_limit: str | None
    registered: bool
    webhooks_subscribed: bool
    setup_error: str | None
    templates_submitted: bool
    account_alert: str | None
    account_alert_at: datetime | None
    last_send_error: str | None
    last_send_error_at: datetime | None
    last_delivered_at: datetime | None
    last_event_at: datetime | None
    connected_at: datetime | None
    #: `ok`, `expiring` (reconnect before `token_expires_at`) or `invalid` (reconnect now).
    token_state: Literal["ok", "expiring", "invalid"]
    token_expires_at: datetime | None


class WhatsAppOverviewOut(Strict):
    setup: WhatsAppSetupOut
    accounts: list[WhatsAppAccountOut]


class WhatsAppSignupIn(Strict):
    #: `reconnect` signs in again for a number already connected, when Meta refuses its key.
    choice: Literal["new", "business_app", "grant_access", "reconnect"]
    #: What the owner typed first, to fill Meta's window in. Read for `new` only: the other
    #: choices are numbers that already have a profile, which must not be overwritten.
    details: profile.ProfileDraft | None = None


class WhatsAppSignupOut(Strict):
    state: str
    app_id: str
    config_id: str
    graph_version: str
    #: The `extras` object for Meta's FB.login, decided here so the browser holds no rule.
    extras: dict[str, Any]


class WhatsAppConnectIn(Strict):
    state: str = Field(min_length=1, max_length=2048)
    code: str = Field(min_length=1, max_length=2048)
    event: str = Field(min_length=1, max_length=64)
    waba_id: str = Field(min_length=1, max_length=64, pattern=r"^[0-9]+$")
    phone_number_id: str | None = Field(default=None, max_length=64, pattern=r"^[0-9]*$")
    business_id: str | None = Field(default=None, max_length=64, pattern=r"^[0-9]*$")
    #: The same details again: put on the number's profile once it is connected.
    details: profile.ProfileDraft | None = None


class WhatsAppCategoryOut(Strict):
    id: str
    label: str


class WhatsAppProfileLimitsOut(Strict):
    business_name: int
    about: int
    description: int
    email: int
    address: int
    website: int
    websites: int


class WhatsAppProfileFormOut(Strict):
    """What the profile form needs: what we already know, Meta's categories and its limits."""

    suggested: profile.ProfileDraft
    categories: list[WhatsAppCategoryOut]
    limits: WhatsAppProfileLimitsOut


class WhatsAppProfileOut(Strict):
    """The number's WhatsApp profile, read from Meta now. With `state` other than `ok` the
    fields are unknown, not empty."""

    state: Literal["ok", "reconnect", "unavailable"]
    category: str | None
    about: str | None
    description: str | None
    email: str | None
    address: str | None
    websites: list[str]
    picture_url: str | None
    #: What the owner typed before connecting and Meta has not taken yet, else null.
    waiting: profile.ProfileFields | None


class WhatsAppSentOut(Strict):
    id: UUID
    at: datetime
    source: history.Source
    outcome: history.Outcome
    what: str | None
    name: str | None
    #: The last four digits only; the full number is on the person's own page.
    phone_last4: str | None
    lead_id: UUID | None
    reason: str | None


class WhatsAppConnectOut(Strict):
    account: WhatsAppAccountOut
    #: The number's two-step verification PIN: shown once, never stored by WHYB Voice.
    pin: str | None
    failed_step: str | None


class WhatsAppPinOut(Strict):
    #: Shown once. WHYB Voice never stores it.
    pin: str


class WhatsAppTemplateVariableIn(Strict):
    label: str = Field(min_length=1, max_length=DETAIL_LABEL_MAX)
    example: str = Field(min_length=1, max_length=DETAIL_EXAMPLE_MAX)


class WhatsAppTemplateIn(template_edit.MessageExtras):
    account_id: UUID
    name: str = Field(min_length=1, max_length=512)
    language: str = Field(min_length=2, max_length=16)
    category: Literal["UTILITY", "MARKETING"]
    body: str = Field(min_length=1, max_length=TEMPLATE_BODY_MAX)
    variables: list[WhatsAppTemplateVariableIn] = Field(default_factory=list, max_length=10)


class WhatsAppTemplateWordsOut(Strict):
    """The words Meta last approved, kept while an edit of them is refused or waiting."""

    header: str | None = None
    body: str
    footer: str | None = None
    button: template_edit.AnyButton | None = None
    variables: list[template_edit.MessageDetail] = Field(default_factory=list)


class WhatsAppTemplateOut(Strict):
    id: UUID
    account_id: UUID
    name: str
    language: str
    category: str
    header: str | None
    body: str
    footer: str | None
    button: template_edit.AnyButton | None
    variables: list[dict[str, str]]
    origin: str
    purpose: str | None
    status: str
    rejection_code: str | None
    category_changed_to: str | None
    submitted_at: datetime | None
    decided_at: datetime | None
    previous: WhatsAppTemplateWordsOut | None
    #: When Meta next lets this approved message be changed; null when it does now.
    edit_from: datetime | None


def _account_out(a: accounts.Account, messages: accounts.StandardMessages) -> WhatsAppAccountOut:
    return WhatsAppAccountOut(
        id=a.id,
        status=a.status,
        credential_id=a.credential_id,
        signed_in_at=a.signed_in_at or a.created_at,
        payment=a.payment,
        payment_error_at=a.payment_error_at,
        last_charged_at=a.last_charged_at,
        send_block_code=a.send_block_code,
        removed_in_meta=a.removed_in_meta,
        name_rejection=a.name_rejection,
        name_decided_at=a.name_decided_at,
        messages=WhatsAppMessagesOut(
            total=messages.total,
            approved=messages.approved,
            waiting=messages.waiting,
            last_decided_at=messages.last_decided_at,
        ),
        profile_waiting=a.profile_waiting,
        profile_error=a.profile_error,
        onboarding=a.onboarding,
        display_phone_number=a.display_phone_number,
        verified_name=a.verified_name,
        name_status=a.name_status,
        quality_rating=a.quality_rating,
        messaging_limit=a.messaging_limit,
        registered=a.registered,
        webhooks_subscribed=a.webhooks_subscribed,
        setup_error=a.setup_error,
        templates_submitted=a.templates_seeded_at is not None,
        account_alert=a.account_alert,
        account_alert_at=a.account_alert_at,
        last_send_error=a.last_send_error,
        last_send_error_at=a.last_send_error_at,
        last_delivered_at=a.last_delivered_at,
        last_event_at=a.last_event_at,
        connected_at=a.connected_at,
        token_state=a.token_state(),
        token_expires_at=a.token_expires_at,
    )


async def _one_account_out(session: AsyncSession, a: accounts.Account) -> WhatsAppAccountOut:
    counts = await accounts.standard_messages(session)
    return _account_out(a, counts.get(a.id, accounts.StandardMessages()))


def _owner(principal: Principal) -> tuple[UUID, UUID]:
    assert principal.tenant_id is not None
    assert_view_as_may(principal, "integrations.connect")
    if principal.client_user_id is None:
        raise ProblemError.business_rule(
            "whatsapp_owner_only", "Only the account owner can connect WhatsApp."
        )
    return principal.tenant_id, principal.client_user_id


def extras_for(choice: str, details: profile.ProfileDraft | None = None) -> dict[str, Any]:
    """FB.login `extras` for each choice. v4 sends `{setup: {}}` (embedded-signup/
    implementation.md); the coexistence flow adds `featureType:
    whatsapp_business_app_onboarding` and `sessionInfoVersion: "3"`
    (onboarding-business-app-users, read 15 Oct 2026). How v4 selects "app-only install"
    for an existing account is not documented (only a v3 snippet exists): the standard flow
    is opened and the client picks their existing account inside it (OPERATIONS gate W-5).
    A new number's window is filled in from what the owner typed (`profile.signup_prefill`).
    """
    if choice == "business_app":
        return {
            "setup": {},
            "featureType": "whatsapp_business_app_onboarding",
            "sessionInfoVersion": "3",
        }
    return {"setup": profile.signup_prefill(details) if choice == "new" else {}}


@router.get(
    "",
    response_model=WhatsAppOverviewOut,
    openapi_extra=permission_meta("org:read"),
    summary="This account's WhatsApp: whether Meta signup is available, and connected numbers",
)
async def overview(
    session: Session, _: Principal = Depends(requires("org:read"))
) -> WhatsAppOverviewOut:
    setup = await signup.signup_setup(session)
    counts = await accounts.standard_messages(session)
    none = accounts.StandardMessages()
    return WhatsAppOverviewOut(
        setup=WhatsAppSetupOut(
            available=setup.available,
            reason=setup.reason,
            coexistence=setup.coexistence,
            pricing_url=PRICING_URL,
            payment_method_url=PAYMENT_METHOD_URL,
        ),
        accounts=[
            _account_out(a, counts.get(a.id, none)) for a in await accounts.list_accounts(session)
        ],
    )


@router.post(
    "/signup",
    response_model=WhatsAppSignupOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Begin connecting WhatsApp through Meta's Embedded Signup",
)
async def begin_signup(
    payload: WhatsAppSignupIn,
    session: Session,
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppSignupOut:
    tenant_id, user_id = _owner(principal)
    setup, state = await signup.start(
        session, tenant_id=tenant_id, user_id=user_id, reconnect=payload.choice == "reconnect"
    )
    if payload.choice == "business_app" and not setup.coexistence:
        raise ProblemError.business_rule(
            "whatsapp_coexistence_off",
            "Keeping the WhatsApp Business app on the same number is not available yet.",
            remediation="Use another mobile number for WhatsApp with WHYB Voice.",
        )
    return WhatsAppSignupOut(
        state=state,
        app_id=str(setup.app_id),
        config_id=str(setup.config_id),
        graph_version=setup.graph_version,
        extras=extras_for(payload.choice, payload.details),
    )


@router.post(
    "/connect",
    response_model=WhatsAppConnectOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Finish connecting WhatsApp: exchange Meta's code, register the number",
)
async def connect(
    payload: WhatsAppConnectIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppConnectOut:
    tenant_id, user_id = _owner(principal)
    outcome = await signup.connect(
        session,
        tenant_id=tenant_id,
        user_id=user_id,
        payload=signup.ConnectIn(
            state=payload.state,
            code=payload.code,
            event=payload.event,
            waba_id=payload.waba_id,
            phone_number_id=payload.phone_number_id or None,
            business_id=payload.business_id or None,
            details=payload.details,
        ),
    )
    account = await accounts.get_account(session, outcome.account_id)
    assert account.credential_id is not None  # `connect` has just sealed it
    taken_up = await reconnect(session, kind="meta_cloud", credential_id=account.credential_id)
    await write_audit(
        session,
        action=RECONNECTED_ACTION if outcome.reconnected else CONNECTED_ACTION,
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_account",
        object_id=str(account.id),
        ip=client_request_ip(request),
        summary={
            "onboarding": account.onboarding,
            "status": account.status,
            "failed_step": outcome.failed_step or "",
            **taken_up,
        },
    )
    return WhatsAppConnectOut(
        account=await _one_account_out(session, account),
        pin=outcome.pin,
        failed_step=outcome.failed_step,
    )


@router.post(
    "/accounts/{account_id}/finish",
    response_model=WhatsAppConnectOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Retry the WhatsApp set-up steps that did not finish",
)
async def finish(
    account_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppConnectOut:
    tenant_id, _ = _owner(principal)
    outcome = await accounts.finish_setup(session, tenant_id=tenant_id, account_id=account_id)
    account = await accounts.get_account(session, account_id)
    await write_audit(
        session,
        action="whatsapp.setup_retried",
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_account",
        object_id=str(account_id),
        ip=client_request_ip(request),
        summary={"status": account.status, "failed_step": outcome.failed_step or ""},
    )
    return WhatsAppConnectOut(
        account=await _one_account_out(session, account),
        pin=outcome.pin,
        failed_step=outcome.failed_step,
    )


@router.post(
    "/accounts/{account_id}/pin",
    response_model=WhatsAppPinOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Set a new two-step PIN on the WhatsApp number, shown once",
)
async def new_pin(
    account_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppPinOut:
    tenant_id, _ = _owner(principal)
    account = await accounts.get_account(session, account_id)
    number_id, token = await _number_and_token(session, tenant_id=tenant_id, account=account)
    if not account.registered or account.onboarding == "business_app":
        raise ProblemError.business_rule(
            "whatsapp_pin_not_ours",
            "This number's PIN is set on your phone, in the WhatsApp Business app."
            if account.onboarding == "business_app"
            else "This number is not set up yet, so it has no PIN.",
        )

    async def audit(into: AsyncSession, action: str) -> None:
        await write_audit(
            into,
            action=action,
            actor=principal,
            tenant_id=tenant_id,
            object_type="whatsapp_account",
            object_id=str(account_id),
            ip=client_request_ip(request),
        )

    try:
        pin = await signup.set_new_pin(
            session, account_id=account_id, number_id=number_id, token=token
        )
    except graph.GraphError as exc:
        if exc.token_dead:
            raise profile.refusal(exc) from exc
        # Not "nothing changed": Meta may have taken the PIN and answered too late. The refusal
        # below rolls this request back, so its record is kept in a transaction of its own.
        async with tenant_session(tenant_id) as own:
            await audit(own, "whatsapp.pin_set_unconfirmed")
        raise ProblemError(
            kind="dependency",
            code="whatsapp_pin_not_confirmed",
            title="Meta did not confirm the new PIN",
            detail="We can't tell if the PIN changed.",
            remediation="Press Set a new PIN again.",
        ) from exc
    await audit(session, "whatsapp.pin_set")
    return WhatsAppPinOut(pin=pin)


@router.post(
    "/accounts/{account_id}/disconnect",
    response_model=WhatsAppAccountOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Stop sending from this WhatsApp account and delete its key",
)
async def disconnect(
    account_id: UUID,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppAccountOut:
    tenant_id, _ = _owner(principal)
    key = (await accounts.get_account(session, account_id)).credential_id
    agents = [] if key is None else await agents_using_credential(session, credential_id=key)
    account = await accounts.disconnect(session, tenant_id=tenant_id, account_id=account_id)
    # Their WhatsApp actions leave the live agents now, as when a key is removed on its own.
    await resync_agents(session, agents)
    await write_audit(
        session,
        action="whatsapp.disconnected",
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_account",
        object_id=str(account_id),
        ip=client_request_ip(request),
    )
    return await _one_account_out(session, account)


@router.get(
    "/profile-form",
    response_model=WhatsAppProfileFormOut,
    openapi_extra=permission_meta("org:read"),
    summary="What the WhatsApp profile form starts from: known details, categories, limits",
)
async def profile_form(
    session: Session, principal: Principal = Depends(requires("org:read"))
) -> WhatsAppProfileFormOut:
    assert principal.tenant_id is not None
    return WhatsAppProfileFormOut(
        # The billing address is the owner's; staff reading this screen are not shown it.
        suggested=await profile.suggested(
            session, tenant_id=principal.tenant_id, with_email=principal.role == "owner"
        ),
        categories=[
            WhatsAppCategoryOut(id=key, label=label) for key, label in profile.CATEGORIES.items()
        ],
        limits=WhatsAppProfileLimitsOut(
            business_name=profile.PORTFOLIO_NAME_MAX,
            about=profile.ABOUT_MAX,
            description=profile.DESCRIPTION_MAX,
            email=profile.EMAIL_MAX,
            address=profile.ADDRESS_MAX,
            website=profile.WEBSITE_MAX,
            websites=profile.WEBSITES_MAX,
        ),
    )


async def _profile_out(
    session: AsyncSession, *, tenant_id: UUID, account: accounts.Account
) -> WhatsAppProfileOut:
    if account.token_invalid_at is not None or account.credential_id is None:
        found = profile.Profile(state="reconnect")
    elif account.phone_number_id is None:
        found = profile.Profile(state="unavailable")
    else:
        found = await profile.read(
            session,
            account_id=account.id,
            phone_number_id=account.phone_number_id,
            token=await accounts.account_token(session, tenant_id=tenant_id, account=account),
        )
    return WhatsAppProfileOut(
        state=found.state,
        category=found.category,
        about=found.about,
        description=found.description,
        email=found.email,
        address=found.address,
        websites=found.websites,
        picture_url=found.picture_url,
        waiting=await profile.pending(session, account_id=account.id),
    )


async def _number_and_token(
    session: AsyncSession, *, tenant_id: UUID, account: accounts.Account
) -> tuple[str, str]:
    token = await accounts.account_token(session, tenant_id=tenant_id, account=account)
    if account.phone_number_id is None:
        raise ProblemError.business_rule(
            "whatsapp_account_not_ready",
            "This WhatsApp account is not ready yet.",
            remediation="Finish connecting it first.",
        )
    return account.phone_number_id, token


@router.get(
    "/accounts/{account_id}/profile",
    response_model=WhatsAppProfileOut,
    openapi_extra=permission_meta("org:read"),
    summary="How customers see this number on WhatsApp, read from Meta",
)
async def read_profile(
    account_id: UUID, session: Session, principal: Principal = Depends(requires("org:read"))
) -> WhatsAppProfileOut:
    assert principal.tenant_id is not None
    account = await accounts.get_account(session, account_id)
    return await _profile_out(session, tenant_id=principal.tenant_id, account=account)


@router.patch(
    "/accounts/{account_id}/profile",
    response_model=WhatsAppProfileOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Change the number's WhatsApp profile at Meta",
)
async def save_profile(
    account_id: UUID,
    payload: profile.ProfileFields,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppProfileOut:
    tenant_id, _ = _owner(principal)
    account = await accounts.get_account(session, account_id)
    number_id, token = await _number_and_token(session, tenant_id=tenant_id, account=account)
    await profile.save(
        session, account_id=account.id, phone_number_id=number_id, token=token, change=payload
    )
    await write_audit(
        session,
        action="whatsapp.profile_updated",
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_account",
        object_id=str(account_id),
        ip=client_request_ip(request),
        summary={"fields": ",".join(sorted(payload.model_dump(exclude_none=True)))},
    )
    return await _profile_out(session, tenant_id=tenant_id, account=account)


@router.post(
    "/accounts/{account_id}/picture",
    response_model=WhatsAppProfileOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Change the number's WhatsApp picture at Meta (JPG or PNG)",
)
async def save_picture(
    account_id: UUID,
    session: Session,
    request: Request,
    file: Annotated[UploadFile, File()],
    principal: Principal = Depends(requires("org:manage")),
) -> WhatsAppProfileOut:
    tenant_id, _ = _owner(principal)
    account = await accounts.get_account(session, account_id)
    # One byte past the limit is enough to know; the rest is never read into memory.
    data = await file.read(profile.PICTURE_MAX_BYTES + 1)
    if len(data) > profile.PICTURE_MAX_BYTES:
        raise ProblemError(
            kind="validation",
            code="whatsapp_picture_too_large",
            title="That picture is too large",
            detail="Send a picture under 1 MB.",
            remediation="Choose a smaller picture.",
            status=413,
        )
    number_id, token = await _number_and_token(session, tenant_id=tenant_id, account=account)
    await profile.save_picture(phone_number_id=number_id, token=token, data=data)
    await write_audit(
        session,
        action="whatsapp.picture_updated",
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_account",
        object_id=str(account_id),
        ip=client_request_ip(request),
    )
    return await _profile_out(session, tenant_id=tenant_id, account=account)


@router.get(
    "/accounts/{account_id}/history",
    response_model=list[WhatsAppSentOut],
    openapi_extra=permission_meta("org:read"),
    summary="The latest messages WHYB Voice sent from this number",
)
async def sent_history(
    account_id: UUID, session: Session, _: Principal = Depends(requires("org:read"))
) -> list[WhatsAppSentOut]:
    account = await accounts.get_account(session, account_id)
    if account.credential_id is None:
        return []
    return [
        WhatsAppSentOut(
            id=m.id,
            at=m.at,
            source=m.source,
            outcome=m.outcome,
            what=m.what,
            name=m.name,
            phone_last4=m.phone_last4,
            lead_id=m.lead_id,
            reason=m.reason,
        )
        for m in await history.recent(
            session, account_id=account.id, credential_id=account.credential_id
        )
    ]


_TEMPLATE_COLUMNS: Final = (
    "id, account_id, name, language, category, body, variables, origin, purpose, status, "
    "rejection_code, category_changed_to, submitted_at, decided_at, header, footer, button, "
    "previous, approved_edits"
)


def _template_out(r: Any) -> WhatsAppTemplateOut:
    return WhatsAppTemplateOut(
        id=UUID(str(r[0])),
        account_id=UUID(str(r[1])),
        name=str(r[2]),
        language=str(r[3]),
        category=str(r[4]),
        body=str(r[5]),
        variables=[
            {"label": str(v.get("label", "")), "example": str(v.get("example", ""))}
            for v in (r[6] or [])
            if isinstance(v, dict)
        ],
        origin=str(r[7]),
        purpose=r[8],
        status=str(r[9]),
        rejection_code=r[10],
        category_changed_to=r[11],
        submitted_at=r[12],
        decided_at=r[13],
        header=r[14],
        footer=r[15],
        button=r[16],
        previous=r[17],
        edit_from=template_edit.next_edit_at(r[18], now=datetime.now(UTC))
        if r[9] == "approved"
        else None,
    )


@router.get(
    "/templates",
    response_model=list[WhatsAppTemplateOut],
    openapi_extra=permission_meta("org:read"),
    summary="Message templates in this account's connected WhatsApp accounts",
)
async def list_templates(
    session: Session, _: Principal = Depends(requires("org:read"))
) -> list[WhatsAppTemplateOut]:
    rows = (
        await session.execute(
            text(
                f"SELECT {_TEMPLATE_COLUMNS} FROM whatsapp_templates "
                "WHERE status <> 'deleted' ORDER BY origin, name, language LIMIT :n"
            ),
            {"n": templates.MAX_TEMPLATES_PER_ACCOUNT * accounts.MAX_ACCOUNTS_PER_TENANT},
        )
    ).all()
    return [_template_out(r) for r in rows]


@router.post(
    "/templates",
    response_model=WhatsAppTemplateOut,
    status_code=201,
    openapi_extra=permission_meta(templates.TEMPLATE_PERMISSION),
    summary="Write a message template and send it to Meta for review",
)
async def create_template(
    payload: WhatsAppTemplateIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires(templates.TEMPLATE_PERMISSION)),
) -> WhatsAppTemplateOut:
    tenant_id, _ = _owner(principal)
    account = await accounts.get_account(session, payload.account_id)
    if account.status != "connected":
        raise ProblemError.business_rule(
            "whatsapp_account_not_ready",
            "This WhatsApp account is not ready yet.",
            remediation="Finish connecting it first.",
        )
    examples = [v.example for v in payload.variables]
    templates.check_template(
        name=payload.name,
        language=payload.language,
        category=payload.category,
        body=payload.body,
        examples=examples,
    )
    button = template_edit.check_extras(payload, fresh=True)
    count = (
        await session.execute(
            text(
                "SELECT count(*) FROM whatsapp_templates "
                "WHERE account_id = :a AND status <> 'deleted'"
            ),
            {"a": account.id},
        )
    ).scalar_one()
    await templates.refuse_duplicate(
        session,
        account_id=account.id,
        name=payload.name,
        language=payload.language,
        body=payload.body,
    )
    if count >= templates.MAX_TEMPLATES_PER_ACCOUNT:
        raise ProblemError.business_rule(
            "whatsapp_template_limit",
            f"An account may keep at most {templates.MAX_TEMPLATES_PER_ACCOUNT} templates here.",
        )
    template_id = await templates.insert_template(
        session,
        tenant_id=tenant_id,
        account_id=account.id,
        name=payload.name,
        language=payload.language,
        category=payload.category,
        body=payload.body.strip(),
        header=payload.header,
        footer=payload.footer,
        button=button,
        variables=[v.model_dump() for v in payload.variables],
        origin="client",
        purpose=None,
    )
    if template_id is None:
        raise ProblemError.conflict(
            "whatsapp_template_exists",
            "A template with this name and language already exists.",
            remediation="Choose another name.",
        )
    token = await accounts.account_token(session, tenant_id=tenant_id, account=account)
    await templates.submit(session, template_id=template_id, waba_id=account.waba_id, token=token)
    await write_audit(
        session,
        action="whatsapp.template_submitted",
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_template",
        object_id=str(template_id),
        ip=client_request_ip(request),
        summary={"category": payload.category, "language": payload.language},
    )
    return await _template(session, template_id)


async def _template(session: AsyncSession, template_id: UUID) -> WhatsAppTemplateOut:
    row = (
        await session.execute(
            text(f"SELECT {_TEMPLATE_COLUMNS} FROM whatsapp_templates WHERE id = :id"),
            {"id": template_id},
        )
    ).one()
    return _template_out(row)


@router.patch(
    "/templates/{template_id}",
    response_model=WhatsAppTemplateOut,
    openapi_extra=permission_meta(templates.TEMPLATE_PERMISSION),
    summary="Change a message's words and send them to Meta to check",
)
async def edit_template(
    template_id: UUID,
    payload: template_edit.TemplateEditIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires(templates.TEMPLATE_PERMISSION)),
) -> WhatsAppTemplateOut:
    tenant_id, _ = _owner(principal)
    edited = await template_edit.edit(
        session, tenant_id=tenant_id, template_id=template_id, change=payload
    )
    await resync_agents(session, edited.agents)
    await write_audit(
        session,
        action="whatsapp.template_edited",
        actor=principal,
        tenant_id=tenant_id,
        object_type="whatsapp_template",
        object_id=str(template_id),
        ip=client_request_ip(request),
        summary={"status": edited.status, "agents": str(len(edited.agents))},
    )
    return await _template(session, template_id)


@router.post(
    "/wording",
    response_model=wording.WordingOut,
    status_code=202,
    openapi_extra=permission_meta(templates.TEMPLATE_PERMISSION),
    summary="Ask AI to put a message right, or to write it for this business",
)
async def ask_for_wording(
    payload: wording.WordingIn,
    session: Session,
    principal: Principal = Depends(requires(templates.TEMPLATE_PERMISSION)),
) -> wording.WordingOut:
    """The answer comes back to the editor; nothing is sent to Meta until the owner sends it."""
    tenant_id, _ = _owner(principal)
    return await wording.request(session, tenant_id=tenant_id, ask=payload)


@router.get(
    "/accounts/{account_id}/wording/{wording_id}",
    response_model=wording.WordingOut,
    openapi_extra=permission_meta(templates.TEMPLATE_PERMISSION),
    summary="The message the AI is writing, once it is ready",
)
async def read_wording(
    account_id: UUID,
    wording_id: UUID,
    session: Session,
    _: Principal = Depends(requires(templates.TEMPLATE_PERMISSION)),
) -> wording.WordingOut:
    return await wording.read(session, account_id=account_id, wording_id=wording_id)


__all__ = ["PAYMENT_METHOD_URL", "PRICING_URL", "extras_for", "router"]
