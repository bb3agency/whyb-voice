"""The speech our own keys buy (D-1097).

Every agent hears through Sarvam, thinks with our Gemini and speaks on one of two rungs: Clear is
Sarvam's Bulbul, and Plivo's Koyal too while an operator has it switched on; Studio is Cartesia.
This module holds how a voice is named in our catalogue, the values a dial fills into the prompt,
and which of the two voice keys is installed.

A Clear voice's catalogue id carries its Bulbul generation (`sarvam-v4-kavitha_te_conversation`)
because a v3 voice fails on v4 Flash and the reverse (Bolna's docs, `sarvam-voice.md`, read 2 Dec
2026; our copy is `bolna-findings/snapshots/2026-12-02/` at commit 904a6d7c1), so the model is a
fact about the voice and not a second choice that could disagree with it. A Koyal voice's carries
its one language and its gender (`koyal-te-m-<Plivo's id>`), which a call has to know without asking
for Plivo's list.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final
from uuid import UUID

from whyb_shared import koyal_speech, spoken_lines, voice_lines
from whyb_shared.engine import (
    DETAILS_VARIABLE,
    EARLIER_CALLS_VARIABLE,
    LAYER_SEPARATOR,
    NAME_VARIABLE,
    PHONE_VARIABLE,
    PLATFORM_CALL_VARIABLES,
    REASON_VARIABLE,
    TODAY_VARIABLE,
    WE_RANG_MAX,
    WE_RANG_VARIABLE,
    AgentConfig,
    CallContext,
    ExecutionSnapshot,
    call_details_value,
    call_instructions,
    call_reason_value,
    call_variable_value,
    contact_call_variables,
    person_name_value,
    phone_value,
    reads_as_a_detail,
    said_first_values,
    today_value,
    without_this_call,
)
from whyb_shared.events import CallBilling
from whyb_shared.model_lifecycle import is_shut_down
from whyb_shared.spoken_style import opening_in

from apps.api.core.brand import SPOKEN_PRODUCT
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.engine.catalogue import OwnVoiceKeyState
from apps.api.engine.forwarding_probe import (
    FORWARDING_TEST_AGENT_NAMES,
    TEST_CALL_MAX_SECONDS,
    TEST_CALL_PURPOSE,
    TEST_CALL_SCRIPT,
    ForwardingLegReport,
)

#: The company behind each rung's voice, as `platform_voice_catalog.provider` spells it.
CLEAR_PROVIDER: Final = "sarvam"
STUDIO_PROVIDER: Final = "cartesia"
#: The other company whose voices are Clear (`clear_companies`).
KOYAL_PROVIDER: Final = koyal_speech.PROVIDER

_CLEAR_MODELS: Final[dict[str, str]] = {"v4": "bulbul:v4-flash", "v3": "bulbul:v3"}
_CLEAR_ID: Final = re.compile(r"^sarvam-(v3|v4)-([a-z0-9_-]{1,80})$")
#: A voice of Gnani, which D-1409 removed. An agent, or an old version of one that somebody
#: restores, can still name one.
_REMOVED_ID: Final = re.compile(r"^gnani-(?:v3|v25)-([a-z]{1,40})$")
#: Those of its voices that were men's, so that whoever speaks for one is of the same gender.
_REMOVED_MEN: Final = (
    "arko avinash deepak devansh dhruva girish harshad hemraj ishaan jalaj kavin mahendra "
    "manjunath nitin omkar prakash pranav rahulmehta rajeev rakesh riyaan roopesh santosh shlok "
    "shubham veera vikramdasu vikrant vinod yashraj zayan"
)
_KOYAL_ID: Final = re.compile(r"^koyal-([a-z]{2,3})-([fm])-([A-Za-z0-9_-]{1,80})$")
_KOYAL_GENDERS: Final[dict[str, str]] = {"f": "female", "m": "male"}


@dataclass(frozen=True, slots=True)
class SpokenVoice:
    """The voice an agent speaks, in the provider's own terms."""

    provider: str
    model: str
    voice_id: str


