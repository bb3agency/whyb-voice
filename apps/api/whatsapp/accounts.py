"""A client's connected WhatsApp accounts: read, finish set-up, disconnect (D-784).

All under the client's own `tenant_session` (RLS is the scoping). The business token is read
only through `actions/credentials.resolve_credential`, in memory, for one Graph call.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import credentials as creds
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.whatsapp import graph, profile, sends, signup
from apps.api.whatsapp.webhooks import TOKEN_GONE

log = get_logger(__name__)

#: A client with more numbers than this is not a voice-agent SMB.
MAX_ACCOUNTS_PER_TENANT: Final = 10

_COLUMNS: Final = (
    "id, credential_id, waba_id, phone_number_id, business_id, display_phone_number, "
    "verified_name, name_status, quality_rating, messaging_limit, onboarding, status, "
    "registered, webhooks_subscribed, setup_error, templates_seeded_at, last_event_at, "
    "account_alert, account_alert_at, last_send_error, last_send_error_at, connected_at, "
    "disconnected_at, created_at, last_delivered_at, token_expires_at, token_checked_at, "
    "token_invalid_at, profile_pending IS NOT NULL, profile_error, name_rejection, "
    "name_decided_at, signed_in_at, last_charged_at, payment_error_at, send_block_code, "
    "send_block_at, restricted_until"
)

#: The owner's next step about the business token: nothing, reconnect before it expires, or
#: reconnect now because Meta refuses it.
TokenState = Literal["ok", "expiring", "invalid"]


@dataclass(frozen=True, slots=True)
class Account:
    id: UUID
    credential_id: UUID | None
    waba_id: str
    phone_number_id: str | None
    business_id: str | None
    display_phone_number: str | None
    verified_name: str | None
    name_status: str | None
    quality_rating: str | None
    messaging_limit: str | None
    onboarding: str
    status: str
    registered: bool
    webhooks_subscribed: bool
    setup_error: str | None
    templates_seeded_at: datetime | None
    last_event_at: datetime | None
    account_alert: str | None
    account_alert_at: datetime | None
    last_send_error: str | None
    last_send_error_at: datetime | None
    connected_at: datetime | None
    disconnected_at: datetime | None
    created_at: datetime
    last_delivered_at: datetime | None = None
    token_expires_at: datetime | None = None
    token_checked_at: datetime | None = None
    token_invalid_at: datetime | None = None
    #: The owner's typed profile has not reached Meta yet.
    profile_waiting: bool = False
    profile_error: str | None = None
    name_rejection: str | None = None
    name_decided_at: datetime | None = None
    signed_in_at: datetime | None = None
    last_charged_at: datetime | None = None
    payment_error_at: datetime | None = None
    send_block_code: str | None = None
    send_block_at: datetime | None = None
    restricted_until: datetime | None = None

    @property
    def payment(self) -> sends.PaymentState:
        return sends.payment_state(charged_at=self.last_charged_at, error_at=self.payment_error_at)

    @property
    def removed_in_meta(self) -> bool:
        """The owner removed our app on Meta's side. A dead token alone does not say so, and a
        Reconnect clears the token's refusal, so an old alert never outlives it."""
        return self.token_invalid_at is not None and self.account_alert in TOKEN_GONE

    def token_state(self, *, now: datetime | None = None) -> TokenState:
        if self.token_invalid_at is not None:
            return "invalid"
        if self.token_expires_at is None:
            return "ok"
        warning = timedelta(days=get_settings().whatsapp_reconnect_warning_days)
        if self.token_expires_at <= (now or datetime.now(UTC)) + warning:
            return "expiring"
        return "ok"


def _account(row: Any) -> Account:
    return Account(
        id=UUID(str(row[0])),
        credential_id=UUID(str(row[1])) if row[1] is not None else None,
        waba_id=str(row[2]),
        phone_number_id=row[3],
        business_id=row[4],
        display_phone_number=row[5],
        verified_name=row[6],
        name_status=row[7],
        quality_rating=row[8],
        messaging_limit=row[9],
        onboarding=str(row[10]),
        status=str(row[11]),
        registered=bool(row[12]),
        webhooks_subscribed=bool(row[13]),
        setup_error=row[14],
        templates_seeded_at=row[15],
        last_event_at=row[16],
        account_alert=row[17],
        account_alert_at=row[18],
        last_send_error=row[19],
        last_send_error_at=row[20],
        connected_at=row[21],
        disconnected_at=row[22],
        created_at=row[23],
        last_delivered_at=row[24],
        token_expires_at=row[25],
        token_checked_at=row[26],
        token_invalid_at=row[27],
        profile_waiting=bool(row[28]),
        profile_error=row[29],
        name_rejection=row[30],
        name_decided_at=row[31],
        signed_in_at=row[32],
        last_charged_at=row[33],
        payment_error_at=row[34],
        send_block_code=row[35],
        send_block_at=row[36],
        restricted_until=row[37],
    )


async def list_accounts(
    session: AsyncSession, *, include_disconnected: bool = False
) -> list[Account]:
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM whatsapp_accounts "
                "WHERE (:all OR status <> 'disconnected') ORDER BY created_at DESC LIMIT :n"
            ),
            {"all": include_disconnected, "n": MAX_ACCOUNTS_PER_TENANT * 3},
        )
    ).all()
    return [_account(r) for r in rows]


