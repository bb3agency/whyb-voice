"""Find the moments an agent could not answer — deterministically, from redacted text.

WHY DETERMINISTIC AND NOT A MODEL PASS. This module follows `apps/workers/moments.py`'s
doctrine exactly, and for the same reason it states: "Asking a model to re-derive what a
string match can prove is how a feature acquires a hallucination surface it never needed."
A deflection is a thing the agent SAID — "I don't know", "the team will WhatsApp you" —
and recognising a said thing is a match, not a judgement. So detection reuses the pipeline
that already exists (the transcript the post-call pipeline persists) rather than inventing
a second LLM-calling mechanism, and it does NOT send a model anything.

TOPICS ARE NAMED TWICE. Here, from keywords (`_TOPICS`): free, immediate, and blind to a
question asked in a script or a trade the word lists do not carry. Then by the worker job
`workers/gap_topics.py`, which reads the stored redacted quotes with the business's own
description and its existing topics, and re-files each gap under a known topic or one named
for this business (`insights.service.rename_call_topics`). Naming is a judgement, so it is
the model's; whether a gap happened stays the match above. The keyword topic is what stays
when the model cannot run.

THE QUOTES ARE REDACTED, STRUCTURALLY. The one input is a list of `(speaker, text)` where
`text` is `transcript_turns.text_redacted`. This module never sees `turn.text`; the caller
(`service.record_call_gaps`, driven by the pipeline) hands over the redacted copy, so both
caller-facing quotes a gap carries are redacted by construction (hard rule 6). A phone
number a caller reads out is already masked before it can reach a `question_redacted`.

A GAP NEEDS A QUESTION (D-970), or a call's reading that says one was raised (D-1154, below).
Every signal counts only after a caller line that asks for
something (`caller_asked`, which is `turn_checks.asks_question`: a "?", an English question
by its shape, or a whole question word from `call_words.json`), and never a request to hear
the last words again. On the Rytu Khata call of 4
Nov 2026 the caller agreed to try the app ("I will try."), the agent then gave the business's
WhatsApp number as its next line, and the WhatsApp match alone made the agreement an
unanswered question on the owner's list. Unanswered-question reports elsewhere work the same
way: a user's question the assistant had no answer for (fin.ai/help article 13975776).

A DOUBT SAID AS A STATEMENT (D-1154). "There is some fee on it, isn't there" has no question
word, and the goodbye that answered it on the Rytu Khata call of 19 Dec 2026 is no deflection,
so nothing below hears either. Two readings the pipeline already holds do, and `detect_gaps`
takes both as positions in the transcript: `unanswered`, the step reading's list of what was
raised and not answered (`crm/step_progress.Unanswered`, its quote checked against the caller's
line), which stands as it is; and `raised`, the caller lines the first reading marked as a
complaint or doubt, which count as asking, so a deflection or a goodbye after one is a gap.

WHAT IS NO GAP, WHOEVER SAYS IT WAS (D-1244). The two readings, and the key moment "Agent could not
answer", are a model's. On a call of 27 Dec 2026 it marked a bare "hello", and "who are you?" that
the agent's next line answered. `left_open` holds each against the lines around it: a hello or a
word about the line asks nothing of the business, and a "who is this?" followed by who it is, or
"what is the time?" by the time, was answered. Only what the words show is overruled.

WHAT IT DELIBERATELY CANNOT SEE, stated because an honest limit beats a false claim of
comprehension (the same disclosure `moments.py` and `extraction.OfflineExtractor` make):

- on a call neither reading covers, a question with no question word and no "?", which a Telugu
  yes/no question often is when the transcript drops the mark;
- a deflection with no preceding caller turn (the agent volunteering "I don't know" out of
  nowhere) — no question to anchor it, so it is not emitted;
- sarcasm, or an agent that says "I don't know" and then answers anyway in the same turn;
- a topic said only in words the keyword map does not carry — it still becomes a gap, under
  a phrase-derived label until the naming job re-files it.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from typing import Final, Literal, Protocol

from whyb_shared.announcements import recorded_lines
from whyb_shared.call_clock import asks_the_time, read_when
from whyb_shared.call_moments import LINE_CHECKS, asks_who_or_why, cannot_hear, moment_of
from whyb_shared.call_words import Live as _Live
from whyb_shared.call_words import LivePattern as _LivePattern
from whyb_shared.call_words import say as _say
from whyb_shared.call_words import words as _words
from whyb_shared.turn_checks import (
    _word_keys,
    content_words,
    is_question,
    names_an_hour,
    sentences,
    sounds_alike,
    speaks_of_a_call,
)

from apps.api.agents.turn_checks import asks_question, asks_to_repeat, says_goodbye
from apps.api.tenancy.business_copy import Capabilities

Signal = Literal["dont_know", "deferred_channel", "unanswered_question"]

#: How far back from an agent deflection we look for the caller's question. One turn is the
#: common case (caller asks, agent deflects); two covers a backchannel ("agent: one moment")
#: sitting between them. Wider than that and we start attributing a deflection to a question
#: from a different part of the call.
_LOOKBACK_TURNS: Final = 2
#: The most words a backchannel the lookback steps over may have ("one moment please").
_HOLDING_LINE_MAX_WORDS: Final = 3

#: A speaker label the transcript uses. `TranscriptTurn.speaker` is exactly this `Literal`
#: (`whyb_shared.events.Speaker`), so a Protocol keeps this module coupled to no ORM.
Speaker = Literal["agent", "caller"]


class Turn(Protocol):
    @property
    def speaker(self) -> Speaker: ...

    @property
    def text(self) -> str: ...


class Line(Protocol):
    """A turn read for its words alone, whatever its speaker is typed as."""

    @property
    def speaker(self) -> str: ...

    @property
    def text(self) -> str: ...


# The agent SAYING it cannot answer. Word-bounded; the Indian-language forms ("I don't know",
# "can't say", "no idea" as callers' agents say them in Telugu and Hindi) are founder-owned
# data (`call_words.json`, `detection.dont_know`).
_DONT_KNOW_RE = _LivePattern(
    lambda: (
        rf"(?<!\w)(?:{_say('detection.dont_know.english')}|{_say('detection.dont_know')})(?!\w)"
    ),
    re.IGNORECASE,
)

# The agent PUNTING: the answer will come later from a person, the caller must go elsewhere
# to get it, or what could have been said is sent instead. NOT the agent sending a THING
# ("I'll send you the link on WhatsApp"): for a business whose answer is a link or a form,
# that is the answer, and on the Rytu Khata calls of 4 Nov 2026 the channel name alone made
# it a question the agent could not answer (L5-06). An "I don't know" beside the send is
# still `dont_know` above.
_DEFERRED_RE = _LivePattern(
    lambda: (
        rf"(?<!\w)(?:{_say('detection.later_by_a_person.english')}|{_say('detection.later_by_a_person')})(?!\w)"
    ),
    re.IGNORECASE,
)

# A caller who asked to be called back or put through to a person gets "we'll call you back"
# as the answer, not as a punt.
_ASKED_FOR_A_PERSON_RE = _LivePattern(
    lambda: _say("detection._ASKED_FOR_A_PERSON_RE"), re.IGNORECASE
)

# The agent STALLING on a direct question without answering or committing to a channel:
# "let me check", "I'll find out". Weaker than the two above and only counted when the
# caller actually asked something — otherwise "let me check your booking" is a normal turn.
_NONANSWER_RE = _LivePattern(
    lambda: (
        r"(?<!\w)(?:"
        r"let\s+me\s+check|let\s+me\s+find\s+out|i'?ll\s+find\s+out|i\s+will\s+find\s+out|"
        r"i\s+need\s+to\s+check|i\s+have\s+to\s+check|" + _say("detection.stalls") + r")(?!\w)"
    ),
    re.IGNORECASE,
)

#: The canonical topics, most specific first: (topic_key, display label). The key aggregates
#: a topic across calls; the label is the owner's card. Each topic is offered to a business
#: only when its capability profile does not rule it out (`_TOPIC_NEEDS`), so a business that
#: sells nothing never sees "Refunds". The words that trigger a topic, English and Indian
#: languages alike, are founder-owned data (`detection.topic.<key>`). Order matters: "refund"
#: beats "payment", "delivery" beats "timing".
_TOPIC_NAMES: Final[tuple[tuple[str, str], ...]] = (
    ("pricing", "Pricing"),
    ("refund", "Refunds & returns"),
    ("warranty", "Warranty"),
    ("delivery", "Delivery"),
    ("timings", "Opening hours"),
    ("location", "Location & directions"),
    ("availability", "Availability & stock"),
    ("booking", "Bookings"),
    ("offers", "Offers & discounts"),
    ("payment", "Payment options"),
    ("documents", "Documents & eligibility"),
)
_TOPICS: Final[_Live[tuple[tuple[str, str, tuple[str, ...]], ...]]] = _Live(
    lambda: tuple((key, label, _words(f"detection.topic.{key}")) for key, label in _TOPIC_NAMES)
)

#: The canonical topics each capability stands behind. A business judged not to have the
#: capability (`Capabilities`, False only) does not get the topic: a free app's caller asking
#: "where do I find the khata?" is not asking for its address, and filing that under
#: "Location & directions" sent its owner to add an address it does not have. The question
#: still becomes a gap, in the caller's own words (`_topic`'s phrase fallback).
_TOPIC_NEEDS: Final[dict[str, tuple[str, ...]]] = {
    "pricing": ("quotes_prices",),
    "location": ("has_premises",),
    "timings": ("has_premises",),
    "booking": ("takes_bookings", "takes_orders"),
    "delivery": ("takes_orders",),
    "availability": ("sells", "takes_orders"),
    "offers": ("sells",),
    "refund": ("sells",),
    "warranty": ("sells",),
    "payment": ("sells",),
}


def withheld_topics(caps: Capabilities) -> frozenset[str]:
    """The canonical topics this business cannot be asked about, from its capability
    profile: a topic goes only when EVERY capability behind it is judged False (None keeps
    it, the unknown rule)."""
    return frozenset(
        topic
        for topic, needs in _TOPIC_NEEDS.items()
        if all(getattr(caps, need).applies is False for need in needs)
    )


def topic_menu(withheld: Collection[str] = ()) -> tuple[tuple[str, str], ...]:
    """The canonical (key, label) topics this business may be filed under."""
    return tuple((key, label) for key, label in _TOPIC_NAMES if key not in withheld)


_STOPWORDS: Final[_Live[frozenset[str]]] = _Live(lambda: frozenset(_words("detection.stopwords")))
_WORD_RE = re.compile(r"[a-z0-9]+")


@dataclass(frozen=True, slots=True)
class RedactedTurn:
    """A transcript turn as the detector consumes it: a speaker and REDACTED text.

    A concrete `Turn` the post-call pipeline builds from `transcript_turns.text_redacted`,
    so the detector never has to touch the ORM and — the load-bearing half — never sees a
    raw turn. `text` is always the redacted copy (hard rule 6)."""

    speaker: Speaker
    text: str


@dataclass(frozen=True, slots=True)
class DetectedGap:
    """One (topic) the agent could not answer on this call, with the caller-facing quotes.

    `hit_count` is how many times the topic surfaced in THIS call — the detector merges
    repeats of one topic within a call and keeps the first pair of quotes as the example.
    Both quote fields are redacted (this module only ever receives redacted text).
    """

    topic_key: str
    topic_label: str
    question_redacted: str
    answer_redacted: str
    signal: Signal
    hit_count: int = 1


def caller_asked(caller_text: str) -> bool:
    """Whether a caller line asks for information, the only thing a gap can answer. A request
    to say it again asks for nothing new: the agent repeating its number then is no gap."""
    if asks_to_repeat(caller_text):
        return False
    return asks_question(caller_text)


_CLAUSE_END = re.compile("[.,;:!?\u0964]+")
#: Words of the agent's opening its answer to "who is this?" says again: one may be chance.
_SAYS_WHO_WORDS: Final = 2
#: Names of the question's that one statement of the reply holds when it answers it.
_TAKES_UP_WORDS: Final = 2


def about_the_line(said: str) -> bool:
    """A caller line that is a hello or about the phone line ("I can't hear you") and says nothing
    else."""
    clauses = [c for c in _CLAUSE_END.split(said) if c.strip()]
    return bool(clauses) and all(moment_of(c) in LINE_CHECKS or cannot_hear(c) for c in clauses)


def left_open(turns: Sequence[Line], at: int) -> bool:
    """Whether the line at `at` (the caller's question, or the agent's reply to it), which a
    reading says was not answered, may be that. False only where the words show otherwise."""
    asked = at
    while asked >= 0 and turns[asked].speaker != "caller":
        asked -= 1
    if asked < 0:
        return True
    said = turns[asked].text
    if about_the_line(said):
        return False
    reply = ""
    for turn in turns[asked + 1 :]:
        if turn.speaker == "caller":
            break
        reply = f"{reply} {turn.text}"
    if _classify(reply) is not None:
        return True
    if speaks_of_a_call(said) and speaks_of_a_call(reply):
        # They asked to be told on the phone, and were told who will ring.
        return False
    if asks_the_time(said):
        return not (names_an_hour(reply) or read_when(reply).clocks)
    if asks_who_or_why(said):
        # The agent's first line says who is calling, in any language.
        opening = next((t.text for t in turns if t.speaker == "agent"), "")
        return len(content_words(opening) & content_words(reply)) < _SAYS_WHO_WORDS
    return not _takes_it_up(said, reply)


def _takes_it_up(said: str, reply: str) -> bool:
    """A statement of the reply is about what was asked, by the names both have in them, in
    whichever letters. Whether it is true is for the facts to say, and is another mistake."""
    asked = _word_keys(said)
    return any(
        sum(any(sounds_alike(key, a) for a in asked) for key in _word_keys(part)) >= _TAKES_UP_WORDS
        for part in sentences(reply)
        if not is_question(part)
    )


def is_gap(caller_text: str, agent_text: str, *, raised: bool = False) -> Signal | None:
    """The gap signal of one caller line and the agent's reply to it, or None. `raised`: the
    call's reading says the line raised a doubt or complaint, whatever its words."""
    if not raised and not caller_asked(caller_text):
        return None
    signal = _classify(agent_text)
    if signal is None and raised and says_goodbye(agent_text):
        return "unanswered_question"
    if signal == "deferred_channel" and _ASKED_FOR_A_PERSON_RE.search(caller_text):
        return None
    return signal


