"""Which help articles answer a question, in English, Telugu or Hindi, in either script (D-1318).

Worked out in this process, from two data files and nothing else: the articles
(`help_library/`) and `help_words.json`, the words owners write for the words the articles use.
There is no database read and no model call, for three reasons. The library is ours and the same
for every account, so it is not `kb_chunks` (a tenant's own knowledge, behind RLS). Buying an
embedding for the question would add a paid call and its delay to an answer Pip already pays for.
And a dictionary can be read, corrected and tested; `help_search_test.py` holds the hit rate.

How a question becomes article words:

1. A phrase or word listed in `help_words.json` adds the article words it stands for. Romanised
   words are compared by `_key`, which folds the spellings people vary ("cheyyali", "cheyali",
   "theeseyali", "teeseyali"); a longer form of a listed word matches it too, because Telugu and
   Hindi join endings on.
2. A word the articles use counts as itself.
3. An English word written in Telugu or Hindi letters is read by its consonants (`_bones`), which
   the two scripts and English share: "reject" keeps r, j, k, t in all three.
4. Any other English word is read as the article word it is spelled closest to ("rechrge").

Articles are ranked by BM25 over their fields, a question or title word counting for more than one
in a step, with a push for the kind of article asked for ("why ..." is answered by a `why`).
A question about something else is turned away by `MIN_SCORE` and `_MIN_SHARE`: too little of it
is in the library, or too many of its words are nowhere in it.
"""

from __future__ import annotations

import difflib
import json
import math
import re
from collections import Counter
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Final

from apps.api.copilot.help_library import FIGURE, Article, articles, worded
from apps.api.retrieval.query_terms import content, words
from apps.api.tenancy.own_words import OwnWords, in_use

WORDS_FILE: Final = Path(__file__).parent / "help_words.json"

#: Below this nothing in the library is about the question.
MIN_SCORE: Final = 2.5
#: Of the question's words that carry a meaning, the least the library has to know.
_MIN_SHARE: Final = 0.34
#: What a phrase listed for one article (`"@call-backs"`) is worth to it.
_NAMED: Final = 6.0
#: A second or third article is worth its room only this close to the best one.
_NEAR: Final = 0.45

#: How much a word is worth by where the article says it.
_FIELDS: Final = {"title": 3.0, "questions": 2.5, "answer": 1.2, "body": 0.5}
_K1: Final = 1.4
#: Most it adds that one question the article lists is wholly inside what was asked, so "how do I
#: start a campaign" is "Start a campaign" and not the pause that also says how to start again.
_WHOLE: Final = 5.0
#: A listed question asked word for word, which is what the panel's own next questions are.
_SAME: Final = 12.0
#: A word reached through the word list says less than one the person typed.
_LISTED: Final = 0.8
_CORRECTED: Final = 0.7
#: The most words one question has its spelling looked up for. Each is compared with every word of
#: the articles on the server's one thread, and a long pasted text would hold up everybody else.
_CORRECTIONS: Final = 30
#: A listed word this long also matches longer forms of itself.
_LATIN_PREFIX: Final = 5
_NATIVE_PREFIX: Final = 3

_WHY: Final = frozenset(("why", "not"))
#: Words that ask, and say nothing about what is asked.
_ASKING: Final = frozenset(("why", "how", "when", "wher", "not", "see", "many", "much"))


#: What the articles call somebody on the account's list, for the search alone: the word most
#: owners type, whatever their menu says. The account's own word is read as it (`_asked`).
_INDEXED: Final = OwnWords(person="lead", people="leads")


def _in_index_words(question: str) -> str:
    """The question with the account's own word for its people as the articles' own."""
    own = in_use()
    if own.person == OwnWords().person:
        return question
    for word, indexed in ((own.people, _INDEXED.people), (own.person, _INDEXED.person)):
        question = re.sub(rf"(?<!\w){re.escape(word)}(?!\w)", indexed, question, flags=re.I)
    return question


