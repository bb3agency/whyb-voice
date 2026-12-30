"""Moments about the call itself and not about the business: the caller asks if anybody is there,
asks for a minute, wants to finish what they are saying (D-1166).

Told only from a line that holds nothing else, in the words of `call_words.json`, which the founder
edits on Ops > How agents speak. He may write a line for a moment in a language too, and our own
call loop then says it at once, with no model asked; where there is none the model answers. What the
agent does, staying silent or dropping its question, is the loop's either way (`speech_stops`).
"""

from __future__ import annotations

import re
from os.path import commonprefix
from typing import Any, Final, Literal, get_args

from whyb_shared import call_words
from whyb_shared import turn_checks as checks
from whyb_shared.letters import LATIN, script_for, script_of
from whyb_shared.spoken_guard import opens_with_greeting, without_greeting

Moment = Literal["hello", "there", "hear_me", "listening", "hold", "back", "let_me"]
MOMENTS: Final[tuple[Moment, ...]] = get_args(Moment)
#: What the agent asks of its own accord, each only when it is true (`speech_stops`, and for a line
#: that breaks up `line_quality`). `louder_please` is held for the founder and said by nothing: a
#: soft voice cannot be told from a television in a quiet room.
Ask = Literal["you_there", "hear_us", "you_break", "louder_please", "say_again", "clear_now"]
#: They only want to know that somebody hears them.
LINE_CHECKS: Final = frozenset[Moment]({"hello", "there", "hear_me", "listening"})
#: Whose line may stand in, so that the same one is not heard twice running. Nothing stands in for
#: agreeing to wait: the model answers then.
_ALSO_FITS: Final[dict[Moment, Moment]] = {
    "hello": "there",
    "there": "hello",
    "hear_me": "there",
    "listening": "there",
    "back": "hello",
    "let_me": "back",
}


def _past_greetings(said: str) -> str:
    rest = said.strip()
    while (shorter := without_greeting(rest)) != rest:
        rest = shorter
    return rest


def _by_first_word[T](
    cut: list[tuple[tuple[str, ...], T]],
) -> dict[str, list[tuple[tuple[str, ...], T]]]:
    """The phrases that begin with each word, the longest first. By word, because every line of a
    call is read for these on every turn and the languages have hundreds."""
    found: dict[str, list[tuple[tuple[str, ...], T]]] = {}
    for phrase in sorted((c for c in cut if c[0]), key=lambda c: -len(c[0])):
        found.setdefault(phrase[0][0], []).append(phrase)
    return found


def _phrases() -> dict[str, list[tuple[tuple[str, ...], Moment]]]:
    """Every phrase with its moment. A language is not asked for: callers mix them, and no phrase
    means another moment in another language."""
    found: list[tuple[str, Moment]] = [
        (phrase, moment)
        for by_moment in call_words.table("call_moments.heard").values()
        for moment in MOMENTS
        for phrase in by_moment[moment]
    ]
    stalls: dict[str, Any] = call_words.table("turn_checks.stall_words")
    found += [(phrase, "hold") for lists in stalls.values() for phrase in lists["waits"]]
    cut = [
        (tuple(checks._words(checks.without_courtesies(phrase))), moment)
        for phrase, moment in found
    ]
    return _by_first_word(cut)


_PHRASES: Final = call_words.Live(_phrases)


def moment_of(said: str) -> Moment | None:
    """Which moment `said` is, when it is nothing else; the last one, when it is several."""
    said = checks.without_courtesies(checks.in_english(said))
    if not checks._words(said):
        return None
    words = checks._words(_past_greetings(said))
    moment: Moment = "hello"
    while words:
        listed = _PHRASES().get(words[0], ())
        found = next((c for c in listed if tuple(words[: len(c[0])]) == c[0]), None)
        if found is None:
            return None
        moment = found[1]
        words = checks._words(_past_greetings(" ".join(words[len(found[0]) :])))
    return moment


