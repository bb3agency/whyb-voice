"""A call's recording as an MP3, made when somebody downloads it (founder, 2 Jan 2027).

The stored copy stays the WAV it was recorded as: the transcript, the checks of the line and a
second part of a call read it. The MP3 is made for the request and kept nowhere, so retention and
erasure have no second copy to find.
"""

from __future__ import annotations

import asyncio
import io
import wave
from array import array
from collections.abc import AsyncIterator, Iterator
from typing import Final
from weakref import WeakKeyDictionary

import lameenc

#: One channel at the rate music is sold at, which every phone app plays; a call's own 8 kHz is a
#: late addition to MP3 that some refuse. Both voices are in the one channel, so that an earphone in
#: one ear hears both.
_RATE: Final = 44_100
_KBPS: Final = 96
#: LAME's own scale, 2 the slowest and best: phone sound holds nothing the slow ones would save.
_QUALITY: Final = 7
#: Two seconds of sound at a time, so the encoder gives way to other requests in between.
_FRAMES: Final = 16_000
#: Encoding takes a processor for a moment, and the API has few.
_AT_ONCE: Final = 2
_places: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = WeakKeyDictionary()


def _mixed(frames: bytes) -> bytes:
    """Both sides in one, at the loudness each was recorded at: they seldom speak together."""
    sides = array("h", frames)
    left, right = sides[::2], sides[1::2]
    try:
        return array("h", map(int.__add__, left, right)).tobytes()
    except OverflowError:
        loud = (max(-32768, min(32767, a + b)) for a, b in zip(left, right, strict=True))
        return array("h", loud).tobytes()


def _pieces(call: wave.Wave_read) -> Iterator[bytes]:
    encoder = lameenc.Encoder()
    encoder.set_channels(1)
    encoder.set_in_sample_rate(call.getframerate())
    encoder.set_out_sample_rate(_RATE)
    encoder.set_bit_rate(_KBPS)
    encoder.set_quality(_QUALITY)
    encoder.silence()
    while frames := call.readframes(_FRAMES):
        yield bytes(encoder.encode(frames if call.getnchannels() == 1 else _mixed(frames)))
    yield bytes(encoder.flush())


async def _in_turn(call: wave.Wave_read) -> AsyncIterator[bytes]:
    places = _places.setdefault(asyncio.get_running_loop(), asyncio.Semaphore(_AT_ONCE))
    pieces = _pieces(call)
    async with places:
        while (piece := await asyncio.to_thread(next, pieces, None)) is not None:
            if piece:
                yield piece


def as_mp3(sound: bytes) -> AsyncIterator[bytes] | None:
    """`sound` as an MP3, in pieces as they are made, because a call of two hours takes longer than
    a proxy waits for a first byte. None when it is no WAV we can read: an MP3 already, another
    format a carrier recorded in, or a file cut short."""
    try:
        call = wave.Wave_read(io.BytesIO(sound))
    except (wave.Error, EOFError, RuntimeError):
        # `wave` answers a file cut inside its header with a bare `RuntimeError`.
        return None
    readable = call.getsampwidth() == 2 and call.getnchannels() <= 2
    return _in_turn(call) if readable else None


__all__ = ["as_mp3"]
