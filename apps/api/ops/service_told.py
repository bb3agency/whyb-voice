"""What an outside service sends us word of, unasked (D-1168).

A message is a hint: it can come late, twice or out of order. So the newest one for a service is
kept, by the time its sender put on it, and the service is then looked at again. It can make a
service worse by itself. It can never make one better: "the limit is gone" only has it read again,
and it is fine once that reading says so.

* Pipecat Cloud: `spend.threshold_reached` at 80 and 90 percent, `spend.limit_reached` after which
  new sessions are blocked, `spend.limit_cleared`, `service.suspended` and `service.resumed`
  (docs.pipecat.ai/pipecat-cloud/guides/webhook-events, read 20 Dec 2026). Nobody is told when the
  limit is raised, so a call it runs afterwards ends the warning too, and so does a new month, when
  the thresholds start again.
* Cloudflare: a usage notification says that a paid product passed the level set there
  (developers.cloudflare.com/notifications, read 20 Dec 2026).

What every company offers is in `docs/evidence/outside-balances-2026-12-20.md`.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal

#: `better`: it says the trouble is over, which a reading has to bear out.
ToldState = Literal["low", "very_low", "out", "better"]

PIPECAT_EVENTS: Final = (
    "service.resumed",
    "service.suspended",
    "spend.limit_cleared",
    "spend.limit_reached",
    "spend.threshold_reached",
)
_VERY_LOW_PERCENT: Final = 90
#: A usage level passed is worth a week's notice: Cloudflare may say nothing when it is over.
_USAGE_TOLD_FOR: Final = timedelta(days=7)
_SUSPENDED: Final = "It has stopped our call service over payment"
_ALERT_ENDED: Final = "ALERT_STATE_EVENT_END"


@dataclass(frozen=True, slots=True)
class Told:
    service: str
    state: ToldState
    #: When its sender says it happened, ISO.
    at: str
    text: str

    def when(self) -> datetime:
        return datetime.fromisoformat(self.at)

    def kept(self) -> dict[str, str]:
        return asdict(self)


def told_from(kept: Any) -> Told | None:
    """None for nothing kept, or for something this release does not read."""
    try:
        told = Told(**kept)
        told.when()
    except (TypeError, ValueError):
        return None
    return told


def _stamp(said: Any) -> str | None:
    try:
        at = (
            datetime.fromtimestamp(said, UTC)
            if isinstance(said, int)
            else datetime.fromisoformat(str(said))
        )
    except (ValueError, OverflowError, OSError):
        return None
    return (at if at.tzinfo else at.replace(tzinfo=UTC)).isoformat()


def from_pipecat(event: Mapping[str, Any]) -> Told | None:
    """None for an event that says nothing about money or service, or that is not in their shape."""
    kind, data, at = event.get("event_type"), event.get("data"), _stamp(event.get("created_at"))
    if kind not in PIPECAT_EVENTS or not isinstance(data, dict) or at is None:
        return None
    if kind == "spend.threshold_reached":
        percent = data.get("percent")
        if not isinstance(percent, int):
            return None
        state: ToldState = "very_low" if percent >= _VERY_LOW_PERCENT else "low"
        return Told("pipecat_cloud", state, at, f"{percent}% of its spend limit is used")
    if kind == "spend.limit_reached":
        text = "Its spend limit is reached, so it starts no new call"
        return Told("pipecat_cloud", "out", at, text)
    if kind == "service.suspended":
        return Told("pipecat_cloud", "out", at, _SUSPENDED)
    return Told("pipecat_cloud", "better", at, "")


def from_cloudflare(event: Mapping[str, Any]) -> Told | None:
    """`alert_type` may be missing, and Cloudflare's own test message carries none, so only a
    billing one counts."""
    kind, at = str(event.get("alert_type") or ""), _stamp(event.get("ts"))
    if "billing" not in kind or at is None:
        return None
    if event.get("alert_event") == _ALERT_ENDED:
        return Told("cloudflare", "better", at, "")
    return Told("cloudflare", "low", at, "A paid product passed the usage level you set")


def still_holds(
    told: Told, *, now: datetime, worked: datetime | None, typed: datetime | None
) -> bool:
    """Is what we were told still the last word? Not once the service has worked for us since, once
    somebody typed what they found there, or once its own count has started again."""
    if told.state == "better":
        return False
    at = told.when()
    if typed is not None and typed > at:
        return False
    if told.service == "cloudflare":
        return now - at < _USAGE_TOLD_FOR
    if told.state == "out" and worked is not None and worked > at:
        return False
    if told.text == _SUSPENDED:
        # The account is suspended, not a month's limit used: `service.resumed` ends it, sent for
        # every suspension (own-loop-findings/2026-12-11/pipecat-docs/pipecat-cloud/guides/
        # webhook-events.md:155).
        return True
    # Their month, counted in UTC: not a client's billing month (`plans.ist_billing_month`).
    then, today = at.astimezone(UTC), now.astimezone(UTC)
    return (then.year, then.month) == (today.year, today.month)


__all__ = [
    "PIPECAT_EVENTS",
    "Told",
    "ToldState",
    "from_cloudflare",
    "from_pipecat",
    "still_holds",
    "told_from",
]
