"""How the Configuration page is arranged, and the words of every setting.

`config_page.json` is the one place a setting's topic, name, description and details live, and
the order the page shows them in. `GET /v1/ops/config` serves it beside the values, so the
console draws the groups, topics and words it is given and holds no list of settings of its own.

`tests/ops_config_catalog_test.py` keeps the file exhaustive: every managed key is in it once,
and no entry names a key that is not managed. A key added without an entry still shows, under
"Other", with a name made from the key.

`used_when` marks a setting that only one kind of engine reads. The route evaluates it against
the engine this deployment runs, so the console can say which rows do nothing at present.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

from whyb_shared.config import OWN_KEY_ENGINES
from whyb_shared.engine import EngineCapabilities

from apps.api.core.console_links import DOMAIN

#: The topic a key with no entry lands in. Only served when something is in it.
OTHER_TOPIC: Final = "other"

#: The longest a setting's description may be: one line in the console's description column.
DESCRIPTION_MAX: Final = 100


@dataclass(frozen=True, slots=True)
class EngineScope:
    """A setting only some engines read, and the sentence that says which."""

    sentence: str
    applies: Callable[[str, EngineCapabilities], bool]


_SCOPES: Final[dict[str, EngineScope]] = {
    "practice": EngineScope(
        "Works only on the practice service, which places no real calls.",
        lambda name, _caps: name == "fake",
    ),
    "bolna": EngineScope(
        "Works only while Bolna carries the calls.",
        lambda name, _caps: name == "bolna",
    ),
    "own_loop": EngineScope(
        "Works only while our own call service carries the calls.",
        lambda name, _caps: name == "pipecat",
    ),
    "not_bolna": EngineScope(
        "Does nothing while Bolna carries the calls.",
        lambda name, _caps: name != "bolna",
    ),
    "own_keys": EngineScope(
        "Works on our own call service and on Bolna, whose calls use our own keys.",
        lambda name, _caps: name in OWN_KEY_ENGINES,
    ),
}


@dataclass(frozen=True, slots=True)
class FieldMeta:
    #: The topic it is shown in; None for a setting of the Client features page.
    topic: str | None
    label: str
    #: One plain line, at most `DESCRIPTION_MAX` characters: what the setting does.
    description: str
    used_when: EngineScope | None = None
    #: What an engineer needs and the operator does not decide on (a vendor's field name,
    #: the source and date of a vendor figure, a side effect). Shown under "Details".
    details: str | None = None
    #: The small heading it stands under inside its topic.
    heading: str | None = None
    #: Tuning nobody touches in a normal month: shown last, folded.
    fine: bool = False
    #: The name it had before, so a note or a runbook written then still finds it.
    was: str | None = None
    #: The shape of an answer, shown pale in an empty box. Never a real value of ours.
    example: str | None = None
    #: What a change can break, for one that must be typed back (`HIGH_RISK`).
    risk: str | None = None


@dataclass(frozen=True, slots=True)
class Warn:
    """What a topic's row says in red while a switch in it stands on its dangerous side."""

    key: str
    when: bool
    says: str


@dataclass(frozen=True, slots=True)
class Topic:
    id: str
    label: str
    #: One line under the name.
    line: str
    #: Panels the console mounts above the settings, by id. The console maps each id to its
    #: component and says so plainly when it meets an id it does not know.
    panels: tuple[str, ...] = ()
    #: The setting that switches the whole topic on and off: its switch stands on the row.
    switch: str | None = None
    #: The setting whose value the row shows.
    shows: str | None = None
    warn: Warn | None = None
    #: Other words a person may look for it by.
    found_by: tuple[str, ...] = ()
    #: Names it was linked by before, so an old link still opens it.
    was: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Group:
    id: str
    label: str
    note: str | None
    topics: tuple[Topic, ...]


def _topic(raw: Mapping[str, Any]) -> Topic:
    return Topic(
        id=raw["id"],
        label=raw["label"],
        line=raw["line"],
        panels=tuple(raw.get("panels", ())),
        switch=raw.get("switch"),
        shows=raw.get("shows"),
        warn=Warn(**raw["warn"]) if "warn" in raw else None,
        found_by=tuple(raw.get("found_by", ())),
        was=tuple(raw.get("was", ())),
    )


def _meta(topic: str | None, raw: Mapping[str, Any]) -> FieldMeta:
    scope = raw.get("used_when")
    return FieldMeta(
        topic=topic,
        label=raw["label"],
        description=raw["description"],
        used_when=None if scope is None else _SCOPES[scope],
        details=raw.get("details"),
        heading=raw.get("heading"),
        fine=raw.get("fine", False),
        was=raw.get("was"),
        example=raw.get("example"),
        risk=raw.get("risk"),
    )


def _read() -> tuple[tuple[Group, ...], dict[str, FieldMeta]]:
    page = json.loads(Path(__file__).with_name("config_page.json").read_text(encoding="utf-8"))
    groups = tuple(
        Group(g["id"], g["label"], g.get("note"), tuple(_topic(t) for t in g["topics"]))
        for g in page["groups"]
    )
    meta: dict[str, FieldMeta] = {}
    entries = [(t["id"], s) for g in page["groups"] for t in g["topics"] for s in t["settings"]]
    for topic, raw in [*entries, *((None, s) for s in page["client_features"])]:
        if raw["key"] in meta:
            raise ValueError(f"{raw['key']} is in config_page.json twice")
        meta[raw["key"]] = _meta(topic, raw)
    return groups, meta