def clear_voice_id(model: str, speaker: str) -> str | None:
    """Our id for a Bulbul voice; None for a generation we do not sell."""
    for generation, name in _CLEAR_MODELS.items():
        if name == model:
            return f"sarvam-{generation}-{speaker}"
    return None


#: The generation whose voices speak every language, used where the chosen one has none.
CLEAR_EVERY_LANGUAGE_MODEL: Final = "bulbul:v3"


def clear_voice_of(voice_id: str | None) -> SpokenVoice | None:
    """The Bulbul voice one of our Clear ids names; None for an id that is not one."""
    matched = _CLEAR_ID.match(voice_id or "")
    if matched is None:
        return None
    return SpokenVoice(CLEAR_PROVIDER, _CLEAR_MODELS[matched.group(1)], matched.group(2))


def removed_voice_gender(voice_id: str | None) -> str | None:
    """The gender of a voice whose company we removed; None for an id that is not of one."""
    matched = _REMOVED_ID.match(voice_id or "")
    if matched is None:
        return None
    return "male" if matched.group(1) in _REMOVED_MEN.split() else "female"


def in_place_of_removed(voice_id: str | None) -> SpokenVoice | None:
    """The Sarvam voice of the same gender that speaks for a voice whose company we removed, so an
    agent that still names one goes on opening its calls."""
    gender = removed_voice_gender(voice_id)
    if gender is None:
        return None
    return SpokenVoice(CLEAR_PROVIDER, *voice_lines.stand_in_voice(gender))


@dataclass(frozen=True, slots=True)
class KoyalParts:
    """What one of our ids says of a Koyal voice."""

    language: str
    gender: str
    vendor_id: str


def koyal_voice_id(vendor_id: str, *, language: str, gender: str) -> str | None:
    """Our id for a Koyal voice; None where Plivo's id, the language or the gender is unusable."""
    letter = next((k for k, name in _KOYAL_GENDERS.items() if name == gender), "")
    ours = f"koyal-{language}-{letter}-{vendor_id}"
    return ours if _KOYAL_ID.match(ours) else None


def koyal_parts(voice_id: str | None) -> KoyalParts | None:
    matched = _KOYAL_ID.match(voice_id or "")
    if matched is None:
        return None
    return KoyalParts(matched.group(1), _KOYAL_GENDERS[matched.group(2)], matched.group(3))


def koyal_voice_of(voice_id: str | None) -> SpokenVoice | None:
    """The Koyal voice one of our ids names; None for an id that is not one."""
    parts = koyal_parts(voice_id)
    if parts is None:
        return None
    return SpokenVoice(KOYAL_PROVIDER, koyal_speech.MODEL, parts.vendor_id)


def spoken_voice(cfg: AgentConfig) -> SpokenVoice:
    """The voice `cfg` names. Refused by name when it names none, or one of another engine's:
    sent on, either would speak a voice nobody chose and nobody priced."""
    if cfg.engine_byok_voice_id:
        return SpokenVoice(
            STUDIO_PROVIDER, get_settings().own_stack_studio_tts_model, cfg.engine_byok_voice_id
        )
    voice = (
        clear_voice_of(cfg.engine_voice_id)
        or koyal_voice_of(cfg.engine_voice_id)
        or in_place_of_removed(cfg.engine_voice_id)
    )
    if voice is None:
        raise ProblemError(
            kind="business_rule",
            code="engine_voice_not_in_catalogue",
            title="This voice is not offered",
            detail="The agent's voice is not one this account's calls can be spoken in.",
            remediation="Choose a voice from the list on the agent's voice settings.",
        )
    return voice


def ran_on(provider: str | None) -> CallBilling | None:
    """What a call spoken by `provider` is billed as on our own keys: the voice that really spoke
    it, whatever the agent was moved to since (`billing/engine_minutes.rate_key_ran`)."""
    if provider == STUDIO_PROVIDER:
        return CallBilling(keys="llm_voice")
    if provider == CLEAR_PROVIDER:
        return CallBilling(keys="llm", voice_plan="studio")
    if provider == KOYAL_PROVIDER:
        # Clear to the client. To us it is paid by the character, as Cartesia is, while the
        # attested Clear minute holds Sarvam's voice.
        return CallBilling(keys="llm", voice_plan="studio", voice_apart=True)
    return None


