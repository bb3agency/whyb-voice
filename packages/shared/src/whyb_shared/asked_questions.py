"""How often one question has been put on a call, and whether it may be put again.

A question passed over is let be: the caller leads, and an agent that puts it a third time is heard
as pushing. One implementation for the call loop, which stops it before it is heard, for the check
that counts it after a call, and for what we measure.

A question the caller spoke over counts: they heard it begin. Its line then ends in the middle of a
sentence, which is how it is told here, so a kept transcript is read as a live call is.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache
from os.path import commonprefix
from typing import Final, Literal

from whyb_shared import turn_checks as checks

#: A question may be put so many times on a call, whatever the caller says.
MOST_ASKED: Final = 2
#: The first words of a question that was cut off, from how many on they tell which one it was.
_CUT_WORDS: Final = 3
#: Two questions ask one thing when the other has this share of the shorter one's meaningful words.
_SAME_SHARE: Final = 0.6
#: Two forms of one word begin with so many of the same letters.
_STEM: Final = 4
#: One word with an ending is told by so many of its consonants; fewer are in any verb.
_SOUNDS: Final = 4
_ENDS: Final = (".", "?", "!", "\N{DEVANAGARI DANDA}", "\N{FULLWIDTH QUESTION MARK}")

Speaker = Literal["agent", "caller", "tool"]


@lru_cache(maxsize=4096)
def _words(sentence: str) -> tuple[str, ...]:
    return tuple(checks._words(sentence))


@lru_cache(maxsize=4096)
def _meaning(sentence: str) -> frozenset[str]:
    return frozenset(checks.content_words(sentence))


@lru_cache(maxsize=2048)
def _questions(line: str) -> tuple[tuple[str, bool], ...]:
    """The questions of one line of the agent's, and whether each was cut off."""
    parts = checks.sentences(line)
    found = [(part, False) for part in parts if checks.is_question(part)]
    last = parts[-1].rstrip() if parts else ""
    if last and not last.endswith(_ENDS) and len(_words(last)) >= _CUT_WORDS:
        found.append((last, True))
    return tuple(found)


def same_question(a: str, b: str, *, cut: bool = False) -> bool:
    """`a` and `b` ask one thing. `cut`: one is only the beginning of what was being asked."""
    first, second = _words(a), _words(b)
    if cut:
        both = min(len(first), len(second))
        return both >= _CUT_WORDS and first[:both] == second[:both]
    if checks.same_reply(a, b):
        return True
    left, right = _meaning(a), _meaning(b)
    if min(len(left), len(right)) < 2:
        return False
    mine, theirs = left - right, right - left
    if len(mine) == len(theirs) == 1 and len(commonprefix([*mine, *theirs])) < _STEM:
        # "Which day suits you?" and "which time suits you?" differ in the one word that matters;
        # one word in two forms does not count as a difference.
        return False
    return len(left & right) / min(len(left), len(right)) >= _SAME_SHARE


def _back_to_it(said: str, question: str) -> bool:
    """The caller's words name something the question does, in whichever letters."""
    return any(
        a == b or (min(len(a), len(b)) >= _SOUNDS and checks.sounds_alike(a, b))
        for a in checks._word_keys(said)
        for b in checks._word_keys(question)
    )


def answers_one_of(said: str, line: str) -> bool:
    """`said` may be an answer: it names something a question of `line` does. One word in common is
    enough, because an answer taken for anything else would be met with silence."""
    return any(
        _back_to_it(said, question) or _meaning(said) & _meaning(question)
        for question, _ in _questions(line)
    )


def counts(question: str, steps: Sequence[str] = ()) -> bool:
    """Something to do put politely ("will you open it?") is one of the script's ordered `steps`,
    and a figure said back is a check of what was heard: neither is a question let be."""
    return not (
        any(checks._gives_step(question, step) for step in steps)
        or checks.offers_more(question)
        or any(ch.isdigit() for ch in question)
        or checks._number_values(question)
    )


def times_asked(question: str, agent_lines: Sequence[str], *, cut: bool = False) -> int:
    """In how many of the agent's lines `question` was put, cut off or whole. `cut`: so was it."""
    return sum(
        any(same_question(question, asked, cut=cut or broke) for asked, broke in _questions(line))
        for line in agent_lines
    )


def may_ask(
    question: str,
    *,
    said: str,
    agent_lines: Sequence[str],
    alone: bool,
    found: bool = False,
    steps: Sequence[str] = (),
    cut: bool = False,
) -> bool:
    """Whether `question` may be put after `said`, the caller's last words. `agent_lines` are all
    the agent's lines so far, the opening too and oldest first. `found`: a tool has just answered,
    and the question may be about that. `steps`: the actions of the script's ordered steps,
    which are said for as long as it takes.

    Twice on a call. After that when the caller has come back to it or asks for something to be
    done, and once more when they ask something and the question is the whole reply (`alone`): then
    their answer needs it. Behind an answer it is only the agent going back to its own business."""
    if found or not counts(question, steps) or checks.gives_action(" ".join(agent_lines[-1:])):
        # Behind something they were given to do, "what do you see?" is how the step is checked.
        return True
    times = times_asked(question, agent_lines, cut=cut)
    if times < MOST_ASKED:
        return True
    if _back_to_it(said, question) or checks.asks_to_repeat(said):
        return True
    if checks.asks_question(said):
        return alone and times == MOST_ASKED
    return checks._asks_or_requests(said)


@dataclass(frozen=True, slots=True)
class PutAgain:
    """A question the agent put when it should have been let be."""

    question: str
    #: How many times it had been put by then, this one included.
    times: int
    #: Which of the lines given it is in.
    at: int


def asked_too_often(
    lines: Sequence[tuple[Speaker, str]], *, steps: Sequence[str] = ()
) -> list[PutAgain]:
    """Every question of a whole call that `may_ask` would not have let through, in order."""
    agent: list[str] = []
    out: list[PutAgain] = []
    said, found = "", False
    for at, (speaker, text) in enumerate(lines):
        if speaker == "tool":
            found = True
        elif speaker == "caller":
            said = text if at and lines[at - 1][0] != "caller" else f"{said} {text}".strip()
            found = False
        else:
            # A reaction in front of the question answers nothing.
            alone = not any(
                not checks.is_question(part) and not checks.only_reaction(part)
                for part in checks.sentences(text)
            )
            for question, cut in _questions(text):
                if not may_ask(
                    question,
                    said=said,
                    agent_lines=agent,
                    alone=alone,
                    found=found,
                    steps=steps,
                    cut=cut,
                ):
                    out.append(PutAgain(question, times_asked(question, agent, cut=cut) + 1, at))
            agent.append(text)
    return out


__all__ = [
    "MOST_ASKED",
    "PutAgain",
    "answers_one_of",
    "asked_too_often",
    "counts",
    "may_ask",
    "same_question",
    "times_asked",
]
