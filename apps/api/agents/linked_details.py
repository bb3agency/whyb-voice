"""Details people give in one breath, and what the step that asks them is told.

Asked which day suits them, a person said the day and the time, and the agent asked the time all
the same: the step told it to ask the time "only after they give a day" (a call of 2 Jan 2027). So
a step that finds out two things, or that takes up what an earlier step began, says to take what
was given and ask only for the part still missing.

Which details a step finds out is the model's reading of the goal by meaning
(`workers/goal_reading`, `finds`) or the details the step itself notes. No list names them: a day
and its time, a class and its section and an area and its landmark are the same case, and the plan
is in English whatever language the call is in.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final

from whyb_shared.call_words import LivePattern, say

from apps.api.agents.turn_checks import content_words

#: What the step's own instruction carries, for the agent on the call.
GIVEN_RULE: Final = (
    "Take whatever part they have already said and ask only for the part still missing."
)

#: The same for a step that asks, before its question: a step's wording had agents put the next
#: question to a person still waiting for an answer (2 Jan 2027).
ASKED_FIRST: Final = (
    "Answer what they asked first; ask this only when they have nothing more to ask."
)
#: "..., and go straight on once they answer": an order to hurry the person on, which a script
#: written again must not take from the one it had.
_HURRIES: Final = LivePattern(lambda: say("linked_details._HURRIES"), re.IGNORECASE)

#: "Only after they give a day, ask the time": the condition, before or after what is asked. Read
#: only to take out the one that names a detail, so "after they agree, ask the day" stays.
_LED: Final = LivePattern(
    lambda: rf"(?:{say('linked_details._ONLY_THEN')})\b[^,.;]*?(?:,\s*|\s+)(?:then\s+)?(?=ask\b)",
    re.IGNORECASE,
)
_TRAILED: Final = LivePattern(
    lambda: rf",?\s*(?:but\s+)?(?:{say('linked_details._ONLY_THEN')})\b[^,.;]*(?=[.;,]|$)",
    re.IGNORECASE,
)


def unhurried(text: str) -> str:
    return _HURRIES.sub("", text).strip()


def _names_one(clause: str, details: Sequence[str]) -> bool:
    said = content_words(clause)
    return any(said & content_words(detail) for detail in details)


def waits_for_one(instruction: str, details: Sequence[str]) -> bool:
    """Whether `instruction` holds a question back until one of `details` is given."""
    return any(
        _names_one(found.group(0), details)
        for pattern in (_LED, _TRAILED)
        for found in pattern.finditer(instruction)
    )


def without_waiting(instruction: str, details: Sequence[str]) -> str:
    """`instruction` with no question held back until one of `details` is given."""

    def taken(found: re.Match[str]) -> str:
        return "" if _names_one(found.group(0), details) else found.group(0)

    said = " ".join(_TRAILED.sub(taken, _LED.sub(taken, instruction)).split())
    return re.sub(r"(^|[.;!?]\s+)([a-z])", lambda m: m[1] + m[2].upper(), said)


def given_rule(instruction: str, finds: Sequence[str], earlier: Sequence[str]) -> str:
    """`instruction` of a step that finds out `finds`, telling the agent to take what was given
    already: where it finds out two things or more, or waits for one an earlier step finds out
    (`earlier`). One that asks a single thing of its own is left as it is."""
    linked = len(finds) > 1 or waits_for_one(instruction, [*finds, *earlier])
    if not linked or GIVEN_RULE in instruction:
        return instruction
    said = without_waiting(instruction, [*finds, *earlier])
    return f"{said.rstrip(' .')}. {GIVEN_RULE}"


__all__ = [
    "ASKED_FIRST",
    "GIVEN_RULE",
    "given_rule",
    "unhurried",
    "waits_for_one",
    "without_waiting",
]
