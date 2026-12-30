"""Plivo's Mayna hears the call, and Sarvam takes over inside it (D-1173).

Two stages in a row: `Mayna`, and behind it Sarvam's own service asleep
(`providers.StandInHearing`), which opens no socket and costs nothing until it is given the call.
What the stages after them are told, and in what order, is what Sarvam's service tells them.

THE WAIT BEFORE A TURN ENDS IS KEPT HERE. Mayna ends a phrase on at most 192 ms of quiet, and a
caller who stops for breath has not finished. A phrase's words are therefore passed on at once as
words so far, which lets the model begin, and the turn ends only once the client's own quiet
(`HearingConfig.silence_ms`) is over; a phrase begun before that is joined to the ones before it.

ONE SWITCH A CALL, AND NOTHING HEARD TWICE. Sound is kept until a final covers it. A passing fault
is given one new stream, which is sent what was kept. Anything else, a second fault, a fault other
calls of this process are having too, or more kept sound than Mayna would catch up with (it takes
1.25 times real time) gives the call to Sarvam, with that sound and the words already final. The
switch travels down the pipeline as a frame (`TakesOver`), so each piece of sound is before it or
after it.

VENDOR-PUBLISHED: plivo.com/docs/models/speech-to-text, `api/realtime`, `concepts/realtime` and
`troubleshooting/errors`, read 22 Dec 2026.
"""

from __future__ import annotations

import asyncio
import json
import math
import time
from collections import Counter, deque
from collections.abc import Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass
from typing import Any, Final

import httpx
from loguru import logger
from pipecat.frames.frames import (
    CancelFrame,
    DataFrame,
    EndFrame,
    Frame,
    InputAudioRawFrame,
    InterimTranscriptionFrame,
    ProposedUserStartedSpeakingFrame,
    ProposedUserStoppedSpeakingFrame,
    SystemFrame,
    TranscriptionFrame,
)
from pipecat.processors.frame_processor import (
    FrameDirection,
    FrameProcessor,
    FrameProcessorSetup,
)
from pipecat.transcriptions.language import Language
from pipecat.utils.time import time_now_iso8601
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed, InvalidHandshake, InvalidStatus
from whyb_shared import mayna_hearing
from whyb_shared.call_language import FULL_SENTENCE_WORDS, asks_for_language, base_of

from voice_worker.ledger import CallLedger
from voice_worker.settings import BYTES_PER_SECOND, SAMPLE_RATE
from voice_worker.tls import shared_tls
from voice_worker.voice_links import PLIVO_WHY, Why

#: A stream not open by then is not waited for: the caller is already on the line.
_OPEN_S: Final = 2.0
_AGAIN_WAIT_S: Final = 0.2
_CLOSE_S: Final = 0.3
_SEND_S: Final = 1.0
#: More unheard sound than this goes to Sarvam and not to a new stream: at 1.25 times real time,
#: two seconds of it are eight behind the caller.
_REOPENS_WITH: Final = 2 * BYTES_PER_SECOND
#: Kept of a quiet line: Mayna says that speech began only once it has lasted a while, 0.4 s in the
#: run its page shows.
_QUIET_KEPT: Final = BYTES_PER_SECOND
#: Kept at the most: longer than its longest phrase.
_MOST_KEPT: Final = 30 * BYTES_PER_SECOND
_PIECE: Final = BYTES_PER_SECOND * mayna_hearing.PIECE_MS_MAX // 1000
_PIECE_LEAST: Final = BYTES_PER_SECOND * mayna_hearing.PIECE_MS_LEAST // 1000
#: It closes a stream after about ten seconds with nothing sent.
_KEEP_ALIVE_S: Final = 4.0
#: The line has been loud for this long with not a word from Mayna: it is asked whether it is there,
#: and has this long to answer.
_LOUD_UNANSWERED_MS: Final = 2000
_SILENT_S: Final = 4.0
_ANSWERS_WITHIN_S: Final = 1.5
_LOOK_EVERY_S: Final = 0.5
#: A phrase whose end was told and whose final words have not come.
_FINAL_WAIT_S: Final = 1.0
#: A phrase cut at 25 seconds: the next one begins at once, unless the caller stopped just then.
_CUT_WAIT_S: Final = 1.5
#: A scrap heard again has this long, and is no longer than this. ESTIMATE: Plivo states no time.
_AGAIN_S: Final = 1.2
_AGAIN_MOST: Final = 6 * BYTES_PER_SECOND
#: Kept before a phrase begins, whose first sound its own mark may miss.
_BEFORE_PHRASE_S: Final = 0.2
#: Words sent this shortly before their turn's end would lose it to the interruption they make
#: (`keypad`).
INTERRUPTS_FOR_S: Final = 0.15

