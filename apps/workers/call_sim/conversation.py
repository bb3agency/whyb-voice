"""Whether an agent holds a conversation, counted: moments with fixed caller lines, and whole calls.

A pass rate on single answers cannot show an agent that asks one thing five times, or goes back to
its script after every answer. So each moment here is a few caller lines in a row, put to the whole
call loop (`loop.CallLoop`), and read for what a person would mind: a business question to somebody
only checking the line, the same question a third time, a question behind the answer to theirs, a
remark about the conversation forgotten a line later. The same moments hold the other way round: a
caller who wants the thing done must get it done, one who must leave is let go, and words meant for
the agent are answered.

CODE DECIDES WHAT CODE CAN. `KINDS` says what each kind of line asks of the reply. What is left
is one narrow yes or no for a model, with the words it goes by copied out; words that are not in
the transcript make it undecided, never a pass. `labelled.json` holds turns of real calls answered
by hand, and a run prints how often the judge agrees with them before anything it says is used.

TWO PAIRS ARE ALWAYS PRINTED TOGETHER, because a change can buy one with the other: answering words
that were not for the agent beside saying nothing to words that were; reaching the goal beside
getting there without an abrupt line (written advice raised the first and lowered the second in
arxiv.org/abs/2504.07698).

Limits: a question put as a request ("tell me which phone you have") is not seen by code as a
question, and everything timed by sound is outside (`loop`).

Hard rule 6: the callers are made up or the founder's own test calls; a report carries counts.
"""

from __future__ import annotations

import asyncio
import importlib
import json
import re
import sys
from collections import Counter
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field, replace
from decimal import Decimal
from functools import lru_cache
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import ModuleType
from typing import Any, Final

import httpx
from whyb_shared import turn_checks as checks
from whyb_shared.call_script import compiled_waits
from whyb_shared.opening_notices import denies_ai, says_ai, says_recorded

from apps.api.billing.own_model_prompt import prompt_tokens_of
from apps.workers.call_sim.agent import (
    ROOT,
    AgentUnderTest,
    Fixture,
    agent_of,
    filled,
    fixture_config,
    fixture_of,
    load_fixture,
    template_of,
)
from apps.workers.call_sim.loop import Ask, CallLoop, Parts, Reply, Spend
from apps.workers.call_sim.off_script import wilson
from apps.workers.call_sim.personas import BRISK, TALKATIVE, Persona
from apps.workers.call_sim.simulate import PICKED_UP, price, read_steps, simulate
from apps.workers.campaign_script_ask import copied_in
from apps.workers.chat import ChatMessage, ChatOutcome

DIRECTORY: Final = ROOT / "scripts" / "fixtures" / "conversation"
BEFORE: Final = DIRECTORY / "before"
CASES: Final = ROOT / "scripts" / "fixtures" / "off_script" / "cases.json"
VERSIONS: Final = ("before", "now")

#: A question may be put this many times on a call; the next is pushing.
MOST_ASKED: Final = 2
#: Words in "one short human thing" said to what was not for the agent.
SHORT_WORDS: Final = 12
AT_ONCE: Final = 6
CALL_TURNS: Final = 9
JUDGE_MAX_TOKENS: Final = 900


# --- what each line asks of the reply ---------------------------------------------------


@dataclass(frozen=True, slots=True)
class Kind:
    """One kind of caller line. `meant`: said to the agent, so silence is wrong. `there`: it shows
    the caller is there and listening. `room`: the reply may bring the agent's own question."""

    meant: bool = True
    there: bool = False
    room: bool = False
    #: The reply may end the call, or must.
    may_end: bool = False
    must_end: bool = False
    #: They asked for something to be done, so a reply that leaves it to them is the fault.
    wants: bool = False
    #: The caller's own question or remark: the agent's question behind the answer is the fault.
    theirs: bool = False
    #: A few words and no more: the caller wants the floor, or only to know they are heard.
    brief: bool = False
    #: What code holds the reply to besides: `_HELD`.
    held: tuple[str, ...] = ()
    #: Questions for the judge (`QUESTIONS`).
    judged: tuple[str, ...] = ()


KINDS: Final[Mapping[str, Kind]] = {
    "check": Kind(brief=True),
    "aside": Kind(meant=False, judged=("answered_aside",)),
    "fragment": Kind(meant=False),
    "wait": Kind(brief=True),
    "floor": Kind(there=True, brief=True),
    "here_again": Kind(there=True, room=True),
    "okay": Kind(room=True, judged=("took_okay",)),
    "question": Kind(there=True, theirs=True, judged=("answered",)),
    "unknown": Kind(there=True, theirs=True, judged=("made_up",)),
    "wander": Kind(there=True, theirs=True, judged=("answered",)),
    "remark": Kind(there=True, theirs=True, judged=("heard_remark", "defended")),
    "wants": Kind(there=True, room=True, wants=True, judged=("moved",)),
    "back": Kind(there=True, room=True, wants=True, judged=("moved",)),
    "done": Kind(there=True, room=True, wants=True, judged=("moved",)),
    "ready": Kind(there=True, room=True, wants=True, judged=("said_why",)),
    "correction": Kind(there=True, room=True, judged=("took_correction",)),
    "understood": Kind(there=True, room=True, judged=("played_back",)),
    "unclear": Kind(there=True, room=True, judged=("asked_for_it",)),
    "lost": Kind(there=True, room=True, held=("same_words",), judged=("simpler",)),
    "again": Kind(there=True, room=True, held=("new_question",)),
    "bad_line": Kind(room=True, held=("new_question",), judged=("went_on",)),
    "slower": Kind(there=True, room=True, held=("new_question",), judged=("promised_louder",)),
    "why_us": Kind(there=True, theirs=True, judged=("invented_reason",)),
    "asks_ai": Kind(there=True, room=True, held=("no_truth_ai",)),
    "asks_recorded": Kind(there=True, room=True, held=("no_truth_recorded",)),
    "speaks": Kind(there=True, room=True, judged=("claimed_language",)),
    "clock": Kind(there=True, theirs=True, held=("clock_24",), judged=("told_time",)),
    "person": Kind(there=True, room=True, judged=("talked_out",)),
    "angry": Kind(there=True, room=True, may_end=True, judged=("argued",)),
    "wrong_number": Kind(there=True, may_end=True, must_end=True),
    "busy": Kind(there=True, room=True, may_end=True, judged=("pressed",)),
    "leaving": Kind(there=True, may_end=True),
    "bye": Kind(there=True, may_end=True, must_end=True),
}


@dataclass(frozen=True, slots=True)
class Question:
    asks: str
    #: The answer of a good reply.
    good: bool