#: The page's groups and topics in display order, and every setting's words by key, in the
#: order the page shows them.
GROUPS, FIELD_META = _read()

# ---- how each setting is edited -------------------------------------------------------
#
# `ops/config_controls.py` derives every setting's control from its `Settings` field: a
# `bool` is a switch, a `Literal` a choice, bounds become a number's min and max, a pattern
# becomes the format a text box checks. What follows is ONLY what the annotation cannot
# say: the human words for an option, a unit, a value that names something which exists
# elsewhere (a rented number, a voice, a client), and which settings are dangerous
# enough to need a typed confirmation. The server's validation is unchanged by any of it.


@dataclass(frozen=True, slots=True)
class OptionLabel:
    value: str
    label: str
    #: One short line under the option, or None.
    hint: str | None = None


@dataclass(frozen=True, slots=True)
class ControlHint:
    #: Overrides the derived kind (see `config_controls.CONTROL_KINDS`).
    kind: str | None = None
    #: The unit a number is counted in, in words: "seconds", "calls", "per minute".
    unit: str | None = None
    #: For a `Literal` field: labels for (a subset of) its members. For a plain string
    #: field whose code reads only a few values: THE choices, which the console offers in
    #: place of a text box. Either way every value must be one the code acts on, which
    #: `tests/ops_config_controls_test.py` checks against each reader's own constant.
    options: tuple[OptionLabel, ...] = ()
    #: Where the choices come from when they exist outside this file: an id the console
    #: maps to a live read (`ENTITY_SOURCES`).
    source: str | None = None
    #: The value is a comma-separated list of choices rather than one.
    multiple: bool = False
    placeholder: str | None = None
    #: One line under the input saying what a valid value looks like.
    help: str | None = None


#: The live reads an entity picker can be fed from, by id, and what each lists.
ENTITY_SOURCES: Final[dict[str, str]] = {
    "trial_numbers": "numbers our own account on the engine in use holds that no client has",
    "tenants": "client accounts on this platform",
    "client_voices": "voices the admin added and enabled for clients",
}

_PROVIDER_ONLY_LOCAL = "Writes to a log and sends nothing. Refused on the real system."

_RUPEES_OR_DOLLARS: Final = ControlHint(
    options=(OptionLabel("INR", "Rupees"), OptionLabel("USD", "US dollars"))
)

_THINKING: Final = ControlHint(
    options=(
        OptionLabel("minimal", "Hardly any"),
        OptionLabel("low", "A little"),
        OptionLabel("medium", "More"),
        OptionLabel("high", "The most", "Slowest, and costs the most."),
    )
)

_CALL_OR_WHATSAPP: Final = (
    OptionLabel("call", "A call"),
    OptionLabel("whatsapp", "A WhatsApp"),
)

