"""The agent's opening line, written for THIS business and repaired rather than discarded
(D-957, founder 1 Nov 2026: the first agent's opening "can be more improvised and can be
relevant to the business and what info is all given").

The script writer drafts the opening with everything else. A drafted opening that breaks one
of the opening rules used to be replaced by the starter's reviewed line, the same for every
business. Here the model is asked for the opening alone, told the business (the owner's
description, documents, answers and facts, `ScriptBrief.user_message`) and, when a line was
already written, the exact problems with it. `opening_problems` is the one statement of the
rules: a line fits when it has no problems, the writer's
instruction states the same rules in the same words (`spoken_guard`'s `*_RULE` constants), and
the problems sent back on a repair are those sentences.

Validate-and-repair rather than regenerate-and-hope: a model told precisely what failed fixes
it far more often than a fresh sample does (Self-Refine, Madaan et al. 2023,
https://arxiv.org/abs/2303.17651; the reask loop Instructor runs on a validator's error,
https://python.useinstructor.com/concepts/retrying/). The loop is bounded by the ladder it
runs on: ONE `ask_json` call, which is at most two answers from the paid leg (the second told
this module's problems) and one from the standby, all inside `ASSIST_LADDER_LEGS` request
budgets. The caller meters the answer or the refusal like any other assist.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final

from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.call_words import extend, say
from whyb_shared.opening_notices import (
    WOVEN_AI_CHARS,
    WOVEN_RECORDING_CHARS,
    OpeningNotices,
    SaidNotices,
    WovenNotices,
    opening_max_chars,
    says_ai,
    says_recorded,
    unwoven_notice_problems,
    woven_notice_problems,
)
from whyb_shared.said_choice import sounds_like
from whyb_shared.spoken_guard import (
    INTRODUCED_GREETING_RULE,
    INTRODUCED_NAMES_RULE,
    OWN_LETTER_LANGUAGES,
    OWN_LETTERS_RULE,
    OWN_SCRIPT_RULE,
    QUESTION_END_RULE,
    TEXTBOOK_RULE,
    UNINTRODUCED_RULE,
    introduced_opening_problem,
    latin_word_problem,
    names_used,
    own_script_problem,
    question_end_problem,
    spoken_swapped,
    textbook_problem,
    unintroduced_opening_problem,
)
from whyb_shared.spoken_style import style_for

from apps.api.agents.call_rules import (
    ANSWERED_CALL_RULE,
    ANSWERED_OPENING_RULE,
    PLACED_OPENING_RULE,
    PLACED_REASON_RULE,
    opening_asked,
    opening_most,
    placed_opening_problems,
    said_line_problem,
)
from apps.api.agents.script_lint import NAME_PLACEMENT_RULE, LintContext, spoken_line_problems
from apps.api.core.logging import get_logger
from apps.api.tenancy.business_copy import provider_problem
from apps.workers.extraction import TenantModelLeg
from apps.workers.script_assist import JsonAnswer, ScriptBrief, UnusableAnswerError, ask_json
from apps.workers.step_writer import letters_notes

log = get_logger(__name__)

OPENING_PATH: Final = "opening_line"
#: Where a "both" agent's opening on the calls it places is kept (D-920).
PLACED_PATH: Final = "outbound_opening_line"

OPENING_WRITER_INSTRUCTION: Final = (
    f"You write the opening line of an AI phone agent for {BUSINESS_FRAME}: the words "
    "it says first on a call, spoken word for word. Make it about THIS business. An agent "
    "that answers calls offers help with what callers of this business usually ring about, "
    "taken from the owner's description, documents, answers and facts in the brief, as one "
    "short open question, so the caller hears at once they reached the right place and says "
    "in their own words why they rang: it never assumes the reason, and never asks for a "
    "detail (which kind, what size, what budget, where, when), which the steps after it do "
    "once the caller has spoken; on a call "
    "the agent places it says who is calling and from which business with a few words on "
    "what the business is, then why this person is being called: what they did that led to "
    "the call (registered, enquired, bought, booked) as the brief says it of everyone the "
    "call is placed to, else what the business does for people like them; never the task the "
    "call will do (booking, paying, filling in, setting up), which the first step offers after "
    "their yes; then it asks whether now is a good time to talk, nothing else. Never a line "
    "any business could use, never a "
    "list of products, an offer, a discount or a figure the owner's facts do not give, never "
    "that the person enquired, asked or showed interest, or already has or uses something, "
    "unless the brief says it of everyone the call is placed to, and about being an AI or "
    "the call being "
    "recorded exactly what the rules below say, in a few words of its own woven into the "
    "line, never a separate stiff sentence. "
    "Write it in "
    "the call language as people say it on the phone, following the spoken-style guide in the "
    "brief. The brief ends with the rules the line is checked against; a line that breaks "
    "one is not used. Also return ai_notice_words: the words of the line that tell the "
    "caller they are speaking with an AI, copied exactly from it, or an empty string when "
    "the line says nothing about it; and recording_notice_words: the same for the call "
    'being recorded. Return ONLY JSON: {"opening_line": "...", "ai_notice_words": "...", '
    '"recording_notice_words": "..."}.'
)

_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "opening_line",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "opening_line": {"type": "string"},
                "ai_notice_words": {"type": "string"},
                "recording_notice_words": {"type": "string"},
            },
            "required": ["opening_line", "ai_notice_words", "recording_notice_words"],
            "additionalProperties": False,
        },
    },
}


def length_problem(where: str, text: str, *, placed: bool = False) -> str | None:
    """Too long, with the room a notice said in the line earns (D-971) and, on a call the
    agent places, the room its name and reason take (`call_rules.opening_most`)."""
    size = len(text.strip())
    if size <= opening_most(text, placed=placed):
        return None
    asked = opening_asked(opening_max_chars(0, text), placed=placed)
    return f"{where}: {size} characters; keep it to at most {asked} characters"


def opening_problems(
    line: str,
    language: str | None,
    *,
    names: Sequence[str] = (),
    introduced: bool = False,
    where: str = OPENING_PATH,
    woven: WovenNotices | None = None,
    said: SaidNotices | None = None,
    placed: bool = False,
    agent_name: str = "",
    business_name: str = "",
) -> list[str]:
    """Every rule an opening line breaks, each as the sentence a model is sent to repair it:
    at most `OPENING_LINE_MAX_CHARS` (plus the room a notice said in it earns), ending on a
    question, no textbook word, every word in the language's own letters apart from `names`
    (D-861, D-864), and placed for what comes before it (D-865): after the agent's
    introduction (`introduced`) it neither greets nor says `names`; said first, it greets or
    says who is calling. With `woven`, it says the notices switched on in its own words and
    no other (D-971); an opening that says it is an AI is said first, as the introduction.
    `said`: the words of `line` named as saying each notice; without it the notices are
    judged by word only, a hint to the writer that never drops a stored sentence.
    `placed`: the line opens a call the agent places, so it also says `agent_name` and the
    reason for the call (`call_rules.placed_opening_problems`), in the longer room that
    takes."""
    clean = line.strip()
    if not clean:
        return [f"{where}: is empty; write the line"]
    introduced = introduced and not (woven is not None and woven.ai)
    notices = (
        []
        if woven is None
        else woven_notice_problems(where, clean, woven)
        if said is None
        else unwoven_notice_problems(where, clean, woven, said)
    )
    who_and_why = (
        placed_opening_problems(
            where, clean, agent_name=agent_name, business_name=business_name, introduced=introduced
        )
        if placed
        else []
    )
    found = (
        length_problem(where, clean, placed=placed),
        question_end_problem(where, clean),
        textbook_problem(where, clean, language),
        latin_word_problem(where, clean, language, names=names),
        own_script_problem(where, clean, language, names=names),
        introduced_opening_problem(where, clean, names=names)
        if introduced
        else unintroduced_opening_problem(where, clean, names=names),
    )
    return [*(problem for problem in found if problem), *who_and_why, *notices]


def opening_rules(
    language: str | None,
    *,
    names: Sequence[str] = (),
    introduced: bool = False,
    woven: WovenNotices | None = None,
    placed: bool = False,
    agent_name: str = "",
    answered: bool = False,
) -> str:
    """`opening_problems`' rules as the writer is told them, in the same words. `answered`: the
    line opens an Inbound line's calls."""
    kept = [name.strip() for name in names if name.strip()]
    introduced = introduced and not (woven is not None and woven.ai)
    room = 0
    if woven is not None:
        room = (WOVEN_AI_CHARS if woven.ai else 0) + (
            WOVEN_RECORDING_CHARS if woven.recording else 0
        )
    most = opening_asked(room, placed=placed)
    rules = [
        f"at most {most} characters",
        QUESTION_END_RULE,
        TEXTBOOK_RULE,
    ]
    if language and language.split("-")[0].lower() != "en":
        rules.append(OWN_SCRIPT_RULE)
    if language and language.split("-")[0].lower() in OWN_LETTER_LANGUAGES:
        rules.append(
            OWN_LETTERS_RULE
            + (f"; only these names may stay as written: {', '.join(kept)}" if kept else "")
        )
    if introduced:
        rules += [f"no greeting: {INTRODUCED_GREETING_RULE}", INTRODUCED_NAMES_RULE]
    else:
        rules.append(UNINTRODUCED_RULE)
    if placed:
        rules.append(
            f"on this call the agent places, {PLACED_REASON_RULE}, then the question"
            if introduced
            else f"on this call the agent places, the line {PLACED_OPENING_RULE}"
            + (f"; the agent's name is {agent_name.strip()}" if agent_name.strip() else "")
        )
    if answered:
        rules.append(ANSWERED_CALL_RULE)
        if not introduced:
            rules.append(f"on this call the agent answers, the line {ANSWERED_OPENING_RULE}")
    if woven is not None:
        rules += woven.rules()
    return "\n".join(f"- {rule}" for rule in rules)


