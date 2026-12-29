"""Our own copy of every offered voice, so pressing play asks no provider (D-1330).

A voice an operator added speaks our greeting once in each language we offer that it can speak, and
the clips are kept in our storage. Everybody who presses play hears that copy. Adding or enabling a
voice asks for its samples at once (`make_voice_samples`); the sweep makes what is still missing: a
language we offer since, or a voice whose provider refused.
"""

from __future__ import annotations

from typing import Any, Final

from sqlalchemy import text

from apps.api.agents.hosted_voices import (
    read_hosted_voice,
    record_level,
    record_preview,
    record_sample,
)
from apps.api.agents.languages import BUILT_LANGUAGES
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import admin_session
from apps.api.engine import get_engine
from apps.api.engine.catalogue import HostsVoices
from apps.workers.storage import store_voice_preview, voice_sample_key

log = get_logger(__name__)

SWEEP_MINUTES: Final = set(range(3, 60, 10))
#: Each is a few seconds of a provider's time, on the keys live calls speak with.
_AT_ONCE: Final = 10

#: In no order, so a voice whose provider will not speak cannot hold back the others.
_MISSING_SQL: Final = (
    "SELECT v.voice_id, spoken.language FROM platform_voice_catalog v "
    "CROSS JOIN LATERAL (SELECT DISTINCT unnest(v.languages) AS language) spoken "
    "WHERE v.tts_model IN ('engine', 'byok') AND v.origin = 'operator' "
    "AND v.curation_state <> 'archived' AND v.withdrawn_at IS NULL "
    "AND spoken.language = ANY(:offered) "
    "AND (CAST(:voice AS text) IS NULL OR v.voice_id = :voice) "
    "AND NOT EXISTS (SELECT 1 FROM platform_voice_samples s "
    "WHERE s.voice_id = v.voice_id AND s.language = spoken.language) "
    "ORDER BY random() LIMIT :n"
)


async def make_voice_samples(ctx: dict[str, Any], payload: dict[str, Any]) -> int:
    """The samples one voice still lacks, asked for as it is added or enabled."""
    return await _make_missing(str(payload["voice_id"]), most=len(BUILT_LANGUAGES))


async def sweep_voice_samples(ctx: dict[str, Any]) -> int:
    """The samples any added voice still lacks, some at a time."""
    return await _make_missing(None, most=_AT_ONCE)


async def _make_missing(voice_id: str | None, *, most: int) -> int:
    engine = get_engine()
    if not isinstance(engine, HostsVoices) or engine.capabilities.is_ours("tts"):
        return 0
    async with admin_session() as session:
        missing = (
            await session.execute(
                text(_MISSING_SQL),
                {"voice": voice_id, "offered": list(BUILT_LANGUAGES), "n": most},
            )
        ).all()
    return sum([await _make(engine, row.voice_id, row.language) for row in missing])


async def _make(engine: HostsVoices, voice_id: str, language: str) -> bool:
    async with admin_session() as session:
        voice = await read_hosted_voice(session, voice_id)
    try:
        audio = await engine.preview_own_key_voice(
            voice_id=voice.vendor_id, text=None, language=language
        )
    except ProblemError as exc:
        log.warning(
            "voice_sample_not_made",
            extra={"voice_id": voice_id, "language": language, "reason": exc.code},
        )
        return False
    key = await store_voice_preview(
        key=voice_sample_key(voice_id, language), data=audio.data, content_type=audio.content_type
    )
    async with admin_session() as session:
        # Read again, and held: an operator may have given a clip while this one was made.
        voice = await read_hosted_voice(session, voice_id, for_update=True)
        await record_sample(
            session,
            voice_id=voice_id,
            language=language,
            object_key=key,
            content_type=audio.content_type,
            replaces=False,
        )
        if audio.speech_level_db is not None:
            await record_level(session, voice_id=voice_id, level_db=audio.speech_level_db)
        # With no language named, the voice's own is played.
        if voice.preview_source != "upload" and (
            language == voice.own_language or not voice.preview_available
        ):
            await record_preview(
                session,
                voice_id=voice_id,
                object_key=key,
                content_type=audio.content_type,
                source="vendor",
            )
    log.info("voice_sample_made", extra={"voice_id": voice_id, "language": language})
    return True
