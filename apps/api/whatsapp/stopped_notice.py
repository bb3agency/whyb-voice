"""What the owner is told when their WhatsApp stops sending (Needs attention and the bell,
`crm/attention.whatsapp_stopped`).

Read live from what the account's row and its messages hold, so each item goes by itself once its
cause does. Only what the owner has to act on: a message Meta is still reviewing, or holds back for
some hours, starts by itself and is the WhatsApp screen's own. "Save our number" with no WhatsApp
to go from is `save_number_notice`'s.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.settings import get_settings
from apps.api.crm.swipe import connected_account
from apps.api.whatsapp import accounts
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp.webhooks import ACCOUNT_STOPPING

Because = Literal[
    "reconnect",  # Meta no longer takes our key
    "expiring",  # it will stop taking it soon
    "payment",  # Meta refused a message over payment
    "setup",  # a set-up step is owed
    "stopped",  # Meta has stopped the number
    "refused",  # Meta refused one message that is switched on
    "removed",  # it was removed at Meta
    "unsent",  # Meta never got it
]

_MESSAGE_TROUBLE: Final[dict[cm.State, Because]] = {
    "refused": "refused",
    "removed": "removed",
    "unsent": "unsent",
}


@dataclass(frozen=True, slots=True)
class Stopped:
    because: Because
    #: When it became so, which is what the bell counts as new.
    since: datetime
    #: The connected account's key, for telling this apart from an action's own report of it.
    credential_id: UUID | None = None
    message: cm.CallerMessage | None = None
    #: When the key ends, for `expiring`.
    ends: datetime | None = None


def _of_account(account: accounts.Account) -> Stopped | None:
    key = account.credential_id
    token = account.token_state()
    if token == "invalid":
        return Stopped("reconnect", account.token_invalid_at or account.created_at, key)
    if account.payment == "problem":
        return Stopped("payment", account.payment_error_at or account.created_at, key)
    started = account.signed_in_at or account.created_at
    if account.status == "needs_attention":
        stopped = account.account_alert in ACCOUNT_STOPPING
        return Stopped(
            "stopped" if stopped else "setup",
            (account.account_alert_at if stopped else None) or started,
            key,
        )
    if account.send_block_code is not None:
        return Stopped("stopped", account.send_block_at or started, key)
    if token == "expiring" and account.token_expires_at is not None:
        warning = timedelta(days=get_settings().whatsapp_reconnect_warning_days)
        since = max(account.token_expires_at - warning, started)
        return Stopped("expiring", since, key, ends=account.token_expires_at)
    return None


async def read(session: AsyncSession) -> list[Stopped]:
    account = await connected_account(session)
    if account is None:
        account = next(iter(await accounts.list_accounts(session)), None)
    if account is None or account.status == "connecting":
        return []
    of_account = _of_account(account)
    if of_account is not None and of_account.because != "expiring":
        return [of_account]
    found = [of_account] if of_account is not None else []
    for message in cm.CALLER_MESSAGES:
        if not await cm.read_switch(session, message):
            continue
        because = _MESSAGE_TROUBLE.get((await cm.readiness(session, message)).state)
        if because is None:
            continue
        since = (
            await session.execute(
                text(
                    "SELECT max(coalesce(decided_at, updated_at)) FROM whatsapp_templates "
                    "WHERE account_id = :a AND origin = 'whyb' AND purpose = :p"
                ),
                {"a": account.id, "p": message},
            )
        ).scalar_one()
        found.append(Stopped(because, since, account.credential_id, message))
    return found


__all__ = ["Because", "Stopped", "read"]
