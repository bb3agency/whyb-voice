"""Which of a turn's words may be shown while the model is still writing them (D-1316).

A TURN'S TEXT USED TO WAIT UNTIL THE TURN HAD ENDED, because of two things only the end tells:
whether the turn also calls a tool that is then refused ("I have updated the script" stood
above a refused change on 5 Nov 2026), and whether every figure in it was looked up
(`grounding`). Waiting for all of it also made every answer appear at once, seconds late. This
module shows what can already be known and keeps the rest: text is cut into pieces (a sentence,
a line, a whole table) and a piece goes out only when it is complete and every check that would
be made at the end has passed for it.

NOTHING SHOWN IS TAKEN BACK, which is the rule each part serves:

* No turn is live when the person asked for a change, when this run has already tried an act,
  or when the turn opened with its plan line, which the prompt asks for before a tool call.
* The first piece that fails a check stops the turn: it and everything after it wait for the
  end, where the loop judges them as it always did. Pieces keep their order, so a later one
  never overtakes a held one.
* A piece fails when it tells of an act or cannot be judged (`change_words`), gives a figure
  the run was not shown, or writes a tool call out as markup.

A CUT NEVER FALLS WHERE THE NEXT WORDS COULD CHANGE HOW THE LAST ONES READ: not after
"Rs." or a list number, not inside bold or code, not inside a table. The piece after a stop is
looked at before the stop counts as the end of a sentence.

GOING ON AFTER A CORRECTION. When a held figure sends the model back, the pieces already shown
stay, the model is told what the person has read, and a sentence it says again word for word is
dropped (`already_said`).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from typing import Final

from apps.api.copilot import change_words, grounding
from apps.api.copilot.word_lists import change_word_list, folded

#: A stop and the quotes, brackets or emphasis closing with it, then the space after it.
_STOP: Final = re.compile(r"[.!?\u0964\u0965]+[\"'\u201d\u2019)\]*_]*(?=\s)")
_WORD_BEFORE: Final = re.compile(r"([^\s(\[\"']+)$")
_LIST_NUMBER: Final = re.compile(r"(?:^|\n)\s*\d{1,3}$")
_TABLE_LINE: Final = re.compile(r"^\s*\|")


def _ends_a_sentence(text: str, stop: re.Match[str]) -> bool | None:
    """Whether the full stop at `stop` ends a sentence; None while that cannot be told."""
    after = text[stop.end() :].lstrip(" \t")
    if not after:
        return None
    if not stop.group().startswith("."):
        return True
    before = text[: stop.start()]
    if _LIST_NUMBER.search(before):
        return False
    word = _WORD_BEFORE.search(before)
    if word is not None and folded(word.group(1)).lstrip("*_") in change_word_list("abbreviations"):
        return False
    return not (after[0].isdigit() or ("a" <= after[0] <= "z"))


def _whole_marks(piece: str) -> bool:
    """Bold and code opened in `piece` are closed in it."""
    return piece.count("**") % 2 == 0 and piece.count("`") % 2 == 0


def next_piece(text: str) -> int:
    """How many characters of `text` are its first complete piece; 0 while there is none."""
    line_end = text.find("\n")
    if _TABLE_LINE.match(text):
        # A table is one piece: a row more changes how the rows before it are laid out.
        at = 0
        while (end := text.find("\n", at)) != -1:
            following = text[end + 1 :]
            if not following:
                return 0
            if not _TABLE_LINE.match(following) and following.split("\n", 1)[0].strip():
                return end + 1
            if following.startswith("\n"):
                return end + 1
            at = end + 1
        return 0
    for stop in _STOP.finditer(text, 0, len(text) if line_end == -1 else line_end + 1):
        ends = _ends_a_sentence(text, stop)
        if ends is None:
            return 0
        cut = stop.end()
        while cut < len(text) and text[cut] in " \t":
            cut += 1
        if ends and _whole_marks(text[:cut]):
            return cut
    if line_end == -1:
        return 0
    cut = line_end + 1
    return cut if _whole_marks(text[:cut]) else 0


class AnswerGate:
    """One turn's words: `feed` returns what may be shown now, `rest` what waits for the end."""

    __slots__ = (
        "_already_said",
        "_keys",
        "_keys_of",
        "_live",
        "_pending",
        "_refuse",
        "released",
    )

    def __init__(
        self,
        *,
        live: bool,
        figures: Callable[[], frozenset[str]] | None,
        refuse: Callable[[str], bool],
        already_said: Iterable[str] = (),
    ) -> None:
        #: `figures` is what `grounding.grounding_keys` holds for this turn, asked for once
        #: and only when a piece needs it; None leaves figures unchecked (a picture was read).
        self._live = live
        self._keys_of = figures
        self._keys: frozenset[str] | None = None
        self._refuse = refuse
        self._already_said = frozenset(map(_said_key, already_said))
        self._pending = ""
        #: The pieces shown, in order.
        self.released: list[str] = []

    def hold(self) -> None:
        """Nothing more of this turn is shown before its end."""
        self._live = False

    def feed(self, text: str) -> str:
        self._pending += text
        out: list[str] = []
        while self._live and (cut := next_piece(self._pending)):
            piece = self._pending[:cut]
            if self._repeats(piece):
                self._pending = self._pending[cut:]
                continue
            if not self.may_show(piece):
                self.hold()
                break
            self._pending = self._pending[cut:]
            self.released.append(piece)
            out.append(piece)
        return "".join(out)

    def rest(self) -> str:
        """The words not shown, without a sentence the person has already read."""
        kept: list[str] = []
        text = self._pending
        while self._already_said and text:
            cut = next_piece(text) or len(text)
            piece, text = text[:cut], text[cut:]
            if not self._repeats(piece):
                kept.append(piece)
        return "".join(kept) + text

    def may_show(self, piece: str) -> bool:
        """Whether every check the end of the turn makes already passes for `piece`."""
        if self._refuse(piece) or change_words.tells_of_an_act(piece):
            return False
        if not change_words.can_be_judged(piece):
            return False
        return not self.ungrounded(piece)

    def ungrounded(self, text: str) -> tuple[str, ...]:
        if self._keys_of is None:
            return ()
        if self._keys is None:
            self._keys = self._keys_of()
        return grounding.ungrounded_numbers(text, self._keys)

    def _repeats(self, piece: str) -> bool:
        return bool(piece.strip()) and _said_key(piece) in self._already_said


def _said_key(piece: str) -> str:
    return " ".join(folded(piece).split())


__all__ = ["AnswerGate", "next_piece"]
