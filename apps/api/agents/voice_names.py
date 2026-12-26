"""The name a client reads for a voice: "Clear 2", "Studio 1" (D-1241).

A client never reads the platform's own name for a voice (Kavitha, Pavan): their agent has a
name of its own, and a second person's name beside it reads as somebody else. Every read a
client can reach takes the name from here; an operator reads both
(`hosted_voices.HostedVoiceRow.operator_name`).

THE NUMBER (`platform_voice_catalog.client_number`) IS GIVEN THE FIRST TIME A VOICE IS SWITCHED ON
FOR CLIENTS (`hosted_voices.set_hosted_curation`), the first moment a client could read it. Given
at adding instead, a voice added and never offered would leave a gap in what clients see. It is
one more than the highest its tier ever gave, and nothing changes or clears it: a voice switched
off, archived or no longer listed keeps its row and so its number.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.models import PlatformVoiceCatalogEntry
from apps.api.billing.rates import VoiceTier, voice_tier_label
from apps.api.engine.catalogue import HostedVoiceSource

#: The tier each source of voices is sold on, whichever engine is in use
#: (`hosted_voices.rung_of_source` is the billing map's answer, for one engine).
_TIER_OF_SOURCE: Final[dict[HostedVoiceSource, VoiceTier]] = {"engine": "clear", "byok": "studio"}

#: The clients' name, or an operator's "Clear 2 (Pavan)".
_NUMBERED: Final = re.compile(
    r"^\s*(clear|studio)\s+([1-9]\d{0,5})\s*(?:\([^()]*\)\s*)?$", re.IGNORECASE
)


def client_voice_name(source: HostedVoiceSource, number: int | None) -> str:
    """ "Clear 2", or "Clear voice" for a voice no client was ever offered."""
    tier = voice_tier_label(_TIER_OF_SOURCE[source])
    return f"{tier} {number}" if number is not None else f"{tier} voice"


async def next_client_number(session: AsyncSession, source: HostedVoiceSource) -> int:
    """The number the next voice of this tier gets. Holds the tier until the caller commits, so
    two operators pressing at once are given two numbers rather than one of them an error."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"voice_client_number:{source}"},
    )
    entry = PlatformVoiceCatalogEntry
    highest = await session.scalar(
        select(func.max(entry.client_number)).where(entry.tts_model == source)
    )
    return (highest or 0) + 1


async def client_voice_names(session: AsyncSession, voice_ids: Sequence[str]) -> dict[str, str]:
    """Each catalogue voice's name as a client reads it. An id with no hosted row is left out."""
    if not voice_ids:
        return {}
    entry = PlatformVoiceCatalogEntry
    rows = await session.execute(
        select(entry.voice_id, entry.tts_model, entry.client_number).where(
            entry.voice_id.in_(voice_ids)
        )
    )
    return {
        voice_id: client_voice_name(source, number)
        for voice_id, source, number in rows
        if source in _TIER_OF_SOURCE
    }


async def voice_id_named(session: AsyncSession, name: str) -> str | None:
    """The catalogue id of the voice a client reads as `name` ("clear 2"), or None."""
    said = _NUMBERED.match(name)
    if said is None:
        return None
    source = next(s for s, tier in _TIER_OF_SOURCE.items() if tier == said.group(1).lower())
    entry = PlatformVoiceCatalogEntry
    found: str | None = await session.scalar(
        select(entry.voice_id).where(
            entry.tts_model == source, entry.client_number == int(said.group(2))
        )
    )
    return found


__all__ = ["client_voice_name", "client_voice_names", "next_client_number", "voice_id_named"]