def _stem(word: str) -> str:
    """Plural, -ing and -ed folded, so "calls", "calling" and "called" meet "call"."""
    for suffix in ("ing", "ed", "es", "s"):
        if len(word) > len(suffix) + 2 and word.endswith(suffix) and not word.endswith("ss"):
            stem = word[: -len(suffix)]
            return stem[:-1] if len(stem) > 3 and stem[-1] == stem[-2] and stem[-1] != "l" else stem
    return word[:-1] if len(word) > 4 and word.endswith("e") else word


_FOLDS: Final = tuple(
    (re.compile(pattern), to)
    for pattern, to in (
        (r"chh", "c"),
        (r"ch", "c"),
        (r"ph", "f"),
        (r"([tdbgkj])h", r"\1"),
        (r"sh", "s"),
        (r"aa+", "a"),
        (r"ee+|ii+|ea", "i"),
        (r"oo+|uu+", "u"),
        (r"w", "v"),
        (r"z", "j"),
        (r"q", "k"),
        (r"([a-z])\1+", r"\1"),
        (r"(?<=[a-z])y(?=[aeiou])", ""),
    )
)


def _key(word: str) -> str:
    """A romanised word with the spellings people vary folded together; native script as it is."""
    if not word.isascii():
        return word
    for pattern, to in _FOLDS:
        word = pattern.sub(to, word)
    return word


#: The consonants of a Brahmic block from its KA (offset 0x15) to its HA (0x39), folded: no
#: aspirates, one n, g and j as one, p and f as one. Unicode lays every such block out alike, so
#: one row reads Devanagari (U+0900) and Telugu (U+0C00).
_ROW: Final = "kkjjnccjjnttddnttddnnppbbn-rrlllvsss-"
_BLOCKS: Final = (0x0900, 0x0C00)
_ANUSVARA: Final = 0x02
_ENGLISH_BONES: Final = tuple(
    (re.compile(pattern), to)
    for pattern, to in (
        (r"tion|sion", "sn"),
        (r"ch", "C"),
        (r"ck|q|x(?=[a-z])", "k"),
        (r"x", "ks"),
        (r"c(?=[eiy])|sh", "s"),
        (r"c", "k"),
        (r"C", "c"),
        (r"ph|f", "p"),
        (r"[gz]", "j"),
        (r"w", "v"),
        (r"m", "n"),
        (r"[^a-z]|[aeiouyh]", ""),
        (r"(.)\1+", r"\1"),
    )
)
#: Fewer consonants than this fit too many words.
_BONES_MIN: Final = 3


def _bones(word: str) -> str:
    """The consonants a word is said with, whichever of the scripts it is written in."""
    if word.isascii():
        for pattern, to in _ENGLISH_BONES:
            word = pattern.sub(to, word)
        return word
    said = ""
    for letter in word:
        offset = next((ord(letter) - at for at in _BLOCKS if 0 <= ord(letter) - at < 0x80), None)
        if offset == _ANUSVARA:
            sound = "n"
        elif offset is not None and 0x15 <= offset <= 0x39:
            sound = _ROW[offset - 0x15].strip("-")
        else:
            continue
        if not said.endswith(sound):
            said += sound
    return said


@dataclass(frozen=True, slots=True)
class _Listed:
    exact: dict[str, tuple[str, ...]]
    prefixes: tuple[tuple[str, tuple[str, ...]], ...]
    phrases: tuple[tuple[str, tuple[str, ...]], ...]


@cache
def _words_file() -> dict[str, dict[str, list[str]]]:
    loaded: dict[str, dict[str, list[str]]] = json.loads(WORDS_FILE.read_text(encoding="utf-8"))
    return loaded


@cache
def _stop() -> frozenset[str]:
    """English words that say nothing about which article."""
    return frozenset(_words_file()["_stop"]["words"])


@cache
def _fillers() -> frozenset[str]:
    return frozenset(word for listed in _words_file()["_fillers"].values() for word in listed)


@cache
def _together() -> tuple[tuple[str, str], ...]:
    """Words that mean one thing side by side ("call back"), and the one word they are read as."""
    return tuple(
        (f" {phrase} ", phrase.replace(" ", "+")) for phrase in _words_file()["_together"]["words"]
    )


