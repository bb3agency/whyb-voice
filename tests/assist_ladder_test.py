"""Which model answers a dashboard assist, and what a person is told when it is not our Gemini:
our Gemini, then the disclosed Sarvam standby, then a refusal written for whoever reads it
(D-127 G-6, D-477, D-1411)."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from apps.api.agents import llm_models
from apps.api.agents.llm_models import (
    NO_DATA_USE_ATTESTATION_REASON,
    client_content_data_use_reason,
    install_dashboard_data_use_reader,
)
from apps.api.core.settings import get_settings
from apps.workers.extraction import (
    GOOGLE_PROVIDER,
    NO_CREDENTIAL_REASON,
    PROVIDER_UNAVAILABLE_REASON,
    QUOTA_EXHAUSTED_REASON,
    SARVAM_PROVIDER,
    TENANT_PROVIDER_UNSUPPORTED_REASON,
    AssistCapability,
    TenantModelLeg,
    assist_capability,
    assist_unavailable,
)
from tests.gemini_serving import GEMINI_LEG
from whyb_shared.engine import LlmProvider

ALL_REASONS = (
    NO_CREDENTIAL_REASON,
    QUOTA_EXHAUSTED_REASON,
    PROVIDER_UNAVAILABLE_REASON,
    TENANT_PROVIDER_UNSUPPORTED_REASON,
)

BLOCKED_LEG = TenantModelLeg(
    model=GEMINI_LEG.model,
    provider=GOOGLE_PROVIDER,
    serves_dashboard=False,
    blocked_reason=NO_DATA_USE_ATTESTATION_REASON,
)


@pytest.fixture(autouse=True)
def _nothing_attested() -> Iterator[None]:
    install_dashboard_data_use_reader(None)
    yield
    install_dashboard_data_use_reader(None)


def _keys(monkeypatch: pytest.MonkeyPatch, *, gemini: bool, sarvam: bool) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "gemini_api_key", "g-test" if gemini else None, raising=False)
    monkeypatch.setattr(settings, "sarvam_api_key", "s-test" if sarvam else None, raising=False)


# --- the data-use record ------------------------------------------------------------


def test_nothing_is_permitted_until_the_data_use_position_is_recorded() -> None:
    assert client_content_data_use_reason("google") == NO_DATA_USE_ATTESTATION_REASON

    install_dashboard_data_use_reader(lambda: frozenset({"google"}))

    assert client_content_data_use_reason("google") is None


def test_the_record_is_read_through_the_seam_the_ops_console_installs() -> None:
    seen: list[str] = []

    def _reader() -> frozenset[LlmProvider]:
        seen.append("read")
        return frozenset()

    install_dashboard_data_use_reader(_reader)
    llm_models.dashboard_data_use_attested()

    assert seen == ["read"]


# --- the ladder -----------------------------------------------------------------------


def test_our_gemini_answers_and_discloses_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    _keys(monkeypatch, gemini=True, sarvam=True)

    capability = assist_capability(tenant_leg=GEMINI_LEG)

    assert (capability.available, capability.provider) == (True, GOOGLE_PROVIDER)
    assert capability.fallback_reason is None and capability.disclosure is None


def test_without_our_key_the_standby_answers_and_the_platform_is_the_reason(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _keys(monkeypatch, gemini=False, sarvam=True)

    capability = assist_capability(tenant_leg=GEMINI_LEG)

    assert capability.provider == SARVAM_PROVIDER
    assert capability.fallback_reason == NO_CREDENTIAL_REASON
    assert capability.disclosure


def test_a_leg_we_may_not_use_falls_to_the_standby_and_says_so(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """G-7: the answer says whose it is, names no vendor (D-679), and never says the person chose
    the model, because nobody does."""
    _keys(monkeypatch, gemini=True, sarvam=True)

    capability = assist_capability(tenant_leg=BLOCKED_LEG)

    assert capability.provider == SARVAM_PROVIDER
    assert capability.fallback_reason == TENANT_PROVIDER_UNSUPPORTED_REASON
    # The operator's ground travels for the log line and stops there.
    assert capability.operator_detail == NO_DATA_USE_ATTESTATION_REASON
    disclosure = capability.disclosure or ""
    assert "our standby model" in disclosure and "the AI model on your account" in disclosure
    for forbidden in ("you chose", "your chosen", "you selected", "platform", "Sarvam", "Gemini"):
        assert forbidden not in disclosure, disclosure


def test_with_no_standby_the_refusal_names_the_platforms_gap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An account is refused identically whatever its leg, so the leg is not the cause. The
    operator still sees the leg's own ground beside it."""
    _keys(monkeypatch, gemini=False, sarvam=False)

    blocked = assist_capability(tenant_leg=BLOCKED_LEG)

    assert blocked.reason == assist_capability(tenant_leg=None).reason == NO_CREDENTIAL_REASON
    assert blocked.operator_detail == NO_DATA_USE_ATTESTATION_REASON
    remediation = assist_unavailable(blocked).remediation or ""
    assert "phone agents are not affected" in remediation


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        ({"quota_exhausted": True}, QUOTA_EXHAUSTED_REASON),
        ({"provider_unavailable": True}, PROVIDER_UNAVAILABLE_REASON),
    ],
)
def test_the_quota_and_outage_rungs_outrank_the_legs_own_ground(
    monkeypatch: pytest.MonkeyPatch, kwargs: dict[str, bool], expected: str
) -> None:
    """A client at their ceiling needs the page where they can add more, not a sentence about a
    model."""
    _keys(monkeypatch, gemini=True, sarvam=True)

    for leg in (GEMINI_LEG, BLOCKED_LEG):
        capability = assist_capability(tenant_leg=leg, **kwargs)
        assert capability.provider == SARVAM_PROVIDER
        assert capability.fallback_reason == expected
        assert capability.disclosure, "a substitution with no sentence is a silent one"