def _writer_problems(
    line: str,
    brief: ScriptBrief,
    names: Sequence[str],
    lint: LintContext,
    said: SaidNotices,
    *,
    placed: bool = False,
    placed_rules: bool = False,
) -> list[str]:
    """`opening_problems`, plus the checks the script writer holds every spoken line to: no
    provider's name (D-679), no claim of a done order (D-849), the script lint (D-945).
    `placed_rules`: held to the placed-call opening's who and why too."""
    extra = (
        provider_problem(OPENING_PATH, line),
        said_line_problem(OPENING_PATH, line),
    )
    return [
        *opening_problems(
            line,
            brief.language,
            names=names,
            introduced=brief.introduced,
            woven=brief.woven,
            said=said,
            placed=placed_rules,
            agent_name=brief.agent_name,
            business_name=brief.business_name,
        ),
        *(problem for problem in extra if problem),
        # The opening of the calls a "both" agent places is held to the placed-call rules.
        *spoken_line_problems(PLACED_PATH if placed else OPENING_PATH, line, lint),
    ]


#: Said with the task when the line is a "both" agent's opening on the calls it places (D-920,
#: D-959): the brief describes an agent that also answers, and the writer would otherwise
#: write the answering kind of line.
PLACED_TASK: Final = (
    "This opening_line is the one the agent says on a call it PLACES: it rang the person, so "
    "it says who is calling, from which business and why this person is called, never the "
    "task the call will do and never that the person enquired or asked, or has or uses "
    "something the brief does not say of everyone called, and asks whether now is a good "
    "time to talk. If it names the person, "
    f"{NAME_PLACEMENT_RULE}. "
)


