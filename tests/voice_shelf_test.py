"""The voice shelf (W10.1, D-1053): an operator tags each voice's tone and gender, clients
filter by them.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.agents import engine_catalogue_routes
from apps.api.agents.engine_catalogue_routes import engine_catalogue
from apps.api.core.context import Principal
from apps.api.db.session import untenanted_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.hosted_voice_fakes import CatalogueRows, HostingEngine, selected


def _http() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


@pytest.fixture
async def operator() -> dict[str, str]:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    return {"Authorization": f"Bearer dev:admin:{admin_id}"}


@pytest.fixture
def priced(monkeypatch: pytest.MonkeyPatch) -> None:
    keys = frozenset({"platform", "premium", "studio", "byok_voice"})

    async def _keys(session: Any, *, engine: str, at: Any) -> frozenset[str]:
        return keys

    monkeypatch.setattr(engine_catalogue_routes, "attested_rate_keys", _keys)
    monkeypatch.setattr(engine_catalogue_routes, "tts_price_is_billable", lambda provider: True)


async def test_an_operator_tags_tone_and_gender_audited_and_clients_read_them(
    operator: dict[str, str], hosted_rows: CatalogueRows, priced: None
) -> None:
    voice = await hosted_rows.add("engine", label="Anjali", accent="te-IN")
    with selected(HostingEngine()):
        async with _http() as http:
            tagged = await http.patch(
                "/v1/ops/voices/hosted/tags",
                headers=operator,
                # Sent out of order and twice: stored once each, in the vocabulary's order.
                json={"voice_id": voice, "tones": ["warm", "calm", "warm"], "gender_tag": "female"},
            )
            unknown = await http.patch(
                "/v1/ops/voices/hosted/tags",
                headers=operator,
                json={"voice_id": voice, "tones": ["sultry"]},
            )
        client = Principal(
            realm="client", user_id=uuid.uuid4(), tenant_id=uuid.uuid4(), role="owner"
        )
        catalogue = await engine_catalogue(client)
    assert tagged.status_code == 200, tagged.text
    assert tagged.json()["voice"]["tones"] == ["calm", "warm"]
    assert tagged.json()["voice"]["gender_tag"] == "female"
    assert unknown.status_code == 422, unknown.text
    async with untenanted_session() as session:
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE action = 'ops.hosted_voice_tags_set' "
                    "AND object_id = :v"
                ),
                {"v": voice},
            )
        ).scalar_one()
    assert audited == 1
    shelf = {v.voice_id: v for v in catalogue.voices}[voice]
    assert shelf.tones == ["calm", "warm"]
    assert shelf.gender == "female"
    # A platform voice speaks every agent language, Telugu as its own.
    assert shelf.native_language == "te-IN"
    assert set(shelf.languages) >= {"te-IN", "hi-IN", "en-IN"}


async def test_clearing_the_tags_leaves_the_listings_gender_in_force(
    operator: dict[str, str], hosted_rows: CatalogueRows
) -> None:
    voice = await hosted_rows.add("byok", label="Meera", accent="te")
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE platform_voice_catalog SET gender = 'Male' WHERE voice_id = :v"),
            {"v": voice},
        )
    with selected(HostingEngine()):
        async with _http() as http:
            await http.patch(
                "/v1/ops/voices/hosted/tags",
                headers=operator,
                json={"voice_id": voice, "tones": ["calm"], "gender_tag": "female"},
            )
            cleared = await http.patch(
                "/v1/ops/voices/hosted/tags",
                headers=operator,
                json={"voice_id": voice, "tones": [], "gender_tag": None},
            )
    body = cleared.json()["voice"]
    assert body["tones"] == [] and body["gender_tag"] is None and body["gender"] == "Male"
    async with untenanted_session() as session:
        from apps.api.agents.hosted_voices import read_hosted_voice

        row = await read_hosted_voice(session, voice)
    assert row.shelf_gender == "male"
