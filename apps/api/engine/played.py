"""A call that plays one recorded message and ends (D-1335, `docs/PLAY-A-MESSAGE.md`).

Its own verb rather than a field on an ordinary dial: an engine that did not know the field would
have its agent talk to somebody who was only to hear a message.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol, runtime_checkable
from uuid import UUID

from whyb_shared.engine import E164, CallContext, CallHandle, EngineAgentRef


@dataclass(frozen=True, slots=True)
class PlayedMessage:
    """What a dial plays, and what a step of the call costs the client, fixed as it is dialled."""

    message_id: UUID
    audio_key: str
    seconds: Decimal
    step_seconds: int
    step_inr: Decimal


def steps_of(seconds: Decimal | int, step_seconds: int) -> int:
    """How many steps of a call `seconds` starts."""
    return math.ceil(Decimal(seconds) / step_seconds)


@runtime_checkable
class PlaysMessages(Protocol):
    def plays_messages(self) -> bool:
        """Can it be done now, with the phone company new calls are placed on?"""
        ...

    async def start_played_call(
        self, ref: EngineAgentRef, to: E164, ctx: CallContext, message: PlayedMessage
    ) -> CallHandle: ...


__all__ = ["PlayedMessage", "PlaysMessages", "steps_of"]