#: Said after `PLACED_TASK` for an Inbound line's placed-call opening (D-1170). It opens every call
#: that line places, each for its own reason, so the reason is the call's and not the script's
#: (`spoken_style.CallWhy`, said before this line's question).
LINE_PLACED_TASK: Final = (
    "This line opens every call back its phone line places: to somebody who asked for one, to "
    "somebody whose call was missed, to follow up an earlier call. Why is different each time and "
    "is said beside it, so do not say why: start with {{lead_name}}, which is left out when the "
    "name is not known, say who is calling and from which business, "
    "with a few words on what it is only when its name does not say, then ask whether now is a "
    "good time to talk. "
)


#: Where the words sit in a line written afresh (`WOVEN_AI_RULE` is what they say). "I am an AI
#: assistant." after the introduction sounded like a warning beside it (2 Jan 2027).
AI_IN_INTRODUCTION: Final = (
    " Greet them first. Say that it is an AI assistant inside the introduction, with its name and "
    "the business, never as a sentence of its own."
)


def _ai_in_introduction(brief: ScriptBrief) -> str:
    return AI_IN_INTRODUCTION if brief.woven is not None and brief.woven.ai else ""


def opening_request(
    brief: ScriptBrief,
    *,
    line: str = "",
    problems: Sequence[str] = (),
    placed: bool = False,
    placed_rules: bool = False,
    line_calls: bool = False,
) -> str:
    """What the writer reads: the brief, the rules, and the line to repair with its problems
    when there is one. `placed` asks for the opening of the calls a "both" agent places;
    `placed_rules` states the placed-call opening's who and why among the rules;
    `line_calls`: it opens the calls an Inbound line places, whose why is each call's own."""
    names = (brief.business_name, brief.agent_name)
    task = (LINE_PLACED_TASK if line_calls else PLACED_TASK if placed else "") + (
        f"This opening_line was written for the agent and cannot be used: “{line.strip()}”. "
        f"Its problems: {'; '.join(problems)}. Write the opening_line again with every "
        "problem fixed, keeping what it says about this business."
        if line.strip() and problems
        else "Write the opening_line for this agent." + _ai_in_introduction(brief)
    )
    rules = opening_rules(
        brief.language,
        names=names,
        introduced=brief.introduced,
        woven=brief.woven,
        placed=placed_rules,
        agent_name=brief.agent_name,
        answered=brief.answers_calls() and not placed,
    )
    told = "\n".join((brief.user_message(), *letters_notes(brief.language, brief.description)))
    return f"{told}\n\nRules for opening_line:\n{rules}\n\n{task}"