def unbacked_answer(
    caller_text: str, agent_text: str, *, withheld: Collection[str] = ()
) -> DetectedGap:
    """The gap of a question the agent answered from nowhere (`turn_checks` found that its facts
    do not hold what it said), filed as any other unanswered question."""
    key, label = _topic(caller_text, agent_text, withheld)
    return DetectedGap(key, label, caller_text, agent_text, "unanswered_question")


def _classify(agent_text: str) -> Signal | None:
    """Which gap signal (if any) this agent turn carries, the caller having asked."""
    if _DONT_KNOW_RE.search(agent_text):
        return "dont_know"
    if _DEFERRED_RE.search(agent_text):
        return "deferred_channel"
    if _NONANSWER_RE.search(agent_text):
        return "unanswered_question"
    return None


#: The bucket for a question no topic names: (key, label).
GENERAL_TOPIC: Final = ("general", "General question")
#: The key prefix of a topic named from the caller's own words, which an erasure re-files
#: under `GENERAL_TOPIC` (`service.scrub_quotes_for_calls`).
WORDED_TOPIC_PREFIX: Final = "q_"


def _topic(caller_text: str, agent_text: str, withheld: Collection[str] = ()) -> tuple[str, str]:
    """(topic_key, label) for a gap. Canonical if a keyword matches, else phrase-derived.

    Both texts are searched so a topic named in the agent's own deflection ("I don't have
    the PRICING") is caught even when the caller phrased it obliquely. A phrase fallback
    slugs up to three content words from the caller's question, so distinct questions form
    distinct topics while identical repeats still aggregate; a question that redacts down
    to nothing falls to a single honest bucket rather than a blank label.
    """
    haystack = f"{caller_text} {agent_text}".lower()
    for key, label, triggers in _TOPICS():
        if key in withheld:
            continue
        if any(_contains_word(haystack, trigger) for trigger in triggers):
            return key, label
    stopwords = _STOPWORDS()
    words = [w for w in _WORD_RE.findall(caller_text.lower()) if w not in stopwords and len(w) > 2]
    if not words:
        # A question in an Indian script has no word for a slug, and one shared bucket would
        # file two different questions as one. Keyed by its own words until the naming job.
        said = " ".join(caller_text.casefold().split())
        if any(ch.isalpha() and not ch.isascii() for ch in said):
            digest = hashlib.sha256(said.encode()).hexdigest()[:12]
            return f"{WORDED_TOPIC_PREFIX}{digest}", GENERAL_TOPIC[1]
        return GENERAL_TOPIC
    picked = words[:3]
    return WORDED_TOPIC_PREFIX + "_".join(picked), " ".join(picked).capitalize()