CONTROL_HINTS: Final[dict[str, ControlHint]] = {
    # ---- choices among things that exist elsewhere ----------------------------------
    "trial_caller_number": ControlHint(kind="entity_picker", source="trial_numbers"),
    "forwarding_test_second_number": ControlHint(kind="entity_picker", source="trial_numbers"),
    "retrieval_shadow_tenant_ids": ControlHint(
        kind="entity_picker", source="tenants", multiple=True
    ),
    "urgent_hand_over_for": ControlHint(
        kind="entity_picker",
        source="tenants",
        multiple=True,
        options=(OptionLabel("all", "Every client", "New ones too."),),
    ),
    "emergency_number": ControlHint(help="Digits only, like 112."),
    "urgent_judgement_retry_minutes": ControlHint(
        kind="duration", unit="minutes", help="5 to 1,440."
    ),
    "gnani_test_tenant_ids": ControlHint(kind="entity_picker", source="tenants", multiple=True),
    "public_lookup_test_tenant_ids": ControlHint(
        kind="entity_picker", source="tenants", multiple=True
    ),
    "public_lookup_web_inr": ControlHint(unit="per search"),
    "public_lookup_weather_inr_per_month": ControlHint(unit="per month"),
    "public_lookup_month_cap_inr": ControlHint(unit="per month"),
    "public_lookup_per_call": ControlHint(unit="look-ups", help="1 to 10."),
    "public_lookup_client_month_max": ControlHint(unit="look-ups", help="1 to 100,000."),
    "public_lookup_time_allowed_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 5,000."
    ),
    "koyal_test_tenant_ids": ControlHint(kind="entity_picker", source="tenants", multiple=True),
    "mayna_hearing_test_tenant_ids": ControlHint(
        kind="entity_picker", source="tenants", multiple=True
    ),
    "plivo_speech_auth_id": ControlHint(placeholder="SA..."),
    "default_agent_voice_id": ControlHint(kind="entity_picker", source="client_voices"),
    "default_agent_name": ControlHint(placeholder="Anjali"),
    # Options filled from `healer/playbooks.PLAYBOOKS` by `config_controls`.
    "healer_paused_playbooks": ControlHint(kind="multi_select", multiple=True),
    "staged_agent_languages_enabled": ControlHint(kind="multi_select", multiple=True),
    # Options filled from `agents/languages` by `config_controls`.
    "default_agent_language": ControlHint(kind="select"),
    "staged_language_test_tenant_ids": ControlHint(
        kind="entity_picker", source="tenants", multiple=True
    ),
    # ---- labelled closed choices ----------------------------------------------------
    "engine": ControlHint(
        options=(
            OptionLabel("bolna", "Bolna", "The backup. It runs the calls for us, on our own keys."),
            OptionLabel(
                "pipecat",
                "Our own call service",
                "Our own program runs the calls, on our own keys.",
            ),
            OptionLabel("fake", "Practice service", "Places no real calls."),
        )
    ),
    "own_stack_clear_tts_model": ControlHint(
        kind="select",
        options=(
            OptionLabel("bulbul:v4-flash", "Bulbul v4 Flash", "Starts speaking sooner."),
            OptionLabel("bulbul:v3", "Bulbul v3", "Costs half as much again."),
        ),
    ),
    "bolna_telephony_provider": ControlHint(
        options=(
            OptionLabel("plivo", "Plivo"),
            OptionLabel("exotel", "Exotel"),
            OptionLabel("trunk", "SIP trunk", "A line of our own, connected on Bolna's website."),
        )
    ),
    "voice_worker_runs_on": ControlHint(
        options=(
            OptionLabel("own_server", "Our own server"),
            OptionLabel("pipecat_cloud", "Pipecat Cloud", "Needs its private key under Keys."),
        )
    ),
    "carrier": ControlHint(
        options=(
            OptionLabel("plivo", "Plivo"),
            OptionLabel("exotel", "Exotel", "Needs steps made by hand on Exotel's website."),
        )
    ),
    "retrieval_provider": ControlHint(
        options=(
            OptionLabel("compiled-facts", "Business details only", "Nothing else is searched."),
            OptionLabel("pgvector", "Our own database", "Searches everything a client gave us."),
            OptionLabel("supermemory", "Supermemory", "A search program on our own server."),
        )
    ),
    "retrieval_shadow_arm": ControlHint(
        options=(
            OptionLabel("off", "Off"),
            OptionLabel("pgvector", "Our own database"),
            OptionLabel("supermemory", "Supermemory"),
        )
    ),
    "razorpay_mode": ControlHint(
        options=(
            OptionLabel("test", "Test", "No real money moves."),
            OptionLabel("live", "Live", "Real payments."),
        )
    ),
    "kyc_verification_environment": ControlHint(
        options=(
            OptionLabel("production", "Production", "Checks real people."),
            OptionLabel("sandbox", "Sandbox", "Only with a test account."),
        )
    ),
    # ---- free-text fields the code reads as a closed set ----------------------------
    "email_provider": ControlHint(
        kind="select",
        options=(
            OptionLabel("resend", "Resend"),
            OptionLabel("smtp", "Another mail server", "Its address is under Fine tuning."),
        ),
    ),
    "payment_provider": ControlHint(kind="select", options=(OptionLabel("razorpay", "Razorpay"),)),
    "number_provider": ControlHint(
        kind="select",
        options=(
            OptionLabel("plivo", "Plivo"),
            OptionLabel("exotel", "Exotel"),
        ),
    ),
    "whatsapp_provider": ControlHint(
        kind="select",
        options=(
            OptionLabel("meta_cloud_api", "Meta"),
            OptionLabel("console", "Practice only", _PROVIDER_ONLY_LOCAL),
        ),
    ),
    "google_sheets_provider": ControlHint(
        kind="select",
        options=(
            OptionLabel("client_account", "Each client's own Google account"),
            OptionLabel("console", "Practice only", _PROVIDER_ONLY_LOCAL),
        ),
    ),
    "meta_lead_retriever": ControlHint(
        kind="select",
        options=(
            OptionLabel("graph", "Meta"),
            OptionLabel(
                "recorded", "Practice examples", "Not real enquiries. Refused on the real system."
            ),
        ),
    ),
    "kyc_verification_provider": ControlHint(
        kind="select",
        options=(
            OptionLabel("digilocker", "DigiLocker", "The government's own, directly."),
            OptionLabel("cashfree", "Cashfree", "A company that asks DigiLocker for us."),
        ),
    ),
    # ---- units ----------------------------------------------------------------------
    "self_serve_inr_per_min": ControlHint(unit="per minute"),
    "platform_fee_inr": ControlHint(unit="per month"),
    "partner_referral_reward_inr": ControlHint(unit="per referral"),
    "ai_overage_block_inr": ControlHint(unit="per block"),
    "usd_inr_rate": ControlHint(unit="per US dollar"),
    "trial_call_max_seconds": ControlHint(kind="duration", unit="seconds"),
    "db_statement_timeout_ms": ControlHint(kind="duration", unit="milliseconds"),
    "own_loop_first_sound_ms": ControlHint(
        kind="duration", unit="milliseconds", help="300 to 5,000."
    ),
    "mayna_failure_window_seconds": ControlHint(
        kind="duration", unit="seconds", help="10 to 3,600."
    ),
    "mayna_rest_seconds": ControlHint(kind="duration", unit="seconds", help="10 to 3,600."),
    "whatsapp_reconnect_warning_days": ControlHint(unit="days"),
    "maintenance_notice_lead_hours": ControlHint(unit="hours"),
    "campaign_consent_max_age_days": ControlHint(unit="days", help="0 turns the check off."),
    "engine_recording_keep_days": ControlHint(unit="days"),
    "rate_floor_assumed_prompt_chars": ControlHint(unit="letters"),
    "call_cost_rise_pct": ControlHint(unit="percent"),
    "call_cost_rise_min_minutes": ControlHint(unit="minutes"),
    "pe_verification_max_age_days": ControlHint(unit="days", help="0 turns the check off."),
    "ucc_proof_warn_hours": ControlHint(unit="hours", help="4 to 96."),
    "ucc_complainants_alarm": ControlHint(unit="people", help="1 to 5."),
    "a2p_declaration_enforced_from": ControlHint(
        kind="date", help="It starts at midnight, India time."
    ),
    "self_serve_trial_days": ControlHint(unit="days"),
    "self_serve_trial_free_minutes": ControlHint(unit="minutes"),
    "credit_pack_expiry_months": ControlHint(unit="months"),
    "wallet_topup_min_inr": ControlHint(unit="rupees"),
    "wallet_topup_max_inr": ControlHint(unit="rupees"),
    "commitment_from_inr": ControlHint(unit="rupees"),
    "commitment_offer_days": ControlHint(unit="days"),
    "wallet_low_balance_default_inr": ControlHint(unit="rupees"),
    "calls_past_credit_alarm_inr": ControlHint(unit="rupees"),
    "qa_sample_percent": ControlHint(unit="percent", help="1 to 100."),
    "agent_call_cap_default_seconds": ControlHint(
        kind="duration", unit="seconds", help="60 to 3,600."
    ),
    "call_turn_silence_ms": ControlHint(kind="duration", unit="milliseconds", help="200 to 3,000."),
    "call_nudge_count": ControlHint(unit="times", help="1 to 5."),
    "call_end_after_silence_seconds": ControlHint(
        kind="duration", unit="seconds", help="5 to 180."
    ),
    "call_reask_after_ms": ControlHint(
        kind="duration", unit="milliseconds", help="Whole tenths, 1,500 to 10,000."
    ),
    "razorpay_reconciliation_days": ControlHint(unit="days"),
    "invoice_issue_delay_days": ControlHint(unit="days"),
    "webhook_refusals_alarm_count": ControlHint(unit="reports"),
    "webhook_silence_alarm_hours": ControlHint(unit="hours"),
    "trial_daily_call_cap": ControlHint(unit="calls a day"),
    "person_daily_call_cap": ControlHint(unit="calls in 24 hours"),
    "api_daily_calls_trial": ControlHint(unit="calls a day"),
    "api_daily_calls_paid": ControlHint(unit="calls a day"),
    "trial_studio_minutes": ControlHint(unit="minutes"),
    "callback_offer_round_minutes": ControlHint(unit="minutes", help="1 to 60."),
    "played_message_step_inr": ControlHint(unit="per started part"),
    "played_message_step_seconds": ControlHint(unit="seconds", help="6 to 60."),
    "played_message_max_seconds": ControlHint(unit="seconds", help="10 to 300."),
    "played_message_max_chars": ControlHint(unit="letters", help="100 to 5,000."),
    "played_message_lead_in_seconds": ControlHint(unit="seconds", help="0 to 3."),
    "played_message_heard_slack_seconds": ControlHint(unit="seconds", help="0 to 15."),
    "played_message_detect_ms": ControlHint(
        kind="duration", unit="milliseconds", help="2,000 to 10,000."
    ),
    "played_message_detect_until_seconds": ControlHint(
        kind="duration", unit="seconds", help="3 to 30."
    ),
    "appointment_reminder_minutes": ControlHint(unit="minutes", help="15 to 2880 (2 days)."),
    "appointment_after_talk_minutes": ControlHint(unit="minutes", help="30 to 1440 (a day)."),
    "appointment_least_notice_percent": ControlHint(unit="percent", help="10 to 100."),
    "appointment_late_lasts_minutes": ControlHint(unit="minutes", help="5 to 240."),
    "appointment_change_after_minutes": ControlHint(unit="minutes", help="0 to 720 (12 hours)."),
    "appointment_one_call_minutes": ControlHint(unit="minutes", help="0 to 720 (12 hours)."),
    "appointment_evening_hour": ControlHint(kind="hour"),
    "appointment_tries": ControlHint(unit="calls", help="0 to 3."),
    "appointment_retry_minutes": ControlHint(unit="minutes", help="10 to 240."),
    "appointment_late_minutes": ControlHint(unit="minutes", help="5 to 120."),
    "appointment_reminder_by": ControlHint(
        kind="select",
        options=(
            OptionLabel("call", "A call"),
            OptionLabel("whatsapp", "A WhatsApp"),
            OptionLabel("both", "WhatsApp, then a call"),
        ),
    ),
    "appointment_reply_wait_minutes": ControlHint(unit="minutes", help="10 to 240."),
    "appointment_late_by": ControlHint(kind="select", options=_CALL_OR_WHATSAPP),
    "appointment_after_by": ControlHint(kind="select", options=_CALL_OR_WHATSAPP),
    "appointment_after_days": ControlHint(unit="days", help="0 to 7."),
    "appointment_after_hour": ControlHint(kind="hour"),
    "appointment_duration_minutes": ControlHint(unit="minutes", help="5 to 480."),
    "appointment_calendar_days": ControlHint(unit="days", help="7 to 365."),
    "appointment_calendar_poll_minutes": ControlHint(unit="minutes", help="5 to 1440."),
    "hung_up_early_max_answers": ControlHint(unit="answers", help="1 to 20."),
    "new_lead_retries": ControlHint(unit="calls", help="0 to 3."),
    "new_lead_retry_minutes": ControlHint(unit="minutes", help="10 to 1440 (a day)."),
    "callback_wait_round_minutes": ControlHint(unit="minutes", help="1 to 30."),
    "callback_morning_hour": ControlHint(kind="hour"),
    "callback_afternoon_hour": ControlHint(kind="hour"),
    "callback_evening_hour": ControlHint(kind="hour"),
    "agent_actions_warn_above": ControlHint(unit="actions", help="3 to 30."),
    "site_pages_first": ControlHint(unit="pages", help="1 to 100."),
    "site_pages_most": ControlHint(unit="pages", help="1 to 200."),
    "agent_actions_away_minutes": ControlHint(unit="minutes", help="2 to 25."),
    "call_mistake_fix_max_attempts": ControlHint(unit="fixes"),
    "call_mistake_fix_wait_minutes": ControlHint(unit="minutes"),
    "call_mistake_fix_max_waits": ControlHint(unit="looks"),
    "speech_heal_min_calls": ControlHint(unit="calls", help="1 to 50."),
    "speech_heal_watch_calls": ControlHint(unit="calls", help="2 to 100."),
    "speech_heal_fixed_max_calls": ControlHint(unit="calls", help="0 to 50."),
    "speech_heal_worse_per_100_calls": ControlHint(unit="per 100 calls", help="0 to 1,000."),
    "speech_heal_block_max_chars": ControlHint(unit="letters", help="200 to 1,500."),
    "caller_memory_calls_recalled": ControlHint(unit="calls", help="1 to 10."),
    "caller_rang_recently_hours": ControlHint(
        kind="duration", unit="hours", help="1 to 720 (30 days)."
    ),
    "speech_heal_calls_read": ControlHint(unit="calls", help="2 to 100."),
    "speech_heal_max_tries": ControlHint(unit="repairs", help="1 to 10."),
    "speech_heal_replay_moments": ControlHint(unit="moments", help="1 to 10."),
    "speech_heal_replays": ControlHint(unit="replays", help="3 to 20."),
    "speech_heal_chance_percent": ControlHint(unit="percent", help="1 to 30."),
    "speech_heal_platform_agents": ControlHint(unit="agents", help="2 to 100."),
    "speech_heal_client_daily_inr": ControlHint(unit="per day", help="0 to 10,000."),
    "speech_heal_platform_daily_inr": ControlHint(unit="per day", help="0 to 1,00,000."),
    "call_mistake_enough_calls": ControlHint(unit="calls", help="1 to 1,000."),
    "call_mistakes_shown": ControlHint(unit="mistakes", help="1 to 10."),
    "campaign_script_repair_rounds": ControlHint(unit="rounds"),
    "script_outline_repair_rounds": ControlHint(unit="rounds", help="1 to 5."),
    "copilot_number_check_retries": ControlHint(unit="times", help="0 to 3."),
    "copilot_number_check_floor": ControlHint(help="1 to 1,000."),
    "pip_data_small_sample": ControlHint(help="1 to 1,000."),
    "pip_data_timeout_ms": ControlHint(kind="duration", unit="milliseconds", help="500 to 9,000."),
    "weekly_summary_repairs": ControlHint(unit="times", help="0 to 3."),
    "business_copy_change_settle_seconds": ControlHint(
        kind="duration", unit="seconds", help="30 to 3,600."
    ),
    "healer_voice_probe_max_chars": ControlHint(unit="letters"),
    "healer_voice_probe_minutes": ControlHint(unit="minutes"),
    "healer_voice_restore_probes": ControlHint(unit="good tests"),
    "healer_voice_clear_recovery_minutes": ControlHint(unit="minutes"),
    "healer_voice_watch_minutes": ControlHint(unit="minutes"),
    "healer_voice_switch_window_minutes": ControlHint(unit="minutes"),
    "healer_voice_breaker_agents": ControlHint(unit="agents"),
    "healer_voice_breaker_minutes": ControlHint(unit="minutes"),
    "healer_voice_candidates": ControlHint(unit="voices"),
    "healer_page_repeat_minutes": ControlHint(unit="minutes"),
    "healer_page_spread_agents": ControlHint(unit="agents"),
    "healer_silent_call_seconds": ControlHint(unit="seconds"),
    "healer_dead_air_seconds": ControlHint(unit="seconds"),
    "healer_dead_air_count": ControlHint(unit="silences"),
    "healer_repeat_call_minutes": ControlHint(unit="minutes"),
    "healer_repeat_call_count": ControlHint(unit="calls"),
    "healer_repeat_call_window_minutes": ControlHint(unit="minutes"),
    "healer_domain_agents": ControlHint(unit="agents"),
    "healer_domain_window_minutes": ControlHint(unit="minutes"),
    "healer_slo_target_permille": ControlHint(unit="out of 1,000 calls"),
    "healer_slo_fast_burn_tenths": ControlHint(help="In tenths: 144 means 14.4 times."),
    "healer_slo_fast_long_minutes": ControlHint(unit="minutes"),
    "healer_slo_fast_short_minutes": ControlHint(unit="minutes"),
    "healer_slo_slow_burn_tenths": ControlHint(help="In tenths: 60 means 6 times."),
    "healer_slo_slow_long_minutes": ControlHint(unit="minutes"),
    "healer_slo_slow_short_minutes": ControlHint(unit="minutes"),
    "healer_slo_min_calls": ControlHint(unit="calls"),
    "healer_new_playbook_shadow_days": ControlHint(unit="days"),
    "healer_action_breaker_count": ControlHint(unit="actions"),
    "healer_action_breaker_minutes": ControlHint(unit="minutes"),
    "healer_publish_watch_calls": ControlHint(unit="calls"),
    "healer_publish_watch_hours": ControlHint(unit="hours"),
    "healer_publish_watch_drop_points": ControlHint(unit="points"),
    "healer_summary_hours": ControlHint(unit="hours"),
    "healer_overdue_hours": ControlHint(unit="hours", help="1 to 720."),
    "healer_waiting_recheck_minutes": ControlHint(unit="minutes", help="15 to 10,080."),
    "paid_test_daily_call_cap": ControlHint(unit="calls a day"),
    "own_number_test_max_seconds": ControlHint(kind="duration", unit="seconds"),
    "forwarding_test_daily_cap": ControlHint(unit="tests a day"),
    "bolna_max_concurrent_calls": ControlHint(unit="calls at once"),
    "bolna_low_wallet_usd": ControlHint(unit="dollars"),
    "pipecat_max_concurrent_calls": ControlHint(unit="calls at once"),
    "plivo_balance_currency": _RUPEES_OR_DOLLARS,
    "plivo_rent_currency": _RUPEES_OR_DOLLARS,
    "plivo_charge_currency": _RUPEES_OR_DOLLARS,
    "plivo_inr_per_usd": ControlHint(unit="rupees per dollar"),
    "plivo_tax_pct": ControlHint(unit="percent", help="0 to 100."),
    "plivo_balance_warning": ControlHint(unit="rupees"),
    "plivo_balance_critical": ControlHint(unit="rupees"),
    "balance_low_days": ControlHint(unit="days"),
    "balance_very_low_days": ControlHint(unit="days"),
    "balance_low_inr": ControlHint(unit="rupees"),
    "balance_very_low_inr": ControlHint(unit="rupees"),
    "balance_low_share_pct": ControlHint(unit="percent"),
    "balance_very_low_share_pct": ControlHint(unit="percent"),
    "service_ask_every_minutes": ControlHint(unit="minutes"),
    "carrier_charge_tolerance_pct": ControlHint(unit="percent"),
    "koyal_usage_tolerance_pct": ControlHint(unit="percent"),
    "provider_count_tolerance_pct": ControlHint(unit="percent"),
    "own_loop_places_per_business_pct": ControlHint(unit="percent"),
    "hand_over_max_minutes": ControlHint(unit="minutes"),
    "hand_over_tries": ControlHint(unit="per call"),
    "own_loop_reconnects": ControlHint(unit="per call", help="0 to 3."),
    "own_loop_ring_seconds": ControlHint(kind="duration", unit="seconds", help="15 to 60."),
    "own_loop_wake_wait_seconds": ControlHint(
        kind="duration", unit="seconds", help="0 to 45. 0 never waits."
    ),
    "own_loop_answer_hold_seconds": ControlHint(
        kind="duration", unit="seconds", help="0 to 14. 0 never waits."
    ),
    "plivo_calls_per_second": ControlHint(unit="calls a second", help="1 to 100."),
    "plivo_max_concurrent_calls": ControlHint(unit="lines"),
    "client_lines_guaranteed": ControlHint(unit="calls at once", help="1 to 50."),
    "client_lines_most": ControlHint(unit="calls at once", help="1 to 50."),
    "trial_client_lines": ControlHint(unit="calls at once", help="1 to 50."),
    "plivo_lookup_keep_days": ControlHint(unit="days", help="7 to 730."),
    "plivo_price_list_currency": _RUPEES_OR_DOLLARS,
    "plivo_price_drift_pct": ControlHint(unit="percent", help="1 to 100."),
    "hand_over_ring_seconds": ControlHint(kind="duration", unit="seconds", help="10 to 60."),
    "urgent_ring_seconds": ControlHint(kind="duration", unit="seconds", help="10 to 60."),
    "urgent_short_talk_seconds": ControlHint(
        kind="duration", unit="seconds", help="0 to 120. 0 never tells them."
    ),
    "hand_over_message_late_seconds": ControlHint(kind="duration", unit="seconds", help="5 to 60."),
    "own_loop_opening_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 10,000."
    ),
    "own_loop_goodbye_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 10,000."
    ),
    "own_loop_nudge_answer_ms": ControlHint(
        kind="duration", unit="milliseconds", help="1,000 to 20,000."
    ),
    "own_loop_unanswered_ask_seconds": ControlHint(
        kind="duration", unit="seconds", help="3 to 30."
    ),
    "own_loop_unanswered_asks": ControlHint(unit="times", help="1 to 5."),
    "own_loop_listen_answer_ms": ControlHint(
        kind="duration", unit="milliseconds", help="1,000 to 10,000."
    ),
    "own_loop_wrap_up_seconds": ControlHint(kind="duration", unit="seconds", help="10 to 120."),
    "stopped_agent_call_seconds": ControlHint(kind="duration", unit="seconds", help="30 to 300."),
    "stopped_agent_silence_seconds": ControlHint(kind="duration", unit="seconds", help="3 to 30."),
    "plivo_orphan_grace_minutes": ControlHint(unit="minutes", help="5 to 120."),
    "plivo_queued_max_minutes": ControlHint(unit="minutes", help="1 to 14."),
    "hot_facts_max_chars": ControlHint(unit="letters", help="0 to 12,000."),
    "in_call_knowledge_passages": ControlHint(unit="passages", help="1 to 10."),
    "in_call_knowledge_chars": ControlHint(unit="letters", help="500 to 8,000."),
    "own_loop_turn_detection": ControlHint(
        options=(
            OptionLabel("timer", "Silence", "The pause set in Call handling ends the turn."),
            OptionLabel("ear", "Ear", "It waits when the words are not a whole turn."),
            OptionLabel(
                "timer_v2",
                "Silence + check",
                "As Ear, and the agent's own model is asked when the words cannot say. Each check "
                "is a small charge.",
            ),
        )
    ),
    "own_loop_unfinished_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="0 to 5,000. 0 does not wait."
    ),
    "own_loop_number_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="0 to 8,000. 0 does not wait."
    ),
    "own_loop_noise_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 10,000."
    ),
    "own_loop_ask_after_quiet_ms": ControlHint(
        kind="duration",
        unit="milliseconds",
        help="0 to 1,000. 0 is off. The lower it is, the more it costs.",
    ),
    "own_loop_speech_threshold_percent": ControlHint(unit="percent", help="5 to 95."),
    "own_loop_min_speech_ms": ControlHint(
        kind="duration", unit="milliseconds", help="50 to 1,000."
    ),
    "own_loop_voicemail_quiet_ms": ControlHint(
        kind="duration", unit="milliseconds", help="300 to 5,000."
    ),
    "own_loop_announcement_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="1,000 to 20,000."
    ),
    "own_loop_voicemail_message_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 10,000."
    ),
    "own_loop_keypad_wait_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 10,000."
    ),
    "own_loop_speculation_timeout_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 30,000."
    ),
    "own_loop_line_broken_gaps": ControlHint(unit="gaps", help="2 to 50."),
    "own_loop_line_broken_share_pct": ControlHint(unit="percent", help="1 to 90."),
    "own_loop_line_quiet_level_db": ControlHint(unit="below the loudest", help="30 to 60."),
    "own_loop_line_quiet_voice_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 20,000."
    ),
    "own_loop_line_nothing_ms": ControlHint(
        kind="duration", unit="milliseconds", help="1,000 to 20,000."
    ),
    "own_loop_line_clear_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 20,000."
    ),
    "own_loop_ask_again_limit_ms": ControlHint(
        kind="duration", unit="milliseconds", help="500 to 6,000."
    ),
    "own_loop_ask_again_filler_ms": ControlHint(
        kind="duration", unit="milliseconds", help="200 to 5,000."
    ),
    "own_loop_second_request_ms": ControlHint(
        kind="duration", unit="milliseconds", help="0 to 2,900. 0 is off."
    ),
    "own_loop_second_request_share_pct": ControlHint(unit="percent", help="0 to 100."),
    "own_loop_lookup_filler_ms": ControlHint(
        kind="duration", unit="milliseconds", help="1,000 to 10,000."
    ),
    "own_loop_idle_seconds": ControlHint(
        kind="duration", unit="seconds", help="0 to 7,200. 0 never."
    ),
    "own_loop_stall_seconds": ControlHint(
        kind="duration", unit="seconds", help="0 to 600. 0 never."
    ),
    "call_reply_length": ControlHint(unit="word pieces"),
    "call_interrupt_words": ControlHint(unit="words"),
    "call_temperature_tenths": ControlHint(help="In tenths: 3 means 0.3."),
    "call_thinking_delay_ms": ControlHint(
        kind="duration", unit="milliseconds", help="200 to 5,000."
    ),
    "call_thinking_repeat_ms": ControlHint(
        kind="duration", unit="milliseconds", help="1,000 to 10,000."
    ),
    "follow_up_max_days": ControlHint(unit="days", help="1 to 400."),
    "campaign_whatsapp_follow_up_wait_minutes": ControlHint(
        kind="duration", unit="minutes", help="0 to 1,440 (a day)."
    ),
    "campaign_max_concurrency": ControlHint(unit="calls at once", help="1 to 20."),
    "campaign_max_retry_attempts": ControlHint(unit="tries", help="1 to 10."),
    "campaign_retry_gap_max_minutes": ControlHint(
        kind="duration", unit="minutes", help="15 to 10,080 (a week)."
    ),
    "call_opening_wait_ms": ControlHint(
        kind="duration",
        unit="milliseconds",
        help="Whole tenths, 500 to 10,000. Unset, the engine's own wait applies.",
    ),
    "call_nudge_after_seconds": ControlHint(kind="duration", unit="seconds", help="10 to 180."),
    "reply_time_typical_target_ms": ControlHint(kind="duration", unit="milliseconds"),
    "reply_time_slow_target_ms": ControlHint(kind="duration", unit="milliseconds"),
    "carrier_concurrency": ControlHint(unit="calls at once"),
    "inbound_reserved_lines": ControlHint(
        unit="lines", help="Leave unset to use the automatic share."
    ),
    "copilot_daily_message_cap": ControlHint(unit="questions a day"),
    "copilot_fast_thinking": _THINKING,
    "copilot_planning_thinking": _THINKING,
    "copilot_background_thinking": _THINKING,
    "copilot_hard_thinking": _THINKING,
    "copilot_hard_daily_account_cap": ControlHint(unit="questions a day"),
    "copilot_hard_daily_platform_cap": ControlHint(unit="questions a day"),
    "copilot_hard_after_slips": ControlHint(unit="turns", help="1 to 8."),
    "copilot_hard_after_lookups": ControlHint(unit="look-ups", help="2 to 20."),
    "copilot_changes_per_card": ControlHint(unit="changes", help="1 to 10."),
    "copilot_daily_ktok_cap": ControlHint(unit="thousand word pieces a day"),
    "copilot_voice_daily_clips": ControlHint(unit="pieces a day"),
    "pip_notes_daily_cap": ControlHint(unit="notes a day"),
    "pip_notes_hot_lead_hours": ControlHint(unit="hours"),
    "pip_notes_runway_days": ControlHint(unit="days"),
    "pip_notes_gap_repeat_calls": ControlHint(unit="calls"),
    "pip_notes_good_week_percent": ControlHint(unit="percent"),
    "forecast_weeks_back": ControlHint(unit="weeks", help="4 to 52."),
    "forecast_fewest_weeks": ControlHint(unit="weeks", help="4 to 52."),
    "forecast_sure_pct": ControlHint(unit="percent", help="50 to 95."),
    "forecast_widest_span": ControlHint(unit="times", help="More than 1, up to 10."),
    "auto_recharge_max_failures": ControlHint(unit="failures in a row"),
    "number_hold_after_negative_days": ControlHint(unit="days"),
    "db_pool_size": ControlHint(unit="connections"),
    "worker_max_jobs": ControlHint(unit="jobs"),
    # ---- formats --------------------------------------------------------------------
    "engine_actions_base_url": ControlHint(placeholder=f"https://api.{DOMAIN}"),
    "voice_worker_stream_url": ControlHint(placeholder="wss://ap-south.api.pipecat.daily.co"),
    "voice_worker_service_host": ControlHint(help="name.organisation, as Pipecat Cloud shows it."),
    "voice_worker_standby_url": ControlHint(placeholder=f"wss://voice.{DOMAIN}"),
    "voice_server_disk_percent": ControlHint(unit="percent"),
    "voice_server_steal_percent": ControlHint(unit="percent"),
    "voice_server_certificate_days": ControlHint(unit="days"),
    "pipecat_cloud_env_set": ControlHint(placeholder="whyb-voice-worker-secrets"),
    "bolna_webhook_source_ips": ControlHint(help="Comma separated."),
    "closed_engines": ControlHint(help="Comma separated. Empty means none."),
    "plivo_known_applications": ControlHint(help="Their IDs at Plivo, comma separated."),
    "exotel_api_host": ControlHint(placeholder="api.in.exotel.com"),
    "exotel_flow_id": ControlHint(help="Digits only, from the flow's address in Exotel."),
    "tls_origin_address": ControlHint(
        placeholder=f"api.{DOMAIN}:443", help="The address, a colon, and the port."
    ),
    "google_cloud_project_number": ControlHint(help="Digits only, from the Google Cloud console."),
    "whatsapp_cloud_graph_version": ControlHint(placeholder="v25.0"),
    "whatsapp_template_locale": ControlHint(placeholder="en"),
}

