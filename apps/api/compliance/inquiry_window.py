"""How long after somebody asked about the business they may be called about it.

One figure for every way of asking: a form, a portal's enquiry and a form linked to a campaign. The
law's seven days are the most it can be (`models.INQUIRY_CONSENT_WINDOW_DAYS`); the console's
setting only shortens it.
"""

from __future__ import annotations

from datetime import timedelta

from apps.api.compliance.models import INQUIRY_CONSENT_WINDOW_DAYS
from apps.api.core.settings import get_settings


def inquiry_window_days() -> int:
    return min(get_settings().inquiry_call_window_days, INQUIRY_CONSENT_WINDOW_DAYS)


def inquiry_window() -> timedelta:
    return timedelta(days=inquiry_window_days())


__all__ = ["inquiry_window", "inquiry_window_days"]
