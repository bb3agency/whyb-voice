"""Inbound lead-source secrets, sealed at rest (D-735).

`inbound_webhooks.secret_ref` and `previous_secret_ref` hold the credential a lead source
presents, and for a Meta Lead Ads source the client's own App Secret, sealed in the same text
column (`core/sealed_text`), so a database read (a backup, a replica, a stray `SELECT`) does not
hand out every client's credentials.

The context binds the ciphertext to its tenant and source, so a sealed value copied onto
another row does not open. Both columns of one row share it: a rotation moves the current
value into `previous_secret_ref` in SQL, without unsealing.
"""

from __future__ import annotations

from uuid import UUID

from apps.api.core.envelope import KekRing
from apps.api.core.sealed_text import (
    SEALED_PREFIX,
    is_sealed,
    open_text,
    rewrap_text,
    seal_text,
)


def source_secret_context(tenant_id: UUID | str, webhook_id: UUID | str) -> str:
    return f"inbound_webhook_secret:{tenant_id}:{webhook_id}"


def seal_source_secret(secret: str, *, tenant_id: UUID | str, webhook_id: UUID | str) -> str:
    """The text to store for one lead source's secret."""
    return seal_text(secret, context=source_secret_context(tenant_id, webhook_id))


def open_source_secret(
    stored: str | None, *, tenant_id: UUID | str, webhook_id: UUID | str
) -> str | None:
    """The secret itself, from either a sealed value or a plaintext one written earlier."""
    return open_text(stored, context=source_secret_context(tenant_id, webhook_id))


def rewrap_source_secret(
    stored: str, *, tenant_id: UUID | str, webhook_id: UUID | str, ring: KekRing
) -> str:
    return rewrap_text(stored, context=source_secret_context(tenant_id, webhook_id), ring=ring)


__all__ = [
    "SEALED_PREFIX",
    "is_sealed",
    "open_source_secret",
    "rewrap_source_secret",
    "seal_source_secret",
    "source_secret_context",
]
