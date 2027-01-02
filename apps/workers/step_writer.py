"""The words of one step of a call, written by one small request (DESIGN §3.2).

The structure is the plan's (`agents/script_plan`); this module only writes words. Each step
gets its own request of a few thousand characters: the step's plan entry, the facts and
source passages that step needs, the call language's register note, the opening line already
said (so the step never says it again), and the steps either side of it. The answer is a
strict JSON object: an English instruction of one or two sentences, the actions one by one
with what shows each is done, and example turns in every call language (`MIN_TURNS` ordinary
turns, a turn for a confused caller, one for a caller stuck on the action, and on the first
step a busy one). Examples rather than rules: the in-call model copies what it is shown
(03 §5), so a turn that strays into another step's job is copied there too.

Why one request per step rather than one whole-script pass: the whole-script requests were
32-72k characters against a rulebook that contradicted itself (01 §4-5), and models follow
long instruction lists less reliably and favour what comes first (03 §2, IFScale, Lost in the
Middle). Each step is checked as soon as it is written (`script_writer.checked`) and only a
failing step is written again, told exactly what failed.

What code decides is not in these prompts: the step's ways out, its number, its place, the
details it collects, the opening and the notices (hard rule 5) are the plan's and the
platform's. A rule code enforces is never also stated here (01 §5's conflicts).
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

from whyb_shared import call_words
from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.call_script import (
    MAX_PROCEDURE_STEPS,
    MAX_SCENARIO_QA,
    MAX_SCRIPT_OBJECTIONS,
    PROCEDURE_STEP_MAX,
    PROCEDURE_WAIT_MAX,
    STAGE_DETAIL_MAX,
    STEP_EXAMPLE_MAX,
    Objection,
    ProcedureStep,
    ScenarioQa,
    StepExamples,
    guides,
)
from whyb_shared.english_figures import in_english_figures
from whyb_shared.languages import find_language
from whyb_shared.spoken_guard import (
    MARKDOWN_RULE,
    english_problem,
    has_indic_letters,
    honorific_once,
    in_own_letters,
    own_script_problem,
    reads_as_romanised,
    said_as_read,
    spoken_swapped,
)
from whyb_shared.spoken_style import prompt_example_line, style_for
from whyb_shared.turn_checks import without_nothing

from apps.api.agents.asked_things import asked_in
from apps.api.agents.call_rules import (
    ANSWERED_CALL_RULE,
    ANSWERED_OPENING_RULE,
    PLACED_FIRST_STAGE_RULE,
    fact_labels_rule,
)
from apps.api.agents.owner_plan_shapes import CHECK_KEY, CHECK_TURN_NOTE, REASON_FIRST
from apps.api.agents.owner_plan_text import OwnerAction, says_first
from apps.api.agents.screen_steps import on_screen
from apps.api.agents.script_lint import (
    OPENING_FIELDS,
    PLACED_LATER_RULE,
    split_actions,
)
from apps.api.agents.script_plan import EXAMPLE_LIMITS, PlanStep, ScriptPlan
from apps.api.agents.turn_checks import is_question, sentences, without_reaction
from apps.api.agents.typed_names import names_note, typed_names
from apps.workers.first_run import fenced_documents
from apps.workers.script_assist import (
    GOAL_ONLY_NOTE,
    JsonAnswer,
    ScriptBrief,
    UnusableAnswerError,
    ask_json,
)

if TYPE_CHECKING:
    from apps.workers.extraction import TenantModelLeg

#: Normal example turns a step is written with per language, asked for and kept (founder,
#: 27 Nov 2026): three is the fewest that still reads as a pattern to vary rather than a
#: line to repeat, and each turn more in every step of every language is what pushed
#: written scripts far past their target (Rytu Khata draft, 27 Nov 2026: 19,162 characters).
#: An owner may hold up to `EXAMPLE_LIMITS.turns_max` in the editor; the writer writes this.
MIN_TURNS: Final = EXAMPLE_LIMITS.turns_min
#: One step's answer, in tokens: a ceiling, not a target (billing follows use).
STEP_MAX_TOKENS: Final = 3_000
#: The source passages one step's request carries, in characters.
PASSAGES_BUDGET: Final = 1_500
#: The owner's facts one request carries, in characters.
FACTS_BUDGET: Final = 600
#: The main task as one step's request carries it, in characters.
TASK_BUDGET: Final = 1_200
REGISTER_BUDGET: Final = 500

#: What every writer of a line is told about offers (founder, 28 Nov 2026: a closing "the free
#: support available from our Hyderabad team" from the facts "free for farmers" and "based in
#: Hyderabad"). Checked by `script_lint.offer_problem`, which blocks.
OFFER_RULE: Final = (
    "Offer no support, help, team, service, guarantee or reassurance, and call nothing free, "
    "unless one fact says exactly that; never fuse two facts into a new claim."
)

STEP_INSTRUCTION: Final = (
    f"You write one step of the phone call script of an AI voice agent for {BUSINESS_FRAME}. "
    "Return JSON:\n"
    "instruction: one or two plain English sentences, under 200 characters. With a procedure: "
    "its aim only, never its actions listed again. In a step that only talks: what to ask or say "
    "here, left if they are not ready.\n"
    "procedure: when the step walks the person through doing something themselves, the "
    "actions in order, as short English instructions, one thing each, "
    "never two joined; wait_for says what they see, have or say once that "
    "action is done, never that they confirm or tell you, never a question the agent asks. "
    "Else empty.\n"
    "examples: per call language, as people really say it on the phone, in its own letters, "
    f"English product words as the owner writes them. turns: exactly {MIN_TURNS} different "
    "turns, each with at most ONE action or ONE question, never two joined, then a stop. In a "
    "step with actions every turn gives the first action only and asks nothing. In a step that "
    "only talks they are three moments, each ending on this step's one short question: at "
    "once, after something they said, and after a short answer to them. confused: what "
    "the agent says when the person did not follow: the same action again in fewer, simpler "
    "words, or, in a step that only talks, why it asks. stuck: one smaller hint for the same "
    "action when they cannot do it, never a call "
    "back, a later call or a hand over; empty in a step that only talks. busy: on the first "
    "step only, an offer to go on another time, naming no time and never asking them to call; "
    "otherwise empty. Turns are short, and no sentence is said in two parts of the step.\n"
    "Every line is THIS STEP's alone: it names no action, place or thing of another step, nor "
    "does its job. No word is said twice in a row.\n"
    "qa: up to 3 questions a person may ask at this step, each answered in plain English, "
    "only where a fact answers it.\n"
    "Every turn starts with its own point and never asks them to say when they are done. "
    "Tell them nothing of themselves or the business that the step, facts or sources do not "
    "say, nor that records show it: the agent looks nothing up. Use only the facts, figures "
    "and names given. "
    f"{OFFER_RULE} No brackets, markdown, symbols, lists or emoji."
)

#: What a step that walks the person through a phone, an app or a website is told besides
#: (`screen_step`). Kept out of `STEP_INSTRUCTION` because every business's every step read
#: it: a booking or an enquiry step was told about buttons, browsers and stores it never
#: has, which pulls the writer towards a guided set-up the business does not do.
SCREEN_NOTE: Final = (
    "On their screen, one tap, entry or pick per action, an entry naming the detail it takes; "
    "one turn first says in a few words why, from the facts; each screen and button by its exact "
    "name from the facts or owner, in English in double quotes; name no other, guide in "
    "plain words."
)
#: Added to `SCREEN_NOTE` only where the business's words name a device, a browser or a
#: store: each device has its own path (`owner_plan_shapes.device_split`).
DEVICE_NOTE: Final = "One device's step names only its browser or store."

#: English words of a step done on a screen. The call languages' own action words come from
#: `script_lint.names_caller_action`, read only on text in their letters, where its English
#: verbs ("enter", "choose") cannot fire on a booking.
_SCREEN_WORDS: Final = call_words.LivePattern(
    lambda: call_words.say("step_writer._SCREEN_WORDS"), re.IGNORECASE
)
_DEVICE_WORDS: Final = call_words.LivePattern(
    lambda: call_words.say("step_writer._DEVICE_WORDS"), re.IGNORECASE
)


_STEP_BY_STEP: Final = call_words.LivePattern(
    lambda: call_words.say("step_writer._STEP_BY_STEP"), re.IGNORECASE
)


def _business_words(ask: StepAsk) -> str:
    """What the owner wrote for the call and this step, which decides how it is guided."""
    return " ".join((ask.main_task, ask.instruction, ask.owner_words, ask.step.intent))


def _step_words(ask: StepAsk) -> str:
    return ". ".join((ask.step.name, ask.step.intent, ask.owner_words))


def _call_words(ask: StepAsk) -> str:
    return f"{ask.main_task}\n{ask.instruction}"


def screen_step(ask: StepAsk) -> bool:
    """Whether a step has the person do something on their own phone, app or website
    (`agents/screen_steps.on_screen`): the owner gave it actions, or it is part of what the
    call walks them through on a screen. A screen only named, where they enquired or what is
    sent to them later, makes none: a property enquiry from a website was written as taps on
    "the intent field" (2 Jan 2027)."""
    if ask.owner_actions:
        return True
    text = _business_words(ask)
    if not _SCREEN_WORDS.search(text) and text.isascii():
        return False
    return on_screen(_step_words(ask), _call_words(ask))


def acting_step(ask: StepAsk) -> bool:
    """Whether the person does something themselves in this step, on a screen or off it ("guide
    them to reset the meter"). Any other step only talks, and is written with no actions."""
    return (
        screen_step(ask)
        or guides(_step_words(ask))
        or _STEP_BY_STEP.search(_call_words(ask)) is not None
    )


def screen_note(ask: StepAsk) -> str:
    """`SCREEN_NOTE`, with `DEVICE_NOTE` where the business's words name a device; "" for a
    step that touches no screen."""
    if not screen_step(ask):
        return ""
    if _DEVICE_WORDS.search(_business_words(ask)):
        return f"{SCREEN_NOTE} {DEVICE_NOTE}"
    return SCREEN_NOTE


#: What of an answer is said back, in the sentence every call is given
#: (`whyb_shared.engine._NUMBER_BULLETS`; a test holds the two to each other), since a call copies
#: the lines written here.
READ_BACK_RULE: Final = (
    "Read back only a phone number or booked time; a range or decimal amount, ask which. Never "
    "repeat or praise the rest."
)
#: What a step that only talks is told. The founder's example of the whole rule is one short
#: reaction, the next question, then stop; the reaction is the live call's, which knows what it
#: answers, so a written line is the question alone. Stated by meaning, for every language.
TALK_NOTE: Final = (
    "This step only talks: procedure and stuck stay empty. Each turn is its one short question, "
    f"then a stop; a fact told comes first. {READ_BACK_RULE}"
)
#: For a step that finds out several things people say together (`agents/linked_details`).
TOGETHER_NOTE: Final = (
    "It finds out things people often say together: {finds}. Ask for them in one short question, "
    "or for only the one still missing; never ask one they have given."
)
#: Left out where the owner wants something said before the question (`SAY_FIRST_NOTE`).
NO_LEAD_IN_NOTE: Final = "Never announce the call or the step: ask at once."
#: For an agent with an action that books (`CapabilityManifest.booking_tool`).
BOOKING_NOTE: Final = (
    "The agent has an action that books: where it can look up free times, it does so before it "
    "offers, takes or refuses one, and a line says a time is booked only after it has booked it."
)
CHECK_FIRST: Final = (
    "Look up the free times before you offer or refuse one, where you have a tool for it; say it "
    "is booked only once a tool has booked it."
)
#: For an account that cannot keep a call back: told nothing of it, Pip wrote "ask when to call
#: back" and then warned the owner of its own words (2 Jan 2027).
NO_CALL_BACK_NOTE: Final = (
    "The agent cannot call anybody back: no line or instruction offers or asks about it; a busy "
    "person is only thanked and let go."
)
#: For an agent with none.
NO_BOOKING_NOTE: Final = (
    "The agent cannot book: no line says a visit, appointment, order or time is booked, fixed, "
    "noted or confirmed. Only the step that settles the day and time says, once, that the team "
    "will confirm it."
)
#: How days and times are settled with no calendar to hold them to: two example times an owner
#: typed became the only times, and the agent refused two others (2 Jan 2027).
ANY_TIME_NOTE: Final = (
    "A day or time the owner names is an example to offer, never a limit, unless their words say "
    "it is when they are open: ask which day and time suit them, take the one they say, and "
    "never refuse one or say that only some are open."
)
#: The same as the step's own instruction carries it, for the agent on the call.
TAKE_ANY_TIME: Final = (
    "Take the day and time they say; only opening hours in your facts rule one out, never an "
    "example time."
)


OPENING_NOTE: Final = (
    "The opening line has greeted them, said who is calling and why, and asked whether now is a "
    "good time. Go on from their answer and say none of it again: their yes to the "
    "opening is the go-ahead."
)
CLOSE_NOTE: Final = (
    "This is the last step: one short turn that says what this step tells, if anything, then "
    "only thanks them and says goodbye. It asks nothing, offers nothing and asks nobody to call "
    "or contact the business. confused and stuck stay empty."
)
#: For the first step where a call back can be kept (`CapabilityManifest.call_backs`): a Hindi
#: draft told a busy person they could ring some time (2 Jan 2027).
BUSY_NOTE: Final = "busy asks when we can call them back."
#: For a step before the close that only tells: a turn of it that asked something asked "is that
#: all right?", which nobody wanted to know (2 Jan 2027).
TELL_NOTE: Final = (
    "This step only tells: procedure and stuck stay empty. Each turn says it in one short "
    "sentence and asks nothing, not even whether it is all right."
)
SIDE_NOTE: Final = "Only some callers reach this step, through a way out: write it for them alone."
#: Introduces the owner's own words for this step (`StepAsk.owner_words`).
OWNER_PART_NOTE: Final = (
    "The owner wrote this for this step; carry out every case, label and answer in it, in "
    "their meaning, each screen by the name they give:"
)
#: An owner's (or the shape's) "first say X, then ask": the turns, not only the instruction,
#: must say it, or the person is asked before they know why (Rytu Khata, 28 Nov 2026).
SAY_FIRST_NOTE: Final = (
    "The instruction and every language's first turn first say {said}, then ask; no turn "
    "asks before saying it."
)
#: Introduces the owner's actions as code read them (`StepAsk.owner_actions`).
OWNER_ACTIONS_NOTE: Final = (
    "The owner's actions for this step, in order; the procedure is exactly these, one entry "
    "each, in their words, and the turns give the first. Where an action leaves a choice to "
    "the person, never make it for them:"
)


def owner_actions_listed(actions: Sequence[OwnerAction]) -> str:
    """The owner's actions numbered, each checkpoint said after its action."""
    return " ".join(
        f"{n}. {a.action.rstrip('.')}"
        + (
            f" (then ask what they see; go on only when they describe {a.check})."
            if a.check
            else "."
        )
        for n, a in enumerate(actions, 1)
    )


#: Introduces the actions of the owner's current script for the same step (`StepAsk.kept`):
#: a whole rewrite is written from no base, and without them a 30 Nov 2026 draft chose the
#: language under "Settings" for an app whose script the owner kept chose it under "Profile".
KEPT_NOTE: Final = (
    'The owner\'s current script, in its step "{name}", has these actions; its screens and '
    "buttons are the app's real ones, so where this step does the same, name those and no "
    "others:"
)

OWNERS_NOTE: Final = (
    "The owner wrote what this step does; their words are its instruction, kept word for "
    "word. Write the actions and turns that carry out every case and detail they name."
)


def _object(properties: dict[str, object]) -> dict[str, object]:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


_EXAMPLES: Final = _object(
    {
        "turns": {"type": "array", "items": {"type": "string"}},
        "confused": {"type": "string"},
        "stuck": {"type": "string"},
        "busy": {"type": "string"},
    }
)


def step_format(languages: Sequence[str]) -> dict[str, object]:
    """The step's answer under a strict schema, one examples object per call language."""
    schema = _object(
        {
            "instruction": {"type": "string"},
            "procedure": {
                "type": "array",
                "items": _object({"action": {"type": "string"}, "wait_for": {"type": "string"}}),
            },
            "examples": _object(dict.fromkeys(languages, _EXAMPLES)),
            "qa": {
                "type": "array",
                "items": _object({"question": {"type": "string"}, "answer": {"type": "string"}}),
            },
        }
    )
    return {
        "type": "json_schema",
        "json_schema": {"name": "whyb_script_step", "strict": True, "schema": schema},
    }


@dataclass(frozen=True, slots=True)
class StepWords:
    """One step's words as the writer returned them, read and shaped by code."""

    instruction: str
    procedure: tuple[ProcedureStep, ...] = ()
    examples: dict[str, StepExamples] = field(default_factory=dict)
    qa: tuple[ScenarioQa, ...] = ()


_WORD: Final = re.compile(r"[^\W_]{3,}", re.UNICODE)
_PARAGRAPH: Final = re.compile(r"\n\s*\n|(?<=[.!?])\s+(?=[A-Z])")


def _words(text: str) -> set[str]:
    return {w.casefold() for w in _WORD.findall(text)}


def _parts(text: str) -> list[str]:
    return [" ".join(p.split()) for p in _PARAGRAPH.split(text) if p.strip()]


def _picked(parts: Sequence[str], about: str, budget: int) -> list[int]:
    """The places in `parts` that share the most words with `about`, in their own order,
    within `budget` characters. Picked by word overlap rather than by a second model call:
    deterministic, free, and a step about logging in gets the passage that names the login
    screen."""
    wanted = _words(about)
    scored = sorted(
        ((len(_words(p) & wanted), i) for i, p in enumerate(parts)), key=lambda s: (-s[0], s[1])
    )
    chosen: list[int] = []
    used = 0
    for score, i in scored:
        if score == 0:
            break
        size = min(len(parts[i]), 600)
        if used + size > budget:
            continue
        chosen.append(i)
        used += size
    return sorted(chosen)


def passages(text: str, about: str, *, shown: str = "", budget: int = PASSAGES_BUDGET) -> str:
    """The parts of `text` (the owner's own words) about the step (`_picked`), without those
    the request already prints (`shown`)."""
    printed = " ".join(shown.split())
    parts = [p for p in _parts(text) if p not in printed]
    return "\n".join(f"- {parts[i][:600]}" for i in _picked(parts, about, budget))


def document_passages(
    documents: Sequence[tuple[str, str]], about: str, *, budget: int = PASSAGES_BUDGET
) -> str:
    """The parts of the business's documents about the step (`_picked`), between the marks
    that say they are data, not instructions (`first_run.fenced_documents`): a document may
    come from anyone, and a line in it that tells the writer what to do must read as text."""
    parts = [(n, p) for n, (_name, words) in enumerate(documents) for p in _parts(words)]
    held: dict[int, list[str]] = {}
    for i in _picked([p for _n, p in parts], about, budget):
        held.setdefault(parts[i][0], []).append(parts[i][1][:600])
    return fenced_documents([(documents[n][0], "\n".join(kept)) for n, kept in held.items()])


#: Words that tie no fact to a step: every fact and step says them.
_COMMON: Final = call_words.Live(lambda: frozenset(call_words.words("step_writer._COMMON")))


def facts_for(facts: Sequence[str], about: str, *, budget: int = FACTS_BUDGET) -> tuple[str, ...]:
    """The owner's facts one request carries, each whole: those sharing the most words with
    `about` (the step, or the call and its steps) first, then the rest in the owner's order,
    as many as fit in `budget` characters, given back in the owner's order.

    Whole facts, picked for the step, rather than the first `budget` characters of them
    all: the profile's hours, branches and offers come first, so a cut there left the
    business's own facts (D-1071) out of every step, and a fact cut mid-figure ("Fee: Rs 5"
    of "Rs 500") handed the writer a figure the business never gave."""
    common = _COMMON()
    wanted = _words(about) - common
    lines = [" ".join(f.split()) for f in facts if f.strip()]
    ranked = sorted(
        range(len(lines)), key=lambda i: (-len((_words(lines[i]) - common) & wanted), i)
    )
    chosen: list[int] = []
    used = 0
    for i in ranked:
        size = len(lines[i]) + (2 if chosen else 0)
        if used + size > budget:
            continue
        chosen.append(i)
        used += size
    return tuple(lines[i] for i in sorted(chosen))


def language_name(tag: str) -> str:
    """ "Hindi" for "hi-IN": a writer given the tag alone wrote a step or two in English."""
    row = find_language(tag)
    return row.english_name if row is not None else tag


def respect_note(language: str | None) -> str:
    """How a question is made polite in `language`, or ""."""
    return str(
        call_words.table("step_writer.RESPECT").get((language or "").split("-")[0].lower(), "")
    )


def register_note(language: str) -> str:
    """How the call language is spoken, in a few sentences (the reviewed style file's own
    register text, never edited here), then as many as fit of the textbook words only a writer can
    replace. The others are swapped in the finished line by code (`everyday`), so naming them
    here would spend the budget on nothing."""
    style = style_for(language)
    if style is None:
        return ""
    note = f"{style.register_name}. {style.register}"[:REGISTER_BUDGET]
    lead = " Never the left: "
    for swap in style.word_swaps:
        formal, spoken = swap
        if swap in style.speech_swaps:
            continue
        pair = f"{lead}{formal} -> {spoken}"
        if len(note) + len(pair) >= REGISTER_BUDGET:
            break
        note, lead = note + pair, "; "
    return note


#: An owner types their own language in English letters as often as in its own, and a writer
#: shown that wrote its lines the same way (2 Jan 2027). Said of any language with letters of its
#: own, since no list of words tells one owner's spelling from English.
OWN_LETTERS_NOTE: Final = (
    "The owner may type {language} in English letters: read it as {language}, and write every "
    "line the agent says in {language}'s own letters, never that way."
)


def letters_notes(
    language: str, owner_text: str, *, business_name: str = "", agent_name: str = ""
) -> list[str]:
    """What a writer of lines in `language` is told of its letters and of the names that keep
    theirs; nothing for a call in English."""
    row = find_language(language)
    if row is None or row.script.char_class is None:
        return []
    names = typed_names(
        owner_text, business_name=business_name, agent_name=agent_name, language=language
    )
    notes = (OWN_LETTERS_NOTE.format(language=row.english_name), names_note(names))
    return [note for note in notes if note]


@dataclass(frozen=True, slots=True)
class StepAsk:
    """What one step's request is written from."""

    brief: ScriptBrief
    plan: ScriptPlan
    step: PlanStep
    languages: tuple[str, ...]
    opening: str
    main_task: str = ""
    #: The owner's own words about these calls (`ScriptContext.owner_sources`).
    sources: str = ""
    #: The business's documents, redacted (`ScriptContext.document_words`).
    documents: tuple[tuple[str, str], ...] = ()
    instruction: str = ""
    tone: str = ""
    #: The step as it stands, when it is written again.
    current: str = ""
    #: What failed the checks last time, exactly as the checks said it.
    problems: tuple[str, ...] = ()
    #: The part of the owner's laid-out request about this step, in their words
    #: (`script_writer.owner_section`).
    owner_words: str = ""
    #: The actions code read from that part (`owner_plan_text.owner_steps`), which become
    #: the step's procedure as they are; the turns are written for them.
    owner_actions: tuple[OwnerAction, ...] = ()
    #: The step of the owner's current script that does what this one does, by name, with its
    #: actions (`script_lint.kept_step`); None when there is none.
    kept: tuple[str, tuple[str, ...]] | None = None


def only_tells(step: PlanStep) -> bool:
    """Whether the goal has `step` say something and find out nothing."""
    return bool(step.parts) and not (step.finds or step.collect or asked_in(step.intent).things)


def booking_notes(brief: ScriptBrief) -> list[str]:
    """What a writer is told of days and times, by whether the agent has an action that books
    them; nothing where what it can do is not known."""
    can = brief.capabilities
    if can is None:
        return []
    calls = [] if can.call_backs else [NO_CALL_BACK_NOTE]
    if can.booking_tool:
        return [BOOKING_NOTE, *calls]
    return [NO_BOOKING_NOTE, ANY_TIME_NOTE, *calls]


def time_rule(brief: ScriptBrief) -> str:
    """The same for the agent on the call, as a step's instruction carries it; "" as above."""
    if brief.capabilities is None:
        return ""
    return CHECK_FIRST if brief.capabilities.booking_tool else TAKE_ANY_TIME


def _after(plan: ScriptPlan, step: PlanStep) -> PlanStep | None:
    """The numbered step the call goes on to from `step`; None for a side step, which is
    reached through a way out and leaves by its own."""
    if step.side:
        return None
    at = plan.index(step.key)
    return next((s for s in plan.steps[at + 1 :] if not s.side), None)


def step_request(ask: StepAsk) -> str:
    """One step's request text."""
    brief, plan, step = ask.brief, ask.plan, ask.step
    first = plan.first is not None and step.key == plan.first.key
    close = plan.close is not None and step.key == plan.close.key
    about = " ".join((step.name, step.intent, step.outcome, *step.collect))
    shown = facts_for(brief.facts, f"{about} {ask.owner_words}")
    lines = [
        f"Business: {brief.business_name or 'not given'}",
        *([kind] if (kind := brief.business_type_line()) else []),
        *([does] if (does := brief.fit.does_text()) else []),
        *([called] if (called := brief.fit.called_text()) else []),
        *([f"Agent name: {brief.agent_name}"] if brief.agent_name else []),
        ("The agent places this call." if brief.places_calls() else "The agent answers this call."),
        f"Call languages: {', '.join(ask.languages)}",
    ]
    # Every language the examples are written in, or the words refused in one it was never told of
    # come back after every repair.
    for tag in dict.fromkeys((brief.language, *ask.languages)):
        if register := register_note(tag):
            lines.append(f"How {language_name(tag)} ({tag}) is spoken on these calls: {register}")
        if respect := respect_note(tag):
            lines.append(respect)
        # The lines the founder has approved as the sound to match; none where none are.
        if sounds := prompt_example_line(tag):
            lines.append(sounds)
    lines += letters_notes(
        next((t for t in ask.languages if not t.casefold().startswith("en")), brief.language),
        f"{ask.main_task}\n{ask.instruction}",
        business_name=brief.business_name,
        agent_name=brief.agent_name,
    )
    if brief.why:
        lines.append(GOAL_ONLY_NOTE)
    if ask.tone:
        lines.append(f"Tone: {ask.tone}")
    task = " ".join(ask.main_task.split())[:TASK_BUDGET]
    asked = " ".join(ask.instruction.split())[:TASK_BUDGET]
    if task:
        lines.append(f"What the call is for: {task}")
    if asked:
        lines.append(f"The owner asks: {asked}")
    if shown:
        lines.append(f"The owner's facts: {'; '.join(shown)}")
        if labels := fact_labels_rule(shown):
            lines.append(labels)
    printed = " ".join((task, asked, " ".join(ask.owner_words.split())))
    if found := passages(ask.sources, about, shown=printed):
        lines.append(f"More of what the owner wrote:\n{found}")
    if found := document_passages(ask.documents, about):
        lines.append(found)
    if ask.opening.strip():
        lines.append(f"The opening line, already said: {ask.opening.strip()}")
    previous = plan.before(step.key)
    if previous is not None and not first:
        lines.append(f'The step before: "{previous.name}": {previous.intent}')
    after = _after(plan, step)
    if after is not None:
        # Shown so the step can leave it alone: the Introduction of 27 Nov 2026 pitched what
        # its next step ("Why we called") was there to say.
        lines.append(
            f'The step after, which does its own job (leave it to that step): "{after.name}": '
            f"{after.intent}"
        )
    lines.append(f'THIS STEP: "{step.name}"')
    lines.append(f"What it does: {step.intent}")
    if ask.owner_words.strip():
        lines.append(f"{OWNER_PART_NOTE} {' '.join(ask.owner_words.split())}")
    if ask.owner_actions:
        lines.append(OWNER_ACTIONS_NOTE + " " + owner_actions_listed(ask.owner_actions))
    acts = acting_step(ask)
    if ask.kept is not None and not ask.owner_actions and acts:
        name, actions = ask.kept
        lines.append(KEPT_NOTE.format(name=name) + " " + "; ".join(actions))
    if guided := screen_note(ask):
        lines.append(guided)
    if step.outcome:
        lines.append(f"Done when: {step.outcome}")
    if step.collect:
        lines.append("Details it asks, one a turn: " + "; ".join(step.collect))
    elsewhere = [label for s in plan.steps if s.key != step.key for label in s.collect]
    if elsewhere:
        lines.append(f"Asked in other steps, so never here: {'; '.join(dict.fromkeys(elsewhere))}")
    if first:
        lines.append(f"This is the first step. {OPENING_NOTE}")
        if brief.capabilities is not None and brief.capabilities.call_backs:
            lines.append(BUSY_NOTE)
        if brief.places_calls():
            lines.append(f"{PLACED_FIRST_STAGE_RULE}.")
    if brief.answers_calls():
        lines.append(f"{ANSWERED_CALL_RULE}.")
    if close:
        lines.append(CLOSE_NOTE)
    said_first = says_first(step.intent) or says_first(ask.owner_words)
    reason_first = first and step.intent.startswith(REASON_FIRST)
    if only_tells(step) and not acts and not close:
        lines.append(TELL_NOTE)
    elif not acts and not close:
        lines.append(TALK_NOTE)
        if not (said_first or reason_first or step.key == CHECK_KEY):
            lines.append(NO_LEAD_IN_NOTE)
    if len(step.finds) > 1:
        lines.append(TOGETHER_NOTE.format(finds="; ".join(step.finds)))
    lines += booking_notes(brief)
    if step.key == CHECK_KEY:
        lines.append(CHECK_TURN_NOTE)
    elif said_first or reason_first:
        lines.append(SAY_FIRST_NOTE.format(said=said_first or "why this call is made"))
    if step.owners and plan.source == "owner":
        lines.append(OWNERS_NOTE)
    if step.side:
        lines.append(SIDE_NOTE)
    if ask.current.strip():
        lines.append(f"The step as it is now (JSON): {ask.current}")
    if ask.problems:
        lines.append(
            "Write the step again. The last answer failed these checks; fix each and keep "
            "everything else:\n" + "\n".join(f"- {p}" for p in ask.problems)
        )
    return "\n".join(lines)


#: The `call_words.json` entry of the particles a written line has said twice in a row,
#: collapsed to one by code. A word said twice in general is not a defect, since Telugu and
#: Hindi double words on purpose (reduplication), so the list holds only particles a native
#: reviewer has named; the words are data, never typed here.
DOUBLED_PARTICLES_KEY: Final = "step_writer.DOUBLED_PARTICLES"


def doubled_particles() -> tuple[str, ...]:
    return call_words.words(DOUBLED_PARTICLES_KEY)


def _doubled_source() -> str:
    particles = doubled_particles()
    if not particles:
        return call_words.NEVER
    return r"(?<!\S)(" + "|".join(map(re.escape, particles)) + r")(?:\s+\1)+(?=[\s,.!?।]|$)"


_DOUBLED: Final = call_words.LivePattern(_doubled_source)


def undoubled(line: str) -> str:
    """`line` with a particle said twice in a row (`doubled_particles`) said once, and with
    the honorific after a word that already has it joined dropped
    (`spoken_guard.honorific_once`)."""
    return honorific_once(_DOUBLED.sub(r"\1", line))


def everyday(line: str, language: str | None, *, allowed: str = "") -> str:
    """A line the agent says as every writer's answer is kept: the approved swaps carried out
    (`spoken_guard.spoken_swapped`; a word in `allowed` is the owner's own), a measure said in one
    language (`english_figures`), nothing doubled."""
    swapped = spoken_swapped(line, language, allowed=allowed)
    plain = undoubled(in_english_figures(swapped, language) if language else swapped)
    return plain if _TITLE.search(allowed) else without_title(plain)


#: "Sir" and its like, called out: "Hello sir," and "Which one, sir?". Before another word it may be
#: a name or a word of the language ("Sir Ganga Ram Hospital", the Hindi for a headache).
_TITLE: Final = call_words.LivePattern(
    lambda: rf"(?:^|[\s,]+){call_words.say('step_writer._TITLES')}(?=\s*(?:[,.!?;\u0964]|$))",
    re.IGNORECASE,
)


def without_title(line: str) -> str:
    """`line` calling nobody sir or madam: who will pick up is not known when it is written."""
    said = _TITLE.sub("", line).lstrip(" ,")
    if said == line:
        return line
    return said[:1].upper() + said[1:]


def told_only(line: str) -> str:
    """`line` without what it asks, where it says something besides."""
    kept = [s for s in sentences(line) if not is_question(s)]
    return " ".join(kept) if kept else line


def _text(value: Any, limit: int) -> str:
    """A field of a writer's answer as it is stored: on one line, cut to `limit`, and without
    the markdown a chat model adds (`spoken_guard.said_as_read`), whatever the field: the
    voice reads a mark out, and an instruction's link is copied into what the agent says."""
    return " ".join(said_as_read(value).split())[:limit] if isinstance(value, str) else ""


def parsed_step(
    raw: dict[str, Any],
    *,
    languages: Sequence[str],
    first: bool,
    close: bool,
    allowed: str = "",
    talks: bool = False,
    tells: bool = False,
    does: str | None = None,
) -> StepWords:
    """The answer read into a step's words, with the textbook words in every turn swapped for
    their spoken forms by code (`spoken_guard.spoken_swapped`). Refused with what is wrong
    when it has no English instruction or too few turns in a call language. `talks`: a step the
    person does nothing in, whose actions and "stuck" lines are dropped. `tells`: it asks
    nothing. `does`: what the plan has the step do, given for an answer that stays refused after
    its repair: then what is right of it is kept, and what is not is left out or said as the plan
    says it, in place of paying for the whole step again."""
    problems: list[str] = []
    instruction = _text(raw.get("instruction"), STAGE_DETAIL_MAX)
    if not instruction:
        problems.append("instruction: is empty; say what the agent does in this step")
    elif (wrong := english_problem("instruction", instruction)) is not None:
        problems.append(wrong)
    procedure = []
    for row in () if talks else raw.get("procedure") or []:
        if not isinstance(row, dict):
            continue
        action = without_reaction(_text(row.get("action"), PROCEDURE_STEP_MAX))
        if not action:
            continue
        if has_indic_letters(action):
            problems.append("procedure: write each action in plain English")
            break
        # An action that joins two is split by code, the last part keeping what shows it is
        # done: the example turns are written from this list, and a joined entry came back
        # joined in every turn after every repair (28 Nov 2026: "open the menu and tap Add to
        # Home screen"). Only here, where the writer writes the list, never on a kept script.
        parts = split_actions(action)
        wait_for = _text(row.get("wait_for"), PROCEDURE_WAIT_MAX)
        procedure += [
            ProcedureStep(
                action=part[:PROCEDURE_STEP_MAX], wait_for=wait_for if n == len(parts) - 1 else ""
            )
            for n, part in enumerate(parts)
        ]
    examples: dict[str, StepExamples] = {}
    given = raw.get("examples") if isinstance(raw.get("examples"), dict) else {}
    for tag in languages:
        block = given.get(tag) if isinstance(given, dict) else None
        block = block if isinstance(block, dict) else {}

        def said(value: Any, *, tag: str = tag) -> str:
            line = everyday(_text(value, STEP_EXAMPLE_MAX), tag, allowed=allowed)
            # What the call itself never says (`turn_checks.adds_nothing`): praise, or that an
            # answer is noted, beside what the line is there for.
            line = without_nothing(line) or line
            # The close thanks before its goodbye, which is its point (`reacted_line`).
            return told_only(line) if close or tells else without_reaction(line)

        if does is not None and not tag.casefold().startswith("en"):
            block = _in_letters(block, tag)
        turns = [t for t in (said(v) for v in block.get("turns") or []) if t]
        lines = [*turns, *(said(block.get(k)) for k in ("confused", "stuck", "busy"))]
        # A turn in an Indian-language call with none of that language's letters is an
        # English line (26 Nov 2026: "Yes, please feel free to reach out to us…" as the
        # Telugu close). English words inside a Telugu line stay: the reviewed spoken style
        # keeps some ("details", "thanks").
        if not tag.casefold().startswith("en") and any(
            line and not in_own_letters(line, tag) for line in lines
        ):
            problems.append(
                f"examples.{tag}: write every line in {language_name(tag)}, in its own letters; "
                "one is in English or another language"
            )
        wanted = 1 if close else MIN_TURNS
        if len(turns) < wanted:
            problems.append(
                f"examples.{tag}.turns: "
                + ("give one turn" if close else f"give {MIN_TURNS} different turns")
            )
        examples[tag] = StepExamples(
            turns=turns[: 1 if close else MIN_TURNS],
            confused="" if close else said(block.get("confused")),
            stuck="" if close or talks else said(block.get("stuck")),
            busy=said(block.get("busy")) if first else "",
        )
    qa = [
        ScenarioQa(question=q, answer=a)
        for row in (raw.get("qa") or [])[:3]
        if isinstance(row, dict)
        and (q := _text(row.get("question"), 300))
        and (a := _text(row.get("answer"), 1000))
        and not has_indic_letters(a)
        and not reads_as_romanised(a)
    ]
    # Half a walk-through leaves a person stuck, and a language with no line has nothing to keep.
    kept = does is not None and not any(p.startswith("procedure") for p in problems)
    if problems and not (kept and all(ex.turns for ex in examples.values())):
        raise UnusableAnswerError("; ".join(problems))
    if does is not None and (not instruction or english_problem("instruction", instruction)):
        instruction = " ".join(does.split())[:STAGE_DETAIL_MAX]
    return StepWords(
        instruction=instruction,
        procedure=tuple(procedure[:MAX_PROCEDURE_STEPS]),
        examples={tag: ex for tag, ex in examples.items() if not ex.is_empty},
        qa=tuple(qa[:MAX_SCENARIO_QA]),
    )


def _in_letters(block: dict[str, Any], tag: str) -> dict[str, Any]:
    """`block` with only its lines in the letters of `tag`."""

    def right(value: Any) -> bool:
        return isinstance(value, str) and in_own_letters(value, tag)

    turns = block.get("turns")
    return {
        "turns": [t for t in (turns if isinstance(turns, list) else []) if right(t)],
        **{k: block.get(k) for k in ("confused", "stuck", "busy") if right(block.get(k))},
    }


async def write_step(
    ask: StepAsk,
    *,
    tenant_leg: TenantModelLeg | None,
    quota_exhausted: bool,
    timeout_s: float,
    allowed: str = "",
) -> JsonAnswer[StepWords]:
    """One step's words, or the ladder's refusal (metered by the caller). A shape problem
    gets the ladder's one repair round; what the checks find is the caller's to send back."""
    plan, step = ask.plan, ask.step
    first = plan.first is not None and step.key == plan.first.key
    close = plan.close is not None and step.key == plan.close.key

    def parse(raw: dict[str, Any], does: str | None = None) -> StepWords:
        return parsed_step(
            raw,
            does=does,
            languages=ask.languages,
            first=first,
            close=close,
            allowed=allowed,
            talks=not acting_step(ask),
            tells=only_tells(step),
        )

    return await ask_json(
        step_request(ask),
        STEP_INSTRUCTION,
        parse=parse,
        salvage=lambda raw: parse(raw, step.intent or step.name),
        keeps_cut=True,
        json_format=step_format(ask.languages),
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=STEP_MAX_TOKENS,
        task="step_words",
        timeout_s=timeout_s,
        repair_rounds=1,
        # A step is short enough for the standby's ceiling, so it may answer.
        standby_after_answer=True,
    )


# --- the parts outside the steps -------------------------------------------------------

FRAME_INSTRUCTION: Final = (
    f"You write the frame of the phone call script of an AI voice agent for {BUSINESS_FRAME}, "
    "in plain English, from the business, what the call is for and its steps. Return JSON: "
    "identity: one sentence on the agent's job in this business's own terms; goal: one "
    "sentence on what the person has from a good call, and what the business hopes for if it "
    "suits them, in the everyday words an owner would use, never sales words such as secure, "
    "qualify, convert or prospect; business_line: under 200 characters on what the "
    "business is, never a street address or PIN code; outbound_purpose: for a call the agent "
    "places, one sentence on why this person is called (what they did, or that it checks how "
    "they are getting on), never the task it will do, else empty; ending: one sentence on "
    "how the agent closes the call; objections: 2 to 5 "
    "things this business's callers really say against it, each with how the agent answers, "
    "only from the facts given; where the facts say nothing, the agent says plainly that it "
    "does not have that detail, and where a fact answers it the answer says that fact; each "
    "response in the call language given, as the agent says it. The ending only thanks and "
    "says goodbye, offering nothing and asking nobody to call. Never a discount or figure the "
    f"facts do not give. {OFFER_RULE} A place fact says only where the business is, never "
    "that a team there helps. Where the owner gives an answer, that answer is the response, "
    "in its meaning. Return ONLY JSON."
)

_FRAME_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_script_frame",
        "strict": True,
        "schema": _object(
            {
                "identity": {"type": "string"},
                "goal": {"type": "string"},
                "business_line": {"type": "string"},
                "outbound_purpose": {"type": "string"},
                "ending": {"type": "string"},
                "objections": {
                    "type": "array",
                    "items": _object(
                        {"objection": {"type": "string"}, "response": {"type": "string"}}
                    ),
                },
            }
        ),
    },
}