def line_for(moment: Moment, language: str, *, last: str = "") -> str:
    """The founder's line for `moment` in `language`, and never `last`, the one said before it.
    Empty where he wrote none, or no other."""
    by_moment = call_words.table("call_moments.said").get(language.split("-")[0].lower())
    if by_moment is None:
        return ""
    lines = list(by_moment[moment])
    if lines and (other := _ALSO_FITS.get(moment)) is not None:
        lines += by_moment[other]
    return next((str(line) for line in lines if line != last), "")


_CONFUSED: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("call_moments.confused.english"), "call_moments.confused"
    ),
    re.IGNORECASE,
)


def is_confused(said: str) -> bool:
    """The caller says they did not understand."""
    return _CONFUSED.search(checks.in_english(said)) is not None


#: "Who are you?" and "why did you call?" are the checks' own words for it (`turn_checks`).
_ASKS_WHY: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("call_moments.asks_why.english"), "call_moments.asks_why"
    ),
    re.IGNORECASE,
)


def asks_who_or_why(said: str) -> bool:
    """The caller asks who is calling, why, what this is or what use it is to them, and asks or
    requests nothing beside it. In English, Telugu and Hindi; never told in another language."""
    parts = checks.sentences(checks.in_english(said))
    about = [bool(checks._ASKS_WHO.search(p) or _ASKS_WHY.search(p)) for p in parts]
    beside = [p for p, is_it in zip(parts, about, strict=True) if not is_it]
    return any(about) and not (
        any(map(checks._asks_or_requests, beside)) or checks.says_stuck(said)
    )


_LETS_GO: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("call_moments.lets_go.english"), "call_moments.lets_go"
    ),
    re.IGNORECASE,
)


def lets_go(said: str) -> bool:
    """The caller does not want what is offered, or wants the call cut."""
    return _LETS_GO.search(checks.in_english(said)) is not None


def _pattern(name: str, *, english: bool = True) -> call_words.LivePattern:
    """The entry `name`, behind its English one where it has one."""
    key = f"call_moments.{name}"
    if not english:
        return call_words.LivePattern(lambda: call_words.say(key), re.IGNORECASE)
    return call_words.LivePattern(
        lambda: call_words.extend(call_words.say(f"{key}.english"), key), re.IGNORECASE
    )


_IN_LETTERS: Final[call_words.Live[dict[str, dict[str, str]]]] = call_words.Live(
    lambda: {
        script_for(language): {english.casefold(): str(word) for english, word in row.items()}
        for language, row in reversed(call_words.table("call_moments.in_letters").items())
    }
)
_LATIN_WORD: Final = re.compile(r"[A-Za-z]+")


def in_letters(said: str) -> str:
    """`said` with the words about calls in the letters of the rest of it. The recogniser writes
    "call" in English letters inside a Telugu sentence as often as not, and the word lists of a
    language are in its own. A line that is English in those letters is given in English ones."""
    if (english := checks.in_english(said)) != said:
        return english
    script = script_of(said)
    words = _IN_LETTERS().get(script) if script != LATIN else None
    if not words:
        return said
    return _LATIN_WORD.sub(lambda found: words.get(found[0].casefold(), found[0]), said)


_CANNOT_HEAR: Final = _pattern("cannot_hear")


def cannot_hear(said: str) -> bool:
    """The caller says that they do not hear the agent."""
    return _CANNOT_HEAR.search(checks.in_english(said)) is not None


#: How a call is over for the caller: a goodbye, "cut it", or "I will call you myself".
Leaving = Literal["goodbye", "hang_up", "will_call"]
_HANG_UP: Final = _pattern("hang_up")
_WILL_RING: Final = _pattern("will_ring")
_ANOTHER_TIME: Final = _pattern("another_time", english=False)
_NOT_TO: Final = re.compile(r"(?:n['\u2019]?t|\bnot|\bnever)\s+(?:\w+\s+){0,2}$", re.IGNORECASE)
#: A word that greets is a goodbye beside an "okay", or once the agent has answered so often.
_PAST_HELLO: Final = 3


def _goodbyes() -> dict[str, list[tuple[tuple[str, ...], bool]]]:
    """Each goodbye, and whether it is a greeting too."""
    listed = call_words.table("call_moments.goodbye").values()
    cut = [
        (tuple(checks._words(phrase)), opens_with_greeting(phrase)) for p in listed for phrase in p
    ]
    return _by_first_word(cut)


