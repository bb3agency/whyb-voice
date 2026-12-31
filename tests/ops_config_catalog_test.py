"""The configuration screen's option lists, topics and words.

The defect this file exists for: `platform_llm_model` and the three `llm_tier_*_model`
settings are typed `LlmModelName`, a union of three `Literal`s, and the console offered
only the first branch's two Azure models. The platform's own default
(`gemini-2.5-flash-lite`) was not among the options, so it could not be chosen and the
dialog pre-selected a value that was not the current one. Every test below states a
property over EVERY managed field, so the next closed type with the same shape is caught
without anyone remembering to list it.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pytest
from apps.api.agents.llm_models import unofferable_reason
from apps.api.core import platform_config as pc
from apps.api.core.settings import ENV_ONLY_DISPLAY, get_settings
from apps.api.engine.bolna import BOLNA_CAPABILITIES
from apps.api.engine.fake import DEFAULT_FAKE_CAPABILITIES
from apps.api.ops import config_catalog as catalog
from apps.api.ops.client_features import feature_of
from apps.api.ops.config_routes import _groups, _options, _out
from pydantic import ValidationError
from whyb_shared.config import Settings
from whyb_shared.engine import (
    AZURE_OPENAI_MODELS,
    LLM_MODEL_NAMES,
    PLATFORM_DEFAULT_LLM_MODEL,
)

MODEL_FIELDS = (
    "platform_llm_model",
    "llm_tier_standard_model",
    "llm_tier_plus_model",
    "llm_tier_pro_model",
)


def _fields() -> list[pc.ConfigField]:
    return pc.describe(get_settings())


def _closed_fields() -> list[pc.ConfigField]:
    return [field for field in _fields() if field.options]


def _admits(field: pc.ConfigField, value: Any) -> bool:
    return value in field.options or (value is None and field.nullable)


_DESCRIBES_SETTINGS = {"config_catalog.py", "config_controls.py", "platform_config.py"}


def test_every_setting_on_the_console_is_read_by_something() -> None:
    """A control nobody reads takes an operator's change and does nothing with it."""
    root = Path(__file__).resolve().parents[1]
    used: set[str] = set()
    for base in ("apps/api", "apps/workers", "apps/voice-runtime", "packages/shared/src"):
        for path in (root / base).rglob("*.py"):
            if path.name in _DESCRIBES_SETTINGS or path.name.endswith("_test.py"):
                continue
            found = re.findall(r"\.(\w+)|[\"'](\w+)[\"']", path.read_text(encoding="utf-8"))
            used.update(name for pair in found for name in pair)
    # `engine/dial_lines` reads each engine's limit under a name it builds.
    built = {f"{engine}_max_concurrent_calls" for engine in ("bolna", "pipecat")}
    assert set(pc.managed_fields()) - used - built == set()


# --- the option list IS the validator's set ----------------------------------------


@pytest.mark.parametrize("key", MODEL_FIELDS)
def test_model_settings_offer_every_model_the_validator_accepts(key: str) -> None:
    field = next(f for f in _fields() if f.key == key)
    assert field.kind == "enum"
    assert set(field.options) == LLM_MODEL_NAMES
    assert PLATFORM_DEFAULT_LLM_MODEL in field.options
    assert any(option.startswith("gemini-") for option in field.options)


def test_the_azure_model_setting_offers_exactly_the_azure_models() -> None:
    field = next(f for f in _fields() if f.key == "azure_openai_model")
    assert set(field.options) == AZURE_OPENAI_MODELS


def test_every_option_validates_and_nothing_outside_the_options_does() -> None:
    closed = _closed_fields()
    assert closed, "no closed field found — the premise of this test has moved"
    for field in closed:
        for option in field.options:
            assert pc.validate_value(field.key, option) == option, (field.key, option)
        with pytest.raises(ValidationError):
            pc.validate_value(field.key, "definitely-not-an-option")


def test_options_are_derived_from_the_annotation_not_a_schema_branch() -> None:
    """The union of `Literal`s and a plain `Literal` both enumerate in full."""
    members = pc._literal_members(Settings.model_fields["llm_tier_standard_model"].annotation)
    assert members is not None and set(members) == LLM_MODEL_NAMES
    assert pc._literal_members(Settings.model_fields["smtp_host"].annotation) is None


def test_every_closed_field_offers_its_default_and_its_current_value() -> None:
    """THE GUARD for this class of defect: a select must contain what it is showing."""
    defaults = Settings.model_fields
    for field in _closed_fields():
        info = defaults[field.key]
        if not info.is_required():
            default = info.get_default(call_default_factory=True)
            assert _admits(field, default), f"{field.key}: default {default!r} is not an option"
        assert _admits(field, field.value), f"{field.key}: current {field.value!r} not an option"


def test_a_stored_override_is_still_among_the_options() -> None:
    """The current value after a write, through the same projection the write route uses."""
    for field in _closed_fields():
        for option in field.options:
            if pc.names_a_model_shut_down(option):
                # Never in force, so never the current value (`shut_down_model_setting_test`).
                continue
            settings, _ = pc.project({field.key: pc.typed_value(field.key, option)})
            projected = next(f for f in pc.describe(settings) if f.key == field.key)
            assert projected.value in projected.options, (field.key, option)


