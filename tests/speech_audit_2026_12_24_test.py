"""The voice a call keeps, whose characters are costed at whose price, and the gender of whoever
stands in for a voice that failed."""

from __future__ import annotations

import uuid
from typing import Any

import httpx
import pytest
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session
from apps.api.engine import on_engine
from apps.api.engine import voice_records as records
from apps.api.engine.pipecat import PipecatEngine
from apps.api.engine.voice_parts import CallPart
from apps.api.healer import voice as healer_voice
from apps.api.worker import voice_service
from sqlalchemy import text
from tests.gnani_calls_test import ALL_VOICES, _a_report, _no_places_taken, _open, _told
from tests.gnani_voices_test import WOMAN, rows, switched_on
from tests.hosted_voice_fakes import CatalogueRows
from tests.own_call_loop_test import Place, carrier, loop, make_place
from tests.own_loop_fakes import FakeCarrier
from whyb_shared import voice_lines
from whyb_shared.voice_session import CallSpend, OpenSession

#: Fixtures of other files, used here by name.
__all__ = ["_no_places_taken", "carrier", "loop", "rows", "switched_on"]

pytestmark = pytest.mark.rls


async def _speaks_in_its_own(place: Place, facts: records.CallFacts) -> bool:
    async with tenant_session(place.tenant) as session:
        agent = await records.read_agent(place.ref, session)

    class Row:
        tenant_id = place.tenant
        ref = "pipecat:back"
        time_limit_s = 60

    request = OpenSession.model_construct(voices=ALL_VOICES)
    return await voice_service._own_voice(Row(), facts, agent, request)  # type: ignore[arg-type]


async def test_a_caller_connected_again_goes_on_hearing_the_stand_in(
    carrier: FakeCarrier, switched_on: None
) -> None:
    place = await make_place(engine_voice_id=WOMAN)
    began = records.CallFacts(spoken_by="gnani", speaking="gnani")

    def back(**more: Any) -> records.CallFacts:
        part = CallPart(report=_a_report(**more), began_ms=0, seconds=9, dropped=True)
        return began.model_copy(update={"parts": [part]})

    assert await _speaks_in_its_own(place, back())
    assert not await _speaks_in_its_own(place, back(stand_in_why="lost")), "one change a call"


async def test_what_sarvam_said_on_such_a_part_is_not_costed_as_gnanis(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None
) -> None:
    place = await make_place(engine_voice_id=WOMAN)
    ref = (await _open(loop, place))["engine_call_id"]
    row = await records.read_call(ref)
    assert row.facts().speaking == "gnani"
    async with tenant_session(place.tenant) as session:
        part = CallPart(
            report=_a_report(
                stand_in_why="lost", spend=CallSpend(spoken_characters=30, stand_in_characters=5)
            ),
            began_ms=0,
            seconds=9,
            dropped=True,
            spoke="gnani",
        )
        back = row.facts().model_copy(update={"parts": [part], "speaking": "sarvam"})
        await records.save_facts(session, back, row.id)
    await _told(loop, ref, part=1)
    call = await PipecatEngine().get_execution(ref)
    assert {used.provider: used.characters for used in call.backup_usage} == {
        "gnani": 30,
        "sarvam": 85,
    }


@pytest.mark.parametrize("gender", ["male", "female"])
async def test_a_studio_voices_stand_in_is_of_its_gender(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    rows: CatalogueRows,
    monkeypatch: pytest.MonkeyPatch,
    gender: str,
) -> None:
    monkeypatch.setattr(get_settings(), "cartesia_api_key", "studio-key")
    voice = await rows.add("byok")
    await _tag(voice, gender)
    place = await make_place(engine_voice_id=None, engine_byok_voice_id=voice.removeprefix("byok:"))
    speaking = (await _open(loop, place))["speaking"]
    model, speaker = voice_lines.stand_in_voice(gender)
    assert speaking["provider"] == "cartesia"
    # Nobody has measured it here, so it plays as it comes (D-1242).
    assert speaking["stand_in"] == {"model": model, "voice": speaker, "gain_db": None}


def test_a_gnani_agent_on_bolna_is_healed_as_the_sarvam_voice_its_callers_heard(
    switched_on: None,
) -> None:
    voice, client = f"engine:{WOMAN}", uuid.uuid4()
    with on_engine("pipecat"):
        assert healer_voice.heard_voice(voice, client, "te-IN") == voice
    with on_engine("bolna"):
        heard = healer_voice.heard_voice(voice, client, "te-IN")
    assert healer_voice.failure_domain(heard) == healer_voice.OWN_CLEAR_DOMAIN


async def _tag(voice_id: str, gender: str) -> None:
    async with admin_session() as session:
        await session.execute(
            text("UPDATE platform_voice_catalog SET gender_tag = :g WHERE voice_id = :v"),
            {"g": gender, "v": voice_id},
        )


async def test_the_healer_goes_by_the_gender_an_operator_recorded(
    carrier: FakeCarrier, rows: CatalogueRows, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The agent's sentence that it is an AI is worded by the operator's tag, so a backup chosen by
    anything else would change it."""

    async def ready(_tenant: Any) -> None:
        return None

    monkeypatch.setattr(healer_voice, "studio_hindrance", ready)
    monkeypatch.setattr(healer_voice, "hosted_voice_unofferable_reason", lambda *_a, **_k: None)
    monkeypatch.setattr(get_settings(), "healer_voice_candidates", 50)
    failed, man, woman = (
        await rows.add("byok", label="Failed"),
        await rows.add("engine", vendor_id="sarvam-v3-shubh", label="A man"),
        await rows.add("engine", vendor_id="sarvam-v3-priya", label="A woman"),
    )
    for voice, gender in ((failed, "male"), (man, "male"), (woman, "female")):
        await _tag(voice, gender)
    place = await make_place()
    with on_engine("pipecat"):
        found = await healer_voice.backup_voices(
            place.tenant, place.agent, failed=failed, language="te-IN"
        )
    assert man in found and woman not in found