_GOODBYES: Final = call_words.Live(_goodbyes)


def _past_goodbyes(said: str) -> tuple[str, bool, bool]:
    """`said` without its goodbyes, whether it held one, and whether that is a greeting too."""
    words, rest, found, greets = checks._words(said), list[str](), False, False
    while words:
        listed = _GOODBYES().get(words[0], ())
        phrase = next((g for g in listed if tuple(words[: len(g[0])]) == g[0]), None)
        if phrase is None:
            rest.append(words.pop(0))
        else:
            found, greets, words = True, greets or phrase[1], words[len(phrase[0]) :]
    return " ".join(rest), found, greets


def _says_goodbye(said: str, replies: int) -> bool:
    if checks.says_goodbye(said):
        return True
    left, found, greets = _past_goodbyes(said)
    past_hello = replies >= _PAST_HELLO or bool(left)
    return found and (not left or checks.only_reaction(left)) and (not greets or past_hello)


_ASKS_NUMBER_SOURCE: Final = _pattern("asks_number_source")
_BREAKS_UP: Final = _pattern("breaks_up")


def asks_number_source(said: str) -> bool:
    """Somebody we rang asks how we have their number."""
    return _ASKS_NUMBER_SOURCE.search(said) is not None


def says_it_breaks_up(said: str) -> bool:
    """The caller says the sound of the call breaks up."""
    return _BREAKS_UP.search(said) is not None


def will_call_us(said: str, previous: str = "") -> bool:
    """The caller will ring us. `previous`: the agent's line before it; after one about a call "I
    will do it myself" says so too."""
    text = in_letters(said)
    myself = _WILL_RING.search(text) and checks._CALL_WORD.search(in_letters(previous))
    return checks.says_they_will_call(text) or (bool(myself) and not checks.asks_our_call(text))


def leaving(said: str, *, previous: str, replies: int) -> Leaving | None:
    """How `said` ends the call; None when it does not, or asks something as well. `replies`: how
    often the agent has answered."""
    text = in_letters(checks.without_courtesies(said))
    if checks.asks_question(text) or checks.asks_yes_or_no(text):
        return None
    if will_call_us(said, previous) and _ANOTHER_TIME.search(text):
        return "will_call"
    cut = _HANG_UP.search(text)
    if cut is not None and not _NOT_TO.search(text[: cut.start()]):
        return "hang_up"
    said_it = replies and _says_goodbye(text, replies) and not _answers_with_it(text, previous)
    return "goodbye" if said_it else None


#: "Is", "are" and the like, which end a goodbye and most questions alike in Hindi.
_SMALL_WORDS: Final[call_words.Live[frozenset[str]]] = call_words.Live(
    lambda: frozenset(
        word
        for listed in call_words.table("query_terms.FILLER").values()
        for small in listed
        for word in checks._words(small)
    )
)
#: A verb of Hindi is short and its ending changes ("will go", "let us go", "I go").
_VERB_LETTERS: Final = 2


def _one_verb(a: str, b: str) -> bool:
    """Two forms of one verb in letters of India: they begin with the same letters, the vowel signs
    between them the same too."""
    same = commonprefix([a, b])
    return sum(ch.isalpha() and not ch.isascii() for ch in same) >= _VERB_LETTERS


def _answers_with_it(said: str, previous: str) -> bool:
    """The word for goodbye is the verb of the agent's question said back: "will you be at home?",
    "I will be"; "will you come to see the site?", "let us go"."""
    questions = [part for part in checks.sentences(previous) if checks.is_question(part)]
    asked = checks.content_words(" ".join(questions)) - _SMALL_WORDS()
    theirs = checks.content_words(said) - _SMALL_WORDS()
    for phrase in (phrase for held in _GOODBYES().values() for phrase, _ in held):
        words = set(phrase) - _SMALL_WORDS()
        alike = _one_verb if len(words) == 1 else checks._same_stem
        if any(checks._same_stem(bye, w) or alike(bye, w) for bye in words & theirs for w in asked):
            return True
    return False


