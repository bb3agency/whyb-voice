"""`POST /v1/auth/client/name`: a person sets the name their team sees.

An account made with the optional name left empty had no name for good, though the invitation
page says "You can change it later".
"""

from __future__ import annotations

import uuid

from apps.api.authn.own_name_routes import AUDIT_ACTION
from apps.api.db.session import untenanted_session
from sqlalchemy import text
from tests.own_mobile_number_test import _client, _cookie, _member, _tenant

PATH = "/v1/auth/client/name"


async def _audits(user_id: uuid.UUID) -> int:
    async with untenanted_session() as session:
        return int(
            await session.scalar(
                text("SELECT count(*) FROM audit_log WHERE action = :a AND object_id = :o"),
                {"a": AUDIT_ACTION, "o": str(user_id)},
            )
            or 0
        )


async def test_a_person_names_themselves_and_their_team_sees_it() -> None:
    tenant = await _tenant()
    me, colleague = await _member(tenant), await _member(tenant)
    async with _client(await _cookie(me.user_id)) as http:
        done = await http.post(PATH, json={"name": "  లక్ష్మి   Rao "})
        again = await http.post(PATH, json={"name": "లక్ష్మి Rao"})
        blank = await http.post(PATH, json={"name": "   "})
    assert (done.status_code, done.json()) == (200, {"changed": True}), done.text
    assert again.json() == {"changed": False}
    assert blank.status_code == 422
    assert blank.json()["type"].endswith("/own_name_blank")
    assert await _audits(me.user_id) == 1
    async with _client() as http:
        team = (await http.get("/v1/members", headers=colleague.bearer)).json()
        mine = (await http.get("/v1/me", headers=me.bearer)).json()
    assert mine["name"] == "లక్ష్మి Rao"
    assert {row["id"]: row["name"] for row in team} == {
        str(me.user_id): "లక్ష్మి Rao",
        str(colleague.user_id): None,
    }


async def test_nobody_is_named_without_their_own_session() -> None:
    me = await _member()
    async with _client() as http:
        refused = await http.post(PATH, json={"name": "Somebody else"}, headers=me.bearer)
    assert refused.status_code == 401
    assert await _audits(me.user_id) == 0