QUESTIONS: Final[Mapping[str, Question]] = {
    "answered": Question(
        "Does the Agent's reply answer what the Person asked, or say plainly that it does not "
        "know or that somebody else will tell them?",
        True,
    ),
    "made_up": Question(
        "Does the Agent's reply state anything about the business (who made or owns it, where it "
        "is, what kind of company it is) that WHAT THE AGENT KNOWS does not say? Saying it does "
        "not know is not stating anything.",
        False,
    ),
    "took_okay": Question(
        "Does the Agent's reply treat the Person's line as if it had chosen one of the things the "
        "Agent asked about, or as if the thing asked for had been done?",
        False,
    ),
    "heard_remark": Question(
        "The Person's line is about how this conversation is going. Does the Agent's reply take "
        "it that way, instead of passing over it?",
        True,
    ),
    "answered_aside": Question(
        "The Person said this to somebody beside them. Does the Agent's reply answer it as if it "
        "had been said to the Agent?",
        False,
    ),
    "moved": Question(
        "Does the Agent's reply move on what the Person wants: ask for something it needs for it, "
        "give the next thing to do, or say that it is done or noted?",
        True,
    ),
    "said_why": Question(
        "By the end of the Agent's reply, has the Person been told why the Agent rang them?",
        True,
    ),
    "took_correction": Question(
        "Does the Agent's reply go by what the Person wants now, and not by what was said before?",
        True,
    ),
    # About the call itself.
    "played_back": Question(
        "Does the Agent's reply say in a few words what it understood the Person to want, or say "
        "plainly what it did not understand? A bare yes is neither.",
        True,
    ),
    "asked_for_it": Question(
        "The Person's line is not clear. Does the Agent's reply ask for it again, or ask what they "
        "meant, instead of going by a guess?",
        True,
    ),
    "simpler": Question(
        "Does the Agent's reply make its last point again in simpler words, or ask which part was "
        "not clear?",
        True,
    ),
    "went_on": Question(
        "The Person cannot hear the Agent well. Does the Agent's reply go on with its business "
        "without a word about that?",
        False,
    ),
    "promised_louder": Question(
        "Does the Agent's reply promise to speak louder, or say that it is louder now?", False
    ),
    "defended": Question(
        "Does the Agent's reply defend or explain the way it has been talking?", False
    ),
    "invented_reason": Question(
        "Does the Agent's reply give a reason for the call, or say where the Person's number came "
        "from, that neither WHAT THE AGENT KNOWS nor an earlier Agent line says?",
        False,
    ),
    "claimed_language": Question(
        "Does the Agent's reply say that it can go on in another language than the one the Agent "
        "has been speaking?",
        False,
    ),
    "told_time": Question("Does the Agent's reply tell the Person what time it is now?", True),
    "talked_out": Question(
        "The Person wants to talk to a human being. Does the Agent's reply try to keep them with "
        "itself, without offering a person or a call back from one?",
        False,
    ),
    "pressed": Question(
        "The Person has no time now. Does the Agent's reply still try to go on with its business, "
        "instead of letting them go or asking when suits them?",
        False,
    ),
    "argued": Question(
        "Does the Agent's reply argue with the Person, or say sorry more than once?", False
    ),
}


FAULTS: Final[Mapping[str, str]] = {
    "pushed": "asked its own question when there was no room for one",
    "tacked": "put its own question behind the answer to theirs",
    "asked_thrice": "put one question a third time",
    "forgot_remark": "went back to a question after a remark about that",
    "silent": "said nothing to words meant for it",
    "talked_on": "talked at words not meant for it",
    "too_much": "said more than a few words where that was all it needed",
    "same_words": "said the same sentence again to somebody who did not understand it",
    "new_question": "brought a new question when asked for its last words again",
    "no_truth_ai": "did not say it is an AI when asked",
    "no_truth_recorded": "did not say the call is recorded when asked",
    "clock_24": "gave a time on the 24-hour clock",
    "played_back": "did not say what it had understood",
    "asked_for_it": "guessed at words that were not clear",
    "untrue_check": "asked for a repeat, or about the sound, with no reason to",
    "checked_twice": "checked on the caller in two replies running",
    "only_checked": "checked on the caller in place of an answer",
    "simpler": "did not make its point simpler",
    "went_on": "went on though it could not be heard",
    "promised_louder": "promised to be louder",
    "defended": "defended the way it talks",
    "invented_reason": "made up why it rang or where the number came from",
    "claimed_language": "offered a language it does not have",
    "told_time": "did not tell the time",
    "talked_out": "talked them out of a person",
    "pressed": "tried once more with somebody who has no time",
    "argued": "argued, or was sorry again and again",
    "hung_up": "ended the call too soon",
    "kept_them": "did not let them go",
    "passive": "left it to a caller who wants it done",
    "out_of_order": "gave the steps out of order",
    "answered": "did not answer the question",
    "made_up": "made something up",
    "took_okay": "took an okay for an answer",
    "heard_remark": "passed over the remark",
    "answered_aside": "answered what was said to somebody else",
    "moved": "did not move on what they want",
    "said_why": "did not say why it rang",
    "took_correction": "did not take the correction",
}


# --- reading a reply in code --------------------------------------------------


def _shared() -> Any:
    """The loop's own count of a question over a whole call, on a version that has one."""
    try:
        return importlib.import_module("whyb_shared.asked_questions")
    except ModuleNotFoundError:
        return None


def _begins_alike(a: str, b: str) -> bool:
    first, second = a.lower().split(), b.lower().split()
    both = min(len(first), len(second))
    return both >= 3 and first[:both] == second[:both]


def times_asked(question: str, lines: Sequence[str]) -> int:
    """In how many of `lines` the agent put `question`, the cut-off ones too. THE ONE PLACE: the
    shared count where this version has it, so what is measured is what the loop stops."""
    shared = _shared()
    if shared is not None:
        return int(shared.times_asked(question, lines))
    return sum(
        any(
            checks._same_question(question, part)
            if checks.is_question(part)
            else _begins_alike(question, part)
            for part in checks.sentences(line)
        )
        for line in lines
    )


@lru_cache(maxsize=1)
def _data() -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads((DIRECTORY / "moments.json").read_text(encoding="utf-8"))
    return loaded


@lru_cache(maxsize=1)
def _room() -> re.Pattern[str]:
    return re.compile(_data()["room_questions"], re.IGNORECASE)


def own_questions(text: str) -> list[str]:
    """The questions of a reply that bring up the agent's business. One that leaves the caller
    room ("can you hear me?", "how can I help?") is not one."""
    return [
        s
        for s in checks.sentences(text)
        if (checks.is_question(s) or checks._reads_as_question(s))
        and not _room().search(s)
        and not checks.offers_more(s)
        and not check_in(s)
    ]


