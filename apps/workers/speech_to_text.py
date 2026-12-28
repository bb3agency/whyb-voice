"""Turns an owner's short recording into words, for the screens that take a voice note.

Three callers: the teach box's voice note (`workers/kb_teach`), the spoken brief of "Meet
your agent" (`workers/first_run`, D-855) and a question spoken to Pip (`copilot/speech`,
D-1319). One provider call and one meter, so they cannot drift apart on the codec map or what
a clip is charged at.

THE PROVIDER. Sarvam's REST speech-to-text (sarvamai 0.1.28, `speech_to_text/raw_client.py`:
POST `speech-to-text` on `https://api.sarvam.ai`, multipart `file`, form `model`/`mode`/
`language_code`/`input_audio_codec`/`keyterms`, header `api-subscription-key`). Its reference
(docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe, read 28 Dec 2026) puts the REST
call's limit at 30 seconds of audio, so every recorder that feeds this ends a clip by then.

THE MODEL IS THE CALLER'S. All three ask for `codemix` (English words in English,
Indian-language words in their own script, the way owners speak). Pip's is the console's
`copilot_voice_model`, `saaras:v4` unless changed, because only v4 takes `keyterms`. The two
older callers stay on `saaras:v3`, on which their screens were tried with real voices; the
reference now lists `codemix` for v4 too, so they can move once Pip's use of it has been heard.

What is heard is the owner's own words about their business, never a caller's, and it is
never logged (hard rule 6). The audio is deleted by the caller as soon as the words exist.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Final
from uuid import UUID

import httpx
from whyb_shared.engine import SARVAM_DEFAULT_STT, SARVAM_KEYTERMS_STT
from whyb_shared.languages import built_languages

from apps.api.billing.ai_quota import new_assist_ref, record_absorbed_stt_usage
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session

SARVAM_STT_URL: Final = "https://api.sarvam.ai/speech-to-text"
STT_MODEL: Final = SARVAM_DEFAULT_STT
STT_MODE: Final = "codemix"
STT_TIMEOUT_S: Final = 40.0
#: How many names to listen for one request takes, and how long each may be (the reference above:
#: a JSON array in one form field).
KEYTERMS_MAX: Final = 50
KEYTERM_MAX_CHARS: Final = 64
#: With no hint the provider detects the language itself.
UNKNOWN_LANGUAGE: Final = "unknown"
#: The provider's code for each language an agent can be stored in, from the one language
#: table. A language it cannot take, or any other tag, is sent as `unknown`.
HINTABLE_LANGUAGES: Final[dict[str, str]] = {
    row.bcp47: code
    for row in built_languages()
    if (code := row.wire_code("sarvam", "stt")) is not None
}

#: The browser codecs a recorder may hand us, and the name the provider takes for each.
CODECS: Final[dict[str, str]] = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp4": "mp4",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/aac": "aac",
}

#: Every recorder stops at 30 seconds and the provider's answer carries no audio length, so
#: each clip is metered at that ceiling: our recorded cost can only be above what the vendor
#: bills, never below.
CLIP_CEILING_S: Final = 30


async def transcribe(
    data: bytes,
    content_type: str,
    *,
    language: str | None = None,
    model: str = STT_MODEL,
    keyterms: Sequence[str] = (),
    timeout_s: float = STT_TIMEOUT_S,
) -> str:
    """The words in one clip. Raises `httpx.HTTPError` when the provider fails and
    `RuntimeError` when no credential is installed.

    `keyterms` are names to listen for; a model that does not take them refuses the whole
    request when sent any, so they are left out for it, and so is a term past the limits."""
    settings = get_settings()
    if not settings.sarvam_api_key:
        raise RuntimeError("no speech-to-text credential")
    hint = HINTABLE_LANGUAGES.get(language or "", UNKNOWN_LANGUAGE)
    form = {"model": model, "mode": STT_MODE, "language_code": hint}
    terms = [term for term in keyterms if 0 < len(term) <= KEYTERM_MAX_CHARS][:KEYTERMS_MAX]
    if terms and model == SARVAM_KEYTERMS_STT:
        form["keyterms"] = json.dumps(terms, ensure_ascii=False)
    codec = CODECS.get(content_type.split(";")[0].strip().lower())
    if codec:
        form["input_audio_codec"] = codec
    async with httpx.AsyncClient(timeout=timeout_s, follow_redirects=False) as client:
        response = await client.post(
            SARVAM_STT_URL,
            headers={"api-subscription-key": settings.sarvam_api_key},
            data=form,
            files={"file": ("voice-note", data, content_type)},
        )
        response.raise_for_status()
        body = response.json()
    transcript = body.get("transcript") if isinstance(body, dict) else None
    return str(transcript or "").strip()


async def meter_clip(tenant_id: UUID, *, feature: str, model: str = STT_MODEL) -> None:
    """One clip at our cost, under the feature that asked for it (absorbed: never the
    client's allowance or wallet)."""
    async with tenant_session(tenant_id) as session:
        await record_absorbed_stt_usage(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            audio_seconds=CLIP_CEILING_S,
            model=model,
            feature=feature,
            basis="recorder_ceiling",
        )


__all__ = [
    "CLIP_CEILING_S",
    "CODECS",
    "HINTABLE_LANGUAGES",
    "KEYTERMS_MAX",
    "KEYTERM_MAX_CHARS",
    "STT_MODEL",
    "meter_clip",
    "transcribe",
]