#: This process's streams that failed lately. With as many as this from other calls inside the time,
#: the trouble is Mayna's, and a new stream would only cost the caller its opening.
_LATELY: Final[deque[float]] = deque(maxlen=20)
_LATELY_S: Final = 30.0
_MANY: Final = 2

_PASSING: Final = frozenset({"at_capacity", "auth_unavailable", "backend_error"})
#: Closed for something in what was sent, which a new stream would be sent again.
_REFUSED_CLOSES: Final = (1008, 1009)


@dataclass(frozen=True, slots=True)
class _Lost:
    why: Why
    #: A new stream may well work.
    passing: bool


@dataclass
class HeardNothing(DataFrame):
    """The recogniser's last word on what it called speech is that there were no words in it, which
    it may have shown some of on the way."""

    interruptible: bool = False


@dataclass
class TakesOver(SystemFrame):
    """Sarvam hears from here on, `sound` first: all that no final of Mayna's covers."""

    sound: bytes
    #: The caller is in the middle of a turn that the stages after this were told of. `said` is
    #: final and is not in `sound`; `partly` is what Mayna had made of `sound`.
    in_turn: bool = False
    said: str = ""
    partly: str = ""


def _refused(exc: InvalidStatus) -> _Lost:
    code = ""
    with suppress(ValueError, AttributeError):
        code = str(json.loads(exc.response.body or b"").get("code") or "")
    if code not in PLIVO_WHY and exc.response.status_code in (401, 403):
        code = "unauthorized"
    elif code not in PLIVO_WHY and exc.response.status_code == 429:
        code = "concurrency_limit"
    elif code not in PLIVO_WHY and exc.response.status_code in (502, 503):
        code = "backend_error"
    # Their support asks for it, and it is no secret.
    logger.bind(
        status=exc.response.status_code, code=code, api_id=exc.response.headers.get("api-id")
    ).warning("mayna_refused")
    return _Lost(PLIVO_WHY.get(code, "error"), code in _PASSING)


def _sureness(found: Mapping[str, Any]) -> list[float]:
    """How sure it was of each word of `found`, or of the whole where it does not say by word."""
    words = [w["confidence"] for w in found.get("words") or () if "confidence" in w]
    whole = found.get("confidence")
    return [float(each) for each in words or ([whole] if whole is not None else [])]


def _others_fail() -> bool:
    """Notes one more failing stream, and says whether several failed just before it."""
    now = time.monotonic()
    before = sum(now - at <= _LATELY_S for at in _LATELY)
    _LATELY.append(now)
    return before >= _MANY