def topics_in(value: str, withheld: Collection[str] = ()) -> frozenset[str]:
    """Every canonical topic key (`_TOPICS`) whose triggers occur in `value`.

    Not `_topic`'s first-match: a fact or a caller's line can be about a price AND a
    delivery, and the known-facts chooser (`agents/hot_facts.py`) matches demand to facts on
    every topic both name, with the gap detector's own vocabulary so the two never disagree
    about what a topic is."""
    haystack = value.lower()
    return frozenset(
        key
        for key, _label, triggers in _TOPICS()
        if key not in withheld and any(_contains_word(haystack, trigger) for trigger in triggers)
    )


def _contains_word(haystack: str, phrase: str) -> bool:
    """`phrase` as whole word(s) inside `haystack` — the same word-boundary discipline the
    extractor uses, so "cost" does not match inside "costume" and a two-word trigger like
    "how much" is matched as a unit."""
    pattern = r"(?<!\w)" + r"\s+".join(re.escape(w) for w in phrase.split()) + r"(?!\w)"
    return re.search(pattern, haystack) is not None


def detect_gaps(
    turns: Sequence[Turn],
    *,
    withheld: Collection[str] = (),
    raised: Collection[int] = (),
    unanswered: Sequence[tuple[int, int | None]] = (),
) -> list[DetectedGap]:
    """The gaps in one call, one row per topic, in first-seen order.

    For each agent turn that carries a signal, the nearest preceding caller turn (within
    `_LOOKBACK_TURNS`) supplies the question and anchors the topic. A deflection with no
    caller turn behind it is skipped; see the module docstring's limits. `withheld` is
    `withheld_topics` of the business.

    `raised` and `unanswered` are the two readings' findings as positions in `turns`: caller
    lines that raised a doubt, and (caller line, agent line) pairs read as not answered.
    """
    found: dict[int, tuple[int | None, Signal]] = {}
    recorded = recorded_lines((i, turn.speaker, turn.text) for i, turn in enumerate(turns))
    for i, turn in enumerate(turns):
        if turn.speaker != "agent" or not turn.text.strip():
            continue
        asked = _nearest_caller(turns, i)
        if asked is None or asked in found or asked in recorded:
            # One question deflected over two agent lines is one hit, not two.
            continue
        said = turns[asked].text.strip()
        doubt = asked in raised and not about_the_line(said)
        signal = is_gap(said, turn.text.strip(), raised=doubt)
        if signal is not None:
            found[asked] = (i, signal)
    for asked, reply in unanswered:
        if any(_one_turn(turns, asked, seen) for seen in found) or not left_open(turns, asked):
            continue
        answer = turns[reply].text if reply is not None else ""
        found[asked] = (reply, _classify(answer) or "unanswered_question")

    merged: dict[str, DetectedGap] = {}
    for asked in sorted(found):
        reply, signal = found[asked]
        caller_text = turns[asked].text.strip()
        agent_text = turns[reply].text.strip() if reply is not None else ""
        key, label = _topic(caller_text, agent_text, withheld)
        existing = merged.get(key)
        if existing is None:
            merged[key] = DetectedGap(
                topic_key=key,
                topic_label=label,
                question_redacted=caller_text,
                answer_redacted=agent_text,
                signal=signal,
            )
        else:
            # Same topic again this call: bump the count, keep the first example.
            merged[key] = replace(existing, hit_count=existing.hit_count + 1)
    return list(merged.values())


def _one_turn(turns: Sequence[Turn], a: int, b: int) -> bool:
    """Whether two caller lines are one turn: the transcript splits a sentence at a breath, and
    the two readings may each name a different piece of it."""
    return all(turns[i].speaker == "caller" for i in range(min(a, b), max(a, b) + 1))


def _nearest_caller(turns: Sequence[Turn], agent_idx: int) -> int | None:
    """The position of the closest caller turn in the `_LOOKBACK_TURNS` before `agent_idx`."""
    start = max(0, agent_idx - _LOOKBACK_TURNS)
    for j in range(agent_idx - 1, start - 1, -1):
        words = turns[j].text.split()
        if turns[j].speaker == "caller" and words:
            return j
        if turns[j].speaker == "agent" and len(words) > _HOLDING_LINE_MAX_WORDS:
            # An agent line between them that said something answered the question; a
            # later line ("you can call us anytime") is not the reply to it.
            return None
    return None


__all__ = [
    "DetectedGap",
    "RedactedTurn",
    "Signal",
    "Turn",
    "about_the_line",
    "caller_asked",
    "detect_gaps",
    "is_gap",
    "left_open",
    "topic_menu",
    "topics_in",
    "withheld_topics",
]
