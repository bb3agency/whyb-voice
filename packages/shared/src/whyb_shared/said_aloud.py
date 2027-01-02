"""What a voice is sent, made fit to be said: the last step before it is spoken on our own call loop
(`voice_worker`), and before an owner reads it in the practice chat
(`apps/api/agents/own_stack_chat`), so both show what a caller hears.

`reply` is for the model's sentences and follows every speaking rule the writers are held to
(`spoken_guard`). `line` is for the few the business or the platform wrote: only their figures and
names are said properly, and no word of theirs is changed. The opening goes through neither,
because it holds the notices: our API has made it ready (`voice_sessions.build_session`).
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Sequence
from typing import Final

from whyb_shared.english_figures import in_english_figures
from whyb_shared.letters import language_of
from whyb_shared.spoken_guard import as_said_by, honorific_once, said_as_read, spoken_swapped
from whyb_shared.spoken_names import Names, SaidName
from whyb_shared.spoken_numbers import spoken_figures, times_in

_SPACES: Final = re.compile(r"[^\S\n]{2,}")
#: Emoji variation selectors, which are marks (Mn) like an Indian vowel sign is.
_SELECTORS: Final = {0xFE0E: None, 0xFE0F: None}


class Wording:
    def __init__(
        self,
        language: str,
        others: Sequence[str] = (),
        names: Sequence[SaidName] = (),
        gender: str | None = None,
    ) -> None:
        """`gender`: the voice's, where anybody says it."""
        self._language, self._others = language, others
        self._gender = gender
        self._names = Names(names)

    def reply(self, text: str, *, on_swap: Callable[[], None] = lambda: None) -> str:
        """`text` as the voice should have it; empty when nothing in it is speech. `on_swap` is
        told when a textbook word was in it."""
        language = language_of(text, self._language, self._others)
        out = self._names.hold(honorific_once(said_as_read(text)))
        out = in_english_figures(spoken_figures(out, language), language)
        # Pictures and leftover marks: the voice names them or stumbles on them.
        out = "".join(
            " " if unicodedata.category(ch) == "So" or ch in "*#`~|<>_\\" else ch
            for ch in out.translate(_SELECTORS)
        )
        times = times_in(language)
        if times is not None:
            out = times.hold(out)
        everyday = spoken_swapped(out, language)
        if everyday != out:
            on_swap()
        if times is not None:
            everyday = times.put_back(everyday)
        everyday = as_said_by(everyday, language, self._gender)
        out = self._names.put_back(_SPACES.sub(" ", everyday).strip())
        return out if any(ch.isalnum() for ch in out) else ""

    def line(self, text: str) -> str:
        language = language_of(text, self._language, self._others)
        figures = spoken_figures(self._names.hold(text), language)
        return self._names.put_back(in_english_figures(figures, language))


def said_aloud(text: str, language: str, *, on_swap: Callable[[], None] = lambda: None) -> str:
    """`text` as a call in `language` alone, with no names of its own, would say it."""
    return Wording(language).reply(text, on_swap=on_swap)


__all__ = ["Wording", "said_aloud"]
