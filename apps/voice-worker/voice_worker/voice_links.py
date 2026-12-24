"""A voice provider's socket, held open for a whole call and asked for one piece at a time.

`LinkedVoice` (`gnani.py`) speaks through two of these, its own and the Sarvam stand-in's. Both
are opened while the call is set up and again whenever they close, so a piece of speech never
waits for a handshake that could have been made before it.

ONE REQUEST A SOCKET, AND ONE OF GNANI'S OR SARVAM'S WITH AN UNFINISHED REQUEST IS NEVER USED
AGAIN. Neither has a message that stops a request, and their sound carries no name, so what was
still coming for a sentence the caller cut off would be heard as the next one. `say` therefore
drops the socket unless the request ran to its end, and a new one is opened behind it at once.
Koyal has both, so its socket stays open (`KoyalLink`).
"""

from __future__ import annotations

import asyncio
import base64
import json
import ssl
from collections.abc import AsyncGenerator, Awaitable, Callable, Mapping
from contextlib import aclosing, suppress
from typing import Any, Final, Literal
from uuid import uuid4

from loguru import logger
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.protocol import State
from whyb_shared import gnani_speech, koyal_speech

#: Why a voice could not say a piece: its key was refused, it had no place or no turn for us,
#: the socket could not be opened, nothing came in time, it answered with an error, the socket
#: closed on it, the account is out of money, or the voice does not speak the language.
Why = Literal["key", "busy", "refused", "slow", "error", "lost", "credit", "language"]

#: One attempt to open a socket.
_CONNECT_S: Final = 4.0
_CLOSE_S: Final = 0.3
#: After an attempt that failed: the first wait, and the longest. The one after "too many" is over
#: a second, because Gnani's limit on the smaller plans is one request a second.
_WAIT_S: Final = 0.3
_WAIT_BUSY_S: Final = 1.2
_WAIT_MOST_S: Final = 5.0
#: A socket closed sooner than this after opening was refused, whatever the handshake said: a
#: provider over its limit may say so only once the socket is open.
_REFUSED_AFTER_S: Final = 1.0
_STILL_HERE_S: Final = 20.0

#: Sockets being closed behind a call. The event loop keeps only a weak reference to a task.
_closing: set[asyncio.Task[None]] = set()


class VoiceLostError(Exception):
    """This voice did not say a piece, or not to its end."""

    def __init__(self, why: Why) -> None:
        super().__init__(why)
        self.why: Why = why


def _why_refused(exc: Exception) -> Why:
    status = exc.response.status_code if isinstance(exc, InvalidStatus) else 0
    if status in (401, 402, 403):
        return "key"
    return "busy" if status == 429 else "refused"


async def _close(socket: ClientConnection) -> None:
    with suppress(Exception):
        await socket.close()


