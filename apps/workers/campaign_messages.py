"""Makes the message a campaign plays (D-1335, `campaigns/played_message`): typed words said by one
of our voices, or the owner's recording brought to a phone's own sound.

A recording is listened to by our speech-to-text sub-processor, as an owner's voice note is
(`speech_to_text`), so that an offer in one is refused as a typed one would be. It is not used until
it has been.
"""

from __future__ import annotations

import asyncio
import math
from collections.abc import Mapping
from decimal import ROUND_UP, Decimal
from typing import Any, Final
from uuid import UUID

import httpx
from arq import Retry
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.languages import built_language_tags
from whyb_shared.letters import language_of
from whyb_shared.loudness import levelled_wav, samples_of, speech_level, wav_parts
from whyb_shared.phone_sound import (
    NotSoundError,
    bars_of,
    message_file,
    parts_of,
    seconds_of,
    to_phone,
)
from whyb_shared.said_aloud import Wording

from apps.api.agents.first_words_audio import spoken_parts
from apps.api.agents.hosted_voices import parse_hosted_voice_id
from apps.api.campaigns import played_message
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.api.engine.catalogue import HostsVoices
from apps.workers.speech_to_text import CLIP_CEILING_S, meter_clip, transcribe
from apps.workers.storage import (
    StorageUnavailableError,
    campaign_message_key,
    delete_objects,
    read_campaign_message,
    store_campaign_message,
)

log = get_logger(__name__)

JOB_NAME: Final = "make_campaign_message"
HEARING_FEATURE: Final = "campaign_message"
#: Its owner is looking at the screen, so the tries follow closely.
_RETRY_AFTER_S: Final[tuple[float, ...]] = (5.0, 20.0)


class _CannotBeMadeError(Exception):
    """For a reason that trying again would meet again."""

    def __init__(self, problem: played_message.Problem) -> None:
        super().__init__(problem)
        self.problem = problem


async def make_campaign_message(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, message_id = UUID(str(payload["tenant_id"])), UUID(str(payload["message_id"]))
    async with tenant_session(tenant_id) as session:
        asked = await played_message.asked(session, message_id)
    if asked is None:
        # Settled already, perhaps by a run that stopped before it deleted what was uploaded.
        await _drop_recording(tenant_id, message_id)
        return "not_waited_for"
    async with tenant_session(tenant_id) as session:
        _, language = await played_message.notice_for(
            session, tenant_id=tenant_id, campaign_id=asked["campaign_id"]
        )
    try:
        if asked["source"] == "typed":
            clips, body = await _said(asked, language=language), str(asked["body"])
        else:
            clips, body = await _heard(tenant_id, message_id)
        sound, seconds = await asyncio.to_thread(
            message_file, clips, lead_in_s=get_settings().played_message_lead_in_seconds
        )
        if seconds > get_settings().played_message_max_seconds + 1:
            raise _CannotBeMadeError("too_long")
        bars = await asyncio.to_thread(bars_of, sound)
        key = campaign_message_key(tenant_id=tenant_id, message_id=message_id, slot="message")
        await store_campaign_message(key, sound)
    except _CannotBeMadeError as exc:
        return await _failed(tenant_id, message_id, exc.problem)
    except (ProblemError, httpx.HTTPError, RuntimeError) as exc:
        if (attempt := job_try(ctx)) < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc
        reason = exc.code if isinstance(exc, ProblemError) else type(exc).__name__
        log.warning(
            "campaign_message_not_made", extra={"message_id": str(message_id), "reason": reason}
        )
        return await _failed(tenant_id, message_id, "not_made")
    async with tenant_session(tenant_id) as session:
        kept = await played_message.mark_ready(
            session,
            message_id=message_id,
            body=body,
            audio_key=key,
            seconds=Decimal(str(seconds)).quantize(Decimal("0.1"), rounding=ROUND_UP),
            bars=bars,
        )
    await _drop_recording(tenant_id, message_id)
    return "ready" if kept else "not_waited_for"


async def _failed(tenant_id: UUID, message_id: UUID, problem: played_message.Problem) -> str:
    async with tenant_session(tenant_id) as session:
        await played_message.mark_failed(session, message_id=message_id, problem=problem)
    await _drop_recording(tenant_id, message_id)
    return problem


async def _drop_recording(tenant_id: UUID, message_id: UUID) -> None:
    """What was sent, once it is made or given up on. One left behind goes with the account."""
    key = campaign_message_key(tenant_id=tenant_id, message_id=message_id, slot="recording")
    try:
        await delete_objects([key])
    except StorageUnavailableError:
        log.warning("campaign_recording_not_dropped", extra={"message_id": str(message_id)})


async def _said(asked: Mapping[str, Any], *, language: str) -> list[Any]:
    engine, voice = get_engine(), parse_hosted_voice_id(asked["voice_id"])
    if not isinstance(engine, HostsVoices) or voice is None:
        raise _CannotBeMadeError("not_made")
    clips = []
    # The notice by itself, so it is said whole however the words after it are divided.
    for words in filter(None, (asked["begins_with"], asked["body"])):
        spoken_in = language_of(words, language, built_language_tags())
        line = Wording(spoken_in).line(words)
        for piece in spoken_parts(line):
            audio = await engine.preview_own_key_voice(
                voice_id=voice.vendor_id, text=piece, language=spoken_in
            )
            clips.append(await asyncio.to_thread(_to_phone, audio.data))
    return clips


async def _heard(tenant_id: UUID, message_id: UUID) -> tuple[list[Any], str]:
    sent = await read_campaign_message(
        campaign_message_key(tenant_id=tenant_id, message_id=message_id, slot="recording")
    )
    if sent is None:
        raise _CannotBeMadeError("unreadable")
    settings = get_settings()
    levelled, level = await asyncio.to_thread(
        levelled_wav,
        sent,
        target=settings.own_loop_voice_level_db,
        most=settings.own_loop_voice_lift_most_db,
    )
    if level is None:
        raise _CannotBeMadeError("no_words")
    # In equal parts, so the last is not a moment too short to be made out.
    whole = seconds_of(levelled) or 0.0
    count = max(1, math.ceil(whole / (CLIP_CEILING_S - 1)))
    # A thousandth over, or rounding down would leave a few samples as one part more.
    parts = parts_of(levelled, longest_s=whole / count + 0.001)
    words, unheard = [], False
    for part in parts:
        heard = await transcribe(part, "audio/wav")
        await meter_clip(tenant_id, feature=HEARING_FEATURE)
        words.append(heard)
        unheard = unheard or (not heard and await asyncio.to_thread(_has_speech, part))
    said = " ".join(filter(None, words))
    if not said:
        raise _CannotBeMadeError("no_words")
    if unheard:
        # An offer in it would have passed as if nothing had been said there.
        raise _CannotBeMadeError("part_unheard")
    return [await asyncio.to_thread(_to_phone, levelled)], said


def _has_speech(part: bytes) -> bool:
    found = wav_parts(part)
    return found is not None and speech_level(samples_of(found[1]), found[0]) is not None


def _to_phone(clip: bytes) -> Any:
    try:
        return to_phone(clip)
    except NotSoundError:
        raise _CannotBeMadeError("unreadable") from None


__all__ = ["JOB_NAME", "make_campaign_message"]
