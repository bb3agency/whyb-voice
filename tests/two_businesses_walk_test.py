"""One person with two businesses, walked through the real routes with a browser's cookie: two
tabs, a role changed while signed in, an old invitation, one business closed under them, and
coming back. After every step, what each tab may open is asserted.
"""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.billing.trials import read_trial
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.tenancy import closure
from sqlalchemy import text
from tests.first_day_walk_test import (
    PASSWORD,
    Owner,
    _address,
    _browser,
    _mailed,
    _ok,
    _refused,
    _sets_up_a_business,
    _signs_up,
)
from tests.first_day_walk_test import made as made


@pytest.fixture(autouse=True)
def _sign_up_is_open(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "self_serve_signup_enabled", True)


async def _enters_code(browser: httpx.AsyncClient, email: str, action: str) -> None:
    _ok(await browser.post("/v1/auth/client/step-up"), 202)
    code = (await _mailed(email))[-1]
    assert code["kind"] == "otp_step_up"
    _ok(
        await browser.post(
            "/v1/auth/client/step-up/verify", json={"code": code["secret"], "action": action}
        )
    )


async def _opens(browser: httpx.AsyncClient, business: Owner) -> httpx.Response:
    return await browser.get("/v1/me", headers={"X-Org-Slug": business.slug})


async def _mine(browser: httpx.AsyncClient) -> dict[str, str]:
    read = _ok(await browser.get("/v1/auth/client/accounts"))
    return {row["slug"]: row["role"] for row in read["accounts"]}


async def _name(business: Owner) -> str:
    async with tenant_session(business.tenant_id) as session:
        return str(await session.scalar(text("SELECT name FROM organizations")))


async def test_one_person_two_businesses_one_of_them_closes(made: list[UUID]) -> None:
    email, partner_email = _address("owner"), _address("partner")
    async with _browser() as browser, _browser() as partner:
        await _signs_up(browser, email)
        shop = await _sets_up_a_business(browser, email, made)
        farm = await _sets_up_a_business(browser, email, made)
        assert await _mine(browser) == {shop.slug: "owner", farm.slug: "owner"}
        del browser.headers["X-Org-Slug"]
        _refused(await browser.get("/v1/me"), "org_required")

        # A partner joins the shop as an owner, from the emailed link.
        in_shop = {"X-Org-Slug": shop.slug}
        invite = {"email": partner_email, "role": "owner"}
        action = f"invite_owner:{shop.slug}:{partner_email}"
        _refused(
            await browser.post(
                "/v1/invitations", json=invite, headers={**in_shop, "X-Confirm-Action": action}
            ),
            "reauthentication_required",
        )
        await _enters_code(browser, email, action)
        # The code was for the shop: the same words at the farm are another act.
        elsewhere = f"invite_owner:{farm.slug}:{partner_email}"
        _refused(
            await browser.post(
                "/v1/invitations",
                json=invite,
                headers={"X-Org-Slug": farm.slug, "X-Confirm-Action": elsewhere},
            ),
            "reauthentication_required",
        )
        _ok(
            await browser.post(
                "/v1/invitations", json=invite, headers={**in_shop, "X-Confirm-Action": action}
            ),
            201,
        )
        link = (await _mailed(partner_email))[-1]["secret"]
        _ok(
            await partner.post(
                "/v1/auth/client/invitations/accept", json={"token": link, "password": PASSWORD}
            )
        )
        me = _ok(await _opens(browser, shop))
        partner_id = _ok(await _opens(partner, shop))["user_id"]

        # Made staff by the partner while signed in: the open tab loses the owner's acts at the
        # very next press, and keeps them at the farm.
        _ok(
            await partner.patch(
                f"/v1/members/{me['user_id']}",
                json={"role": "staff", "expected_role": "owner"},
                headers=in_shop,
            )
        )
        assert _ok(await _opens(browser, shop))["role"] == "staff"
        assert await _mine(browser) == {shop.slug: "staff", farm.slug: "owner"}
        assert (
            await browser.delete(f"/v1/members/{partner_id}", headers=in_shop)
        ).status_code == 403
        assert (await browser.get("/v1/account-closure", headers=in_shop)).status_code == 403
        assert (
            await browser.get("/v1/account-closure", headers={"X-Org-Slug": farm.slug})
        ).status_code == 200

        # A colleague was invited to the shop, and has not answered when it closes.
        staff_email = _address("staff")
        _ok(
            await partner.post(
                "/v1/invitations", json={"email": staff_email, "role": "staff"}, headers=in_shop
            ),
            201,
        )
        old_link = (await _mailed(staff_email))[-1]["secret"]
        close = f"close_own_account:{shop.slug}"
        await _enters_code(partner, partner_email, close)
        _ok(
            await partner.post(
                "/v1/account-closure",
                json={"typed_name": await _name(shop)},
                headers={**in_shop, "X-Confirm-Action": close},
            )
        )

        # Both are still signed in; the shop is shut to them, and only the shop.
        _refused(await _opens(browser, shop), "account_closed")
        assert await _mine(browser) == {farm.slug: "owner"}
        assert _ok(await browser.get("/v1/me"))["organization"]["slug"] == farm.slug
        _refused(await partner.get("/v1/me"), "account_closed")
        assert _ok(await partner.get("/v1/auth/client/session/status")) == {
            "signed_in": True,
            "has_business": False,
        }
        async with _browser() as staff:
            late = _refused(
                await staff.post(
                    "/v1/auth/client/invitations/accept",
                    json={"token": old_link, "password": PASSWORD},
                ),
                "account_closed",
            )
            assert "person who invited you" in late["remediation"]

        # The partner starts again with the same login, and gets an account of their own.
        fresh = await _sets_up_a_business(partner, partner_email, made)
        assert await _mine(partner) == {fresh.slug: "owner"}

        # Opened again: both are back where they were, and the invitation works.
        async with tenant_session(shop.tenant_id) as session:
            await closure.restore_account(session, tenant_id=shop.tenant_id)
        assert await _mine(browser) == {shop.slug: "staff", farm.slug: "owner"}
        assert await _mine(partner) == {shop.slug: "owner", fresh.slug: "owner"}
        async with _browser() as staff:
            joined = _ok(
                await staff.post(
                    "/v1/auth/client/invitations/accept",
                    json={"token": old_link, "password": PASSWORD},
                )
            )
            assert (joined["slug"], joined["role"]) == (shop.slug, "staff")

    for business in (shop, farm, fresh):
        async with tenant_session(business.tenant_id) as session:
            trial = await read_trial(session, tenant_id=business.tenant_id)
        assert trial is not None
        # The farm is the second business of one login, which has one free trial (D-1295).
        assert trial.status == ("stopped" if business is farm else "active"), business.slug


