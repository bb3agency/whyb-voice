"""A caller asking for THIS call to be ended: "cut the call", "hang up" (D-1172).

On the founder's call of 20 Dec 2026 his last words, "cut the call", were kept as "Asked to be
called back": they name a call, and nothing held the reading against them. Whoever says only this
has asked for no other call. The words are data (`call_words.json`, `ends_call.asks`), heard and
never spoken.
"""

from __future__ import annotations

import re
from typing import Final

from whyb_shared import call_words
from whyb_shared.call_moments import in_letters, leaving
from whyb_shared.spoken_guard import has_indic_letters
from whyb_shared.turn_checks import asks_our_call

_ENDS: Final = call_words.LivePattern(
    lambda: call_words.extend(call_words.say("ends_call.asks.english"), "ends_call.asks"),
    re.IGNORECASE,
)


def asks_to_end_call(said: str) -> bool:
    """English is read by this list alone: "I will hang up" ends the live call, and is no order."""
    return _ENDS.search(in_letters(said)) is not None or (
        has_indic_letters(said) and leaving(said, previous="", replies=0) == "hang_up"
    )


def asks_another_call(said: str) -> bool:
    """The caller asks us to ring them, in words that are not about ending this call: "cut it now,
    call me tomorrow" asks, "cut the call" does not."""
    return asks_our_call(_ENDS.sub(" ", in_letters(said)))


__all__ = ["asks_another_call", "asks_to_end_call"]