_QUOTED: Final = re.compile(r"“[^”]*”")
_SENTENCE_BREAK: Final = re.compile(r"(?<=[.?!\N{DEVANAGARI DANDA}])\s+")


def everyday_opening(line: str, language: str | None, said: SaidNotices) -> str:
    """`line` with the approved swaps carried out (`spoken_guard.spoken_swapped`), so an opening
    is not refused over a word code can put right. A sentence that says a notice stays as it was
    written (hard rule 5)."""
    notices = [words for words in (said.ai, said.recording) if words]
    out = " ".join(
        sentence
        if says_ai(sentence) or says_recorded(sentence) or any(n in sentence for n in notices)
        else spoken_swapped(sentence, language)
        for sentence in _SENTENCE_BREAK.split(line)
    )
    # A notice may run over two sentences: its words are kept beside the line and must be in it.
    return out if all(words in out for words in notices) else line


#: A line's first word, which in each language's own starter opening is its greeting.
_FIRST_WORD: Final = re.compile(r"^[^\s,.!?\N{DEVANAGARI DANDA}]+")


def _greetings(language: str | None) -> str:
    """The greetings a line in `language` may open with: the founder's list, and the one the
    language's own starter opening says, so a language with no list has its own."""
    style = style_for(language)
    own = _FIRST_WORD.match((style.openings or {}).get("inbound", "")) if style else None
    listed = extend(
        say("spoken_guard._GREETING_HEAD.greetings.english"),
        "spoken_guard._GREETING_HEAD.greetings",
    )
    return f"{listed}|{re.escape(own.group(0))}" if own is not None else listed


