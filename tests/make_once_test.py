"""A press repeated after a lost answer makes nothing new (`reliability/once.py`, D-1186).

Driven through the four routes, because the property is the route's: one key, one row, one audit
row, the first answer again.
"""

from __future__ import annotations

import asyncio
import secrets
import uuid
from typing import Any

import pytest
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.api.reliability.service import IDEMPOTENCY_KEY_MAX, require_idempotency_key
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests.campaign_controls_test import Account, _account, _campaign
from tests.outbound_consent_policy_test import _fresh_phone

pytestmark = pytest.mark.rls

DESK = "/v1/compliance/rights-requests"


async def _post(account: Account, path: str, body: dict[str, Any], key: str | None) -> Response:
    headers = dict(account.headers)
    if key is not None:
        headers["Idempotency-Key"] = key
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        return await http.post(path, headers=headers, json=body)


async def _count(account: Account, table: str) -> int:
    async with tenant_session(account.tenant_id) as session:
        return int((await session.execute(text(f"SELECT count(*) FROM {table}"))).scalar_one())


async def _audited(account: Account, action: str) -> int:
    async with untenanted_session() as session:
        return int(
            (
                await session.execute(
                    text("SELECT count(*) FROM audit_log WHERE tenant_id = :t AND action = :a"),
                    {"t": account.tenant_id, "a": action},
                )
            ).scalar_one()
        )


def _new_campaign(account: Account, name: str = "Diwali list") -> dict[str, Any]:
    return {"agent_id": str(account.agent_id), "name": name, "classification": "service"}


async def test_a_key_too_long_to_keep_is_refused_and_nothing_is_made() -> None:
    """Random, because Postgres compresses a repeated letter back to a size it can hold."""
    account = await _account()
    longest = secrets.token_hex(IDEMPOTENCY_KEY_MAX)[:IDEMPOTENCY_KEY_MAX]
    refused = await _post(account, "/v1/campaigns", _new_campaign(account), secrets.token_hex(6000))
    assert refused.status_code == 400, refused.text
    assert refused.json()["type"].endswith("/idempotency_key_too_long")
    assert str(IDEMPOTENCY_KEY_MAX) in refused.json()["remediation"]
    assert await _count(account, "campaigns") == 0
    over = await _post(account, "/v1/campaigns", _new_campaign(account), f"{longest}0")
    assert over.status_code == 400
    taken = await _post(account, "/v1/campaigns", _new_campaign(account), longest)
    assert taken.status_code == 201, taken.text


def test_a_key_a_route_requires_has_the_same_limit() -> None:
    ask = {"title": "A call needs a key", "detail": "A repeat rings twice."}
    longest = "k" * IDEMPOTENCY_KEY_MAX
    assert require_idempotency_key(longest, **ask) == longest
    with pytest.raises(ProblemError) as refused:
        require_idempotency_key(f"{longest}k", **ask)
    assert (refused.value.status, refused.value.code) == (400, "idempotency_key_too_long")


async def test_a_campaign_draft_is_made_once_per_key() -> None:
    account = await _account()
    key = uuid.uuid4().hex
    first = await _post(account, "/v1/campaigns", _new_campaign(account), key)
    again = await _post(account, "/v1/campaigns", _new_campaign(account), key)
    assert first.status_code == again.status_code == 201, again.text
    assert again.json() == first.json()
    assert await _count(account, "campaigns") == 1

    # Another press is another key, and a caller that sends none makes one each time.
    assert (
        await _post(account, "/v1/campaigns", _new_campaign(account), uuid.uuid4().hex)
    ).status_code == 201
    assert (await _post(account, "/v1/campaigns", _new_campaign(account), None)).status_code == 201
    assert await _count(account, "campaigns") == 3


async def test_two_presses_at_once_make_one_campaign() -> None:
    account = await _account()
    key = uuid.uuid4().hex
    answers = await asyncio.gather(
        *(_post(account, "/v1/campaigns", _new_campaign(account), key) for _ in range(3))
    )
    assert [a.status_code for a in answers] == [201, 201, 201], [a.text for a in answers]
    assert len({a.json()["id"] for a in answers}) == 1
    assert await _count(account, "campaigns") == 1


async def test_a_key_sent_with_something_else_is_refused() -> None:
    account = await _account()
    key = uuid.uuid4().hex
    assert (await _post(account, "/v1/campaigns", _new_campaign(account), key)).status_code == 201
    other = await _post(account, "/v1/campaigns", _new_campaign(account, "Another list"), key)
    assert other.status_code == 409
    assert other.json()["type"].endswith("idempotency_key_reused")
    assert await _count(account, "campaigns") == 1


