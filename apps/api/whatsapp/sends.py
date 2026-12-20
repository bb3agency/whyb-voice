"""What Meta's answer to one send says about the client's whole account (D-1148).

Most refusals are about one message. Three are about the account, and each has a place on the
owner's screen:

* the key no longer works (error 190 or HTTP 401): `token_health` asks for a Reconnect;
* 131042, "There was an error related to your payment method" (support/error-codes.md): the
  payment row becomes a problem. Meta refuses either on the send itself or later in a `failed`
  status webhook (pricing/prepaid-billing.md), so both doors record it;
* 133010 or 131045, the number is not registered: the set-up step is owed again.

PROOF OF PAYMENT. No field says whether a card is on file, and "There is no public API for
reading the current balance" (the same page). The one thing that shows paying works is a message
Meta counted as billable: a status whose `pricing.type` is `regular`
(webhooks/reference/messages/status.md). So the screen says "working" from that and nothing
else, and "not confirmed" until it happens. All three pages read 19 Dec 2026.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.db.result import rowcount_of
from apps.api.whatsapp import graph, token_health
from apps.api.whatsapp.webhooks import ACCOUNT_RESTRICTED, ACCOUNT_WARNING

PAYMENT_ERROR_CODE: Final = 131042
NOT_REGISTERED_CODES: Final = frozenset({133010, 131045})
#: The `setup_error` a number Meta no longer has registered leaves.
NOT_REGISTERED_ERROR: Final = "whatsapp_register_failed"

PaymentState = Literal["unconfirmed", "working", "problem"]


def payment_state(*, charged_at: datetime | None, error_at: datetime | None) -> PaymentState:
    """The later of the two signs. Meta's times have a resolution of one second, and a tie is
    read as the problem, which is the one the owner has to act on."""
    if error_at is not None and (charged_at is None or error_at >= charged_at):
        return "problem"
    return "working" if charged_at is not None else "unconfirmed"


async def record_failure(
    session: AsyncSession, *, account_id: UUID, code: str | None, at: datetime
) -> None:
    """A message Meta did not deliver. An older report arriving late changes nothing: Meta's
    webhooks "can be delayed or arrive out of order" (webhooks/overview.md)."""
    await session.execute(
        text(
            "UPDATE whatsapp_accounts SET last_send_error = CAST(:code AS text), "
            "last_send_error_at = :at WHERE id = :id "
            "AND (last_send_error_at IS NULL OR last_send_error_at <= :at)"
        ),
        {"id": account_id, "code": (code or "unknown")[:64], "at": at},
    )
    if code == str(PAYMENT_ERROR_CODE):
        await session.execute(
            text(
                "UPDATE whatsapp_accounts SET payment_error_at = GREATEST(payment_error_at, :at) "
                "WHERE id = :id"
            ),
            {"id": account_id, "at": at},
        )
    if code in {str(c) for c in NOT_REGISTERED_CODES}:
        await session.execute(
            text(
                "UPDATE whatsapp_accounts SET registered = false, status = 'needs_attention', "
                "setup_error = :err, updated_at = now() "
                "WHERE id = :id AND status <> 'disconnected' AND setup_error IS NULL"
            ),
            {"id": account_id, "err": NOT_REGISTERED_ERROR},
        )


async def record_health(session: AsyncSession, *, account_id: UUID, info: graph.PhoneInfo) -> None:
    """Meta's own `health_status` of the number. A part blocked over payment is the same fact
    as a refused message. A part that is fine proves nothing about payment: the page
    (support/health-status.md, read 19 Dec 2026) does not say payment is among its checks."""
    if not info.health_read:
        return
    await session.execute(
        text(
            "UPDATE whatsapp_accounts SET send_block_code = CAST(:code AS text), "
            # Read again every hour while it lasts: the time stays that of the first reading, or
            # the bell would call the same trouble new each time.
            "send_block_at = CASE WHEN CAST(:code AS text) IS NULL THEN NULL "
            "WHEN send_block_code = CAST(:code AS text) THEN send_block_at ELSE now() END, "
            "payment_error_at = CASE WHEN CAST(:code AS text) = :pay AND "
            "(send_block_code IS DISTINCT FROM CAST(:code AS text) OR payment_error_at IS NULL "
            "OR last_charged_at > payment_error_at) THEN now() "
            "ELSE payment_error_at END WHERE id = :id"
        ),
        {"id": account_id, "code": info.block_code, "pay": str(PAYMENT_ERROR_CODE)},
    )


async def lift_restriction(
    session: AsyncSession, *, account_id: UUID, info: graph.PhoneInfo | None, asked: bool = False
) -> bool:
    """End what Meta never reports the end of: a restriction whose own end has passed, or one that
    Meta's `health_status` no longer shows on any part (error 131031, "Account restricted", points
    there: support/error-codes, read 20 Dec 2026). A ban, a deletion and a removal are not among
    them; Meta reports their end. `asked`: the owner pressed Check now, which also puts a warning
    away once Meta shows nothing wrong."""
    clear = info is not None and info.health_read and info.block_code is None
    warnings = ACCOUNT_WARNING - {"SCHEDULE_FOR_DISABLE"}
    lifted = await session.execute(
        text(
            "UPDATE whatsapp_accounts SET account_alert = NULL, account_alert_at = now(), "
            "restricted_until = NULL, status = CASE WHEN status = 'needs_attention' "
            "AND setup_error IS NULL AND token_invalid_at IS NULL THEN 'connected' "
            "ELSE status END, updated_at = now() "
            "WHERE id = :id AND status <> 'disconnected' AND ("
            "(account_alert = ANY(:ending) AND restricted_until <= now()) "
            "OR (:clear AND account_alert = ANY(:clearing)))"
        ),
        {
            "id": account_id,
            "ending": sorted(ACCOUNT_RESTRICTED | ACCOUNT_WARNING),
            "clear": clear,
            "clearing": sorted(ACCOUNT_RESTRICTED | warnings if asked else ACCOUNT_RESTRICTED),
        },
    )
    return rowcount_of(lifted) > 0


async def note_refusal(
    session: AsyncSession, *, credential_id: UUID, status: int, body: Any
) -> None:
    """Meta refused a send made with this key. A key pasted by hand has no account on our
    screen, so nothing is recorded for it."""
    if graph.token_refused(status, body):
        await token_health.mark_token_invalid_for_credential(
            session, credential_id=credential_id, cause="send"
        )
        return
    code = graph.error_code(body)
    if code is None:
        return
    account_id = (
        await session.execute(
            text(
                "SELECT id FROM whatsapp_accounts WHERE credential_id = :c "
                "AND status <> 'disconnected'"
            ),
            {"c": credential_id},
        )
    ).scalar_one_or_none()
    if account_id is None:
        return
    await record_failure(
        session, account_id=UUID(str(account_id)), code=str(code), at=datetime.now(UTC)
    )


async def note_response(session: AsyncSession, *, credential_id: UUID, response: Any) -> None:
    """`note_refusal` for an httpx answer that was not a success."""
    try:
        body = response.json()
    except ValueError:
        body = None
    await note_refusal(
        session, credential_id=credential_id, status=int(response.status_code), body=body
    )


__all__ = [
    "NOT_REGISTERED_CODES",
    "NOT_REGISTERED_ERROR",
    "PAYMENT_ERROR_CODE",
    "PaymentState",
    "lift_restriction",
    "note_refusal",
    "note_response",
    "payment_state",
    "record_failure",
    "record_health",
]
