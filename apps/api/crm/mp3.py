"""A call's recording as an MP3, made when somebody downloads it (founder, 2 Jan 2027).

The stored copy stays the WAV it was recorded as: the transcript, the checks of the line and a
second part of a call read it. The MP3 is made for the request and kept nowhere, so retention and
erasure have no second copy to find.
"""

from __future__ import annotations

import asyncio
import io
import wave
from collections.abc import Awaitable, Callable
from typing import Final
from weakref import WeakKeyDictionary

import lameenc

#: Phone apps play MPEG-2 (16 kHz and up) everywhere; a call's own 8 kHz is MPEG-2.5, which some
#: refuse.
_RATE_MIN: Final = 16_000
#: Clear speech on both sides at under a megabyte a minute.
_KBPS_A_CHANNEL: Final = 48
#: About a second of sound, so the encoder gives way to other requests between two pieces.
_FRAMES: Final = 8_000
#: Encoding takes a processor for a moment, and the API has few.
_AT_ONCE: Final = 2
_places: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = WeakKeyDictionary()


def _encoded(sound: bytes) -> bytes:
    try:
        with wave.open(io.BytesIO(sound), "rb") as call:
            if call.getsampwidth() != 2 or call.getnchannels() > 2:
                return sound
            encoder = lameenc.Encoder()
            encoder.set_channels(call.getnchannels())
            encoder.set_in_sample_rate(call.getframerate())
            encoder.set_out_sample_rate(max(call.getframerate(), _RATE_MIN))
            encoder.set_bit_rate(_KBPS_A_CHANNEL * call.getnchannels())
            encoder.silence()
            out = bytearray()
            while frames := call.readframes(_FRAMES):
                out += encoder.encode(frames)
            out += encoder.flush()
    except (wave.Error, EOFError, RuntimeError):
        # An MP3 already, another format a carrier recorded in, or a file cut short, which `wave`
        # answers with a bare `RuntimeError`.
        return sound
    return bytes(out)


async def as_mp3(read: Callable[[], Awaitable[bytes | None]]) -> bytes | None:
    """The sound `read` brings, as an MP3; as it is when it is no WAV we can read, and None when
    there is none. Read inside the turn too, because an hour's call is a hundred megabytes."""
    places = _places.setdefault(asyncio.get_running_loop(), asyncio.Semaphore(_AT_ONCE))
    async with places:
        sound = await read()
        return None if sound is None else await asyncio.to_thread(_encoded, sound)


__all__ = ["as_mp3"]
