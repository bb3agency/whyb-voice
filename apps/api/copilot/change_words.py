"""Whether words ask for a change, or tell of one: what an answer shown live waits on.

An answer is shown sentence by sentence while the model writes it (`live_answer`), and a
sentence on the screen is not taken back. The one kind that can be false by the time the turn
ends is a sentence about something Pip did or is about to do: on 5 Nov 2026 "I have updated the
script" stood above a change the server refused. So two questions are asked here, and a yes to
either makes the words wait until the server knows what happened:

* `asks_for_an_act(question)`: does the person want something changed, sent or opened?
* `tells_of_an_act(sentence)`: does this sentence say Pip did, will do or is doing something?

BOTH LEAN TOWARDS YES. A wrong yes costs a second or two of waiting; a wrong no can show a
claim nothing stands behind. The words are data (`whyb_shared/change_words.json`): English,
Telugu, Hindi, and both of those in Latin letters. `can_be_judged` is what covers the rest: a
sentence in a script the lists do not cover always waits.

`claims_a_change` is narrower and is NOT used to decide what may be shown live on its own: it
reads a finished English answer for "I have updated…", which the loop corrects or withholds.
"""

from __future__ import annotations

import re
import unicodedata
from functools import cache
from typing import Final

from apps.api.copilot.word_lists import change_word_list, folded

#: A first-person, past-tense account of a change: "I've updated…", "I have set…", "I
#: changed…", "…has been saved", "…is now live". A negation ("I have not changed") does not
#: match, because the verb must follow the subject directly.
_CHANGE_DONE_VERBS: Final = (
    r"updated|changed|set|saved|added|removed|deleted|created|applied|turned|"
    r"switched|paused|resumed|launched|published|filled|rewrote|rewritten|replaced|moved|"
    r"assigned|marked|renamed|edited|fixed|stopped|scheduled|booked|sent"
)
_CLAIMS_A_CHANGE_RE: Final = re.compile(
    rf"\bI(?:['\u2019]ve| have)?\s+(?:just\s+|now\s+|also\s+)?(?:{_CHANGE_DONE_VERBS})\b"
    rf"|\b(?:has|have)\s+been\s+(?:{_CHANGE_DONE_VERBS})\b"
    r"|\bis\s+now\s+live\b",
    re.IGNORECASE,
)


def claims_a_change(answer: str) -> bool:
    """Whether `answer` tells the person, in English, that a change was made."""
    return bool(_CLAIMS_A_CHANGE_RE.search(answer))


#: Pip speaking of its own act, in any tense, except what it read: "I'll pause it", "I'm
#: opening Billing", "I've prepared two changes", "Let me change that", and "your script is
#: ready". "I found 3 leads" and "I checked your campaigns" are about a lookup and pass.
_OWN_ACT_RE: Final = re.compile(
    r"\b(?:i|we)(?:['\u2019](?:ll|m|re|d)|\s+(?:will|shall|am|are|can|could|would|just|now))\b"
    r"|\b(?:i|we)(?:['\u2019]ve|\s+have)\s+(?!(?:found|checked|looked|read|counted|compared|"
    r"seen|gone\s+through|listed)\b)"
    r"|\blet\s+me\b|\bgoing\s+to\b"
    r"|\b(?:is|are|was|were)\s+(?:now|being)\b"
    r"|\b(?:done|ready|submitted|prepared|suggested|proposed)\b",
    re.IGNORECASE,
)

#: How a message that only asks opens. "Can you", "could you" and "please" are requests.
_ONLY_ASKS_RE: Final = re.compile(
    r"^\W*(?:(?:hi|hey|hello|ok|okay|and|so|pip)\b\W*)*"
    r"(?:how|what|which|who|whom|whose|when|where|why|is|are|was|were|am|did|does|has|have|"
    r"do(?=\s+(?:i|we|you|my|our|the|they|any)\b)|"
    r"show|list|tell|count|compare|explain|summari[sz]e)\b",
    re.IGNORECASE,
)
#: Where a second clause can begin ("how many are hot, and mark them contacted").
_NEXT_CLAUSE_RE: Final = re.compile(r"[,;.?!\n]|\b(?:and|then|also|plus)\b", re.IGNORECASE)
_LATIN_WORD_RE: Final = re.compile(r"[a-z][a-z'\u2019-]*")


@cache
def _whole_words(key: str) -> re.Pattern[str]:
    words = sorted(change_word_list(key), key=len, reverse=True)
    return re.compile(r"\b(?:" + "|".join(re.escape(word) for word in words) + r")\b")


def _has_stem(body: str) -> bool:
    """A change word in Telugu, Hindi, or either in Latin letters."""
    return any(stem in body for stem in change_word_list("contains")) or bool(
        _whole_words("romanised").search(body)
    )


def asks_for_an_act(question: str) -> bool:
    """Whether `question` may want something changed, sent or opened, in any clause."""
    body = folded(question)
    if _has_stem(body):
        return True
    verbs = _whole_words("asked_english")
    clauses = [clause.strip() for clause in _NEXT_CLAUSE_RE.split(body) if clause.strip()]
    return any(verbs.search(clause) and not _ONLY_ASKS_RE.search(clause) for clause in clauses)


def tells_of_an_act(sentence: str) -> bool:
    """Whether `sentence` may say that something was done, is being done or will be."""
    if claims_a_change(sentence) or _OWN_ACT_RE.search(sentence):
        return True
    body = folded(sentence)
    if _has_stem(body) or any(ending in body for ending in change_word_list("told_contains")):
        return True
    endings = change_word_list("romanised_endings")
    return any(word.endswith(endings) for word in _LATIN_WORD_RE.findall(body))


def can_be_judged(sentence: str) -> bool:
    """Whether every letter is in a script the word lists cover: Latin, Telugu or Devanagari.
    A claim in any other script would pass unseen, so its sentence waits."""
    return all(
        unicodedata.name(char, "").split(" ", 1)[0] in ("LATIN", "TELUGU", "DEVANAGARI")
        for char in sentence
        if char.isalpha()
    )


__all__ = [
    "asks_for_an_act",
    "can_be_judged",
    "claims_a_change",
    "tells_of_an_act",
]