@dataclass(frozen=True, slots=True)
class Frame:
    identity: str = ""
    goal: str = ""
    business_line: str = ""
    outbound_purpose: str = ""
    ending: str = ""
    objections: tuple[Objection, ...] = ()

    def fields(self) -> dict[str, Any]:
        return {
            "identity": self.identity,
            "goal": self.goal,
            "business_line": self.business_line,
            "outbound_purpose": self.outbound_purpose,
            "ending": self.ending,
            "objections": list(self.objections),
        }


#: The questions the goal has the agent answer without saying how, in the frame's request.
DOUBTS_NOTE: Final = (
    "Callers will ask these, each an objection of its own: {asked} Say first what the facts say "
    "of it, all of it that helps them, then plainly what they do not say. Never only that "
    "somebody will tell them later."
)


def frame_request(
    brief: ScriptBrief,
    plan: ScriptPlan,
    main_task: str,
    sources: str,
    answers: Sequence[tuple[str, str]] = (),
    documents: Sequence[tuple[str, str]] = (),
    doubts: Sequence[str] = (),
) -> str:
    steps = "\n".join(f"{i}. {s.name}: {s.intent}" for i, s in enumerate(plan.steps, 1))
    owners = "; ".join(f'"{asked}": {said}' for asked, said in answers)
    shown = facts_for(brief.facts, f"{main_task} {steps} {owners} {' '.join(doubts)}")
    task = " ".join(main_task.split())[:TASK_BUDGET]
    about = f"{main_task} {steps}"
    found = passages(sources, about, shown=f"{task} {' '.join(steps.split())}")
    register = register_note(brief.language)
    return "\n".join(
        line
        for line in (
            f"Business: {brief.business_name or 'not given'}",
            "" if brief.why else brief.business_type_line(),
            "The agent places the calls." if brief.places_calls() else "The agent answers calls.",
            f"Call language: {brief.language}",
            f"How it is spoken on these calls: {register}" if register else "",
            *letters_notes(
                brief.language,
                f"{main_task}\n{sources}",
                business_name=brief.business_name,
                agent_name=brief.agent_name,
            ),
            GOAL_ONLY_NOTE if brief.why else brief.fit.brief_text(),
            f"What the call is for: {task}" if task else "",
            f"The owner's facts: {'; '.join(shown)}" if shown else "",
            fact_labels_rule(shown),
            f"More of what the owner wrote:\n{found}" if found else "",
            document_passages(documents, about),
            f"The steps:\n{steps}",
            f"The owner's answers to callers' questions, each an objection: {owners}"
            if owners
            else "",
            DOUBTS_NOTE.format(asked=" ".join(doubts)) if doubts else "",
            *booking_notes(brief),
            f"{PLACED_LATER_RULE}." if brief.places_calls() else "",
            f"{ANSWERED_CALL_RULE}." if brief.answers_calls() else "",
        )
        if line
    )