class VoiceLink:
    """One provider's socket for one call."""

    #: Messages held unread before the socket stops reading (`websockets`' own default).
    _most_unread: int | None = 16

    def __init__(self, url: str, headers: Mapping[str, str], tls: ssl.SSLContext | None) -> None:
        self._url = url
        self._headers = dict(headers)
        self._tls = tls if url.startswith("wss://") else None
        self._keeper: asyncio.Task[None] | None = None
        self._socket: ClientConnection | None = None
        #: `_socket` is open and has been greeted.
        self._usable = False
        self._refused: Why | None = None
        self._news = asyncio.Event()

    # -- what a provider's wire is --------------------------------------------------

    async def _greet(self, socket: ClientConnection) -> None:
        """What the provider wants to be told before the first text."""

    async def _still_here(self, socket: ClientConnection) -> None:
        """What keeps a silent socket open, beside the WebSocket's own pings."""

    async def _ask(self, socket: ClientConnection, text: str, language: str) -> None:
        """Ask for `text`."""
        raise NotImplementedError

    def _heard(self, message: dict[str, Any]) -> bytes | None:
        """The sound in an answer, empty when it holds none; None when the request is over.
        Raises `VoiceLostError` on the provider's error."""
        raise NotImplementedError

    def _answer(self, raw: str | bytes) -> bytes | None:
        """`_heard` of one message as it came off the wire."""
        return self._heard(json.loads(raw))

    def _why_refused(self, exc: Exception) -> Why:
        return _why_refused(exc)

    def _leave(self, socket: ClientConnection) -> None:
        """A request was left before its end, so what is still coming for it must not be heard."""
        self.reopen()

    def speaks(self, language: str) -> bool:
        return True

    def pieces(self, text: str) -> list[str]:
        """`text` as this provider reads it, in parts short enough for it."""
        return [text]

    # -- the socket --------------------------------------------------

    def open(self) -> None:
        """Begin to open the socket, unless it is open or being opened."""
        if self._keeper is None or self._keeper.done():
            self._keeper = asyncio.get_running_loop().create_task(self._keep(), name="voice-link")

    def close(self) -> None:
        """Give the socket up. Does not wait for the provider's goodbye: a hang-up passes through
        here on its way to the carrier."""
        keeper, self._keeper = self._keeper, None
        if keeper is not None:
            keeper.cancel()
        self._usable, self._refused = False, None
        socket, self._socket = self._socket, None
        if socket is not None:
            # A real close and not an aborted connection, so the place it held in the account's
            # limit is free at once.
            task = asyncio.get_running_loop().create_task(_close(socket))
            _closing.add(task)
            task.add_done_callback(_closing.discard)

    def reopen(self) -> None:
        self.close()
        self.open()

    async def _keep(self) -> None:
        """Holds one open socket until told to stop."""
        loop = asyncio.get_running_loop()
        wait = _WAIT_S
        while True:
            why: Why
            try:
                async with asyncio.timeout(_CONNECT_S):
                    socket = await connect(
                        self._url,
                        additional_headers=self._headers,
                        ssl=self._tls,
                        close_timeout=_CLOSE_S,
                        max_size=None,
                        max_queue=self._most_unread,
                        # Sound does not shrink, and unpacking it is work on every call's thread.
                        compression=None,
                    )
                    # Held before it is greeted, so a call that ends meanwhile closes it.
                    self._socket = socket
                    await self._greet(socket)
            except Exception as exc:
                why = self._why_refused(exc)
                logger.bind(why=why, error=type(exc).__name__).warning("voice_socket_refused")
            else:
                opened = loop.time()
                self._usable, self._refused = True, None
                self._news.set()
                await self._until_closed(socket)
                self._usable = False
                if loop.time() - opened >= _REFUSED_AFTER_S:
                    wait = _WAIT_S
                    continue
                why = "busy"
                logger.warning("voice_socket_closed_at_once")
            self._refused = why
            self._news.set()
            if why in ("key", "credit"):
                return
            wait = max(wait, _WAIT_BUSY_S) if why == "busy" else wait
            await asyncio.sleep(wait)
            wait = min(wait * 2, _WAIT_MOST_S)

    async def _until_closed(self, socket: ClientConnection) -> None:
        while True:
            try:
                async with asyncio.timeout(_STILL_HERE_S):
                    await socket.wait_closed()
                return
            except TimeoutError:
                with suppress(ConnectionClosed):
                    await self._still_here(socket)

    async def ready(self, by: float) -> ClientConnection:
        """The open socket; the refusal at once when the last attempt was refused."""
        while True:
            if self._refused is not None:
                raise VoiceLostError(self._refused)
            self.open()
            socket = self._socket
            # A closed socket counts as open until its keeper has run.
            if self._usable and socket is not None and socket.state is State.OPEN:
                return socket
            self._news.clear()
            try:
                async with asyncio.timeout_at(by):
                    await self._news.wait()
            except TimeoutError:
                raise VoiceLostError("slow") from None

    # -- speech --------------------------------------------------

    async def say(
        self,
        text: str,
        language: str,
        *,
        by: Callable[[], float],
        sent: Callable[[], Awaitable[None]],
    ) -> AsyncGenerator[bytes, None]:
        """The sound of one of `pieces`, as it arrives. `by` is asked before every wait for the
        time it may last to; `sent` is told once the provider has the text, which it charges for
        whether or not it is heard."""
        socket = await self.ready(by())
        done = False
        try:
            try:
                async with asyncio.timeout_at(by()):
                    await self._ask(socket, text, language)
                await sent()
                while not done:
                    async with asyncio.timeout_at(by()):
                        raw = await socket.recv()
                    sound = self._answer(raw)
                    if sound is None:
                        done = True
                    elif sound:
                        yield sound
            except TimeoutError:
                raise VoiceLostError("slow") from None
            except ConnectionClosed:
                raise VoiceLostError("lost") from None
            except (ValueError, KeyError, TypeError) as exc:
                logger.bind(error=type(exc).__name__).warning("voice_answer_unreadable")
                raise VoiceLostError("error") from None
        finally:
            if not done:
                self._leave(socket)


