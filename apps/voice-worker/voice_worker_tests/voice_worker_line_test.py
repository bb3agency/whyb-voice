"""The caller's line is measured where the carrier's sound comes in (`whyb_shared.line_quality`)."""

from __future__ import annotations

import base64
import json
from types import SimpleNamespace
from typing import Any

import numpy as np
import pytest
from pipecat.frames.frames import (
    InputAudioRawFrame,
    InterimTranscriptionFrame,
    OutputAudioRawFrame,
    TextFrame,
    TranscriptionFrame,
)
from voice_worker import measure_line
from voice_worker.carrier import CarrierStream, LateAudio, framing
from voice_worker.gauges import Gauges
from whyb_shared.line_quality import CallerLine, LineLimits

PLIVO = CarrierStream("plivo", "stream", "call")
EXOTEL = CarrierStream("exotel", "stream", "call")


class _Line(CallerLine):
    def __init__(self) -> None:
        super().__init__()
        self.came: list[tuple[int, object]] = []
        self.went: list[int] = []

    def caller(self, pcm: bytes, stamp: object = None) -> None:
        self.came.append((len(pcm), stamp))

    def agent(self, pcm: bytes) -> None:
        self.went.append(len(pcm))


async def _stopped() -> None:
    return None


def _framed(stream: CarrierStream, line: CallerLine | None) -> Any:
    phone: Any = framing(stream, _stopped, LateAudio(), line)
    # What the transport's set-up gives it.
    phone._sample_rate = 8000
    return phone


def _plivo(payload: bytes, stamp: str) -> str:
    media = {"payload": base64.b64encode(payload).decode(), "timestamp": stamp, "chunk": 1}
    return json.dumps({"event": "media", "media": media})


async def test_plivos_sound_is_measured_with_its_stamp_and_still_reaches_the_call() -> None:
    line = _Line()
    phone = _framed(PLIVO, line)
    frame = await phone.deserialize(_plivo(b"\x7f" * 160, "1766000000000"))
    assert isinstance(frame, InputAudioRawFrame)
    assert line.came == [(320, "1766000000000")]
    await phone.deserialize(json.dumps({"event": "dtmf", "dtmf": {"digit": "5"}}))
    assert len(line.came) == 1


async def test_exotels_sound_is_measured_without_a_stamp() -> None:
    line = _Line()
    phone = _framed(EXOTEL, line)
    media = {"payload": base64.b64encode(bytes(1600)).decode(), "timestamp": "200", "chunk": "2"}
    await phone.deserialize(json.dumps({"event": "media", "stream_sid": "s", "media": media}))
    assert line.came == [(1600, None)]


@pytest.mark.parametrize("stream", [PLIVO, EXOTEL])
async def test_the_agents_sound_is_told_too_and_still_goes_out(stream: CarrierStream) -> None:
    line = _Line()
    phone = _framed(stream, line)
    sound = OutputAudioRawFrame(audio=b"\x10\x27" * 160, sample_rate=8000, num_channels=1)
    assert await phone.serialize(sound)
    await phone.serialize(TextFrame("not sound"))
    assert line.went == [320]


async def test_a_call_without_a_line_to_measure_is_framed_as_ever() -> None:
    phone = _framed(PLIVO, None)
    assert await phone.deserialize(_plivo(b"\x7f" * 160, "1766000000000"))


async def test_words_of_the_recogniser_are_told_to_the_line() -> None:
    heard: list[bool] = []
    gauges = Gauges({}, words=lambda: heard.append(True))

    async def passes(frame: Any) -> None:
        await gauges.on_push_frame(SimpleNamespace(frame=frame))  # type: ignore[arg-type]

    await passes(InterimTranscriptionFrame("a", "u", "t"))
    await passes(TranscriptionFrame("a b", "u", "t"))
    await passes(TextFrame("the agent's"))
    assert len(heard) == 2


def _speech(seed: int) -> measure_line.Sound:
    """Stand-in speech: harmonics in syllables."""
    rng, parts = np.random.default_rng(seed), []
    for _ in range(25):
        size = int(rng.uniform(0.12, 0.28) * 8000)
        turn = 2 * np.pi * rng.uniform(110, 220) * np.arange(size) / 8000
        swell = np.minimum(1, np.minimum(np.arange(size) / 60, (size - np.arange(size)) / 400))
        parts += [
            swell * (np.sin(turn) + np.sin(3 * turn) / 2),
            np.zeros(int(rng.choice([0, 500]))),
        ]
    return np.concatenate(parts)


def test_the_bench_tells_a_good_line_from_a_bad_one() -> None:
    clips, limits = [[_speech(1)], [_speech(2)]], LineLimits()

    def states(**made: Any) -> set[str]:
        sound = measure_line.condition(clips, np.random.default_rng(3), **made)
        return {spell.state for spell in measure_line.heard(sound, limits)[0].spells}

    assert states() == set()
    assert states(road_db=-41.0) == set()
    assert states(last=measure_line.dropped(60, 20)) == {"broken"}
    assert states(level_db=-24.0) == {"quiet"}


def test_mu_law_there_and_back_keeps_a_voice_and_the_digital_silence() -> None:
    sound = np.array([0.0, 100.0, -1000.0, 30000.0])
    back = measure_line.mu_law(sound)
    assert back[0] == 0
    assert np.allclose(back[1:], sound[1:], rtol=0.06)