def parsed_frame(
    raw: dict[str, Any],
    *,
    placed: bool,
    language: str | None = None,
    allowed: str = "",
    lenient: bool = False,
) -> Frame:
    """`lenient`: a field that is wrong is left empty, for an answer its repair did not put right.
    A push-back answer that came back in English on a call in another language is left out: it
    is said as it is written, and the owner was warned of it and not told which one it was."""
    texts = {
        key: _text(raw.get(key), 200 if key == "business_line" else 1000)
        for key in ("identity", "goal", "business_line", "outbound_purpose", "ending")
    }
    wrong = {key: p for key, value in texts.items() if (p := english_problem(key, value))}
    if wrong and not lenient:
        raise UnusableAnswerError("; ".join(wrong.values()))
    texts |= dict.fromkeys(wrong, "")
    objections = tuple(
        Objection(objection=o, response=r)
        for row in (raw.get("objections") or [])[:MAX_SCRIPT_OBJECTIONS]
        if isinstance(row, dict)
        and (o := _text(row.get("objection"), 300))
        # Said to the caller as written, and no check of a script reads its words.
        and (r := everyday(_text(row.get("response"), 1000), language, allowed=allowed))
        and own_script_problem("response", r, language) is None
    )
    return Frame(
        identity=texts["identity"],
        goal=texts["goal"],
        business_line=texts["business_line"],
        outbound_purpose=texts["outbound_purpose"][:300] if placed else "",
        ending=texts["ending"],
        objections=objections[:5],
    )