class GnaniLink(VoiceLink):
    """`wss://api.vachana.ai/api/v1/tts` (docs.gnani.ai `api/TTS/tts-websocket`, 19 Dec 2026):
    `start`, `audio` with base64 in `data.audio`, then `complete`, or `error` with a message."""

    def __init__(
        self,
        url: str,
        key: str,
        tls: ssl.SSLContext | None,
        *,
        model: str,
        voice: str,
        speed: float | None,
        sample_rate: int,
    ) -> None:
        super().__init__(url, {"X-API-Key-ID": key}, tls)
        self.model, self.voice, self._speed = model, voice, speed
        self._audio = gnani_speech.phone_audio(sample_rate)

    def pieces(self, text: str) -> list[str]:
        return gnani_speech.parts(gnani_speech.readable(text))

    def _why_refused(self, exc: Exception) -> Why:
        # "Insufficient credit" (docs.gnani.ai `api/introduction/errors`, 24 Dec 2026).
        if isinstance(exc, InvalidStatus) and exc.response.status_code == 402:
            return "credit"
        return super()._why_refused(exc)

    def message(self, text: str, language: str) -> dict[str, Any]:
        return gnani_speech.request(
            text,
            voice=self.voice,
            model=self.model,
            language=language,
            speed=self._speed,
            audio=self._audio,
        )

    async def _ask(self, socket: ClientConnection, text: str, language: str) -> None:
        await socket.send(json.dumps(self.message(text, language)))

    def _heard(self, message: dict[str, Any]) -> bytes | None:
        match message["type"]:
            case "audio":
                return base64.b64decode(message["data"]["audio"])
            case "complete":
                return None
            case "error":
                raise VoiceLostError("error")
        return b""


#: Plivo's word for what went wrong (`troubleshooting/errors`); any other is `error`.
PLIVO_WHY: Final[dict[str, Why]] = {
    "unauthorized": "key",
    "forbidden": "key",
    "insufficient_balance": "credit",
    "usage_limit_exceeded": "credit",
    "concurrency_limit": "busy",
    "at_capacity": "refused",
    "auth_unavailable": "refused",
    "backend_error": "refused",
    "draining": "refused",
}


class _DictionaryRefusedError(Exception):
    """Plivo no longer has the pronunciation dictionary the words were asked for with."""


async def _charged_already() -> None:
    """The refused request cost nothing, and what is asked for in its place was counted with it."""


