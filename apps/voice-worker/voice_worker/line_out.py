"""The agent's sound on its way to the carrier, kept a little ahead of what the caller hears.

Both carriers keep what they are sent and play it in order, and drop it when told to (Plivo's
`clearAudio`, Exotel's `clear`). Pipecat 1.18.0 stays one 20 ms piece ahead, so a piece the network
holds up for longer than that is a hole in the middle of a word: on TCP one lost packet holds up
everything behind it until it is sent again. A few pieces ahead cost nobody anything: the first
sound goes out no later, and a caller who cuts in has the rest dropped as before.

Only speech runs ahead. The office sound is made without end, and an answer queued behind a stretch
of it already sent would begin that much later.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Callable
from typing import Any, Final

from pipecat.frames.frames import (
    BotStoppedSpeakingFrame,
    Frame,
    InterruptionFrame,
    OutputAudioRawFrame,
    OutputTransportMessageUrgentFrame,
    TTSAudioRawFrame,
)
from pipecat.processors.frame_processor import FrameDirection
from pipecat.transports.websocket.fastapi import (
    FastAPIWebsocketOutputTransport,
    FastAPIWebsocketTransport,
)

#: How far ahead speech is sent. A lost packet is sent again a round trip or so after the next ones
#: arrive (RFC 8985, 6.2), which between machines in one country is well inside this. Under
#: `manners.LAST_SOUND_S`, which waits for the carrier to play what it holds before the line closes.
AHEAD_S: Final = 0.1


class Played:
    """What the phone company says it has played of the agent. After each stretch of speech Plivo is
    asked to say when it gets there ("Send a checkpoint event after playAudio events. Plivo responds
    with playedStream", docs.plivo.com audio-streaming-reference, read 27 Dec 2026). A caller who
    cannot hear the agent is then the phone company's or the phone's to explain, or ours."""

    def __init__(self, stream_id: str, *, now: Callable[[], float] = time.monotonic) -> None:
        self._stream_id, self._now = stream_id, now
        self._asked: dict[str, float] = {}
        self.asked = self.answered = 0
        self.slowest_ms = 0

    def ask(self) -> dict[str, str]:
        self.asked += 1
        name = f"said-{self.asked}"
        self._asked[name] = self._now()
        return {"event": "checkpoint", "streamId": self._stream_id, "name": name}

    def came(self, name: object) -> None:
        asked = self._asked.pop(str(name), None)
        if asked is not None:
            self.answered += 1
            self.slowest_ms = max(self.slowest_ms, round((self._now() - asked) * 1000))


class _Ahead(FastAPIWebsocketOutputTransport):
    """`_next_send_time` is here when the carrier will have played all it was sent. Pipecat puts it
    back to 0 on an interruption, which empties the carrier's queue."""

    _speech = False
    #: The caller cut in, so what is ahead of them is about to be dropped and never played.
    _cut = False
    played: Played | None = None

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        if not isinstance(frame, InterruptionFrame):
            await super().process_frame(frame, direction)
            return
        self._cut = True
        try:
            await super().process_frame(frame, direction)
        finally:
            self._cut = False

    async def push_frame(
        self, frame: Frame, direction: FrameDirection = FrameDirection.DOWNSTREAM
    ) -> None:
        if (
            self.played is not None
            and not self._cut
            and isinstance(frame, BotStoppedSpeakingFrame)
            and direction is FrameDirection.DOWNSTREAM
        ):
            await self._write_frame(OutputTransportMessageUrgentFrame(message=self.played.ask()))
        await super().push_frame(frame, direction)

    async def write_audio_frame(self, frame: OutputAudioRawFrame) -> bool:
        self._speech = isinstance(frame, TTSAudioRawFrame)
        return await super().write_audio_frame(frame)

    async def _write_audio_sleep(self) -> None:
        now = time.monotonic()
        played_until: float = max(self._next_send_time, now) + self._send_interval
        self._next_send_time = played_until  # type: ignore[assignment] # an int 0 at first
        ahead = max(AHEAD_S, self._send_interval) if self._speech else self._send_interval
        await asyncio.sleep(max(0.0, played_until - now - ahead))


class CarrierTransport(FastAPIWebsocketTransport):
    def __init__(self, *args: Any, played: Played | None = None, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._output = _Ahead(self, self._client, self._params, name=self._output_name)
        self._output.played = played


__all__ = ["AHEAD_S", "CarrierTransport", "Played"]
