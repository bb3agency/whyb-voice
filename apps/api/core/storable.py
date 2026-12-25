"""Text and numbers from outside, without what Postgres refuses to store."""

from __future__ import annotations

import math
import re
from typing import Any, Final

#: NUL, and half of a surrogate pair: an emoji a sender cut in two when it shortened a text.
_UNSTORABLE: Final = re.compile("[\x00\ud800-\udfff]")


def storable(value: Any) -> Any:
    """`value` without what Postgres stores in no text or jsonb, however deep: `_UNSTORABLE`
    characters and the numbers NaN and Infinity, which Python's JSON reader accepts. One of
    them fails the write of the whole delivery, answer or call, on every retry."""
    if isinstance(value, str):
        return _UNSTORABLE.sub("", value)
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {storable(k): storable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [storable(v) for v in value]
    return value


__all__ = ["storable"]
