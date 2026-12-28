"""Founder-owned word lists Pip's code matches against, read from data files.

Indian-language words are never written in code (founder rule): they live in JSON files
beside `whyb_shared/spoken_style.json`, where the founder adds or removes them, and are
read the same way (`importlib.resources`, once per process). Each file carries an `_about`
saying what its words are for.

- `provider_spellings.json` — AI provider names spelled in Indian scripts; Pip's answers
  must not contain them (`identity.names_a_vendor`).
- `planning_markers.json` — words that send a question to the planning model
  (`model_tiers.route_tier`).
- `reasoning_markers.json` — words that make a question one of reasons or comparisons
  (`brain.asks_for_reasoning`).
- `change_words.json` — words that ask for a change or tell of one, which an answer shown live
  waits on (`change_words`).
- `reported_question_words.json` — words that show somebody else is asking what the assistant
  is (`identity.identity_answer`).
- `spoken_to_pip.json` — names a recogniser is told to listen for when a person speaks to Pip
  (`speech.client_names`, `speech.admin_names`).
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from functools import cache
from importlib import resources
from typing import Any, Literal


def _load(name: str) -> Any:
    return json.loads(resources.files("whyb_shared").joinpath(name).read_text(encoding="utf-8"))


def _strings(value: object, where: str) -> tuple[str, ...]:
    if not isinstance(value, list) or not all(isinstance(item, str) and item for item in value):
        raise ValueError(f"{where} must be a list of non-empty strings")
    return tuple(value)


@cache
def provider_spellings() -> tuple[str, ...]:
    """The provider-name spellings in Indian scripts, casefolded as `identity` compares."""
    listed = _load("provider_spellings.json").get("spellings")
    return tuple(word.casefold() for word in _strings(listed, "provider_spellings.json"))


def folded(text: str) -> str:
    """The one form both a list and what it is matched against are compared in: composed
    (one spelling of a Devanagari nukta or a Telugu vowel sign) and casefolded."""
    return unicodedata.normalize("NFC", text).casefold()


@dataclass(frozen=True, slots=True)
class Markers:
    """A list matched two ways: whole words in Latin letters, and anywhere in the text for
    Telugu and Devanagari, where a word joins its endings and `\\b` says nothing."""

    words: tuple[str, ...]
    parts: tuple[str, ...]

    def found_in(self, text: str) -> bool:
        body = folded(text)
        return bool(_word_pattern(self.words).search(body)) or any(
            part in body for part in self.parts
        )


@cache
def _word_pattern(words: tuple[str, ...]) -> re.Pattern[str]:
    if not words:
        return re.compile(r"(?!)")
    return re.compile(r"\b(?:" + "|".join(re.escape(word) for word in words) + r")\b")


def markers(name: str, words: str, *parts: str) -> Markers:
    """`Markers` from `name`: the list under `words`, and those under each of `parts`."""
    listed = _load(name)
    return Markers(
        words=tuple(folded(word) for word in _strings(listed.get(words), name)),
        parts=tuple(folded(part) for key in parts for part in _strings(listed.get(key), name)),
    )


@cache
def planning_markers() -> Markers:
    """The words that make a question a multi-step or scheduled one."""
    return markers("planning_markers.json", "markers", "contains")


@cache
def reasoning_markers() -> Markers:
    """The words that make a question one of reasons, comparisons or advice."""
    return markers("reasoning_markers.json", "markers", "contains")


@cache
def change_word_list(key: str) -> tuple[str, ...]:
    """One list of `change_words.json`, folded."""
    return tuple(
        folded(word) for word in _strings(_load("change_words.json").get(key), "change_words.json")
    )


@cache
def reported_question_words() -> tuple[str, ...]:
    """The words before an identity question that make it somebody else's, as listed."""
    listed = _load("reported_question_words.json").get("words")
    return _strings(listed, "reported_question_words.json")


@cache
def spoken_to_pip(realm: Literal["client", "admin"]) -> tuple[str, ...]:
    """The product's own names a person may say to Pip on that console, as listed."""
    return _strings(_load("spoken_to_pip.json").get(realm), "spoken_to_pip.json")


__all__ = [
    "Markers",
    "change_word_list",
    "folded",
    "markers",
    "planning_markers",
    "provider_spellings",
    "reasoning_markers",
    "reported_question_words",
    "spoken_to_pip",
]
