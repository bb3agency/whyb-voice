"""A voice chosen for a new agent, so its first test call can happen at all (D-855).

Publishing refuses an agent with no voice (`engine_choice.VOICE_REQUIRED`): a call on no
chosen voice could not be priced. An owner meeting their first agent has not
chosen one, so "Meet your agent" chooses for them and shows the choice with "Hear it" and
"Change" before the call.

A STUDIO VOICE FIRST (founder, 23 Oct 2026, superseding the same day's "a Clear voice": "show
the clients the full potential"). Clear is offered under "Change". Studio is chosen only when
the account could really use it:

* Studio is open (`studio_voices.studio_open_to`): our Cartesia key is held and Studio voices
  are listed;
* on a trial, its Studio test minutes are not used up: a Studio test call is refused once they
  reach the console's `trial_studio_minutes` (`trial_access.refuse_trial_studio_over_cap`).

Otherwise a Clear voice, and the reason travels with the choice so the card can say in one
short line why it is not Studio. The candidates are always the client picker's own list
(`hosted_voices.offered_hosted_voices`: added, enabled, still listed) narrowed by the picker's
own pricing ground (`hosted_voice_unofferable_reason`), so this never chooses a voice the owner
could not have chosen themselves.

THE ORDER within a rung: a voice that speaks the agent's language, one whose accent is that
language before the rest, then the provider's own name for it, so the same catalogue gives
every new agent of a language the same first voice.

THE ADMIN'S DEFAULT AGENT (founder, 16 Nov 2026; `agents/default_agent`) may name a voice. It
is chosen first whenever it is among this account's candidates on a rung it may use and suits the
language (`preferred_for`: a Telugu voice speaks Hindi with a Telugu accent, so it gives way to a
Hindi one); otherwise the ranking below stands in for it.

A VOICE OF THE AGENT'S GENDER (founder, 23 Oct 2026): the default agent is "Anjali" unless the
admin renames it, so the voice is chosen among female voices first (the default agent's
`gender`, which is the admin's voice's own when one is set): a Studio voice of that gender,
else a Clear one (`no_female_studio_voice` when Studio could have been used but has no woman's
voice for the language). Only when none can be chosen on either rung is the best voice kept,
flagged `not_female` so the card says so. The operator's gender tag wins over the provider's
word, as on the client shelf (`stated_gender`). A voice neither of them gives a gender is not
counted as either: the name must match what the caller hears. Nor is it flagged when it is
the one kept: the card's "No woman's voice speaks this language yet" would then be said of a
voice that may well be a woman's, beside a list naming it as one that speaks the language.
"""

from __future__ import annotations

from collections.abc import Iterable, Set
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.hosted_voices import (
    STUDIO_VOICE_PROVIDER,
    HostedVoiceRow,
    hosted_voice_unofferable_reason,
    offered_hosted_voices,
    rung_of_source,
)
from apps.api.agents.studio_voices import studio_open_to
from apps.api.agents.voice_offer import tts_price_is_billable
from apps.api.billing.engine_minutes import attested_rate_keys
from apps.api.billing.trials import trial_seconds_used
from apps.api.compliance.trial_access import restricting_trial
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.api.engine.catalogue import HostsVoices
from apps.api.engine.hosted_platform import engine_platform_label

Rung = Literal["clear", "studio"]

#: Why a Clear voice was chosen instead of Studio, for the card's one line.
StudioFallback = Literal[
    "studio_unavailable", "studio_minutes_used", "no_studio_voice", "no_female_studio_voice"
]

FALLBACKS: Final[tuple[str, ...]] = (
    "studio_unavailable",
    "studio_minutes_used",
    "no_studio_voice",
    "no_female_studio_voice",
)

Gender = Literal["female", "male"]


@dataclass(frozen=True, slots=True)
class PickedVoice:
    row: HostedVoiceRow
    rung: Rung
    #: Set when a Clear voice stands in for Studio.
    fallback: StudioFallback | None = None
    #: No female voice could be chosen, so this one is not a woman's (or states no gender).
    not_female: bool = False


def gender_of(stated: str | None) -> Gender | None:
    """The provider's free-text gender as one of ours, or None when it does not say."""
    word = (stated or "").strip().casefold()
    if word.startswith(("f", "w")):
        return "female"
    if word.startswith("m"):
        return "male"
    return None


def stated_gender(row: HostedVoiceRow) -> Gender | None:
    """The operator's tag, else the provider's word: an own-key voice has only the tag."""
    return row.gender_tag or gender_of(row.gender)


async def voice_gender(session: AsyncSession, voice_id: str | None) -> Gender | None:
    """The gender `voice_id` is given in the voice catalogue, the operator's tag first, or None
    (no voice, one the catalogue does not hold, or one given none). The catalogue has no tenant,
    so any session reads it."""
    if not voice_id:
        return None
    stated = (
        await session.execute(
            text(
                "SELECT COALESCE(gender_tag, gender) FROM platform_voice_catalog "
                "WHERE voice_id = :v"
            ),
            {"v": voice_id},
        )
    ).scalar()
    return gender_of(None if stated is None else str(stated))


def _of_gender(rows: list[HostedVoiceRow], gender: Gender) -> list[HostedVoiceRow]:
    return [row for row in rows if stated_gender(row) == gender]


def _base(tag: str | None) -> str:
    return (tag or "").split("-")[0].strip().casefold()


