"""Every call mistake in two to five plain words, for a card with no room for its whole label
(`call_mistakes.LESSONS`). Client-facing, so no provider is named (D-679)."""

from __future__ import annotations

from typing import Final

from apps.api.agents.call_mistakes import LESSONS

TITLES: Final[dict[str, str]] = {
    "said_again": "Repeated a line",
    "asked_again": "Repeated a question",
    "reasked_name": "Asked the name again",
    "opened_again": "Greeted twice",
    "caller_line": "Answered for the caller",
    "goodbye_while_asking": "Said goodbye too early",
    "false_recall": "Claimed it had said something",
    "wrong_language": "Wrong language",
    "third_person": "Talked about the caller",
    "offered_more_too_soon": "“Anything else?” too soon",
    "stalled": "Stopped and waited",
    "same_opening": "Same words to begin",
    "asked_done_too_soon": "“Done?” too soon",
    "asks_when_done": "“Tell me when done”",
    "several_actions": "Too many things at once",
    "same_closing": "Same words to end",
    "too_long": "Talked too long",
    "brackets": "Read out brackets",
    "formal_words": "Used hard words",
    "false_history": "Claimed an earlier enquiry",
    "moved_on_unconfirmed": "Moved on too fast",
    "claimed_complete": "Said finished too early",
    "missed_urgent": "Missed something urgent",
    "owner_rule_broken": "Broke one of your rules",
    "missed_lookup": "Did not look it up",
    "suggested_answer": "Guessed the caller's answer",
    "guessed_place": "Guessed where a button is",
    "changed_place": "Mixed up where a button is",
    "spelled_out": "Spelled words out",
    "asked_answered": "Asked what was answered",
    "restated": "Made the same point twice",
    "invented_label": "Made up a button",
    "unbacked_claim": "Said what it was not told",
    "ignored_change": "Ignored a change",
    "picked_for_them": "Chose for the caller",
    "repeated_turn": "Repeated itself in a reply",
    "asked_too_often": "Kept asking",
}

assert set(TITLES) == set(LESSONS), "every kind of mistake has a short title"

__all__ = ["TITLES"]
