"""An agent's opening as sound, made before anybody rings (D-1145).

A caller who has been picked up hears nothing until a voice has been reached and has made its first
sound. The opening is the one line known beforehand, so it is made when the agent is saved, kept
on the agent's own record and handed to our loop with the call's session.

WORD FOR WORD. The opening carries the AI and recording notices (hard rule 5), so what is kept is
named by a digest of the exact words and of everything the voice was told
(`key_of`). A call is given the sound only when the digest of what it is about to say is the one
kept; any change of the words, the voice, its speed or its dictionary simply finds nothing, and the
opening is spoken live as it always was. The loop checks the words again
(`voice_worker.opening.made_ahead`).

An opening with a value of the call in it (a name) is never made ahead. Nor is a stopped agent's,
which is said to nobody for long, nor a Gnani voice's, whose connections are few.
"""

from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import extract_variable_names
from whyb_shared.engine import EngineAgentRef, tenant_of_pipecat_ref
from whyb_shared.voice_session import OpeningSound, SpeakingConfig

from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import joined_tenant_session
from apps.api.engine import cartesia_voices, koyal_voices, sarvam_voices
from apps.api.engine.clear_companies import KOYAL, company_of, speaks_language
from apps.api.engine.vendor_http import unreadable_answer
from apps.api.engine.voice_levels import levelled_opening
from apps.api.engine.voice_records import HeldAgent, read_agent
from apps.api.engine.voice_sessions import SessionCall, build_session, first_words

log = get_logger(__name__)

#: A phone line's own way of holding sound, so nothing is lost by keeping it so.
ENCODING: Final = "mulaw"
SAMPLE_RATE: Final = 8000
#: Goes up when the way a sound is made changes, so every kept one is made again.
_MADE_AS: Final = 1
#: A minute of sound. It travels in the session while a caller waits.
MAX_BYTES: Final = SAMPLE_RATE * 60
#: Nobody speaks faster than this: less sound than the words need was cut short.
_FASTEST_CHARS_PER_S: Final = 40


#: Who says one line in a call's own settings, by provider.
_SPEAK: Final = {
    "cartesia": cartesia_voices.phone_line,
    "sarvam": sarvam_voices.phone_line,
    KOYAL.provider: koyal_voices.phone_line,
}


@dataclass(frozen=True, slots=True)
class Wanted:
    key: str
    text: str
    speaking: SpeakingConfig


def key_of(said: str, speaking: SpeakingConfig) -> str:
    """Names one sound by all that decides it."""
    voice = speaking.model_dump(mode="json")
    for later in ("voice_language", "dictionary_version"):
        # Left out where it says nothing, or every opening made before there was such a field would
        # be spoken live and bought again.
        if voice[later] is None:
            del voice[later]
    if speaking.provider == "cartesia":
        # Only a call knows it (`SessionCall.studio_gender`), and it says nothing of this sound.
        voice["stand_in"] = None
    # The sound is measured by itself (`voice_levels.levelled_opening`), whatever its voice was.
    voice.pop("gain_db", None)
    (voice["stand_in"] or {}).pop("gain_db", None)
    settings = get_settings()
    level = [settings.own_loop_voice_level_db, settings.own_loop_voice_lift_most_db]
    told = {"made_as": _MADE_AS, "text": said, "speaking": voice, "level": level}
    return hashlib.sha256(json.dumps(told, sort_keys=True).encode()).hexdigest()


def wanted(agent: HeldAgent) -> Wanted | None:
    """The opening to make for this agent; None when it is spoken live."""
    if not get_settings().own_loop_opening_ahead or agent.override is not None:
        return None
    if extract_variable_names(first_words(agent)):
        return None
    # The words and the voice are read off a session and not worked out again: whatever a call
    # does to the opening before a voice has it is then done to this one too.
    voice, language = agent.config.engine_voice_id, agent.config.language_primary
    company = company_of(voice)
    call = build_session(
        agent,
        SessionCall(
            ref="",
            direction="inbound",
            time_limit_s=60,
            values={},
            # As a call on this agent would be spoken, so a company its account may not use is sent
            # nothing.
            own_voice=company is None
            or (company.ready(UUID(agent.config.tenant_id)) and speaks_language(voice, language)),
        ),
    )
    said, speaking = call.first_words.strip(), call.speaking
    if not said or speaking.provider not in _SPEAK:
        return None
    return Wanted(key_of(said, speaking), said, speaking)


