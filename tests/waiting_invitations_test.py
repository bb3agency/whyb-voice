"""Somebody invited to a business signs up on the website instead of opening the emailed link.

The set-up page asks `GET /v1/auth/client/invitations` and offers to join, so they do not make a
second, empty business (`authn/waiting_invitations.py`).
"""

from __future__ import annotations

from uuid import UUID

import pytest
from apps.api.core.settings import get_settings
from apps.api.db.session import credential_session, invited_address_session, untenanted_session
from apps.api.db.session import tenant_session as in_tenant
from apps.api.tenancy import closure
from httpx import AsyncClient
from sqlalchemy import text
from tests.first_day_walk_test import (
    PASSWORD,
    _address,
    _browser,
    _mailed,
    _ok,
    _refused,
    _sets_up_a_business,
    _signs_up,
)
from tests.first_day_walk_test import made as made

WAITING = "/v1/auth/client/invitations"


@pytest.fixture(autouse=True)
def _sign_up_is_open(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "self_serve_signup_enabled", True)


async def _waiting(browser: AsyncClient) -> list[dict[str, str]]:
    return list(_ok(await browser.get(WAITING))["invitations"])


async def test_an_invited_person_who_signs_up_is_told_and_joins_in_one_press(
    made: list[UUID],
) -> None:
    owner_email, invited = _address("owner"), _address("colleague")
    async with _browser() as owner, _browser() as colleague, _browser() as stranger:
        await _signs_up(owner, owner_email)
        shop = await _sets_up_a_business(owner, owner_email, made)
        sent = {"email": invited.upper(), "role": "staff"}
        _ok(await owner.post("/v1/invitations", json=sent), 201)
        link = (await _mailed(invited))[-1]["secret"]

        await _signs_up(colleague, invited)
        (one,) = await _waiting(colleague)
        async with in_tenant(shop.tenant_id) as session:
            name = await session.scalar(text("SELECT name FROM organizations"))
        assert (one["business"], one["role"], one["invited_by"]) == (name, "staff", "Asha")

        # Nobody else is told, and an id seen elsewhere joins nobody.
        await _signs_up(stranger, _address("stranger"))
        assert await _waiting(stranger) == []
        _refused(await stranger.post(f"{WAITING}/{one['id']}/join"), "invitation_invalid")
        async with _browser() as nobody:
            assert (await nobody.get(WAITING)).status_code == 401

        joined = _ok(await colleague.post(f"{WAITING}/{one['id']}/join"))
        assert joined == {"slug": shop.slug, "role": "staff"}
        me = _ok(await colleague.get("/v1/me", headers={"X-Org-Slug": shop.slug}))
        assert me["organization"]["slug"] == shop.slug

        # Used up: not offered again, and the link in the email is spent.
        assert await _waiting(colleague) == []
        _refused(await colleague.post(f"{WAITING}/{one['id']}/join"), "invitation_invalid")
        _refused(
            await colleague.post(
                "/v1/auth/client/invitations/accept", json={"token": link, "password": PASSWORD}
            ),
            "invitation_invalid",
        )


async def test_a_closed_business_and_an_unproved_address_offer_nothing(made: list[UUID]) -> None:
    owner_email, invited = _address("owner"), _address("colleague")
    async with _browser() as owner, _browser() as colleague:
        await _signs_up(owner, owner_email)
        shop = await _sets_up_a_business(owner, owner_email, made)
        _ok(await owner.post("/v1/invitations", json={"email": invited, "role": "staff"}), 201)
        await _signs_up(colleague, invited)
        (one,) = await _waiting(colleague)

        # Typing an address proves nothing about it (D-185).
        async with untenanted_session() as session:
            await session.execute(
                text("UPDATE users SET email_verified_at = NULL WHERE lower(email) = lower(:e)"),
                {"e": invited},
            )
        assert await _waiting(colleague) == []
        _refused(await colleague.post(f"{WAITING}/{one['id']}/join"), "invitation_invalid")
        async with untenanted_session() as session:
            await session.execute(
                text("UPDATE users SET email_verified_at = now() WHERE lower(email) = lower(:e)"),
                {"e": invited},
            )

        async with in_tenant(shop.tenant_id) as session:
            await closure.close_account(
                session, tenant_id=shop.tenant_id, reason="closed", closed_by=None
            )
        assert await _waiting(colleague) == []
        _refused(await colleague.post(f"{WAITING}/{one['id']}/join"), "account_closed")


async def test_the_session_reads_one_address_and_writes_nothing(made: list[UUID]) -> None:
    owner_email, invited = _address("owner"), _address("colleague")
    async with _browser() as owner:
        await _signs_up(owner, owner_email)
        await _sets_up_a_business(owner, owner_email, made)
        for email in (invited, _address("other")):
            _ok(await owner.post("/v1/invitations", json={"email": email, "role": "staff"}), 201)
    async with invited_address_session(f" {invited.upper()} ") as session:
        seen = (await session.execute(text("SELECT email FROM invitations"))).scalars().all()
        assert seen == [invited]
        burned = await session.execute(text("UPDATE invitations SET used_at = now() RETURNING id"))
        assert burned.all() == []
    for empty in (invited_address_session(""), untenanted_session(), credential_session()):
        async with empty as session:
            assert (await session.scalar(text("SELECT count(*) FROM invitations"))) == 0
