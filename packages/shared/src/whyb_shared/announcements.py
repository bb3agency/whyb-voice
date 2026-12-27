"""Is this the phone company's or a mailbox's recording, and not a person?

Asked of the first words heard on a call we placed (D-1170). The phrases are data
(`call_words.json`, `mailbox.announcements`) and every language's are asked whatever the agent
speaks: the recording is in the phone company's language, and the recogniser writes an English one
in the letters of the call's.

After the call such words are still in the transcript as the caller's, because they came down the
caller's line. `recorded_lines` names them, so the page can say whose they are and nothing that
reads the call takes them for the person's (D-1244).
"""

from __future__ import annotations

import unicodedata
from collections.abc import Iterable, Sequence
from typing import Protocol

from whyb_shared import call_words

ANNOUNCEMENTS_KEY = "mailbox.announcements"


def _plain(text: str) -> str:
    """Casefolded words, one space between, with no punctuation but the apostrophe inside one."""
    kept = "".join(
        " " if unicodedata.category(ch)[0] in "PSZ" and ch != "'" else ch
        for ch in text.replace("\N{RIGHT SINGLE QUOTATION MARK}", "'").casefold()
    )
    return f" {' '.join(kept.split())} "


def is_announcement(text: str) -> bool:
    said = _plain(text)
    return any(
        _plain(phrase) in said
        for phrases in call_words.table(ANNOUNCEMENTS_KEY).values()
        for phrase in phrases
        if phrase.strip()
    )


def recorded_lines(lines: Iterable[tuple[int, str, str]]) -> frozenset[int]:
    """The caller lines, by their place in the call, that are a recording: those before the caller's
    first line of any other words. `lines` are (place, speaker, words) in order. Only at the start,
    because once a person has come on the same words are theirs ("I will leave a message")."""
    found: set[int] = set()
    for place, speaker, said in lines:
        if speaker != "caller" or not said.strip():
            continue
        if not is_announcement(said):
            break
        found.add(place)
    return frozenset(found)


class _Turn(Protocol):
    @property
    def idx(self) -> int: ...

    @property
    def speaker(self) -> str: ...

    @property
    def text(self) -> str: ...


def without_recordings[T: _Turn](turns: Sequence[T]) -> list[T]:
    """What the two people on the call said: `turns` less the recording that came before them."""
    recorded = recorded_lines((turn.idx, turn.speaker, turn.text) for turn in turns)
    return [turn for turn in turns if turn.idx not in recorded]


__all__ = ["ANNOUNCEMENTS_KEY", "is_announcement", "recorded_lines", "without_recordings"]