async def _form(browser: httpx.AsyncClient) -> bool:
    """What the sign-up form learns of the trial while the address is typed."""
    read = await browser.post("/v1/auth/signup/slug-availability", json={"slug": "any-name-at-all"})
    return bool(_ok(read)["free_trial"])


async def _trial_of(browser: httpx.AsyncClient, business: Owner) -> dict[str, Any]:
    wallet = await browser.get("/v1/billing/wallet", headers={"X-Org-Slug": business.slug})
    return dict(_ok(wallet)["trial"])


async def test_one_login_has_one_free_trial(made: list[UUID]) -> None:
    email = _address("branches")
    async with _browser() as browser:
        await _signs_up(browser, email)
        assert await _form(browser) is True
        first = await _sets_up_a_business(browser, email, made)
        assert await _form(browser) is False
        second = await _sets_up_a_business(browser, email, made)
        one, two = await _trial_of(browser, first), await _trial_of(browser, second)
    assert (one["active"], one["used_before"]) == (True, False)
    assert (two["active"], two["used_before"], two["status"]) == (False, True, "stopped")
    async with tenant_session(second.tenant_id) as session:
        held = await read_trial(session, tenant_id=second.tenant_id)
    # Without credit it is let go like any trial that ran out, so nothing is kept for ever.
    assert held is not None and held.erase_after is not None and held.ended_at is not None


async def test_two_sign_ups_at_once_share_one_trial(made: list[UUID]) -> None:
    email = _address("hurry")
    async with _browser() as browser:
        await _signs_up(browser, email)
        both = await asyncio.gather(
            _sets_up_a_business(browser, email, made), _sets_up_a_business(browser, email, made)
        )
        trials = [await _trial_of(browser, business) for business in both]
    assert sorted(trial["used_before"] for trial in trials) == [False, True]
