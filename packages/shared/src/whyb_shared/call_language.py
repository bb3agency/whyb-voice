"""Which language a call is in: the one it opened in, until the caller changes it.

The rule is the founder's (D-988): only when they ask, or say two full sentences running in another.
It was only ever written to the model, and the recogniser is told every language of the agent at
once and has none to prefer, so on the call of 30 Dec 2026 one misheard scrap of Telugu turned a
Hindi conversation Telugu. Read here off the letters the caller's words came in.

English is moved to by `turn_checks.english_run`: Telugu and Hindi often reach us in English
letters, so letters alone say nothing of it.
"""

from __future__ import annotations

from collections.abc import Sequence
from functools import cache
from typing import Final

from whyb_shared import turn_checks as checks
from whyb_shared.devanagari import one_spelling
from whyb_shared.languages import LANGUAGES
from whyb_shared.letters import LATIN, script_for, script_of

#: Sentences running in another language that move the call to it, and the words that make one full.
SWITCH_SENTENCES: Final = checks.ENGLISH_SWITCH_LINES
FULL_SENTENCE_WORDS: Final = checks.MIN_COUNTED_WORDS


def base_of(tag: str) -> str:
    return tag.split("-")[0].lower()


@cache
def _names(tag: str) -> tuple[str, ...]:
    for row in LANGUAGES.values():
        if base_of(row.bcp47) == base_of(tag):
            # "English (India)" is called English.
            names = (row.english_name.split("(")[0].strip(), row.endonym, *row.also_called)
            return tuple(dict.fromkeys(one_spelling(name).casefold() for name in names))
    return ()


def name_of(tag: str) -> str:
    """The language's English name, for a line the model reads; the tag when we do not know it."""
    return next(iter(_names(tag)), tag).title()


def asks_for_language(said: str, tags: Sequence[str]) -> str | None:
    """The one of `tags` the caller asks for or says they speak: a clause that names it, in any
    letters, and turns nothing down."""
    for sentence in checks.sentences(said):
        for part in checks._CHOICE_CLAUSE.split(sentence):
            if checks._NOT_THAT.search(part) or checks._EN_NEGATION.search(part):
                continue
            for tag in tags:
                if script_for(tag) == LATIN:
                    if checks.asks_for_english(part):
                        return tag
                elif any(word.startswith(_names(tag)) for word in checks._words(part)):
                    # Endings are joined on ("Telugulo").
                    return tag
    return None


def language_heard(said: str, language: str, tags: Sequence[str]) -> str:
    """The one of `tags` whose letters `said` is in; `language` where that cannot be told."""
    script = script_of(said)
    if script in ("", LATIN, script_for(language)):
        return language
    return next((tag for tag in tags if script_for(tag) == script), language)


def call_languages(caller_lines: Sequence[str], own: str, others: Sequence[str]) -> tuple[str, ...]:
    """The language the call is in after `caller_lines`, oldest first. `own` is the agent's, which
    it opened in, and `others` what else it speaks.

    Two of them while the first was only named, in the words of the second: "I want a Hindi class"
    names Hindi as "speak Hindi" does, and only what they say next tells the two apart. One full
    sentence of the second's own ends it, as any word of the first's does."""
    tags = list(dict.fromkeys((own, *others)))
    speaks, before, towards, run = own, "", "", 0
    if len(tags) == 1:
        return (own,)
    for line in caller_lines:
        asked = asks_for_language(line, tags)
        if asked is not None:
            if script_of(line) == script_for(asked):
                before = ""
            elif asked != speaks:
                before = speaks
            speaks, towards, run = asked, "", 0
            continue
        for sentence in checks.sentences(line):
            heard = language_heard(sentence, speaks, tags)
            if heard == speaks:
                if script_of(sentence) not in ("", LATIN):
                    before, towards, run = "", "", 0
                continue
            if len(checks._words(sentence)) < FULL_SENTENCE_WORDS:
                continue
            run = run + 1 if heard == towards else 1
            towards = heard
            if run >= SWITCH_SENTENCES or heard == before:
                speaks, before, towards, run = heard, "", "", 0
    return (speaks, before) if before else (speaks,)


def call_language(caller_lines: Sequence[str], own: str, others: Sequence[str]) -> str:
    """The likelier of `call_languages`."""
    return call_languages(caller_lines, own, others)[0]


def in_another_language(text: str, language: str) -> bool:
    """`text` is in the letters of another Indian language than `language`. English letters are not
    another language: every one of these is spoken with English words."""
    script, own = script_of(text), script_for(language)
    return LATIN not in (script, own) and script not in ("", own)


__all__ = [
    "FULL_SENTENCE_WORDS",
    "SWITCH_SENTENCES",
    "asks_for_language",
    "base_of",
    "call_language",
    "call_languages",
    "in_another_language",
    "language_heard",
    "name_of",
]
