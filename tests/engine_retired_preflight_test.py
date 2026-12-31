"""`scripts/check_engine_retired`: the deploy stops while the database still uses an engine this
release removed."""

from __future__ import annotations

import re
import uuid
from pathlib import Path

import pytest
import yaml
from apps.api.db.session import tenant_session
from scripts import check_engine_retired as preflight
from scripts.check_engine_retired import ALREADY_GONE, Left, engines_counted, refusals
from sqlalchemy import text
from tests.processor_erasure_test import _tenant
from whyb_shared.engine_scope import RETIRED_HANDLE_PATTERNS

ROOT = Path(__file__).resolve().parents[1]


def test_a_database_that_never_used_one_deploys() -> None:
    assert refusals("pipecat", {"thinnest": Left(), "bolna": Left()}) == []


def test_settled_calls_never_stop_it() -> None:
    assert refusals("pipecat", {"thinnest": Left(uncopied_recordings=3)}) == []


@pytest.mark.parametrize("engine", sorted(RETIRED_HANDLE_PATTERNS))
def test_a_removed_engine_still_selected_stops_it(engine: str) -> None:
    (only,) = refusals(engine, {})
    assert engine in only and "Switch to our own loop" in only


@pytest.mark.parametrize("engine", sorted(RETIRED_HANDLE_PATTERNS))
def test_anything_working_or_open_on_one_stops_it_and_names_it(engine: str) -> None:
    """What an engine already gone left behind stops no deploy, or none would go out again."""
    working = refusals("pipecat", {engine: Left(working=1)})
    if engine in ALREADY_GONE:
        assert working == []
    else:
        assert f"still on {engine}" in working[0]
    (unsettled,) = refusals("pipecat", {engine: Left(open_calls=1)})
    assert engine in unsettled and "not settled" in unsettled


def test_unnamed_handles_are_the_test_doubles_where_it_runs() -> None:
    assert engines_counted("fake") == ["bolna"]
    assert engines_counted("pipecat") == ["thinnest", "bolna"]


async def _hold(tenant_id: uuid.UUID, *, call: str, status: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, created_at, updated_at) SELECT gen_random_uuid(), :t, id, :c, "
                "'inbound', :s, now(), now(), now() FROM agents WHERE tenant_id = :t LIMIT 1"
            ),
            {"t": tenant_id, "c": call, "s": status},
        )


async def test_the_database_is_counted_for_each_engine_apart() -> None:
    """A live agent, a number and an open call of a named engine count as that engine's and never
    as the unnamed one's; a settled call counts as nothing."""
    before = await preflight.what_is_left(["thinnest", "bolna"])
    tenant_id = await _tenant()
    ref = f"bolna:{uuid.uuid4()}"
    await _hold(tenant_id, call=f"bolna:{uuid.uuid4()}", status="in_progress")
    await _hold(tenant_id, call=f"bolna:{uuid.uuid4()}", status="completed")
    await _hold(tenant_id, call=f"pipecat:{tenant_id}:{uuid.uuid4()}", status="in_progress")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET engine_agent_ref = :r, status = 'live' WHERE tenant_id = :t"),
            {"r": ref, "t": tenant_id},
        )
    after = await preflight.what_is_left(["thinnest", "bolna"])
    assert after["thinnest"].open_calls == before["thinnest"].open_calls
    assert after["bolna"].open_calls == before["bolna"].open_calls + 1
    assert after["bolna"].working == before["bolna"].working + 1
    try:
        assert refusals("pipecat", {"bolna": after["bolna"]})
    finally:
        async with tenant_session(tenant_id) as session:
            await session.execute(text("DELETE FROM calls"))
            await session.execute(text("UPDATE agents SET engine_agent_ref = NULL"))


async def test_a_database_no_migration_has_reached_deploys(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A first deploy asks before the first migration, when there is no table to read."""

    async def not_yet() -> bool:
        return False

    async def no_table() -> str:
        raise AssertionError("read platform_settings before it exists")

    monkeypatch.setattr(preflight, "is_migrated", not_yet)
    monkeypatch.setattr(preflight, "saved_engine", no_table)
    assert await preflight.main_async() == 0
    assert "an empty database" in capsys.readouterr().out


async def test_a_migrated_database_is_read() -> None:
    assert await preflight.is_migrated() is True
    assert await preflight.saved_engine() == ""


def test_the_check_runs_from_the_compose_file_before_the_first_migration() -> None:
    """The release that removes an engine is deployed by the previous release's copy of
    `vps-deploy.sh`: only what that copy reads after the pull is this release's own."""
    compose = yaml.safe_load((ROOT / "compose.prod.yml").read_text(encoding="utf-8"))
    command = " ".join(compose["services"]["migrate"]["command"])
    assert re.search(r"scripts\.check_engine_retired && exec alembic upgrade head$", command)


def test_a_rollback_never_asks_an_older_image_for_it() -> None:
    """`--checkout` runs this script against the older release's image, which has no such
    module, so naming it here would refuse every rollback past the release that added it."""
    script = (ROOT / "scripts" / "vps-deploy.sh").read_text(encoding="utf-8")
    code = [line for line in script.splitlines() if not line.lstrip().startswith("#")]
    assert not [line for line in code if "check_engine_retired" in line]
