"""What a call's notes, summary, goal verdict and outcome say, kept true to where the call got
to against its script's steps.

The call review of 25 Nov 2026: a call that stopped on step 4 of 8 ("Where the call got to"
said so) was noted "Setup Progress: First expense recorded", "Interaction Outcome: Setup
successful" and "Campaign Goal Met: Yes", and its summary said an expense was recorded. A
prompt rule asked for the furthest step confirmed and was not followed; the step reading
overrode only a choice field it had mapped, and only after the notes were stored. So the
reading is now taken before the extraction, the extraction is asked against it, and this
module settles what comes back before anything is stored.

Two sources say a step was NOT reached:

* the after-call step reading (`workers/step_progress`), when Pip is on: a
  step judged `not_reached` beyond the furthest step reached;
* the transcript itself, whatever the consent: a step whose own words (the distinctive words
  of its scenario names, `step_terms`) the agent raised with no caller line after it was never
  confirmed (`transcript_bound`). The 25 Nov call ended on the agent asking for step 4.

What is settled against them: a status, progress or outcome detail, the notes detail, a goal
detail, the goal verdict, the business outcome, and the summary and headline. A clause that
says an unreached step happened, or that the whole job was done on a call that stopped short
(the agent's own "you have finished the setup" repeated as fact, 27 Nov 2026), is taken out
of prose (`without_unreached`) rather than the
whole sentence, so what did happen stays said. A clause that only says the step was asked
for or explained ("asked the caller to record an expense") is true and kept (`_PENDING`).

A detail the reading says is about one step (`StepProgress.details`) is decided by that step
alone, not by words: it stands when the step was reached, even on a call that stopped short
later, and a value saying it happened goes when the step was not reached.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Final

from whyb_shared.business_outcomes import BusinessOutcome
from whyb_shared.call_script import CallScript
from whyb_shared.call_words import Live, LivePattern, say, words
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionOutput, ExtractionSchemaSpec, whole_call_detail
from whyb_shared.turn_checks import says_goodbye

from apps.api.crm.review_words import (
    step_phrase,
    where_sentence,
    with_where_sentence,
    without_where,
)
from apps.api.crm.step_progress import StepProgress, progress_values, side_steps
from apps.workers.redaction import redact
from apps.workers.step_progress import step_names, steps_of

#: The core lead field a model writes free prose into ("Extra Details" on the call page).
NOTES_KEY: Final = "notes"


def _stem(word: str) -> str:
    """A crude stem, enough to make "expenses" and "expense" one word: a plural `s` off,
    then the first six letters."""
    w = word.lower()
    if w.endswith("ies") and len(w) > 4:
        w = w[:-3] + "y"
    elif w.endswith("s") and not w.endswith("ss"):
        w = w[:-1]
    return w[:6]


_WORD: Final = re.compile(r"[A-Za-z]+")
#: Words too general to say which step a sentence is about: the verbs every step uses and
#: the call's own vocabulary. Without them "the agent checked the app" would claim any step
#: named "Check ...".
_GENERAL: Final = Live(lambda: frozenset(_stem(w) for w in words("step_truth._GENERAL")))
#: A scenario named for something NOT being so ("Not registered") is a branch about an
#: absence; its words say nothing about a step being done.
_ABSENCE: Final = LivePattern(lambda: say("step_truth._ABSENCE"), re.I)
#: A clause about the step being asked for, explained or not done is true of a call that
#: never reached it.
_PENDING: Final = LivePattern(lambda: say("step_truth._PENDING"), re.I)
#: A value that says the whole job is done. `complet\w*`, not `complete\w*`: "confirmed
#: completion of all steps" kept a summary false on a call that stopped at step 9 of 11
#: (28 Nov 2026). "Working" counts only beside "now": bare, it is as often the person's own
#: day ("they are working until six") as a finished job, and a clause about that is true.
_DONE: Final = LivePattern(lambda: say("step_truth._DONE"), re.I)
#: What keeps a completion word from claiming completion in the summary's prose: a denial,
#: a wish or something still to come. Narrower than `_PENDING`, whose "guided" and
#: "explained" excuse an "asked to record" clause but also let "completed the setup with the
#: agent's guidance" stand on a call that stopped two steps short.
_NOT_DONE: Final = LivePattern(lambda: say("step_truth._NOT_DONE"), re.I)
_SENTENCE: Final = re.compile(r"(?<=[.!?])\s+")
_CLAUSE: Final = LivePattern(lambda: say("step_truth._CLAUSE"))
#: A verb that can carry a sentence, and who or what a sentence can be about. Words only: how they
#: are put together is `_rejoined`'s.
_FINITE: Final = LivePattern(lambda: say("step_truth._FINITE"), re.I)
_NAMES_SOMEBODY: Final = LivePattern(lambda: rf"\s*{say('step_truth._NAMES_SOMEBODY')}", re.I)
#: A clause that opens on one of these only says when, why or how of another.
_HANGS: Final = LivePattern(lambda: rf"\s*{say('step_truth._HANGS')}", re.I)
_DETERMINER: Final = LivePattern(lambda: rf"{say('step_truth._DETERMINER')}\s*$", re.I)
#: More words than this before a verb are not only who did it.
_SUBJECT_WORDS: Final = 4
#: The mark `extraction.clip_headline` leaves where it cut a line.
_CUT: Final = "\u2026"
_GOAL_DETAIL: Final = re.compile(r"\bgoals?\b", re.I)
_YES: Final = Live(lambda: frozenset(words("step_truth._YES")))
_NO: Final = ("no", "false", "not met", "not reached")


def _stems(text: str) -> set[str]:
    general = _GENERAL()
    return {
        stem
        for word in _WORD.findall(text)
        if len(word) >= 4 and (stem := _stem(word)) not in general
    }


def step_terms(script: CallScript) -> dict[int, frozenset[str]]:
    """Each step's distinctive words: from its scenario names, the words no other step's
    names use. A step named for an absence, or with no word of its own, has none."""
    named = {n: [s.name for s in stages] for n, stages in steps_of(script).items()}
    words = {n: set().union(*(_stems(name) for name in names)) for n, names in named.items()}
    out: dict[int, frozenset[str]] = {}
    for n, names in named.items():
        if any(_ABSENCE.search(name) for name in names):
            continue
        others = set().union(*(w for m, w in words.items() if m != n))
        own = words[n] - others
        if own:
            out[n] = frozenset(own)
    return out


def transcript_bound(
    terms: dict[int, frozenset[str]], turns: Sequence[TranscriptTurn]
) -> tuple[frozenset[int], frozenset[int]]:
    """`(possible, unconfirmed)` from the words alone. A step is possible when the caller
    named it, or the agent raised it and the caller spoke after; unconfirmed when the agent
    raised it and the caller never spoke again. A step nobody named is neither: a call in
    another script cannot be read this way, and silence is not evidence."""
    rows = [(turn.speaker, _stems(turn.text)) for turn in turns if turn.text.strip()]
    raised: dict[int, int] = {}
    named: set[int] = set()
    for i, (speaker, stems) in enumerate(rows):
        for step, own in terms.items():
            if not stems & own:
                continue
            if speaker == "caller":
                named.add(step)
            elif speaker == "agent":
                raised.setdefault(step, i)
    answered = {
        step for step, i in raised.items() if any(sp == "caller" for sp, _ in rows[i + 1 :])
    }
    possible = named | answered
    return frozenset(possible), frozenset(set(raised) - possible)


@dataclass(frozen=True, slots=True)
class StepFacts:
    names: dict[int, str]
    terms: dict[int, frozenset[str]]
    #: Steps the call shows reached: the reading's, or with no reading the steps the
    #: transcript makes possible.
    reached: frozenset[int]
    #: Steps the call shows were not reached.
    missed: frozenset[int]
    #: Side steps (`crm/step_progress.side_steps`) and steps named for an absence ("Not
    #: registered"): never the step a call stops short of.
    branches: frozenset[int]
    progress: StepProgress | None
    script_goal: str = ""

    @property
    def incomplete(self) -> bool:
        """The call stopped short. From a reading: the step after the furthest reached was
        not reached, or a step before the script's last was not reached with the steps
        between left unclear (a call judged "reached" to step 2, unclear to 8 and not reached
        at 9 of 10 stopped short as surely as one judged not reached at 3). From the words
        alone: a step went unconfirmed while the script names a later one the call never got
        to. The last step's question going unanswered is how a finished call often ends, and
        is not stopping short."""
        if self.progress is not None:
            after = (self.progress.furthest or 0) + 1
            last = max((n for n in self.names if n not in self.branches), default=0)
            return any(
                step not in self.branches and (step == after or step < last) for step in self.missed
            )
        return any(
            later > step and later not in self.reached and later not in self.branches
            for step in self.missed
            for later in self.terms
        )

    def goal_step(self, goal: str | None) -> int | None:
        """The step that means the goal is met: the reading's mapping, or with no reading the
        last step whose own words the goal uses."""
        if self.progress is not None:
            return self.progress.goal_step
        said = _stems(goal or self.script_goal)
        named = [n for n, own in self.terms.items() if own & said]
        return max(named) if named else None


def _said_the_close(
    names: dict[int, str],
    branches: set[int],
    reached: set[int],
    turns: Sequence[TranscriptTurn],
) -> bool:
    """The agent came to the last step and said goodbye: a call whose closing line was spoken word
    for word read "got as far as step 4 of 5" (2 Jan 2027). Only when the step before it was
    reached, so a call cut short with a goodbye still reads as short."""
    walked = sorted(n for n in names if n not in branches)
    if len(walked) < 2 or walked[-1] in reached or walked[-2] not in reached:
        return False
    last = [turn.text for turn in turns if turn.speaker == "agent"][-_CLOSING_TURNS:]
    return any(says_goodbye(text) for text in last)


#: The close and the goodbye that answers theirs.
_CLOSING_TURNS: Final = 2


def facts_of(
    script: CallScript, progress: StepProgress | None, turns: Sequence[TranscriptTurn]
) -> StepFacts:
    names = step_names(script)
    terms = step_terms(script)
    possible, unconfirmed = transcript_bound(terms, turns)
    if progress is not None:
        reached = {n for n in names if progress.shows_reached(n)}
        missed = {
            s.step for s in progress.steps if s.state == "not_reached" and s.step not in reached
        }
    else:
        reached, missed = set(possible), set()
    branches = set(side_steps(script)) | {
        n for n, stages in steps_of(script).items() if all(_ABSENCE.search(s.name) for s in stages)
    }
    if _said_the_close(names, branches, reached, turns):
        reached.add(max(n for n in names if n not in branches))
    return StepFacts(
        names=names,
        terms=terms,
        reached=frozenset(reached),
        missed=frozenset((missed | unconfirmed) - reached),
        branches=frozenset(branches),
        progress=progress,
        script_goal=script.goal or "",
    )


def prompt_note(facts: StepFacts) -> str | None:
    """Where the call got to, for the extraction prompt: the steps reached (only from a
    reading; the transcript alone shows what was possible, not what was done) and the steps
    not reached. None when there is nothing to say."""
    lines = []
    if facts.progress is not None and facts.reached:
        lines.append("Reached: " + "; ".join(facts.names[n] for n in sorted(facts.reached)))
    if facts.missed:
        lines.append("Not reached: " + "; ".join(facts.names[n] for n in sorted(facts.missed)))
    return redact("\n".join(lines)).text if lines else None


def _claims(clause: str, facts: StepFacts) -> bool:
    """Whether a clause says an unreached step happened, or says the whole job got done on
    a call that stopped short ("the agent said the setup was complete")."""
    if _PENDING.search(clause):
        return False
    stems = _stems(clause)
    if any(stems & facts.terms.get(step, frozenset()) for step in facts.missed):
        return True
    return _claims_done(clause, facts)


def claims_unreached(text: str, facts: StepFacts) -> bool:
    """Whether some clause of `text` says a step the call did not reach happened."""
    return any(
        _claims(clause, facts)
        for sentence in _SENTENCE.split(text.strip())
        for clause in _CLAUSE.split(sentence)
    )


def without_unreached(text: str, facts: StepFacts) -> str:
    """`text` with each clause that says an unreached step happened taken out; a sentence
    left with nothing is dropped. Unchanged when nothing claims one."""
    if not facts.missed or not text.strip():
        return text
    return without_clauses(text, lambda clause: _claims(clause, facts))


def clauses(text: str) -> list[str]:
    """`text` cut into the clauses every prose check here reads: sentences, then the parts a
    comma, a semicolon, "and", "but" or "then" join, each without its closing mark."""
    out: list[str] = []
    for sentence in _SENTENCE.split(text.strip()):
        body = sentence[:-1] if sentence[-1:] in (".", "!", "?") else sentence
        out.extend(c for c in _CLAUSE.split(body) if c)
    return out


def _finite_at(clause: str) -> re.Match[str] | None:
    """The first verb of `clause` that can carry a sentence, past a word of the subject that only
    looks like one ("the registered farmer said")."""
    return next(
        (m for m in _FINITE.finditer(clause) if not _DETERMINER.search(clause[: m.start()])), None
    )


def _stands(stretch: str) -> bool:
    """`stretch` is a sentence: it has its verb, and does not only say when or why of another."""
    return _HANGS.match(stretch) is None and _finite_at(stretch) is not None


def _who(clause: str) -> str:
    """Who `clause` is about, to be given back to words that lost it; empty when it does not say."""
    verb = _finite_at(clause)
    before = (clause if verb is None else clause[: verb.start()]).strip()
    short = 0 < len(before.split()) <= _SUBJECT_WORDS
    return before if short and _NAMES_SOMEBODY.match(before) else ""


def _leads_on(parts: Sequence[str], gone: Sequence[bool], at: int) -> bool:
    """Only a subject, whose verb is in the part after it: "The caller, then" went on."""
    followed = at + 1 < len(parts) and not gone[at + 1]
    return followed and _finite_at(parts[at]) is None and bool(_who(parts[at]))


def _opens_on_verb(stretch: str) -> bool:
    verb = _finite_at(stretch)
    return verb is not None and not stretch[: verb.start()].strip()


def _rejoined(body: str, taken: Callable[[str], bool]) -> str:
    """`body`, one sentence, without the clauses `taken` picks and still a sentence: each stretch
    left standing keeps its own words, and one whose subject went with a clause before it is given
    it back. A stretch that cannot stand goes too, so the answer may be empty."""
    spans: list[tuple[int, int]] = []
    start = 0
    for mark in _CLAUSE.finditer(body):
        spans.append((start, mark.start()))
        start = mark.end()
    spans = [(a, b) for a, b in (*spans, (start, len(body))) if body[a:b].strip()]
    parts = [body[a:b] for a, b in spans]
    gone = [taken(part) for part in parts]
    if not any(gone):
        return body
    if body.endswith(_CUT):
        # Cut off in the middle of a thought: no sentence without what was before it.
        gone[-1] = True
    if _finite_at(parts[0]) is None and not _NAMES_SOMEBODY.match(parts[0]):
        # Listed and not told ("Android phone, first expense recorded"): no sentence to break.
        kept = [part for part, out in zip(parts, gone, strict=True) if not out]
        return " and ".join(filter(None, (", ".join(kept[:-1]), *kept[-1:])))
    out: list[str] = []
    #: Whoever the words kept so far were last about, and whoever the sentence was.
    told_of = about = ""
    at = 0
    while at < len(parts):
        if gone[at]:
            about = _who(parts[at]) or about
            at += 1
            continue
        if not (_stands(parts[at]) or _leads_on(parts, gone, at)):
            # What it hung from is gone.
            about = _who(parts[at]) or about
            at += 1
            continue
        end = at
        while end + 1 < len(parts) and not gone[end + 1]:
            end += 1
        stretch = body[spans[at][0] : spans[end][1]].strip()
        if at < end < len(parts) - 1 and _HANGS.match(parts[end]) is None:
            # The last of what was a longer list.
            stretch = f"{body[spans[at][0] : spans[end - 1][1]].strip()} and {parts[end].strip()}"
        if _opens_on_verb(stretch) and about != told_of:
            stretch = f"{about[:1].lower()}{about[1:]} {stretch}"
        out.append(stretch)
        for part in parts[at : end + 1]:
            about = _who(part) or about
        told_of = about
        at = end + 1
    return " and ".join(out)


def without_clauses(text: str, claims: Callable[[str], bool]) -> str:
    """`text` with each clause `claims` picks taken out. What is left of a sentence is still a
    sentence, or the sentence goes: on the call of 19 Dec 2026 the owner read "Use the app and as
    the caller had forgotten it after registering." and "The caller, stopped the process midway".
    Unchanged, byte for byte, when no clause is picked."""
    if not text.strip():
        return text
    kept_sentences: list[str] = []
    changed = False
    for sentence in _SENTENCE.split(text.strip()):
        end = sentence[-1] if sentence[-1:] in (".", "!", "?") else ""
        body = sentence[:-1] if end else sentence
        left = _rejoined(body, claims)
        if left == body:
            kept_sentences.append(sentence)
            continue
        changed = True
        if left:
            kept_sentences.append(left[:1].upper() + left[1:] + (end or "."))
    return " ".join(kept_sentences) if changed else text


def _step_name(facts: StepFacts, step: int) -> str:
    return redact(" ".join(facts.names.get(step, "").split())).text.rstrip(".")


def _main(facts: StepFacts) -> list[int]:
    """The steps this call walks: not a side step or one named for an absence, unless the call is
    shown to have reached it. Five steps done and all of them off the main path read as "stopped
    before its first step" on the call of 19 Dec 2026."""
    return sorted(n for n in facts.names if n not in facts.branches or n in facts.reached)