#: The longest line a preview speaks; each is charged to our key per character.
PREVIEW_TEXT_MAX: Final = 200


def preview_line(text: str | None, language: str | None) -> str:
    """The words a preview speaks: `text`, else our greeting in `language`, else a fixed line
    in English."""
    words = (text or "").strip()
    if len(words) > PREVIEW_TEXT_MAX:
        raise ProblemError(
            kind="validation",
            code="engine_preview_text_too_long",
            title="The preview line is too long",
            detail=f"A preview line can be at most {PREVIEW_TEXT_MAX} characters.",
            remediation="Shorten the line and play it again.",
        )
    if words:
        return words
    greeting = opening_in(language, "inbound") or spoken_lines.lines("handover")["en-IN"]
    return greeting.replace("{business}", SPOKEN_PRODUCT).strip()


def forwarding_test_config(leg: int, *, tenant_id: UUID, recorded: bool) -> AgentConfig:
    """The agent that places leg `leg` of a forwarding test on our own keys. It is no
    client's agent: it has no tools, no knowledge and no number."""
    from apps.api.engine.sarvam_voices import every_language_voice

    return AgentConfig(
        tenant_id=str(tenant_id),
        agent_id=str(tenant_id),
        holder=f"forwarding-test-{leg}",
        name=FORWARDING_TEST_AGENT_NAMES[leg - 1],
        direction="outbound",
        language_primary="en-IN",
        system_prompt=TEST_CALL_SCRIPT,
        opening_line=TEST_CALL_PURPOSE,
        engine_voice_id=every_language_voice(),
        call_is_recorded=recorded,
        max_call_duration_s=TEST_CALL_MAX_SECONDS,
        end_call_on_finish=True,
        detect_machines=False,
    )


def forwarding_leg_report(snapshot: ExecutionSnapshot, cfg: AgentConfig) -> ForwardingLegReport:
    return ForwardingLegReport(
        ended=snapshot.terminal,
        answered=None if snapshot.duration_s is None else snapshot.duration_s > 0,
        seconds=snapshot.duration_s,
        llm_usage=snapshot.llm_usage,
        llm_model=in_call_model(cfg),
    )


def own_key_state() -> OwnVoiceKeyState:
    """Whether our own voice and model keys are installed, as the catalogue asks it. Always
    "switched on": on these engines our keys are the only way a call runs."""
    cfg = get_settings()
    held = bool((cfg.cartesia_api_key or "").strip())
    return OwnVoiceKeyState(
        enabled=True,
        scope="voice",
        complete=held,
        using="own" if held else "none",
        voice_provider=STUDIO_PROVIDER if held else None,
        llm_provider="google" if (cfg.gemini_api_key or "").strip() else None,
        llm_verified=bool((cfg.gemini_api_key or "").strip()),
    )


def missing_own_keys() -> tuple[str, ...]:
    """The settings a call on our own keys cannot run without, by field name. Never
    Koyal's: without them such a voice's calls speak in its Sarvam stand-in (`clear_companies`)."""
    cfg = get_settings()
    wanted = ("sarvam_voice_api_key", "gemini_api_key")
    return tuple(name for name in wanted if not (getattr(cfg, name) or "").strip())


def takes_emotion(language: str) -> bool:
    """Whether a Studio voice follows an emotion in `language`: "Emotion tags are supported only
    for English" (docs.cartesia.ai volume-speed-emotion, read 19 Dec 2026)."""
    return language.split("-")[0].lower() == "en"


def nudge_line(cfg: AgentConfig) -> str:
    """What the agent asks after a caller goes quiet: the business's own words, else the
    line written for the call's language, else a short English hello. These engines have no
    question of their own in the caller's language."""
    if cfg.nudge_phrase and cfg.nudge_phrase.strip():
        return cfg.nudge_phrase.strip()
    entry = "still_there" if cfg.caller_has_screen else "on_the_line"
    written = spoken_lines.lines(entry).get(cfg.language_primary)
    return written or spoken_lines.lines("still_on_call")["en-IN"]


