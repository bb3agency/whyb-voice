"""Stopping a call mistake before the caller hears it, on our own call loop.

`turn_checks` names what went wrong once a call is over. Here the same checks read each sentence
after the model writes it and before the voice has it. Three things can come of that:

* DROPPED: the sentence holds nothing the caller has not heard, or must wait for their answer (the
  next step while this one is being done). It is not said, and neither the transcript nor the
  model's own history holds it, so a step held back is given on a later turn.
* RETRIED: nothing would be left to say. The model is asked once more, with the reason.
* NOTED: code cannot tell what should be said instead, so the model is told one line about this
  very turn, read last and kept nowhere.

NOTHING SAID FOR THE FIRST TIME IS DROPPED: a sentence goes only if every word that means something
in it was already said, or it cannot be answered or acted on yet. A figure, a price, a time, an
answer about being an AI or being recorded, what a tool found, and a repeat the caller asked for
are said whatever the checks say. TWO THINGS ARE NEVER SAID (D-1243): something of the person that
nothing here shows, and a time of day that is not the clock's.

HOW A CALL ENDS BY ITSELF is read here too (`SpeechWatch.ending`): a goodbye, "cut it" and "I will
call you" get one short goodbye and the line closes; a line on which the caller cannot hear is
checked, the last point said again, and then closed.

Pure and without Pipecat, so the API's tests replay whole calls through what the loop runs.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from functools import lru_cache
from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field

from whyb_shared import call_words
from whyb_shared import turn_checks as checks
from whyb_shared.asked_questions import (
    MOST_ASKED,
    Speaker,
    answers_one_of,
    asked_if_more,
    may_ask,
    offers_passed_over,
    presses,
    times_asked,
)
from whyb_shared.call_clock import (
    asks_the_time,
    beside_the_time,
    names_a_number,
    names_a_wait_or_day,
    only_tells_a_time,
    says_now,
    speaks_of_time,
    time_now,
)
from whyb_shared.call_language import (
    FULL_SENTENCE_WORDS,
    asks_for_language,
    call_languages,
    in_another_language,
    name_of,
)
from whyb_shared.call_moments import (
    LINE_CHECKS,
    Leaving,
    Moment,
    ask_for,
    asks_if_now_suits,
    asks_number_source,
    asks_who_or_why,
    cannot_hear,
    in_letters,
    is_confused,
    is_joking,
    leaving,
    lets_go,
    line_for,
    moment_of,
    no_more_calls,
    offers_to_stop,
    parting_line,
    places_once,
    says_sorry,
    wants_more,
)
from whyb_shared.call_script import compiled_answers, compiled_closes
from whyb_shared.letters import LATIN, script_of
from whyb_shared.number_reading import names_a_scale
from whyb_shared.opening_notices import may_ask_about_us, says_ai, says_recorded
from whyb_shared.spoken_guard import opens_with_greeting, without_greeting
from whyb_shared.spoken_marks import BRACKETED
from whyb_shared.spoken_moves import (
    asks_when_done,
    english_steps,
    line_ending,
    names_caller_action,
    offers_call_back,
    stacked_line,
    unbacked_thing,
    untrue_claim,
)
from whyb_shared.their_times import gives_clock_time, in_their_words

Action = Literal["dropped", "retried", "noted"]
Group = Literal["repeats", "steps", "wording", "guesses"]


class SpeechStop(BaseModel):
    """How often one kind of mistake was stopped on a call, and how. Never its words."""

    model_config = ConfigDict(extra="forbid")

    kind: Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[a-z_]+$")]
    action: Action
    count: int = Field(ge=1)


def summed(stops: Iterable[SpeechStop]) -> list[SpeechStop]:
    """One entry per kind and action."""
    counts: dict[tuple[str, Action], int] = {}
    for stop in stops:
        key = (stop.kind, stop.action)
        counts[key] = counts.get(key, 0) + stop.count
    return [SpeechStop(kind=k, action=a, count=n) for (k, a), n in sorted(counts.items())]


class OpenStep(BaseModel):
    """A small step of the script that is done only when the caller says what it waits for."""

    model_config = ConfigDict(extra="forbid")

    action: str = Field(max_length=600)
    wait_for: str = Field(max_length=600)


class SpeechRules(BaseModel):
    """Which mistakes the loop stops on this call: the console's switches. A group that is off
    leaves every sentence of its kinds as the model wrote it."""

    model_config = ConfigDict(extra="forbid")

    repeats: bool = True
    steps: bool = True
    wording: bool = True
    guesses: bool = True
    #: Ask the model once more when nothing sayable is left. Off, the original line is said.
    ask_again: bool = True
    #: How long the second answer may take before the original line is said after all.
    ask_again_limit_ms: int = Field(default=2000, ge=500, le=6000)
    #: A thinking line covers that wait after this long. Sooner than a slow reply's own filler,
    #: because the caller has waited one answer already.
    ask_again_filler_ms: int = Field(default=700, ge=200, le=5000)
    #: The script's small steps that wait for something, in the order it walks them.
    steps_waiting: list[OpenStep] = Field(default_factory=list, max_length=200)


@dataclass(frozen=True, slots=True)
class Handling:
    """What is done about one kind: the switch it is under and the ways it is stopped. No ways is a
    kind that can only be counted after the call, and `why` says why."""

    group: Group | None
    ways: tuple[Action, ...]
    why: str


#: Every kind `call_mistakes.LESSONS` counts; a test holds the two to the same names.
HANDLING: Final[Mapping[str, Handling]] = {
    "said_again": Handling("repeats", ("dropped", "retried"), "word for word, with no figure"),
    "asked_again": Handling("repeats", ("dropped", "retried"), "put a third time, it is let be"),
    "asked_answered": Handling("repeats", ("retried",), "the question still has to be asked"),
    "restated": Handling("repeats", ("dropped", "retried"), "only when it adds no word"),
    "repeated_turn": Handling("repeats", ("dropped",), "a second goodbye or thanks too"),
    "opened_again": Handling("repeats", ("dropped", "retried", "noted"), "greeting cut off"),
    "same_opening": Handling("repeats", ("dropped",), "the reaction is cut off the line"),
    "same_closing": Handling("repeats", ("noted",), "an ending is part of the point"),
    "offered_more_too_soon": Handling("repeats", ("dropped", "retried"), "a question of its own"),
    "reasked_name": Handling("repeats", ("noted",), "asking may be confirming"),
    "several_actions": Handling("steps", ("dropped", "noted"), "the next step waits for its turn"),
    "moved_on_unconfirmed": Handling("steps", ("dropped", "retried", "noted"), "the step is known"),
    "asked_done_too_soon": Handling("steps", ("dropped", "noted"), "the step stands alone"),
    "asks_when_done": Handling("steps", ("dropped", "noted"), "the step stands alone"),
    "missed_lookup": Handling("steps", ("noted",), "only when the caller says they are stuck"),
    "stalled": Handling("steps", ("retried",), "the reaction is said, then the next thing"),
    "too_long": Handling("wording", ("noted",), "a third sentence may be the answer"),
    "brackets": Handling("wording", ("dropped",), "the marks go and the words stay"),
    "formal_words": Handling("wording", ("dropped",), "swapped for the everyday word"),
    "wrong_language": Handling("wording", ("dropped", "retried", "noted"), "it is asked for again"),
    "third_person": Handling("wording", ("noted",), "code cannot rewrite the sentence"),
    "spelled_out": Handling("wording", ("noted",), "the address has to be said"),
    "caller_line": Handling("guesses", ("dropped", "noted"), "its answer to its own question"),
    "suggested_answer": Handling("guesses", ("dropped",), "the open question stands"),
    "goodbye_while_asking": Handling("guesses", ("dropped", "retried"), "the answer is said"),
    "picked_for_them": Handling("guesses", ("noted",), "before the reply is written"),
    "guessed_place": Handling("guesses", ("noted",), "before the reply is written"),
    "changed_place": Handling("guesses", ("noted",), "which place is right is not known"),
    "ignored_change": Handling("guesses", ("noted",), "before the reply is written"),
    "false_recall": Handling("guesses", ("noted",), "the figure itself may be right"),
    "invented_label": Handling("guesses", ("noted",), "the rest of the sentence may be right"),
    "unbacked_claim": Handling("guesses", ("retried", "noted"), "the rest may be right"),
    "false_history": Handling("guesses", ("dropped", "retried"), "THIS CALL is what is known"),
    "claimed_complete": Handling(None, (), "only a reading of the whole call shows it"),
    "missed_urgent": Handling(None, (), "only a reading of the whole call shows it"),
    "owner_rule_broken": Handling(None, (), "the rule is in the instructions; code has no copy"),
    "asked_too_often": Handling("repeats", ("dropped", "retried", "noted"), "a question let be"),
}


@dataclass(frozen=True, slots=True)
class Spoken:
    """One line of the conversation so far. `cut`: the caller spoke over it, and `text` is what they
    heard. `notice`: the whole of it said something about being an AI or being recorded."""

    speaker: Literal["agent", "caller", "tool"]
    text: str
    cut: bool = False
    notice: bool = False


@dataclass(frozen=True, slots=True)
class Note:
    """One line for the model about this turn, and the kinds it is meant to prevent.
    `may_listen`: it was told that it may say nothing (`LISTEN_MARK`). `may_say_again`: and that the
    call asks for what it did not understand when it writes `SAY_AGAIN_MARK`."""

    text: str
    kinds: tuple[str, ...]
    may_listen: bool = False
    may_say_again: bool = False


#: A note is read on every model request it is sent with; ESTIMATE four English characters a token,
#: so about eighty tokens.
NOTE_MAX_CHARS: Final = 320
_NOTE_LEAD: Final = "For this reply only:"
_STEP_CHARS: Final = 90
_QUOTE_CHARS: Final = 160
#: A step's note is sent this many turns running. The caller may have gone on to something else
#: without the step ever being called done.
_STEP_TURNS: Final = 2
#: A question of so few words, said back to the agent, is "what?" and not a new question.
_WHAT_WORDS: Final = 2
#: Of so few words a line with "no", "okay" or "thanks" in it is the caller closing; in a longer one
#: the word may open a worry ("no, you charge for it").
_CLOSING_WORDS: Final = 4

#: What the model writes in place of a reply to words that were not for it. A word of text and no
#: tool, because Pipecat 1.18 throws away an answer asked for early when it calls a tool, and asks
#: the model again once the turn is over (`services/llm_service.py`, "speculative inference wants a
#: tool call"). Shaped like an internal name, which the loop never lets a voice say.
LISTEN_MARK: Final = "keep_listening"
#: In place of a reply to words that were for it and that it did not understand, where the founder
#: has written how to ask.
SAY_AGAIN_MARK: Final = "say_it_again"
#: Told only on a turn on which silence can be right, so it cannot be a way out of a question. The
#: two kinds of words are kept apart: not for the agent is silence, for it and unclear is asking.
_MAY_LISTEN: Final = (
    "Only if their words were plainly for somebody beside them, or are scraps that mean nothing "
    f"here, write just {LISTEN_MARK} and nothing is said.",
    "Any doubt, or a worry or complaint: answer.",
)
_UNCLEAR: Final[Mapping[str, str]] = {
    "line": f"Meant for you but not understood? Write just {SAY_AGAIN_MARK}.",
    "words": "Meant for you but not understood? Ask once, never blaming the line.",
    "still": "Still not understood? Ask for the one part you missed, or offer another way, not the "
    "same words again and never blaming the line.",
}
#: What the model is told at a moment about the call itself, where it is the one that answers.
_AT_MOMENT: Final[Mapping[str, str]] = {
    "check": "They only want to know that you can hear them: say that you can, in a few words, and "
    "wait for them. Ask nothing.",
    "hear_us": "They check the line again though you answered: ask once if they can hear you, then "
    "wait. Ask nothing else.",
    "hold": "They asked you to wait: agree in two or three words and say no more. Ask nothing.",
    "let_me": "They want you to hear them out: say go ahead in two or three words. Ask nothing; "
    "your own question is dropped.",
    "point": "They do not hear you well: say your last point once more, shorter. Do not say that "
    "you hear them or that they can hear you.",
}
#: The quote between the two is as much of the line as they heard, from its end.
_SPOKEN_OVER: Final = (
    "They spoke over your last line and heard only",
    "Answer what they say now; go back to the rest of it only if they still need it.",
)
_HEARD_CHARS: Final = 60
_CONFUSED_NOTE: Final = (
    "They did not understand: say the same point in simpler words, then ask once, softly, if it is "
    "clear now."
)
#: A caller who asks who this is, why we called or what it is for has not asked for anything yet. On
#: the call of 20 Dec 2026 (19:02) the answer came each time with a question or a task behind it.
_ONLY_ANSWER: Final = (
    "They asked who you are, why, or what it is for: answer just that in one or two short "
    "sentences and stop. No question and nothing to do; the next move is theirs."
)
#: A caller who asks twice running has not been answered. On the call of 2 Jan 2027 (5:59 PM) "don't
#: you know the rate?" was asked four times and met each time with the same line, or with "which day
#: suits you?" alone.
_ASKED_ON: Final = (
    "They are still asking. Answer just what they ask now, in new words, never your last line "
    "again. You do not have it? Say so first, plainly, then who will tell them. Then stop: no "
    "question, no offer; the next move is theirs."
)
#: The same, when the answer written for it was one they have heard.
_NOT_ANSWERED: Final = (
    "says what you have told them already, and they are asking because it did not answer them. Say "
    "first, plainly, that you do not have it, or the part you do have, in new words; then who will "
    "tell them. Ask nothing."
)
#: Only on a call we placed, and only of the call: "what is that fee for?" is asked too, and its
#: answer is among the facts.
_WHY_WE_RANG: Final = (
    "Why you rang them? Give only the reason THIS CALL has; it has none? Say you do not know."
)
#: The caller is going (`call_moments.leaving`). On the call of 27 Dec 2026 "okay, namaste" was
#: answered with "any more help?" three times, and "I will call you tomorrow" with "at what time
#: should we call?".
_LEAVING: Final[Mapping[Leaving, str]] = {
    "goodbye": "They are saying goodbye: say one short goodbye and nothing else. Ask nothing.",
    "hang_up": "They want the call cut: say one short goodbye and nothing else. Ask nothing.",
    "will_call": "They will call you themselves: say they can call any time, then one short "
    "goodbye. Ask no time and nothing else.",
}
_LEAVING_AGAIN: Final = (
    "asks or offers something and they are going. Say one short goodbye and nothing else."
)
#: The same caller, who asked for something in that breath ("cut the call and never call me again").
#: Told "a goodbye and nothing else", the model takes no number off and sends no details.
_LEAVING_WISH: Final = (
    "They are going, and asked for something too: do that first, with a tool if one does it, or "
    "answer it in one short sentence. Then one short goodbye. Ask nothing."
)
_LEAVING_WISH_AGAIN: Final = (
    "asks or offers something and they are going. Do or answer what they asked for, then say one "
    "short goodbye. Ask nothing."
)
#: Before the time by the clock, which the model has no other way to be sure of.
_A_TIME: Final = (
    "They ask a time: if it is of what you just said, tell them that one. Only if they mean what "
    "time it is now, say it so:"
)
_JOKING: Final = (
    "They were joking: take it lightly in a few words and go on. No sorry, no offer to stop or to "
    "talk later."
)
_ONLY_ANSWER_AGAIN: Final = (
    "does not answer them. They asked who you are, why, or what it is for: answer just that, and "
    "ask nothing."
)
#: What a second request is told of a question that is to be let be.
_LEAVE_IT: Final = (
    "puts a question or an offer they have passed over already. Leave it. Answer what they just "
    "said, or say in a few words that you are listening. Ask nothing."
)
#: An offer they answered with a question or a doubt. On the call of 22 Dec 2026 (14:20) the same
#: help was offered four times, twice as a statement, and the caller asked why it kept being said.
_OFFERED: Final = (
    "You have offered this already and they have not taken it up:",
    "Do not offer or suggest it again in any words. Answer just what they said, in new words, or "
    "say you do not know it. Then stop; they will ask for it.",
)
#: In how many replies one thing may be explained in the same words.
_MOST_TOLD: Final = 2
#: A close shares this much of the words the script closes with, of which there are at least this
#: many: "thank you" alone is said anywhere on a call.
_CLOSE_SHARE: Final = 0.5
_WISHES_WELL: Final = call_words.LivePattern(
    lambda: call_words.say("speech_stops.wishes_well"), re.IGNORECASE
)
_CLOSE_WORDS: Final = 3
#: Two sentences explain one thing when the other has this share of the shorter one's words.
_TOLD_SHARE: Final = 0.75

#: What a second request says was wrong with the first answer, and what to do instead.
_AGAIN: Final[Mapping[str, str]] = {
    "said_again": "repeats what you already said. Say the next thing, or the point in new words.",
    "restated": "repeats what you just said. Take what they said and go on.",
    "repeated_turn": "repeats what you just said. Take what they said and go on.",
    "asked_again": "asks your last question again word for word. Take their answer, or ask what "
    "they meant in new words.",
    "asked_answered": "asks again what they just answered. Take their answer and go on.",
    "offered_more_too_soon": "asks again if they need anything else. If they are done, say one "
    "short goodbye; if not, give the next step.",
    "goodbye_while_asking": "says goodbye and they have not finished. Answer what they said as "
    "your instructions say, and go on. Say goodbye only if they want to stop.",
    "moved_on_unconfirmed": "goes on before the step they are on is done. Ask what they see now.",
    "opened_again": "asks again if now suits them. They are here: go on with your first step.",
    "unbacked_claim": "offers a call from us, which cannot be arranged on this call. Say that they "
    "can call whenever it suits them.",
    "wrong_language": "is not in the language of this call, which they have not asked to change.",
    "false_history": "tells them something of themselves that neither they nor THIS CALL said. "
    "Give only the reason you have, or say that you do not know.",
}

#: What a reply that got through is followed by, on the next turn only.
_AFTER: Final[Mapping[str, str]] = {
    "too_long": "Your last reply was too long: one or two short sentences now.",
    "several_actions": "Your last reply gave several things to do: give one now, then stop.",
    "asked_done_too_soon": "Do not ask if a step is done in the turn that gives it.",
    "asks_when_done": "Do not ask them to say when a step is done: give the step and stop.",
    "wrong_language": "Keep to the language this call is in.",
    "third_person": 'Speak to them as "you", never about "the caller".',
    "spelled_out": "Say an address or a name as its words read; spell it only if asked.",
    "caller_line": "Say only your own part; wait for their answer.",
    "reasked_name": "They have given their name: do not ask for it again.",
    "false_recall": "Do not say you told them something before; just say it.",
    "invented_label": "Name only a button or screen your steps give; else ask what they see.",
    "guessed_place": "Say where a button is only if your steps say it; else ask what they see.",
    "changed_place": "Say where a button is only if your steps say it; else ask what they see.",
    "unbacked_claim": "Say only what your facts say; for anything else the team will confirm.",
}


#: A line that came in another language than the call's, when they have asked for no other.
_HOLD_LANGUAGE: Final = "They have not asked to change the language: answer in"
#: Words the recogniser was unsure of, or too few in another language to be meant.
_MISHEARD: Final = "Their words may be misheard."
#: They have been asked if they want to know more; the second goes with it unless they said no.
_ASKED_IF_MORE: Final = "You have asked if they want to know more: do not ask it again."
_TELL_THEM: Final = "Tell them something new, or ask one thing about their own need."

#: They ask how we have their number, which nothing here may tell.
_NUMBER_SOURCE: Final = (
    "They ask how you have their number: say only what your instructions tell of it. If they tell "
    "nothing, say that you do not have that here, never a source, and offer not to call them again."
)

#: What a note may say, so that a reply which begins to read one out can be told.
NOTE_LINES: Final = (
    *_AGAIN.values(),
    *_AFTER.values(),
    *_MAY_LISTEN,
    *_UNCLEAR.values(),
    *_AT_MOMENT.values(),
    *_LEAVING.values(),
    _LEAVING_AGAIN,
    _LEAVING_WISH,
    _LEAVING_WISH_AGAIN,
    _A_TIME,
    _JOKING,
    *_SPOKEN_OVER,
    *_OFFERED,
    _LEAVE_IT,
    _CONFUSED_NOTE,
    _ONLY_ANSWER,
    _ASKED_ON,
    _NOT_ANSWERED,
    _WHY_WE_RANG,
    _ONLY_ANSWER_AGAIN,
    _HOLD_LANGUAGE,
    _MISHEARD,
    _ASKED_IF_MORE,
    _TELL_THEM,
    _NUMBER_SOURCE,
)


@lru_cache(maxsize=2048)
def _split(text: str) -> tuple[str, ...]:
    return tuple(checks.sentences(text))


@lru_cache(maxsize=4096)
def _key(sentence: str) -> tuple[str, ...]:
    return tuple(checks._words(sentence))


@lru_cache(maxsize=2048)
def _point(sentence: str) -> str:
    """`sentence` from its own point on: "Yes, we are open" says "we are open" again."""
    return checks.without_reaction(sentence)


def _holds(whole: tuple[str, ...], part: tuple[str, ...]) -> bool:
    size = len(part)
    return any(whole[at : at + size] == part for at in range(len(whole) - size + 1))


def _negative(text: str) -> bool:
    return checks.says_no(text)


def _gives_step(text: str) -> bool:
    """`text` tells the caller to do something on their phone."""
    return not checks.is_question(text) and (names_caller_action(text) or english_steps(text) > 0)


#: Asks for the moment, not for what they see: "tell me when it opens" has no question in it.
_WHEN: Final = re.compile(r"\bwhen\b", re.IGNORECASE)


def has_figure(text: str) -> bool:
    """A number, a price or a time, in digits or in words."""
    return bool(
        any(ch.isdigit() for ch in text)
        or checks._fact_words(text)
        or checks._number_values(text)
        or checks._HOUR_SAID.search(text)
    )


#: After a line with one of these "what is the time?" may be about it.
_SPEAKS_OF_A_TIME: Final = (has_figure, names_a_number, names_a_wait_or_day, speaks_of_time)


def _figures(text: str) -> tuple[list[str], object]:
    return re.findall(r"\d+", text), checks._number_values(text)


def wants_it_again(said: str) -> bool:
    """The caller asked to hear it again or was not heard whole: a repeat is then the right
    answer."""
    return (
        not said.strip()
        or checks.asks_to_repeat(said)
        or checks.broke_off(said)
        or (checks.asks_question(said) and len(_key(said)) <= _WHAT_WORDS)
    )


def _unfinished(talk: _Talk) -> bool:
    """The caller's last words do not close the call. Told from the words that do, and not from a
    list of worries: one that nobody wrote down ("you have put some fee on it, haven't you")
    was answered with a goodbye on the first real call."""
    said = checks.in_english(talk.said)
    if not said.strip() or checks.says_goodbye(said) or talk.leaving is not None:
        return False
    if no_more_calls(said) or checks.may_end_on(said):
        # "Why do you keep calling? Never call again" asks for nothing but that.
        return False
    if checks.caller_asks(said):
        return True
    if lets_go(said):
        # "Actually no, I am not interested, I do not need it" is a no however long it is.
        return False
    if checks.offers_more(talk.previous) and len(_key(said)) > _CLOSING_WORDS:
        # "Anything else?" is answered with a worry as often as with a no.
        return not (checks._closes_call(said) or _negative(said) or checks.bare_line(said))
    closes = checks.caller_signs_off(said) or (
        len(_key(said)) <= _CLOSING_WORDS and checks._closes_call(said)
    )
    return not (
        closes
        or checks.bare_line(said)
        or checks.offers_more(talk.previous)
        or checks.says_goodbye(talk.previous)
    )


def without_brackets(text: str) -> str:
    """`text` without bracket marks. A sentence that is nothing but a bracket is a direction to
    itself ("(Waiting for your reply.)") and goes; inside a sentence the words stay, set off by
    commas, because a price or a name may be in there."""
    if BRACKETED.search(text) is None:
        return text
    bare = text.strip().rstrip(".!?, ")
    opened = bare.count("(") + bare.count("[")
    # The sentence may have been cut before its closing bracket.
    whole = bare[:1] in "([" and (bare[-1:] in ")]" or not any(ch in bare for ch in ")]"))
    if whole and opened == 1 and not has_figure(bare):
        return ""
    out = BRACKETED.sub(lambda found: f", {found.group(0).strip('()[] ')}, ", text)
    out = " ".join(out.split())
    for mark in ",.!?;:":
        out = out.replace(f" {mark}", mark)
    while ",," in out or ", ," in out:
        out = out.replace(", ,", ",").replace(",,", ",")
    for mark in ".!?":
        out = out.replace(f",{mark}", mark)
    return out.strip(" ,")


def _sounds_of(line: str) -> set[str]:
    """How the words of `line` sound, so that "call" and "sales team" are the same words in the
    script's English letters and in the call's own."""
    keys = map(checks.sound_key, checks.content_words(line))
    return {key for key in keys if len(key) > 1}


def _wants_an_answer(line: str) -> bool:
    """`line` asks the caller something or gives them something to do."""
    return checks.gives_action(line) or any(map(checks.is_question, _split(line)))


def _since_time_asked(turns: Sequence[tuple[Speaker, str]]) -> int:
    """How many lines ago the caller last asked the time: 0 in their last one, `_TIME_LINES` or more
    when it no longer stands. Wanting it in English soon after asks for it again."""
    since = _TIME_LINES
    for line in (line for who, line in turns if who == "caller"):
        again = since < _TIME_LINES and speaks_of_time(line) and checks.asks_for_english(line)
        since = 0 if asks_the_time(line) or again else since + 1
    return since


_CLAUSE: Final = re.compile(r"\s*,\s*")


@dataclass(slots=True)
class _Talk:
    """The conversation as the checks read it: exchanges, the opening apart, and what the agent has
    already said in the turn it is in."""

    opening: str = ""
    opening_cut: bool = False
    #: Replies the caller heard whole, oldest first, each with the line it answered.
    exchanges: list[tuple[str, str]] = field(default_factory=list)
    said: str = ""
    #: The same, piece by piece as it was heard: a question said on its own is no less one for what
    #: came before it.
    pieces: list[str] = field(default_factory=list)
    so_far: str = ""
    previous: str = ""
    previous_cut: bool = False
    previous_notice: bool = False
    tool_answered: bool = False
    #: Every line of the agent's before this turn, the opening and those spoken over too.
    lines: list[str] = field(default_factory=list)
    #: Every line of both sides before this turn, and the caller's last words.
    turns: list[tuple[Speaker, str]] = field(default_factory=list)
    #: The lines whose questions were dropped, because the caller asked to be heard out.
    dropped: list[str] = field(default_factory=list)
    #: What the caller's last words are, when they are about the call itself and nothing else.
    moment: Moment | None = None
    #: The line before it asked the agent to wait.
    was_on_hold: bool = False
    #: How many turns running, up to this one, were about the line and had a whole answer, whether
    #: they said in one of those or in this one that they do not hear, and what the agent said last
    #: before them.
    line_answers: int = 0
    deaf: bool = False
    point: str = ""
    #: How the caller's last words end the call, and whether the ones before them did and were
    #: answered.
    leaving: Leaving | None = None
    left_before: bool = False
    #: What they asked for as they went: a call from us, which has to be agreed before the line
    #: closes, or anything else.
    wants_call: bool = False
    wish: bool = False
    #: They may ask what the agent is or whether they are recorded, which the model answers.
    about_us: bool = False
    #: A tool has answered on this call.
    looked_up: bool = False

    @property
    def going(self) -> Leaving | None:
        """`leaving`, when nothing is left to agree with them."""
        return None if self.wants_call else self.leaving

    @property
    def replies(self) -> list[str]:
        return [reply for _, reply in self.exchanges]


def _asked_if_heard(line: str) -> bool:
    """The agent asked whether it can be heard, in the founder's words or in plain ones."""
    by_language = call_words.table("call_moments.asks").values()
    return any(ask in line for asks in by_language for ask in asks["hear_us"]) or any(
        moment_of(part) == "hear_me" for part in _split(line)
    )