# --- the refusal a person reads -------------------------------------------------------


@pytest.mark.parametrize("reason", ALL_REASONS)
def test_no_client_sentence_names_a_variable_a_setting_or_a_document(reason: str) -> None:
    problem = assist_unavailable(AssistCapability(available=False, reason=reason))
    text = f"{problem.title} {problem.detail} {problem.remediation}"

    assert problem.remediation
    for forbidden in ("_API_KEY", "DEV-SETUP", "deployment", "credential", "Gemini", "you chose"):
        assert forbidden not in text, f"{reason}'s client text names {forbidden!r}: {text}"


@pytest.mark.parametrize("reason", [NO_CREDENTIAL_REASON, TENANT_PROVIDER_UNSUPPORTED_REASON])
def test_where_the_honest_answer_is_ask_us_it_says_exactly_that(reason: str) -> None:
    remediation = assist_unavailable(AssistCapability(available=False, reason=reason)).remediation

    assert "contact us" in (remediation or "").lower()
    assert "nothing to change on your side" in " ".join((remediation or "").split())


@pytest.mark.parametrize("reason", ALL_REASONS)
def test_every_reason_has_an_operators_sentence(reason: str) -> None:
    problem = assist_unavailable(
        AssistCapability(available=False, reason=reason), audience="operator"
    )
    assert problem.remediation


def test_the_operators_remedy_names_gemini_first_and_the_standby_last() -> None:
    remediation = (
        assist_unavailable(
            AssistCapability(available=False, reason=NO_CREDENTIAL_REASON), audience="operator"
        ).remediation
        or ""
    )
    assert remediation.index("GEMINI_API_KEY") < remediation.index("Dashboard data use")
    assert remediation.index("Dashboard data use") < remediation.index("Sarvam API key")


def test_every_refusal_logs_the_operators_remedy(caplog: pytest.LogCaptureFixture) -> None:
    """Whichever audience is answered, somebody who can act on it is told."""
    with caplog.at_level("WARNING"):
        assist_unavailable(
            AssistCapability(
                available=False,
                reason=TENANT_PROVIDER_UNSUPPORTED_REASON,
                operator_detail=NO_DATA_USE_ATTESTATION_REASON,
            )
        )

    record = next(r for r in caplog.records if r.getMessage() == "assist_unavailable")
    assert record.__dict__["reason"] == TENANT_PROVIDER_UNSUPPORTED_REASON
    assert record.__dict__["operator_detail"] == NO_DATA_USE_ATTESTATION_REASON
    assert "GEMINI_API_KEY" in record.__dict__["operator_remediation"]