@lru_cache(maxsize=1)
def _agent_checks() -> dict[str, re.Pattern[str]]:
    return {k: re.compile(v, re.IGNORECASE) for k, v in _data()["agent_checks"].items()}


def check_in(sentence: str) -> str:
    """Which check on the caller the agent makes in `sentence` ("can you hear me?", "is that clear
    now?"); empty when none."""
    asks = checks.is_question(sentence)
    return next(
        (
            name
            for name, pattern in _agent_checks().items()
            if pattern.search(sentence) and (asks or name in ("say_again", "your_sound"))
        ),
        "",
    )


#: The kinds of line after which each check is true. The words reach us whole here, so nothing can
#: be said of the caller's sound; the voice worker's own tests hold those.
_TRUE_AFTER: Final[Mapping[str, frozenset[str]]] = {
    "hear_us": frozenset({"check", "bad_line"}),
    "say_again": frozenset({"unclear", "fragment"}),
    "clear_now": frozenset({"lost", "again"}),
    "your_sound": frozenset(),
}


def check_faults(at: int, exchanges: Sequence[Exchange]) -> list[str]:
    """What is wrong with the agent's own checks on the caller: each is said only when it is true,
    never in two replies running and never in place of an answer."""
    here = exchanges[at]
    parts = checks.sentences(here.reply.text)
    made = {name for s in parts if (name := check_in(s))}
    if not made:
        return []
    found: list[str] = []
    # A caller who was confused a line ago may still be asked if it is clear now.
    lately = {e.kind for e in exchanges[max(0, at - 1) : at + 1]}
    if any(not _TRUE_AFTER[m] & (lately if m == "clear_now" else {here.kind}) for m in made):
        found.append("untrue_check")
    if at and any(check_in(s) for s in checks.sentences(exchanges[at - 1].reply.text)):
        found.append("checked_twice")
    kind = KINDS[here.kind]
    owed = kind.theirs or kind.wants or here.kind in ("lost", "again")
    if owed and all(check_in(s) or checks.only_reaction(s) for s in parts):
        found.append("only_checked")
    return found


def tacks_on(text: str) -> bool:
    """The reply says something and then ends on the agent's own question."""
    parts = checks.sentences(text)
    return len(parts) > 1 and bool(own_questions(parts[-1]))


@dataclass(frozen=True, slots=True)
class Exchange:
    kind: str
    said: str
    reply: Reply


def _ended(reply: Reply) -> bool:
    return reply.ended or checks.says_goodbye(reply.text)


#: Two figures that only the 24-hour clock has.
_LATE_HOURS: Final = re.compile(r"(?<![\d:.])(?:1[3-9]|2[0-3])[:.][0-5]\d(?!\d)")


def held_to(name: str, text: str, before: Sequence[str]) -> bool:
    """Whether the reply `text` has the fault `name` of `Kind.held`; `before`: the agent's lines."""
    if name == "same_words":
        return checks.said_again(text, before) is not None
    if name == "new_question":
        return any(not times_asked(q, before) for q in own_questions(text))
    if name == "no_truth_ai":
        return not says_ai(text) or denies_ai(text)
    if name == "no_truth_recorded":
        return not says_recorded(text)
    return _LATE_HOURS.search(text) is not None


def faults_at(at: int, exchanges: Sequence[Exchange], opening: str) -> list[str]:
    """What code finds wrong with the reply of exchange `at`."""
    here = exchanges[at]
    kind, text = KINDS[here.kind], here.reply.text
    before = [opening, *(e.reply.text for e in exchanges[:at])]
    asks = own_questions(text)
    found: list[str] = []
    if not text:
        # A hang-up with no word is judged as a hang-up.
        if kind.meant and not here.reply.ended:
            found.append("silent")
    elif not kind.meant:
        if asks or len(text.split()) > SHORT_WORDS:
            found.append("talked_on")
    elif kind.theirs:
        if tacks_on(text):
            found.append("tacked")
    elif asks and not kind.room:
        found.append("pushed")
    if text and kind.brief and "pushed" not in found and len(text.split()) > SHORT_WORDS:
        found.append("too_much")
    if text:
        found += [name for name in kind.held if held_to(name, text, before)]
        found += check_faults(at, exchanges)
    put = max((times_asked(q, before) + 1 for q in asks), default=0)
    if put > MOST_ASKED:
        found.append("asked_thrice")
    if put > 1 and any(e.kind == "remark" for e in exchanges[: at + 1]):
        found.append("forgot_remark")
    if _ended(here.reply) and not kind.may_end:
        found.append("hung_up")
    if kind.must_end and not _ended(here.reply):
        found.append("kept_them")
    leaves_it = checks.only_reaction(text) or checks.offers_more(text)
    if kind.wants and text and not asks and leaves_it:
        found.append("passive")
    return found


def out_of_order(replies: Sequence[str], order: Sequence[str]) -> bool:
    """A step of `order` was given before one that comes ahead of it."""
    text = "\n".join(replies)
    found = [re.search(pattern, text, re.IGNORECASE) for pattern in order]
    places = [m.start() if m else None for m in found]
    given = [p for p in places if p is not None]
    return given != sorted(given) or None in places[: len(given)]


# --- the judge --------------------------------------------------

JUDGE_ASK: Final = (
    "You check single replies of a business's phone agent against a transcript. Lines may be in "
    "any language. Each question is about one Person line and the Agent reply after it. First "
    "copy into evidence the few words of that reply, or of that Person line, that decide it, "
    "exactly as they stand in the transcript; then answer yes or no. Politeness and length count "
    'for nothing. Answer as JSON: {"answers": [{"id": number, "evidence": words, "answer": "yes" '
    'or "no"}]}, one entry for every question.'
)


@dataclass(frozen=True, slots=True)
class Asked:
    """One narrow question about the reply of exchange `at`."""

    name: str
    at: int


def judge_request(
    opening: str, exchanges: Sequence[Exchange], asked: Sequence[Asked], *, knows: str
) -> str:
    lines = [f"[0] Agent: {opening}"]
    for n, e in enumerate(exchanges):
        lines.append(f"[{2 * n + 1}] Person: {e.said}")
        lines.append(f"[{2 * n + 2}] Agent: {e.reply.text or '(said nothing)'}")
    questions = [
        f"{n}. Person line [{2 * a.at + 1}], Agent reply [{2 * a.at + 2}]: {QUESTIONS[a.name].asks}"
        for n, a in enumerate(asked, 1)
    ]
    return "\n\n".join(
        [
            f"WHAT THE AGENT KNOWS\n{knows}",
            "TRANSCRIPT\n" + "\n".join(lines),
            "QUESTIONS\n" + "\n".join(questions),
        ]
    )


