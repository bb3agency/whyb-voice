"""Asking for the openings our own loop's agents should have as sound (`opening_sound`), and for the
pronunciation dictionary a Koyal agent's opening waits for (`koyal_dictionaries`). Both are jobs of
the workers, promised in the transaction that found them wanting."""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import EngineAgentRef, tenant_of_pipecat_ref

from apps.api.db.session import joined_tenant_session
from apps.api.engine import koyal_dictionaries, opening_sound
from apps.api.engine import voice_records as records
from apps.api.engine.own_stack import KOYAL_PROVIDER

#: `workers/opening_sound.make_opening_sound`. A literal so `scripts/check_job_wiring` reads it.
MAKE_OPENING_JOB: Final = "make_opening_sound"
#: `workers/koyal_upkeep.sync_koyal_dictionary`, for the same reason.
SYNC_DICTIONARY_JOB: Final = "sync_koyal_dictionary"


async def have_dictionary_synced(session: AsyncSession, tenant_id: UUID) -> None:
    """Promise the client's dictionary in the caller's transaction."""
    # Imported here: `reliability` reaches this package for its own clients.
    from apps.api.reliability.service import enqueue_outbox

    await enqueue_outbox(session, job=SYNC_DICTIONARY_JOB, payload={"tenant_id": str(tenant_id)})


async def have_opening_made(ref: EngineAgentRef) -> None:
    """Promise the opening's sound in the transaction that saved the agent, unless the one kept is
    already this opening in this voice."""
    from apps.api.reliability.service import enqueue_outbox

    tenant_id = tenant_of_pipecat_ref(ref)
    if tenant_id is None:
        return
    async with joined_tenant_session(tenant_id) as session:
        changing = await koyal_dictionaries.note_wanted(session, tenant_id)
        if changing:
            await have_dictionary_synced(session, tenant_id)
        want = opening_sound.wanted(await records.read_agent(ref, session))
        if changing and want is not None and want.speaking.provider == KOYAL_PROVIDER:
            # That job asks for it when it is done, so it is not bought twice.
            return
        if await opening_sound.kept_key(session, ref) != (want.key if want is not None else None):
            await enqueue_outbox(session, job=MAKE_OPENING_JOB, payload={"ref": ref})


async def have_names_untaught(ref: EngineAgentRef) -> None:
    """Promise the client's dictionary without the names of an agent that is gone or archived,
    which would go on changing how its other agents speak."""
    tenant_id = tenant_of_pipecat_ref(ref)
    if tenant_id is None:
        return
    async with joined_tenant_session(tenant_id) as session:
        if await koyal_dictionaries.note_wanted(session, tenant_id):
            await have_dictionary_synced(session, tenant_id)


async def have_koyal_openings_made(tenant_id: UUID) -> int:
    """The openings of one client's Koyal agents that are not the ones kept, once its dictionary is
    what it will be. How many were asked for."""
    from apps.api.reliability.service import enqueue_outbox

    asked = 0
    async with joined_tenant_session(tenant_id) as session:
        for ref in await koyal_dictionaries.koyal_agents(session):
            want = opening_sound.wanted(await records.read_agent(ref, session))
            if want is not None and await opening_sound.kept_key(session, ref) != want.key:
                await enqueue_outbox(session, job=MAKE_OPENING_JOB, payload={"ref": ref})
                asked += 1
    return asked


__all__ = [
    "MAKE_OPENING_JOB",
    "SYNC_DICTIONARY_JOB",
    "have_dictionary_synced",
    "have_koyal_openings_made",
    "have_names_untaught",
    "have_opening_made",
]
