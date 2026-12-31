"""What Plivo's Koyal Text-to-Speech takes, for the call loop and the API alike.

VENDOR-PUBLISHED, www.plivo.com/docs/models/text-to-speech, read 19 Dec 2026: `api/realtime`,
`api/stream` (the options are the same on the WebSocket and over HTTP) and `api/voices`; and
`api/pronunciation-dictionaries`, `concepts/pronunciation`, read 22 Dec 2026. No call has been made
to it yet, so nothing here is measured.
"""

from __future__ import annotations

from base64 import b64encode
from typing import Any, Final

#: The company, as a call's record and the voice catalogue spell it.
PROVIDER: Final = "plivo"
MODEL: Final = "koyal-v1"
#: How a Plivo sub-account's id begins; a main account's begins "MA".
SUBACCOUNT_PREFIX: Final = "SA"
#: A value outside either range is refused, and nothing is spoken.
PACE: Final = (0.7, 1.2)
VOLUME: Final = (0.5, 2.0)
#: The most one reply may hold; what is past it is dropped.
TEXT_MAX: Final = 20_000
#: What a call asks for at once: a longer text is sent in parts.
PART_MAX: Final = 2048
#: The option that names a pronunciation dictionary, and the `param` of the refusal when Plivo no
#: longer has it. The words are fine then, and are asked for again without it.
DICTIONARY: Final = "pronunciation_dictionary_id"
#: Text between braces is read as phonemes, never as words.
_PHONEME_MARKS: Final = str.maketrans("{}", "  ")


def _within(value: float, bounds: tuple[float, float]) -> float:
    return min(max(value, bounds[0]), bounds[1])


def authorization(auth_id: str, token: str) -> dict[str, str]:
    """The header that opens an account, on the WebSocket's upgrade and over HTTP alike."""
    return {"Authorization": f"Basic {b64encode(f'{auth_id}:{token}'.encode()).decode()}"}


def readable(text: str) -> str:
    return text.translate(_PHONEME_MARKS).strip()


def parts(text: str) -> list[str]:
    """`text` cut where a sentence or a word ends, each part no longer than `PART_MAX`."""
    cut: list[str] = []
    left = text
    while len(left) > PART_MAX:
        head = left[:PART_MAX]
        at = max(head.rfind(mark) for mark in (". ", "? ", "! ", "। "))
        at = at + 1 if at > 0 else head.rfind(" ")
        at = at if at > 0 else PART_MAX
        cut.append(left[:at].strip())
        left = left[at:].strip()
    return [*cut, left] if left else cut


def base_language(tag: str) -> str:
    return tag.split("-")[0].lower()


def speaks(voice_language: str, language: str) -> bool:
    """Can a voice of `voice_language` say a sentence in `language`? Each voice has one language.
    English is let through because the Indian languages here are spoken with English in them."""
    return base_language(language) in (base_language(voice_language), "en")


def phone_audio(sample_rate: int) -> dict[str, Any]:
    """Headerless 16-bit samples, which a call plays as they arrive."""
    return {"container": "raw", "encoding": "pcm_s16le", "sample_rate": sample_rate}


def options(
    *,
    voice: str,
    speed: float | None,
    volume: float | None,
    audio: dict[str, Any],
    dictionary: str | None = None,
) -> dict[str, Any]:
    """Everything but the text. The language is left out: it is then the voice's own, and naming
    one the voice does not have is refused. An option with no value is left out too, because a
    null is refused."""
    return {
        "voice_id": voice,
        "model_id": MODEL,
        "output_format": audio,
        **({"pace": _within(speed, PACE)} if speed is not None else {}),
        **({"volume": _within(volume, VOLUME)} if volume is not None else {}),
        **({DICTIONARY: dictionary} if dictionary is not None else {}),
    }


__all__ = [
    "DICTIONARY",
    "MODEL",
    "PACE",
    "PART_MAX",
    "PROVIDER",
    "SUBACCOUNT_PREFIX",
    "TEXT_MAX",
    "VOLUME",
    "authorization",
    "base_language",
    "options",
    "parts",
    "phone_audio",
    "readable",
    "speaks",
]