async def test_a_refused_press_leaves_its_key_free() -> None:
    account = await _account()
    key = uuid.uuid4().hex
    unknown = {**_new_campaign(account), "agent_id": str(uuid.uuid4())}
    refused = await _post(account, "/v1/campaigns", unknown, key)
    assert refused.status_code >= 400
    # Not "sent once with different details": the refusal kept nothing.
    assert (await _post(account, "/v1/campaigns", _new_campaign(account), key)).status_code == 201


async def test_a_campaign_is_duplicated_once_per_key() -> None:
    account = await _account()
    source = await _campaign(account, contacts=2)
    key = uuid.uuid4().hex
    path = f"/v1/campaigns/{source}/duplicate"
    first = await _post(account, path, {}, key)
    again = await _post(account, path, {}, key)
    assert first.status_code == again.status_code == 201, again.text
    assert again.json() == first.json()
    assert await _count(account, "campaigns") == 2
    assert await _audited(account, "campaign.created") == 1

    # The key stands for this campaign's copy, so it does not answer for another's.
    other = await _campaign(account)
    refused = await _post(account, f"/v1/campaigns/{other}/duplicate", {}, key)
    assert refused.status_code == 409


async def test_an_inbound_line_is_started_once_per_key_and_read_as_it_is_now() -> None:
    account = await _account()
    key = uuid.uuid4().hex
    body = {"agent_id": str(account.agent_id), "name": "Front desk"}
    first = await _post(account, "/v1/inbound-lines", body, key)
    assert first.status_code == 201, first.text
    before = await _count(account, "inbound_lines")
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE inbound_lines SET name = 'Reception' WHERE id = :l"),
            {"l": first.json()["id"]},
        )
    again = await _post(account, "/v1/inbound-lines", body, key)
    assert again.status_code == 201, again.text
    assert (again.json()["id"], again.json()["name"]) == (first.json()["id"], "Reception")
    assert await _count(account, "inbound_lines") == before
    assert await _audited(account, "inbound_line.created") == 1


async def test_a_data_request_is_logged_once_per_key_and_keeps_no_number() -> None:
    account = await _account()
    key = uuid.uuid4().hex
    phone = _fresh_phone()
    body = {"kind": "access", "channel": "email", "phone": phone}
    first = await _post(account, DESK, body, key)
    again = await _post(account, DESK, body, key)
    assert first.status_code == again.status_code == 201, again.text
    assert again.json() == first.json()
    assert await _count(account, "data_rights_requests") == 1
    assert await _audited(account, "dpdp.rights_request_logged") == 1
    async with untenanted_session() as session:
        kept = (
            await session.execute(
                text(
                    "SELECT response_payload::text FROM idempotency_records "
                    "WHERE idempotency_key = :k"
                ),
                {"k": key},
            )
        ).scalar_one()
    assert phone not in kept and phone[-10:] not in kept


async def test_one_accounts_key_never_answers_for_another() -> None:
    owner, stranger = await _account(), await _account()
    key = uuid.uuid4().hex
    mine = await _post(owner, "/v1/campaigns", _new_campaign(owner), key)
    theirs = await _post(stranger, "/v1/campaigns", _new_campaign(stranger), key)
    assert mine.status_code == theirs.status_code == 201
    assert mine.json()["id"] != theirs.json()["id"]


FOLLOW_UP: dict[str, Any] = {
    "name": "Ring them back",
    "trigger": {"kind": "new_lead", "source_ids": None},
    "steps": [{"id": "s1", "kind": "wait", "days": 1, "next": None}],
}


@pytest.mark.parametrize(
    ("path", "body", "table", "action"),
    [
        ("/v1/agents", {"name": "Priya"}, "agents", "agent.created"),
        ("/v1/follow-ups", FOLLOW_UP, "follow_ups", "follow_up.created"),
    ],
)
async def test_two_presses_at_once_make_one(
    path: str, body: dict[str, Any], table: str, action: str
) -> None:
    account = await _account()
    held, audited = await _count(account, table), await _audited(account, action)
    key = uuid.uuid4().hex
    first, again = await asyncio.gather(
        _post(account, path, body, key), _post(account, path, body, key)
    )
    assert (first.status_code, again.status_code) == (201, 201), (first.text, again.text)
    assert first.json()["id"] == again.json()["id"]
    assert await _count(account, table) == held + 1
    assert await _audited(account, action) == audited + 1
    # Without a key it creates as before.
    assert (await _post(account, path, {**body, "name": "Another"}, None)).status_code == 201
    assert await _count(account, table) == held + 2