_KEPT_SQL: Final = (
    "SELECT opening_sound FROM pipecat_agents "
    "WHERE engine_agent_ref = :ref AND opening_sound_key = :key"
)
_KEPT_KEY_SQL: Final = "SELECT opening_sound_key FROM pipecat_agents WHERE engine_agent_ref = :ref"
#: `updated_at` stays: the agent has not changed.
_KEEP_SQL: Final = (
    "UPDATE pipecat_agents SET opening_sound = :sound, opening_sound_key = :key "
    "WHERE engine_agent_ref = :ref AND opening_sound_key IS DISTINCT FROM :key"
)


async def kept_key(session: AsyncSession, ref: EngineAgentRef) -> str | None:
    key = await session.scalar(text(_KEPT_KEY_SQL), {"ref": ref})
    return str(key) if key is not None else None


async def for_call(
    session: AsyncSession, ref: EngineAgentRef, *, said: str, speaking: SpeakingConfig
) -> OpeningSound | None:
    """The sound of exactly `said` in exactly this voice, when it was made."""
    said = said.strip()
    if not said or not get_settings().own_loop_opening_ahead:
        return None
    sound = await session.scalar(text(_KEPT_SQL), {"ref": ref, "key": key_of(said, speaking)})
    if not sound:
        return None
    return OpeningSound(
        text=said,
        language=speaking.language,
        encoding=ENCODING,
        sample_rate=SAMPLE_RATE,
        sound=base64.b64encode(bytes(sound)).decode("ascii"),
    )


async def make(ref: EngineAgentRef) -> str:
    """Make the agent's opening and keep it in the last one's place. Raises what the voice's
    provider raises. An opening that is spoken live from now on takes the old sound away."""
    tenant_id = tenant_of_pipecat_ref(ref)
    if tenant_id is None:
        return "not_ours"
    async with joined_tenant_session(tenant_id) as session:
        agent = await read_agent(ref, session)
        want, held = wanted(agent), await kept_key(session, ref)
    if want is None:
        if held is not None:
            await _keep(ref, None, None)
        return "spoken_live"
    if held == want.key:
        return "kept"
    sound = await _spoken(want)
    await _keep(ref, want.key, sound)
    log.info(
        "opening_sound_made",
        extra={"engine_agent_ref": ref, "characters": len(want.text), "bytes": len(sound)},
    )
    return "made"


async def _keep(ref: EngineAgentRef, key: str | None, sound: bytes | None) -> None:
    tenant_id = tenant_of_pipecat_ref(ref)
    assert tenant_id is not None
    async with joined_tenant_session(tenant_id) as session:
        await session.execute(text(_KEEP_SQL), {"ref": ref, "key": key, "sound": sound})


async def _spoken(want: Wanted) -> bytes:
    speak = _SPEAK[want.speaking.provider]
    sound = without_header(await speak(want.text, want.speaking))
    seconds = len(sound) / SAMPLE_RATE
    if len(sound) > MAX_BYTES or seconds < len(want.text) / _FASTEST_CHARS_PER_S:
        raise unreadable_answer("the opening came back too long or cut short")
    return levelled_opening(sound, SAMPLE_RATE, volume=want.speaking.volume)


def without_header(sound: bytes) -> bytes:
    """The samples of a WAV file; anything else as it is. Neither provider's page says whether its
    mu-law comes with a header, which would be heard as a click."""
    if sound[:4] != b"RIFF" or sound[8:12] != b"WAVE":
        return sound
    at = 12
    while at + 8 <= len(sound):
        size = int.from_bytes(sound[at + 4 : at + 8], "little")
        if sound[at : at + 4] == b"data":
            # A streamed file does not know its length, and says the most there is or nothing.
            return sound[at + 8 : at + 8 + size] if size else sound[at + 8 :]
        at += 8 + size + size % 2
    return b""


__all__ = [
    "ENCODING",
    "MAX_BYTES",
    "SAMPLE_RATE",
    "Wanted",
    "for_call",
    "kept_key",
    "key_of",
    "make",
    "wanted",
    "without_header",
]
