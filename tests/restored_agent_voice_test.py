"""An agent brought back from the archive speaks: on the voice it had while that can still be
used, on the nearest one on offer when it was taken away meanwhile. An archived agent cannot be
edited, so refusing the restore for its voice would leave nobody able to bring it back."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import engine_voices, lifecycle, voice_pick
from apps.api.agents.hosted_voices import parse_hosted_voice_id
from apps.api.agents.service import publish_agent
from apps.api.core.errors import ProblemError
from apps.api.db.session import admin_session, tenant_session
from sqlalchemy import text
from tests.engine_choice_test import (  # noqa: F401 - pytest fixtures
    _agent,
    attested,
    no_webhook,
)
from tests.hosted_voice_fakes import CatalogueRows, HostingEngine, selected

pytestmark = [pytest.mark.rls]


@pytest.fixture(autouse=True)
def _priced(monkeypatch: pytest.MonkeyPatch) -> None:
    """The billing map prices minutes by engine name, and the engine here answers as `fake`."""

    async def every_key(*_a: Any, **_kw: Any) -> frozenset[str]:
        return frozenset({"studio", "byok_llm_voice"})

    monkeypatch.setattr(engine_voices, "attested_rate_keys", every_key)
    monkeypatch.setattr(
        voice_pick, "rung_of_source", lambda _e, source: "studio" if source == "byok" else "clear"
    )


async def _new_agent() -> tuple[UUID, UUID]:
    """Made before the engine is chosen: making one drops the engines already built."""
    tenant_id, agent_id = await _agent()
    return UUID(str(tenant_id)), UUID(str(agent_id))


async def _archived_on(voice: str, tenant_id: UUID, agent_id: UUID) -> None:
    """The agent published on `voice`, then deleted by its owner."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET engine_voice_id = :v, status = 'paused' WHERE id = :a"),
            {"v": voice, "a": agent_id},
        )
        await publish_agent(
            session, tenant_id=tenant_id, agent_id=agent_id, take_calls=False, first_publish=True
        )
    async with tenant_session(tenant_id) as session:
        await lifecycle.archive_agent(session, tenant_id=tenant_id, agent_id=agent_id)


async def _restored(tenant_id: UUID, agent_id: UUID) -> tuple[str, str, bool]:
    """Its status and voice once back, and whether the restore says the voice is another."""
    async with tenant_session(tenant_id) as session:
        done = await lifecycle.restore_agent(session, tenant_id=tenant_id, agent_id=agent_id)
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT status, engine_voice_id FROM agents WHERE id = :a"), {"a": agent_id}
            )
        ).one()
    return str(row[0]), str(row[1]), done.voice_replaced


async def test_a_restored_agent_keeps_a_voice_that_was_archived_meanwhile(
    attested: set[str],  # noqa: F811
    no_webhook: None,  # noqa: F811
    hosted_rows: CatalogueRows,
) -> None:
    voice = await hosted_rows.add("engine")
    tenant_id, agent_id = await _new_agent()
    engine = HostingEngine()
    with selected(engine):
        await _archived_on(voice, tenant_id, agent_id)
        # An archive waits for every agent on the voice (D-880), so this is one from before that.
        async with admin_session() as session:
            await session.execute(
                text(
                    "UPDATE platform_voice_catalog SET curation_state = 'archived' "
                    "WHERE voice_id = :v"
                ),
                {"v": voice},
            )
        assert await _restored(tenant_id, agent_id) == ("paused", voice, False)
    ref = parse_hosted_voice_id(voice)
    assert ref is not None and engine.sent[-1].engine_voice_id == ref.vendor_id


@pytest.mark.parametrize("source", ["engine", "byok"])
async def test_a_restored_agent_whose_voice_is_gone_gets_one_on_offer(
    attested: set[str],  # noqa: F811
    no_webhook: None,  # noqa: F811
    hosted_rows: CatalogueRows,
    source: str,
) -> None:
    gone = await (hosted_rows.add("engine") if source == "engine" else hosted_rows.add("byok"))
    tenant_id, agent_id = await _new_agent()
    engine = HostingEngine()
    with selected(engine):
        await _archived_on(gone, tenant_id, agent_id)
        async with admin_session() as session:
            await session.execute(
                text("UPDATE platform_voice_catalog SET withdrawn_at = now() WHERE voice_id = :v"),
                {"v": gone},
            )
            offered = {
                str(v)
                for v in await session.scalars(
                    text(
                        "SELECT voice_id FROM platform_voice_catalog WHERE origin = 'operator' "
                        "AND curation_state = 'enabled' AND withdrawn_at IS NULL"
                    )
                )
            }
        if not offered:
            offered = {await hosted_rows.add("engine")}
        status, voice, replaced = await _restored(tenant_id, agent_id)
    assert status == "paused" and voice in offered and replaced
    ref = parse_hosted_voice_id(voice)
    assert ref is not None and engine.sent[-1].engine_voice_id == ref.vendor_id


async def test_a_voice_only_an_operator_could_replace_leaves_the_agent_archived(
    attested: set[str],  # noqa: F811
    no_webhook: None,  # noqa: F811
    hosted_rows: CatalogueRows,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def none_on_offer(_session: object, **_kw: object) -> tuple[()]:
        return ()

    gone = await hosted_rows.add("engine")
    tenant_id, agent_id = await _new_agent()
    with selected(HostingEngine()):
        await _archived_on(gone, tenant_id, agent_id)
        async with admin_session() as session:
            await session.execute(
                text("UPDATE platform_voice_catalog SET withdrawn_at = now() WHERE voice_id = :v"),
                {"v": gone},
            )
        monkeypatch.setattr("apps.api.agents.engine_voices.offered_hosted_voices", none_on_offer)
        with pytest.raises(ProblemError) as refused:
            await _restored(tenant_id, agent_id)
    assert refused.value.code == "engine_has_no_voice_for_agent"
