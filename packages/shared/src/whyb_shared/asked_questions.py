"""How often one question has been put on a call, and whether it may be put again.

A question passed over is let be: the caller leads, and an agent that puts it a third time is heard
as pushing. An offer is let be sooner: answered with a question, a doubt or a no, it is not made
again in any words. One implementation for the call loop, which stops it before it is heard, for
the check that counts it after a call, and for what we measure.

A question the caller spoke over counts: they heard it begin. Its line then ends in the middle of a
sentence, which is how it is told here, so a kept transcript is read as a live call is.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache
from os.path import commonprefix
from typing import Final, Literal

from whyb_shared import call_words
from whyb_shared import turn_checks as checks
from whyb_shared.call_moments import is_confused, lets_go
from whyb_shared.spoken_moves import names_caller_action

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


_ASKS_DAY: Final = call_words.LivePattern(
    lambda: call_words.say("asked_questions.asks_a_day"), re.IGNORECASE
)


@lru_cache(maxsize=4096)
def _wants_when(question: str) -> frozenset[str]:
    """The day, the time of day or both, when that is what `question` asks for. "Which day suits
    you?" and "which day can you come and see it?" share two small words and are one question."""
    day = {"day"} if _ASKS_DAY.search(question) else set()
    return frozenset(day | ({"time"} if checks.asks_clock_time(question) else set()))


def same_question(a: str, b: str, *, cut: bool = False) -> bool:
    """`a` and `b` ask one thing. `cut`: one is only the beginning of what was being asked."""
    first, second = _words(a), _words(b)
    if cut:
        both = min(len(first), len(second))
        return both >= _CUT_WORDS and first[:both] == second[:both]
    if checks.same_reply(a, b) or _wants_when(a) & _wants_when(b):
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


#: "Would you like to know more?" in the agent's own lines, by its words (`call_words.json`). Beside
#: `turn_checks._ASKS_TO_TELL`, whose words ask it of a subject.
_MORE: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("asked_questions.more.english"), "asked_questions.more"
    ),
    re.IGNORECASE,
)


def asks_if_more(sentence: str) -> bool:
    """A question whether to tell them something, whatever it names: "would you like to know about
    our service?" and "...about one of our services?" are one question to whoever is asked.
    "Anything else?" is another (`turn_checks.offers_more`): it closes a call."""
    return (
        checks.is_question(sentence)
        and not checks.offers_more(sentence)
        and bool(_MORE.search(sentence) or checks._ASKS_TO_TELL.search(sentence))
    )


def asked_if_more(agent_lines: Sequence[str]) -> bool:
    return any(asks_if_more(part) for line in agent_lines for part, _ in _questions(line))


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
    their answer needs it. Behind an answer it is only the agent going back to its own business,
    and so is one left alone because the answer before it was taken out: "don't you know the
    rate?" was met with "which day suits you?" and nothing more (2 Jan 2027)."""
    if found or not counts(question, steps) or checks.gives_action(" ".join(agent_lines[-1:])):
        # Behind something they were given to do, "what do you see?" is how the step is checked.
        return True
    if asks_if_more(question) and asked_if_more(agent_lines):
        # They have said that they do, or that they do not: to ask again in other words, as on the
        # call of 30 Dec 2026, five times over, tells them nothing.
        return False
    times = times_asked(question, agent_lines, cut=cut)
    if times < MOST_ASKED:
        return True
    if _back_to_it(said, question) or checks.asks_to_repeat(said):
        return True
    if checks.asks_question(said):
        return alone and times == MOST_ASKED
    return checks._asks_or_requests(said)


#: An offer is as often a statement ("if you need help, tell me") as a question, so its words are
#: listed (`call_words.json`) and its mark is not asked for.
_OFFERS: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("asked_questions.offers.english"), "asked_questions.offers"
    ),
    re.IGNORECASE,
)


@lru_cache(maxsize=4096)
def _offered(sentence: str) -> frozenset[str]:
    """What `sentence` offers to do, by the names in it; empty when it offers nothing. "How can I
    help you?" and "anything else?" offer no one thing, and one with a figure in it is a time or a
    price being agreed."""
    if (
        not _OFFERS.search(sentence)
        or checks._asks_wh(sentence)
        or checks.offers_more(sentence)
        or any(ch.isdigit() for ch in sentence)
        or checks._number_values(sentence)
    ):
        return frozenset()
    return frozenset(checks._word_keys(sentence))


def _passes_over(said: str) -> bool:
    """`said` answers an offer with something else. "How do I install it?" takes one up."""
    if checks.asks_question(said):
        return not names_caller_action(said)
    return is_confused(said) or lets_go(said) or bool(checks._CALLER_NOT.search(said))


def offers_passed_over(lines: Sequence[tuple[Speaker, str]]) -> list[str]:
    """The offers of a call so far that the caller did not take up, oldest first. Whatever they say
    that is no question, doubt or no may be a yes, and lets every offer be made again."""
    waiting: list[str] = []
    passed: list[str] = []
    for speaker, text in lines:
        if speaker == "agent":
            waiting += [part for part in checks.sentences(text) if _offered(part)]
        elif speaker == "caller" and text.strip():
            if _passes_over(text):
                passed += waiting
            else:
                passed.clear()
            waiting = []
    return passed


def presses(sentence: str, passed_over: Sequence[str]) -> bool:
    """`sentence` makes one of the offers `passed_over` again, in whatever words."""
    names = _offered(sentence)
    return any(checks._share(set(names), _offered(offer)) for offer in passed_over)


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
    """Every question of a whole call that `may_ask` would not have let through, and every offer
    made again after it was passed over, in order."""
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
            if not any(checks._gives_step(line, step) for line in agent[-1:] for step in steps):
                passed = offers_passed_over(lines[:at])
                out += [
                    PutAgain(part, 1 + sum(presses(part, [offer]) for offer in passed), at)
                    for part in checks.sentences(text)
                    if presses(part, passed) and not any(p.question == part for p in out)
                ]
            agent.append(text)
    return out


__all__ = [
    "MOST_ASKED",
    "PutAgain",
    "answers_one_of",
    "asked_if_more",
    "asked_too_often",
    "asks_if_more",
    "counts",
    "may_ask",
    "offers_passed_over",
    "presses",
    "same_question",
    "times_asked",
]
