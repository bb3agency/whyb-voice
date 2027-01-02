"""A question a caller asks is answered, or the script does not pretend to answer it.

Two drafts of 2 Jan 2027 held answers that asked the step's question again ("which courses are
there?" answered with "which course do you want?"), a bare "I don't know", and a promise to ring at
another time that the account could not keep. All three were found, and left in with a note. Here
they go by code: what stands beside them stays, and a question left with no answer is handed back,
so that its honest one is written (`workers/honest_answers`).

Only a question's answer is held to this. "They are busy" is met with a question, rightly.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Final

from whyb_shared.call_script import CallScript, StepExamples
from whyb_shared.call_words import LivePattern, say
from whyb_shared.spoken_guard import in_own_letters
from whyb_shared.spoken_marks import INDIC_LETTER
from whyb_shared.spoken_moves import unbacked_promise
from whyb_shared.turn_checks import content_words, is_question, sentences

from apps.api.agents.script_lint import CapabilityManifest
from apps.api.agents.turn_checks import asks_question

_DONT_KNOW: Final = LivePattern(
    lambda: (
        rf"(?<!\w)(?:{say('detection.dont_know.english')}|{say('detection.dont_know')}"
        rf"|{say('answers_first._DONT_KNOW')})(?!\w)"
    ),
    re.IGNORECASE,
)


#: What may stand beside it and still say nothing of what is not known.
_BESIDE: Final = LivePattern(
    lambda: rf"(?<!\w)(?:{say('answers_first._BESIDE')})(?!\w)", re.IGNORECASE
)


def only_does_not_know(line: str) -> bool:
    """A line that says it does not know and not what: the person hears that nobody can help."""
    if _DONT_KNOW.search(line) is None:
        return False
    return not content_words(_BESIDE.sub(" ", _DONT_KNOW.sub(" ", line)))


def answer_in(line: str) -> str:
    """What of `line` answers, without what it goes on to ask; "" where nothing of it does."""
    told = " ".join(s for s in sentences(line) if not is_question(s)).strip()
    return "" if only_does_not_know(told) else told


def answered_or_out(script: CallScript, theirs: str) -> tuple[CallScript, list[str]]:
    """`script` with each answer to a question saying only the answer, and the questions that had
    none, taken out. `theirs`: the owner's own words, which are never cut."""
    lost: list[str] = []

    def kept(question: str, line: str) -> str:
        if line in theirs:
            return line
        if not (answer := answer_in(line)):
            lost.append(question)
        return answer

    objections = [
        o.model_copy(update={"response": line})
        for o in script.objections
        if (
            line := kept(o.objection, o.response)
            if o.objection.rstrip().endswith("?") or asks_question(o.objection)
            else o.response
        )
    ]
    stages = [
        s.model_copy(
            update={
                "qa": [
                    q.model_copy(
                        update={
                            "answer": line,
                            "translations": {
                                tag: t.model_copy(update={"answer": answer_in(t.answer)})
                                for tag, t in q.translations.items()
                            },
                        }
                    )
                    for q in s.qa
                    if (line := kept(q.question, q.answer))
                ]
            }
        )
        for s in script.stages
    ]
    return script.model_copy(update={"objections": objections, "stages": stages}), lost


def without_promises(script: CallScript, can: CapabilityManifest | None, theirs: str) -> CallScript:
    """`script` without each sentence that promises what this agent cannot do. An answer with
    nothing else to say goes; a step keeps its last turn, which its owner is asked about."""
    if can is None:
        return script

    def rest(line: str) -> str:
        if not line or line in theirs or unbacked_promise(line, can) is None:
            return line
        return " ".join(s for s in sentences(line) if unbacked_promise(s, can) is None).strip()

    return script.model_copy(
        update={
            "objections": [
                o.model_copy(update={"response": line})
                for o in script.objections
                if (line := rest(o.response))
            ],
            "stages": [
                s.model_copy(
                    update={
                        "examples": {t: _lines(ex, rest) for t, ex in s.examples.items()},
                        "qa": [
                            q.model_copy(update={"answer": line})
                            for q in s.qa
                            if (line := rest(q.answer))
                        ],
                    }
                )
                for s in script.stages
            ],
        }
    )


def in_their_language(script: CallScript, main: str, theirs: str) -> CallScript:
    """`script` without the lines filed under a language they are not in: a caller's question in
    Hindi stood among a Telugu step's (2 Jan 2027). A question may be in the call's language or in
    English, as it is kept; a push-back is answered in the call's own, and each language's example
    lines are in that one's letters. A step keeps one turn."""
    spoken = not main.casefold().startswith("en")

    def fits(line: str, tag: str) -> bool:
        return line in theirs or tag.casefold().startswith("en") or in_own_letters(line, tag)

    def asked(question: str) -> bool:
        return not INDIC_LETTER.search(question) or fits(question, main)

    def lines(tag: str, said: StepExamples) -> StepExamples:
        turns = [t for t in said.turns if fits(t, tag)]
        spare = {
            part: line if not line or fits(line, tag) else ""
            for part in ("confused", "stuck", "busy")
            for line in [getattr(said, part)]
        }
        return said.model_copy(update={"turns": turns or said.turns[:1], **spare})

    return script.model_copy(
        update={
            "objections": [o for o in script.objections if not spoken or fits(o.response, main)],
            "stages": [
                s.model_copy(
                    update={
                        "examples": {t: lines(t, ex) for t, ex in s.examples.items()},
                        "qa": [q for q in s.qa if q.question in theirs or asked(q.question)],
                    }
                )
                for s in script.stages
            ],
        }
    )


def _lines(said: StepExamples, rest: Callable[[str], str]) -> StepExamples:
    turns = [line for turn in said.turns if (line := rest(turn))]
    return said.model_copy(
        update={
            "turns": turns or said.turns[:1],
            **{part: rest(getattr(said, part)) for part in ("confused", "stuck", "busy")},
        }
    )


__all__ = [
    "answer_in",
    "answered_or_out",
    "in_their_language",
    "only_does_not_know",
    "without_promises",
]