def greeting_first(line: str, language: str | None) -> str:
    """`line` with its greeting before the person's name, as people say it and as
    `NAME_PLACEMENT_RULE` asks: a draft opened "{{lead_name}}, hello" (2 Jan 2027). Only the
    two change places; a title said with either goes with the name."""
    titles = extend(
        say("spoken_guard._GREETING_HEAD.honorifics.english"),
        "spoken_guard._GREETING_HEAD.honorifics",
    )
    found = re.match(
        rf"^\s*(?P<name>\{{\{{\s*\w*name\w*\s*\}}\}})(?P<title>\s+(?:{titles}))?\s*[,.!]?\s*"
        rf"(?P<hello>{_greetings(language)})(?![^\s,.!?\N{{DEVANAGARI DANDA}}])"
        rf"(?P<after>\s+(?:{titles})(?![^\s,.!?\N{{DEVANAGARI DANDA}}]))?\s*[,.!]?\s*",
        line,
        re.IGNORECASE,
    )
    if found is None:
        return line
    title = found["title"] or found["after"] or ""
    hello = found["hello"]
    return f"{hello[:1].upper()}{hello[1:]} {found['name']}{title}, {line[found.end() :]}"


#: How far into an opening it says who is calling: a greeting may be a sentence of its own.
_WHO_SENTENCES: Final = 2
_SPOKEN_WORD: Final = re.compile(r"[^\s,.?!\N{DEVANAGARI DANDA}]+")


def names_as_given(line: str, names: Sequence[str]) -> str:
    """`line` with a name of `names` it says in the call language's letters put back as the brief
    gives it. A writer told to write every word in Hindi letters wrote the agent's and the
    business's names so too, and every such line was refused for not saying who is calling, the
    repair included (a real account, 30 Dec 2026). Only where the line has the name nowhere as
    given, only among its first sentences, and only the first words that sound like it."""
    breaks = [m.end() for m in _SENTENCE_BREAK.finditer(line)]
    head_ends = breaks[_WHO_SENTENCES - 1] if len(breaks) >= _WHO_SENTENCES else len(line)
    for name in (n.strip() for n in names if n.strip()):
        if names_used(line, [name]):
            continue
        parts = name.split()
        words = [w for w in _SPOKEN_WORD.finditer(line) if w.end() <= head_ends]
        for at in range(len(words) - len(parts) + 1):
            said = words[at : at + len(parts)]
            alike = [sounds_like(w.group(), part) for w, part in zip(said, parts, strict=True)]
            # The first word must be the name's; a short one after it ("Tech") rarely has
            # enough letters to be told by its sound.
            if alike[0] and sum(alike) * 2 >= len(parts):
                line = f"{line[: said[0].start()]}{name}{line[said[-1].end() :]}"
                head_ends += len(name) - (said[-1].end() - said[0].start())
                break
    return line


def _still_named(said: SaidNotices, line: str, names: Sequence[str]) -> SaidNotices:
    """The words that say each notice, with the names in them put back as `names_as_given` did in
    `line`. Left as written, they were no longer in the line, and one that said its notice was
    refused for saying none."""

    def follow(words: str) -> str:
        return words if not words or words in line else names_as_given(words, names)

    return SaidNotices(ai=follow(said.ai), recording=follow(said.recording))


@dataclass(frozen=True, slots=True)
class WrittenOpening:
    """A written opening line and the words in it that say each notice (D-971)."""

    line: str
    said: SaidNotices

    def notices(self, before: str = "") -> OpeningNotices:
        """The record kept beside the line in the script (`CallScript.opening_notices`);
        `before`: the line it replaced. Empty when there is nothing to
        keep, so a script with no woven notice reads as it always did."""
        if not (self.said.ai or self.said.recording or before):
            return OpeningNotices()
        return OpeningNotices(
            line=self.line, ai=self.said.ai, recording=self.said.recording, before=before
        )