async def write_frame(
    brief: ScriptBrief,
    plan: ScriptPlan,
    *,
    main_task: str,
    sources: str,
    tenant_leg: TenantModelLeg | None,
    quota_exhausted: bool,
    timeout_s: float,
    answers: Sequence[tuple[str, str]] = (),
    doubts: Sequence[str] = (),
    documents: Sequence[tuple[str, str]] = (),
    allowed: str = "",
) -> JsonAnswer[Frame]:
    placed = brief.places_calls()
    return await ask_json(
        frame_request(brief, plan, main_task, sources, answers, documents, doubts=doubts),
        FRAME_INSTRUCTION,
        parse=lambda raw: parsed_frame(
            raw, placed=placed, language=brief.language, allowed=allowed
        ),
        salvage=lambda raw: parsed_frame(
            raw, placed=placed, language=brief.language, allowed=allowed, lenient=True
        ),
        keeps_cut=True,
        json_format=_FRAME_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=2_000,
        task="step_frame",
        timeout_s=timeout_s,
    )


PARTS_INSTRUCTION: Final = (
    "You fix single lines of an AI phone agent's call script that failed a check. You are "
    "given each line with where it is and what failed. Return JSON: parts, one per line "
    "given, each with its path and the fixed text, changing only what the check named. A "
    "line in plain English stays in plain English; a line the agent says stays in the call "
    f"language as people speak it, starting with its point; {MARKDOWN_RULE}. Return ONLY JSON."
)

