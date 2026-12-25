"""A secret sealed into one text column (D-735): the platform envelope as `sealed:v1:<base64>`.

For a credential we have to present or verify with later, so a hash will not do, in a column that
already is text. The value of each row is bound to that row by its `context`: moved to another, it
does not open. A value without the prefix is one written before its column was sealed, and reads
as it is, so a release that seals can run beside rows its migration has not reached.
"""

from __future__ import annotations

import base64
import json
from typing import Final

from apps.api.core.envelope import Envelope, KekRing, rewrap, seal, unseal

SEALED_PREFIX: Final = "sealed:v1:"

_FIELDS: Final = ("ciphertext", "nonce", "dek_wrapped", "dek_nonce")


def is_sealed(stored: str | None) -> bool:
    return bool(stored) and str(stored).startswith(SEALED_PREFIX)


def seal_text(secret: str, *, context: str) -> str:
    return pack(seal(secret, context=context))


def pack(envelope: Envelope) -> str:
    body: dict[str, str | int] = {
        name: base64.b64encode(getattr(envelope, name)).decode() for name in _FIELDS
    }
    body["kek_id"] = envelope.kek_id
    packed = base64.urlsafe_b64encode(json.dumps(body, separators=(",", ":")).encode())
    return SEALED_PREFIX + packed.decode()


def open_text(stored: str | None, *, context: str) -> str | None:
    if stored is None:
        return None
    if not is_sealed(stored):
        return stored
    return unseal(_unpacked(stored), context=context)


def sealed_text_kek(stored: str | None) -> int | None:
    """The key a value is labelled with, or None when it is not sealed at all."""
    return _unpacked(str(stored)).kek_id if is_sealed(stored) else None


def rewrap_text(stored: str, *, context: str, ring: KekRing) -> str:
    """A sealed value under the active key, the secret itself never opened (`envelope.rewrap`)."""
    return pack(rewrap(_unpacked(stored), context=context, ring=ring))


def _unpacked(stored: str) -> Envelope:
    body = json.loads(base64.urlsafe_b64decode(stored[len(SEALED_PREFIX) :]))
    return Envelope(
        ciphertext=base64.b64decode(body["ciphertext"]),
        nonce=base64.b64decode(body["nonce"]),
        dek_wrapped=base64.b64decode(body["dek_wrapped"]),
        dek_nonce=base64.b64decode(body["dek_nonce"]),
        kek_id=int(body["kek_id"]),
    )


__all__ = [
    "SEALED_PREFIX",
    "is_sealed",
    "open_text",
    "pack",
    "rewrap_text",
    "seal_text",
    "sealed_text_kek",
]
