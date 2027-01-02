"""What a caller hears first, for the page that shows a script (founder, 2 Jan 2027: the page
showed one opening and the call spoke another, because a notice switched on is said with it).

Composed from the config Start and Put it live build and by the functions that build the greeting,
so the page cannot say one thing and the call another. Nothing here changes what is said.
"""

from __future__ import annotations

from typing import Final

from pydantic import BaseModel, ConfigDict
from whyb_shared.call_script import CallScript
from whyb_shared.engine import (
    AgentConfig,
    compose_first_utterance,
    compose_placed_call_first_words,
)
from whyb_shared.invisible_text import plain_joins


class HeardOpeningOut(BaseModel):
    """One opening with the notices switched on, where they make it other words than were typed."""

    model_config = ConfigDict(extra="forbid")
    #: The opening it is, by its name in the script.
    opening: str
    words: str
    #: Which notices are on.
    ai: bool
    recording: bool


_ANSWERS: Final = "opening_line"
_CALLS: Final = "outbound_opening_line"


def heard_openings(config: AgentConfig, script: CallScript) -> list[HeardOpeningOut]:
    """Each written opening that a notice makes other words; empty with both notices off, and for
    an opening that says them itself."""
    ai = config.ai_notice.strip()
    recording = config.opening_line.strip().removeprefix(ai).strip()
    if not ai and not recording:
        return []
    heard = (
        (_ANSWERS, script.opening_line, compose_first_utterance(config)),
        (_CALLS, script.outbound_opening_line, compose_placed_call_first_words(config) or ""),
    )
    return [
        HeardOpeningOut(opening=name, words=words, ai=bool(ai), recording=bool(recording))
        for name, typed, words in heard
        if typed.strip() and words.strip() and _plain(words) != _plain(typed)
    ]


def _plain(line: str) -> str:
    return " ".join(plain_joins(line).split())


__all__ = ["HeardOpeningOut", "heard_openings"]
