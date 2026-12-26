"""Plivo's Koyal voices and one spoken line, on a Plivo account of their own: Clear voices beside
Sarvam's.

Only our own call loop speaks them (`hosted_voices.speaks_here`); what the speech takes is
`whyb_shared.koyal_speech`, which the loop reads too. VENDOR-PUBLISHED, www.plivo.com/docs/models/
text-to-speech `api/voices` and `api/stream`, read 19 Dec 2026.

NEVER THE ACCOUNT THAT HOLDS OUR NUMBERS. That token places calls, buys numbers and spends the
balance, and the loop is sent whatever this module uses. A Plivo sub-account has a token of its own
that reaches only its own resources (`account/concepts/subaccounts`), may speak, and is billed to
the main account (`api/overview`, "Authentication"), so that is what is saved:
`speech_account_refused`.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final

import httpx
from whyb_shared import koyal_speech
from whyb_shared.engine import ByokVoiceTuning
from whyb_shared.languages import language_of_tag
from whyb_shared.voice_session import SpeakingConfig

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.engine.capabilities import NO_CREDENTIALS_REASON, engine_not_configured
from apps.api.engine.catalogue import HostedVoice, PreviewAudio
from apps.api.engine.own_stack import KOYAL_PROVIDER, koyal_parts, koyal_voice_id, preview_line
from apps.api.engine.vendor_http import (
    REQUEST_TIMEOUT_S,
    RefusalReader,
    unreadable_answer,
    vendor_audio_request,
    vendor_request,
)

log = get_logger(__name__)

BASE_URL: Final = "https://api.plivo.com"
#: For a screen or a log: the address without our account in it.
_SPEECH_ROUTE: Final = "/v1/Account/{auth_id}/TTS/"
_VOICES_ROUTE: Final = f"{_SPEECH_ROUTE}Voices/"
_MODELS_ROUTE: Final = f"{_SPEECH_ROUTE}Models/"
_USAGE_ROUTE: Final = f"{_SPEECH_ROUTE}Usage/"
#: Every character this module has had spoken, which no call's own count holds
#: (`billing/koyal_usage`).
SPOKEN_HERE_KEY: Final = "whyb:koyal:spoken-here"
_PREVIEW_AUDIO: Final[dict[str, Any]] = {
    "container": "wav",
    "encoding": "pcm_s16le",
    "sample_rate": 24000,
}
#: A WAV file, because headerless sound comes back as `application/octet-stream`, which no answer of
#: ours takes for audio; `opening_sound.without_header` takes the header off.
_PHONE_AUDIO: Final[dict[str, Any]] = {
    "container": "wav",
    "encoding": "pcm_mulaw",
    "sample_rate": 8000,
}

_client: httpx.AsyncClient | None = None


def set_koyal_client(client: httpx.AsyncClient | None) -> None:
    """Test seam: a client on a mock transport, or None for the real one."""
    global _client
    _client = client


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(base_url=BASE_URL, timeout=REQUEST_TIMEOUT_S)
    return _client


def _account() -> tuple[str, dict[str, str]]:
    """Our speech account's id, and the header that opens it."""
    cfg = get_settings()
    auth_id = (cfg.plivo_speech_auth_id or "").strip()
    token = (cfg.plivo_speech_auth_token or "").strip()
    if not token or not auth_id.startswith(koyal_speech.SUBACCOUNT_PREFIX):
        # A client may be the one listening to a sample, so the kind of account is not said here.
        raise engine_not_configured(f"{NO_CREDENTIALS_REASON}:{KOYAL_PROVIDER}")
    return auth_id, koyal_speech.authorization(auth_id, token)


