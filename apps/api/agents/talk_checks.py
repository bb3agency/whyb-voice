"""What a step that only talks must be: this step's one short question, then a stop.

The founder's example of the whole rule (2 Jan 2027) is a word or two of reaction, the next
question, then silence. The test call that day broke it with lines the script itself held: a turn
that only said an answer was noted, a visit "fixed" and "confirmed" by an agent with no calendar,
two example times taken as the only ones, and one question asked in two steps.

Each check is of meaning, stated in English to the writer for any call language. The words some
of them listen for are data (`call_words.json`: an English entry, and one for the call languages
that have a list); a language with none is still held to the rule by what needs no words: the
question mark, the script's English instructions, and two steps whose questions share their words.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Sequence
from itertools import combinations
from typing import Final

from whyb_shared.call_script import CallScript, ConversationStage, guides, stage_steps, talk_points
from whyb_shared.call_words import Live, LivePattern, extend, say, words
from whyb_shared.turn_checks import adds_nothing

from apps.api.agents.screen_steps import has_them_act
from apps.api.agents.script_lint import LintContext, instruction_fields, scenario_lines
from apps.api.agents.turn_checks import (
    asks_question,
    content_words,
    is_question,
    sentences,
)


def _both(name: str) -> LivePattern:
    """A pattern in English and in the call languages that have words for it."""
    key = f"talk_checks.{name}"
    return LivePattern(lambda: extend(say(f"{key}.english"), key), re.IGNORECASE)


_BOOKED: Final = _both("_BOOKED")
_NOT_A_TIME: Final = _both("_NOT_A_TIME")
_NOT_YET: Final = _both("_NOT_YET")
_TIME_REFUSED: Final = _both("_TIME_REFUSED")
_SAYS_A_TIME: Final = _both("_SAYS_A_TIME")
_TIME_LIMITS: Final = _both("_TIME_LIMITS")
_SETTLES_A_TIME: Final = LivePattern(
    lambda: say("talk_checks._SETTLES_A_TIME"), re.IGNORECASE | re.DOTALL
)
_BOOKED_NAME: Final = LivePattern(lambda: say("talk_checks._BOOKED_NAME"), re.IGNORECASE)
_SAID_OF_OTHERS: Final = LivePattern(lambda: say("talk_checks._SAID_OF_OTHERS"), re.IGNORECASE)
_ASKS: Final = LivePattern(lambda: say("script_shape._ASK_VERB"), re.IGNORECASE)

ONE_QUESTION: Final = "say this step's one short question and stop"


def settles_a_time(text: str) -> bool:
    """Whether a step, by its English words, agrees a day or time with the person."""
    return _SETTLES_A_TIME.search(text) is not None


def times_limited(text: str) -> bool:
    """Whether `text` gives hours a day or time must fall in, not times offered as examples."""
    return _TIME_LIMITS.search(text) is not None


def only_talks(stage: ConversationStage) -> bool:
    """Whether the person does nothing themselves in `stage`."""
    if stage.procedure and not talk_points(stage):
        return False
    said = f"{stage.name}. {stage.instruction}"
    return not (guides(said) or has_them_act(said))


def _turns(script: CallScript) -> list[tuple[int, str, str]]:
    """(stage, path, line) of every example turn of a step that only talks, the close apart."""
    last = len(script.stages) - 1
    return [
        (i, f"stages.{i}.examples.{tag}.turns.{j}", turn)
        for i, stage in enumerate(script.stages)
        if i != last and only_talks(stage)
        for tag, said in stage.examples.items()
        for j, turn in enumerate(said.turns)
    ]


def _has_a_question(stage: ConversationStage) -> bool:
    return bool(stage.collect) or _ASKS.search(stage.instruction) is not None


def questionless_turn_problems(script: CallScript) -> list[str]:
    """A turn of a talking step that asks nothing, in a step that is there to ask: on its own
    the agent says it, stops, and the person waits for the question ("let us plan a visit").
    Read by the question mark or the language's question words, so in any language."""
    return [
        f"{path}: asks nothing, so the person does not know what to answer; {ONE_QUESTION}."
        for i, path, turn in _turns(script)
        if _has_a_question(script.stages[i]) and not asks_question(turn)
    ]