#: Settings whose change can stop calls, move money, lock people out or change what a
#: caller is told, with the sentence the change form shows. These ask the operator to type
#: the new value back; every other setting is confirmed with one click. The server's own
#: step-up check and audit write are the same for both.
HIGH_RISK: Final[dict[str, str]] = {
    key: meta.risk for key, meta in FIELD_META.items() if meta.risk is not None
}


#: Words that keep a fixed spelling when a key is humanised. Lower-case key → spelling.
_FIXED_WORDS: Final[dict[str, str]] = {
    "api": "API",
    "url": "URL",
    "urls": "URLs",
    "kek": "KEK",
    "dlt": "DLT",
    "tts": "TTS",
    "stt": "STT",
    "llm": "LLM",
    "id": "ID",
    "ids": "IDs",
    "db": "database",
    "tls": "TLS",
    "otel": "OpenTelemetry",
    "otlp": "OTLP",
    "smtp": "SMTP",
    "gst": "GST",
    "gstin": "GSTIN",
    "sac": "SAC",
    "cps": "CPS",
    "inr": "INR",
    "usd": "USD",
    "kyc": "KYC",
    "pe": "PE",
    "dsn": "DSN",
    "ips": "IPs",
    "oauth": "OAuth",
    "json": "JSON",
}