_PARTS_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_script_parts",
        "strict": True,
        "schema": _object(
            {
                "parts": {
                    "type": "array",
                    "items": _object({"path": {"type": "string"}, "text": {"type": "string"}}),
                }
            }
        ),
    },
}


def parts_request(
    lines: Sequence[tuple[str, str, Sequence[str]]],
    language: str,
    *,
    answered: bool = False,
    allowed: str = "",
) -> str:
    out = [f"Call language: {language}"]
    if register := register_note(language):
        out.append(f"How it is spoken on these calls: {register}")
    out += letters_notes(language, allowed)
    if answered:
        out.append(f"{ANSWERED_CALL_RULE}.")
        if any(path == "opening_line" for path, _said, _problems in lines):
            out.append(f"The opening_line {ANSWERED_OPENING_RULE}.")
    for path, said, problems in lines:
        out.append(f"{path}: {said}\n  failed: {'; '.join(problems)}")
    return "\n".join(out)


def parsed_parts(
    raw: dict[str, Any], paths: Sequence[str], *, language: str | None = None, allowed: str = ""
) -> dict[str, str]:
    wanted = set(paths)

    def said(path: str, value: Any) -> str:
        line = _text(value, 1000)
        # An opening may say a notice, which no code rewords (hard rule 5).
        return line if path in OPENING_FIELDS else everyday(line, language, allowed=allowed)

    out = {
        str(row.get("path")): said(str(row.get("path")), row.get("text"))
        for row in raw.get("parts") or []
        if isinstance(row, dict) and row.get("path") in wanted and _text(row.get("text"), 1000)
    }
    if not out:
        raise UnusableAnswerError("parts: give each line given, fixed, under its path")
    return out


