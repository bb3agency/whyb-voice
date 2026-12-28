"""Which model answers a question: the fast tier or the planning tier (D-694).

THE FOUNDER'S DECISION: the assistant's model is tiered by TASK, set in the console, and
Gemini only at first. A fast model answers and looks things up; a stronger one plans
multi-step requests and background jobs. Both are console settings
(`copilot_fast_model`, `copilot_planning_model`, typed to the Google leg), never constants,
and a setting is used only while its model is in `off_call_offerable_models()` — permitted
for the assistant (D-786: Gemini 3 models refused on calls are permitted here),
credential installed, price attested — and its data-use attestation is recorded. Anything
else falls to the next rung of the ONE selector (`workers/extraction.assist_capability`)
and the person is told whose answer it is (D-127 G-6).

THIS SUPERSEDES D-478 ON THE ASSISTANT. The assistant used to run on the ACCOUNT's own
model where that model's leg could serve the dashboard. It now runs on the platform's
console-chosen tier for every account, because the assistant is free (the fair-use cap)
and its model is a platform decision, not a client one. The account's model still runs its
phone agents, untouched.

THE ROUTING RULE IS DETERMINISTIC and is stated here in full, because a rule that picks a
paid model has to be one a reader can predict:

    planning  ⇐  the question is a background job, OR
                 it is at least `LONG_QUESTION_CHARS` long, OR
                 it lists two or more numbered steps, OR
                 it contains a MULTI-STEP or ROUTINE marker (`planning_markers.json`)
    fast      ⇐  everything else
    hard      ⇐  never from the question alone: `brain.py` hands a question over once the
                 smaller model has shown it cannot finish it (D-1316)

The markers cover English, Telugu and Hindi, the last two in their own scripts and in Latin
letters, so a request is routed alike in each.

THINKING (D-1316). Google's default on both small models is `minimal`
(aistudio.google.com/docs/thinking, read 28 Dec 2026), so a level is always sent
(`tier_thinking`), chosen in the console per tier. `chat.thinking_wire` raises a level the
model would refuse.
"""

from __future__ import annotations

import re
from typing import Final, Literal

from whyb_shared.engine import ThinkingLevel

from apps.api.agents.assist_leg import google_leg_for
from apps.api.copilot import word_lists
from apps.api.core.settings import get_settings
from apps.workers.extraction import TenantModelLeg

ModelTier = Literal["fast", "planning", "hard"]

#: A question this long is a brief, not a lookup.
LONG_QUESTION_CHARS: Final = 400

_NUMBERED_STEP_RE: Final = re.compile(r"(?m)^\s*\d{1,2}[.)]\s+\S")


def route_tier(question: str, *, background: bool = False) -> ModelTier:
    """The tier for one question. Pure, deterministic, and documented in the docstring."""
    if background or len(question) >= LONG_QUESTION_CHARS:
        return "planning"
    if len(_NUMBERED_STEP_RE.findall(question)) >= 2:
        return "planning"
    if word_lists.planning_markers().found_in(question):
        return "planning"
    return "fast"


def tier_model(tier: ModelTier) -> str:
    """The console setting for this tier."""
    settings = get_settings()
    return {
        "fast": settings.copilot_fast_model,
        "planning": settings.copilot_planning_model,
        "hard": settings.copilot_hard_model,
    }[tier]


def tier_thinking(tier: ModelTier, *, background: bool = False) -> ThinkingLevel:
    """How hard this tier's model is asked to think. A background job has nobody waiting."""
    settings = get_settings()
    if tier == "hard":
        return settings.copilot_hard_thinking
    if background:
        return settings.copilot_background_thinking
    return settings.copilot_fast_thinking if tier == "fast" else settings.copilot_planning_thinking


def tier_leg(tier: ModelTier) -> TenantModelLeg:
    """This tier's model as the selector's leg, or a leg that says why it cannot serve
    (`agents/assist_leg.google_leg_for`: key and attested price first, hard rule 7)."""
    return google_leg_for(tier_model(tier))


__all__ = [
    "LONG_QUESTION_CHARS",
    "ModelTier",
    "route_tier",
    "tier_leg",
    "tier_model",
    "tier_thinking",
]
