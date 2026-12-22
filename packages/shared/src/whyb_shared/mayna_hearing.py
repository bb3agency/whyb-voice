"""What Plivo's Mayna Speech-to-Text takes, for the call loop and the API alike.

VENDOR-PUBLISHED, plivo.com/docs/models/speech-to-text, read 22 Dec 2026: `overview`,
`api/overview`, `api/realtime`, `api/batch` and `guides/code-switching`. The account and its header
are those of the voices (`koyal_speech.authorization`): one Plivo sub-account that holds no number.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

PROVIDER: Final = "plivo"
MODEL: Final = "mayna-v1"
LANGUAGES: Final = frozenset(
    {"as", "bn", "en", "es", "gu", "hi", "kn", "ml", "mr", "ne", "or", "pa", "ta", "te"}
)
#: The most that may be named for a caller who mixes them.
LANGUAGES_MAX: Final = 4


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
    if len(codes) == 1:
        return {"language": codes[0]}
    return {"language": "multi", "mayna_languages": ",".join(codes)}


__all__ = [
    "LANGUAGES",
    "LANGUAGES_MAX",
    "MODEL",
    "PROVIDER",
    "asked_languages",
    "base_language",
]
