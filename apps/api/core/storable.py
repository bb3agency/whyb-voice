"""Text and numbers from outside, without what our stores and our answers cannot hold."""

from __future__ import annotations

import math
import re
from typing import Any, Final

#: NUL, and half of a surrogate pair: an emoji a sender cut in two when it shortened a text.
#: JSON allows both. Postgres stores neither, in `text` or in `jsonb`, and half a pair cannot be
#: written as UTF-8, so an answer that carries one cannot be sent either.
_UNSTORABLE: Final = re.compile("[\x00\ud800-\udfff]")


#: Lists and objects inside one another past this are dropped. Python reads JSON thousands of
#: levels deep and then cannot walk it.
_DEEPEST: Final = 100


def storable(value: Any, *, depth: int = 0) -> Any:
    """`value` without the characters above, however deep, and with None for NaN and Infinity,
    which Python's JSON reader accepts and `jsonb` refuses. A whole surrogate pair is one
    ordinary character once JSON is parsed, so an emoji is kept.

    For what cannot be sent back: a webhook, a client's own API, a model's answer. A signed-in
    person's request is refused instead, with the reason (`core/middleware._unstorable`)."""
    if isinstance(value, str):
        return _UNSTORABLE.sub("", value)
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict | list) and depth == _DEEPEST:
        return None
    if isinstance(value, dict):
        return {storable(k): storable(v, depth=depth + 1) for k, v in value.items()}
    if isinstance(value, list):
        return [storable(v, depth=depth + 1) for v in value]
    return value


__all__ = ["storable"]
