"""An owner who corrects a price or an opening hour in Business details is heard on calls.

The first run pins what the owner's description states, and agents are told those facts win over
everything else they know. A correction saved in Business details alone left "Consultation 300."
standing above "Consultation, 400 rupees", and every caller went on hearing the old price."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from apps.api.teach.pinned import list_pinned, pin_pairs, spliced_body
from apps.api.teach.pinned_after_profile import states_old_hours, with_new_price
from apps.api.tenancy.business_profile import DayHours, ServiceItem, hours_rows
from apps.api.tenancy.profile_service import ProfilePatch, save_profile
from tests.first_run_test import _tenant

SAID = (
    "Consultation 300.",
    "Cleaning 800, root canal 3500 to 6000.",
    "Morning 10 to 1 and evening 5 to 9, Sunday closed.",
    "We are behind the Mango shop.",
)
TWICE = {"opens": "10:00", "shut_from": "13:00", "opens_again": "17:00", "closes": "21:00"}
WEEK = ("mon", "tue", "wed", "thu", "fri", "sat")


def _hours(**changed: str) -> list[DayHours]:
    return hours_rows({**dict.fromkeys(WEEK, TWICE | changed), "sun": None})


def _services(**price: str | None) -> list[ServiceItem]:
    return [ServiceItem(name=name.replace("_", " "), price_inr=p) for name, p in price.items()]


async def _clinic() -> UUID:
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        await pin_pairs(
            session, tenant_id=tenant_id, pairs=[("", said) for said in SAID], created_by=None
        )
    await _save(
        tenant_id,
        hours=_hours(),
        services=_services(Consultation="300", Cleaning="800", Scaling="700"),
    )
    return tenant_id


async def _save(tenant_id: UUID, **sections: Any) -> None:
    async with tenant_session(tenant_id) as session:
        await save_profile(
            session, tenant_id=tenant_id, patch=ProfilePatch(**sections), user_id=None
        )


async def _pinned(tenant_id: UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        return [fact.answer for fact in await list_pinned(session)]


async def test_a_price_corrected_in_business_details_is_the_only_one_a_caller_hears() -> None:
    tenant_id = await _clinic()
    assert await _pinned(tenant_id) == list(SAID)
    await _save(tenant_id, services=_services(Consultation="400", Cleaning="1000", Scaling="700"))
    async with tenant_session(tenant_id) as session:
        body = await spliced_body(session, "Answer the phone.")
    assert "Consultation 400." in body and "Cleaning 1000, root canal 3500 to 6000." in body
    assert "300." not in body and "800" not in body


async def test_new_opening_hours_take_the_old_ones_off_every_agent() -> None:
    tenant_id = await _clinic()
    await _save(tenant_id, hours=_hours(closes="20:00"))
    assert await _pinned(tenant_id) == [SAID[0], SAID[1], SAID[3]]


async def test_a_save_that_changes_neither_leaves_every_fact_as_the_owner_wrote_it() -> None:
    tenant_id = await _clinic()
    await _save(tenant_id, services=_services(Consultation="300", Cleaning="800", Scaling="900"))
    await _save(tenant_id, hours=_hours())
    assert await _pinned(tenant_id) == list(SAID)


@pytest.mark.parametrize(
    ("said", "service", "was", "now", "stands"),
    [
        ("Root canal 3,500 onwards", "Root canal", "3500", "4000", "Root canal 4000 onwards"),
        ("రూట్ కెనాల్ 3500", "రూట్ కెనాల్ (Root canal)", "3500.00", "4000", "రూట్ కెనాల్ 4000"),
        ("Cleaning 800, filling 800", "Filling", "800", "900", "Cleaning 800, filling 900"),
        # Another service's price, a longer number and a part of a phone number are not this price.
        ("Filling 800", "Cleaning", "800", "900", "Filling 800"),
        ("Cleaning 8000", "Cleaning", "800", "900", "Cleaning 8000"),
        ("Cleaning 800.50", "Cleaning", "800", "900", "Cleaning 800.50"),
        # A price taken away is not said any more, and what stood beside it is.
        ("Cleaning 800, filling 900", "Cleaning", "800", None, "filling 900"),
        ("Filling 900, cleaning 800", "Cleaning", "800", None, "Filling 900"),
        ("Cleaning 800.", "Cleaning", "800", None, ""),
    ],
)
def test_only_that_price_of_that_service_is_put_right(
    said: str, service: str, was: str, now: str | None, stands: str
) -> None:
    assert with_new_price(said, service, was, now) == stands


def test_hours_of_something_else_and_hours_never_given_are_left() -> None:
    was: dict[str, Any] = {**dict.fromkeys(WEEK, TWICE), "sun": None}
    later = {**was, "mon": {"opens": "10:00", "closes": "20:00"}}
    assert states_old_hours("Open 10 to 1 and 5 to 9.", was, later)
    assert not states_old_hours("The lab is open 7 to 9.", was, later)
    assert not states_old_hours("Open 10 to 1.", {}, later)
    assert not states_old_hours("Open 10 to 1.", was, was)
    open_sunday = {**was, "sun": {"opens": "10:00", "closes": "13:00"}}
    assert states_old_hours("Closed on Sunday.", was, open_sunday)
    assert not states_old_hours("Closed on Monday.", was, open_sunday)