def _step_phrase(facts: StepFacts, step: int) -> str:
    names = {n: _step_name(facts, n) for n in facts.names}
    return step_phrase(step, _main(facts), names)


def where_it_got_to(facts: StepFacts) -> str | None:
    """The summary's code-built half: one English sentence saying where the call stopped in
    its script (`crm/review_words.where_sentence`). None when there is nothing the code can
    say.

    Built rather than asked for because the model's own account was false twice running
    (27 and 28 Nov 2026: "confirmed completion of all steps" on calls that stopped two
    steps short), and scrubbing its words after the fact was widened twice and still
    missed."""
    return where_sentence(
        {n: _step_name(facts, n) for n in facts.names},
        _main(facts),
        facts.reached,
        facts.missed,
        judged=facts.progress is not None,
        unclear={s.step for s in facts.progress.steps if s.state == "unclear"}
        if facts.progress is not None
        else frozenset(),
    )


def with_where_it_got_to(summary: str, facts: StepFacts) -> str:
    """The summary in two parts: the prose with every clause claiming an unreached step or
    the whole job done taken out (`without_unreached`), then `where_it_got_to`. The prose
    is what the caller wanted and said; how far the call got is the code's. Empty prose
    stays empty: a summary still to be written in English (the language pass) is not
    replaced by the clause alone. Composing twice adds the clause once, and a summary
    stored with an earlier release's sentence gets this one in its place."""
    return with_where_sentence(_true_prose(without_where(summary), facts), where_it_got_to(facts))


