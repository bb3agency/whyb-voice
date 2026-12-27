"""A price or an opening hour the owner corrects in Business details is corrected in the pinned
facts too.

The first run pins what the owner's own description states ("Consultation 300.", "Morning 10 to
1 and evening 5 to 9"), and an owner may pin such a fact by hand. Agents are told that the pinned
facts win over everything else they know, so a price put right in Business details alone was saved,
shown as saved, and never said: every caller went on hearing the old one.

Only a fact that says exactly what was changed is touched: the old price in the same clause as
that service's name, or the old opening hours. A figure that never matched Business details is
the owner's own and is left.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.owner_words import stated_windows
from apps.api.teach.pinned import list_pinned, lock_facts, request_recompile
from apps.api.tenancy.business_profile import Profile, ServiceItem

#: A comma inside a number joins it; any other ends a clause.
_CLAUSE: Final = re.compile(r"((?<!\d),|,(?!\d)|[;\n])")
_DAY_NAMES: Final = {
    "mon": "monday",
    "tue": "tuesday",
    "wed": "wednesday",
    "thu": "thursday",
    "fri": "friday",
    "sat": "saturday",
    "sun": "sunday",
}
_SHUT: Final = re.compile(r"\b(?:closed|shut|holiday|leave|off)\b", re.I)
#: The two halves of the clock read alike: an owner writes "5 to 9" for the evening.
_HALF_DAY: Final = 12 * 60


def _names(service: str) -> list[str]:
    """What a service is called: "రూట్ కెనాల్ (Root canal)" is named by either part too."""
    inside = re.findall(r"\(([^()]+)\)", service)
    outside = re.sub(r"\([^()]*\)", " ", service)
    names = (" ".join(name.split()).casefold() for name in (service, outside, *inside))
    return list(dict.fromkeys(name for name in names if len(name) >= 3))


def _figure(price: str) -> re.Pattern[str]:
    """`price` as people write it: "1500", "1,500", "1500.00"."""
    whole, _, paise = price.partition(".")
    tail = r"(?:\.0{1,2})?" if not paise.strip("0") else re.escape(f".{paise}")
    return re.compile(rf"(?<![\d.,]){',?'.join(whole)}{tail}(?!\d|[.,]\d)")


def with_new_price(said: str, service: str, was: str, now: str | None) -> str:
    """`said` with this service's old price put right, or its clause gone when the business no
    longer gives a price for it. Unchanged when it does not state that price of that service."""
    figure, names = _figure(was), _names(service)
    parts = _CLAUSE.split(said)
    for at in range(0, len(parts), 2):
        clause = parts[at]
        if not figure.search(clause) or not any(name in clause.casefold() for name in names):
            continue
        if now is not None:
            parts[at] = figure.sub(now, clause)
        else:
            parts[at] = ""
            joint = at + 1 if at + 1 < len(parts) else at - 1
            if joint >= 0:
                parts[joint] = ""
    return "".join(parts).strip() if parts != _CLAUSE.split(said) else said


def _day_windows(hours: Mapping[str, Any]) -> set[tuple[int, int]]:
    out: set[tuple[int, int]] = set()
    for day in hours.values():
        if not day:
            continue
        ends = [day["opens"], day.get("shut_from"), day.get("opens_again"), day["closes"]]
        times = [int(t[:2]) * 60 + int(t[3:5]) for t in ends if t]
        for opens, closes in zip(times[::2], times[1::2], strict=True):
            out.add((opens % _HALF_DAY, closes % _HALF_DAY))
    return out


def states_old_hours(said: str, was: Mapping[str, Any], now: Mapping[str, Any]) -> bool:
    """Whether `said` gives the opening hours as they were before the owner changed them."""
    if not was or was == now:
        return False
    stated = {(a.hour * 60 + a.minute, b.hour * 60 + b.minute) for a, b in stated_windows(said)}
    halves = {(a % _HALF_DAY, b % _HALF_DAY) for a, b in stated}
    if halves and halves <= _day_windows(was):
        return True
    opened = [name for day, name in _DAY_NAMES.items() if not was.get(day) and now.get(day)]
    return bool(_SHUT.search(said)) and any(name in said.casefold() for name in opened)


def _corrected(
    said: str, prices: Sequence[tuple[str, str, str | None]], was: Profile, now: Profile
) -> str:
    """The fact as it stands after the save; "" when nothing of it is true any more."""
    if states_old_hours(said, was.hours, now.hours):
        return ""
    for service, old, new in prices:
        said = with_new_price(said, service, old, new)
    return said


def _changed_prices(
    was: Sequence[ServiceItem], now: Sequence[ServiceItem]
) -> list[tuple[str, str, str | None]]:
    held = {item.name.casefold(): item.price_inr for item in now}
    return [
        (item.name, item.price_inr, held.get(item.name.casefold()))
        for item in was
        if item.price_inr is not None and held.get(item.name.casefold()) != item.price_inr
    ]


async def follow_profile(
    session: AsyncSession, *, tenant_id: UUID, was: Profile, now: Profile
) -> int:
    """Put right or take off each pinned fact this save made untrue; answers how many. The
    caller holds the tenant's knowledge lock, taken before this one as every save does."""
    prices = _changed_prices(was.services, now.services)
    if not prices and was.hours == now.hours:
        return 0
    await lock_facts(session, tenant_id)
    touched = 0
    for fact in await list_pinned(session):
        said = _corrected(fact.answer, prices, was, now)
        if said == fact.answer:
            continue
        await session.execute(
            text(
                "UPDATE kb_facts SET text = coalesce(:said, text), "
                "removed_at = CASE WHEN CAST(:said AS text) IS NULL THEN now() END, "
                "updated_at = now() WHERE id = :id"
            ),
            {"id": fact.id, "said": said or None},
        )
        touched += 1
    if touched:
        await request_recompile(session, tenant_id=tenant_id)
    return touched


__all__ = ["follow_profile", "states_old_hours", "with_new_price"]