def _is_deaf(said: str, previous: str) -> bool:
    """The caller does not hear the agent: in so many words, or as a no to being asked."""
    return cannot_hear(said) or (
        len(_key(said)) <= _CLOSING_WORDS and _negative(said) and _asked_if_heard(previous)
    )


def _moment_of(said: str, previous: str) -> Moment | None:
    """`moment_of`, but for the agent's own check of the line said back as its answer ("are you on
    the line?", "on the line"): in Hindi a statement has the words of the question."""
    moment = moment_of(said)
    if (
        moment in LINE_CHECKS
        and moment != "hello"
        and any(moment_of(part) == moment for part in _split(previous))
        and not (checks.asks_question(said) or checks.asks_yes_or_no(said))
    ):
        return None
    return moment


def _wants_our_call(said: str) -> bool:
    return checks.asks_our_call(in_letters(said))


def _talk(spoken: Sequence[Spoken]) -> _Talk:
    """As `call_mistakes` folds a transcript: the agent's first words are its opening whoever spoke
    first, lines of one side in a row are one line, and a reply spoken over is no reply."""
    talk = _Talk()
    said: list[str] = []
    reply: list[str] = []
    opened = cut = tool = notice = False
    #: Their words before the last reply, what they answered, and how many replies came before.
    before_this: tuple[str, str, int] | None = None
    for line in spoken:
        words = line.text.strip()
        if line.speaker == "tool":
            tool = talk.looked_up = True
        elif words and line.speaker == "agent":
            reply.append(words)
            cut, notice = cut or line.cut, notice or line.notice
        elif words:
            if reply:
                text = " ".join(reply)
                asked, last = " ".join(said), talk.previous
                talk.lines.append(text)
                talk.turns += [("caller", asked), ("agent", text)]
                before = _moment_of(asked, last)
                deaf = opened and _is_deaf(asked, last)
                # The first answer to somebody we rang may be the reason for the call, which is a
                # point and no answer about the line.
                reason = not last and len(_key(text)) > _CLOSING_WORDS
                if opened and (deaf or before in LINE_CHECKS) and not reason:
                    talk.line_answers += not cut
                    talk.deaf = talk.deaf or deaf
                else:
                    talk.line_answers, talk.deaf, talk.point = 0, False, "" if cut else text
                if opened:
                    before_this = (asked, last, len(talk.lines) - 2)
                    if not cut:
                        talk.exchanges.append((asked, text))
                    talk.previous, talk.previous_cut = text, cut
                    talk.previous_notice = notice
                else:
                    opened, talk.opening, talk.opening_cut = True, text, cut
                talk.was_on_hold = before == "hold"
                said, reply, cut, notice = [], [], False, False
            if moment_of(words) == "let_me":
                talk.dropped += talk.lines[-1:]
            tool = False
            said.append(words)
    if opened:
        talk.so_far = " ".join(reply)
    else:
        # Nobody has answered the agent yet: what it has said is its opening.
        talk.opening = " ".join(reply)
    if before_this is not None:
        asked, last, replies = before_this
        gone = leaving(asked, previous=last, replies=replies)
        talk.left_before = gone is not None and not _wants_our_call(asked)
    talk.said, talk.pieces, talk.tool_answered = " ".join(said), said, tool
    talk.turns.append(("caller", talk.said))
    talk.about_us = may_ask_about_us(talk.said)
    talk.moment = None if talk.about_us else _moment_of(talk.said, talk.previous)
    if opened:
        talk.deaf = talk.deaf or _is_deaf(talk.said, talk.previous)
        last = talk.previous or talk.opening
        how = leaving(talk.said, previous=last, replies=len(talk.lines) - 1)
        talk.leaving = how
        talk.wants_call = how is not None and _wants_our_call(talk.said)
        talk.wish = how is not None and (talk.about_us or wants_more(talk.said, how))
    return talk


