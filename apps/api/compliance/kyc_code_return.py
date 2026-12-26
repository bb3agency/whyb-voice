"""The trip to DigiLocker and back: one `state` for one run, one person and one account (D-1213).

DigiLocker returns the owner's browser to a single registered page with a `code` and the `state`
we sent. The `state` is a random value whose digest keys a short entry in Redis naming the
account, the person, the run and the PKCE verifier:

* SINGLE USE: the entry is taken with GETDEL, so a second return with the same `state`, a
  replayed address from a history entry or a log, finds nothing (RFC 9700 §4.7.1).
* BOUND: whoever finishes must be the person who started, in the same account. Somebody lured
  into finishing another account's run is refused before the code is spent, so their identity
  cannot be recorded against it.
* SHORT: `RETURN_TTL`.
* THE VERIFIER NEVER LEAVES THE SERVER. A code read out of an address is worth nothing without it.

Redis and not a column: both secrets are useless a quarter of an hour later, and a lost entry
costs the owner one more visit. The record of the run, with the consent, is the database row.
With Redis down nothing can be started or finished, and nobody is verified.

A `state` that is late, used, somebody else's or made up gets the same answer, so none of them
says which it was.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from dataclasses import dataclass
from datetime import timedelta
from typing import Final
from uuid import UUID, uuid4

from apps.api.compliance.kyc_providers.base import (
    CodeReturnProvider,
    IdDocument,
    VerificationStart,
)
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis

log = get_logger(__name__)

#: Long enough to open a DigiLocker account on the way, which MP lets the person do.
RETURN_TTL: Final = timedelta(minutes=15)
_PREFIX: Final = "kyc:return:"


@dataclass(frozen=True, slots=True)
class PendingReturn:
    provider: str
    provider_ref: str
    code_verifier: str


def _key(state: str) -> str:
    return _PREFIX + hashlib.sha256(state.encode()).hexdigest()


def _unavailable(exc: Exception) -> ProblemError:
    log.warning("kyc_return_store_unavailable", extra={"error": type(exc).__name__})
    return ProblemError(
        kind="transient",
        code="verification_start_unavailable",
        title="DigiLocker cannot be opened just now",
        detail="Something on our side is not answering. Nothing was changed.",
        remediation="Try again in a minute.",
    )


async def begin(
    provider: CodeReturnProvider,
    *,
    tenant_id: UUID,
    user_id: UUID,
    slug: str,
    id_document: IdDocument,
) -> VerificationStart:
    """Make the run's secrets and say where to send the browser.

    The slug leads the `state` only so the return page knows which console to go back to. It is
    covered by the digest and decides nothing here."""
    state = f"{slug}.{secrets.token_urlsafe(32)}"
    # 86 characters of MP p.5's alphabet; it allows 43 to 128.
    verifier = secrets.token_urlsafe(64)
    provider_ref = f"dl-{uuid4().hex}"
    entry = json.dumps(
        {
            "tenant": str(tenant_id),
            "user": str(user_id),
            "provider": provider.name,
            "ref": provider_ref,
            "verifier": verifier,
        }
    )
    try:
        await get_redis().set(_key(state), entry, ex=int(RETURN_TTL.total_seconds()))
    except Exception as exc:
        raise _unavailable(exc) from exc
    return VerificationStart(
        provider_ref=provider_ref,
        redirect_url=provider.authorize_url(
            state=state, code_verifier=verifier, id_document=id_document
        ),
    )


async def take(state: str, *, tenant_id: UUID, user_id: UUID) -> PendingReturn | None:
    """The run this `state` belongs to, once. None when there is none for this person here."""
    try:
        raw = await get_redis().getdel(_key(state))
    except Exception as exc:
        raise _unavailable(exc) from exc
    if raw is None:
        log.info("kyc_return_unknown", extra={"tenant_id": str(tenant_id)})
        return None
    entry = json.loads(raw)
    if (entry["tenant"], entry["user"]) != (str(tenant_id), str(user_id)):
        # Taken all the same: a `state` that reached somebody else is finished with.
        log.warning("kyc_return_not_theirs", extra={"tenant_id": str(tenant_id)})
        return None
    return PendingReturn(
        provider=entry["provider"], provider_ref=entry["ref"], code_verifier=entry["verifier"]
    )


__all__ = ["RETURN_TTL", "PendingReturn", "begin", "take"]
