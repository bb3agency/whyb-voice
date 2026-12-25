"""One recorded call heard by Plivo's Mayna, both sides apart (D-1175).

A short recording goes in the request and its words come back in the reply. A longer one is fetched
by Plivo from a short-lived address, and its words come later to our own address
(`crm/hearing_hook_routes`). VENDOR-PUBLISHED, plivo.com/docs/models/speech-to-text, `api/batch` and
`troubleshooting/errors`, read 22 Dec 2026. No call has been made to it yet.

The account is the voices' own (`engine/koyal_voices`): the sub-account that holds no number.
"""

from __future__ import annotations

import ipaddress
import math
from collections.abc import Sequence
from decimal import Decimal
from typing import Any, Final, Literal
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from whyb_shared import koyal_speech, mayna_hearing

from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.core.storable import storable
from apps.api.engine.clear_companies import KOYAL
from apps.api.engine.vendor_http import (
    EngineRateLimitedError,
    request_never_sent,
    vendor_request,
)

BASE_URL: Final = "https://api.plivo.com"
_ROUTE: Final = "/v1/Account/{auth_id}/STT/"
#: The most audio one request may carry; anything longer is sent by its address.
INLINE_MAX_BYTES: Final = 10_000_000
#: A reply with the words in it takes as long as the hearing does. Plivo names no figure: one it
#: cannot finish in time is refused with `backend_error`. The worker's own limit is 300 s.
_INLINE_TIMEOUT_S: Final = 150.0
_BY_URL_TIMEOUT_S: Final = 30.0
#: Longer than any recording Plivo takes, which is two hours.
_LONGEST_S: Final = 2 * 3600 + 60

Side = Literal["caller", "agent"]
#: Our recordings hold the caller on the left (`voice_worker/recorder.py`).
_SIDES: Final[tuple[Side, Side]] = ("caller", "agent")

#: Why a hearing did not happen, in our words. A screen says each one (`CallHearingCard.tsx`).
Failure = Literal[
    "busy",
    "no_credit",
    "account_refused",
    "request_refused",
    "provider_failed",
    "not_reached",
    "no_answer",
    "not_sent",
    "unreadable",
    "recording_gone",
    "no_public_address",
    "switched_off",
]
#: What may be done about a refusal: nothing, the same again later, or by the recording's address.
Next = Literal["stop", "later", "by_url"]

_REFUSALS: Final[dict[str, tuple[Failure, Next]]] = {
    "invalid_request": ("request_refused", "stop"),
    "payload_too_large": ("request_refused", "stop"),
    "unauthorized": ("account_refused", "stop"),
    "forbidden": ("account_refused", "stop"),
    "usage_limit_exceeded": ("no_credit", "stop"),
    "insufficient_balance": ("no_credit", "stop"),
    "concurrency_limit": ("busy", "later"),
    "at_capacity": ("busy", "later"),
    "auth_unavailable": ("busy", "later"),
    # Also how a recording too long to finish within the request is refused.
    "backend_error": ("provider_failed", "by_url"),
}


class HearingRefusedError(ProblemError):
    """Plivo did not hear it, and will not bill it."""

    def __init__(self, failure: Failure, then: Next, *, retry_after_s: float | None = None) -> None:
        super().__init__(
            kind="dependency",
            code="recording_not_heard",
            title="The recording was not heard",
            detail="The speech service refused this recording.",
            failure_stage="CORE_LOGIC",
        )
        self.failure = failure
        self.then = then
        self.retry_after_s = retry_after_s


class HeardPiece(BaseModel):
    """One piece of speech, on one side of the call."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    side: Side
    start_ms: int
    end_ms: int
    text: str


class HeardAnswer(BaseModel):
    """What came back for one recording: its words and length, or why there are none."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    api_id: str
    #: Whole seconds, rounded up as they are charged. Zero for a failure, which is not charged.
    seconds: int = 0
    pieces: list[HeardPiece] = Field(default_factory=list)
    failure: Failure | None = None


class _Channel(BaseModel):
    transcript: str


class _Utterance(BaseModel):
    channel: int = Field(ge=0, le=1)
    start: float = Field(ge=0, le=_LONGEST_S)
    end: float = Field(ge=0, le=_LONGEST_S)
    transcript: str


class _Transcription(BaseModel):
    api_id: str = Field(min_length=1, max_length=128)
    duration: Decimal = Field(ge=0, le=_LONGEST_S)
    #: Two, because our recordings are stereo. With one, both people would be under one name.
    channels: list[_Channel] = Field(min_length=2, max_length=2)
    utterances: list[_Utterance] = Field(default_factory=list)


class _Failed(BaseModel):
    api_id: str = Field(min_length=1, max_length=128)
    code: str


def _pieces(answer: _Transcription) -> list[HeardPiece]:
    if answer.utterances:
        return [
            HeardPiece(
                side=_SIDES[said.channel],
                start_ms=round(said.start * 1000),
                end_ms=round(said.end * 1000),
                text=said.transcript.strip(),
            )
            for said in sorted(answer.utterances, key=lambda said: said.start)
            if said.transcript.strip()
        ]
    return [
        HeardPiece(
            side=side, start_ms=0, end_ms=int(answer.duration * 1000), text=channel.transcript
        )
        for side, channel in zip(_SIDES, answer.channels, strict=True)
        if channel.transcript.strip()
    ]