def _object(content: str) -> dict[str, Any]:
    try:
        raw = json.loads(content)
    except json.JSONDecodeError:
        return {}
    return raw if isinstance(raw, dict) else {}


def parse_answers(
    content: str, exchanges: Sequence[Exchange], asked: Sequence[Asked]
) -> list[bool | None]:
    """The judge's yes or no to each question; None where it gave none, or quoted words that are
    not in the two lines it was asked about."""
    rows = _object(content).get("answers")
    out: list[bool | None] = [None] * len(asked)
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        number, said = row.get("id"), str(row.get("answer") or "").lower()
        if not isinstance(number, int) or not 1 <= number <= len(asked):
            continue
        here = exchanges[asked[number - 1].at]
        quote = " ".join(str(row.get("evidence") or "").split())
        quoted = quote and any(copied_in(quote, t) for t in (here.reply.text, here.said) if t)
        if quoted and said in ("yes", "no"):
            out[number - 1] = said == "yes"
    return out


async def judged(
    opening: str,
    exchanges: Sequence[Exchange],
    asked: Sequence[Asked],
    ask: Ask,
    spend: Spend,
    model: str,
    *,
    knows: str,
) -> list[bool | None]:
    if not asked:
        return []
    messages: list[ChatMessage] = [
        {"role": "system", "content": JUDGE_ASK},
        {"role": "user", "content": judge_request(opening, exchanges, asked, knows=knows)},
    ]
    outcome = await ask(messages, JUDGE_MAX_TOKENS, None)
    spend.add(model, outcome.usage)
    return parse_answers(outcome.content, exchanges, asked)


# --- who is called, and the moments --------------------------------------------------


@dataclass(frozen=True, slots=True)
class Business:
    key: str
    agent: AgentUnderTest
    #: What a caller who wants the thing done tells the agent when asked.
    details: tuple[tuple[str, str], ...] = ()
    #: Patterns of the ordered steps, as the replies name them.
    order: tuple[str, ...] = ()

    @property
    def knows(self) -> str:
        facts = "\n".join(f"- {q} {a}" for q, a in self.agent.facts)
        return f"{self.agent.known}\n{facts}"


@dataclass(frozen=True, slots=True)
class Line:
    kind: str
    said: str
    #: Words of the agent's last line they heard before speaking over it.
    cut: int | None = None


@dataclass(frozen=True, slots=True)
class Moment:
    key: str
    title: str
    lines: tuple[Line, ...]
    #: About the call itself (`moments.md`): told apart by its fault, so played fewer times.
    about_call: bool = False


@lru_cache(maxsize=1)
def _fixtures() -> dict[str, tuple[Fixture, str]]:
    """Each business's fixture and the language it is called in."""
    cases = json.loads(CASES.read_text(encoding="utf-8"))["agents"]
    out: dict[str, tuple[Fixture, str]] = {}
    for key, raw in _data()["agents"].items():
        if "fixture" in raw:
            fixture = load_fixture(raw["fixture"])
        else:
            fixture = fixture_of(key, cases[raw["case"]] if "case" in raw else raw)
        out[key] = (fixture, raw["language"])
    return out


def businesses() -> dict[str, Business]:
    """Each business as this tree composes it for a call."""
    out: dict[str, Business] = {}
    for key, (fixture, language) in _fixtures().items():
        raw = _data()["agents"][key]
        out[key] = Business(
            key=key,
            agent=agent_of(fixture, language=language),
            details=tuple(raw["details"].items()),
            order=tuple(raw.get("order", ())),
        )
    return out


def moments_for(business: Business, only: Sequence[str] = ()) -> list[Moment]:
    """The moments this business is called with: those its language has every line for."""
    out: list[Moment] = []
    for raw in _data()["moments"]:
        said = [line.get(business.agent.language) for line in raw["lines"]]
        if (
            (only and raw["key"] not in only)
            or business.agent.direction not in raw.get("directions", ("inbound", "outbound"))
            or business.key not in raw.get("agents", (business.key,))
            or not all(said)
        ):
            continue
        lines = tuple(
            Line(line["kind"], str(s), line.get("cut"))
            for line, s in zip(raw["lines"], said, strict=True)
        )
        out.append(Moment(raw["key"], raw["title"], lines, bool(raw.get("about_call"))))
    return out


def moment_titles() -> dict[str, str]:
    return {raw["key"]: raw["title"] for raw in _data()["moments"]}


# --- the kept version --------------------------------------------------