def plain_nudge_line(cfg: AgentConfig) -> str:
    """Asked instead of "Can you see it?" while the caller has been given nothing to look for.
    Empty where `nudge_line` is another question, which fits any silence."""
    tag = cfg.language_primary
    if nudge_line(cfg) != spoken_lines.lines("still_there").get(tag):
        return ""
    english = spoken_lines.lines("still_on_call")["en-IN"]
    return spoken_lines.lines("on_the_line").get(tag) or english


def with_call_frame(composed: str, cfg: AgentConfig) -> str:
    """`composed` (`compose_engine_prompt` of `cfg`) with our call rules in it, as our loop runs
    it.

    Our call frame and the agent's speech-habit block (`call_instructions`) go after every
    rule and before this call's values: late enough to weigh, and
    still ahead of what changes per call, so the model's cached prefix covers them."""
    rules = without_this_call(composed)
    return f"{rules}{LAYER_SEPARATOR}{call_instructions(cfg)}{composed[len(rules) :]}"


def in_call_model(cfg: AgentConfig) -> str:
    """The Gemini model this agent answers with: its own choice, else the platform's, also where
    Google has shut the chosen one down since the agent was published."""
    own = cfg.engine_own_model
    return own if own and not is_shut_down(own) else get_settings().in_call_model_default


def second_model(cfg: AgentConfig) -> str | None:
    """The other model asked where the agent's own is slow or fails: the console's choice, while
    it may still run on our key and costs what somebody attested (hard rule 7). None asks the
    agent's own again."""
    # Imported here: `agents` reads this package.
    from apps.api.agents.own_model import second_model_refused

    chosen = get_settings().own_loop_second_model
    if chosen is None or chosen == in_call_model(cfg) or second_model_refused(chosen) is not None:
        return None
    return chosen


def call_variables(to: str, ctx: CallContext, *, opening: str) -> dict[str, str]:
    """Every value a dial fills into the prompt, each platform field present.

    A field left out is spoken or read as its own name on an engine that keeps an unfilled
    placeholder visible, so a field with nothing in it is sent empty. The platform's own
    values win a name, then the client's caller lookup, then the person's list columns.
    """
    columns = contact_call_variables(
        {
            label: value
            for label, value in ctx.contact_details.items()
            if not ctx.details_from_lead or reads_as_a_detail(value)
        }
    )
    named = {
        key: call_variable_value(value, WE_RANG_MAX)
        if key == WE_RANG_VARIABLE
        else call_variable_value(value)
        for key, value in ctx.fields.items()
    }
    platform = {
        PHONE_VARIABLE: phone_value(to),
        DETAILS_VARIABLE: call_details_value(dict(ctx.contact_details)),
        REASON_VARIABLE: call_reason_value(ctx.context_note),
        NAME_VARIABLE: person_name_value(ctx.lead_name) if ctx.lead_name else "",
        TODAY_VARIABLE: today_value(datetime.now(UTC)),
        EARLIER_CALLS_VARIABLE: ctx.earlier_calls,
        **said_first_values(opening),
    }
    blank = dict.fromkeys(PLATFORM_CALL_VARIABLES, "")
    return {**blank, **columns, **named, **{k: v for k, v in platform.items() if v}}


__all__ = [
    "CLEAR_EVERY_LANGUAGE_MODEL",
    "CLEAR_PROVIDER",
    "KOYAL_PROVIDER",
    "PREVIEW_TEXT_MAX",
    "STUDIO_PROVIDER",
    "KoyalParts",
    "SpokenVoice",
    "call_variables",
    "clear_voice_id",
    "clear_voice_of",
    "in_call_model",
    "in_place_of_removed",
    "koyal_parts",
    "koyal_voice_id",
    "koyal_voice_of",
    "missing_own_keys",
    "nudge_line",
    "own_key_state",
    "preview_line",
    "ran_on",
    "removed_voice_gender",
    "second_model",
    "spoken_voice",
    "takes_emotion",
    "with_call_frame",
]