def test_nullable_is_read_from_the_annotation() -> None:
    by_key = {field.key: field for field in _fields()}
    assert by_key["alerts_email"].nullable is True
    assert by_key["llm_tier_standard_model"].nullable is False
    assert by_key["engine"].nullable is False


# --- model options carry the offer seam's verdict ------------------------------------


def test_model_options_carry_the_offer_seams_reason_verbatim() -> None:
    field = next(f for f in _fields() if f.key == "llm_tier_standard_model")
    options = _options(field)
    assert [option.value for option in options] == list(field.options)
    for option in options:
        assert option.provider in {"azure_openai", "openai", "google"}
        assert option.unavailable_reason == unofferable_reason(option.value)
    # A model this repository withholds on merit is never reported as offerable.
    withheld = next(o for o in options if o.value.startswith("gemini-3"))
    assert withheld.unavailable_reason is not None


def test_non_model_options_carry_no_offer_state() -> None:
    field = next(f for f in _fields() if f.key == "engine")
    for option in _options(field):
        assert option.provider is None
        assert option.unavailable_reason is None


# --- every setting has its place ----------------------------------------------------


def test_every_managed_field_has_an_entry_and_no_entry_is_stale() -> None:
    managed = set(pc.managed_fields())
    assert managed - set(catalog.FIELD_META) == set(), "add these to ops/config_page.json"
    assert set(catalog.FIELD_META) - managed == set(), "these are no longer managed"


def _topics() -> list[catalog.Topic]:
    return [topic for group in catalog.GROUPS for topic in group.topics]


def test_a_setting_is_on_one_page_and_only_one() -> None:
    """In a topic of Configuration, or on the Client features page, never on neither or both."""
    topics = {topic.id for topic in _topics()}
    for key, meta in catalog.FIELD_META.items():
        assert (meta.topic is None) == (key in feature_of()), key
        assert meta.topic is None or meta.topic in topics, key


def test_every_topic_opens_on_something_and_says_only_what_is_in_it() -> None:
    fields = {field.key: field for field in _fields()}
    held: dict[str, set[str]] = {topic.id: set() for topic in _topics()}
    for key, meta in catalog.FIELD_META.items():
        if meta.topic is not None:
            held[meta.topic].add(key)
    for topic in _topics():
        assert held[topic.id] or topic.panels, topic.id
        said = {topic.switch, topic.shows, topic.warn.key if topic.warn else None} - {None}
        assert said <= held[topic.id], topic.id
        if topic.switch is not None:
            assert fields[topic.switch].kind == "boolean", topic.id


def test_a_topic_is_found_by_one_name_and_no_panel_stands_twice() -> None:
    names = [name for topic in _topics() for name in (topic.id, *topic.was)]
    assert len(names) == len(set(names))
    panels = [panel for topic in _topics() for panel in topic.panels]
    assert len(panels) == len(set(panels))


#: What the page's links were called before the topics. A runbook, an email or a bookmark
#: written then still carries one.
_SECTIONS_BEFORE = (
    "voice-engine public-lookups telephony calling-limits language-models speech knowledge billing "
    "compliance integrations notifications healer security infrastructure observability credentials"
)


def test_a_link_from_before_still_opens_a_topic() -> None:
    names = {name for topic in _topics() for name in topic.was}
    assert set(_SECTIONS_BEFORE.split()) - names == set()


def test_labels_in_one_topic_are_never_alike() -> None:
    seen: dict[tuple[str | None, str], str] = {}
    for key, meta in catalog.FIELD_META.items():
        assert (meta.topic, meta.label) not in seen, (key, seen[(meta.topic, meta.label)])
        seen[(meta.topic, meta.label)] = key


def test_the_page_is_served_whole_and_in_its_own_order() -> None:
    engine = ("fake", DEFAULT_FAKE_CAPABILITIES)
    groups = _groups([_out(field, engine) for field in _fields()])
    assert [group.id for group in groups] == [group.id for group in catalog.GROUPS]
    assert [t.id for group in groups for t in group.topics] == [t.id for t in _topics()]
    # Nothing is without a place today, so "Other" is not offered.
    assert catalog.OTHER_TOPIC not in {group.id for group in groups}


def test_an_unknown_key_lands_in_other_with_a_readable_label() -> None:
    meta = catalog.meta_for("brand_new_llm_api_url")
    assert meta.topic == catalog.OTHER_TOPIC
    assert meta.label == "Brand new LLM API URL"
    stray = _out(_fields()[0], ("fake", None)).model_copy(update={"topic": catalog.OTHER_TOPIC})
    assert _groups([stray])[-1].topics[0].id == catalog.OTHER_TOPIC


# --- labels -------------------------------------------------------------------------

_ACRONYMS = {spelling.lower(): spelling for spelling in catalog.FIXED_SPELLINGS}


def _miscased(label: str) -> list[str]:
    words = re.findall(r"[A-Za-z]+", label)
    return [w for w in words if w.lower() in _ACRONYMS and w != _ACRONYMS[w.lower()]]


