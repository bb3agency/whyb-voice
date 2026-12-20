"""Ask one service for the least it sells, to learn whether it serves us (D-1168).

A list of models opens on a key whose account is empty, so it proves nothing about credit. Each of
these is the smallest real piece of work: one word of Gemini, or two letters spoken. A Gemini
question costs about a thousandth of a paisa and the letters under a paisa, which is why they are
asked only when there is doubt (`service_hold`).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any, Final, Literal

import httpx
from whyb_shared.engine import google_openai_compat_base_url
from whyb_shared.provider_credit import PAYMENT_REQUIRED

from apps.api.billing.ai_quota import new_assist_ref
from apps.api.billing.platform_ai import record_platform_ai_usage
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.engine import sarvam_voices
from apps.api.engine.own_stack import clear_voice_of

log = get_logger(__name__)

#: `unknown`: it did not answer, or said something that is about neither our credit nor our key.
Answer = Literal["works", "credit", "key_refused", "unknown"]

#: An operator may be waiting on the page this is asked from.
TIMEOUT_S: Final = 4.0
#: Google answers a wrong key 400, and 400 also for a wrong request.
_BAD_KEY_WORDS: Final = ("api_key_invalid", "api key not valid", "invalid_api_key")
#: Who the one word is charged to in our own ledger.
_ACTOR: Final = "service_ask"


def read_answer(status: int, said: str) -> Answer:
    """Every client's calls stop on "credit", so only the status that means nothing else is taken
    for it. The same words under a 429 are not: that status also means "in a moment"."""
    if 200 <= status < 300:
        return "works"
    if status == PAYMENT_REQUIRED:
        return "credit"
    if status in (401, 403):
        return "key_refused"
    if status == 400 and any(word in said.lower() for word in _BAD_KEY_WORDS):
        return "key_refused"
    return "unknown"


async def _post(url: str, headers: dict[str, str], body: dict[str, Any]) -> httpx.Response:
    async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
        return await client.post(url, headers=headers, json=body)


async def _meter(model: str, answered: httpx.Response) -> None:
    try:
        usage = answered.json().get("usage") or {}
        async with untenanted_session() as session:
            await record_platform_ai_usage(
                session,
                system_actor=_ACTOR,
                ref=new_assist_ref(),
                tokens_in=int(usage.get("prompt_tokens") or 1),
                tokens_out=int(usage.get("completion_tokens") or 1),
                model=model,
                feature=_ACTOR,
            )
    except Exception as exc:
        # A price nobody attested, or an answer without counts: it still answered.
        log.warning("service_ask_unmetered", extra={"error": type(exc).__name__})


async def _gemini() -> Answer:
    cfg = get_settings()
    model = cfg.in_call_model_default
    answered = await _post(
        f"{google_openai_compat_base_url()}/chat/completions",
        {"Authorization": f"Bearer {(cfg.gemini_api_key or '').strip()}"},
        {"model": model, "messages": [{"role": "user", "content": "Hi"}], "max_tokens": 1},
    )
    found = read_answer(answered.status_code, answered.text)
    if found == "works":
        await _meter(model, answered)
    return found


async def _sarvam() -> Answer:
    voice = next(iter(sarvam_voices.catalogue().values()))
    spoken = clear_voice_of(voice.voice_id)
    assert spoken is not None
    answered = await _post(
        f"{sarvam_voices.BASE_URL}/text-to-speech",
        {"api-subscription-key": (get_settings().sarvam_voice_api_key or "").strip()},
        {
            "text": "Ok",
            "language_code": "en-IN",
            "model": spoken.model,
            "speaker": spoken.voice_id,
        },
    )
    return read_answer(answered.status_code, answered.text)


#: Only what a call cannot go on without is asked. Another is believed again when it next works, or
#: when an operator types what was paid.
_ASK: Final[dict[str, Callable[[], Awaitable[Answer]]]] = {
    "gemini": _gemini,
    "sarvam": _sarvam,
}


def can_ask(key: str) -> bool:
    return key in _ASK


async def ask(key: str) -> Answer:
    """Never raises: a service we cannot reach has said nothing about our account."""
    try:
        return await _ASK[key]()
    except Exception as exc:
        log.warning("service_not_asked", extra={"service": key, "error": type(exc).__name__})
        return "unknown"


__all__ = ["TIMEOUT_S", "Answer", "ask", "can_ask", "read_answer"]
