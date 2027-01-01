"""Which Gemini model a dashboard assist answers on.

One model for every account: the client chooses none (D-1411), and neither an account's nor an
agent's stored model is read here, so an old choice cannot move an assist.
"""

from __future__ import annotations

from apps.api.agents.llm_models import (
    NO_DATA_USE_ATTESTATION_REASON,
    client_content_data_use_reason,
    off_call_offerable_models,
    unofferable_reason,
)
from apps.api.core.alerting import alert
from apps.api.core.settings import get_settings
from apps.workers.extraction import GOOGLE_PROVIDER, TenantModelLeg


def google_assist_leg() -> TenantModelLeg:
    """The model the dashboard assists run on: the assistant's fast model (D-786), or the other
    Pip model when the fast one is not priced (`google_leg_for`)."""
    return google_leg_for(get_settings().copilot_fast_model)


def pip_gemini_models() -> tuple[str, ...]:
    """The Gemini models Pip and the dashboard assists may run on, fast first."""
    settings = get_settings()
    return tuple(dict.fromkeys((settings.copilot_fast_model, settings.copilot_planning_model)))


def dashboard_gemini_model() -> str | None:
    """The Gemini model `google_assist_leg` would answer on, or None when none can serve. Says
    nothing to an operator: it is asked to describe the next assist, not to run one."""
    return next((m for m in pip_gemini_models() if _google_leg(m).serves_dashboard), None)


def google_leg_for(model: str) -> TenantModelLeg:
    """`model` as a Google dashboard leg; else another Pip Gemini model that can serve; else
    `model`'s leg saying why it cannot.

    The founder does not require every Pip model to be priced (30 Oct 2026): an unpriced
    model is simply never CALLED (hard rule 7 — `off_call_offerable_models()` holds only
    models with a key and an attested price, and an unpriced model that answered would raise
    on the meter after Google was paid), and the priced one answers in its place, metered on
    its own attested price. That swap is the same provider under the same data-use
    attestation, so the client is told nothing; the operator gets a record-level notice. Only
    when no Pip Gemini model can serve does the selector move to the standby."""
    wanted = _google_leg(model)
    if wanted.serves_dashboard:
        return wanted
    keyed = bool(get_settings().gemini_api_key)
    for other in pip_gemini_models():
        if other == model:
            continue
        stand_in = _google_leg(other)
        if stand_in.serves_dashboard:
            if keyed:
                _note_gemini_substituted(model, other, wanted.blocked_reason or "")
            return stand_in
    # A deployment holding no Gemini key was not given Gemini at all (a dev box, a test run);
    # one that holds it and still cannot use it is missing a record an operator can add.
    if keyed:
        _alarm_gemini_unavailable(model, wanted.blocked_reason or "")
    return wanted


def exact_google_leg(model: str) -> TenantModelLeg | None:
    """`model` as a Google dashboard leg, or None when it cannot serve: no stand-in and no
    alarm. For a model that is an extra and never the only one to answer (Pip's rare third
    tier, `copilot/brain.py`), where an unpriced model means the usual one simply carries on."""
    leg = _google_leg(model)
    return leg if leg.serves_dashboard else None


def _google_leg(model: str) -> TenantModelLeg:
    """One Gemini model as a dashboard leg. Price and key are asked first: `serves_dashboard`
    answers only the data-use question."""
    if model not in off_call_offerable_models():
        return TenantModelLeg(
            model=model,
            provider=GOOGLE_PROVIDER,
            serves_dashboard=False,
            blocked_reason=unofferable_reason(model, off_call=True)
            or "this model is not offerable here",
        )
    barred = client_content_data_use_reason(GOOGLE_PROVIDER)
    return TenantModelLeg(
        model=model,
        provider=GOOGLE_PROVIDER,
        serves_dashboard=barred is None,
        blocked_reason=barred,
    )


#: Raised when no Pip Gemini model can serve, so the assistant answers on the Sarvam standby
#: (or Azure, when configured) instead of Gemini.
GEMINI_UNAVAILABLE_ALARM = "assistant_gemini_unavailable"

#: Recorded when the Gemini model Pip wanted cannot serve and another Pip Gemini model
#: answers instead. Informational: Pip is working.
GEMINI_SUBSTITUTED_NOTICE = "assistant_gemini_model_substituted"


def _where_to_fix(reason: str) -> str:
    return (
        "Record it in Admin → Ops → Dashboard data use."
        if reason == NO_DATA_USE_ATTESTATION_REASON
        else "Fix it in Admin → Ops (AI models and prices)."
    )


def _alarm_gemini_unavailable(model: str, reason: str) -> None:
    """Tell an operator exactly what to record. The alert path suppresses repeats, so a
    request that hits this every time raises one notice per window."""
    alert(
        "CORE_LOGIC",
        GEMINI_UNAVAILABLE_ALARM,
        detail=(
            "No Gemini model Pip uses can serve the dashboard, so Pip and the dashboard "
            f"assists answer on a backup: {model}: {reason}. {_where_to_fix(reason)}"
        ),
        model=model,
    )


def _note_gemini_substituted(model: str, used: str, reason: str) -> None:
    alert(
        "CORE_LOGIC",
        GEMINI_SUBSTITUTED_NOTICE,
        detail=(
            f"Pip is using {used} because {model} cannot be used here ({reason}). "
            f"Nothing is wrong with Pip. To use {model}: {_where_to_fix(reason)}"
        ),
        model=model,
        used=used,
    )


__all__ = [
    "GEMINI_SUBSTITUTED_NOTICE",
    "GEMINI_UNAVAILABLE_ALARM",
    "google_assist_leg",
    "google_leg_for",
    "pip_gemini_models",
]
