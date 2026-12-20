"""What is true of the caller's sound, for the one place that speaks of it (`manners.Conductor`).

The agent tells a caller that their voice breaks up, or asks them to speak up, only on what was
measured. Nothing here guesses, and with nothing measured the agent asks for the words again and
blames no line."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal


@dataclass(frozen=True, slots=True)
class LineState:
    """`since_ms`: from when on it has been so, on the call's clock."""

    kind: Literal["unknown", "good", "breaking", "quiet"]
    since_ms: int = 0


UNKNOWN: Final = LineState("unknown")

__all__ = ["UNKNOWN", "LineState"]
