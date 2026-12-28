"""A client's sign-in unused on a phone lasts a weekend, on a computer a night (D-1303)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from apps.api.authn.sessions import (
    PHONE_IDLE,
    REALM_TIMEOUTS,
    issue_session,
    session_still_live,
    verify_session,
)
from apps.api.core.auth import asked_from_phone
from apps.api.db.session import credential_session
from starlette.requests import Request

ANDROID = "Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0.0.0 Mobile Safari/537.36"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
LAPTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36"
NIGHT = REALM_TIMEOUTS["client"].idle


async def _signed_in(realm: str = "client", *, at: datetime) -> str:
    async with credential_session() as session:
        issued = await issue_session(session, realm=realm, subject_id=uuid.uuid4(), now=at)
    return issued.token


async def _live(token: str, at: datetime, *, phone: bool, realm: str = "client") -> str:
    outcome = await verify_session(token=token, realm=realm, on_phone=phone, now=at)
    return outcome.refusal or "live"


async def test_a_phone_keeps_its_sign_in_over_a_weekend() -> None:
    start = datetime.now(UTC)
    token = await _signed_in(at=start)
    # Its first request, seconds after signing in, is enough.
    assert await _live(token, start + timedelta(seconds=5), phone=True) == "live"
    monday = start + PHONE_IDLE - timedelta(minutes=1)
    assert await session_still_live(token=token, realm="client", now=monday) is not None
    assert await _live(token, monday, phone=True) == "live"
    assert await _live(token, monday + PHONE_IDLE, phone=True) == "idle_expired"


async def test_a_computer_is_asked_again_after_a_night() -> None:
    start = datetime.now(UTC)
    token = await _signed_in(at=start)
    assert await _live(token, start + timedelta(minutes=5), phone=False) == "live"
    # Not even by a phone's name on the request: what it was given stands on its row.
    assert await _live(token, start + NIGHT + timedelta(minutes=6), phone=True) == "idle_expired"


async def test_fourteen_days_end_it_on_a_phone_too() -> None:
    start = datetime.now(UTC)
    token = await _signed_in(at=start)
    for day in range(0, 14, 2):
        assert await _live(token, start + timedelta(days=day, seconds=5), phone=True) == "live"
    assert await _live(token, start + timedelta(days=14), phone=True) == "absolute_expired"


async def test_an_operators_session_is_as_short_on_a_phone() -> None:
    start = datetime.now(UTC)
    token = await _signed_in("admin", at=start)
    assert await _live(token, start + timedelta(seconds=5), phone=True, realm="admin") == "live"
    later = start + timedelta(minutes=31)
    assert await _live(token, later, phone=True, realm="admin") == "idle_expired"


@pytest.mark.parametrize(
    ("headers", "phone"),
    [
        ({"user-agent": ANDROID}, True),
        ({"user-agent": IPHONE}, True),
        ({"user-agent": LAPTOP}, False),
        ({"user-agent": LAPTOP, "sec-ch-ua-mobile": "?1"}, True),
        ({"user-agent": ANDROID, "sec-ch-ua-mobile": "?0"}, False),
        ({}, False),
    ],
)
def test_which_requests_are_a_phones(headers: dict[str, str], phone: bool) -> None:
    raw = [(name.encode(), value.encode()) for name, value in headers.items()]
    assert asked_from_phone(Request({"type": "http", "headers": raw})) is phone
