"""What Plivo's Mayna Speech-to-Text takes, for the call loop and the API alike.

VENDOR-PUBLISHED, plivo.com/docs/models/speech-to-text, read 22 Dec 2026: `overview`,
`api/overview`, `api/realtime`, `api/batch`, `troubleshooting/errors` and
`guides/code-switching`. The account and its header
are those of the voices (`koyal_speech.authorization`): one Plivo sub-account that holds no number.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final
from urllib.parse import quote, urlencode

PROVIDER: Final = "plivo"
MODEL: Final = "mayna-v1"
LANGUAGES: Final = frozenset(
    {"as", "bn", "en", "es", "gu", "hi", "kn", "ml", "mr", "ne", "or", "pa", "ta", "te"}
)
#: The most that may be named for a caller who mixes them.
LANGUAGES_MAX: Final = 4

#: A live stream; `{auth_id}` is the account.
STREAM_URL: Final = "wss://api.plivo.com/v1/Account/{auth_id}/STT/Realtime/"
#: One piece of sound, answered at once.
ONCE_URL: Final = "https://api.plivo.com/v1/Account/{auth_id}/STT/"
#: The quiets it can end a phrase on, in milliseconds. It takes any other for the nearest of these.
QUIETS_MS: Final = (96, 128, 160, 192)
#: The sound one message holds.
PIECE_MS_LEAST: Final = 20
PIECE_MS_MAX: Final = 100
KEEP_ALIVE: Final = '{"type": "KeepAlive"}'
#: Ends the phrase now, and is always answered.
FINALIZE: Final = '{"type": "Finalize"}'
CLOSE_STREAM: Final = '{"type": "CloseStream"}'


def base_language(tag: str) -> str:
    """Our tag as Mayna spells it. It drops a region itself, and Odia is `or` to it."""
    code = tag.split("-")[0].lower()
    return "or" if code == "od" else code


def asked_languages(spoken: Sequence[str]) -> dict[str, str] | None:
    """The language arguments for an agent that speaks `spoken`, its own language first; None when
    Mayna cannot hear one of them, or they are too many to name.

    English is added to an Indian language, because callers mix it in, wherever there is room."""
    codes = list(dict.fromkeys(base_language(tag) for tag in spoken))
    if not codes or not LANGUAGES.issuperset(codes) or len(codes) > LANGUAGES_MAX:
        return None
    if "en" not in codes and len(codes) < LANGUAGES_MAX:
        codes.append("en")
    return named_languages(codes)


def named_languages(codes: Sequence[str]) -> dict[str, str]:
    """The arguments that name `codes`, one or as many as `LANGUAGES_MAX`."""
    if len(codes) == 1:
        return {"language": codes[0]}
    return {"language": "multi", "mayna_languages": ",".join(codes)}


def quiet_ms(silence_ms: int) -> int:
    """The longest quiet it can wait for that is not longer than `silence_ms`, or its shortest."""
    return max((quiet for quiet in QUIETS_MS if quiet <= silence_ms), default=QUIETS_MS[0])


def stream_arguments(
    languages: Mapping[str, str], *, sample_rate: int, silence_ms: int
) -> dict[str, str]:
    """A live stream of raw 16-bit sound that says the words as they come and when speech starts
    and stops."""
    return {
        "model": MODEL,
        "encoding": "linear16",
        "sample_rate": str(sample_rate),
        "endpointing": str(quiet_ms(silence_ms)),
        "interim_results": "true",
        "vad_events": "true",
        # The closing mark with its phrase, and not as a final of its own a second later.
        "mayna_punct_hold": "0",
        **languages,
    }


def once_arguments(languages: Mapping[str, str], *, sample_rate: int) -> dict[str, str]:
    """One piece of raw 16-bit sound (`api/batch`, read 30 Dec 2026)."""
    return {
        "model": MODEL,
        "encoding": "linear16",
        "sample_rate": str(sample_rate),
        **languages,
    }


def stream_url(address: str, auth_id: str, arguments: Mapping[str, str]) -> str:
    return f"{address.replace('{auth_id}', quote(auth_id, safe=''))}?{urlencode(arguments)}"


__all__ = [
    "CLOSE_STREAM",
    "FINALIZE",
    "KEEP_ALIVE",
    "LANGUAGES",
    "LANGUAGES_MAX",
    "MODEL",
    "ONCE_URL",
    "PIECE_MS_LEAST",
    "PIECE_MS_MAX",
    "PROVIDER",
    "QUIETS_MS",
    "STREAM_URL",
    "asked_languages",
    "base_language",
    "named_languages",
    "once_arguments",
    "quiet_ms",
    "stream_arguments",
    "stream_url",
]