def test_labels_spell_acronyms_correctly() -> None:
    for key, meta in catalog.FIELD_META.items():
        assert _miscased(meta.label) == [], (key, meta.label)
    for key in ENV_ONLY_DISPLAY:
        assert _miscased(catalog.meta_for(key).label) == [], key
    assert catalog.humanise("llm_tier_standard_model") == "LLM tier standard model"
    assert catalog.humanise("platform_kek_retired") == "Platform KEK retired"


def test_descriptions_are_one_plain_line() -> None:
    for key, meta in catalog.FIELD_META.items():
        assert meta.label.strip() and meta.description.strip(), key
        assert "\n" not in meta.description, key
        assert meta.description.endswith("."), key
        # A7-13: one line in the console's description column; the rest goes in `details`.
        assert len(meta.description) <= catalog.DESCRIPTION_MAX, (key, len(meta.description))
        assert len(meta.label) <= 60, (key, meta.label)


#: Words that mark an internal note, a person or a vendor's field name rather than what the
#: setting does. Such text belongs in `details` (engineers) or the decision log.
_INTERNAL_NOTE = re.compile(
    r"founder|OPERATIONS|gate [A-Z]-\d|\bsince \d|BYOK\)|\(ownRules\)|\(callInstructions\)|"
    r"E\.164|Test Chat call mode\)"
)


def test_labels_and_descriptions_carry_no_internal_notes() -> None:
    for key, meta in catalog.FIELD_META.items():
        assert not _INTERNAL_NOTE.search(meta.label), (key, meta.label)
        assert not _INTERNAL_NOTE.search(meta.description), (key, meta.description)


#: What an owner with no technical knowledge would have to look up. A vendor's own name for a
#: field stays in `details`, where it is matched with the vendor's page.
_JARGON = re.compile(
    r"\b(template|tier|engine|endpoint|transport|webhook|token|instance|playbook|burn rate|"
    r"thousandth|probe|shadow|sentinel|OAuth|SID|TTS|LLM|IST day|deployment|concurrency)s?\b",
    re.IGNORECASE,
)


def test_labels_and_descriptions_are_plain_words() -> None:
    for key, meta in catalog.FIELD_META.items():
        if meta.topic is not None:
            assert not _JARGON.search(f"{meta.label} {meta.description}"), key


def test_details_reach_the_console() -> None:
    """What moved out of a description must still be readable under Details."""
    field = next(f for f in _fields() if f.key == "bolna_max_concurrent_calls")
    out = _out(field, ("bolna", BOLNA_CAPABILITIES))
    assert out.details is not None and "total concurrency" in out.details


def test_an_old_name_is_served_beside_the_new_one() -> None:
    field = next(f for f in _fields() if f.key == "engine")
    out = _out(field, ("fake", None))
    assert out.was == "Active voice engine" != out.label


# --- engine scope -------------------------------------------------------------------


def test_engine_scoped_settings_follow_the_engine_in_force() -> None:
    by_key = {field.key: field for field in _fields()}
    bolna_only = by_key["bolna_max_concurrent_calls"]
    runtime_only = by_key["carrier_concurrency"]
    unscoped = by_key["inbound_reserved_lines"]

    on_fake = ("fake", DEFAULT_FAKE_CAPABILITIES)
    assert _out(bolna_only, on_fake).used_by_current_engine is False
    assert _out(runtime_only, on_fake).used_by_current_engine is True

    on_bolna = ("bolna", BOLNA_CAPABILITIES)
    assert _out(bolna_only, on_bolna).used_by_current_engine is True
    assert _out(runtime_only, on_bolna).used_by_current_engine is False

    for engine in (on_fake, on_bolna, ("fake", None)):
        assert _out(unscoped, engine).used_by_current_engine is True
    # Unreadable capabilities hide nothing.
    assert _out(bolna_only, ("fake", None)).used_by_current_engine is True
    assert _out(bolna_only, on_fake).engine_scope is not None


def test_an_engine_that_cannot_be_built_still_renders_the_screen_that_fixes_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.ops import config_routes

    def _broken() -> Any:
        raise RuntimeError("BOLNA_API_KEY is not set")

    monkeypatch.setattr(config_routes, "get_engine", _broken)
    name, capabilities = config_routes._engine_in_force()
    assert name == get_settings().engine
    assert capabilities is None, "unknown capabilities mark nothing as unused"
    bolna_only = {field.key: field for field in _fields()}["bolna_max_concurrent_calls"]
    assert _out(bolna_only, (name, capabilities)).used_by_current_engine is True


def test_the_longest_call_setting_states_the_ceiling_calls_are_held_to() -> None:
    from apps.api.agents.service import call_cap_max_s

    stated = catalog.FIELD_META["agent_call_cap_default_seconds"].details or ""
    assert f"At most {call_cap_max_s() // 60} minutes." in stated


def test_the_automatic_share_names_the_setting_it_gives_way_to_as_the_console_shows_it() -> None:
    other = catalog.FIELD_META["inbound_reserved_lines"].label
    assert other in catalog.FIELD_META["inbound_reserve_ratio"].description
