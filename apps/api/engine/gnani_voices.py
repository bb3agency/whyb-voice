"""Gnani's Timbre voices and one spoken line, on our own key: Clear voices beside Sarvam's.

Only our own call loop speaks them (`hosted_voices.speaks_here`). Gnani documents no listing
API, so its Voices page is the catalogue, held in `gnani_voices.json` beside this module; what
its speech takes is `whyb_shared.gnani_speech`, which the loop reads too.
Who may use them, and who speaks when it cannot, is `clear_companies`.
"""

from __future__ import annotations

import json
from functools import cache
from importlib import resources
from typing import Any, Final

import httpx
from whyb_shared import gnani_speech
from whyb_shared.engine import ByokVoiceTuning

from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.engine.capabilities import NO_CREDENTIALS_REASON, engine_not_configured
from apps.api.engine.catalogue import HostedVoice, PreviewAudio
from apps.api.engine.own_stack import (
    GNANI_PROVIDER,
    gnani_voice_id,
    gnani_voice_of,
    preview_line,
)
from apps.api.engine.vendor_http import REQUEST_TIMEOUT_S, vendor_audio_request

BASE_URL: Final = "https://api.vachana.ai"
SPEECH_PATH: Final = "/api/v1/tts/inference"
_PREVIEW_AUDIO: Final[dict[str, Any]] = {
    "sample_rate": 24000,
    "num_channels": 1,
    "sample_width": 2,
    "encoding": "linear_pcm",
    "container": "wav",
}

_client: httpx.AsyncClient | None = None


def set_gnani_client(client: httpx.AsyncClient | None) -> None:
    """Test seam: a client on a mock transport, or None for the real one."""
    global _client
    _client = client


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(base_url=BASE_URL, timeout=REQUEST_TIMEOUT_S)
    return _client


@cache
def catalogue() -> dict[str, HostedVoice]:
    """Every voice Gnani publishes, by our id."""
    raw: dict[str, Any] = json.loads(
        resources.files(__package__).joinpath("gnani_voices.json").read_text(encoding="utf-8")
    )
    return {
        ours: HostedVoice(
            voice_id=ours,
            label=row["voice"],
            source="engine",
            # A v2.5 voice is recommended for one language; a v3.0 one speaks them all alike.
            language=row.get("language"),
            description=f"{row['style']}. {row['best_for']}",
            gender=row["gender"],
            band="studio",
        )
        for model in gnani_speech.MODELS.values()
        for row in raw[model]
        if (ours := gnani_voice_id(model, row["voice"])) is not None
    }


async def speak(
    *,
    voice_id: str,
    text: str | None,
    language: str | None,
    tuning: ByokVoiceTuning | None = None,
) -> PreviewAudio:
    """One line in a Gnani voice as WAV, charged to our key per character. `voice_id` is our id;
    only the speed of `tuning` exists here."""
    key = (get_settings().gnani_api_key or "").strip()
    if not key:
        raise engine_not_configured(f"{NO_CREDENTIALS_REASON}:{GNANI_PROVIDER}")
    voice = gnani_voice_of(voice_id)
    held = catalogue().get(voice_id)
    if voice is None or held is None:
        raise ProblemError(
            kind="not_found",
            code="engine_voice_not_in_catalogue",
            title="This voice is not offered",
            detail="No voice of this id can be played.",
        )
    tag = held.language or language or "en-IN"
    speed = tuning.speed if tuning is not None else None
    audio, content_type = await vendor_audio_request(
        _http(),
        "POST",
        SPEECH_PATH,
        engine=GNANI_PROVIDER,
        route=SPEECH_PATH,
        headers={"X-API-Key-ID": key},
        json=gnani_speech.request(
            gnani_speech.readable(preview_line(text, tag)),
            voice=voice.voice_id,
            model=voice.model,
            language=tag,
            speed=float(speed) if speed is not None else None,
            audio=_PREVIEW_AUDIO,
        ),
    )
    return PreviewAudio(data=audio, content_type=content_type)


__all__ = [
    "BASE_URL",
    "SPEECH_PATH",
    "catalogue",
    "set_gnani_client",
    "speak",
]
