"""One recorded message as a phone line carries it: one channel, 8,000 samples a second (D-1335).

Plain Python, like `loudness`: no numpy in the API or the workers. A minute takes about a second,
so it is made in a job and never while anybody waits.
"""

from __future__ import annotations

import math
from array import array
from collections.abc import Sequence
from typing import Final

from whyb_shared.loudness import bytes_of, samples_of, wav_file, wav_parts

PHONE_RATE: Final = 8000
#: How many bars a player draws a message with.
BARS: Final = 60


def _low_pass(side: int, one_of: int) -> tuple[int, ...]:
    """A windowed sinc that stops below 4 kHz. Keeping one sample of several without it folds the
    sounds above that back into the speech as a hiss."""
    cut = 0.45 / one_of
    shape = [
        (2 * cut if at == 0 else math.sin(2 * math.pi * cut * at) / (math.pi * at))
        * (0.54 + 0.46 * math.cos(math.pi * at / (side + 1)))
        for at in range(-side, side + 1)
    ]
    return tuple(round(4096 * height / sum(shape)) for height in shape)


#: By how many samples one is kept of: the rates a voice or a browser gives us, as multiples of a
#: phone's.
_WEIGHTS: Final[dict[int, tuple[int, ...]]] = {1: (1,), 2: _low_pass(9, 2), 3: _low_pass(13, 3)}


class NotSoundError(ValueError):
    """Not a 16-bit one-channel WAV file at a rate this can bring to a phone's."""


def _kept(samples: Sequence[int], one_of: int) -> array[int]:
    weights = _WEIGHTS[one_of]
    if one_of == 1:
        return array("h", samples)
    side = len(weights) // 2
    padded = array("h", bytes(2 * side)) + array("h", samples) + array("h", bytes(2 * side))
    strides = [
        (weight, padded[at : at + len(samples) : one_of])
        for at, weight in enumerate(weights)
        if weight
    ]
    mixed = [0] * len(strides[0][1])
    for weight, stride in strides:
        mixed = [so_far + weight * s for so_far, s in zip(mixed, stride, strict=True)]
    whole = sum(weights)
    return array("h", (max(-32768, min(32767, value // whole)) for value in mixed))


def to_phone(clip: bytes) -> array[int]:
    """The samples of a WAV file at the phone's rate. `NotSoundError` for anything else."""
    found = wav_parts(clip)
    if found is None or not found[1] or found[0] % PHONE_RATE:
        raise NotSoundError
    one_of = found[0] // PHONE_RATE
    if one_of not in _WEIGHTS:
        raise NotSoundError
    return _kept(samples_of(found[1]), one_of)


def message_file(clips: Sequence[array[int]], *, lead_in_s: float) -> tuple[bytes, float]:
    """The clips one after another as one WAV file, and its seconds. `lead_in_s` of silence comes
    first: a person takes a moment to bring the phone to their ear and would miss a word."""
    sound = array("h", bytes(2 * round(lead_in_s * PHONE_RATE)))
    for clip in clips:
        sound.extend(clip)
    return wav_file(PHONE_RATE, bytes_of(sound)), len(sound) / PHONE_RATE


def seconds_of(clip: bytes) -> float | None:
    """How long a WAV file this can read plays; None for one it cannot."""
    found = wav_parts(clip)
    if found is None or found[0] % PHONE_RATE or found[0] // PHONE_RATE not in _WEIGHTS:
        return None
    return len(found[1]) / 2 / found[0]


def bars_of(clip: bytes, count: int = BARS) -> list[int]:
    """How loud each part of a WAV file is, 0 to 100, its loudest part 100."""
    found = wav_parts(clip)
    samples = samples_of(found[1]) if found is not None else array("h")
    size = max(1, len(samples) // count)
    heights = [
        sum(map(abs, part)) / len(part) if (part := samples[at * size : (at + 1) * size]) else 0.0
        for at in range(count)
    ]
    top = max(heights) or 1.0
    return [round(100 * height / top) for height in heights]


def parts_of(clip: bytes, *, longest_s: float) -> list[bytes]:
    """A WAV file cut into files of at most `longest_s` seconds, in order."""
    found = wav_parts(clip)
    if found is None:
        raise NotSoundError
    rate, sound = found
    size = max(1, int(longest_s * rate)) * 2
    return [wav_file(rate, sound[at : at + size]) for at in range(0, len(sound), size)]


__all__ = [
    "BARS",
    "PHONE_RATE",
    "NotSoundError",
    "bars_of",
    "message_file",
    "parts_of",
    "seconds_of",
    "to_phone",
]
