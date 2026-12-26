"""Clients know a voice as "Clear 2" or "Studio 1", never by the platform's own name; an
operator reads both (D-1241)."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.agents import engine_catalogue_routes
from apps.api.agents.engine_catalogue_routes import engine_catalogue
from apps.api.agents.hosted_voices import (
    HostedVoiceRow,
    add_hosted_voice,
    read_hosted_voice,
    rung_of_source,
    set_hosted_curation,
    sync_hosted_voices,
)
from apps.api.agents.publishing_routes import pending
from apps.api.agents.voice_names import client_voice_name, client_voice_names, voice_id_named
from apps.api.copilot.actions import WriteRefusedError
from apps.api.copilot.console_actions import AGENT_EDIT
from apps.api.copilot.console_reads import _voices_offered
from apps.api.copilot.tools import ToolContext
from apps.api.core.context import Principal
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine.catalogue import HostedVoice
from apps.api.first_run.routes import _step_out
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, text
from tests.call_handling_test import _tenant
from tests.hosted_voice_fakes import CatalogueRows, HostingEngine, clear_vendor_id, selected

pytestmark = pytest.mark.anyio

#: The provider's names, told apart from every other word a response can hold.
CLEAR_NAME = "Kavithaxq"
STUDIO_NAME = "Pavanxq"
_MIGRATION = next(Path("alembic/versions").glob("d7a2c9e4f1b8_*.py"))


@pytest.fixture
async def rows() -> AsyncIterator[CatalogueRows]:
    made = CatalogueRows()
    yield made
    await made.cleanup()


@pytest.fixture
def priced(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _keys(session: Any, *, engine: str, at: Any) -> frozenset[str]:
        return frozenset({"studio", "byok_llm_voice"})

    async def _open(session: Any, *, tenant_id: Any) -> bool:
        return True

    monkeypatch.setattr(engine_catalogue_routes, "attested_rate_keys", _keys)
    monkeypatch.setattr(engine_catalogue_routes, "tts_price_is_billable", lambda provider: True)
    monkeypatch.setattr(engine_catalogue_routes, "studio_open_to", _open)


async def _switch(voice_id: str, state: Any) -> HostedVoiceRow:
    async with admin_session() as session:
        return await set_hosted_curation(session, voice_id=voice_id, state=state)


async def _read(voice_id: str) -> HostedVoiceRow:
    async with untenanted_session() as session:
        return await read_hosted_voice(session, voice_id)


def _number(row: HostedVoiceRow) -> int:
    assert row.client_number is not None
    return row.client_number


async def test_each_tier_counts_its_own_voices_from_the_first_time_each_is_offered(
    rows: CatalogueRows,
) -> None:
    first = await rows.add("engine", label=CLEAR_NAME, state="disabled")
    second = await rows.add("engine", state="disabled")
    studio = await rows.add("byok", state="disabled")
    never = await _read(first)
    assert (never.client_number, never.client_name) == (None, "Clear voice")
    assert never.operator_name == CLEAR_NAME, "an operator still tells it apart before then"

    one = await _switch(first, "enabled")
    before = _number(await _switch(studio, "enabled"))
    two = await _switch(second, "enabled")
    assert _number(two) == _number(one) + 1, "a Studio voice in between takes no Clear number"
    assert one.client_name == f"Clear {one.client_number}"
    assert one.operator_name == f"Clear {one.client_number} ({CLEAR_NAME})"
    assert (await _read(studio)).client_name == f"Studio {before}"


async def test_a_number_is_kept_and_never_given_again(rows: CatalogueRows) -> None:
    gone = await rows.add("engine", state="disabled")
    number = _number(await _switch(gone, "enabled"))
    for state in ("disabled", "archived", "enabled", "archived"):
        assert (await _switch(gone, state)).client_number == number, state
    async with admin_session() as session:
        await session.execute(
            text("UPDATE platform_voice_catalog SET withdrawn_at = now() WHERE voice_id = :v"),
            {"v": gone},
        )
    later = await rows.add("engine", state="disabled")
    assert _number(await _switch(later, "enabled")) == number + 1
    assert (await _read(gone)).client_number == number


async def test_a_refresh_that_renames_the_voice_keeps_its_number(rows: CatalogueRows) -> None:
    vendor = clear_vendor_id()
    voice = await rows.add("engine", label=CLEAR_NAME, vendor_id=vendor)
    number = (await _read(voice)).client_number
    engine = HostingEngine(hosted=[HostedVoice(voice_id=vendor, label="New name", source="engine")])
    async with admin_session() as session:
        await sync_hosted_voices(session, engine, engine_name="bolna")
        after = await read_hosted_voice(session, voice)
        # Only this voice's row is of interest: the listing withdrew every other one.
        await session.rollback()
    assert (after.vendor_label, after.client_number) == ("New name", number)


async def test_two_operators_pressing_at_once_are_given_two_numbers(rows: CatalogueRows) -> None:
    voices = [await rows.add("engine", state="disabled") for _ in range(4)]
    numbers = [
        _number(row) for row in await asyncio.gather(*(_switch(v, "enabled") for v in voices))
    ]
    assert len(set(numbers)) == 4 and max(numbers) - min(numbers) == 3


async def test_adding_a_voice_gives_it_no_number(rows: CatalogueRows) -> None:
    voice = await rows.add("engine", origin="synced", state="disabled")
    async with admin_session() as session:
        assert (await add_hosted_voice(session, voice_id=voice)).client_number is None


@pytest.mark.parametrize("engine", ["pipecat", "bolna"])
def test_the_name_says_the_tier_the_voice_is_billed_on(engine: str) -> None:
    for source in ("engine", "byok"):
        assert client_voice_name(source, 1).split()[0].lower() == rung_of_source(engine, source)  # type: ignore[arg-type]


async def test_no_client_answer_carries_the_platforms_name_and_an_operators_carries_both(
    rows: CatalogueRows, priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    clear = await rows.add("engine", label=CLEAR_NAME)
    studio = await rows.add("byok", label=STUDIO_NAME)
    tenant_id, agent_id, _headers = (await _tenant())[:3]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET engine_voice_id = :v, tts_voice = NULL WHERE id = :a"),
            {"v": clear, "a": agent_id},
        )
    client = Principal(realm="client", user_id=uuid.uuid4(), tenant_id=tenant_id, role="owner")
    staff = Principal(realm="admin", user_id=uuid.uuid4(), tenant_id=tenant_id, role="superadmin")

    with selected(HostingEngine()):
        shelf = await engine_catalogue(client)
        shelf_staff = await engine_catalogue(staff)
        page = await pending(agent_id, client)
        page_staff = await pending(agent_id, staff)
        told = await _voices_offered(
            None,  # type: ignore[arg-type]
            ToolContext(tenant_id=tenant_id, role="owner"),
            {},
        )
    for answer in (shelf.model_dump_json(), page.model_dump_json(), told):
        assert CLEAR_NAME not in answer and STUDIO_NAME not in answer
    assert studio not in told and clear not in told, "nor the id, which holds the same name"

    row = await _read(clear)
    assert {v.voice_id: v.label for v in shelf.voices}[clear] == row.client_name
    assert f"- {row.client_name} · " in told
    assert {v.voice_id: v.vendor_label for v in shelf_staff.voices}[clear] == CLEAR_NAME
    assert page.voice is not None and page.voice.configured is not None
    assert page.voice.configured.name == row.client_name and row.client_name in page.voice.headline
    assert page_staff.voice is not None and page_staff.voice.configured is not None
    assert page_staff.voice.configured.name == row.client_name
    assert page_staff.voice.configured.vendor_label == CLEAR_NAME


async def test_the_voices_page_shows_an_operator_both_names(rows: CatalogueRows) -> None:
    voice = await rows.add("engine", label=CLEAR_NAME, state="disabled")
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    headers = {"Authorization": f"Bearer dev:admin:{admin_id}"}
    with selected(HostingEngine()):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
            listed = (await http.get("/v1/ops/voices/hosted", headers=headers)).json()["voices"]
            before = next(v for v in listed if v["voice_id"] == voice)
            offered = await http.patch(
                "/v1/ops/voices/hosted",
                headers=headers,
                json={"voice_id": voice, "state": "enabled"},
            )
    assert (before["client_name"], before["label"]) == (None, CLEAR_NAME)
    after = offered.json()["voice"]
    assert after["client_name"].startswith("Clear ") and after["vendor_label"] == CLEAR_NAME
    assert after["label"] == f"{after['client_name']} ({CLEAR_NAME})"
    assert offered.json()["next_step"] == (
        f"{CLEAR_NAME} can now be chosen for an agent. Clients see it as {after['client_name']}."
    )


async def test_pip_sets_a_voice_by_the_name_the_person_reads(rows: CatalogueRows) -> None:
    voice = await rows.add("engine", label=CLEAR_NAME)
    name = (await _read(voice)).client_name
    tenant_id, agent_id = (await _tenant())[:2]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET status = 'draft' WHERE id = :a"), {"a": agent_id}
        )
        args = {"agent_id": str(agent_id), "language_primary": None}
        actor: Any = SimpleNamespace(said=())
        plan = await AGENT_EDIT.plan(session, actor, {**args, "voice_id": name.lower()})
        assert plan.args["voice_id"] == voice
        assert name in plan.summary and CLEAR_NAME not in json.dumps([plan.summary, plan.current])
        with pytest.raises(WriteRefusedError):
            await AGENT_EDIT.plan(session, actor, {**args, "voice_id": "Clear 999999"})
        assert await voice_id_named(session, f"{name} ({CLEAR_NAME})") == voice
        assert await voice_id_named(session, CLEAR_NAME) is None
        assert await client_voice_names(session, [voice, "byok:nobody"]) == {voice: name}


def test_a_first_run_step_names_the_voice_as_it_is_read_now() -> None:
    found = {"state": "done", "voice_id": "engine:v", "rung": "clear", "not_female": True}
    assert _step_out("voice", found, {"engine:v": "Clear 2"}).label == "Clear 2"
    # Written before the step kept the id: the platform's name it holds is not passed on.
    old = _step_out(
        "voice", {"state": "done", "label": CLEAR_NAME, "rung": "clear", "not_female": True}, {}
    )
    assert (old.state, old.label, old.not_female) == ("done", None, False)


async def test_the_migration_numbers_the_voices_already_offered(rows: CatalogueRows) -> None:
    """The statement is the migration's own, run on this test's voices alone and rolled back."""
    spec = importlib.util.spec_from_file_location("voice_numbers", _MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    later = await rows.add("engine", label="A")
    sooner = await rows.add("engine", label="B")
    switched_off = await rows.add("engine", state="disabled")
    never_offered = await rows.add("engine", state="disabled")
    archived = await rows.add("engine", state="archived")
    of_the_old_engine = await rows.add("engine", vendor_id=f"t{uuid.uuid4().hex[:8]}")
    studio = await rows.add("byok")
    decided = {later: 5, sooner: 6, switched_off: 9, archived: 9, of_the_old_engine: 9, studio: 1}

    settings = get_settings()
    engine = create_engine(settings.alembic_database_url or settings.database_url)
    try:
        with engine.connect() as connection:
            connection.execute(
                text("DELETE FROM platform_voice_catalog WHERE NOT voice_id = ANY(:ids)"),
                {"ids": rows.ids},
            )
            connection.execute(text("UPDATE platform_voice_catalog SET client_number = NULL"))
            for voice, days_ago in decided.items():
                connection.execute(
                    text(
                        "UPDATE platform_voice_catalog SET curated_at = "
                        "now() - make_interval(days => :d) WHERE voice_id = :v"
                    ),
                    {"d": days_ago, "v": voice},
                )
            connection.execute(text(module._NUMBER_THE_OFFERED))
            given = dict(
                connection.execute(
                    text("SELECT voice_id, client_number FROM platform_voice_catalog")
                )
                .tuples()
                .all()
            )
            connection.rollback()
    finally:
        engine.dispose()
    assert given == {
        sooner: 1,
        later: 2,
        switched_off: 3,
        never_offered: None,
        archived: None,
        of_the_old_engine: None,
        studio: 1,
    }
