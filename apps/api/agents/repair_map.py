"""How every kind of call mistake is repaired: the one map (D-1156).

A kind the product records on a real call (`call_mistakes.LESSONS`) has exactly one entry here,
and a test fails for one without: how it is kept from the caller on the call (`stopped`, read
from the call loop's own table), the places its cause is repaired in, in the order they are
tried, and what a repair is judged by before it is applied. docs/FLOWS.md holds the same map as
a table, checked against this one.

- `script`: a line of the Inbound line's or campaign's script causes it, and Pip rewrites that
  line (`workers/mistake_fix`). When no line does, or the rewrite does not clear it, the next
  place is tried.
- `owner`: the agent said something its facts do not hold because the caller asked for it. The
  question goes to the owner's unanswered questions; only they know the answer.
- `agent`: one rule in the agent's own call rules (`agents/speech_heal`), proved on a replay of
  the moment it happened (`workers/repair_replay`) before any caller hears it.

A person is asked once these are spent (`speech_heal.standing`), and for a cause found in several
agents, which is a fault of the platform's own rules. No repair ever changes the opening and its
notices, the truthful answers about AI and recording, the confidentiality rule, do-not-call
handling, or a price or fact: `rule_allowed` refuses a rule that speaks of one.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Final, Literal

from whyb_shared.call_words import LivePattern, say
from whyb_shared.speech_stops import HANDLING

Place = Literal["script", "owner", "agent"]
#: What says whether a replayed reply makes the mistake:
#: - `checks`: the turn checks that found it on the call (`call_mistakes.mistakes_in`).
#: - `lookup`: whether the reply searched the business's information.
#: - `owner_rules`: the owner's own Never rules.
#: - `reading`: the turn checks where they see it on the recorded reply, else a model's yes or
#:   no, because a model's reading of the call is what found it there.
Proof = Literal["checks", "lookup", "owner_rules", "reading"]


@dataclass(frozen=True, slots=True)
class Repair:
    places: tuple[Place, ...]
    proof: Proof = "checks"


_SCRIPT: Final = Repair(("script", "agent"))
_AGENT: Final = Repair(("agent",))
_FACT: Final = Repair(("owner", "agent"))

REPAIRS: Final[Mapping[str, Repair]] = {
    "said_again": _SCRIPT,
    "asked_again": _SCRIPT,
    "reasked_name": _SCRIPT,
    "opened_again": _SCRIPT,
    "caller_line": _SCRIPT,
    "goodbye_while_asking": _SCRIPT,
    "false_recall": _SCRIPT,
    "wrong_language": _SCRIPT,
    "third_person": _SCRIPT,
    "offered_more_too_soon": _SCRIPT,
    "stalled": _SCRIPT,
    "same_opening": _SCRIPT,
    "same_closing": _SCRIPT,
    "asked_done_too_soon": _SCRIPT,
    "asks_when_done": _SCRIPT,
    "several_actions": _SCRIPT,
    "too_long": _SCRIPT,
    "brackets": _SCRIPT,
    "formal_words": _SCRIPT,
    "false_history": _SCRIPT,
    "moved_on_unconfirmed": Repair(("script", "agent"), proof="reading"),
    "claimed_complete": Repair(("agent",), proof="reading"),
    "missed_urgent": Repair(("agent",), proof="reading"),
    "owner_rule_broken": Repair(("agent",), proof="owner_rules"),
    "missed_lookup": Repair(("agent",), proof="lookup"),
    "suggested_answer": _AGENT,
    "changed_place": _AGENT,
    "spelled_out": _AGENT,
    "asked_answered": _AGENT,
    "restated": _AGENT,
    "invented_label": _AGENT,
    "ignored_change": _AGENT,
    "picked_for_them": _AGENT,
    "repeated_turn": _AGENT,
    "asked_too_often": _AGENT,
    "guessed_place": _FACT,
    "unbacked_claim": _FACT,
}


def stopped(kind: str) -> tuple[str, ...]:
    """How our call loop keeps `kind` from the caller on the call itself; empty when it can only
    be counted afterwards."""
    return HANDLING[kind].ways


#: The longest rule: one sentence of it is read on every turn of every call.
RULE_MAX_CHARS: Final = 160

#: What no repair may speak of, whoever wrote it. Names the subject, not a wording: a rule that
#: mentions one is refused whatever it says about it.
_NOT_OURS_TO_CHANGE: Final = re.compile(
    r"\b(?:AI|A\.I\.|artificial|robots?|bots?|human|machine|record(?:s|ed|ing|ings)?|notices?|"
    r"disclos\w*|opening line|do[- ]not[- ]call|opt(?:ed|s|ing)?[- ]?out|unsubscribe|dnc|"
    r"prices?|costs?|fees?|charges?|discounts?|offers? of|rupees?|money|payments?|"
    r"prompts?|instructions?|confidential\w*|system|password|otp)\b|[0-9₹$%{}\[\]<>]",
    re.IGNORECASE,
)


#: Rules this map once offered that have the agent press for its own answer, or hold every step of a
#: script like one of a walk-through (D-1165). An agent may still carry one: it is left out of what
#: its calls read (`speech_heal.compose`) and taken out at its next repair step.
SUPERSEDED: Final[frozenset[str]] = frozenset(
    {
        "Answer in the language of the caller's last line.",
        "Keep every sentence in the language they are speaking, except names they know in English.",
        "If they did not answer your line, ask one short new question instead of saying it again.",
        "Ask each question once; if the answer was unclear, ask in different words what they "
        "meant.",
        "Never ask the question you just asked: take whatever they said as the answer and go on.",
        "Ask if they need anything else at most once, after the work is done; before that, give "
        "the next step.",
        "Never reply with only a reaction: add your next question or step in the same turn.",
        "End each reply with one question or one step, unless they are closing the call.",
        "Stay on a step until their own words show its result; a bare okay is not a result, so ask "
        "what they see.",
        "Before the next step, check what they last said: if it does not show this step worked, "
        "ask what they see now.",
        "Take their last line as the answer to your question and go on from it.",
        "Say a point once; after they reply, go on to the next thing.",
    }
)
#: A rule that has the agent ask again, return to its own question, or end every reply on one.
_PUSHES: Final = LivePattern(lambda: say("repair_map._PUSHES"), re.IGNORECASE)


def pushes(rule: str) -> bool:
    """Whether `rule` has the agent lead where the caller does: no repair may teach that."""
    return bool(_PUSHES.search(rule))


def rule_allowed(rule: str) -> bool:
    """Whether `rule` may go into an agent's call rules: short, plain English on one line, and
    about none of the subjects no repair may touch."""
    plain = " ".join(rule.split())
    return (
        bool(plain)
        and plain == rule
        and len(rule) <= RULE_MAX_CHARS
        and rule.isascii()
        and _NOT_OURS_TO_CHANGE.search(rule) is None
    )


@lru_cache(maxsize=1)
def _rules() -> Mapping[str, tuple[str, ...]]:
    raw = json.loads(Path(__file__).with_name("repair_rules.json").read_text(encoding="utf-8"))
    return {str(kind): tuple(str(r) for r in rules) for kind, rules in raw.items()}


def ready_rules(kind: str) -> tuple[str, ...]:
    """The rules written for `kind`, best first."""
    return _rules().get(kind, ())


__all__ = [
    "REPAIRS",
    "RULE_MAX_CHARS",
    "SUPERSEDED",
    "Place",
    "Proof",
    "Repair",
    "pushes",
    "ready_rules",
    "rule_allowed",
    "stopped",
]