Verdict = Literal["say", "skip", "ask", "leave", "wait", "react", "untrue"]
#: What a caller who checks the line again and again gets, in this order: an answer, "can you hear
#: me?", the agent's last point again, and the end of the call.
LineStage = Literal["check", "hear_us", "point", "lost"]
_LINE_STAGES: Final[tuple[LineStage, ...]] = ("check", "hear_us", "point", "lost")
#: What closes the line without the model hanging up: a goodbye is due and then it closes; one has
#: been said already; or they cannot hear us.
Ending = Literal["goodbye", "said", "lost"]
#: So many sentences of the last point are said again, and no point is longer.
_POINT_SENTENCES: Final = 2
#: The opening and one answer.
_FIRST_LINES: Final = 2
#: In how many of the caller's last lines a question about the time still stands.
_TIME_LINES: Final = 3


@dataclass(frozen=True, slots=True)
class _Judged:
    """`say` (perhaps with a part cut off), `skip` (nothing in it is new), `ask` (a question put
    again, which has to be asked in new words), `leave` (a question that is let be), `wait` (this
    and the rest belong to a later turn), `react` (a stock reaction or greeting on its own, said
    only if nothing follows it) or `untrue` (never said, whatever else there is)."""

    verdict: Verdict
    text: str
    kind: str = ""