def _joined(text: str) -> set[str]:
    """The compounds in a text, each as its one word."""
    said = f" {' '.join(words(text.replace('-', ' ')))} "
    return {one for phrase, one in _together() if phrase in said}


@cache
def _listed() -> _Listed:
    exact: dict[str, set[str]] = {}
    phrases: dict[str, set[str]] = {}
    english: set[str] = set()
    for language, meanings in _words_file().items():
        if language.startswith("_"):
            continue
        for meaning, written in meanings.items():
            stands_for = {meaning} if meaning.startswith("@") else set(_article_words(meaning))
            for entry in written:
                # English is looked up as it is spelled: folded, "leave" would be "live".
                parts = words(entry) if language == "en" else [_key(w) for w in words(entry)]
                into = exact if len(parts) == 1 else phrases
                into.setdefault(" ".join(parts), set()).update(stands_for)
                if language == "en":
                    english.update(parts if len(parts) == 1 else ())
    return _Listed(
        exact={word: tuple(sorted(means)) for word, means in exact.items()},
        prefixes=tuple(
            (word, tuple(sorted(means)))
            for word, means in sorted(exact.items(), key=lambda pair: -len(pair[0]))
            if len(word) >= (_LATIN_PREFIX if word.isascii() else _NATIVE_PREFIX)
            and word not in english
        ),
        phrases=tuple((phrase, tuple(sorted(means))) for phrase, means in phrases.items()),
    )


@dataclass(frozen=True, slots=True)
class _Index:
    #: Per article, each word's weight over its fields, and the words of each question it lists.
    weights: tuple[tuple[Article, dict[str, float], tuple[frozenset[str], ...]], ...]
    #: Each question an article lists, as its words, and the article.
    questions: dict[str, str]
    idf: dict[str, float]


def _article_words(text: str) -> list[str]:
    plain = FIGURE.sub(" ", worded(text, _INDEXED).replace("-", " "))
    return [*(_stem(w) for w in words(plain) if w not in _stop()), *sorted(_joined(plain))]


@cache
def _by_bones() -> dict[str, tuple[str, ...]]:
    """English words as they are said: the articles' own, and those the list has."""
    said: dict[str, set[str]] = {}
    for article in articles():
        for text in (article.title, *article.questions, *article.also, article.answer):
            for word in words(worded(text, _INDEXED)):
                if word not in _stop():
                    said.setdefault(_bones(word), set()).add(_stem(word))
    for meaning, written in _words_file()["en"].items():
        for entry in written:
            if " " not in entry:
                stands_for = {meaning} if meaning[0] == "@" else set(_article_words(meaning))
                said.setdefault(_bones(entry), set()).update(stands_for)
    return {
        bones: tuple(sorted(stands_for))
        for bones, stands_for in said.items()
        if len(bones) >= _BONES_MIN
    }


def _said_in_script(token: str) -> tuple[str, ...]:
    """The English word a Telugu or Hindi spelling is of, with or without an ending joined on."""
    bones, known = _bones(token), _by_bones()
    if whole := known.get(bones):
        return whole
    for length in range(len(bones) - 1, max(_BONES_MIN + 1, len(bones) - 2) - 1, -1):
        if found := known.get(bones[:length]):
            return found
    return ()


@cache
def _index() -> _Index:
    weights = []
    for article in articles():
        fields = {
            "title": (article.title,),
            "questions": (*article.questions, *article.also),
            "answer": (article.answer,),
            "body": (*article.steps, *article.needs, *article.notes),
        }
        held: dict[str, float] = {}
        for field, texts in fields.items():
            for word in {w for text in texts for w in _article_words(text)}:
                held[word] = held.get(word, 0.0) + _FIELDS[field]
        listed = (article.title, *article.questions, *article.also)
        weights.append((article, held, tuple(frozenset(_article_words(q)) for q in listed)))
    among = Counter(word for _article, held, _questions in weights for word in held)
    return _Index(
        weights=tuple(weights),
        questions={
            f" {' '.join(words(worded(question, called)))} ": article.id
            for article in articles()
            for question in article.questions
            # The panel asks them back in the neutral words too, until an account has its own.
            for called in (_INDEXED, OwnWords())
        },
        idf={
            word: math.log(1 + (len(weights) - count + 0.5) / (count + 0.5))
            for word, count in among.items()
        },
    )


