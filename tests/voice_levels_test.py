"""Every voice as loud as the next, from the server's side (D-1242): what a sample is measured at is
kept with the voice, a call is told what its voices need, and voices are measured unasked."""

from __future__ import annotations

import math
import struct
from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import httpx
import pytest
from apps.api.agents.hosted_voices import record_preview
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session
from apps.api.engine import cartesia_voices
from apps.api.engine.catalogue import PreviewAudio
from apps.api.engine.own_stack import clear_voice_id
from apps.api.engine.pipecat import PipecatEngine
from apps.workers import storage, voice_levels
from sqlalchemy import text
from tests.company_voice_support import opened
from tests.hosted_voice_fakes import CatalogueRows, HostingEngine, selected
from tests.own_call_loop_test import carrier, config, loop, make_place
from tests.own_loop_fakes import FakeCarrier
from whyb_shared import loudness, voice_lines
from whyb_shared.engine import ByokVoiceTuning

__all__ = ["carrier", "config", "loop"]

QUIET = 0.05
LOUD = 0.9


def _clip(size: float, *, rate: int = 24000) -> bytes:
    said = [int(size * 32767 * math.sin(i * 0.1)) for i in range(rate * 2)]
    return loudness.wav_file(rate, struct.pack(f"<{len(said)}h", *said))


def _level(clip: bytes) -> float:
    level = loudness.levelled_wav(clip, target=-18, most=24)[1]
    assert level is not None
    return level


@pytest.fixture
def studio(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[bytes]]:
    """Cartesia answering with the clip put here."""
    clips = [_clip(QUIET)]

    def vendor(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=clips[-1], headers={"content-type": "audio/wav"})

    monkeypatch.setattr(get_settings(), "cartesia_api_key", "ct-test")
    cartesia_voices.set_cartesia_client(
        httpx.AsyncClient(transport=httpx.MockTransport(vendor), base_url="https://vendor.test")
    )
    yield clips
    cartesia_voices.set_cartesia_client(None)


async def _sample(volume: str | None = None) -> PreviewAudio:
    tuning = ByokVoiceTuning(volume=Decimal(volume)) if volume else None
    return await PipecatEngine().preview_own_key_voice(
        voice_id="voice-1", text="Hello", language=None, tuning=tuning
    )


async def test_samples_of_a_quiet_and_a_loud_voice_play_alike(studio: list[bytes]) -> None:
    quiet = await _sample()
    studio.append(_clip(LOUD))
    loud = await _sample()
    assert quiet.speech_level_db == pytest.approx(-29.0, abs=0.2)
    assert loud.speech_level_db == pytest.approx(-3.9, abs=0.2)
    assert [_level(a.data) for a in (quiet, loud)] == pytest.approx([-18, -18], abs=0.3)


async def test_an_agents_own_volume_is_still_heard_in_its_sample(studio: list[bytes]) -> None:
    half = await _sample("0.5")
    assert _level(half.data) == pytest.approx(-24, abs=0.3)
    # The provider spoke it at half volume, so the voice itself is that much louder.
    assert half.speech_level_db == pytest.approx(-23.0, abs=0.2)


async def test_a_sample_that_is_no_wav_is_given_as_it_came(studio: list[bytes]) -> None:
    studio.append(b"ID3audio")
    audio = await _sample()
    assert (audio.data, audio.speech_level_db) == (b"ID3audio", None)


async def _put(voice_id: str, level: str | None) -> None:
    async with admin_session() as session:
        await session.execute(
            text(
                "UPDATE platform_voice_catalog SET speech_level_db = :l, speech_level_at = now() "
                "WHERE voice_id = :v"
            ),
            {"l": None if level is None else Decimal(level), "v": voice_id},
        )


async def _held(voice_id: str) -> tuple[float | None, bool, str | None, str | None]:
    async with admin_session() as session:
        level, at, key, source = (
            await session.execute(
                text(
                    "SELECT speech_level_db, speech_level_at, preview_object_key, preview_source "
                    "FROM platform_voice_catalog WHERE voice_id = :v"
                ),
                {"v": voice_id},
            )
        ).one()
    return None if level is None else float(level), at is not None, key, source


