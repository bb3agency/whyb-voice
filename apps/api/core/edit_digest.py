"""A whole value replaced by one save, and the digest that stops two editors losing each
other's work.

A screen reads the value with its digest and sends the digest back with the save. A save of
a value that moved in between is refused (409), so the last one cannot win unseen.
"""

from __future__ import annotations

import hashlib
import json

from apps.api.core.errors import ProblemError


def digest_of(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def assert_not_changed(
    held: object, wanted: object, expected_digest: str | None, *, code: str, detail: str
) -> None:
    """Refuse a save over a value that moved since the editor read it. Call it under the lock
    the write takes. Without a digest (an older client) nothing is compared.

    A value that already holds exactly what is sent loses nobody's change, and it is what a
    retry after a lost answer sends, so that is let through."""
    if expected_digest is None or digest_of(held) in (expected_digest, digest_of(wanted)):
        return
    raise ProblemError.conflict(
        code, detail, remediation="Load the latest, then save your change again."
    )


__all__ = ["assert_not_changed", "digest_of"]