def noted_line_problems(script: CallScript) -> list[str]:
    """A line that only praises an answer or says it is noted: what the call itself never says
    (`turn_checks.adds_nothing`, the one list of such words)."""
    return [
        f"{path}: praises or notes their answer, which says nothing to them; {ONE_QUESTION}."
        for path, line in scenario_lines(script)
        if any(adds_nothing(s) for s in sentences(line))
    ]


def _claims_booked(text: str) -> bool:
    return any(
        _BOOKED.search(s)
        and not is_question(s)
        and not _NOT_YET.search(s)
        and not _NOT_A_TIME.search(s)
        for s in sentences(text)
    )


def true_outcome(outcome: str, books: bool | None) -> str:
    """`outcome`, a step's, as it can be true of this agent: one with no action that books
    (`books` False) is never told to reach "It is booked", which nothing on the call can make so;
    it is there to get the day and the time. None: what it can do is not known."""
    if books is not False or not _claims_booked(outcome):
        return outcome
    return say("talk_checks.TIME_GIVEN")


def true_name(name: str, does: str, books: bool | None) -> str:
    """A step's `name`, as `true_outcome`: "Visit confirmed" on an agent that books nothing is
    the step that asks the day and time."""
    about = f"{name}. {does}"
    if books is not False or _NOT_A_TIME.search(about) or not settles_a_time(about):
        return name
    return say("talk_checks.TIME_STEP") if _BOOKED_NAME.search(name) else name


def ending_claims_booked(said: str) -> bool:
    """Whether the name or meaning of a way a call can end says something is booked or confirmed
    by this call. Not one the call left open ("not confirmed"), nor what the person says of a
    booking made before or with somebody else."""
    if _NOT_YET.search(said) or _SAID_OF_OTHERS.search(said):
        return False
    return _BOOKED_NAME.search(said) is not None or _BOOKED.search(said) is not None


def true_ending(label: str) -> str:
    """An ending's name as what the caller agreed to: "Confirmed site visit" is "Site visit
    agreed"; "" when it names nothing besides."""
    what = " ".join(_BOOKED_NAME.sub(" ", label).split()).strip(" -:,")
    if not what or not content_words(what):
        return ""
    return say("talk_checks.ENDING_AGREED").format(what=what[:1].upper() + what[1:])


def _no_calendar(context: LintContext) -> bool:
    return context.manifest is not None and not context.manifest.booking_tool


def booked_claim_problems(script: CallScript, context: LintContext) -> list[str]:
    """A line, push-back answer, instruction or ending that says a day or time is booked, fixed
    or confirmed, on an agent with no calendar action: nobody has booked it."""
    if not _no_calendar(context):
        return []
    fields = dict(
        (
            *scenario_lines(script),
            *instruction_fields(script),
            *(
                (f"step_outcomes.{i}.outcome", o.outcome)
                for i, o in enumerate(script.step_outcomes)
            ),
        )
    )
    return [
        f"{path}: says a time is booked or confirmed, and this agent has no calendar; say only "
        "that the team will confirm it."
        for path, text in fields.items()
        if not path.endswith((".when", ".wait_for")) and _claims_booked(text)
    ]


def refused_time_problems(script: CallScript, context: LintContext) -> list[str]:
    """A line or instruction that refuses a day or time, or offers only some, where the agent
    has no calendar and nothing the owner gave is opening hours: the times they typed are
    examples."""
    if not _no_calendar(context) or times_limited(f"{context.facts}\n{context.owner_text}"):
        return []
    fields = dict((*scenario_lines(script), *instruction_fields(script)))
    return [
        f"{path}: refuses a day or time nobody ruled out; the times the owner gave are "
        "examples, so take the one the person says."
        for path, text in fields.items()
        if settles_a_time(_step_words(script, path))
        and any(_TIME_REFUSED.search(s) and _SAYS_A_TIME.search(s) for s in sentences(text))
    ]


def _step_words(script: CallScript, path: str) -> str:
    parts = path.split(".")
    if parts[0] != "stages":
        return ""
    stage = script.stages[int(parts[1])]
    return f"{stage.name}. {stage.instruction} {' '.join(stage.collect)}"


# --- one question, one step ----------------------------------------------------------------

#: The meaningful words two questions share before they are one: most of the shorter one's. High
#: enough that "when will you come" and "when will you buy" stay two in a language whose small
#: words no list names.
_SAME_SHARE: Final = 0.75
_ASK_CLAUSE: Final = re.compile(r"[,;]|\band\b|\bthen\b", re.IGNORECASE)


