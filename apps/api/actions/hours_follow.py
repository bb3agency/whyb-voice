"""Booking hours copied from the business's opening hours follow them when the owner changes them.

A booking set-up starts from the opening hours in Business details and keeps a copy. When a clinic
that shut at eight began to shut at one, its agent told callers so and still booked them for six.
Only hours that are exactly the old opening hours move: any others are the owner's own choice.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any, Final

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import setups
from apps.api.actions.execution import booking_hours_text
from apps.api.actions.schema import BOOKING_DAYS, CalendarConfig
from apps.api.actions.settings import arguments, settings_of
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger

log = get_logger(__name__)

#: The sentence of the action's instructions that tells the agent the hours, as the set-up form
#: writes it (`jobs.hoursSentence`).
_SAID: Final = re.compile(r"Only offer and book times [^.]*\.")

Week = dict[str, dict[str, str]]


def _week(hours: Mapping[str, Any] | None) -> Week:
    return {
        day: {key: str(at) for key, at in window.items() if at}
        for day, window in (hours or {}).items()
        if window
    }


def _kept(config: Mapping[str, Any]) -> Week:
    """The hours an action keeps, whichever way it was saved."""
    if config.get("hours"):
        return _week(config["hours"])
    if not config.get("opens") or not config.get("closes"):
        return {}
    window = {"opens": str(config["opens"]), "closes": str(config["closes"])}
    days = config.get("open_days")
    return {
        day: window
        for number, day in enumerate(BOOKING_DAYS, start=1)
        if days is None or number in days
    }


async def follow_opening_hours(
    session: AsyncSession, *, was: Mapping[str, Any], now: Mapping[str, Any]
) -> int:
    """Give every booking set-up that kept `was` the week `now`. How many moved.

    The caller brings the live agents up to date (`profile_service.apply_to_agents`)."""
    old, new = _week(was), _week(now)
    if not old or not new or old == new:
        return 0
    moved = 0
    for setup in await setups.list_setups(session):
        if setup.kind != "calendar" or _kept(setup.config) != old:
            continue
        settings = settings_of(setup) | {
            "config.hours": new,
            "config.opens": None,
            "config.closes": None,
            "config.open_days": None,
        }
        values = arguments(settings, kind=setup.kind, name=setup.name)
        said = booking_hours_text(CalendarConfig.model_validate(values["config"]))
        values["description"] = _SAID.sub(
            f"Only offer and book times in these hours: {said}.", setup.description
        )
        try:
            await setups.save(session, setup_id=setup.id, leave_off=False, values=values)
        except ProblemError as refused:
            # Its connection may be gone; the opening hours are saved all the same.
            log.warning(
                "booking_hours_not_followed",
                extra={"setup_id": str(setup.id), "code": refused.code},
            )
            continue
        moved += 1
    return moved


__all__ = ["follow_opening_hours"]
