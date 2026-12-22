"""Give back every access an erased account's owner gave us at other companies.

Deleting the saved sign-in ends what we can do with it, and nothing more: our app would stay on
the owner's Google, Zoho or HubSpot account, and Meta would go on sending us what their customers
write. Pressing Disconnect asks the vendor to end it (`routes.revoke_at_vendor`,
`whatsapp/accounts.disconnect`); an erased account has nobody left to press it.

Read before the rows are deleted, asked for only once that is committed: a vendor told to forget
us while the deletion rolls back would leave a live account with connections that do not work.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import credentials as creds
from apps.api.actions import oauth
from apps.api.actions.routes import revoke_at_vendor
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.whatsapp import accounts, graph

log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class Grants:
    """What one account's owner let us into. Held in memory only, and never logged."""

    sign_ins: tuple[creds.ResolvedCredential, ...] = field(default=(), repr=False)
    #: (WhatsApp business account, its token) for each one Meta still sends us events of.
    whatsapp: tuple[tuple[str, str], ...] = field(default=(), repr=False)


async def held_grants(session: AsyncSession, *, tenant_id: UUID) -> Grants:
    """Everything the vendors still let this account's connections do. One that can no longer be
    opened is left out: there is nothing to ask its vendor with."""
    sign_ins: list[creds.ResolvedCredential] = []
    for record in await creds.list_credentials(session):
        if record.kind not in oauth.OAUTH_KINDS:
            continue
        try:
            held = await creds.resolve_credential(
                session, tenant_id=tenant_id, credential_id=record.id
            )
        except creds.CredentialUnusableError:
            continue
        if held is not None:
            sign_ins.append(held)
    whatsapp: list[tuple[str, str]] = []
    for account in await accounts.list_accounts(session):
        try:
            token = await accounts.account_token(session, tenant_id=tenant_id, account=account)
        except ProblemError:
            continue
        whatsapp.append((account.waba_id, token))
    return Grants(tuple(sign_ins), tuple(whatsapp))


async def withdraw(grants: Grants) -> None:
    """Best effort: a vendor that does not answer never undoes or delays the erasure."""
    await asyncio.gather(
        *(revoke_at_vendor(held) for held in grants.sign_ins),
        *(_stop_events(waba_id, token) for waba_id, token in grants.whatsapp),
    )


async def _stop_events(waba_id: str, token: str) -> None:
    try:
        await graph.unsubscribe_app(waba_id=waba_id, token=token)
    except ProblemError as exc:
        log.warning("whatsapp_events_not_stopped", extra={"code": exc.code})


__all__ = ["Grants", "held_grants", "withdraw"]