#: What a call fills in: `{{lead_name}}`.
_FILLED_IN: Final = re.compile(r"\{\{\w+\}\}")


async def write_opening(
    brief: ScriptBrief,
    *,
    line: str = "",
    problems: Sequence[str] = (),
    tenant_leg: TenantModelLeg | None = None,
    quota_exhausted: bool = False,
    placed: bool = False,
    placed_rules: bool = False,
    line_calls: bool = False,
) -> JsonAnswer[WrittenOpening]:
    """An opening line for the agent `brief` describes that keeps every rule, or the ladder's
    refusal (a `ProblemError`, a `SpentRefusalError` when a leg answered and must be
    metered). With `line` and its `problems`, the line is repaired; without, written.
    `placed`: the opening of the calls a "both" agent places, held to the same rules.
    `placed_rules`: the line opens a call the agent places and is held to its who and why
    (`call_rules.placed_opening_problems`); off for a caller that only re-weaves notices
    into a line it keeps (`opening_notices`), whose checks stay its own.
    `line_calls`: `LINE_PLACED_TASK`."""
    names = (brief.business_name, brief.agent_name)
    lint = brief.lint_context()

    def parse(raw: dict[str, Any]) -> WrittenOpening | None:
        value = raw.get("opening_line")
        if not isinstance(value, str) or not value.strip():
            return None
        written = " ".join(value.split())
        # The words the writer names count only while woven notices are asked for.
        said = (
            SaidNotices(
                ai=" ".join(str(raw.get("ai_notice_words") or "").split()),
                recording=" ".join(str(raw.get("recording_notice_words") or "").split()),
            )
            if brief.woven is not None
            else SaidNotices()
        )
        written = greeting_first(everyday_opening(written, brief.language, said), brief.language)
        written = names_as_given(written, names)
        said = _still_named(said, written, names)
        found = _writer_problems(
            written, brief, names, lint, said, placed=placed, placed_rules=placed_rules
        )
        # A line being mended keeps what each call fills in: an owner's "{{lead_name}}" was written
        # out of the line while a notice was put into it. Not on a call that is answered, where
        # nobody's name is known yet and the line is mended to ask for none.
        found = [
            *found,
            *(
                f"{OPENING_PATH}: keep {filled} as the line has it"
                for filled in dict.fromkeys(_FILLED_IN.findall(line))
                if filled not in written and (placed or brief.direction != "inbound")
            ),
        ]
        if found:
            # The rules it broke without what they quote: the line is the business's words
            # (hard rule 6), and a count alone never said which rule kept refusing one.
            log.info(
                "opening_line_sent_back",
                extra={
                    "problems": len(found),
                    "characters": len(written),
                    "rules": [_QUOTED.sub("“”", p.partition(";")[0])[:80] for p in found],
                },
            )
            raise UnusableAnswerError("; ".join(found))
        return WrittenOpening(line=written, said=said)

    return await ask_json(
        opening_request(
            brief,
            line=line,
            problems=problems,
            placed=placed,
            placed_rules=placed_rules,
            line_calls=line_calls,
        ),
        OPENING_WRITER_INSTRUCTION,
        parse=parse,
        json_format=_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=600,
        task="opening_line",
        health_leg="script",
    )


__all__ = [
    "LINE_PLACED_TASK",
    "OPENING_PATH",
    "OPENING_WRITER_INSTRUCTION",
    "PLACED_TASK",
    "WrittenOpening",
    "everyday_opening",
    "greeting_first",
    "length_problem",
    "names_as_given",
    "opening_problems",
    "opening_request",
    "opening_rules",
    "write_opening",
]
