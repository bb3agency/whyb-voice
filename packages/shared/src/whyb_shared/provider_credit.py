"""Is a provider refusing us because our account there has no credit left, or for our key?

That lasts until somebody pays, so nothing is asked again; too many requests passes by itself. The
status does not always tell them apart:

* Gemini: 402 `RESOURCE_EXHAUSTED`, "Your Prepay credit balance is depleted" (aistudio.google.com/
  docs/api-errors, read 20 Dec 2026). Before September 2026 the same refusal came as a 429, with the
  words below (discuss.ai.google.dev/t/169541). Too many requests is a 429 without them.
* Sarvam: 402 `insufficient_quota_error`; a 429 `seat_budget_exhausted_error` does not pass either
  (docs.sarvam.ai/api/getting-started/errors-troubleshooting, read 20 Dec 2026).
* Cartesia: `quota_exceeded`; its page names no status (docs.cartesia.ai/use-the-api/api-errors,
  read 20 Dec 2026).
"""

from __future__ import annotations

from typing import Final

PAYMENT_REQUIRED: Final = 402

#: A refusal that may come under a status shared with others, by the provider's own word for it.
_SAYS_NO_CREDIT: Final = (
    "prepayment credits are depleted",
    "prepay credit balance is depleted",
    "insufficient_quota_error",
    "seat_budget_exhausted_error",
    "quota_exceeded",
)
#: Statuses such a word is believed under.
_SHARED_STATUSES: Final = frozenset({400, 403, 429})


def out_of_credit(status: int | None, said: str = "") -> bool:
    """`said` is the provider's answer as it came. It is read here and never kept or logged."""
    if status == PAYMENT_REQUIRED:
        return True
    if status is not None and status not in _SHARED_STATUSES:
        return False
    words = said.lower()
    return any(word in words for word in _SAYS_NO_CREDIT)


#: Google answers a wrong or expired key 400, and 400 also for a wrong request.
_SAYS_BAD_KEY: Final = (
    "api_key_invalid",
    "api key not valid",
    "api key expired",
    "invalid_api_key",
)


def refuses_our_key(status: int | None, said: str = "") -> bool:
    """`said` as in `out_of_credit`. Such a refusal says nothing about what was asked."""
    if status in (401, 403):
        return True
    words = said.lower()
    return status == 400 and any(word in words for word in _SAYS_BAD_KEY)


__all__ = ["PAYMENT_REQUIRED", "out_of_credit", "refuses_our_key"]
