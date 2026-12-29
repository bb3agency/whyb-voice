"""Every voice as loud as the next (`whyb_shared.loudness`, D-1242)."""

from __future__ import annotations

import math
import struct
from array import array
from itertools import pairwise

import pytest
from whyb_shared import loudness

RATE = 8000


def _speech(size: float, *, seconds: float = 4.0, rate: int = RATE) -> list[int]:
    """Words with a pause of silence every second, peaking at `size` of full scale."""

    def at(i: int) -> int:
        spoken = i % rate < rate * 0.8
        return int(size * 32767 * math.sin(i * 0.3) * abs(math.sin(i / 900))) if spoken else 0

    return [at(i) for i in range(int(seconds * rate))]


def _pcm(samples: list[int]) -> bytes:
    return struct.pack(f"<{len(samples)}h", *samples)


def _level(pcm: bytes, rate: int = RATE) -> float:
    level = loudness.speech_level(array("h", pcm), rate)
    assert level is not None
    return level


def test_ten_times_quieter_speech_reads_twenty_decibels_lower() -> None:
    loud, quiet = (loudness.speech_level(_speech(size), RATE) for size in (0.8, 0.08))
    assert loud is not None and quiet is not None
    assert loud - quiet == pytest.approx(20, abs=0.1)


def test_a_pause_does_not_make_a_voice_quieter() -> None:
    said = _speech(0.3)
    level = loudness.speech_level(said, RATE)
    assert loudness.speech_level([*said, *[0] * RATE * 4], RATE) == pytest.approx(level)


@pytest.mark.parametrize("samples", [[], [0] * RATE, _speech(0.3, seconds=0.2)])
def test_too_little_speech_has_no_level(samples: list[int]) -> None:
    assert loudness.speech_level(samples, RATE) is None


def test_a_gain_is_never_more_than_allowed_either_way() -> None:
    assert loudness.gain_for(-33, target=-18, most=24) == 15
    assert loudness.gain_for(-60, target=-18, most=24) == 24
    assert loudness.gain_for(0, target=-18, most=10) == -10
    assert loudness.gain_for(-33, target=-18, most=0) == 0


def test_a_quiet_voice_and_a_loud_one_end_alike() -> None:
    after = []
    for size in (0.1, 0.9):
        clip = loudness.wav_file(RATE, _pcm(_speech(size)))
        made, came_at = loudness.levelled_wav(clip, target=-18, most=24)
        assert came_at is not None
        assert len(made) == len(clip)
        after.append(_level(made[44:]))
    assert after == pytest.approx([-18, -18], abs=0.2)


def test_a_lifted_peak_bends_and_never_wraps_round() -> None:
    pcm = _pcm([30000, -30000, 32767, -32768, 100, -100, 0])
    up = struct.unpack("<7h", loudness.lifted(pcm, 20))
    assert up[0] <= 32767 and up[1] == -up[0]
    assert up[2] >= up[0] and up[3] <= up[1]
    assert up[4:] == (1000, -1000, 0)


def test_every_sample_has_its_place_in_the_table() -> None:
    for gain in (-7, 0.5, 15, 24):
        table = loudness._table(round(gain * 10))
        by = 10 ** (gain / 20)
        for sample in (0, 1, 2, 500, 5000, 22000, 22938, 32766, 32767):
            assert table[sample] == loudness._bent(sample * by)
            assert table[-sample] == -table[sample]
        assert len(table) == 65536 and table[-32768] == table[-32767]
        assert all(a <= b for a, b in pairwise(table[:32768]))


def test_a_call_makes_its_tables_ready_before_the_first_sound() -> None:
    loudness._table.cache_clear()
    loudness.prepare(17.0, None, 0.2, -6.0)
    assert loudness._table.cache_info().currsize == 2, "none for what nobody would hear"
    made = loudness._table.cache_info().misses
    for gain in (17.0, None, 0.2, -6.0):
        loudness.lifted(_pcm(_speech(0.2)), gain)
    assert loudness._table.cache_info().misses == made


def test_a_piece_at_a_time_is_the_same_as_all_at_once() -> None:
    pcm = _pcm(_speech(0.2))
    pieces = [loudness.lifted(pcm[at : at + 640], 15) for at in range(0, len(pcm), 640)]
    assert b"".join(pieces) == loudness.lifted(pcm, 15)


@pytest.mark.parametrize("gain", [None, 0.0, 0.4, -0.4])
def test_a_difference_nobody_hears_changes_nothing(gain: float | None) -> None:
    pcm = _pcm(_speech(0.2))
    assert loudness.lifted(pcm, gain) is pcm


def test_half_a_sample_is_left_as_it_came() -> None:
    assert loudness.lifted(b"\x01\x02\x03", 12) == b"\x01\x02\x03"


def test_a_streamed_file_is_given_its_true_length() -> None:
    sound = _pcm(_speech(0.3))
    clip = bytearray(loudness.wav_file(RATE, sound))
    clip[40:44] = b"\xff\xff\xff\xff"
    made, _ = loudness.levelled_wav(bytes(clip), target=-18, most=24)
    assert int.from_bytes(made[40:44], "little") == len(sound)


def _header(*, kind: int = 1, channels: int = 1, bits: int = 16) -> bytes:
    clip = bytearray(loudness.wav_file(RATE, _pcm(_speech(0.3))))
    struct.pack_into("<HH", clip, 20, kind, channels)
    struct.pack_into("<H", clip, 34, bits)
    return bytes(clip)


@pytest.mark.parametrize(
    "clip",
    [
        b"ID3audio",
        b"",
        _header(kind=7),
        _header(channels=2),
        _header(bits=8),
        loudness.wav_file(RATE, b"\0" * RATE * 2),
        b"RIFF\x00\x00\x00\x00WAVE",
        b"RIFF\x00\x00\x00\x00WAVEfmt \x04\x00\x00\x00abcd",
        b"RIFF\x00\x00\x00\x00WAVEdata\x04\x00\x00\x00abcd",
    ],
)
def test_a_clip_it_cannot_read_comes_back_as_it_is(clip: bytes) -> None:
    assert loudness.levelled_wav(clip, target=-18, most=24) == (clip, None)


def test_the_phone_lines_own_sound_is_levelled_too() -> None:
    quiet = bytes(map(loudness._mulaw, _speech(0.1, seconds=1.0)))
    made = loudness.levelled_mulaw(quiet, RATE, target=-18, most=24)
    level = loudness.speech_level([loudness._HEARD_AS[b] for b in made], RATE)
    assert level == pytest.approx(-18, abs=0.5)
    assert loudness.levelled_mulaw(b"\xff" * RATE, RATE, target=-18, most=24) == b"\xff" * RATE
    assert loudness.levelled_mulaw(made, RATE, target=-18, most=24) is made


def test_mu_law_is_read_as_g711_says() -> None:
    assert [loudness._HEARD_AS[b] for b in (0x00, 0x80, 0xFF, 0x7F)] == [-32124, 32124, 0, 0]


def test_an_agents_own_volume_is_asked_for_beside_the_common_level() -> None:
    assert loudness.volume_db(None) == 0
    assert loudness.volume_db(2.0) == pytest.approx(6.02, abs=0.01)
