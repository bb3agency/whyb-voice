"""The secret a client's own webhook endpoint is signed with, sealed at rest.

`outbound_webhooks.secret_ref` and `previous_secret_ref` of a `webhook` row, sealed in the same
text columns as the inbound twin's (`ingest/sealed_secret`). Whoever holds one can sign a delivery
the client's system takes for ours. The other kinds keep the id of their connection there
(`actions/credentials`), which is no secret, is joined on in SQL and is never sealed.
"""

from __future__ import annotations

from uuid import UUID

from apps.api.core.envelope import KekRing
from apps.api.core.sealed_text import open_text, rewrap_text, seal_text


def signing_secret_context(tenant_id: UUID | str, endpoint_id: UUID | str) -> str:
    return f"outbound_webhook_secret:{tenant_id}:{endpoint_id}"


def seal_signing_secret(secret: str, *, tenant_id: UUID | str, endpoint_id: UUID | str) -> str:
    return seal_text(secret, context=signing_secret_context(tenant_id, endpoint_id))


def open_signing_secret(
    stored: str | None, *, tenant_id: UUID | str, endpoint_id: UUID | str
) -> str | None:
    """The secret, or a connection's id as it is: only a sealed value is opened."""
    return open_text(stored, context=signing_secret_context(tenant_id, endpoint_id))


def rewrap_signing_secret(
    stored: str, *, tenant_id: UUID | str, endpoint_id: UUID | str, ring: KekRing
) -> str:
    return rewrap_text(stored, context=signing_secret_context(tenant_id, endpoint_id), ring=ring)


__all__ = [
    "open_signing_secret",
    "rewrap_signing_secret",
    "seal_signing_secret",
    "signing_secret_context",
]