async def test_a_call_is_told_what_its_voice_and_its_stand_in_need(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    hosted_rows: CatalogueRows,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    voice = "akshita-test"
    own = await hosted_rows.add("byok", vendor_id=voice)
    speaker = clear_voice_id(*voice_lines.stand_in_voice("female"))
    behind = await hosted_rows.add("engine", vendor_id=speaker)
    async with admin_session() as session:
        await session.execute(
            text("UPDATE platform_voice_catalog SET gender_tag = 'female' WHERE voice_id = :v"),
            {"v": own},
        )
    await _put(own, "-33.00")
    await _put(behind, "-16.50")
    place = await make_place(engine_voice_id=None, engine_byok_voice_id=voice)
    speaking = (await opened(loop, place, voices=["sarvam", "cartesia"]))["speaking"]
    assert speaking["provider"] == "cartesia"
    assert (speaking["gain_db"], speaking["stand_in"]["gain_db"]) == (15.0, -1.5)
    # The level aimed for is a live setting: the next call has it, with nothing measured again.
    monkeypatch.setattr(get_settings(), "own_loop_voice_lift_most_db", 10)
    again = await make_place(engine_voice_id=None, engine_byok_voice_id=voice)
    assert (await opened(loop, again, voices=["sarvam", "cartesia"]))["speaking"]["gain_db"] == 10.0


async def test_a_call_in_a_clear_voice_nobody_measured_is_told_nothing(
    carrier: FakeCarrier, loop: httpx.AsyncClient, hosted_rows: CatalogueRows
) -> None:
    measured = await hosted_rows.add("engine", vendor_id="sarvam-v3-lv1")
    not_yet = await hosted_rows.add("engine", vendor_id="sarvam-v3-lv2")
    await _put(measured, "-20.00")
    for vendor, gain in (("sarvam-v3-lv1", 2.0), ("sarvam-v3-lv2", None)):
        place = await make_place(engine_voice_id=vendor)
        speaking = (await opened(loop, place, voices=["sarvam"]))["speaking"]
        assert (speaking["voice"], speaking["gain_db"]) == (vendor.rsplit("-", 1)[1], gain)
    assert (await _held(not_yet))[0] is None


# -- measured without anybody asking ---------------------------------------------------------


class _Speaks(HostingEngine):
    """Our own loop's adapter, whose voices speak at the level given."""

    def __init__(self) -> None:
        super().__init__()
        self.name = "pipecat"
        self.levels: dict[str, float | None] = {}
        self.dumb: set[str] = set()

    async def preview_own_key_voice(
        self,
        *,
        voice_id: str,
        text: str | None,
        language: str | None,
        tuning: ByokVoiceTuning | None = None,
    ) -> PreviewAudio:
        if voice_id in self.dumb:
            raise ProblemError(kind="dependency", code="engine_rejected", title="no", detail="no")
        self.previews.append(voice_id)
        return PreviewAudio(
            data=_clip(QUIET), content_type="audio/wav", speech_level_db=self.levels.get(voice_id)
        )


@pytest.fixture
def speaks(monkeypatch: pytest.MonkeyPatch) -> Iterator[_Speaks]:
    engine = _Speaks()
    monkeypatch.setattr(voice_levels, "get_engine", lambda: engine)

    async def store(*, key: str, data: bytes, content_type: str) -> str:
        return key

    monkeypatch.setattr(voice_levels, "store_voice_preview", store)
    yield engine


async def _nothing_else_waits() -> None:
    async with admin_session() as session:
        await session.execute(
            text(
                "UPDATE platform_voice_catalog SET speech_level_at = now() "
                "WHERE speech_level_at IS NULL"
            )
        )


async def test_a_voice_on_offer_is_measured_once_and_its_sample_replaced(
    speaks: _Speaks, hosted_rows: CatalogueRows
) -> None:
    await _nothing_else_waits()
    made = await hosted_rows.add("byok", vendor_id="lv-made", preview=True)
    chosen = await hosted_rows.add("byok", vendor_id="lv-chosen", preview=True)
    off = await hosted_rows.add("byok", vendor_id="lv-off", state="disabled")
    silent = await hosted_rows.add("byok", vendor_id="lv-silent")
    refused = await hosted_rows.add("byok", vendor_id="lv-refused")
    async with admin_session() as session:
        await session.execute(
            text("UPDATE platform_voice_catalog SET preview_source = 'vendor' WHERE voice_id = :v"),
            {"v": made},
        )
    before = (await _held(chosen))[2]
    speaks.levels = {"lv-made": -33.14, "lv-chosen": -20.0}
    speaks.dumb = {"lv-refused"}
    assert await voice_levels.measure_voice_levels({}) == 2
    assert sorted(speaks.previews) == ["lv-chosen", "lv-made", "lv-silent"]
    assert await _held(made) == (
        -33.14,
        True,
        storage.voice_sample_key(made, "hi-IN"),
        "vendor",
    )
    assert await _held(chosen) == (-20.0, True, before, "upload"), "a clip an operator chose stays"
    # One with no speech in its sample is not paid for again; one whose provider refused is.
    assert await _held(silent) == (None, True, None, None)
    assert (await _held(refused))[:2] == (None, False) and (await _held(off))[1] is False
    speaks.dumb, speaks.previews = set(), []
    await voice_levels.measure_voice_levels({})
    assert speaks.previews == ["lv-refused"]


async def test_a_clip_an_operator_gives_while_the_voice_is_measured_is_kept(
    speaks: _Speaks, hosted_rows: CatalogueRows, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Neither the row nor the sound under the upload's own name is written over."""
    await _nothing_else_waits()
    voice = await hosted_rows.add("byok", vendor_id="lv-race")
    upload = storage.voice_preview_key(voice)
    speaks.levels = {"lv-race": -30.0}
    speak, stored = speaks.preview_own_key_voice, []

    async def slowly(**asked: Any) -> PreviewAudio:
        audio = await speak(**asked)
        async with admin_session() as session:
            await record_preview(
                session,
                voice_id=voice,
                object_key=upload,
                content_type="audio/mpeg",
                source="upload",
            )
        return audio

    async def store(*, key: str, data: bytes, content_type: str) -> str:
        stored.append(key)
        return key

    monkeypatch.setattr(speaks, "preview_own_key_voice", slowly)
    monkeypatch.setattr(voice_levels, "store_voice_preview", store)
    assert await voice_levels.measure_voice_levels({}) == 1
    assert await _held(voice) == (-30.0, True, upload, "upload")
    assert upload not in stored


async def test_none_is_measured_where_our_loop_does_not_speak(
    hosted_rows: CatalogueRows,
) -> None:
    await hosted_rows.add("byok", vendor_id="lv-elsewhere")
    engine = HostingEngine()
    engine.name = "fake"
    with selected(engine):
        assert await voice_levels.measure_voice_levels({}) == 0
        assert engine.previews == []