class SpeechWatch:
    """What one call's agent has said and is about to say."""

    def __init__(
        self,
        rules: SpeechRules,
        *,
        language: str,
        others: Sequence[str] = (),
        given: str = "",
        can_search: bool = False,
        can_listen: bool = False,
        can_call_back: bool = True,
        placed: bool = False,
        facts: str | None = None,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        """`others`: what the agent speaks besides `language`.
        `can_listen`: whoever asks the model can say nothing when it writes `LISTEN_MARK`.
        `can_call_back`: a call back can be booked on this call.
        `placed`: we rang them, so their first "hello" is them picking up. `facts`: what THIS CALL
        tells of the person (`engine.this_call_facts`); None where that is not known, and nothing
        said of them is then held against it."""
        self.facts = facts
        self.now = now
        self.rules = rules
        self.language = language
        self.others = tuple(others)
        self._given = given
        #: What the script answers, by what it answers.
        self.answers = compiled_answers(given)
        #: The words of each way the script ends a call, where they tell one from any other thanks.
        self._closes = [
            keys for line in compiled_closes(given) if len(keys := _sounds_of(line)) >= _CLOSE_WORDS
        ]
        self._can_search = can_search
        self._speaks = language
        self._can_listen = can_listen
        self._can_call_back = can_call_back
        self._placed = placed
        #: The last turn was not answered, because it was not for the agent.
        self._kept_listening = False
        #: The founder's line said last for a moment about the call itself.
        self._line_said = ""
        #: The script's ordered steps, which are said for as long as they take.
        self.actions = tuple(step.action for step in rules.steps_waiting)
        self._counts: dict[tuple[str, Action], int] = {}
        #: The step the caller is on, where the next is looked for, and the same before the last
        #: reply, for one the caller spoke over.
        self._step: int | None = None
        self._next = 0
        self._before: tuple[int | None, int] = (None, 0)
        self._step_turns = 0
        self._after: list[str] = []
        self._places: checks.Places | None = None
        #: The conversation last read, and what was read of it: a turn asks for it five times, and
        #: it is the whole call each time.
        self._read: tuple[tuple[Spoken, ...], _Talk] | None = None

    def _talk(self, spoken: Sequence[Spoken]) -> _Talk:
        lines = tuple(spoken)
        if self._read is None or self._read[0] != lines:
            self._read = (lines, _talk(lines))
        return self._read[1]

    # -- the count --------------------------------------------------

    def count(self, kind: str, action: Action) -> None:
        self._counts[kind, action] = self._counts.get((kind, action), 0) + 1

    def stops(self) -> list[SpeechStop]:
        return [SpeechStop(kind=k, action=a, count=n) for (k, a), n in sorted(self._counts.items())]

    def on(self, kind: str) -> bool:
        group = HANDLING[kind].group
        return group is not None and bool(getattr(self.rules, group))

    @property
    def anything_on(self) -> bool:
        rules = self.rules
        return rules.repeats or rules.steps or rules.wording or rules.guesses

    # -- the language of the call --------------------------------------------------

    def call_speaks(self, talk: _Talk) -> str:
        """The language the call is in; empty once they have moved it to English, where nothing is
        held to letters, and while they have named another and not yet spoken it."""
        lines = [text for speaker, text in talk.turns if speaker == "caller"]
        if self._chose_english(lines):
            return ""
        in_these = call_languages(lines, self.language, self.others)
        return in_these[0] if len(in_these) == 1 else ""

    def _in_another(self, talk: _Talk) -> str:
        """The language to answer in, when their last words came in another; else empty."""
        speaks = self.call_speaks(talk) if self.others and self.rules.wording else ""
        return speaks if speaks and in_another_language(talk.said, speaks) else ""

    # -- before the model is asked --------------------------------------------------

    def open_step(self, talk: _Talk) -> OpenStep | None:
        step = self._before[0] if talk.previous_cut else self._step
        return self.rules.steps_waiting[step] if step is not None else None

    def note(
        self, spoken: Sequence[Spoken], language: str = "", *, unsure: bool = False
    ) -> Note | None:
        """What the model is told about the turn it is asked for; None when there is nothing to
        say. Asked as often as the model is: no count moves here. `language`: the
        one the agent speaks now, its own when not given. `unsure`: the recogniser was not sure of
        their words."""
        self._speaks = language or self.language
        talk = self._talk(spoken)
        if not talk.said or talk.so_far or not self.anything_on:
            return None
        if self.rules.guesses and talk.going is not None:
            return Note(f"{_NOTE_LEAD} {_LEAVING_WISH if talk.wish else _LEAVING[talk.going]}", ())
        if (stage := self.line_stage(talk)) is not None:
            return Note(f"{_NOTE_LEAD} {_AT_MOMENT['hear_us' if stage == 'lost' else stage]}", ())
        if (moment := self.moment(talk)) is not None and moment != "back":
            return Note(f"{_NOTE_LEAD} {_AT_MOMENT[moment]}", ())
        if self.rules.guesses and any(map(asks_the_time, talk.pieces)):
            told = time_now(self.now(), self._speaks)
            if self.time_of_that(talk, self._speaks):
                return Note(f'{_NOTE_LEAD} {_A_TIME} "{told}"', ())
            return Note(f'{_NOTE_LEAD} They ask what time it is now. Say it so: "{told}"', ())
        if self._placed and self.rules.guesses and asks_number_source(talk.said):
            return Note(f"{_NOTE_LEAD} {_NUMBER_SOURCE}", ("unbacked_claim",))
        # Whoever asks if this is an AI, or recorded, is answered in the language they ask it in.
        if not talk.about_us and (held := self._in_another(talk)):
            text = f"{_NOTE_LEAD} {_HOLD_LANGUAGE} {name_of(held)}."
            scrap = unsure or len(checks._words(talk.said)) < FULL_SENTENCE_WORDS
            if not scrap:
                return Note(text, ("wrong_language",))
            how = self._how_to_ask_again(talk)
            text = f"{text} {_MISHEARD} {_UNCLEAR[how]}"
            return Note(text, ("wrong_language",), may_say_again=how == "line")
        if self.rules.guesses and is_joking(talk.said) and not talk.about_us:
            return Note(f"{_NOTE_LEAD} {_JOKING}", ())
        if self.only_answers(talk):
            why = f" {_WHY_WE_RANG}" if self._placed else ""
            return Note(f"{_NOTE_LEAD} {_ONLY_ANSWER}{why}{self._offered_line(talk)}", ())
        if self.asked_on(talk):
            return Note(f"{_NOTE_LEAD} {_ASKED_ON}", ())
        lines: list[tuple[str, str]] = []
        if self.rules.steps:
            lines += self._step_lines(talk)
        if self.rules.guesses:
            lines += self._guess_lines(talk)
        if self.rules.repeats:
            lines += self._repeat_lines(talk)
        lines += [(kind, _AFTER[kind]) for kind in self._after if self.on(kind)]
        text, kinds = _NOTE_LEAD, []
        for kind, line in lines:
            if len(text) + 1 + len(line) <= NOTE_MAX_CHARS and line not in text:
                text = f"{text} {line}"
                kinds.append(kind)
        if self.rules.repeats and talk.previous_cut and not talk.previous_notice:
            heard = talk.previous[-_HEARD_CHARS:].partition(" ")[2] or talk.previous
            heard = talk.previous if len(talk.previous) <= _HEARD_CHARS else heard
            text = f'{text} {_SPOKEN_OVER[0]} "{heard}". {_SPOKEN_OVER[1]}'
        text += self._offered_line(talk)
        if self._explains(talk) and not ask_for("clear_now", self._speaks):
            text = f"{text} {_CONFUSED_NOTE}"
        may_listen, how = self._may_listen(talk), ""
        if may_listen:
            how = self._how_to_ask_again(talk)
            text = f"{text} {_MAY_LISTEN[0]} {_UNCLEAR[how]} {_MAY_LISTEN[1]}"
        elif unsure and self.rules.guesses and talk.previous:
            how = self._how_to_ask_again(talk)
            text = f"{text} {_MISHEARD} {_UNCLEAR[how]}"
        note = Note(text, tuple(kinds), may_listen, how == "line")
        return note if text != _NOTE_LEAD else None

    def passed_over(self, talk: _Talk) -> list[str]:
        """The offers that are let be. None on a step: they are doing what was offered."""
        if not self.rules.repeats or self.open_step(talk) is not None:
            return []
        return offers_passed_over(talk.turns)

    def _offered_line(self, talk: _Talk) -> str:
        passed = self.passed_over(talk)
        if not passed:
            return ""
        return f' {_OFFERED[0]} "{passed[-1][:_QUOTE_CHARS]}". {_OFFERED[1]}'

    def _how_to_ask_again(self, talk: _Talk) -> str:
        line = ask_for("say_again", self._speaks)
        if line and line in talk.previous:
            return "still"
        return "line" if line else "words"

    def line_stage(self, talk: _Talk) -> LineStage | None:
        """What a caller who checks the line, or says they cannot hear, is owed; None when the turn
        is about something else. Each stage once: on the call of 27 Dec 2026 "go ahead", "I am here"
        and "can you hear me?" went round for fifty seconds. Somebody who says they do not hear has
        no use for "go ahead", so they begin a stage further."""
        if not self.rules.repeats or not talk.lines or talk.about_us:
            return None
        if self.moment(talk) not in LINE_CHECKS and not _is_deaf(talk.said, talk.previous):
            return None
        return _LINE_STAGES[min(talk.line_answers + talk.deaf, len(_LINE_STAGES) - 1)]

    def _last_point(self, talk: _Talk) -> str:
        return " ".join(_split(talk.point)[-_POINT_SENTENCES:])

    def ending(self, spoken: Sequence[Spoken]) -> Ending | None:
        """How this turn ends the call, whether or not the model hangs up."""
        talk = self._talk(spoken)
        if talk.so_far or talk.tool_answered or not talk.lines:
            return None
        if self.line_stage(talk) == "lost":
            return "lost"
        if not self.rules.guesses:
            return None
        over = not talk.about_us and (talk.left_before or checks.says_goodbye(talk.previous))
        if over and (talk.going is not None or checks.bare_line(talk.said)):
            return "said"
        if talk.going is not None:
            return "goodbye"
        # Our own close, and nothing in their "okay, thank you" but that: one goodbye, and the
        # line closes unless they go on.
        done = checks.bare_line(talk.said) and not (talk.about_us or talk.wants_call)
        return "goodbye" if done and self._over(talk) else None

    def _over(self, talk: _Talk) -> bool:
        """Our close was the last thing said, or they thank us for an answer given after it."""
        if self._closed(talk.previous, talk.said):
            return True
        return (
            bool(checks._THANKS.search(talk.said))
            and not _wants_an_answer(talk.previous)
            and any(map(self._closed, talk.lines))
        )

    def said_its_close(self, spoken: Sequence[Spoken]) -> bool:
        """The agent's last words ended the call, and the caller has not spoken since."""
        last = next((line for line in reversed(spoken) if line.speaker != "tool"), None)
        return (
            self.rules.guesses
            and last is not None
            and last.speaker == "agent"
            and not last.cut
            and any(line.speaker == "caller" for line in spoken)
            and (checks.says_goodbye(last.text) or self._closed(last.text))
            and not _wants_an_answer(last.text)
        )

    def _closed(self, line: str, answered: str = "") -> bool:
        """`line` is the script's own close: it thanks them in the words of the closing step, and
        asks nothing. "Thank you, noted" half way through is not. A script that shows no words for
        its close is told by both sides saying thanks, or by our wishing them a good day."""
        if not checks._THANKS.search(line) or _wants_an_answer(line):
            return False
        said = _sounds_of(line)
        if not self._closes:
            wished = _WISHES_WELL.search(line) is not None
            return len(said) >= _CLOSE_WORDS and (
                wished or checks._THANKS.search(answered) is not None
            )
        return any(len(close & said) / len(close) >= _CLOSE_SHARE for close in self._closes)

    def parting(self, spoken: Sequence[Spoken], ending: Ending | None, language: str) -> str:
        """The founder's last words for a turn that ends the call, said with no model asked. Empty
        where he wrote none, and where the caller asked for something in the same breath."""
        talk = self._talk(spoken)
        if ending == "lost":
            return parting_line("lost", language)
        how = talk.going
        if ending != "goodbye" or talk.opening_cut or talk.wish:
            return ""
        return parting_line("will_call" if how == "will_call" else "goodbye", language)

    def time_of_that(self, talk: _Talk, language: str) -> bool:
        """ "What is the time?" may be about the agent's last line: it spoke of a time, a day or a
        figure ("your appointment is tomorrow at eleven")."""
        before = talk.previous
        spoke = any(f(before) for f in _SPEAKS_OF_A_TIME)
        return spoke and not (says_now(talk.said) or only_tells_a_time(before, language))

    def _time_told(self, talk: _Talk, language: str) -> str:
        """The answer to a caller who asks the time and nothing else; empty for any other."""
        said = talk.said
        if not self.rules.guesses or talk.going is not None or talk.about_us:
            return ""
        english = (
            _since_time_asked(talk.turns[:-1]) < _TIME_LINES
            and speaks_of_time(said)
            and checks.asks_for_english(said)
        )
        clock = asks_the_time(said) and not self.time_of_that(talk, language)
        if not english and not clock:
            return ""
        beside = _split(beside_the_time(said))
        if english:
            # "Tell me the time in English" is a request, and about nothing else.
            beside = tuple(part for part in beside if not speaks_of_time(part))
        if any(map(checks._asks_or_requests, beside)):
            return ""
        return time_now(self.now(), "en" if english else language)

    def _explains(self, talk: _Talk) -> bool:
        """The reply to come explains something to a caller who said they did not understand. Not on
        a step, where "understood?" hurries them, nor straight after it was asked."""
        asked = ask_for("clear_now", self._speaks)
        return (
            self.rules.repeats
            and is_confused(talk.said)
            and self.open_step(talk) is None
            and not (asked and asked in talk.previous)
        )

    def ask_if_clear(self, spoken: Sequence[Spoken], reply: str, language: str) -> str:
        """The founder's "is it clear now?", for after `reply`, when it explained and asks nothing
        of its own; empty otherwise."""
        talk = self._talk(spoken)
        explained = not checks.only_reaction(reply) and not any(
            checks.is_question(s) or _gives_step(s) or checks.says_goodbye(s) for s in _split(reply)
        )
        return ask_for("clear_now", language) if explained and self._explains(talk) else ""

    def moment(self, talk: _Talk) -> Moment | None:
        """What the caller's last words are about the call itself. Not the "hello" of somebody we
        rang, who has just picked up and is owed the reason, nor one said before the agent has
        spoken at all, as a typed chat begins, nor a "yes, tell me" that answers the agent: only
        after a wait does it say that they are back."""
        first = not talk.previous and (self._placed or not talk.lines)
        greets = first and talk.moment in LINE_CHECKS
        answers = talk.moment == "back" and not talk.was_on_hold
        return None if greets or answers or not self.rules.repeats else talk.moment

    def only_answers(self, talk: _Talk) -> bool:
        """This turn holds the answer and nothing behind it. Not while a step is being done, where
        "why?" is about the step and the next action is what they want."""
        return self.rules.steps and self.open_step(talk) is None and asks_who_or_why(talk.said)

    def asked_on(self, talk: _Talk) -> bool:
        """The caller asks for the second time running, so what they ask is all this turn is for.
        Not while a step is being done, where a question is about the step, nor about the line."""
        if not (self.rules.repeats and talk.exchanges and self.open_step(talk) is None):
            return False
        if self.moment(talk) is not None or talk.going is not None:
            return False
        said, _reply = talk.exchanges[-1]
        before = talk.exchanges[-2][1] if len(talk.exchanges) > 1 else talk.opening
        return checks.wants_to_know(talk.said, talk.previous) and checks.wants_to_know(said, before)

    def on_hold(self, spoken: Sequence[Spoken]) -> bool:
        """The caller asked for a minute and has not spoken since."""
        return self._talk(spoken).moment == "hold"

    def line_answer(self, spoken: Sequence[Spoken], language: str) -> str:
        """What is said at once, with no model asked: the time, the agent's last point again, or the
        founder's own line for a moment about the call itself, when `language` has one. Empty where
        the model answers, as it does until the opening has been heard whole, because the opening
        holds the notices (hard rule 5)."""
        talk = self._talk(spoken)
        if not talk.opening or talk.opening_cut or talk.so_far or talk.tool_answered:
            return ""
        if told := self._time_told(talk, language):
            return told
        stage, moment = self.line_stage(talk), self.moment(talk)
        if stage == "hear_us" and (asks := ask_for("hear_us", language)):
            return asks
        if stage == "point" and (point := self._last_point(talk)):
            return point
        return line_for(moment, language, last=self._line_said) if moment is not None else ""

    def line_said(self, line: str) -> None:
        """`line` (`line_answer`) is being said."""
        self._line_said = line
        self._kept_listening = False

    def _may_listen(self, talk: _Talk) -> bool:
        """Whether saying nothing can be right after these words. Never after a question, a request,
        an answer, thanks, "I have done it", a goodbye or an "okay", while they do what they were
        told to, twice running, or before they have been told anything: a wrong silence is worse
        than a line too many."""
        said = talk.said
        if (
            not (self._can_listen and self.rules.guesses and talk.previous)
            or self._kept_listening
            or self.open_step(talk) is not None
            or talk.about_us
        ):
            return False
        return not (
            any(map(checks._asks_or_requests, talk.pieces))
            or wants_it_again(said)
            or checks.bare_line(said)
            or has_figure(said)
            or checks._THANKS.search(said)
            or checks._CALLER_DONE.search(said)
            or checks.speaks_to_us(said)
            or checks.may_end_on(said)
            or no_more_calls(said)
            or checks.gives_action(talk.previous)
            or checks.says_goodbye(said)
            or checks.caller_signs_off(said)
            or checks.says_they_will_call(said)
            or offers_call_back(said)
            or checks.says_stuck(said)
            or (_negative(said) and len(_key(said)) <= _CLOSING_WORDS)
            or answers_one_of(said, talk.previous)
        )

    def keeps_listening(self) -> None:
        """This turn was let go unanswered."""
        self._kept_listening = True

    def _step_lines(self, talk: _Talk) -> list[tuple[str, str]]:
        said = talk.said
        found: list[tuple[str, str]] = []
        step = self.open_step(talk)
        elsewhere = (
            wants_it_again(said)
            or checks.asks_question(said)
            or checks.says_they_will_call(said)
            or offers_call_back(said)
        )
        if step is not None and not elsewhere:
            on = f"They are on this step: {step.action[:_STEP_CHARS].rstrip('.')}. It is done only "
            on += f"when: {step.wait_for[:_STEP_CHARS].rstrip('.')}."
            if checks.bare_line(said):
                how = "They have not shown it: ask what they see, and do not give the next step."
                found.append(("moved_on_unconfirmed", f"{on} {how}"))
            elif self._step_turns < _STEP_TURNS:
                how = "If they show it, give the next step, one only; if not, answer what they "
                how += "said and come back to this one."
                found.append(("moved_on_unconfirmed", f"{on} {how}"))
        if self._can_search and checks.says_stuck(said) and not checks.asks_to_repeat(said):
            found.append(("missed_lookup", "They are stuck: search your information first."))
        return found

    def _guess_lines(self, talk: _Talk) -> list[tuple[str, str]]:
        said = talk.said
        found: list[tuple[str, str]] = []
        if checks.changed_choice(said, " ".join((talk.opening, *talk.replies))):
            how = "They changed an earlier choice: go back and change it first."
            found.append(("ignored_change", how))
        asked = checks.past_not_our_call(said)
        wants_call = offers_call_back(asked) or bool(checks._CALL_ME_BACK.search(asked))
        if wants_call and not checks.says_they_will_call(said) and not self._named_a_time(talk):
            how = "They named no time for the call back: ask which day and time suit them."
            if names_a_wait_or_day(said) or checks._number_values(said):
                # The call-back tool takes "in ten minutes" or a day alone, and offers the rest.
                how = "They said when to call: take just that, and pick no day or time for them."
            found.append(("picked_for_them", how))
        elif (
            any(checks._offered_numbers(s) for s in _split(talk.previous))
            and not checks._number_values(said)
            and not checks.asks_question(said)
        ):
            how = "They named none of the choices you gave: answer what they said, then ask "
            how += "again, pick none."
            found.append(("picked_for_them", how))
        on_screen = self.open_step(talk) is not None or any(map(_gives_step, _split(talk.previous)))
        # "Where are you?" is not about a button.
        if on_screen and checks.asks_where(said):
            found.append(("guessed_place", _AFTER["guessed_place"]))
        return found

    @staticmethod
    def _named_a_time(talk: _Talk) -> bool:
        return any(
            checks._HOUR_SAID.search(said) or checks._YOUR_CHOICE.search(said)
            for said in (talk.said, *(said for said, _ in talk.exchanges))
        )

    @staticmethod
    def _repeat_lines(talk: _Talk) -> list[tuple[str, str]]:
        if asked_if_more(talk.lines[-1:]) and not lets_go(talk.said):
            tell = "" if checks.says_no(talk.said) else f" {_TELL_THEM}"
            return [("asked_too_often", f"{_ASKED_IF_MORE}{tell}")]
        # Also when they have asked who is calling first and then say "okay" to the answer.
        okay = len(talk.lines) == _FIRST_LINES and checks.bare_line(talk.said)
        if (okay or not talk.previous) and asks_if_now_suits(talk.opening):
            how = "You have greeted them and asked if now suits: do neither again."
            return [("opened_again", how)]
        endings = [line_ending(r, checks.REPLY_ENDING_WORDS) for r in talk.replies[-2:]]
        if (
            len(endings) == 2
            and endings[0] is not None
            and endings[0] == endings[1]
            and not checks.says_goodbye(talk.previous)
        ):
            return [("same_closing", "End this reply in other words than your last two.")]
        return []

    # -- when the model hangs up, and when nobody speaks -------------------------------------------

    def ends_too_soon(self, spoken: Sequence[Spoken]) -> bool:
        """The model is hanging up on a caller whose last words do not close the call."""
        return self.on("goodbye_while_asking") and _unfinished(self._talk(spoken))

    def gave_something_to_do(self, spoken: Sequence[Spoken]) -> bool:
        """The caller is quiet because they are doing what the agent asked on their phone."""
        talk = self._talk(spoken)
        last = talk.so_far or ("" if talk.said else talk.opening)
        return self._step is not None or checks.gives_action(last)

    def note_used(self, note: Note) -> None:
        """The reply asked for with `note` has begun."""
        for kind in note.kinds:
            self.count(kind, "noted")
        if "moved_on_unconfirmed" in note.kinds:
            self._step_turns += 1

    # -- while a reply is written --------------------------------------------------

    def reply(self, spoken: Sequence[Spoken]) -> ReplyGate:
        talk = self._talk(spoken)
        if talk.previous_cut:
            self._step, self._next = self._before
        return ReplyGate(self, talk)

    # -- after it --------------------------------------------------

    def reply_over(self, talk: _Talk, reply: str) -> None:
        """The reply as it was said. Called when its last sentence has gone to the voice, so what
        is worked out here holds nobody up."""
        self._kept_listening = False
        if not reply.strip() or not self.anything_on:
            return
        self._follow_steps(reply)
        said = talk.said
        lines = [*(line for line, _ in talk.exchanges), said]
        found = [
            problem.kind
            for problem in checks.turn_problems(
                reply,
                caller_said=said,
                language=self.language,
                caller_chose_english=self._chose_english(lines),
                call_speaks=self.call_speaks(talk) if self.others else "",
            )
        ]
        caller = " ".join(lines)
        if checks._GIVES_NAME.search(caller) and checks._ASKS_NAME.search(reply):
            found.append("reasked_name")
        if checks.false_recall(reply, " ".join((talk.opening, *talk.replies, talk.so_far))):
            found.append("false_recall")
        if self._given:
            given = f"{self._given} {caller}"
            if not talk.tool_answered and checks.invented_label(reply, given):
                found.append("invented_label")
            elif not talk.tool_answered and unbacked_thing(reply, given):
                found.append("unbacked_claim")
            if self._places is None:
                self._places = checks.Places(self._given)
            guessed, changed = self._places.read(reply, said, looked_up=talk.tool_answered)
            found += ["guessed_place"] if guessed else []
            found += ["changed_place"] if changed else []
        self._after = [kind for kind in dict.fromkeys(found) if kind in _AFTER]

    def _chose_english(self, lines: Sequence[str]) -> bool:
        run = 0
        for line in lines:
            run = checks.english_run(run, line, self.language)
            if run >= checks.ENGLISH_SWITCH_LINES:
                return True
        return False

    def _follow_steps(self, reply: str) -> None:
        steps = self.rules.steps_waiting
        if not steps:
            return
        self._before = (self._step, self._next)
        if (
            self._step is not None
            and checks.gives_action(reply)
            and not checks._gives_step(reply, steps[self._step].action)
        ):
            self._step = None
        given = next(
            (
                at
                for at in range(self._next, len(steps))
                if checks._gives_step(reply, steps[at].action)
            ),
            None,
        )
        if given is not None:
            self._step, self._next, self._step_turns = given, given + 1, 0

    def catch_up(self, spoken: Sequence[Spoken]) -> None:
        """A call that goes on in this process: the step it was on is found again."""
        for line in spoken:
            if line.speaker == "agent":
                self._follow_steps(line.text)


class ReplyGate:
    """One reply of the model's, a sentence at a time: what is said, what is held, and whether the
    model should be asked again."""

    def __init__(self, watch: SpeechWatch, talk: _Talk, *, last_try: bool = False) -> None:
        self._watch = watch
        self._talk = talk
        self._last_try = last_try
        #: What has gone to the voice in this turn, words said before a tool ran included.
        self._said: list[str] = list(_split(talk.so_far)) if talk.so_far else []
        #: Where this reply begins in it.
        self._from = len(self._said)
        self._held: list[_Judged] = []
        self._over = False
        said = talk.said
        self._again = wants_it_again(said)
        #: Their words are about the call itself, so no question of the agent's goes behind the
        #: answer: at a check of the line none put before, at the others none at all.
        self._moment = watch.moment(talk)
        #: They asked for nothing and did not say "okay", after which it is the agent's turn.
        #: "Please wait" is a request too, and a question does not answer it.
        owed = checks._asks_or_requests(said) or checks.bare_line(said)
        self._nothing_owed = self._moment is not None or not owed
        if talk.going is not None:
            self._nothing_owed = True
        self._again = self._again or watch.line_stage(talk) == "point"
        self._time_asked = _since_time_asked(talk.turns)
        self._time_told = False
        self._time_of_that = watch.time_of_that(talk, watch._speaks)
        self._asks = checks.asks_question(said) or checks.asks_yes_or_no(said)
        #: They ask for the second time running.
        self._asked_on = watch.asked_on(talk)
        self._only_answer = watch.only_answers(talk) or self._asked_on
        #: They asked for something, so a question of ours is no answer to it.
        self._asked_us = checks.wants_to_know(said, talk.previous or talk.opening)
        self._passed_over = watch.passed_over(talk)
        #: Nothing is stopped in an answer about being an AI or being recorded (hard rule 5).
        self._truthful = says_ai(said) or says_recorded(said)
        #: A reply is held to the call's language, but for one they have just asked about.
        named = asks_for_language(said, (watch.language, *watch.others)) if watch.others else None
        settled = watch.others and watch.rules.wording and named is None
        self._speaks = watch.call_speaks(talk) if settled else ""

    # -- what the guard asks --------------------------------------------------

    @property
    def reply_so_far(self) -> str:
        return " ".join(self._said[self._from :])

    @property
    def spoke(self) -> bool:
        return len(self._said) > self._from

    @property
    def substance(self) -> bool:
        """This reply said something that is more than "okay"."""
        return any(not checks.only_reaction(s) for s in self._said[self._from :])

    @property
    def held_kind(self) -> str:
        """Why the first held sentence is held; empty when none is, or it is only a reaction."""
        return next((h.kind for h in self._held if h.verdict != "react"), "")

    @property
    def needs_another(self) -> bool:
        """Nothing sayable has come so far. True as soon as the first sentence is held, so the
        second request can start while the first answer is still being read."""
        if self._moment is not None and self.spoke:
            # "Sure." is the whole answer to somebody who asks for a minute.
            return False
        return (
            bool(self.held_kind)
            and not self.substance
            and not self._last_try
            and self._watch.rules.ask_again
        )

    @property
    def only_reacted(self) -> bool:
        """The whole reply is a reaction to a caller who asked nothing and is doing nothing, so
        they would have to ask what comes next."""
        said, watch = self._talk.said, self._watch
        return (
            watch.on("stalled")
            and watch.rules.ask_again
            and not self._last_try
            and self._moment is None
            and not self._held
            and self.spoke
            and not self.substance
            and checks.hears_stalls(watch.language)
            and bool(said)
            and not checks._asks_or_requests(said)
            and not checks._ASKS_TO_WAIT.search(said)
            and not checks.broke_off(said)
            and not checks._closes_call(said)
            and not checks.gives_action(self._talk.previous)
        )

    def second(self) -> ReplyGate:
        """The gate of the second answer: it is never asked for again."""
        gate = ReplyGate(self._watch, self._talk, last_try=True)
        gate._said = list(self._said)
        gate._from = len(gate._said)
        return gate

    def again_note(self) -> str:
        """What the model is told when it is asked again: what it wrote, and why it was not said."""
        kind = self.held_kind
        if not kind:
            return "You only reacted. Go on now with your next question or step, no new reaction."
        held = next(h for h in self._held if h.kind == kind)
        why = _AGAIN.get(kind, _AGAIN["said_again"])
        if self._talk.going is not None:
            why = _LEAVING_WISH_AGAIN if self._talk.wish else _LEAVING_AGAIN
        elif self._answer_held or (self._asked_on and held.verdict == "leave"):
            why = _NOT_ANSWERED
        elif held.verdict == "leave":
            why = _ONLY_ANSWER_AGAIN if self._only_answer else _LEAVE_IT
        return (
            f'You were about to say "{held.text[:_QUOTE_CHARS]}". It was not said, because it '
            f"{why} One or two short sentences."
        )

    @property
    def let_be(self) -> bool:
        """All there was to say was a question that is let be, to a caller who is owed nothing."""
        return (
            self._nothing_owed
            and bool(self._held)
            and not self.spoke
            and all(held.verdict == "leave" for held in self._held)
        )

    # -- sentence by sentence --------------------------------------------------

    def offer(self, sentence: str) -> list[str]:
        """What to say now that the model has written `sentence`."""
        if self._over:
            return []
        judged = self._judge(sentence)
        if not judged.text or judged.verdict == "wait":
            self._over = judged.verdict == "wait"
            self._watch.count(judged.kind, "dropped")
            return []
        if judged.verdict != "say":
            # A goodbye is held to the end: the reply may go on to close the line.
            if self.substance and judged.kind != "goodbye_while_asking":
                if judged.verdict == "ask":
                    # Beside something else it may be what the reply is for.
                    return self._release(judged.text)
                self._watch.count(judged.kind, "dropped")
                return []
            self._held.append(judged)
            return []
        if self._answer_held and checks.is_question(judged.text):
            # The answer before it was not said, so alone it is the agent going back to its own
            # business with somebody who is asking.
            self._held.append(_Judged("leave", judged.text, "asked_again"))
            return []
        if judged.kind:
            self._watch.count(judged.kind, "dropped")
        if checks.only_reaction(judged.text):
            return self._release(judged.text)
        asked = [held.text for held in self._held if held.verdict == "ask"]
        self._drop_held(but="ask")
        return self._release(*asked, judged.text)

    @property
    def _answer_held(self) -> bool:
        """The caller asked, and what was written in answer is held as said already."""
        return (
            self._asked_us
            and not self.substance
            and any(h.verdict == "skip" and not checks.is_question(h.text) for h in self._held)
        )

    def _release(self, *texts: str) -> list[str]:
        self._said += texts
        return list(texts)

    def _drop_held(self, *, but: str = "") -> None:
        for held in self._held:
            if held.verdict != but:
                self._watch.count(held.kind, "dropped")
        self._held.clear()

    def answered_again(self) -> None:
        """The second answer is said in place of what was held, or after a bare reaction."""
        self._watch.count(self.held_kind or "stalled", "retried")
        self._held.clear()

    def say_held(self) -> list[str]:
        """The original after all: a repeat is better than silence, but for a question the caller
        has passed over when they are owed nothing, and for what is not true."""
        left = [
            held
            for held in self._held
            if held.verdict == "untrue"
            or (held.verdict == "leave" and (self._nothing_owed or self._answer_held))
        ]
        for held in left:
            self._watch.count(held.kind, "dropped")
        texts = [held.text for held in self._held if held not in left]
        self._held.clear()
        return self._release(*texts)

    def hang_up_refused(self) -> None:
        """The call goes on, so the goodbye held for its end is not said."""
        self._held.clear()

    def tool_called(self) -> list[str]:
        """The reply goes on to a tool. What was held is said: "let me check" is right the second
        time something is checked, and a goodbye has to be said before the line closes."""
        return self.say_held()

    def close(self) -> list[str]:
        """The reply is written and the model is not asked again: what is left to say."""
        if self.substance:
            self._drop_held()
            return []
        return self.say_held()

    def over(self) -> None:
        self._watch.reply_over(self._talk, " ".join(self._said))

    # -- the checks, one sentence --------------------------------------------------

    def _judge(self, text: str) -> _Judged:
        watch, rules = self._watch, self._watch.rules
        if rules.wording:
            bare = without_brackets(text)
            if bare != text:
                if not bare:
                    return _Judged("skip", "", "brackets")
                watch.count("brackets", "dropped")
                text = bare
            said = [line for who, line in self._talk.turns if who == "caller"]
            theirs = in_their_words(text, said, self._time_language)
            if theirs != text:
                watch.count("formal_words", "dropped")
                text = theirs
        if self._truthful or says_ai(text) or says_recorded(text):
            return _Judged("say", text)
        if rules.guesses and self._is_the_time(text):
            self._time_told = True
            english = script_of(text) == LATIN and len(_key(text)) > _WHAT_WORDS
            return _Judged("say", time_now(watch.now(), "en" if english else watch._speaks))
        if rules.repeats:
            text = self._once(text)
        if rules.guesses:
            true = self._without_claims(text)
            if true is None:
                return _Judged("untrue", text, "false_history")
            text = true
        if self._speaks and in_another_language(text, self._speaks):
            # Behind something said in the call's own it is left out.
            return _Judged("skip" if self.substance else "ask", text, "wrong_language")
        if rules.guesses and not watch._can_call_back and offers_call_back(text):
            return _Judged("ask", text, "unbacked_claim")
        stopped = (
            (rules.guesses and self._keeps_them(text))
            or (self._only_answer and self._behind_the_answer(text))
            or self._offers_it_again(text)
            or (rules.repeats and self._repeats_this_turn(text))
            or (rules.guesses and self._guesses(text))
            or (rules.steps and self._steps(text))
            or (rules.repeats and self._repeats_the_call(text))
        )
        return stopped or _Judged("say", text)

    def _behind_the_answer(self, text: str) -> _Judged | None:
        """A question or a task of the agent's in a turn that owes an answer alone. The one place
        where something not yet said is held back, because it can be said when they want it. A
        first sentence that gives a task is let through: it may be the answer. Held with nothing
        else to say, it is said after all if a second answer brings nothing (`say_held`)."""
        # "You can open it on any phone" says what it is. In English an order opens on its verb.
        orders = english_steps(text) > 0 if text.isascii() else _gives_step(text)
        if checks.is_question(text) or (self.substance and orders):
            return _Judged("leave", text, "moved_on_unconfirmed")
        return None

    def _is_the_time(self, text: str) -> bool:
        """`text` tells the time of day, to a caller who asked it: the first time a reply names, or
        one it calls the time now. "Nine AM" may answer what they asked beside it, or since."""
        if self._time_asked >= _TIME_LINES or not only_tells_a_time(text, self._watch._speaks):
            return False
        first = self._time_asked == 0 and not (self._time_told or self._time_of_that)
        return says_now(text) or first

    def _once(self, text: str) -> str:
        """`text` without what is said twice in a breath: the few words the caller cut off, begun
        again; a second sorry; and one place named twice running ("at the top top right")."""
        out = places_once(text)
        talk, lead = self._talk, checks.opener(out)
        if talk.previous_cut and not self._said and lead and len(_key(lead)) < len(_key(out)):
            cut = _key(talk.previous)
            if len(cut) <= _CLOSING_WORDS and cut == _key(lead):
                out = re.split(r"[,.!?;:]\s*", out, maxsplit=1)[1]
        parts = _CLAUSE.split(out)
        sorry = [part for part in parts if says_sorry(part)]
        if len(sorry) > 1 or (sorry and any(map(says_sorry, self._said))):
            bare = [part for part in sorry if len(_key(part)) <= _WHAT_WORDS]
            left = [part for part in parts if part not in bare]
            if bare and any(ch.isalnum() for part in left for ch in part):
                out = ", ".join(left)
        if out != text:
            self._watch.count("repeated_turn", "dropped")
        return out

    def _without_claims(self, text: str) -> str | None:
        """`text` with nothing about the person in it that this call does not show (`facts`, the
        opening and their own words). The clause that claims it is cut where the point is in the
        ones after it; None when it is the point. Thanks for their interest claim nothing new."""
        watch, talk = self._watch, self._talk
        unknown = watch.facts is None or not watch._placed or talk.looked_up
        if unknown or checks._THANKS.search(text):
            return text
        theirs = [line for who, line in talk.turns if who == "caller"]
        theirs = [line for line in theirs if not (_negative(line) or lets_go(line))]
        facts, out = "\n".join((watch.facts or "", talk.opening, *theirs)), text
        while (span := untrue_claim(out, facts)) is not None:
            rest = out[span[1] :].partition(",")[2].strip()
            if len(_key(rest)) <= _WHAT_WORDS:
                return None
            before = out[: span[0]].rpartition(",")[0].strip()
            out = f"{before}, {rest}" if before else rest
        if out != text:
            watch.count("false_history", "dropped")
        return out

    def _keeps_them(self, text: str) -> _Judged | None:
        """A question or an offer to somebody who is going."""
        if self._talk.going is None or not (checks.is_question(text) or checks.offers_more(text)):
            return None
        return _Judged("leave", text, "offered_more_too_soon")

    def _offers_it_again(self, text: str) -> _Judged | None:
        """Said again only to a caller who did not hear the line it was in."""
        if (
            self._watch.rules.repeats
            and offers_to_stop(text)
            and any(map(offers_to_stop, self._talk.lines))
            and not self._takes_it_up()
        ):
            return _Judged("leave", text, "asked_again")
        if not presses(text, self._passed_over) or (
            self._again and any(checks.same_reply(text, s) for s in _split(self._talk.previous))
        ):
            return None
        return _Judged("leave", text, "asked_again")

    def _takes_it_up(self) -> bool:
        """The caller wants to stop or to be called, or says "okay" to the offer of it."""
        said = self._talk.said
        wants = lets_go(said) or offers_call_back(said) or checks.asks_our_call(said)
        return wants or checks.bare_line(said)

    def _answers_unasked(self, text: str) -> bool:
        """`text` is the script's answer to something they have not raised: they gave a figure to
        our question and heard what the team will tell of the price. Only after a figure that is
        no time, and never after a question, a no, or a word of what the answer is for."""
        said, words = self._talk.said, checks.content_words(_point(text))
        if (
            self._again
            or not self._watch.answers
            or len(words) < checks.RESTATED_MIN_WORDS
            or checks.is_question(text)
            or not (checks._number_values(said) or names_a_scale(said))
            or names_a_wait_or_day(said)
            or checks.names_an_hour(said)
            or checks.says_no(said)
            or is_confused(said)
            or checks.asks_back(said, self._before_them)
        ):
            return False
        raised = checks._word_keys(said)
        for asked, answer in self._watch.answers:
            told = checks.content_words(answer)
            shorter = min(len(words), len(told))
            if (
                shorter >= checks.RESTATED_MIN_WORDS
                and len(words & told) / shorter >= _TOLD_SHARE
                and not checks._share(raised, checks._word_keys(asked))
            ):
                return True
        return False

    def _told_enough(self, text: str) -> bool:
        """`text` explains what it explained in so many replies already, in the same words. A caller
        who asks on wants to know something else, so for them once was enough,
        unless it holds a figure or a time, which a person may need to hear twice."""
        words = checks.content_words(_point(text))
        if (
            self._again
            or len(words) < checks.RESTATED_MIN_WORDS
            or checks.is_question(text)
            or _gives_step(text)
            or self._watch.open_step(self._talk) is not None
        ):
            return False

        def same(earlier: str) -> bool:
            told = checks.content_words(earlier)
            shorter = min(len(words), len(told))
            return (
                shorter >= checks.RESTATED_MIN_WORDS
                and len(words & told) / shorter >= _TOLD_SHARE
                and _negative(earlier) == _negative(text)
                and _figures(earlier) == _figures(text)
            )

        most = 1 if self._asked_on and not has_figure(text) else _MOST_TOLD
        return sum(any(map(same, _split(line))) for line in self._talk.replies) >= most

    def _repeats_this_turn(self, text: str) -> _Judged | None:
        key = _key(text)
        if len(key) < 2:
            # "Okay." and then a second answer that is "Okay." again.
            again = checks.only_reaction(text) and key in map(_key, self._said)
            return _Judged("skip", text, "repeated_turn") if again else None
        # Word for word, or a part of it in the same order: a figure in it was heard then too.
        if any(_holds(_key(earlier), key) for earlier in self._said):
            return _Judged("skip", text, "repeated_turn")
        if has_figure(text):
            return None
        if not checks.is_question(text) and any(
            not checks.is_question(earlier)
            and set(key) <= set(_key(earlier))
            and _negative(text) == _negative(earlier)
            for earlier in self._said
        ):
            return _Judged("skip", text, "repeated_turn")
        for closing in (checks._GOODBYE, checks._THANKS):
            if closing.search(text) and any(closing.search(s) for s in self._said):
                return (
                    _Judged("skip", text, "repeated_turn") if self._only_a_courtesy(text) else None
                )
        return None

    def _only_a_courtesy(self, text: str) -> bool:
        """Beside its thanks and goodbye, every word of `text` that means something was said in this
        turn, or is a courtesy."""
        rest = checks._GOODBYE.sub(" ", checks._THANKS.sub(" ", text))
        said = {word for sentence in self._said for word in _key(sentence)}
        return all(w in said or checks.only_reaction(w) for w in checks.content_words(rest))

    def _guesses(self, text: str) -> _Judged | None:
        if self._said:
            parts = [*self._said, text]
            if checks._answered_own_choice(parts) == text:
                return _Judged("wait", text, "caller_line")
            if checks.suggested_answer(parts) == text:
                return _Judged("skip", text, "suggested_answer")
        if (
            checks.says_goodbye(text)
            # Beside something of use a goodbye is wrong only to a question: nobody is cut short.
            and (not self.substance or checks.caller_asks(self._talk.said))
            and _unfinished(self._talk)
            and not has_figure(text)
            # Thanks for something and goodbye, in one sentence, is a close whatever it names.
            and (self._only_a_courtesy(text) or checks._THANKS.search(text))
        ):
            return _Judged("skip", text, "goodbye_while_asking")
        return None

    def _steps(self, text: str) -> _Judged | None:
        said = self._talk.said
        question = checks.is_question(text)
        acts = _gives_step(text)
        given = [s for s in self._said if _gives_step(s)]
        if given and question:
            # A question of one clause: anything before a comma in it is not a check on the step.
            if checks.asks_done_too_soon(f"{given[-1]} {text}") == text:
                return _Judged("skip", text, "asked_done_too_soon")
        elif given and not acts:
            asks_more = checks._asks_wh(_WHEN.sub(" ", text))
            if asks_when_done(text) and not has_figure(text) and not asks_more:
                return _Judged("skip", text, "asks_when_done")
        elif given:
            if (
                not _negative(text)
                and not checks._ASKS_DETAIL.search(said)
                and stacked_line(f"{given[-1]} {text}")
                and not self._same_thing(given[-1], text)
            ):
                return _Judged("wait", text, "several_actions")
        elif acts and not self._again and checks.bare_line(said):
            step = self._watch.open_step(self._talk)
            if step is not None and not checks._gives_step(text, step.action):
                return _Judged("skip", text, "moved_on_unconfirmed")
        return None

    @staticmethod
    def _same_thing(given: str, text: str) -> bool:
        """More about the thing just named ("It is the round one, tap it"), not the next step. With
        nothing named, a line that opens on its verb is a step and any other is about the last."""
        names = checks._word_keys(text)
        if not names:
            return not english_steps(text)
        return checks._share(names, checks._word_keys(given))

    def _repeats_the_call(self, text: str) -> _Judged | None:
        talk = self._talk
        first = not self._said
        # To a silent line "hello?" asks whether anybody is there.
        if talk.opening and first and talk.said:
            greeted = self._greets_again(text)
            if greeted is not None:
                return greeted
        if (
            # "Doctors can talk to patients on video" has the words of it, and is told.
            checks.is_question(text)
            and asks_if_now_suits(text)
            and any(map(asks_if_now_suits, talk.lines))
            and not (talk.was_on_hold or self._again)
        ):
            return _Judged("skip", text, "opened_again")
        if checks.offers_more(text) and not has_figure(text):
            return self._offers_again(text)
        if checks.is_question(text) and self._is_let_be(text):
            return _Judged("leave", text, "asked_again")
        if self._told_enough(text):
            return _Judged("skip", text, "said_again")
        if self._answers_unasked(text):
            # No kind of its own: like `restated`, it is a sentence that tells them nothing new.
            return _Judged("skip", text, "restated")
        nothing = self._adds_nothing(text)
        if nothing is not None:
            return nothing
        if first:
            reaction = self._stock_reaction(text)
            if reaction is not None:
                return reaction
        if self._again or self._asks or talk.tool_answered or checks.says_stuck(talk.said):
            return None
        before = () if talk.previous_cut else _split(talk.previous)
        key = _key(_point(text))
        word_for_word = len(key) >= checks.SAID_AGAIN_MIN_WORDS and any(
            key == _key(_point(s)) for reply in talk.replies for s in _split(reply)
        )
        if checks.is_question(text):
            if checks.asks_clock_time(text) and gives_clock_time(talk.said, self._time_language):
                # Asked for the day they gave the hour too.
                return _Judged("ask", text, "asked_answered")
            if any(checks.is_question(s) and checks.same_reply(text, s) for s in before):
                return _Judged("ask", text, "asked_again")
            if before and checks.asked_answered(text, talk.previous):
                return _Judged("ask", text, "asked_answered")
            return _Judged("ask", text, "said_again") if word_for_word else None
        # "Now tap Save" is said again for the next form they fill, and is what to do there.
        if has_figure(text) or _gives_step(text):
            return None
        if word_for_word:
            return _Judged("skip", text, "said_again")
        words = checks.content_words(_point(text))
        if len(words) >= checks.RESTATED_MIN_WORDS and any(
            not checks.is_question(s)
            and words <= checks.content_words(s)
            and _negative(s) == _negative(text)
            for s in before
        ):
            return _Judged("skip", text, "restated")
        return None

    def _is_let_be(self, text: str) -> bool:
        talk = self._talk
        if self._moment in ("hold", "let_me"):
            return True
        if self._moment in LINE_CHECKS:
            return times_asked(text, talk.lines) > 0
        return not may_ask(
            text,
            said=talk.said,
            # One they asked to be heard out on has been put often enough.
            agent_lines=[*(talk.dropped * MOST_ASKED), *talk.lines],
            alone=not self.substance and not self._answer_held,
            found=talk.tool_answered,
            steps=self._watch.actions,
        )

    def _offers_again(self, text: str) -> _Judged | None:
        """As `turn_checks.conversation_problems` counts it: an offer after the caller said that is
        all, or a second one; an offer that follows their thanks is the close and not counted."""
        talk, done = self._talk, checks._CALLER_DONE_WITH_TOPIC
        offered = any(
            checks.offers_more(reply) and not done.search(said) for said, reply in talk.exchanges
        )
        if checks.caller_signs_off(talk.said) or (offered and not done.search(talk.said)):
            return _Judged("skip", text, "offered_more_too_soon")
        return None

    def _greets_again(self, text: str) -> _Judged | None:
        opens = not self._talk.previous and opens_with_greeting(text)
        if checks.says_goodbye(text) or not (opens or checks._SALUTATION.search(text)):
            return None
        rest = without_greeting(text)
        if any(ch.isalnum() for ch in rest):
            return _Judged("say", rest, "opened_again")
        return _Judged("react", text, "opened_again")

    @property
    def _before_them(self) -> str:
        """What the agent had said when they spoke."""
        return self._talk.previous or self._talk.opening

    @property
    def _time_language(self) -> str:
        return self._speaks or self._watch.language

    def _adds_nothing(self, text: str) -> _Judged | None:
        """Praise, delight or "noted" after an ordinary answer is left out the first time, and the
        question behind it is asked (founder, 2 Jan 2027). A short "okay andi" is not one."""
        if checks.invites_a_note(self._talk.said, self._before_them):
            return None
        rest = checks.without_nothing(text)
        if rest is not None:
            return _Judged("say", rest, "same_opening")
        if not checks.adds_nothing(text) or checks.is_question(text) or _gives_step(text):
            return None
        return _Judged("react", text, "same_opening")

    def _stock_reaction(self, text: str) -> _Judged | None:
        """A reaction is dropped where one more would make it a habit, never sooner: people do
        react. Kept when the caller asked something, where "yes" is the answer."""
        talk = self._talk
        if checks.asks_back(talk.said, self._before_them) or checks.says_goodbye(text):
            return None
        alone = checks.only_reaction(text)
        if not alone and checks.reaction_lead(text) is None:
            return None
        # A reaction that is a sentence of its own opens the reply as one before a comma does.
        lead = checks.opener(text)
        replies, limit = talk.replies, checks.STOCK_OPENER_REPLIES - 1
        same = lead is not None and sum(checks.opener(r) == lead for r in replies) >= limit
        running = len(replies) >= limit and all(
            checks.reaction_lead(reply) is not None for reply in replies[-limit:]
        )
        if not (same or running):
            return None
        if alone:
            return _Judged("react", text, "same_opening")
        return _Judged("say", checks.without_reaction(text), "same_opening")


__all__ = [
    "HANDLING",
    "LISTEN_MARK",
    "NOTE_LINES",
    "NOTE_MAX_CHARS",
    "SAY_AGAIN_MARK",
    "Action",
    "Ending",
    "Handling",
    "Note",
    "OpenStep",
    "ReplyGate",
    "SpeechRules",
    "SpeechStop",
    "SpeechWatch",
    "Spoken",
    "has_figure",
    "summed",
    "wants_it_again",
    "without_brackets",
]