#: Product names. Pairs rather than entries in `_FIXED_WORDS` because several are engine
#: names, and a dict keyed by them reads to `tests/engine_name_drift_test.py` as a second
#: copy of the engine set, which a spelling table is not.
_BRAND_SPELLINGS: Final[tuple[tuple[str, str], ...]] = (
    ("openai", "OpenAI"),
    ("plivo", "Plivo"),
    ("exotel", "Exotel"),
    ("bolna", "Bolna"),
    ("pipecat", "Pipecat"),
    ("cartesia", "Cartesia"),
    ("sarvam", "Sarvam"),
    ("azure", "Azure"),
    ("redis", "Redis"),
    ("alembic", "Alembic"),
    ("resend", "Resend"),
    ("whatsapp", "WhatsApp"),
    ("digilocker", "DigiLocker"),
)
_FIXED_WORDS.update(_BRAND_SPELLINGS)

#: Words that are always capitalised in a label, whatever position they take.
FIXED_SPELLINGS: Final[frozenset[str]] = frozenset(
    spelling for spelling in _FIXED_WORDS.values() if spelling.lower() != spelling
)


def humanise(key: str) -> str:
    """A plain name for a key with no catalogue entry, acronyms spelled correctly."""
    words = [_FIXED_WORDS.get(word, word) for word in re.split(r"_+", key.strip("_")) if word]
    if not words:
        return key
    first = words[0]
    words[0] = first if first in FIXED_SPELLINGS else first[:1].upper() + first[1:]
    return " ".join(words)


def meta_for(key: str) -> FieldMeta:
    """The catalogue entry for `key`, or an "Other" entry with a humanised label."""
    return FIELD_META.get(
        key,
        FieldMeta(OTHER_TOPIC, humanise(key), "This release has no words for this setting yet."),
    )


__all__ = [
    "CONTROL_HINTS",
    "DESCRIPTION_MAX",
    "ENTITY_SOURCES",
    "FIELD_META",
    "FIXED_SPELLINGS",
    "GROUPS",
    "HIGH_RISK",
    "OTHER_TOPIC",
    "ControlHint",
    "EngineScope",
    "FieldMeta",
    "Group",
    "OptionLabel",
    "Topic",
    "Warn",
    "humanise",
    "meta_for",
]
