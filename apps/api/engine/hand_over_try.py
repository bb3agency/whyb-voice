"""One attempt to put a caller through on our own loop: who is rung, and what became of each phone
(D-1380).

An urgent caller has everybody rung at once, in one `<Dial>` of several `<Number>`: "First to
answer is connected" (Plivo, `own-loop-findings/2026-12-02/plivo/voice_xml_routing.md`,
"Simultaneous Dialing"; that the others are then hung up is REPORTED, from an older page). Anybody
else has one person rung after another, each in a `<Dial>` of its own. The phone company then tells
us about every phone apart from the others, in any order and sometimes twice, and a phone that was
hung up because another was quicker is told of exactly like a talk that ended. So nothing here acts
on one word: each is added to what is known, and the answers are worked out from all of it.

WHO TOOK THE CALLER, from the surest word down: the phone the Dial's own result names
(`DialBLegUUID`, sent to its `action`); the one phone said to be `connected`; the one phone that
answered, once no other can still. What tells `answer` from `connected` is in none of Plivo's pages
and whether a phone that lost the race is ever said to be `connected` is UNKNOWN (OPERATIONS §2,
gate E-17), which is why two of them decide nothing until one has ended or the result has come.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from apps.api.reliability.call_claims import plus

#: The phone company's word for a person nobody reached (`DialStatus`, the page above).
PERSON_UNREACHED: Final = frozenset(
    {"busy", "failed", "cancel", "canceled", "timeout", "no-answer"}
)
#: The caller hung up on the ringing, so nobody after this one is rung.
_CALLER_GONE: Final = frozenset({"cancel", "canceled"})
#: `DialAction` words that mean the person answered.
_PICKED_UP: Final = frozenset({"answer", "connected"})


def _count(value: object) -> int | None:
    stated = str(value or "")
    return int(stated) if stated.isdigit() else None


class RungPerson(BaseModel):
    model_config = ConfigDict(extra="ignore")

    #: None for the phone a broken agent's callers go to.
    member_id: UUID | None = None
    to: str


class PersonLeg(BaseModel):
    """What is known of one phone."""

    model_config = ConfigDict(extra="ignore")

    to: str = ""
    turn: int = 0
    picked_up: bool = False
    connected: bool = False
    over: bool = False
    seconds: int = 0


class HandOverTry(BaseModel):
    model_config = ConfigDict(extra="ignore")

    urgent: bool = False
    #: In the order they are rung; all at once for an urgent caller.
    people: list[RungPerson]
    #: The client's record of it (`handoff_attempts`); None where they set up no hand-over.
    attempt_id: UUID | None = None
    legs: dict[str, PersonLeg] = Field(default_factory=dict)
    #: How each turn's ringing ended.
    endings: dict[int, str] = Field(default_factory=dict)
    #: The phone the result named.
    named: str = ""
    #: The call was closed with nobody knowing whether the caller was taken.
    never_said: bool = False
    #: The caller is back with the agent, so nobody has them whatever a phone said.
    came_back: bool = False
    #: What the team has been told already: how many were told it rings, that somebody took it,
    #: that nobody did.
    told_ringing: int = 0
    told_taken: bool = False
    told_missed: bool = False

    # --- adding a word -------------------------------------------------------------------------

    def heard(self, fields: Mapping[str, Any]) -> HandOverTry:
        """With one callback or result added. Saying the same thing twice changes nothing."""
        turn = min(_count(fields.get("turn")) or 0, len(self.people) - 1)
        legs, endings, named = dict(self.legs), dict(self.endings), self.named
        action = str(fields.get("DialAction") or "").lower()
        ending = str(fields.get("DialStatus") or fields.get("DialCallStatus") or "").lower()
        phone = str(fields.get("DialBLegUUID") or "")
        if ending:
            endings[turn] = ending
            if ending == "completed" and phone:
                named = phone
        stated = _count(fields.get("DialBLegDuration") or fields.get("DialCallDuration"))
        if action or (stated is not None and ending not in PERSON_UNREACHED):
            key = phone or f"turn-{turn}"
            leg = legs.get(key) or PersonLeg(turn=turn)
            billed = _count(fields.get("DialBLegBillDuration"))
            talked = stated if billed is None else billed
            legs[key] = leg.model_copy(
                update={
                    "to": plus(fields.get("DialBLegTo")) or leg.to or self._only(turn),
                    # The word that they answered is a request of its own, which can be lost, and
                    # only a phone somebody answered is billed for.
                    "picked_up": leg.picked_up or action in _PICKED_UP or bool(talked),
                    "connected": leg.connected or action == "connected",
                    "over": leg.over or stated is not None or action == "hangup",
                    "seconds": max(leg.seconds, stated or 0),
                }
            )
        return self.model_copy(update={"legs": legs, "endings": endings, "named": named})

    def closed_unheard(self) -> HandOverTry:
        """The call is being closed and no phone said that it was answered. How it went stays
        unsaid: a word that comes after all still puts it right (`voice_calls._apply_person`)."""
        return self if self.status is not None else self.model_copy(update={"never_said": True})

    def gave_them_back(self) -> HandOverTry:
        return self.model_copy(update={"came_back": True})

    def _only(self, turn: int) -> str:
        return "" if self.together else self.people[turn].to

    # --- what it comes to ----------------------------------------------------------------------

    @property
    def together(self) -> bool:
        return self.urgent and len(self.people) > 1

    @property
    def turn(self) -> int:
        """Whose turn it is: the one after everybody who was rung in vain."""
        if self.together:
            return 0
        reached = max((*self.endings, *(leg.turn for leg in self.legs.values())), default=0)
        ended = self.endings.get(reached)
        if ended in PERSON_UNREACHED - _CALLER_GONE and reached + 1 < len(self.people):
            return reached + 1
        return reached

    @property
    def rang(self) -> Sequence[RungPerson]:
        return self.people if self.together else self.people[: self.turn + 1]

    @property
    def taker(self) -> PersonLeg | None:
        """Who is talking, or talked, with the caller; None while it cannot be said."""
        if self.came_back:
            return None
        if self.named in self.legs:
            return self.legs[self.named]
        answered = [leg for leg in self.legs.values() if leg.picked_up]
        joined = [leg for leg in answered if leg.connected]
        if len(joined) == 1:
            return joined[0]
        if not answered or (self.together and not joined and not self._no_other_can(answered)):
            return None
        told = joined or answered
        still = [leg for leg in told if not leg.over]
        if still:
            # Of two that answered, the one still on is not always the one with the caller: the
            # other's long talk may be over and this one's hang-up not yet told.
            return still[0] if len(still) == 1 and (joined or len(told) == 1) else None
        return max(told, key=lambda leg: leg.seconds)

    def _no_other_can(self, answered: Sequence[PersonLeg]) -> bool:
        """Every phone but one is known to be over, so which of them talked is settled."""
        over = {leg.to for leg in self.legs.values() if leg.over}
        waiting = [person for person in self.people if person.to not in over]
        return not waiting or (len(waiting) == 1 and waiting[0].to in {a.to for a in answered})

    @property
    def taken_by(self) -> RungPerson | None:
        taker = self.taker
        if taker is None:
            return None
        return next((person for person in self.people if person.to == taker.to), None)

    @property
    def status(self) -> str | None:
        """As `voice_calls.hand_over_status` holds it; None while phones may still be answered. A
        phone that lost the race says somebody else was quicker, so any answer is `completed`."""
        if self.came_back:
            return "no-answer"
        if any(leg.picked_up for leg in self.legs.values()):
            return "completed"
        said = set(self.endings.values())
        if "completed" in said:
            return "completed"
        if gone := said & _CALLER_GONE:
            return gone.pop()
        last = 0 if self.together else len(self.people) - 1
        if (ended := self.endings.get(last)) in PERSON_UNREACHED:
            return ended
        rung = [leg for leg in self.legs.values() if leg.turn == last]
        over = {leg.to for leg in rung if leg.over}
        people = self.people if self.together else self.people[last:]
        return "no-answer" if rung and all(person.to in over for person in people) else None

    @property
    def talked_s(self) -> int | None:
        """How long the talk lasted, once it is over."""
        taker = self.taker
        return taker.seconds if taker is not None and taker.over else None

    @property
    def lost_race_s(self) -> list[int]:
        """The seconds of each phone that was answered beside the one that got the caller. Plivo
        bills "both legs ... once each is answered" (`voice_api_calls.md`), and one not yet said to
        be over lasted something."""
        answered = [leg for leg in self.legs.values() if leg.picked_up]
        if not answered:
            return []
        kept = self.taker
        if kept is None and not self.came_back:
            kept = max(answered, key=lambda leg: leg.seconds)
        return [max(leg.seconds, 1) for leg in answered if leg is not kept]

    def missed(self, *, short_talk_s: int) -> bool:
        """Nobody took the caller, or for an urgent one nobody can say so, or the talk was so short
        that it may have been with a voicemail."""
        if self.status in PERSON_UNREACHED or (
            self.urgent and self.never_said and self.status is None
        ):
            return True
        talked = self.talked_s
        return self.urgent and talked is not None and talked < short_talk_s


__all__ = [
    "PERSON_UNREACHED",
    "HandOverTry",
    "PersonLeg",
    "RungPerson",
]
