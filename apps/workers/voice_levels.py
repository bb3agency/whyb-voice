"""How loud each voice on offer speaks, measured without anybody asking (D-1242).

A call can lift a quiet voice only once its level is known. A voice is measured when an operator
has a sample of it made; this does it for the rest, so a voice is as loud as the others within
minutes of being offered. It is one spoken line for each voice, once, charged to our key per
character.
"""

from __future__ import annotations

from typing import Any, Final

from sqlalchemy import text

from apps.api.agents.hosted_voices import read_hosted_voice, record_level, record_preview
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import admin_session
from apps.api.engine import get_engine
from apps.api.engine.catalogue import HostsVoices
from apps.workers.storage import store_voice_preview, voice_sample_key

log = get_logger(__name__)

MEASURE_MINUTES: Final = set(range(8, 60, 10))
#: Each is a few seconds of a provider's time, and a shelf is a few dozen voices.
_AT_ONCE: Final = 5

#: In no order, so one voice whose provider will not speak cannot hold back the others.
_UNMEASURED_SQL: Final = (
    "SELECT voice_id FROM platform_voice_catalog "
    "WHERE tts_model IN ('engine', 'byok') AND curation_state = 'enabled' "
    "AND withdrawn_at IS NULL AND speech_level_at IS NULL ORDER BY random() LIMIT :n"
)


async def measure_voice_levels(ctx: dict[str, Any]) -> int:
    """How many were measured."""
    engine = get_engine()
    if engine.name != "pipecat" or not isinstance(engine, HostsVoices):
        # Only our own loop can make a voice louder, and only its samples are measured.
        return 0
    async with admin_session() as session:
        ids = (await session.execute(text(_UNMEASURED_SQL), {"n": _AT_ONCE})).scalars().all()
    return sum([await _measure(engine, voice_id) for voice_id in ids])


async def _measure(engine: HostsVoices, voice_id: str) -> bool:
    async with admin_session() as session:
        voice = await read_hosted_voice(session, voice_id)
    try:
        # The line an operator's own press speaks, so the sample clients hear stays the same one.
        audio = await engine.preview_own_key_voice(
            voice_id=voice.vendor_id, text=None, language=voice.own_language
        )
    except ProblemError as exc:
        log.warning("voice_not_measured", extra={"voice_id": voice_id, "reason": exc.code})
        return False
    key = None
    if voice.preview_source != "upload" and audio.speech_level_db is not None:
        # One we had made is this one, at the common level. Under a name of its own, never the
        # one an operator's upload is kept under.
        key = await store_voice_preview(
            key=voice_sample_key(voice_id, voice.own_language or ""),
            data=audio.data,
            content_type=audio.content_type,
        )
    async with admin_session() as session:
        # Read again, and held: an operator may have given a clip while this one was made, and the
        # clip an operator chose stays.
        voice = await read_hosted_voice(session, voice_id, for_update=True)
        await record_level(session, voice_id=voice_id, level_db=audio.speech_level_db)
        if key is not None and voice.preview_source != "upload":
            await record_preview(
                session,
                voice_id=voice_id,
                object_key=key,
                content_type=audio.content_type,
                source="vendor",
            )
    log.info(
        "voice_measured",
        extra={"voice_id": voice_id, "speech_level_db": audio.speech_level_db},
    )
    return audio.speech_level_db is not None


__all__ = ["MEASURE_MINUTES", "measure_voice_levels"]
