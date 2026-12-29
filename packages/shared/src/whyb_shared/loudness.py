"""How loud a voice speaks, and making every voice as loud as the next.

Providers record their voices at levels 17 dB apart, so one agent is heard clearly and another has
to be strained for. A voice is measured once, from a whole sentence of it; what it needs is then
the same for all it says, so a call can add it to each piece of sound as it arrives without
waiting to hear more.

Plain Python, because the API has no numpy: a lifted sample is looked up in a table, a few
milliseconds for each second of speech. Making the table takes longer than a piece of sound may
wait, so a call has it made while it opens (`prepare`).
"""

from __future__ import annotations

import math
import struct
import sys
from array import array
from collections.abc import Sequence
from functools import lru_cache
from typing import Final

_FULL: Final = 32768
#: What one reading of the level is taken over, and how much speech a voice is judged by.
_BLOCK_S: Final = 0.05
_LEAST_SPEECH_S: Final = 0.5
#: Quieter than this is no speech at all, and this far under the speech is a pause in it.
_SILENCE_DB: Final = -60.0
_PAUSE_DB: Final = 15.0
#: Nobody hears a smaller difference, and sound left alone is sound nothing can go wrong with.
_HEARD_DB: Final = 0.5
#: Above this part of full scale a lifted sample is bent and not cut off, which would crackle.
_BEND: Final = 0.7


def _db(mean_square: float) -> float:
    return 10 * math.log10(mean_square / _FULL**2) if mean_square > 0 else -math.inf


def speech_level(samples: Sequence[int], sample_rate: int) -> float | None:
    """The level of the speech in `samples` (16-bit, one channel) in decibels under full scale,
    its pauses left out. None when there is too little speech to judge by."""
    size = int(sample_rate * _BLOCK_S)
    blocks = [
        sum(s * s for s in samples[at : at + size]) / size
        for at in range(0, len(samples) - size + 1, size)
    ]
    sounding = [b for b in blocks if _db(b) > _SILENCE_DB]
    if not sounding:
        return None
    floor = _db(sum(sounding) / len(sounding)) - _PAUSE_DB
    speech = [b for b in sounding if _db(b) > floor]
    if len(speech) * _BLOCK_S < _LEAST_SPEECH_S:
        return None
    return _db(sum(speech) / len(speech))


def gain_for(level: float, *, target: float, most: float) -> float:
    """What brings a voice from `level` to `target`, and never more than `most` either way."""
    return max(-most, min(most, target - level))


def volume_db(volume: float | None) -> float:
    """What an agent's own volume setting asks for beside the common level."""
    return 20 * math.log10(volume) if volume else 0.0


def _bent(value: float) -> int:
    size = abs(value) / _FULL
    if size > _BEND:
        size = _BEND + (1 - _BEND) * math.tanh((size - _BEND) / (1 - _BEND))
    return int(math.copysign(min(round(size * _FULL), _FULL - 1), value))


@lru_cache(maxsize=32)
def _table(tenths: int) -> array[int]:
    """Every 16-bit sample lifted by `tenths` of a decibel. A negative sample finds its own entry
    from the end, as Python counts."""
    by = 10 ** (tenths / 200)
    bends_at = min(_FULL, int(_BEND * _FULL / by) + 1)
    up = [round(s * by) for s in range(bends_at)]
    up += [_bent(s * by) for s in range(bends_at, _FULL)]
    # The lowest sample has no positive of its own, and is as loud as the highest.
    return array("h", [*up, -up[-1], *(-s for s in reversed(up[1:]))])


def _changes(gain_db: float | None) -> bool:
    return gain_db is not None and abs(gain_db) >= _HEARD_DB


def prepare(*gains_db: float | None) -> None:
    """Makes ready what `lifted` needs for these, so the first piece of sound does not wait."""
    for gain_db in gains_db:
        if gain_db is not None and _changes(gain_db):
            _table(round(gain_db * 10))


def lifted_samples(samples: Sequence[int], gain_db: float) -> array[int]:
    return array("h", map(_table(round(gain_db * 10)).__getitem__, samples))


def samples_of(pcm: bytes) -> array[int]:
    samples = array("h")
    samples.frombytes(pcm)
    if sys.byteorder == "big":
        samples.byteswap()
    return samples