class Mayna(FrameProcessor):
    def __init__(
        self,
        ledger: CallLedger,
        *,
        url: str,
        headers: Mapping[str, str],
        silence_ms: int,
        spoken: Sequence[str],
        once: str = "",
    ) -> None:
        """`once`: where one piece of sound is heard by itself; empty never asks."""
        super().__init__(name="mayna")
        self._once, self._spoken = once, tuple(spoken)
        self._ledger = ledger
        self._url, self._headers = url, dict(headers)
        self._tls = shared_tls() if url.startswith("wss://") else None
        self._rest_s = max(0, silence_ms - mayna_hearing.quiet_ms(silence_ms)) / 1000
        self._tags = {mayna_hearing.base_language(tag): tag for tag in reversed(spoken)}

        self._life: asyncio.Task[None] | None = None
        self._socket: ClientConnection | None = None
        self._opened_at = 0.0
        #: What the streams before this one came to, each rounded up.
        self._billed_s = 0
        self._quit: _Lost | None = None
        self._sent_at = self._word_at = 0.0
        self._loud_before_ms = 0.0
        self._asked_at: float | None = None

        #: Sound no final covers, where it begins on the stream's own clock, and how much of its
        #: end has not been sent.
        self._kept = bytearray()
        self._kept_from_s = 0.0
        self._unsent = 0
        #: Finals that end before this were answered already.
        self._answered_to_s = 0.0

        #: The stages after this were told that the caller speaks.
        self._turn = False
        self._said: list[str] = []
        #: The phrase being said: the words so far, and whether it is still being said.
        self._partly = ""
        self._speaking = False
        self._languages: Counter[str] = Counter()
        #: How sure it was of each word, and the sound of the phrases they came from.
        self._sure: list[float] = []
        self._sound = bytearray()
        self._words_at = 0.0
        self._ending: asyncio.Task[None] | None = None
        self._telling = asyncio.Lock()
        #: Why Sarvam is to take over, and whether it has been told.
        self._gives_over: Why | None = None
        self._given = False

    # -- the pipeline --------------------------------------------------

    async def setup(self, setup: FrameProcessorSetup) -> None:  # type: ignore[override]
        await super().setup(setup)
        # Beside the pipeline: the opening does not wait for the hearing.
        self._life = self.create_task(self._hear(), "hear")

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if isinstance(frame, InputAudioRawFrame) and not self._given:
            await self._take(frame.audio)
        elif isinstance(frame, EndFrame | CancelFrame):
            await self._stop()
        await self.push_frame(frame, direction)

    async def cleanup(self) -> None:
        await self._stop()
        await super().cleanup()

    async def _stop(self) -> None:
        for task in (self._life, self._ending):
            if task is not None and not task.done():
                await self.cancel_task(task)
        self._life = self._ending = None
        await self._close()

    # -- the sound --------------------------------------------------

    async def _take(self, sound: bytes) -> None:
        if self._gives_over is not None:
            await self._give_over()
            return
        self._kept += sound
        self._unsent += len(sound)
        if len(self._kept) > _MOST_KEPT:
            self._forget(len(self._kept) - _MOST_KEPT)
        socket = self._socket
        if socket is None:
            return
        try:
            async with asyncio.timeout(_SEND_S):
                while self._unsent >= _PIECE_LEAST:
                    at = len(self._kept) - self._unsent
                    piece = bytes(self._kept[at : at + _PIECE])
                    self._unsent -= len(piece)
                    await socket.send(piece)
        except ConnectionClosed:
            return  # `_listen` knows why.
        except TimeoutError:
            self._break(_Lost("slow", True))
            return
        self._sent_at = time.monotonic()
        if self._ledger.hearing_from_ms is None:
            self._ledger.hearing_from_ms = self._ledger.now_ms()
        self._count()
        if not (self._speaking or self._partly) and len(self._kept) > _QUIET_KEPT:
            self._forget(len(self._kept) - _QUIET_KEPT)

    def _forget(self, size: int) -> None:
        size = min(size - size % 2, len(self._kept))
        if size <= 0:
            return
        del self._kept[:size]
        self._kept_from_s += size / BYTES_PER_SECOND
        self._unsent = min(self._unsent, len(self._kept))

    def _heard_to(self, end_s: float) -> None:
        """A final covers the sound up to `end_s` of the stream."""
        self._forget(round((end_s - self._kept_from_s) * BYTES_PER_SECOND))

    # -- the stream --------------------------------------------------

    async def _hear(self) -> None:
        opened_again = False
        while True:
            try:
                lost = await self._stream()
            except Exception as exc:
                logger.opt(exception=exc).error("mayna_broke")
                lost = _Lost("error", False)
            if (
                opened_again
                or not lost.passing
                or len(self._kept) > _REOPENS_WITH
                or _others_fail()
            ):
                break
            opened_again = True
            logger.bind(why=lost.why).warning("mayna_opened_again")
            await asyncio.sleep(_AGAIN_WAIT_S)
        logger.bind(why=lost.why).warning("hearing_stand_in")
        self._ledger.hearing_stand_in_why = lost.why
        self._gives_over = lost.why

    async def _stream(self) -> _Lost:
        """One stream, from its opening to its end."""
        try:
            async with asyncio.timeout(_OPEN_S):
                socket = await connect(
                    self._url,
                    additional_headers=self._headers,
                    ssl=self._tls,
                    open_timeout=None,
                    close_timeout=_CLOSE_S,
                    compression=None,
                )
        except InvalidStatus as exc:
            return _refused(exc)
        except TimeoutError:
            return _Lost("slow", True)
        except (OSError, InvalidHandshake):
            return _Lost("refused", True)
        now = time.monotonic()
        self._opened_at = self._sent_at = self._word_at = now
        self._loud_before_ms, self._asked_at = self._ledger.caller_loud_ms, None
        self._quit = None
        self._kept_from_s = self._answered_to_s = 0.0
        self._unsent = len(self._kept)
        if self._turn:
            # Begun on the stream before. What this one makes of the same sound may be nothing.
            self._ends_in(_CUT_WAIT_S + self._rest_s + self._unsent / BYTES_PER_SECOND)
        self._socket = socket
        watching = self.create_task(self._watch(socket), "watch")
        try:
            return await self._listen(socket)
        finally:
            await self.cancel_task(watching)
            await self._close()

    async def _close(self) -> None:
        socket, self._socket = self._socket, None
        if socket is None:
            return
        self._opened_at, opened = 0.0, self._opened_at
        self._billed_s += math.ceil(time.monotonic() - opened)
        self._count()
        with suppress(Exception):
            await socket.close()

    def _count(self) -> None:
        """What Plivo charges for: every second connected, begun ones too."""
        running = math.ceil(time.monotonic() - self._opened_at) if self._opened_at else 0
        self._ledger.spend.mayna_seconds = self._billed_s + running

    def _break(self, lost: _Lost) -> None:
        self._quit = lost
        if self._socket is not None:
            self._socket.transport.abort()

    async def _listen(self, socket: ClientConnection) -> _Lost:
        code = ""
        with suppress(ConnectionClosed):
            async for raw in socket:
                self._word_at, self._asked_at = time.monotonic(), None
                self._loud_before_ms = self._ledger.caller_loud_ms
                if not isinstance(raw, str):
                    continue
                message = json.loads(raw)
                if message.get("type") == "error":
                    code = str(message.get("code") or "")
                    logger.bind(code=code, api_id=message.get("api_id")).warning("mayna_error")
                else:
                    await self._told(message)
        if self._quit is not None:
            return self._quit
        if code and code != "invalid_request":
            return _Lost(PLIVO_WHY.get(code, "error"), code in _PASSING)
        # An idle stream is closed with `invalid_request` and 1011, and may be opened again.
        return _Lost("lost", socket.close_code not in _REFUSED_CLOSES)

    async def _watch(self, socket: ClientConnection) -> None:
        """Keeps a quiet stream open, and finds out one that has stopped answering."""
        while True:
            await asyncio.sleep(_LOOK_EVERY_S)
            now = time.monotonic()
            if self._asked_at is not None:
                if now - self._asked_at >= _ANSWERS_WITHIN_S:
                    self._break(_Lost("slow", False))
                    return
                continue
            loud = self._ledger.caller_loud_ms - self._loud_before_ms
            with suppress(ConnectionClosed):
                if loud >= _LOUD_UNANSWERED_MS and now - self._word_at >= _SILENT_S:
                    self._asked_at = now
                    await socket.send(mayna_hearing.FINALIZE)
                elif now - self._sent_at >= _KEEP_ALIVE_S:
                    self._sent_at = now
                    await socket.send(mayna_hearing.KEEP_ALIVE)

    # -- what it says --------------------------------------------------

    async def _told(self, message: dict[str, Any]) -> None:
        match message.get("type"):
            case "SpeechStarted":
                self._speaking = True
                await self._goes_on()
            case "SpeechStopped":
                self._speaking = False
                # Its words come with it or just after.
                self._ends_in(self._rest_s + (_FINAL_WAIT_S if self._partly else 0.0))
            case "Results":
                await self._words(message)

    async def _words(self, message: dict[str, Any]) -> None:
        found = message["channel"]["alternatives"][0]
        text = str(found.get("transcript") or "").strip()
        end_s = float(message["start"]) + float(message["duration"])
        if not message.get("is_final"):
            if text:
                self._partly = text
                await self._goes_on()
                await self._so_far()
                if not self._speaking:
                    self._ends_in(self._rest_s + _FINAL_WAIT_S)
            return
        if end_s <= self._answered_to_s:
            return
        if text and self._once:
            since_s = float(message["start"]) - _BEFORE_PHRASE_S - self._kept_from_s
            upto_s = end_s - self._kept_from_s
            first, last = (max(0, round(s * SAMPLE_RATE)) * 2 for s in (since_s, upto_s))
            self._sound += self._kept[first:last]
        self._heard_to(end_s)
        self._partly = ""
        if text:
            self._languages.update(
                str(word.get("language") or "") for word in found.get("words") or ()
            )
            self._sure += _sureness(found)
            self._said.append(text)
            await self._goes_on()
            await self._so_far()
        if message.get("speech_final"):
            self._speaking = False
            self._ends_in(self._rest_s)
        elif self._turn:
            self._ends_in(_CUT_WAIT_S + self._rest_s)

    async def _goes_on(self) -> None:
        """The caller speaks: a turn begins, or the one that was about to end goes on."""
        ending, self._ending = self._ending, None
        if ending is not None:
            await self.cancel_task(ending)
        if self._turn:
            return
        self._turn = True
        async with self._telling:
            await self.push_frame(ProposedUserStartedSpeakingFrame())

    async def _so_far(self) -> None:
        text = " ".join([*self._said, *([self._partly] if self._partly else [])])
        if not self._words_at:
            self._words_at = time.monotonic()
        async with self._telling:
            await self.push_frame(
                InterimTranscriptionFrame(text, "", time_now_iso8601(), self._language())
            )

    def _language(self) -> Language | None:
        """The turn's. English is mixed into every Indian language, so it is the turn's only when
        nothing else is in it."""
        counted = {code: n for code, n in self._languages.items() if code and code != "en"}
        code = max(counted, key=lambda each: counted[each]) if counted else ""
        code = code or ("en" if self._languages["en"] else next(reversed(self._tags), ""))
        tag = self._tags.get(code) or ("en-IN" if code == "en" else "")
        with suppress(ValueError):
            return Language(tag)
        return None

    def _ends_in(self, seconds: float) -> None:
        if not self._turn:
            return
        if self._ending is not None:
            self._ending.cancel()
        self._ending = self.create_task(self._end_after(seconds), "end-of-turn")

    async def _end_after(self, seconds: float) -> None:
        await asyncio.sleep(seconds)
        # From here on nothing calls it off: half a turn's end would leave the caller unanswered.
        self._ending = None
        await self._end_turn()

    async def _end_turn(self) -> None:
        if self._partly:
            # Its final never came. The sound of it is answered now, and is not to be heard again.
            self._said.append(self._partly)
            self._answered_to_s = self._kept_from_s + (
                (len(self._kept) - self._unsent) / BYTES_PER_SECOND
            )
            self._heard_to(self._answered_to_s)
        text, language = " ".join(self._said), self._language()
        sure, sound = self._sure, bytes(self._sound)
        self._sure, self._sound = [], bytearray()
        self._ledger.heard_sure = sum(sure) / len(sure) if sure else None
        lasting = time.monotonic() - self._words_at < INTERRUPTS_FOR_S
        self._turn = self._speaking = False
        self._said, self._partly, self._words_at = [], "", 0.0
        self._languages.clear()
        stopped = ProposedUserStoppedSpeakingFrame()
        if lasting:
            stopped.interruptible = False
        async with self._telling:
            await self.push_frame(stopped)
            if not text:
                await self.push_frame(HeardNothing())
                return
            again = await self._hear_scrap(text, language, sound)
            if again is not None:
                text, language = again
            if self._ledger.heard_sure is not None:
                # What `speech_stops` may take for doubtful is to be set from these.
                logger.bind(
                    sure=round(self._ledger.heard_sure, 2),
                    words=len(text.split()),
                    language=str(language or ""),
                ).info("heard")
            heard = TranscriptionFrame(text, "", time_now_iso8601(), language, finalized=True)
            if lasting:
                heard.interruptible = False
            await self.push_frame(heard)

    # -- a scrap in another language --------------------------------------------------

    async def _hear_scrap(
        self, text: str, language: Language | None, sound: bytes
    ) -> tuple[str, Language | None] | None:
        """A word or two in another of the agent's languages than the call is in, heard again with
        that one alone named. Mayna is told them all and has none to prefer, and on the call of
        30 Dec 2026 made a Telugu scrap of Hindi words. Whichever hearing it was surer of stands, so
        a caller who did change language is not heard as saying something else."""
        speaks = self._ledger.language
        if not speaks or base_of(speaks) == "en":
            # English words are heard in any of them, so an English opening says nothing.
            speaks = self._spoken[0]
        found = base_of(str(language or ""))
        if (
            not self._once
            or not sound
            or len(sound) > _AGAIN_MOST
            or len(text.split()) >= FULL_SENTENCE_WORDS
            or found in ("", "en", base_of(speaks))
            or base_of(speaks) == "en"
            or asks_for_language(text, self._spoken) is not None
        ):
            return None
        asked = mayna_hearing.asked_languages([speaks])
        if asked is None:
            return None
        told = logger.bind(found=found, language=speaks, sure=self._ledger.heard_sure)
        try:
            async with (
                asyncio.timeout(_AGAIN_S),
                httpx.AsyncClient(timeout=_AGAIN_S, verify=shared_tls()) as http,
            ):
                answered = await http.post(
                    self._once,
                    params=mayna_hearing.once_arguments(asked, sample_rate=SAMPLE_RATE),
                    headers={**self._headers, "Content-Type": "application/octet-stream"},
                    content=sound,
                )
            answered.raise_for_status()
            self._billed_s += math.ceil(len(sound) / BYTES_PER_SECOND)
            self._count()
            channel = answered.json()["channels"][0]
            again = str(channel.get("transcript") or "").strip()
            sureness = _sureness(channel)
        except (httpx.HTTPError, TimeoutError, ValueError, KeyError, IndexError, TypeError) as exc:
            told.bind(error=type(exc).__name__).warning("scrap_not_heard_again")
            return None
        sure = sum(sureness) / len(sureness) if sureness else 0.0
        better = bool(again) and sure > (self._ledger.heard_sure or 0.0)
        told.bind(again=round(sure, 2), taken=better).info("scrap_heard_again")
        if not better:
            return None
        self._ledger.heard_sure = sure
        with suppress(ValueError):
            return again, Language(speaks)
        return again, language

    # -- giving the call over --------------------------------------------------

    async def _give_over(self) -> None:
        self._given = True
        # How sure it was says nothing of what the next recogniser hears.
        self._ledger.heard_sure = None
        sound = bytes(self._kept)
        self._kept.clear()
        if not (self._turn and (self._speaking or self._partly)):
            # Nothing is being said. A turn about to end does so here, with the words it has.
            await self.push_frame(TakesOver(sound))
            return
        ending, self._ending = self._ending, None
        if ending is not None:
            await self.cancel_task(ending)
        self._turn = False
        await self.push_frame(
            TakesOver(sound, in_turn=True, said=" ".join(self._said), partly=self._partly)
        )


__all__ = ["INTERRUPTS_FOR_S", "HeardNothing", "Mayna", "TakesOver"]