class KoyalLink(VoiceLink):
    """Plivo's Koyal (www.plivo.com/docs/models/text-to-speech `api/realtime`, 19 Dec 2026): each
    piece is a reply of its own, named by a `context_id` never used before. Its sound comes as
    binary messages that begin with that name, then a `done`. Both make an interruption cheap: the
    reply is cancelled, its late sound is known by its name, and the socket stays."""

    #: Nobody reads between one piece and the next, and Plivo drops a client that stops reading.
    _most_unread = None

    def __init__(
        self,
        url: str,
        auth_id: str,
        token: str,
        tls: ssl.SSLContext | None,
        *,
        voice: str,
        voice_language: str,
        speed: float | None,
        volume: float | None,
        dictionary: str | None = None,
        sample_rate: int,
    ) -> None:
        super().__init__(
            url.replace("{auth_id}", auth_id), koyal_speech.authorization(auth_id, token), tls
        )
        self.model, self.voice, self._voice_language = koyal_speech.MODEL, voice, voice_language
        self._options = koyal_speech.options(
            voice=voice,
            speed=speed,
            volume=volume,
            audio=koyal_speech.phone_audio(sample_rate),
            dictionary=dictionary,
        )
        self._context = ""

    def speaks(self, language: str) -> bool:
        return koyal_speech.speaks(self._voice_language, language)

    def pieces(self, text: str) -> list[str]:
        return gnani_speech.parts(koyal_speech.readable(text))

    def message(self, text: str, language: str) -> dict[str, Any]:
        return {
            "type": "text",
            "context_id": self._context,
            "text": text,
            "finish": True,
            **self._options,
        }

    async def say(
        self,
        text: str,
        language: str,
        *,
        by: Callable[[], float],
        sent: Callable[[], Awaitable[None]],
    ) -> AsyncGenerator[bytes, None]:
        """A dictionary only betters how a name sounds, so one Plivo refuses is left out for the
        rest of the call and the same words are asked for again, in the same voice."""
        try:
            async with aclosing(super().say(text, language, by=by, sent=sent)) as sounds:
                async for sound in sounds:
                    yield sound
            return
        except _DictionaryRefusedError:
            logger.warning("koyal_dictionary_refused")
            del self._options[koyal_speech.DICTIONARY]
        async with aclosing(super().say(text, language, by=by, sent=_charged_already)) as sounds:
            async for sound in sounds:
                yield sound

    def _why_refused(self, exc: Exception) -> Why:
        if isinstance(exc, InvalidStatus):
            # An account with no money is refused with a 400, which says so only in its words.
            with suppress(ValueError, AttributeError):
                code = json.loads(exc.response.body or b"").get("code")
                if code in PLIVO_WHY:
                    return PLIVO_WHY[code]
        return super()._why_refused(exc)

    async def _still_here(self, socket: ClientConnection) -> None:
        # It closes a socket with no message for 5 minutes, and a ping is not one. Cancelling a
        # reply it does not know is documented to do nothing.
        await socket.send(json.dumps({"type": "cancel", "context_id": "still-here"}))

    async def _ask(self, socket: ClientConnection, text: str, language: str) -> None:
        self._context = uuid4().hex
        await socket.send(json.dumps(self.message(text, language)))

    def _leave(self, socket: ClientConnection) -> None:
        context, self._context = self._context, ""

        async def cancel() -> None:
            with suppress(Exception):
                await socket.send(json.dumps({"type": "cancel", "context_id": context}))

        task = asyncio.get_running_loop().create_task(cancel())
        _closing.add(task)
        task.add_done_callback(_closing.discard)

    def _answer(self, raw: str | bytes) -> bytes | None:
        if isinstance(raw, str):
            return self._heard(json.loads(raw))
        end = 2 + int.from_bytes(raw[:2], "little")
        return raw[end:] if raw[2:end] == self._context.encode() else b""

    def _heard(self, message: dict[str, Any]) -> bytes | None:
        if message.get("context_id", self._context) != self._context:
            return b""
        match message["type"]:
            case "done":
                return None
            case "error":
                if (
                    message.get("param") == koyal_speech.DICTIONARY
                    and koyal_speech.DICTIONARY in self._options
                ):
                    raise _DictionaryRefusedError
                code = str(message.get("code") or "")
                logger.bind(code=code).warning("koyal_refused")
                raise VoiceLostError(PLIVO_WHY.get(code, "error"))
            case "warning":
                logger.bind(code=str(message.get("code") or "")).warning("koyal_warned")
        return b""


class SarvamLink(VoiceLink):
    """Sarvam's speech socket (`sarvam/text-to-speech_web-socket.md`): a `config`, then for each
    piece its `text` and a `flush`, answered by `audio` and the `final` event."""

    def __init__(
        self,
        url: str,
        key: str,
        tls: ssl.SSLContext | None,
        *,
        model: str,
        speaker: str,
        config: Callable[[str], dict[str, Any]],
        language: str,
    ) -> None:
        super().__init__(
            f"{url}?model={model}&send_completion_event=true",
            {"api-subscription-key": key},
            tls,
        )
        self.model, self.speaker = model, speaker
        self._config = config
        self._language = language

    async def _greet(self, socket: ClientConnection) -> None:
        await socket.send(json.dumps({"type": "config", "data": self._config(self._language)}))

    async def _still_here(self, socket: ClientConnection) -> None:
        await socket.send(json.dumps({"type": "ping"}))

    async def _ask(self, socket: ClientConnection, text: str, language: str) -> None:
        if language != self._language:
            self._language = language
            await self._greet(socket)
        await socket.send(json.dumps({"type": "text", "data": {"text": text}}))
        await socket.send(json.dumps({"type": "flush"}))

    def _heard(self, message: dict[str, Any]) -> bytes | None:
        match message["type"]:
            case "audio":
                return base64.b64decode(message["data"]["audio"])
            case "event" if message["data"].get("event_type") == "final":
                return None
            case "error":
                raise VoiceLostError("error")
        return b""


__all__ = [
    "PLIVO_WHY",
    "GnaniLink",
    "KoyalLink",
    "SarvamLink",
    "VoiceLink",
    "VoiceLostError",
    "Why",
]