def read_answer(payload: object) -> HeardAnswer | None:
    """The words, or the failure, that Plivo sent; None for anything else. Without the
    characters our database cannot hold: one would fail every try to keep the whole hearing."""
    payload = storable(payload)
    try:
        if isinstance(payload, dict) and "error" in payload:
            failed = _Failed.model_validate(payload)
            failure = _REFUSALS.get(failed.code, ("provider_failed", "stop"))[0]
            return HeardAnswer(api_id=failed.api_id, failure=failure)
        answer = _Transcription.model_validate(payload)
    except ValidationError:
        return None
    return HeardAnswer(
        api_id=answer.api_id, seconds=math.ceil(answer.duration), pieces=_pieces(answer)
    )


# --- asking -------------------------------------------------------------------------------------

_client: httpx.AsyncClient | None = None


def set_recordings_client(client: httpx.AsyncClient | None) -> None:
    """Test seam: a client on a mock transport, or None for the real one."""
    global _client
    _client = client


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(base_url=BASE_URL)
    return _client


def _refusal(status: int, envelope: dict[str, Any] | None) -> ProblemError:
    """Every refusal by its code. Named here, none of Plivo's own wording reaches the log, which
    may quote the recording's address."""
    del status
    code = str((envelope or {}).get("code") or "")
    return HearingRefusedError(*_REFUSALS.get(code, ("provider_failed", "stop")))


async def _ask(
    *, ref: str, languages: Sequence[str], params: dict[str, str], timeout_s: float, **body: Any
) -> dict[str, Any]:
    asked = mayna_hearing.asked_languages(languages)
    if not KOYAL.key_saved() or asked is None:
        raise HearingRefusedError("account_refused" if asked else "request_refused", "stop")
    cfg = get_settings()
    auth_id = str(cfg.plivo_speech_auth_id).strip()
    token = str(cfg.plivo_speech_auth_token).strip()
    headers = {**koyal_speech.authorization(auth_id, token), "client-ref": ref}
    try:
        return await vendor_request(
            _http(),
            "POST",
            _ROUTE.replace("{auth_id}", auth_id),
            engine=mayna_hearing.PROVIDER,
            route=_ROUTE,
            refusal=_refusal,
            timeout=timeout_s,
            headers={**headers, **body.pop("headers", {})},
            params={"model": mayna_hearing.MODEL, "utterances": "true", **asked, **params},
            **body,
        )
    except EngineRateLimitedError as exc:
        raise HearingRefusedError("busy", "later", retry_after_s=exc.retry_after_s) from exc
    except ProblemError as exc:
        if request_never_sent(exc):
            raise HearingRefusedError("not_reached", "later") from exc
        raise


async def hear_now(audio: bytes, *, ref: str, languages: Sequence[str]) -> HeardAnswer:
    """The words of a WAV file of at most `INLINE_MAX_BYTES`. `ref` begins the request's id."""
    payload = await _ask(
        ref=ref,
        languages=languages,
        params={},
        timeout_s=_INLINE_TIMEOUT_S,
        headers={"Content-Type": "audio/wav"},
        content=audio,
    )
    answer = read_answer(payload)
    if answer is None:
        raise HearingRefusedError("unreadable", "stop")
    return answer


async def hear_later(url: str, *, callback: str, ref: str, languages: Sequence[str]) -> str | None:
    """Have Plivo fetch `url` and send the words to `callback`. Its id for the request, or None
    where the reply names none."""
    payload = await _ask(
        ref=ref,
        languages=languages,
        params={"callback": callback, "callback_method": "post"},
        timeout_s=_BY_URL_TIMEOUT_S,
        json={"url": url},
    )
    api_id = payload.get("api_id")
    return api_id[:128] if isinstance(api_id, str) and api_id else None


def is_ours(api_id: str, *, ref: str) -> bool:
    """Was this request made with `ref`? Its id is then `<ref>.<16 hex digits>`."""
    return api_id.startswith(f"{ref}.")


def fetchable(url: str | None) -> bool:
    """Would Plivo take this address? `https` on a public host, with no username and no port."""
    parts = urlsplit(url or "")
    host = parts.hostname or ""
    if parts.scheme != "https" or "@" in parts.netloc or ":" in parts.netloc or "." not in host:
        return False
    try:
        return ipaddress.ip_address(host).is_global
    except ValueError:
        return not host.endswith((".local", ".localhost", ".internal", ".test"))


__all__ = [
    "BASE_URL",
    "INLINE_MAX_BYTES",
    "Failure",
    "HeardAnswer",
    "HeardPiece",
    "HearingRefusedError",
    "Side",
    "fetchable",
    "hear_later",
    "hear_now",
    "is_ours",
    "read_answer",
    "set_recordings_client",
]
