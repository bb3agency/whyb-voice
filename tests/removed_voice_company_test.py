"""An agent, or an old version of one, that names a voice of a company we removed (D-1409): its
calls open in the Sarvam voice of the same gender, as one ordinary Clear call, its next publish
gives it a voice on offer, and nobody is offered the old one."""

from __future__ import annotations

import importlib.util
import json
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.agents import engine_voices
from apps.api.agents import service as agents_service
from apps.api.agents.hosted_voices import (
    agent_voice_withdrawn,
    hosted_voice_id,
    list_hosted_voices,
    offered_hosted_voices,
    speaks_here,
)
from apps.api.core.errors import ProblemError
from apps.api.core.settings import Settings, get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine import on_engine, sarvam_voices
from apps.api.engine.catalogue import PreviewAudio
from apps.api.engine.clear_companies import heard_voice_id
from apps.api.engine.pipecat import PipecatEngine
from apps.api.healer import voice as healer_voice
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import create_async_engine
from tests.agent_lifecycle_test import _tenant
from tests.company_voice_support import opened, told
from tests.hosted_voice_fakes import CatalogueRows
from tests.own_call_loop_test import carrier, loop, make_place
from tests.own_loop_fakes import FakeCarrier
from whyb_shared import voice_lines
from whyb_shared.engine import AgentConfig

#: Fixtures of other files, used here by name.
__all__ = ["carrier", "loop"]

pytestmark = pytest.mark.rls

REPO_ROOT = Path(__file__).resolve().parents[1]
#: One of each generation of its voices, and who speaks for it now.
SPOKEN_FOR = [
    ("gnani-v3-lakshmi", "female"),
    ("gnani-v3-arko", "male"),
    ("gnani-v25-zayan", "male"),
]


@pytest.fixture
async def rows() -> AsyncIterator[CatalogueRows]:
    made = CatalogueRows()
    yield made
    await made.cleanup()


async def _old_row(rows: CatalogueRows, vendor: str, gender: str) -> str:
    """The row the release before listed, added and switched on, then withdrawn."""
    async with admin_session() as session:
        await session.execute(
            text("DELETE FROM platform_voice_catalog WHERE voice_id = :v"),
            {"v": hosted_voice_id("engine", vendor)},
        )
    voice = await rows.add("engine", vendor_id=vendor, label=vendor, accent=None)
    async with admin_session() as session:
        await session.execute(
            text(
                "UPDATE platform_voice_catalog SET provider = 'gnani', gender = :g, "
                "withdrawn_at = now() WHERE voice_id = :v"
            ),
            {"v": voice, "g": gender},
        )
    return voice


# --- its calls ------------------------------------------------------------------------------------


@pytest.mark.parametrize(("vendor", "gender"), SPOKEN_FOR)
async def test_its_calls_open_in_a_sarvam_voice_of_the_same_gender(
    carrier: FakeCarrier, loop: httpx.AsyncClient, vendor: str, gender: str
) -> None:
    session = await opened(loop, await make_place(engine_voice_id=vendor))
    speaking = session["speaking"]
    assert (speaking["provider"], speaking["model"], speaking["voice"]) == (
        "sarvam",
        *voice_lines.stand_in_voice(gender),
    )
    assert speaking["stand_in"] is None
    await told(loop, session["engine_call_id"])
    call = await PipecatEngine().get_execution(session["engine_call_id"])
    assert call.billing is not None and not call.billing.voice_apart, "a Clear minute, whole"
    assert call.backup_usage == []


def test_only_ids_that_company_had_are_spoken_for() -> None:
    cfg = AgentConfig(
        tenant_id=str(uuid.uuid4()),
        agent_id=str(uuid.uuid4()),
        name="Meera",
        direction="both",
        system_prompt="Answer questions about the shop.",
        opening_line="Hello.",
        engine_voice_id="gnani-v3-lakshmi",
    )
    PipecatEngine()._check(cfg)
    with pytest.raises(ProblemError) as refused:
        PipecatEngine()._check(cfg.model_copy(update={"engine_voice_id": "gnani-v9-lakshmi"}))
    assert refused.value.code == "engine_voice_not_in_catalogue"


@pytest.mark.parametrize(("vendor", "gender"), SPOKEN_FOR)
async def test_a_sample_and_the_healer_go_by_the_voice_callers_hear(
    monkeypatch: pytest.MonkeyPatch, vendor: str, gender: str
) -> None:
    heard = heard_voice_id(vendor, None)
    assert heard == f"sarvam-v3-{voice_lines.stand_in_voice(gender)[1]}"
    ours = hosted_voice_id("engine", vendor)
    with on_engine("pipecat"):
        assert healer_voice.heard_voice(ours, uuid.uuid4(), "te-IN") == f"engine:{heard}"
    asked: list[str] = []

    async def speak(*, voice_id: str, **_: Any) -> PreviewAudio:
        asked.append(voice_id)
        return PreviewAudio(data=b"ID3", content_type="audio/mpeg")

    monkeypatch.setattr(sarvam_voices, "speak", speak)
    await PipecatEngine().preview_own_key_voice(voice_id=vendor, text="Hi", language="te-IN")
    assert asked == [heard]


