"""Every voice as loud as the next, in a sample and on a call (D-1242).

What each voice is measured at is kept on its catalogue row (`platform_voice_catalog
.speech_level_db`). The level aimed for is a live setting and what a voice needs is worked out when
a call opens, so changing it needs nothing measured again. A whole clip is measured by itself.
"""

from __future__ import annotations

from collections.abc import Mapping

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import voice_lines
from whyb_shared.engine import AgentConfig
from whyb_shared.loudness import gain_for, levelled_mulaw, levelled_wav, volume_db

from apps.api.agents.voices import GENDER_TAGS
from apps.api.core.settings import get_settings
from apps.api.engine.catalogue import PreviewAudio
from apps.api.engine.own_stack import clear_voice_id


def levelled(audio: PreviewAudio, *, volume: float | None) -> PreviewAudio:
    """A sample as a call would sound: at the common level, and louder or quieter by the agent's
    own volume."""
    settings, asked = get_settings(), volume_db(volume)
    data, level = levelled_wav(
        audio.data,
        target=settings.own_loop_voice_level_db + asked,
        most=settings.own_loop_voice_lift_most_db,
    )
    return PreviewAudio(
        data=data,
        content_type=audio.content_type,
        speech_level_db=None if level is None else level - asked,
    )


def levelled_opening(sound: bytes, sample_rate: int, *, volume: float | None) -> bytes:
    settings = get_settings()
    return levelled_mulaw(
        sound,
        sample_rate,
        target=settings.own_loop_voice_level_db + volume_db(volume),
        most=settings.own_loop_voice_lift_most_db,
    )


_LEVELS_SQL = (
    "SELECT engine_voice_id, speech_level_db FROM platform_voice_catalog "
    "WHERE engine_voice_id = ANY(:voices) AND speech_level_db IS NOT NULL"
)


async def gains_for(session: AsyncSession, cfg: AgentConfig) -> Mapping[str, float]:
    """What the agent's own voice and every Sarvam voice that may stand in for it need, by the
    provider's id for the voice. One nobody has measured is not named, and plays as it comes."""
    stand_ins = (clear_voice_id(*voice_lines.stand_in_voice(g)) for g in (None, *GENDER_TAGS))
    voices = {cfg.engine_byok_voice_id or cfg.engine_voice_id, *stand_ins} - {None}
    settings = get_settings()
    rows = await session.execute(text(_LEVELS_SQL), {"voices": sorted(v for v in voices if v)})
    return {
        str(voice): gain_for(
            float(level),
            target=settings.own_loop_voice_level_db,
            most=settings.own_loop_voice_lift_most_db,
        )
        for voice, level in rows
    }


__all__ = ["gains_for", "levelled", "levelled_opening"]
