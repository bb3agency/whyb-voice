"""Whether a step of a call has the person do something on their own screen.

Read from what the person is asked to DO, a sentence at a time, never from a word alone. "People
who asked on our website", "send the link after the call" and "there is no app, never mention a
button" all name a screen and ask for nothing on it; read by their words, they had a sales call
written as a guide to an app ("tap the field on the screen"). A sentence counts only when it
guides the person through an act on a screen, asks them to do one, or gives one as an
instruction. What is said of somebody else, of what is over, of what we send or of what not to do
is taken out of the sentence first.

The words are the founder's (`call_words.json`); what makes a sentence an instruction is here.
"""

from __future__ import annotations

import re
from typing import Final

from whyb_shared.call_words import LivePattern, say
from whyb_shared.spoken_moves import names_caller_action

from apps.api.agents.turn_checks import content_words

_SENTENCE: Final = re.compile(r"[.!?;\n\N{DEVANAGARI DANDA}]+")
#: Where one clause ends; an instruction may open any of them.
_CLAUSE: Final = re.compile(r"[,:()\N{EN DASH}\N{EM DASH}]|\b(?:and|or|then)\b", re.IGNORECASE)


def _entry(name: str) -> str:
    return say(f"screen_steps.{name}")


def _act() -> str:
    """An act that is always on a screen ("tap", "install"), or one that is when the clause names
    something on it ("open the link")."""
    return (
        rf"(?:(?:{_entry('_ACTS')})\b(?!\s+(?:{_entry('_SENT_THINGS')})\b)"
        rf"|(?:{_entry('_ACTS_ON')})\b[^,:;]*?\b(?:{_entry('_THINGS')})\b)"
    )


#: What a sentence says beside its instruction, each to the end of its clause, to the word that
#: starts guiding ("if they have not installed it help them install it") or to the act it leads
#: to ("farmers who never opened the app to add it to the home screen"). What not to do runs to
#: the end of its clause whatever it names.
_ASIDE: Final = LivePattern(
    lambda: (
        rf"\b(?:{_entry('_NOT')})\b(?:(?!\b(?:{_entry('_GUIDES')})\b)[^,:;])*"
        rf"|\b(?:{_entry('_ASIDE')})\b"
        rf"(?:(?!\b(?:{_entry('_GUIDES')})\b|\bto\s+{_act()})[^,:;])*"
        rf"|\b(?:{_entry('_ORIGIN')})\b"
    ),
    re.IGNORECASE,
)


_GIVEN: Final = LivePattern(
    lambda: rf"^\W*(?:(?:\d+|{_entry('_LEAD_IN')})\W+)*{_act()}", re.IGNORECASE
)


def _between(most: int) -> str:
    """The words between the guiding and the act: never something we send ("ask their need and
    send the download link")."""
    return rf"(?:(?!\b(?:{_entry('_WE_SEND')})\b)[^:;]){{0,{most}}}?"


_GUIDED: Final = LivePattern(
    lambda: (
        rf"\b(?:{_entry('_GUIDES')})\b{_between(90)}"
        rf"(?:\b{_act()}|\b(?:{_entry('_WITH')})\s+(?:\w+\s+){{0,2}}(?:{_entry('_THINGS')})\b)"
        rf"|\b(?:{_entry('_ASKS_THEM')})\b{_between(50)}\bto\s+(?:\w+\s+){{0,2}}?{_act()}"
        rf"|\b(?:{_entry('_HAS_THEM')})\s+(?:the\s+)?\w+\s+{_act()}"
    ),
    re.IGNORECASE,
)
#: An English act in a sentence written in a call language, with that language's words for having
#: the person do it.
_ACT_NAMED: Final = LivePattern(lambda: rf"\b(?:{_entry('_ACTS')})\b", re.IGNORECASE)
_HAS_THEM_DO_IT: Final = LivePattern(lambda: _entry("_HAS_THEM_DO_IT"), re.IGNORECASE)
#: An act in a call language that somebody has done already ("who downloaded it").
_DONE_ALREADY: Final = LivePattern(lambda: _entry("_DONE_ALREADY"), re.IGNORECASE)


def _sentence_acts(sentence: str) -> bool:
    if _ACT_NAMED.search(sentence) and _HAS_THEM_DO_IT.search(sentence):
        return True
    if not sentence.isascii() and names_caller_action(_DONE_ALREADY.sub(" ", sentence)):
        return True
    said = _ASIDE.sub(" ", sentence)
    return bool(_GUIDED.search(said)) or any(_GIVEN.search(c) for c in _CLAUSE.split(said))


#: In a call that walks them through a screen, any other sentence that has them do something, or
#: names something on a screen, is part of the same walk ("have them upload a photo").
_GOES_ON: Final = LivePattern(
    lambda: rf"\b(?:{_entry('_GUIDES')}|{_entry('_HAS_THEM')}|{_entry('_THINGS')})\b",
    re.IGNORECASE,
)


def has_them_act(text: str) -> bool:
    """Whether `text` has the person do something on their own screen during the call."""
    return any(_sentence_acts(s) for s in _SENTENCE.split(text) if s.strip())


#: Letters two forms of one word share ("install", "installed").
_STEM: Final = 5


def _stems(text: str) -> set[str]:
    return {w[:_STEM] for w in content_words(text) if not w.isdigit()}


def on_screen(step: str, call: str) -> bool:
    """Whether a step is done on the person's screen: its own words have them act there, or the
    call walks them through something and nothing says this step is another part of it.

    `call`: what the calls are for and what the owner asked, read a sentence at a time. A step
    about the call's other sentences alone ("book a visit" of "help them sign in to the portal.
    Then book a visit.") is talk; one about neither stays part of the walk-through, whose steps
    often name no screen ("choose the language")."""
    if has_them_act(step):
        return True
    if not has_them_act(call):
        return False
    walks: list[set[str]] = []
    talks: list[set[str]] = []
    for sentence in _SENTENCE.split(call):
        goes_on = _GOES_ON.search(_ASIDE.sub(" ", sentence)) is not None
        (walks if goes_on or _sentence_acts(sentence) else talks).append(_stems(sentence))
    own = _stems(step)
    return any(own & words for words in walks) or not any(own & words for words in talks)


__all__ = ["has_them_act", "on_screen"]