def _asked(question: str) -> tuple[dict[str, float], float]:
    """The article words a question is asking with and what each is worth, and the share of its
    own words that led to one."""
    listed, idf = _listed(), _index().idf
    fillers = _fillers() | (set(words(question)) - set(words(content(question))))
    # "AI" and "assistant" are what an owner calls an agent, not the articles about AI help.
    tokens = [_words_file()["_instead"].get(w, [w])[0] for w in words(question.replace("-", " "))]
    keys = [_key(token) for token in tokens]
    asked: dict[str, float] = dict.fromkeys(_joined(question), 1.0)
    placed = lost = corrected = 0

    def add(word: str, worth: float) -> None:
        asked[word] = max(asked.get(word, 0.0), worth)

    said = (f" {' '.join(tokens)} ", f" {' '.join(keys)} ")
    for phrase, named in listed.phrases:
        # Open at the end, as a single word is: "dabbulu veyali" is also "dabbulu veyalante".
        if any(f" {phrase}" in spelled for spelled in said):
            placed += 1
            for word in named:
                add(word, _LISTED)
    for token, key in zip(tokens, keys, strict=True):
        stem = _stem(token)
        known = token not in _stop() and stem in idf
        if known:
            add(stem, 1.0)
        worth = _LISTED
        means = listed.exact.get(token) or listed.exact.get(key)
        if means is None and not known and token not in _stop():
            means = next((m for stem_, m in listed.prefixes if key.startswith(stem_)), None)
            if means is None and not token.isascii() and token not in fillers:
                means = _said_in_script(token)
                worth = _CORRECTED
        for word in means or ():
            add(word, worth)
        if token in _stop() or token in fillers:
            continue
        if known or means:
            placed += bool(({stem} & idf.keys() | set(means or ())) - _ASKING)
            continue
        close: list[str] = []
        if token.isascii() and len(token) >= 5 and corrected < _CORRECTIONS:
            corrected += 1
            close = difflib.get_close_matches(stem, idf, n=1, cutoff=0.82)
        for word in close:
            add(word, _CORRECTED)
        lost += not close
        placed += bool(close)
    return asked, placed / (placed + lost) if placed else 0.0


def _score(asked: dict[str, float], held: dict[str, float], idf: dict[str, float]) -> float:
    return sum(
        worth * idf.get(word, 0.0) * weight * (_K1 + 1) / (weight + _K1)
        for word, worth in asked.items()
        if (weight := held.get(word, 0.0)) > 0
    )


def _whole(asked: dict[str, float], questions: tuple[frozenset[str], ...]) -> float:
    """How much of the listed question closest to what was asked is in it."""
    return max(
        (len(q & asked.keys()) / len(q) for q in questions if len(q - _ASKING) > 1), default=0.0
    )


def search(question: str, *, limit: int = 3) -> list[tuple[float, Article]]:
    """The articles that answer the question, best first; empty when none is about it."""
    index = _index()
    question = _in_index_words(question)
    asked, share = _asked(question)
    if share < _MIN_SHARE:
        return []
    typed = f" {' '.join(words(question))} "
    same = {article for listed, article in index.questions.items() if listed in typed}
    wants_why = bool(_WHY & asked.keys())
    ranked = sorted(
        (
            (
                (
                    _score(asked, held, index.idf)
                    + _NAMED * (f"@{article.id}" in asked)
                    + _WHOLE * _whole(asked, questions)
                    + _SAME * (article.id in same)
                )
                * (1.12 if wants_why and article.kind == "why" else 1.0),
                article,
            )
            for article, held, questions in index.weights
        ),
        key=lambda pair: (-pair[0], pair[1].id),
    )[:limit]
    best = ranked[0][0] if ranked else 0.0
    if best < MIN_SCORE:
        return []
    return [(score, article) for score, article in ranked if score >= best * _NEAR]


__all__ = ["MIN_SCORE", "WORDS_FILE", "search"]