def _true_prose(text: str, facts: StepFacts) -> str:
    """`text` without a clause claiming an unreached step, nor, on a call that stopped short
    or whose last main step is not shown reached, a clause calling the job done."""
    prose = without_unreached(text, facts)
    if facts.incomplete or _end_unshown(facts):
        prose = without_clauses(prose, lambda c: _says_done(c, facts) and not _NOT_DONE.search(c))
    return prose


def overstates(text: str, facts: StepFacts) -> bool:
    """Whether some clause of `text` says more than the steps show: what
    `with_where_it_got_to` would take out of it."""
    return bool(text.strip()) and _true_prose(text, facts) != text


def _end_unshown(facts: StepFacts) -> bool:
    """A reading that does not show the script's last main step reached: no prose may then
    call the job done, even when no step was judged `not_reached` (steps left unclear)."""
    main = [n for n in facts.names if n not in facts.branches]
    return facts.progress is not None and bool(main) and max(main) not in facts.reached


def _says_done(value: str, facts: StepFacts) -> bool:
    """A value saying the whole job is done, unless it names a step the call did reach."""
    if not _DONE.search(value):
        return False
    reached = set().union(*(facts.terms.get(n, frozenset()) for n in facts.reached))
    return not _stems(value) & reached


def _claims_done(value: str, facts: StepFacts) -> bool:
    """A value saying the whole job is done ("Setup successful") on a call that stopped
    short, unless it names a step the call did reach ("Installation complete")."""
    return facts.incomplete and _says_done(value, facts)