# --- who is offered it, and what an agent on it gets next -----------------------------------------


async def test_nobody_is_offered_it_and_the_next_publish_gives_the_nearest_voice(
    rows: CatalogueRows, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def every_price(*_a: Any, **_kw: Any) -> frozenset[str]:
        return frozenset({"studio", "byok_llm_voice"})

    monkeypatch.setattr(engine_voices, "attested_rate_keys", every_price)
    monkeypatch.setattr(get_settings(), "sarvam_voice_api_key", "sk-test")
    old = await _old_row(rows, "gnani-v3-arko", "male")
    man, woman = [
        await rows.add("engine", vendor_id=f"sarvam-v3-{who}{uuid.uuid4().hex[:6]}", accent=None)
        for who in ("man", "woman")
    ]
    async with admin_session() as session:
        for voice, gender in ((man, "male"), (woman, "female")):
            await session.execute(
                text("UPDATE platform_voice_catalog SET gender = :g WHERE voice_id = :v"),
                {"g": gender, "v": voice},
            )
    tenant_id, agent_id, _ = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET engine_voice_id = :v WHERE id = :a"),
            {"v": old, "a": agent_id},
        )
    with on_engine("pipecat"):
        assert not speaks_here("pipecat", old)
        async with untenanted_session() as session:
            offered = await offered_hosted_voices(session, tenant_id=None)
            held = {row.voice_id: row for row in await list_hosted_voices(session, scope="all")}
        assert old not in {row.voice_id for row in offered}
        assert held[old].withdrawn_at is not None and held[old].vendor_label == "gnani-v3-arko"
        async with tenant_session(tenant_id) as session:
            assert await agent_voice_withdrawn(session, agent_id=agent_id)
            agent = await agents_service._load_agent(session, tenant_id, agent_id)
            chosen = await engine_voices.settle_voice(
                session, tenant_id=tenant_id, agent_id=agent_id, voice_id=old, language="te-IN"
            )
            voiced = await agents_service._voiced_here(session, tenant_id=tenant_id, agent=agent)
        assert chosen is not None and held[chosen].shelf_gender == "male"
        assert (agent["engine_voice_id"], voiced["engine_voice_id"]) == (old, chosen)


# --- the migration --------------------------------------------------------------------------------


def _migration() -> Any:
    path = next((REPO_ROOT / "alembic" / "versions").glob("e5b9c3d7a1f4_*.py"))
    spec = importlib.util.spec_from_file_location("_exotel_and_gnani", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_the_migration_withdraws_its_voices_and_retires_both_companies_settings(
    rows: CatalogueRows, capsys: pytest.CaptureFixture[str]
) -> None:
    """Run as the owner in a transaction that is always rolled back: both tables are the whole
    platform's."""
    voice = await _old_row(rows, "gnani-v3-lakshmi", "female")
    other = await rows.add("engine", vendor_id=f"sarvam-v3-{uuid.uuid4().hex[:8]}")
    migration = _migration()
    gone = ("carrier", "exotel_flow_id", "gnani_voices_enabled")
    kept = "koyal_voices_enabled"

    def listed(conn: Connection) -> list[bool]:
        found = conn.execute(
            text(
                "SELECT voice_id, withdrawn_at IS NULL FROM platform_voice_catalog "
                "WHERE voice_id IN (:a, :b)"
            ),
            {"a": voice, "b": other},
        )
        standing = {str(row[0]): bool(row[1]) for row in found}
        return [standing[voice], standing[other]]

    def run(conn: Connection) -> None:
        admin = uuid.uuid4()
        conn.execute(
            text("INSERT INTO admin_users (id, name, role) VALUES (:id, 'Ops', 'superadmin')"),
            {"id": admin},
        )
        conn.execute(
            text("DELETE FROM platform_settings WHERE key = ANY(:k)"), {"k": [*gone, kept]}
        )
        for key in (*gone, kept):
            conn.execute(
                text(
                    "INSERT INTO platform_settings (key, value, note, updated_by) "
                    "VALUES (:k, CAST(:v AS jsonb), 'test', :by)"
                ),
                {"k": key, "v": json.dumps("a value"), "by": admin},
            )
        with Operations.context(MigrationContext.configure(conn)):
            migration.downgrade()
            assert listed(conn) == [True, True]
            migration.upgrade()
            assert listed(conn) == [False, True]
        left = conn.execute(
            text("SELECT key FROM platform_settings WHERE key = ANY(:k)"), {"k": [*gone, kept]}
        )
        assert [str(row[0]) for row in left] == [kept]

    url = Settings().alembic_database_url
    assert url
    owner = create_async_engine(url)
    try:
        async with owner.connect() as conn:
            await conn.run_sync(run)
            await conn.rollback()
    finally:
        await owner.dispose()
    said = capsys.readouterr().out
    assert all(f"row {key}, last saved" in said for key in gone) and "a value" not in said