async def get_account(session: AsyncSession, account_id: UUID) -> Account:
    row = (
        await session.execute(
            text(f"SELECT {_COLUMNS} FROM whatsapp_accounts WHERE id = :id"), {"id": account_id}
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("WhatsApp account")
    return _account(row)


@dataclass(frozen=True, slots=True)
class StandardMessages:
    """How far WHYB Voice's ready-made messages are through Meta's review, for one account."""

    total: int = 0
    approved: int = 0
    #: Written but not with Meta, or with Meta and undecided.
    waiting: int = 0
    last_decided_at: datetime | None = None


async def standard_messages(session: AsyncSession) -> dict[UUID, StandardMessages]:
    rows = (
        await session.execute(
            text(
                "SELECT account_id, count(*), "
                "count(*) FILTER (WHERE status = 'approved'), "
                "count(*) FILTER (WHERE status IN ('draft', 'pending')), max(decided_at) "
                "FROM whatsapp_templates WHERE origin = 'whyb' AND status <> 'deleted' "
                "GROUP BY account_id"
            )
        )
    ).all()
    return {UUID(str(r[0])): StandardMessages(int(r[1]), int(r[2]), int(r[3]), r[4]) for r in rows}


async def account_token(session: AsyncSession, *, tenant_id: UUID, account: Account) -> str:
    """The business token, in memory, for one call. Refused when the credential is gone or
    Meta has already refused the token: calling again with it only collects another 190."""
    if account.credential_id is None or account.token_invalid_at is not None:
        raise _reconnect()
    try:
        resolved = await creds.resolve_credential(
            session, tenant_id=tenant_id, credential_id=account.credential_id
        )
    except creds.CredentialUnusableError as exc:
        raise _reconnect() from exc
    if resolved is None:
        raise _reconnect()
    return resolved.secret


def _reconnect() -> ProblemError:
    return ProblemError.business_rule(
        "whatsapp_reconnect_needed",
        "WHYB Voice can no longer reach this WhatsApp account.",
        remediation="Press Reconnect WhatsApp and pick the same number in Meta's window.",
    )


async def finish_setup(
    session: AsyncSession, *, tenant_id: UUID, account_id: UUID
) -> signup.ConnectOutcome:
    """Re-run the set-up steps that did not finish. A step already done is not repeated."""
    account = await get_account(session, account_id)
    if account.status == "disconnected":
        raise ProblemError.business_rule(
            "whatsapp_account_disconnected", "This WhatsApp account is disconnected."
        )
    token = await account_token(session, tenant_id=tenant_id, account=account)
    outcome = await signup.run_setup_steps(
        session,
        account_id=account.id,
        token=token,
        waba_id=account.waba_id,
        phone_number_id=account.phone_number_id,
        onboarding=account.onboarding,
        registered=account.registered,
        subscribed=account.webhooks_subscribed,
    )
    if outcome.status == "connected" and account.templates_seeded_at is None:
        await signup.queue_templates(
            session, account_id=account.id, tenant_id=tenant_id, again=True
        )
    if outcome.status == "connected" and account.profile_waiting:
        await profile.apply_pending(session, account_id=account.id, token=token)
    return outcome


async def _stop_events(session: AsyncSession, *, tenant_id: UUID, account: Account) -> None:
    """Ask Meta to stop sending us this account's events, while we still hold the key to ask
    with. Not being able to ask never keeps a client connected: an event for an account nobody
    has live is dropped (`workers/whatsapp_meta._resolve`)."""
    try:
        token = await account_token(session, tenant_id=tenant_id, account=account)
        await graph.unsubscribe_app(waba_id=account.waba_id, token=token)
    except ProblemError as exc:
        log.warning(
            "whatsapp_events_not_stopped",
            extra={"account_id": str(account.id), "code": exc.code},
        )


async def disconnect(session: AsyncSession, *, tenant_id: UUID, account_id: UUID) -> Account:
    """Stop using the account: Meta is asked to stop sending us its events, the token is
    deleted here, and the row is kept as history.

    Meta keeps our app's access until the owner removes it in Meta Business settings
    (embedded-signup/app-only-install.md describes the owner's side); the screen says so.
    """
    account = await get_account(session, account_id)
    if account.status != "disconnected":
        await _stop_events(session, tenant_id=tenant_id, account=account)
    await session.execute(
        text(
            "UPDATE whatsapp_accounts SET status = 'disconnected', disconnected_at = now(), "
            "credential_id = NULL, profile_pending = NULL, updated_at = now() "
            "WHERE id = :id AND status <> 'disconnected'"
        ),
        {"id": account_id},
    )
    if account.credential_id is not None:
        await creds.delete_credential(session, credential_id=account.credential_id)
    return await get_account(session, account_id)


__all__ = [
    "MAX_ACCOUNTS_PER_TENANT",
    "Account",
    "StandardMessages",
    "TokenState",
    "account_token",
    "disconnect",
    "finish_setup",
    "get_account",
    "list_accounts",
    "standard_messages",
]