def bytes_of(samples: array[int]) -> bytes:
    if sys.byteorder == "big":
        samples = array("h", samples)
        samples.byteswap()
    return samples.tobytes()


def lifted(pcm: bytes, gain_db: float | None) -> bytes:
    """`pcm` (16-bit little-endian) `gain_db` louder. Half a sample is not sound this can read, so
    it comes back as it was."""
    if gain_db is None or not _changes(gain_db) or len(pcm) % 2:
        return pcm
    return bytes_of(lifted_samples(samples_of(pcm), gain_db))


# -- whole clips -----------------------------------------------------------------------------


def wav_parts(clip: bytes) -> tuple[int, bytes] | None:
    """`(sample rate, samples)` of a 16-bit one-channel WAV file; None for anything else."""
    if clip[:4] != b"RIFF" or clip[8:12] != b"WAVE":
        return None
    at, rate = 12, 0
    while at + 8 <= len(clip):
        size = int.from_bytes(clip[at + 4 : at + 8], "little")
        body = at + 8
        if clip[at : at + 4] == b"fmt ":
            if size < 16 or len(clip) < body + 16:
                return None
            kind, channels, rate, _, _, bits = struct.unpack_from("<HHIIHH", clip, body)
            # 0xFFFE says the kind further on, and with these numbers it can only be the same.
            if kind not in (1, 0xFFFE) or channels != 1 or bits != 16:
                return None
        elif clip[at : at + 4] == b"data":
            # A streamed file does not know its length, and says the most there is or nothing.
            sound = clip[body : body + size] if size else clip[body:]
            return (rate, sound[: len(sound) // 2 * 2]) if rate else None
        at = body + size + size % 2
    return None


def wav_file(rate: int, sound: bytes) -> bytes:
    return (
        struct.pack("<4sI4s", b"RIFF", 36 + len(sound), b"WAVE")
        + struct.pack("<4sIHHIIHH", b"fmt ", 16, 1, 1, rate, rate * 2, 2, 16)
        + struct.pack("<4sI", b"data", len(sound))
        + sound
    )


def levelled_wav(clip: bytes, *, target: float, most: float) -> tuple[bytes, float | None]:
    """`clip` at `target`, with its true length in its header, and the level it came at. A clip
    this cannot read, or with no speech in it, comes back as it is, with None."""
    found = wav_parts(clip)
    if found is None:
        return clip, None
    rate, sound = found
    level = speech_level(samples_of(sound), rate)
    if level is None:
        return clip, None
    return wav_file(rate, lifted(sound, gain_for(level, target=target, most=most))), level


# -- the phone line's own sound --------------------------------------------------------------


def _from_mulaw(byte: int) -> int:
    """ITU-T G.711's mu-law, one byte to 16 bits."""
    byte = ~byte & 0xFF
    size = (((byte & 0x0F) << 3) + 0x84 << (byte >> 4 & 0x07)) - 0x84
    return -size if byte & 0x80 else size


_HEARD_AS: Final = [_from_mulaw(b) for b in range(256)]


def _mulaw(sample: int) -> int:
    """The byte that says the nearest sample."""
    return min(range(256), key=lambda byte: abs(_HEARD_AS[byte] - sample))


@lru_cache(maxsize=32)
def _mulaw_table(tenths: int) -> bytes:
    by = 10 ** (tenths / 200)
    return bytes(_mulaw(_bent(s * by)) for s in _HEARD_AS)


def levelled_mulaw(sound: bytes, sample_rate: int, *, target: float, most: float) -> bytes:
    """Headerless mu-law speech at `target`."""
    level = speech_level([_HEARD_AS[b] for b in sound], sample_rate)
    if level is None:
        return sound
    gain = gain_for(level, target=target, most=most)
    return sound if abs(gain) < _HEARD_DB else sound.translate(_mulaw_table(round(gain * 10)))


__all__ = [
    "bytes_of",
    "gain_for",
    "levelled_mulaw",
    "levelled_wav",
    "lifted",
    "lifted_samples",
    "prepare",
    "samples_of",
    "speech_level",
    "volume_db",
    "wav_file",
    "wav_parts",
]