def rank_voices(
    rows: Iterable[HostedVoiceRow],
    *,
    rung: Rung,
    engine: str,
    language: str,
    attested: Set[str],
    platform: str,
    voice_key_priced: bool,
) -> list[HostedVoiceRow]:
    """The voices of `rung` that can be chosen today for an agent speaking `language`, best
    first."""
    fit: list[HostedVoiceRow] = []
    for row in rows:
        if rung_of_source(engine, row.source) != rung:
            continue
        reason = hosted_voice_unofferable_reason(
            row,
            attested=attested,
            voice_key_priced=voice_key_priced,
            platform=platform,
            audience="client",
        )
        if reason is not None:
            continue
        if row.languages and language not in row.languages:
            continue
        fit.append(row)
    wanted = _base(language)
    return sorted(
        fit, key=lambda row: (_base(row.accent) != wanted, row.vendor_label, row.voice_id)
    )


async def studio_hindrance(tenant_id: UUID) -> StudioFallback | None:
    """Why this account cannot be given a Studio voice right now, or None when it can."""
    async with tenant_session(tenant_id) as session:
        if not await studio_open_to(session, tenant_id=tenant_id):
            return "studio_unavailable"
        trial = await restricting_trial(session, tenant_id=tenant_id)
        if trial is None:
            return None
        used = await trial_seconds_used(session, tenant_id=tenant_id, trial=trial, studio=True)
    if used >= get_settings().trial_studio_minutes * 60:
        return "studio_minutes_used"
    return None


async def pick_voice(
    tenant_id: UUID,
    language: str,
    *,
    preferred: str | None = None,
    gender: Gender = "female",
) -> PickedVoice | None:
    """The voice a new agent speaking `language` starts with: `preferred` (the admin's default
    agent voice, `agents/default_agent`) when this account can be given it, else Studio when
    this account can use it, else Clear with the reason, each among `gender`'s voices first.
    None when the engine hosts no voices or none can be chosen today. The catalogue is
    platform-scoped, so it is read on its own short session (as
    `GET /v1/agents/engine-catalogue` reads it)."""
    engine = get_engine()
    if not isinstance(engine, HostsVoices):
        return None
    async with untenanted_session() as session:
        attested = await attested_rate_keys(session, engine=engine.name, at=datetime.now(UTC))
        rows = await offered_hosted_voices(session, tenant_id=tenant_id)
    ranked = {
        rung: rank_voices(
            rows,
            rung=rung,
            engine=engine.name,
            language=language,
            attested=attested,
            platform=engine_platform_label(engine),
            voice_key_priced=tts_price_is_billable(STUDIO_VOICE_PROVIDER),
        )
        for rung in ("studio", "clear")
    }
    hindrance = await studio_hindrance(tenant_id)
    usable = [*(ranked["studio"] if hindrance is None else ()), *ranked["clear"]]
    return choose_voice(
        ranked["studio"],
        ranked["clear"],
        hindrance,
        preferred=preferred_for(usable, preferred, language=language, gender=gender),
        gender=gender,
    )


def preferred_for(
    usable: list[HostedVoiceRow],
    preferred: str | None,
    *,
    language: str,
    gender: Gender = "female",
) -> str | None:
    """The admin's default voice, unless its own language is another than `language` and one of
    `gender` in `usable` has `language` as its own. English is spoken naturally by all of them."""
    wanted = _base(language)
    held = next((row for row in usable if row.voice_id == preferred), None)
    if held is None or not held.accent or wanted == "en" or _base(held.accent) == wanted:
        return preferred
    own = [row for row in usable if _base(row.accent) == wanted]
    return None if _of_gender(own, gender) else preferred


def choose_voice(
    studio: list[HostedVoiceRow],
    clear: list[HostedVoiceRow],
    hindrance: StudioFallback | None,
    *,
    preferred: str | None = None,
    gender: Gender = "female",
) -> PickedVoice | None:
    """`preferred` when it is among the voices this account can use; otherwise a Studio voice
    of `gender` when nothing stands in Studio's way, else a Clear voice of `gender` with the
    reason; with no voice of `gender` on either rung, the best voice as before, flagged.

    A preferred Clear voice was chosen by the admin, so it carries no fallback reason. The
    wire's `not_female` and `no_female_studio_voice` speak of a woman's voice, so they are set
    only when a woman's voice was wanted; a man's voice not found is not flagged."""
    usable_studio = studio if hindrance is None else []
    if preferred is not None:
        rungs: tuple[tuple[Rung, list[HostedVoiceRow]], ...] = (
            ("studio", usable_studio),
            ("clear", clear),
        )
        for rung, rows in rungs:
            match = next((row for row in rows if row.voice_id == preferred), None)
            if match is not None:
                return PickedVoice(row=match, rung=rung)
    womans = gender == "female"
    if studio_match := _of_gender(usable_studio, gender):
        return PickedVoice(row=studio_match[0], rung="studio")
    if clear_match := _of_gender(clear, gender):
        reason: StudioFallback = hindrance or (
            "no_female_studio_voice" if usable_studio and womans else "no_studio_voice"
        )
        return PickedVoice(row=clear_match[0], rung="clear", fallback=reason)
    if usable_studio:
        best = usable_studio[0]
        return PickedVoice(row=best, rung="studio", not_female=womans and _stated(best))
    if not clear:
        return None
    best = clear[0]
    return PickedVoice(
        row=best,
        rung="clear",
        fallback=hindrance or "no_studio_voice",
        not_female=womans and _stated(best),
    )


def _stated(row: HostedVoiceRow) -> bool:
    """Whether anyone says what gender `row` is (here, kept for want of a woman's, so not
    one): only then may the card say it is not a woman's voice."""
    return stated_gender(row) is not None


__all__ = [
    "FALLBACKS",
    "Gender",
    "PickedVoice",
    "Rung",
    "StudioFallback",
    "choose_voice",
    "gender_of",
    "pick_voice",
    "preferred_for",
    "rank_voices",
    "stated_gender",
    "studio_hindrance",
    "voice_gender",
]
