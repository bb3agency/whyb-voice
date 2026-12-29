"""A message brought to a phone line's own sound (`whyb_shared.phone_sound`, D-1335)."""

from __future__ import annotations

import math
from array import array

import pytest
from whyb_shared.loudness import bytes_of, wav_file
from whyb_shared.phone_sound import (
    BARS,
    NotSoundError,
    bars_of,
    message_file,
    parts_of,
    seconds_of,
    to_phone,
)


def _tone(hz: int, rate: int, seconds: float = 1.0, size: int = 10_000) -> bytes:
    samples = array(
        "h",
        (int(size * math.sin(2 * math.pi * hz * n / rate)) for n in range(int(rate * seconds))),
    )
    return wav_file(rate, bytes_of(samples))


def _loudness(samples: array[int]) -> float:
    return math.sqrt(sum(s * s for s in samples) / len(samples))


@pytest.mark.parametrize("rate", [8000, 16_000, 24_000])
def test_speech_keeps_its_loudness_and_length_at_every_rate(rate: int) -> None:
    heard = to_phone(_tone(1000, rate))
    assert len(heard) == 8000
    assert _loudness(heard) == pytest.approx(10_000 / math.sqrt(2), rel=0.03)


@pytest.mark.parametrize(("hz", "rate"), [(5000, 16_000), (5000, 24_000), (9000, 24_000)])
def test_what_a_phone_cannot_carry_is_not_folded_into_the_speech(hz: int, rate: int) -> None:
    assert _loudness(to_phone(_tone(hz, rate))) < 100


@pytest.mark.parametrize("sent", [b"", b"ID3 an mp3", _tone(500, 44_100), wav_file(16_000, b"")])
def test_anything_else_is_refused(sent: bytes) -> None:
    with pytest.raises(NotSoundError):
        to_phone(sent)
    assert not seconds_of(sent)


def test_a_message_is_its_clips_in_order_after_a_moments_silence() -> None:
    sound, seconds = message_file(
        [to_phone(_tone(500, 8000, 1.0)), to_phone(_tone(500, 16_000, 0.5))], lead_in_s=0.5
    )
    assert seconds == 2.0 == seconds_of(sound)
    assert not any(to_phone(sound)[:4000]) and any(to_phone(sound)[4000:])


def test_its_bars_follow_how_loud_it_is() -> None:
    quiet, loud = (to_phone(_tone(500, 8000, size=size)) for size in (2000, 10_000))
    bars = bars_of(message_file([quiet, loud], lead_in_s=0)[0])
    assert len(bars) == BARS and max(bars) == 100
    assert all(15 <= bar <= 25 for bar in bars[1:29]) and min(bars[31:]) > 90
    assert bars_of(wav_file(8000, bytes(16_000))) == [0] * BARS


def test_a_long_one_is_cut_into_parts_that_make_it_up_again() -> None:
    parts = parts_of(_tone(500, 8000, 2.5), longest_s=1)
    assert [seconds_of(part) for part in parts] == [1.0, 1.0, 0.5]
    with pytest.raises(NotSoundError):
        parts_of(b"nothing", longest_s=1)
