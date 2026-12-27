"""Earlier today, for a test whose money must fall in the month it runs in."""

from __future__ import annotations

from datetime import datetime, timedelta

from apps.api.billing.plans import ist_billing_month, ist_month_window


def minute_inside(now: datetime, *, back: int) -> timedelta:
    """A minute, or less just after a month began, so that `back` of them before `now` are still
    in the IST month of `now`. A test that took plain minutes failed in the first hour of every
    month."""
    begun = now - ist_month_window(ist_billing_month(now))[0]
    return min(timedelta(minutes=1), begun / (back + 1))


__all__ = ["minute_inside"]
