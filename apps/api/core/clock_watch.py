"""Whether the server's own clock is right, judged by the hour outside services name.

Every process here, the database included, reads one server's clock, so they agree with each other
however wrong it is: campaigns call at an hour the law forbids, sign-in codes are expired as they
are sent, and requests to storage and payments are refused for their date. An answer over HTTP
names its moment in `Date` (RFC 9110 §6.6.1), so the vendors we ask all day tell us the time.
"""

from __future__ import annotations

import time
from datetime import UTC
from email.utils import parsedate_to_datetime
from typing import Final

from apps.api.core.alerting import alert, resolve_alert

ALARM: Final = "server_clock_wrong"
#: Far over the seconds an answer is under way, and under what expires a code or a signature.
WRONG_FROM_S: Final = 120.0
#: Answers in a row, so that no single one, from a cache or a server that is itself wrong, tells it.
SURE_AFTER: Final = 3

_wrong_in_a_row = 0
_told = False


def note_answered_at(said: str | None, *, by: str) -> None:
    """`said`: the answer's `Date`. Never raises: the answer itself is what its caller wants."""
    global _wrong_in_a_row, _told
    if not said:
        return
    try:
        named = parsedate_to_datetime(said)
    except (ValueError, TypeError, IndexError):
        return
    ahead = time.time() - named.replace(tzinfo=named.tzinfo or UTC).timestamp()
    if abs(ahead) < WRONG_FROM_S:
        _wrong_in_a_row = 0
        if _told:
            _told = False
            resolve_alert("WORKER_STALL", ALARM)
        return
    _wrong_in_a_row += 1
    if _wrong_in_a_row < SURE_AFTER:
        return
    _told = True
    alert(
        "WORKER_STALL",
        ALARM,
        detail=f"This server's clock is {abs(ahead) / 60:.0f} minutes "
        f"{'ahead of' if ahead > 0 else 'behind'} the outside services it asks (last {by}). "
        "Calling hours, sign-in codes and every date go by it",
    )


__all__ = ["ALARM", "SURE_AFTER", "WRONG_FROM_S", "note_answered_at"]