def _says_it_happened(value: Any) -> bool:
    """Whether a detail's value says what it is about happened: true, or words that do not
    say it is not done, pending or only asked for ("Installed", not "Not installed")."""
    if value is True:
        return True
    return isinstance(value, str) and not _PENDING.search(value)


def _goal_detail_value(field_type: str, choices: Sequence[str], missed: bool) -> Any | None:
    """What a goal detail noted as met becomes when the goal's step was not reached: no, when
    the call shows it missed and the detail can say no; else nothing."""
    if not missed:
        return None
    if field_type == "bool":
        return False
    return next((c for c in choices if c.strip().casefold() in _NO), None)


def settle(
    extraction: ExtractionOutput,
    facts: StepFacts,
    spec: ExtractionSchemaSpec,
    *,
    goal: str | None,
    outcomes: Sequence[BusinessOutcome],
) -> tuple[ExtractionOutput, list[str]]:
    """The extraction with every value that claims an unreached step put right, and the
    names of what changed (field keys and fixed keys, never values: hard rule 6)."""
    data = dict(extraction.data)
    changed: set[str] = set()

    def put(key: str, value: Any | None) -> None:
        if value is None:
            data.pop(key, None)
        else:
            data[key] = value
        changed.add(key)

    if facts.progress is not None:
        for key, value in progress_values(facts.progress, data, spec).items():
            put(key, value)

    goal_step = facts.goal_step(goal)
    goal_missed = goal_step is not None and goal_step in facts.missed
    goal_unshown = goal_step is not None and goal_step not in facts.reached
    goal_judged = goal_missed or (goal_unshown and facts.progress is not None)

    for field in spec.fields:
        if field.key not in data or field.key in changed:
            continue
        value = data[field.key]
        if _GOAL_DETAIL.search(f"{field.key.replace('_', ' ')} {field.label}") and field.type in (
            "bool",
            "enum",
        ):
            said_met = value is True or (
                isinstance(value, str) and value.strip().casefold() in _YES()
            )
            if said_met and goal_judged:
                put(field.key, _goal_detail_value(field.type, field.enum_values or [], goal_missed))
            continue
        about = facts.progress.details.get(field.key) if facts.progress is not None else None
        if about is not None:
            # A detail about one step stands or falls with that step, whatever the steps
            # after it did: "Installation Status" stays on a call that went on to stop at the
            # sale (28 Nov 2026).
            if about not in facts.reached and _says_it_happened(value):
                put(field.key, None)
            continue
        if not isinstance(value, str):
            continue
        if not (whole_call_detail(field.key, field.label) or field.key == NOTES_KEY):
            continue
        if field.type == "enum":
            if claims_unreached(value, facts) or _claims_done(value, facts):
                put(field.key, None)
            continue
        kept = without_unreached(value, facts)
        if not kept.strip() or _claims_done(kept, facts):
            put(field.key, None)
        elif kept != value:
            put(field.key, kept)

    update: dict[str, Any] = {}
    if changed:
        update["data"] = data
    name = _step_phrase(facts, goal_step) if goal_step is not None else ""
    if extraction.goal_reached in ("yes", "unclear") and goal_missed:
        # The call came to the goal's step and it did not happen: by the end of the call the
        # goal is not met, which is `no`. `unclear` is for a call that never came to it, and
        # only `no` takes a lead's stage back off "Goal reached" (`workers/pipeline.
        # _withdraw_goal_stage`).
        update["goal_reached"] = "no"
        update["goal_reason"] = f"The call did not get as far as {name}."
    elif (
        extraction.goal_reached == "unclear"
        and goal_unshown
        and facts.incomplete
        and extraction.callback_requested
    ):
        # Stopped short of the goal with a call back asked for to finish: work left open,
        # not a goal the call never came to.
        update["goal_reached"] = "no"
        update["goal_reason"] = (
            f"The call stopped before {name}, and a call back was asked for to finish."
        )
    elif extraction.goal_reached == "yes" and goal_judged and goal_step is not None:
        update["goal_reached"] = "unclear"
        update["goal_reason"] = f"The call does not show {name} as done."
    elif extraction.goal_reason:
        reason = without_unreached(extraction.goal_reason, facts)
        if reason != extraction.goal_reason:
            update["goal_reason"] = reason
    chosen = next((o for o in outcomes if o.key == extraction.business_outcome), None)
    if chosen is not None:
        step = facts.progress.outcomes.get(chosen.key) if facts.progress is not None else None
        if (
            (step is not None and step not in facts.reached)
            or claims_unreached(chosen.label, facts)
            or _claims_done(chosen.label, facts)
        ):
            update["business_outcome"] = None
    for prose, settled in (
        ("summary", with_where_it_got_to(extraction.summary, facts)),
        ("headline", without_unreached(extraction.headline, facts)),
    ):
        if settled != getattr(extraction, prose):
            update[prose] = settled
    changed.update(k for k in update if k != "data")
    if not update:
        return extraction, []
    return extraction.model_copy(update=update), sorted(changed)


__all__ = [
    "NOTES_KEY",
    "StepFacts",
    "claims_unreached",
    "clauses",
    "facts_of",
    "overstates",
    "prompt_note",
    "settle",
    "step_terms",
    "transcript_bound",
    "without_clauses",
    "without_unreached",
]