async def ask(
    method: str,
    route: str,
    *,
    route_id: str = "",
    absent_is_success: bool = False,
    refusal: RefusalReader | None = None,
    body: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """One request of our speech account that is not speech. `route` is written with `{auth_id}`,
    and with `{id}` for `route_id`, so that neither is ever logged."""
    auth_id, headers = _account()
    return await vendor_request(
        _http(),
        method,
        route.replace("{auth_id}", auth_id).replace("{id}", route_id),
        engine=KOYAL_PROVIDER,
        route=route,
        headers=headers,
        absent_is_success=absent_is_success,
        refusal=refusal,
        json=dict(body) if body is not None else None,
    )


async def listed(route: str, what: str) -> list[Any]:
    """The rows of a list Plivo gives on one page. Half a list is refused: whatever is missing from
    it would be taken for gone."""
    payload = await ask("GET", route)
    rows = payload.get("objects")
    if not isinstance(rows, list) or (payload.get("meta") or {}).get("next"):
        raise unreadable_answer(f"the {what} list carried no {what}s, or not all of them")
    return rows


def assert_speech_account(stored: object) -> None:
    """Refuse an account id that is not a sub-account's."""
    wanted = str(stored or "").strip()
    if wanted and not wanted.startswith(koyal_speech.SUBACCOUNT_PREFIX):
        raise ProblemError.business_rule(
            "koyal_account_not_a_subaccount",
            "This is not a sub-account's id, which begins with SA.",
            remediation="In the phone company's console make a sub-account only for speech, with "
            "no number in it, and save its own Auth ID and Auth Token. The main account's token "
            "can place calls and spend our balance, and this one is sent to the call service.",
        )


def _voice(row: object) -> HostedVoice | None:
    """One listed voice as ours; None for one with no usable id, no gender to choose a stand-in by,
    or a language we have no name for. One in a language we do not sell yet is kept: it is on the
    operator's list and offered to nobody (`hosted_voices.HostedVoiceRow.offered_to`)."""
    if not isinstance(row, dict):
        return None
    vendor, gender, name = row.get("voice_id"), row.get("gender"), row.get("name")
    listed = row.get("languages")
    tags = [tag for tag in (listed if isinstance(listed, list) else []) if isinstance(tag, str)]
    # Where a voice is listed with English beside its own language, its own is what it is for.
    own = next((tag for tag in tags if koyal_speech.base_language(tag) != "en"), (tags or [""])[0])
    ours = koyal_voice_id(
        str(vendor or ""), language=koyal_speech.base_language(own), gender=str(gender or "")
    )
    known = language_of_tag(own) if own else None
    if ours is None or known is None:
        return None
    description = row.get("description")
    return HostedVoice(
        voice_id=ours,
        label=name.strip() if isinstance(name, str) and name.strip() else str(vendor),
        source="engine",
        is_custom=row.get("is_owner") is True,
        language=own if "-" in own else known.bcp47,
        description=description.strip() or None if isinstance(description, str) else None,
        gender=str(gender),
        band="studio",
    )


async def list_koyal_voices() -> list[HostedVoice]:
    """Every voice of Plivo's list, in every language. The list is one page."""
    rows = await listed(_VOICES_ROUTE, "voice")
    unusable = sum(
        isinstance(row, dict) and row.get("is_owner") is True and _voice(row) is None
        for row in rows
    )
    if unusable:
        # A voice made for us that Plivo lists without a gender or a language we know would
        # otherwise just never appear.
        log.warning("koyal_owned_voice_unusable", extra={"voices": unusable})
    return [voice for voice in map(_voice, rows) if voice is not None]


async def model_listed() -> bool:
    """Does Plivo still list the model every one of our requests names?"""
    rows = await listed(_MODELS_ROUTE, "model")
    return any(isinstance(row, dict) and row.get("model_id") == koyal_speech.MODEL for row in rows)


@dataclass(frozen=True, slots=True)
class AccountUsage:
    """What Plivo has billed our speech account for since it began counting. `api/usage` states no
    dates and no resets."""

    live_requests: int
    live_characters: int
    http_requests: int
    http_characters: int

    @property
    def characters(self) -> int:
        return self.live_characters + self.http_characters


async def usage() -> AccountUsage:
    routes = (await ask("GET", _USAGE_ROUTE)).get("routes")

    def figure(route: str, name: str) -> int:
        held = routes.get(route) if isinstance(routes, dict) else None
        value = held.get(name) if isinstance(held, dict) else None
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            raise unreadable_answer(f"the usage carried no {name} for {route}")
        return value

    return AccountUsage(
        live_requests=figure("live", "requests"),
        live_characters=figure("live", "characters"),
        http_requests=figure("http", "requests"),
        http_characters=figure("http", "characters"),
    )


def speech_account() -> str:
    """The id of the account the figures are about."""
    return _account()[0]


async def spoken_here() -> int:
    """How many characters this module has had spoken since the count began."""
    return int(await get_redis().get(SPOKEN_HERE_KEY) or 0)


async def _count(characters: int) -> None:
    """A count that cannot be kept costs a comparison, never the speech it counts."""
    try:
        await get_redis().incrby(SPOKEN_HERE_KEY, characters)
    except Exception as exc:
        log.warning("koyal_spoken_uncounted", extra={"error": type(exc).__name__})


def voices_listed(body: Mapping[str, Any]) -> str:
    """For an operator checking the account: how many voices it may speak with."""
    return (
        f"Plivo lists {len(body['objects'])} voices for it. Play one on the Voices page to hear it."
    )


class _DictionaryRefusedError(ProblemError):
    """Plivo no longer has the pronunciation dictionary the words were asked for with."""


def _dictionary_refused(status: int, body: dict[str, Any] | None) -> ProblemError | None:
    if (body or {}).get("param") != koyal_speech.DICTIONARY:
        return None
    return _DictionaryRefusedError(
        kind="dependency",
        code="koyal_dictionary_refused",
        title="A list of names could not be used",
        detail="The voice service no longer has this account's list of names.",
    )


async def _spoken(
    text: str,
    *,
    voice: str,
    speed: float | None,
    volume: float | None,
    audio: dict[str, Any],
    dictionary: str | None = None,
) -> tuple[bytes, str]:
    auth_id, headers = _account()
    said = koyal_speech.readable(text)

    async def request(named: str | None) -> tuple[bytes, str]:
        return await vendor_audio_request(
            _http(),
            "POST",
            _SPEECH_ROUTE.replace("{auth_id}", auth_id),
            engine=KOYAL_PROVIDER,
            route=_SPEECH_ROUTE,
            headers=headers,
            refusal=_dictionary_refused,
            json={
                "text": said,
                **koyal_speech.options(
                    voice=voice, speed=speed, volume=volume, audio=audio, dictionary=named
                ),
            },
        )

    try:
        sound = await request(dictionary)
    except _DictionaryRefusedError:
        # It only betters how a name sounds; the hourly check makes it again.
        sound = await request(None)
    await _count(len(said))
    return sound


async def speak(
    *,
    voice_id: str,
    text: str | None,
    language: str | None,
    tuning: ByokVoiceTuning | None = None,
) -> PreviewAudio:
    """One line in a Koyal voice as WAV, charged to our account per character. `voice_id` is our
    id. With no `text` it is our greeting in the voice's own language, whatever `language` says: it
    has no other."""
    parts = koyal_parts(voice_id)
    if parts is None:
        raise ProblemError(
            kind="not_found",
            code="engine_voice_not_in_catalogue",
            title="This voice is not offered",
            detail="No voice of this id can be played.",
        )
    known = language_of_tag(parts.language)
    own = known.bcp47 if known is not None else language
    speed = tuning.speed if tuning is not None else None
    volume = tuning.volume if tuning is not None else None
    audio, content_type = await _spoken(
        preview_line(text, own),
        voice=parts.vendor_id,
        speed=float(speed) if speed is not None else None,
        volume=float(volume) if volume is not None else None,
        audio=_PREVIEW_AUDIO,
    )
    return PreviewAudio(data=audio, content_type=content_type)


async def phone_line(said: str, speaking: SpeakingConfig) -> bytes:
    """`said` as phone-line sound, from the settings a call's own socket is given
    (`voice_worker.providers.koyal_link`), so the two sound the same. Charged per character."""
    audio, _ = await _spoken(
        said,
        voice=speaking.voice,
        speed=speaking.speed,
        volume=speaking.volume,
        audio=_PHONE_AUDIO,
        dictionary=speaking.dictionary_id,
    )
    return audio


__all__ = [
    "BASE_URL",
    "SPOKEN_HERE_KEY",
    "AccountUsage",
    "ask",
    "assert_speech_account",
    "list_koyal_voices",
    "listed",
    "model_listed",
    "phone_line",
    "set_koyal_client",
    "speak",
    "speech_account",
    "spoken_here",
    "usage",
    "voices_listed",
]
