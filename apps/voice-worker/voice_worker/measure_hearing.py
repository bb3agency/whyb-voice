"""Plivo's recogniser (Mayna) beside the one our calls use (Sarvam), on the same phone sound
(`runbooks/voice-worker.md`, "Compare two recognisers").

    python -m voice_worker.measure_hearing <folder>          shows what it would send, sends nothing
    python -m voice_worker.measure_hearing <folder> --yes    runs it

The folder holds 8 kHz, 16-bit WAV files and, beside each, a text file of the same name with what
the caller said (`hearing_score` gives its rules). In a file with two channels the left one is
taken: our own recordings hold the caller there and the agent on the right (`recorder.Recorder`).

Both services get the same bytes in the same pieces at the speed of a call, each over its own
socket. Sarvam is asked as a call asks it: `providers.build_hearing` makes the request, with the
platform's default settings. No call uses anything here.

The keys are read from the environment, and shown nowhere. What was heard is written to one file
under `hearing-test/`, which git and the images leave out; the table on the screen holds none of it.

Mayna's messages: plivo.com/docs/models/speech-to-text/api/realtime and .../troubleshooting/errors,
read 19 Dec 2026. Sarvam's: pipecat-ai 1.18.0, `services/sarvam/stt.py`.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import os
import re
import sys
import time
import wave
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Final, Literal
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo

import websockets
from pipecat.processors.aggregators.llm_context import LLMContext
from pydantic import SecretStr
from websockets.exceptions import ConnectionClosed, InvalidStatus, WebSocketException
from whyb_shared.config import Settings
from whyb_shared.voice_session import HearingConfig

from voice_worker.hearing_score import (
    Slot,
    TranscriptError,
    read_transcript,
    report,
    score,
    speech_in,
    waits,
)
from voice_worker.ledger import CallLedger
from voice_worker.logs import set_up_logging
from voice_worker.providers import build_hearing
from voice_worker.settings import BYTES_PER_SECOND, SAMPLE_RATE, WorkerSettings
from voice_worker.tls import shared_tls

MAYNA_URL: Final = "wss://api.plivo.com/v1/Account/{auth_id}/STT/Realtime/"
MAYNA_MODEL: Final = "mayna-v1"
#: The longest quiet Mayna can be told to wait for before it ends a phrase, and its default.
MAYNA_QUIET_MS: Final = 192
KEYS: Final = ("SARVAM_VOICE_API_KEY", "PLIVO_AUTH_ID", "PLIVO_AUTH_TOKEN")
RESULTS: Final = Path(__file__).resolve().parents[1] / "hearing-test"

#: The piece Pipecat sends Sarvam, and inside the 20 to 100 ms Mayna asks for.
_PIECE_S: Final = 0.05
_PIECE: Final = int(BYTES_PER_SECOND * _PIECE_S)
#: A line is open before its caller speaks, and stays open after: without the quiet, a recogniser
#: that waits for one never ends the last phrase.
_BEFORE_S: Final = 0.5
_AFTER_S: Final = 2.0
_OPEN_WITHIN_S: Final = 10.0
_LAST_WORDS_S: Final = 6.0
#: The only part of a service's refusal that is shown: the rest can quote the request.
_CODE: Final = re.compile(r"[a-z_]{1,40}")


class HearingTestError(Exception):
    """Nothing could be run; the text says what to put right."""


class _ServiceError(Exception):
    """A service did not finish a clip; the text holds no key and no words."""


@dataclass(frozen=True, slots=True)
class Clip:
    name: str
    pcm: bytes
    said: list[Slot]

    @property
    def seconds(self) -> float:
        return len(self.pcm) / BYTES_PER_SECOND


def _caller_side(path: Path) -> bytes:
    try:
        with wave.open(str(path), "rb") as file:
            rate, width, channels = file.getframerate(), file.getsampwidth(), file.getnchannels()
            frames = file.readframes(file.getnframes())
    except (wave.Error, EOFError) as exc:
        raise HearingTestError(f"{path.name}: not a plain WAV file ({exc})") from None
    if (rate, width) != (SAMPLE_RATE, 2) or channels not in (1, 2):
        raise HearingTestError(
            f"{path.name}: {rate} Hz, {width * 8}-bit, {channels} channel(s); "
            f"it must be {SAMPLE_RATE} Hz, 16-bit, one or two channels"
        )
    if channels == 1:
        return frames
    return b"".join(frames[at : at + 2] for at in range(0, len(frames), 4))


def read_clips(folder: Path) -> list[Clip]:
    clips = []
    for path in sorted(folder.glob("*.wav")):
        beside = path.with_suffix(".txt")
        if not beside.is_file():
            raise HearingTestError(f"{path.name}: no {beside.name} beside it")
        try:
            said = read_transcript(beside.read_text(encoding="utf-8-sig"))
        except UnicodeDecodeError:
            raise HearingTestError(f"{beside.name}: save it as UTF-8") from None
        except TranscriptError as exc:
            raise HearingTestError(f"{beside.name}: {exc}") from None
        clips.append(Clip(path.stem, _caller_side(path), said))
    if not clips:
        raise HearingTestError(f"no .wav file in {folder}")
    return clips


# -- the two services ------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Told:
    """What one message of a service comes to."""

    what: Literal["words", "ready", "over", "failed"]
    text: str = ""


@dataclass(frozen=True, slots=True)
class Service:
    name: str
    url: str
    headers: dict[str, str]
    #: What it was asked for, for the results file. No key is in it.
    asked: dict[str, str]
    piece: Callable[[bytes], str | bytes]
    finish: str
    read: Callable[[dict[str, Any]], Told | None]
    #: It says when it is ready to hear.
    greets: bool = False


def _code(message: Any) -> str:
    code = message.get("code") if isinstance(message, dict) else None
    return code if isinstance(code, str) and _CODE.fullmatch(code) else "no reason given"


def _from_sarvam(message: dict[str, Any]) -> Told | None:
    match message.get("event"):
        case "session.begin":
            return Told("ready")
        case "transcript.final":
            return Told("words", str(message.get("text") or ""))
        case "session.end":
            return Told("over")
        case "error" if message.get("is_fatal") is True:
            return Told("failed", _code(message))
    return None


def _from_mayna(message: dict[str, Any]) -> Told | None:
    match message.get("type"):
        case "Results" if message.get("is_final") is True:
            return Told("words", str(message["channel"]["alternatives"][0]["transcript"]))
        case "Metadata":
            return Told("over")
        case "error":
            return Told("failed", _code(message))
    return None


def sarvam(key: str, hearing: HearingConfig, url: str | None = None) -> Service:
    cfg = WorkerSettings(worker_api_base_url="http://unused", worker_api_token=SecretStr("-" * 32))
    service: Any = build_hearing(cfg, hearing, "-", CallLedger(LLMContext()))
    # A service learns its rate when its pipeline starts, and there is none here.
    asked = {**service._query_params(), "sample_rate": SAMPLE_RATE}
    return Service(
        name="Sarvam",
        url=f"{url or cfg.hearing_url}?{urlencode(asked)}",
        headers={"API-SUBSCRIPTION-KEY": key},
        asked={name: str(value) for name, value in asked.items()},
        piece=lambda pcm: json.dumps(
            {"event": "audio_input", "audio": base64.b64encode(pcm).decode("ascii")}
        ),
        finish=json.dumps({"event": "end"}),
        read=_from_sarvam,
        greets=True,
    )


def mayna(auth_id: str, auth_token: str, languages: Sequence[str], url: str = MAYNA_URL) -> Service:
    """`languages`: one, or up to four that callers mix (its code-switching guide)."""
    asked = {
        "model": MAYNA_MODEL,
        "encoding": "linear16",
        "sample_rate": str(SAMPLE_RATE),
        "endpointing": str(MAYNA_QUIET_MS),
        # The closing mark with its phrase, and not as a final of its own a second later.
        "mayna_punct_hold": "0",
        **(
            {"language": languages[0]}
            if len(languages) == 1
            else {"language": "multi", "mayna_languages": ",".join(languages)}
        ),
    }
    login = base64.b64encode(f"{auth_id}:{auth_token}".encode()).decode("ascii")
    return Service(
        name="Mayna",
        url=f"{url.format(auth_id=quote(auth_id, safe=''))}?{urlencode(asked)}",
        headers={"Authorization": f"Basic {login}"},
        asked=asked,
        piece=lambda pcm: pcm,
        finish=json.dumps({"type": "CloseStream"}),
        read=_from_mayna,
    )


# -- one clip through one service ------------------------------------------------------------------


@dataclass(slots=True)
class Heard:
    #: Seconds from the start of the sound, and the words.
    finals: list[tuple[float, str]]
    failed: str = ""

    @property
    def text(self) -> str:
        return " ".join(text for _, text in self.finals)


async def _next(socket: Any, service: Service) -> Told:
    while True:
        message = await socket.recv()
        try:
            told = service.read(json.loads(message))
        except (ValueError, LookupError, TypeError, AttributeError):
            raise _ServiceError("unreadable message") from None
        if told is None:
            continue
        if told.what == "failed":
            raise _ServiceError(told.text)
        return told


async def _collect(
    socket: Any, service: Service, began: float, finals: list[tuple[float, str]]
) -> None:
    while (told := await _next(socket, service)).what != "over":
        if told.what == "words" and told.text.strip():
            finals.append((time.perf_counter() - began, told.text.strip()))


async def _say(
    socket: Any, service: Service, sound: bytes, began: float, reader: asyncio.Task[None]
) -> None:
    for number, at in enumerate(range(0, len(sound), _PIECE), start=1):
        # A piece of a call exists once it has been said, so each goes out at its own end.
        await asyncio.sleep(began + number * _PIECE_S - time.perf_counter())
        if reader.done():
            await reader
            raise _ServiceError("stopped too early")
        await socket.send(service.piece(sound[at : at + _PIECE]))


async def _last_words(reader: asyncio.Task[None]) -> None:
    """Every phrase has had its quiet by now, so a service that closes, or says nothing more,
    without its word of goodbye has still given all it heard."""
    try:
        async with asyncio.timeout(_LAST_WORDS_S):
            await reader
    except TimeoutError:
        pass
    except ConnectionClosed as exc:
        if exc.rcvd is None or exc.rcvd.code != 1000:
            raise


async def _hear(service: Service, sound: bytes, finals: list[tuple[float, str]]) -> None:
    async with websockets.connect(
        service.url,
        additional_headers=service.headers,
        ssl=shared_tls() if service.url.startswith("wss://") else None,
        open_timeout=_OPEN_WITHIN_S,
        close_timeout=1,
    ) as socket:
        if service.greets:
            async with asyncio.timeout(_OPEN_WITHIN_S):
                while (await _next(socket, service)).what != "ready":
                    pass
        began = time.perf_counter()
        reader = asyncio.create_task(_collect(socket, service, began, finals))
        try:
            try:
                await _say(socket, service, sound, began, reader)
                await socket.send(service.finish)
            except ConnectionClosed:
                # Why is in what it said before it closed.
                await reader
                raise
            await _last_words(reader)
        finally:
            reader.cancel()
            await asyncio.gather(reader, return_exceptions=True)


async def hear(service: Service, sound: bytes) -> Heard:
    """`sound` at the speed of a call. A service that fails a clip says so in `failed`."""
    heard = Heard([])
    try:
        await _hear(service, sound, heard.finals)
    except _ServiceError as exc:
        heard.failed = str(exc)
    except InvalidStatus as exc:
        try:
            body = json.loads(exc.response.body or b"")
        except ValueError:
            body = None
        heard.failed = f"HTTP {exc.response.status_code}, {_code(body)}"
    except ConnectionClosed as exc:
        heard.failed = f"closed, {exc.rcvd.code if exc.rcvd else 'no reason'}"
    except (OSError, TimeoutError, WebSocketException) as exc:
        # The text of one of these can hold the address, which names the account.
        heard.failed = type(exc).__name__
    return heard


async def compare(clips: Sequence[Clip], services: Sequence[Service]) -> list[dict[str, Any]]:
    """Each clip through every service at the same time, one clip after another."""
    done = []
    for number, clip in enumerate(clips, start=1):
        print(f"clip {number} of {len(clips)}, {clip.seconds:.0f} s", file=sys.stderr, flush=True)
        before, after = (bytes(int(s * BYTES_PER_SECOND)) for s in (_BEFORE_S, _AFTER_S))
        spoken = [(start + _BEFORE_S, end + _BEFORE_S) for start, end in speech_in(clip.pcm)]
        every = await asyncio.gather(
            *(hear(service, before + clip.pcm + after) for service in services)
        )
        done.append(
            {
                "name": clip.name,
                "seconds": round(clip.seconds, 1),
                "heard": {
                    service.name: {
                        "failed": heard.failed,
                        "text": heard.text,
                        "finals": [(round(at, 3), text) for at, text in heard.finals],
                        "score": None if heard.failed else score(clip.said, heard.text),
                        "waits_ms": waits(spoken, heard.finals),
                    }
                    for service, heard in zip(services, every, strict=True)
                },
            }
        )
    return done


def _platform(name: str) -> Any:
    return Settings.model_fields[name].default


def _arguments(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m voice_worker.measure_hearing",
        description="Compare Plivo's recogniser with Sarvam's on recordings of phone calls.",
    )
    parser.add_argument("folder", type=Path, help="the WAV files, each with its .txt")
    parser.add_argument("--language", default="te-IN", help="what the caller speaks")
    parser.add_argument(
        "--mixed-with",
        default="en",
        help='languages mixed into it, for Mayna, such as en or en,hi; "" for none',
    )
    parser.add_argument(
        "--silence-ms",
        type=int,
        default=_platform("call_turn_silence_ms"),
        help="the quiet Sarvam waits for; give the one your agent uses",
    )
    parser.add_argument("--yes", action="store_true", help="send the sound, on our keys")
    return parser.parse_args(argv)


async def _main(argv: Sequence[str] | None) -> int:
    args = _arguments(argv)
    clips = await asyncio.to_thread(read_clips, args.folder)
    seconds = sum(clip.seconds + _BEFORE_S + _AFTER_S for clip in clips)
    print(
        f"{len(clips)} clips, {seconds / 60:.1f} minutes of sound to each service, on our own "
        "keys, at the speed of a call.",
        file=sys.stderr,
    )
    if not args.yes:
        print("Nothing was sent. Add --yes to run it.", file=sys.stderr)
        return 0
    if missing := [name for name in KEYS if not os.environ.get(name, "").strip()]:
        raise HearingTestError(f"not in the environment: {', '.join(missing)}")
    sarvam_key, auth_id, auth_token = (os.environ[name].strip() for name in KEYS)
    hearing = HearingConfig(
        model=_platform("own_stack_stt_model"),
        language=args.language,
        silence_ms=args.silence_ms,
        threshold=_platform("own_loop_speech_threshold_percent") / 100,
        min_speech_ms=_platform("own_loop_min_speech_ms"),
    )
    spoken = [args.language.split("-")[0], *filter(None, args.mixed_with.split(","))]
    services = [sarvam(sarvam_key, hearing), mayna(auth_id, auth_token, spoken)]
    found = await compare(clips, services)
    when = datetime.now(ZoneInfo("Asia/Kolkata"))
    kept = {
        "at": when.isoformat(timespec="seconds"),
        "asked": {service.name: service.asked for service in services},
        "clips": found,
    }
    written = json.dumps(kept, ensure_ascii=False, indent=2, default=asdict)
    out = RESULTS / f"results-{when:%Y%m%d-%H%M%S}.json"
    await asyncio.to_thread(RESULTS.mkdir, exist_ok=True)
    await asyncio.to_thread(out.write_text, written + "\n", encoding="utf-8")
    print(report(found, [service.name for service in services]))
    print(f"\nWhat each one heard, word for word: {out}", file=sys.stderr)
    return 1 if any(mine["failed"] for clip in found for mine in clip["heard"].values()) else 0


def main(argv: Sequence[str] | None = None) -> int:
    set_up_logging("WARNING")
    for stream in (sys.stdout, sys.stderr):
        # A file named in Telugu must not end the run on a Windows console.
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(errors="replace")
    try:
        return asyncio.run(_main(argv))
    except HearingTestError as exc:
        print(f"hearing test not run: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "Clip",
    "Heard",
    "HearingTestError",
    "Service",
    "compare",
    "hear",
    "main",
    "mayna",
    "read_clips",
    "sarvam",
]