def _same(a: Collection[str], b: Collection[str]) -> bool:
    small = min(len(a), len(b))
    return small >= 2 and len(set(a) & set(b)) / small >= _SAME_SHARE


def _asked_in_words(stage: ConversationStage) -> list[set[str]]:
    """What the English instruction asks, a clause each, without its asking verb."""
    out = []
    for sentence in sentences(stage.instruction):
        if not _ASKS.search(sentence):
            continue
        for clause in _ASK_CLAUSE.split(sentence):
            if asked := content_words(_ASKS.sub(" ", clause)):
                out.append(asked)
    return out


def _asked_in_turns(stage: ConversationStage) -> dict[str, list[tuple[str, set[str]]]]:
    return {
        tag: [
            (f"examples.{tag}.turns.{j}", content_words(s))
            for j, turn in enumerate(said.turns)
            for s in sentences(turn)
            if is_question(s)
        ]
        for tag, said in stage.examples.items()
    }


#: Letters two forms of one English word share ("buy", "buying").
_STEM: Final = 3
_SMALL_WORDS: Final = Live(lambda: frozenset(words("owner_plan_shapes._DETAIL_STOP")))


def _its_own(stage: ConversationStage, shared: set[str]) -> bool:
    """Whether the shared question is the one `stage` is there for: it names it, or notes it."""
    small = _SMALL_WORDS()
    named = content_words(f"{stage.name} {' '.join(stage.collect)}") - small
    return bool({w[:_STEM] for w in named} & {w[:_STEM] for w in shared - small})


def repeated_question_problems(script: CallScript) -> list[str]:
    """A question two steps ask, flagged once, on the step it is not the business of: the one
    that asks something else besides, else the later. Two scenarios of one step are two
    callers' paths, and a side step is reached by some callers alone, so neither is read."""
    steps = stage_steps(script.stages)
    alone = {s for s in steps if steps.count(s) == 1}
    found: list[str] = []
    for i, j in combinations(range(len(script.stages)), 2):
        if steps[i] not in alone or steps[j] not in alone:
            continue
        a, b = script.stages[i], script.stages[j]
        asks_a, asks_b = _asked_in_words(a), _asked_in_words(b)
        pair = next(((x, y) for x in asks_a for y in asks_b if _same(x, y)), None)
        if pair is not None:
            shared = pair[0] & pair[1]
            if _its_own(a, shared) != _its_own(b, shared):
                wrong = j if _its_own(a, shared) else i
            else:
                wrong = i if len(asks_a) > len(asks_b) else j
            found.append(_twice(script, wrong, j if wrong == i else i, "instruction"))
            continue
        found += _turns_twice(script, i, j)
    return found


def _turns_twice(script: CallScript, i: int, j: int) -> list[str]:
    asked_a, asked_b = _asked_in_turns(script.stages[i]), _asked_in_turns(script.stages[j])
    for tag in asked_a.keys() & asked_b.keys():
        for path_a, x in asked_a[tag]:
            for path_b, y in asked_b[tag]:
                if not _same(x, y):
                    continue
                # The step whose other turns ask something else keeps those and loses this one.
                strays = sum(not _same(x, z) for _p, z in asked_a[tag]) > sum(
                    not _same(y, z) for _p, z in asked_b[tag]
                )
                return [_twice(script, i, j, path_a) if strays else _twice(script, j, i, path_b)]
    return []


def _twice(script: CallScript, wrong: int, right: int, field: str) -> str:
    return (
        f'stages.{wrong}.{field}: asks what step "{script.stages[right].name.strip()}" asks; '
        "leave it to that step and ask only this step's own question."
    )


def talk_problems(script: CallScript, context: LintContext) -> dict[str, list[str]]:
    """What every check here finds, by its name, for the script writer."""
    if script.raw_override is not None:
        return {}
    return {
        "no_question": questionless_turn_problems(script),
        "noted_line": noted_line_problems(script),
        "booked_claim": booked_claim_problems(script, context),
        "refused_time": refused_time_problems(script, context),
        "repeated_question": repeated_question_problems(script),
    }


__all__: Sequence[str] = [
    "booked_claim_problems",
    "ending_claims_booked",
    "noted_line_problems",
    "only_talks",
    "questionless_turn_problems",
    "refused_time_problems",
    "repeated_question_problems",
    "settles_a_time",
    "talk_problems",
    "times_limited",
    "true_ending",
    "true_name",
    "true_outcome",
]