#: What the agent's last words are for: a goodbye or "cut it", "I will call you", and a line on
#: which they cannot hear.
Parting = Literal["goodbye", "will_call", "lost"]
_NO_MORE_CALLS: Final = call_words.LivePattern(
    lambda: "|".join(
        (
            call_words.say("call_moments.no_more_calls.english"),
            *(
                f"(?:{pattern})"
                for rules in call_words.table("optout.patterns").values()
                for _, pattern in rules
            ),
        )
    ),
    re.IGNORECASE,
)


def no_more_calls(said: str) -> bool:
    """The caller asks never to be called again."""
    return any(_NO_MORE_CALLS.search(text) for text in (said, in_letters(said)))


def parting_line(parting: Parting, language: str) -> str:
    """The founder's last words for `parting` in `language`; empty where he wrote none."""
    by_parting = call_words.table("call_moments.partings").get(language.split("-")[0].lower(), {})
    return str(by_parting.get(parting, ""))


_CLAUSE_END: Final = re.compile(r"[,.!?;\u0964]+\s*")


def wants_more(said: str, how: Leaving) -> bool:
    """Beside ending the call the caller may want something the model has to see to: a call at a
    time, a message, no more calls. So whatever they say beside the clause that ends it, and is no
    "okay" or thanks, is the model's to answer, and so is a request in that clause."""
    text = in_letters(said)
    left = [_past_goodbyes(clause)[0] for clause in _CLAUSE_END.split(text)]
    beside = [clause for clause in left if clause and not checks.only_reaction(clause)]
    rest = text
    for found in reversed(list(_HANG_UP.finditer(text))):
        # To the end of the word: its ending alone would read as a request.
        rest = rest[: found.start()] + " " + rest[found.end() :].partition(" ")[2]
    return bool(
        len(beside) > (0 if how == "goodbye" else 1)
        or checks.asks_our_call(text)
        or checks._asks_or_requests(rest)
        or no_more_calls(said)
        or any(ch.isdigit() for ch in text)
    )


_JOKING: Final = _pattern("joking")
_OFFERS_TO_STOP: Final = _pattern("offers_to_stop")
_SORRY: Final = _pattern("sorry", english=False)
_NOW_SUITS: Final = _pattern("now_suits", english=False)


_PLACE_TWICE: Final = call_words.LivePattern(
    lambda: rf"(?<!\S)({call_words.say('call_moments.places')})\s+\1(?=\s)", re.IGNORECASE
)


def places_once(line: str) -> str:
    """`line` with no place named twice running: "at the top top right"."""
    return _PLACE_TWICE.sub(lambda found: found[1], line)


def is_joking(said: str) -> bool:
    """The caller says they were joking."""
    return _JOKING.search(said) is not None


def offers_to_stop(line: str) -> bool:
    """The agent offers to end the call, or to talk another time."""
    return _OFFERS_TO_STOP.search(line) is not None


def says_sorry(line: str) -> bool:
    return _SORRY.search(line) is not None


def asks_if_now_suits(line: str) -> bool:
    """The agent asks whether this is a good time to talk."""
    return checks.asks_if_now_suits(line) or _NOW_SUITS.search(line) is not None


def ask_for(ask: Ask, language: str) -> str:
    """The founder's words for `ask` in `language`; empty where he wrote none."""
    by_ask = call_words.table("call_moments.asks").get(language.split("-")[0].lower(), {})
    return next((str(line) for line in by_ask.get(ask, ())), "")


__all__ = [
    "LINE_CHECKS",
    "MOMENTS",
    "Ask",
    "Leaving",
    "Moment",
    "Parting",
    "ask_for",
    "asks_if_now_suits",
    "asks_number_source",
    "asks_who_or_why",
    "cannot_hear",
    "in_letters",
    "is_confused",
    "is_joking",
    "leaving",
    "lets_go",
    "line_for",
    "moment_of",
    "no_more_calls",
    "offers_to_stop",
    "parting_line",
    "places_once",
    "says_it_breaks_up",
    "says_sorry",
    "wants_more",
    "will_call_us",
]