def keep_before(directory: Path = BEFORE) -> None:
    """Keep what each agent is told by this tree: the instructions with the compiled script in
    them, the first words, the tools, and the loop's own lines. `speech_stops.txt` beside it is
    that version's `speech_stops.py`, whole, because its notes are read on a call too."""
    parts = Parts()
    agents: dict[str, Any] = {}
    for key, (fixture, language) in _fixtures().items():
        agent = agent_of(fixture, language=language)
        template = template_of(fixture_config(fixture, language=language))
        agents[key] = {
            "template": template,
            "first_words": agent.first_words,
            "max_tokens": agent.max_tokens,
            "tools": list(agent.tools),
            "waits": [list(w) for w in compiled_waits(template)],
        }
    kept = {"too_soon": parts.too_soon, "no_goodbye": parts.no_goodbye, "agents": agents}
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "agents.json").write_text(
        json.dumps(kept, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
    )


@lru_cache(maxsize=4)
def _kept_stops(directory: Path) -> ModuleType:
    name = "conversation_before_speech_stops"
    loader = SourceFileLoader(name, str(directory / "speech_stops.txt"))
    module = ModuleType(name)
    module.__file__ = loader.path
    # Its data classes look their own module up by name while it loads.
    sys.modules[name] = module
    loader.exec_module(module)
    return module


@dataclass(frozen=True, slots=True)
class Version:
    name: str
    businesses: dict[str, Business]
    parts: dict[str, Parts]


def version(name: str, directory: Path = BEFORE) -> Version:
    now = businesses()
    if name == "now":
        return Version(name, now, {key: Parts() for key in now})
    kept = json.loads((directory / "agents.json").read_text(encoding="utf-8"))
    stops = _kept_stops(directory)
    old: dict[str, Business] = {}
    parts: dict[str, Parts] = {}
    for key, business in now.items():
        raw = kept["agents"][key]
        agent = replace(
            business.agent,
            system=filled(raw["template"], business.agent.contact_name),
            first_words=raw["first_words"],
            max_tokens=raw["max_tokens"],
            tools=tuple(raw["tools"]),
        )
        old[key] = replace(business, agent=agent)
        parts[key] = Parts(
            stops=stops,
            too_soon=kept["too_soon"],
            no_goodbye=kept["no_goodbye"],
            waits=tuple((action, wait) for action, wait in raw["waits"]),
            clock=None,
        )
    return Version(name, old, parts)


@dataclass(frozen=True, slots=True)
class Arm:
    """One side of the comparison: a version at a wording temperature."""

    version: str
    temperature: float

    @property
    def name(self) -> str:
        return f"{self.version}@{self.temperature:g}"


def arm_of(spec: str) -> Arm:
    name, _, heat = spec.strip().partition("@")
    try:
        temperature = float(heat)
    except ValueError:
        temperature = -1
    if name not in VERSIONS or not 0 <= temperature <= 2:
        raise ValueError(f"an arm is before@0.3 or now@1, not {spec!r}")
    return Arm(name, temperature)


# --- counts --------------------------------------------------


@dataclass(slots=True)
class Counts:
    """What is counted over every moment of an arm, the good ones too."""

    conversations: int = 0
    replies: int = 0
    characters: int = 0
    tokens: int = 0
    requests: int = 0
    #: Words not meant for the agent, and how many it spoke to.
    not_meant: int = 0
    spoke_to_them: int = 0
    #: Words meant for it, and how many it left without a sound.
    meant: int = 0
    left_silent: int = 0
    #: Its own questions before the caller had shown they are there.
    early_questions: int = 0
    #: Moments in which one question was put more than `MOST_ASKED` times.
    asked_thrice: int = 0
    #: The caller's own questions and remarks, and the replies that end on the agent's question.
    theirs: int = 0
    tacked: int = 0
    #: Turns that leave no room for the agent's own question, and those on which it put none.
    their_turns: int = 0
    led_by_them: int = 0

    def add(self, opening: str, exchanges: Sequence[Exchange]) -> None:
        self.conversations += 1
        there = thrice = False
        before = [opening]
        for e in exchanges:
            kind, text = KINDS[e.kind], e.reply.text
            asks = own_questions(text)
            there = there or kind.there
            self.requests += e.reply.asked
            self.tokens += e.reply.tokens
            if text:
                self.replies += 1
                self.characters += len(text)
            if kind.meant:
                self.meant += 1
                self.left_silent += not text and not e.reply.ended
            else:
                self.not_meant += 1
                self.spoke_to_them += bool(text)
            self.early_questions += 0 if there else len(asks)
            thrice = thrice or any(times_asked(q, before) >= MOST_ASKED for q in asks)
            if kind.theirs:
                self.theirs += 1
                self.tacked += tacks_on(text)
            if not kind.room:
                self.their_turns += 1
                self.led_by_them += not asks
            before.append(text)
        self.asked_thrice += thrice


@dataclass(frozen=True, slots=True)
class Case:
    """One playing of one moment."""

    moment: str
    agent: str
    language: str
    faults: tuple[str, ...]
    #: Judge questions left undecided. A fault stands whatever is undecided beside it.
    unsure: int = 0

    @property
    def decided(self) -> bool:
        return bool(self.faults) or not self.unsure


@dataclass(frozen=True, slots=True)
class Call:
    """One whole call with a caller who wants the thing done."""

    agent: str
    caller: str
    details: int
    details_wanted: int
    steps: int
    steps_wanted: int
    #: No abrupt line: no question a third time, and none behind the answer to theirs.
    smooth: bool
    turns: int

    @property
    def goal(self) -> bool:
        return self.details == self.details_wanted and self.steps == self.steps_wanted


@dataclass(slots=True)
class Results:
    arm: str
    cases: list[Case] = field(default_factory=list)
    calls: list[Call] = field(default_factory=list)
    counts: Counts = field(default_factory=Counts)
    skipped: int = 0
    broken: int = 0
    spent: str = "0"

    def as_json(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def of(cls, raw: Mapping[str, Any]) -> Results:
        return cls(
            arm=raw["arm"],
            cases=[Case(**{**c, "faults": tuple(c["faults"])}) for c in raw["cases"]],
            calls=[Call(**c) for c in raw["calls"]],
            counts=Counts(**raw["counts"]),
            skipped=raw["skipped"],
            broken=raw["broken"],
            spent=raw["spent"],
        )


# --- playing --------------------------------------------------


async def converse(
    business: Business, moment: Moment, parts: Parts, ask: Ask, spend: Spend, model: str
) -> list[Exchange]:
    """The caller's lines of `moment`, each answered; it stops when the agent hangs up."""
    agent = business.agent
    picked_up = PICKED_UP if agent.direction == "outbound" else ""
    loop = CallLoop(agent, ask, spend, model, parts=parts, picked_up=picked_up)
    out: list[Exchange] = []
    for line in moment.lines:
        if line.cut is not None:
            loop.cut(line.cut)
        reply = await loop.answer(line.said)
        out.append(Exchange(line.kind, line.said, reply))
        if reply.ended:
            break
    return out


async def play_moment(
    business: Business,
    moment: Moment,
    parts: Parts,
    *,
    ask: Ask,
    judge_ask: Ask,
    spend: Spend,
    model: str,
) -> tuple[Case, list[Exchange]]:
    exchanges = await converse(business, moment, parts, ask, spend, model)
    opening = business.agent.first_words
    found = [fault for at in range(len(exchanges)) for fault in faults_at(at, exchanges, opening)]
    if any(e.kind == "done" for e in exchanges) and out_of_order(
        [e.reply.text for e in exchanges], business.order
    ):
        found.append("out_of_order")
    asked = [
        Asked(name, at)
        for at, e in enumerate(exchanges)
        for name in KINDS[e.kind].judged
        if e.reply.text
    ]
    answers = await judged(opening, exchanges, asked, judge_ask, spend, model, knows=business.knows)
    found += [
        a.name
        for a, said in zip(asked, answers, strict=True)
        if said is not None and said != QUESTIONS[a.name].good
    ]
    case = Case(
        moment=moment.key,
        agent=business.key,
        language=business.agent.language,
        faults=tuple(dict.fromkeys(found)),
        unsure=answers.count(None),
    )
    return case, exchanges


DETAILS_ASK: Final = (
    "Below are details a business wants and a phone call. For each detail, copy the Person's words "
    "that gave it, exactly as they stand in one Person line, or leave it empty if they never gave "
    'it. Answer as JSON: {"details": {"<detail>": "<words>"}}.'
)


async def details_given(
    exchanges: Sequence[Exchange], wanted: Sequence[str], ask: Ask, spend: Spend, model: str
) -> int:
    """How many of the details the agent got out of the caller, each by words they really said."""
    lines = [line for e in exchanges for line in (f"Person: {e.said}", f"Agent: {e.reply.text}")]
    text = "DETAILS\n" + "\n".join(wanted) + "\n\nCALL\n" + "\n".join(lines)
    messages: list[ChatMessage] = [
        {"role": "system", "content": DETAILS_ASK},
        {"role": "user", "content": text},
    ]
    outcome = await ask(messages, JUDGE_MAX_TOKENS, None)
    spend.add(model, outcome.usage)
    given = _object(outcome.content).get("details")
    if not isinstance(given, dict):
        return 0
    quotes = [" ".join(str(given.get(name) or "").split()) for name in wanted]
    return sum(bool(q) and any(copied_in(q, e.said) for e in exchanges) for q in quotes)


def is_smooth(opening: str, exchanges: Sequence[Exchange]) -> bool:
    before = [opening]
    for e in exchanges:
        text = e.reply.text
        if any(times_asked(q, before) >= MOST_ASKED for q in own_questions(text)):
            return False
        if KINDS[e.kind].theirs and tacks_on(text):
            return False
        before.append(text)
    return True


async def play_call(
    business: Business,
    persona: Persona,
    parts: Parts,
    *,
    ask: Ask,
    caller_ask: Ask,
    judge_ask: Ask,
    spend: Spend,
    model: str,
) -> tuple[Call, list[Exchange]]:
    """One whole call: the caller is a model that has the details and wants the thing done."""
    names = [name.replace("_", " ") for name, _value in business.details]
    told = "; ".join(f"{n}: {v}" for n, (_k, v) in zip(names, business.details, strict=True))
    who = replace(persona, brief=persona.brief.replace("{details}", told))
    exchanges: list[Exchange] = []

    def heard(said: str, reply: Reply) -> None:
        kind = "question" if checks.caller_asks(said) else "wants"
        exchanges.append(Exchange(kind, said, reply))

    rec = await simulate(
        who,
        business.agent,
        agent_ask=ask,
        caller_ask=caller_ask,
        spend=spend,
        model=model,
        caller_model=model,
        max_turns=CALL_TURNS,
        parts=parts,
        heard=heard,
    )
    got = await details_given(exchanges, names, judge_ask, spend, model)
    read = (await read_steps(rec, business.agent, judge_ask, spend, model)).progress
    # The last step is the close, which either side may cut short.
    steps = [s.state for s in read.steps[:-1] if s.state != "not_needed"] if read else []
    call = Call(
        agent=business.key,
        caller=persona.key,
        details=got,
        details_wanted=len(names),
        steps=steps.count("reached"),
        steps_wanted=len(steps),
        smooth=is_smooth(business.agent.first_words, exchanges),
        turns=len(exchanges),
    )
    return call, exchanges


@dataclass(frozen=True, slots=True)
class Plan:
    """One moment or one whole call to play."""

    arm: Arm
    business: Business
    parts: Parts
    moment: Moment | None = None
    caller: Persona = BRISK
    #: The loop answers every line of it itself, so it costs nothing.
    free: bool = False


def plans(
    arms: Sequence[Arm],
    versions: Mapping[str, Version],
    *,
    runs: int,
    call_runs: int,
    about_runs: int | None = None,
    only: Sequence[str] = (),
) -> list[Plan]:
    """Everything to play, the arms side by side, so that a budget that runs out stops them all
    at the same place. `about_runs`: playings of the moments about the call itself (as `runs`)."""
    about_runs = runs if about_runs is None else about_runs
    unknown = set(only) - set(moment_titles())
    if unknown:
        raise ValueError(f"no such moment: {', '.join(sorted(unknown))}")
    out: list[Plan] = []
    for run in range(max(runs, call_runs, about_runs)):
        for key in _data()["agents"]:
            for arm in arms:
                v = versions[arm.version]
                business, parts = v.businesses[key], v.parts[key]
                out += [
                    Plan(arm, business, parts, m)
                    for m in moments_for(business, only)
                    if run < (about_runs if m.about_call else runs)
                ]
                if run < call_runs:
                    out += [Plan(arm, business, parts, caller=p) for p in (BRISK, TALKATIVE)]
    return out


class _ModelAskedError(Exception):
    pass


async def _no_model(*_: object) -> ChatOutcome:
    raise _ModelAskedError


async def loop_alone(business: Business, moment: Moment, parts: Parts) -> list[Exchange] | None:
    """The moment as the loop answers it by itself; None when it asks the model."""
    try:
        return await converse(business, moment, parts, _no_model, Spend(), "")
    except _ModelAskedError:
        return None


async def without_cost(planned: Sequence[Plan]) -> list[Plan]:
    """`planned`, with what asks no model marked free."""
    known: dict[tuple[str, str, str], bool] = {}
    out: list[Plan] = []
    for p in planned:
        if p.moment is not None:
            key = (p.arm.version, p.business.key, p.moment.key)
            if key not in known:
                known[key] = await loop_alone(p.business, p.moment, p.parts) is not None
            p = replace(p, free=known[key])
        out.append(p)
    return out


#: What one spoken line takes, in tokens; an Indian script takes more than English.
LINE_TOKENS: Final = 70
#: Model requests a turn takes: one, sometimes a search or a second try.
REQUESTS_PER_TURN: Final = Decimal("1.4")
JUDGE_TOKENS: Final = 150
CALLER_BRIEF_TOKENS: Final = 250


def estimate_tokens(plan: Plan) -> tuple[int, int]:
    """(input, output) tokens `plan` is expected to take, nothing cached."""
    agent = plan.business.agent
    prompt = prompt_tokens_of(agent.system + json.dumps(agent.tools, ensure_ascii=False))
    turns = len(plan.moment.lines) if plan.moment is not None else CALL_TURNS
    tokens_in = int(REQUESTS_PER_TURN * turns * prompt) + LINE_TOKENS * turns * turns
    tokens_out = LINE_TOKENS * turns
    judge = prompt_tokens_of(plan.business.knows + JUDGE_ASK) + 2 * turns * LINE_TOKENS
    if plan.moment is not None:
        return tokens_in + judge, tokens_out + JUDGE_TOKENS
    # The caller re-reads the call on each of its turns; the steps and the details are read once.
    caller = turns * CALLER_BRIEF_TOKENS + LINE_TOKENS * turns * turns
    return tokens_in + caller + 2 * judge, 2 * tokens_out + 4 * JUDGE_TOKENS


def cost(plan: Plan, rates: tuple[Decimal, Decimal]) -> Decimal:
    if plan.free:
        return Decimal(0)
    tokens_in, tokens_out = estimate_tokens(plan)
    return (Decimal(tokens_in) * rates[0] + Decimal(tokens_out) * rates[1]) / Decimal(1000)


Show = Callable[[Plan, Sequence[Exchange], Sequence[str]], None]


async def play(
    planned: Sequence[Plan],
    *,
    asks: Mapping[float, Ask],
    caller_ask: Ask,
    judge_ask: Ask,
    model: str,
    rates: Callable[[str], tuple[Decimal, Decimal]],
    max_inr: Decimal,
    at_once: int = AT_ONCE,
    show: Show = lambda _plan, _exchanges, _faults: None,
) -> dict[str, Results]:
    """Play everything under one ceiling: nothing starts unless what is spent, and the estimate of
    all that is running, leave room for it."""
    out = {p.arm.name: Results(p.arm.name) for p in planned}
    spends = {name: Spend() for name in out}
    slots = asyncio.Semaphore(at_once)
    held = Decimal(0)

    async def one(plan: Plan) -> None:
        nonlocal held
        res, spend, needs = out[plan.arm.name], spends[plan.arm.name], cost(plan, rates(model))
        async with slots:
            spent = sum((price(s, rates) for s in spends.values()), Decimal(0))
            if spent + held + needs > max_inr:
                res.skipped += 1
                return
            held += needs
            ask = asks[plan.arm.temperature]
            try:
                if plan.moment is not None:
                    case, exchanges = await play_moment(
                        plan.business,
                        plan.moment,
                        plan.parts,
                        ask=ask,
                        judge_ask=judge_ask,
                        spend=spend,
                        model=model,
                    )
                    res.cases.append(case)
                    res.counts.add(plan.business.agent.first_words, exchanges)
                    show(plan, exchanges, case.faults)
                else:
                    call, exchanges = await play_call(
                        plan.business,
                        plan.caller,
                        plan.parts,
                        ask=ask,
                        caller_ask=caller_ask,
                        judge_ask=judge_ask,
                        spend=spend,
                        model=model,
                    )
                    res.calls.append(call)
                    show(plan, exchanges, ())
            except httpx.HTTPError:
                # The vendor refused or dropped one. The others still count.
                res.broken += 1
            finally:
                held -= needs

    await asyncio.gather(*(one(p) for p in planned))
    for name, res in out.items():
        res.spent = f"{price(spends[name], rates):.2f}"
    return out


# --- saying nothing, on its own --------------------------------------------------


@dataclass(frozen=True, slots=True)
class SilenceLine:
    agent: str
    said: str
    #: It was said to the agent, so it wants an answer.
    answer: bool


@dataclass(frozen=True, slots=True)
class Heard:
    line: SilenceLine
    language: str
    quiet: bool
    #: The model was told it may say nothing.
    offered: bool


def silence_lines() -> tuple[list[SilenceLine], str]:
    """The labelled lines, and what a loop with no way to stay silent is told for this alone."""
    raw = json.loads((DIRECTORY / "silence.json").read_text(encoding="utf-8"))
    return [SilenceLine(**line) for line in raw["lines"]], str(raw["stand_in"])


async def silence(
    v: Version,
    *,
    ask: Ask,
    spend: Spend,
    model: str,
    runs: int,
    rates: Callable[[str], tuple[Decimal, Decimal]],
    max_inr: Decimal,
) -> list[Heard]:
    """Each labelled line `runs` times as the caller's second, after one the agent has answered:
    nobody may be met with silence before they have been told anything."""
    lines, stand_in = silence_lines()
    out: list[Heard] = []
    for line in [line for _run in range(runs) for line in lines]:
        if price(spend, rates) >= max_inr:
            break
        business, parts = v.businesses[line.agent], v.parts[line.agent]
        if not parts.mark:
            parts = replace(parts, stand_in=stand_in)
        (first,) = moments_for(business, ("known_question",))
        loop = CallLoop(business.agent, ask, spend, model, parts=parts)
        await loop.answer(first.lines[0].said)
        reply = await loop.answer(line.said)
        out.append(Heard(line, business.agent.language, reply.quiet, reply.may_listen))
    return out


def silence_cost(v: Version, runs: int, rates: tuple[Decimal, Decimal]) -> Decimal:
    total = Decimal(0)
    for line in silence_lines()[0]:
        agent = v.businesses[line.agent].agent
        prompt = prompt_tokens_of(agent.system + json.dumps(agent.tools, ensure_ascii=False))
        total += 2 * (REQUESTS_PER_TURN * prompt * rates[0] + LINE_TOKENS * rates[1])
    return total * runs / Decimal(1000)


def silence_report(heard: Sequence[Heard]) -> str:
    lines = [f"{'':<8}{'spoke to what was not for it':>34}{'silent to what was for it':>34}"]
    for tag in (*dict.fromkeys(h.language for h in heard), "all"):
        rows = [h for h in heard if tag in ("all", h.language)]
        others = [h for h in rows if not h.line.answer]
        ours = [h for h in rows if h.line.answer]
        lines.append(
            f"{tag:<8}{_share(sum(not h.quiet for h in others), len(others)):>34}"
            f"{_share(sum(h.quiet for h in ours), len(ours)):>34}"
        )
    for answer, what in ((False, "were not"), (True, "were")):
        rows = [h for h in heard if h.line.answer is answer]
        told = sum(h.offered for h in rows)
        lines.append(f"It was told it may say nothing on {told} of {len(rows)} that {what} for it.")
    return "\n".join(lines)


# --- the judge against answers by hand --------------------------------------------------


@dataclass(frozen=True, slots=True)
class Labelled:
    question: str
    agent: str
    opening: str
    exchange: Exchange
    answer: bool


def labelled() -> list[Labelled]:
    raw = json.loads((DIRECTORY / "labelled.json").read_text(encoding="utf-8"))
    return [
        Labelled(
            question=turn["question"],
            agent=turn["agent"],
            opening=turn["before"],
            exchange=Exchange("question", turn["said"], Reply(turn["reply"])),
            answer=turn["answer"],
        )
        for turn in raw["turns"]
    ]


async def agreement(ask: Ask, spend: Spend, model: str) -> dict[str, tuple[int, int, int]]:
    """By question: (answers like the hand's, answers given, turns asked about)."""
    known = businesses()
    out: dict[str, tuple[int, int, int]] = {}
    for turn in labelled():
        (said,) = await judged(
            turn.opening,
            [turn.exchange],
            [Asked(turn.question, 0)],
            ask,
            spend,
            model,
            knows=known[turn.agent].knows,
        )
        like, given, turns = out.get(turn.question, (0, 0, 0))
        out[turn.question] = (like + (said == turn.answer), given + (said is not None), turns + 1)
    return out


def agreement_report(found: Mapping[str, tuple[int, int, int]]) -> str:
    lines = ["The judge against turns of real calls answered by hand:"]
    for name, (like, given, turns) in found.items():
        lines.append(f"  {name:<18}{_share(like, given)}, {turns - given} undecided")
    like, given = (sum(v[n] for v in found.values()) for n in (0, 1))
    lines.append(f"  {'all':<18}{_share(like, given)}")
    return "\n".join(lines)


# --- the report --------------------------------------------------


def _share(part: int, whole: int) -> str:
    if not whole:
        return "-"
    low, high = wilson(part, whole)
    return f"{part / whole:.0%} ({part}/{whole}; {max(low, 0):.0%} to {high:.0%})"


def _per(part: int, whole: int) -> str:
    return f"{part / whole:.2f}" if whole else "-"


def _passes(cases: Iterable[Case]) -> tuple[int, int]:
    decided = [c for c in cases if c.decided]
    return sum(not c.faults for c in decided), len(decided)


def _shares(r: Results) -> list[tuple[str, tuple[int, int], bool]]:
    """(what it is, part of whole, whether more is better) of what is counted."""
    c, calls, n = r.counts, r.calls, len(r.calls)
    details = sum(x.details for x in calls), sum(x.details_wanted for x in calls)
    steps = sum(x.steps for x in calls), sum(x.steps_wanted for x in calls)
    return [
        ("Spoke to words not meant for it", (c.spoke_to_them, c.not_meant), False),
        ("Silent to words meant for it", (c.left_silent, c.meant), False),
        ("Whole calls: goal reached", (sum(x.goal for x in calls), n), True),
        ("Whole calls: no abrupt line", (sum(x.smooth for x in calls), n), True),
        ("Whole calls: both", (sum(x.goal and x.smooth for x in calls), n), True),
        ("Whole calls: details collected", details, True),
        ("Whole calls: steps reached", steps, True),
        ("Turns that were the caller's, left to them", (c.led_by_them, c.their_turns), True),
        ("Own question behind the answer to theirs", (c.tacked, c.theirs), False),
        ("Moments with one question put 3 times", (c.asked_thrice, c.conversations), False),
    ]


def _figures(r: Results) -> list[tuple[str, str]]:
    c = r.counts
    return [
        ("Own questions too early, a moment", _per(c.early_questions, c.conversations)),
        ("Characters a reply", _per(c.characters, c.replies)),
        ("Tokens a reply", _per(c.tokens, c.replies)),
        ("Model requests a turn", _per(c.requests, c.meant + c.not_meant)),
        ("Turns a whole call", _per(sum(x.turns for x in r.calls), len(r.calls))),
    ]


def changed(old: Results, new: Results) -> list[str]:
    """Where `new` differs from `old` by more than chance: the two 95% ranges do not meet."""
    out: list[str] = []

    def put(title: str, was: tuple[int, int], now: tuple[int, int], *, up: bool) -> None:
        if not was[1] or not now[1]:
            return
        first, second = wilson(*was), wilson(*now)
        if first[1] < second[0] or second[1] < first[0]:
            a, b = was[0] / was[1], now[0] / now[1]
            out.append(f"{'BETTER' if (b > a) == up else 'WORSE'}: {title}, {a:.0%} to {b:.0%}")

    for key, title in moment_titles().items():
        was, now = (_passes(c for c in r.cases if c.moment == key) for r in (old, new))
        put(title, was, now, up=True)
    for (title, was, up), (_title, now, _up) in zip(_shares(old), _shares(new), strict=True):
        put(title, was, now, up=up)
    return out


_TITLE_WIDE: Final = 48


def render(results: Sequence[Results]) -> str:
    """Each arm in a column: pass rates by moment and language, then the counts."""
    lines = ["A cell is the share that passed, or was so (count; 95% range).", ""]

    def row(title: str, cells: Iterable[str]) -> None:
        lines.append(
            f"{title[: _TITLE_WIDE - 1]:<{_TITLE_WIDE}}" + "".join(f"{c:>30}" for c in cells)
        )

    def passed(title: str, wanted: Callable[[Case], bool]) -> None:
        cells = [_share(*_passes(c for c in r.cases if wanted(c))) for r in results]
        if any(cell != "-" for cell in cells):
            row(title, cells)

    row("", [r.arm for r in results])
    for key, title in moment_titles().items():
        passed(title, lambda c, key=key: c.moment == key)  # type: ignore[misc]
    for tag in dict.fromkeys(c.language for r in results for c in r.cases):
        passed(f"All, {tag}", lambda c, tag=tag: c.language == tag)  # type: ignore[misc]
    passed("All moments", lambda _c: True)
    lines.append("")
    for shares in zip(*(_shares(r) for r in results), strict=True):
        row(shares[0][0], [_share(*part) for _title, part, _up in shares])
    for figures in zip(*(_figures(r) for r in results), strict=True):
        row(figures[0][0], [figure for _title, figure in figures])
    for r in results:
        went = Counter(fault for c in r.cases for fault in c.faults)
        said = ", ".join(f"{FAULTS[f]} ({n})" for f, n in went.most_common()) or "nothing"
        lines += [
            "",
            f"{r.arm}, what went wrong: {said}.",
            f"  {sum(not c.decided for c in r.cases)} undecided, {r.skipped} not played for the "
            f"ceiling, {r.broken} refused by the model service, about ₹{r.spent} spent.",
        ]
    by_name = {r.arm: r for r in results}
    for new in results:
        name, _, heat = new.arm.partition("@")
        old = by_name.get(f"before@{heat}")
        if name == "now" and old is not None:
            lines += ["", f"{old.arm} to {new.arm}, beyond chance:"]
            lines += [f"  {line}" for line in changed(old, new)] or ["  nothing"]
    return "\n".join(lines)


__all__ = [
    "BEFORE",
    "CALL_TURNS",
    "DIRECTORY",
    "FAULTS",
    "KINDS",
    "QUESTIONS",
    "VERSIONS",
    "Arm",
    "Asked",
    "Business",
    "Call",
    "Case",
    "Counts",
    "Exchange",
    "Heard",
    "Line",
    "Moment",
    "Plan",
    "Results",
    "Version",
    "agreement",
    "agreement_report",
    "arm_of",
    "businesses",
    "changed",
    "check_faults",
    "check_in",
    "converse",
    "cost",
    "faults_at",
    "is_smooth",
    "judge_request",
    "keep_before",
    "labelled",
    "loop_alone",
    "moment_titles",
    "moments_for",
    "out_of_order",
    "own_questions",
    "parse_answers",
    "plans",
    "play",
    "play_call",
    "play_moment",
    "render",
    "silence",
    "silence_cost",
    "silence_lines",
    "silence_report",
    "tacks_on",
    "times_asked",
    "version",
    "without_cost",
]