async def write_parts(
    lines: Sequence[tuple[str, str, Sequence[str]]],
    *,
    language: str,
    tenant_leg: TenantModelLeg | None,
    quota_exhausted: bool,
    timeout_s: float,
    answered: bool = False,
    allowed: str = "",
) -> JsonAnswer[dict[str, str]]:
    """Lines outside the steps (a quick fact's answer, an objection's, the goal) fixed one by
    one, in one small request. `answered`: an Inbound line's, told what its calls are."""
    paths = [path for path, _said, _problems in lines]
    return await ask_json(
        parts_request(lines, language, answered=answered, allowed=allowed),
        PARTS_INSTRUCTION,
        parse=lambda raw: parsed_parts(raw, paths, language=language, allowed=allowed),
        json_format=_PARTS_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=1_500,
        task="step_parts",
        timeout_s=timeout_s,
    )


__all__ = [
    "ANY_TIME_NOTE",
    "BOOKING_NOTE",
    "CHECK_FIRST",
    "CLOSE_NOTE",
    "DEVICE_NOTE",
    "DOUBLED_PARTICLES_KEY",
    "FRAME_INSTRUCTION",
    "MIN_TURNS",
    "NO_BOOKING_NOTE",
    "NO_LEAD_IN_NOTE",
    "OFFER_RULE",
    "OPENING_NOTE",
    "OWN_LETTERS_NOTE",
    "PARTS_INSTRUCTION",
    "SCREEN_NOTE",
    "STEP_INSTRUCTION",
    "TAKE_ANY_TIME",
    "TALK_NOTE",
    "Frame",
    "StepAsk",
    "StepWords",
    "acting_step",
    "booking_notes",
    "document_passages",
    "doubled_particles",
    "everyday",
    "facts_for",
    "letters_notes",
    "parsed_frame",
    "parsed_parts",
    "parsed_step",
    "passages",
    "register_note",
    "screen_note",
    "screen_step",
    "step_format",
    "step_request",
    "time_rule",
    "undoubled",
    "write_frame",
    "write_parts",
    "write_step",
]
