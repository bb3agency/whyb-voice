"""What the owner's description says, read once and used by everything written from it (D-1350).

An owner describes two things in one breath: what the business is, and what they want the agent
to do now. Every writer used to read the whole paragraph for itself, and each guessed: the
campaign's goal was the paragraph, the training kept a line about somebody else, and a health
technology company that sells to clinics got an agent that asks a clinic's patients for their
symptoms, because its type is "Clinic or health" (a client's account, 30 Dec 2026).

So the description is read into named parts first (`workers/first_run`, in the same call that
writes the follow-up questions, before them), and code keeps a part only where the owner's own
words or files hold the passage it rests on:

* `business`, `offer`, `buyers`: what it is, what it sells, who pays for it or signs up;
* `people` and `people_kind`: who is on the phone, which is not always who the business serves;
* `task`, `outcome`: what these calls are for and what a good one ends with.

`people_kind` is the part code acts on: `other_businesses` means the person called is asked
about their business, so nothing written for the public of that trade fits them
(`calls_the_public`). Unknown changes nothing.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict, dataclass
from typing import Any, Final, Literal, get_args

PeopleKind = Literal["public", "other_businesses", "both", "unknown"]
PEOPLE_KINDS: Final[tuple[PeopleKind, ...]] = get_args(PeopleKind)

#: The parts read, each with what the model is told it holds. The order is the order they are
#: written in: who the business is comes before who is called, which the task then rests on.
PARTS: Final[dict[str, str]] = {
    "business": "what the company is, in one sentence",
    "offer": "what it sells or provides, in one sentence",
    "buyers": "who pays for it or signs up for it, which may not be who uses it in the end",
    "people": "who will be on the phone with this agent, as a short plural name",
    "task": (
        "what these calls are for, as one or two plain sentences to the agent: whom it speaks "
        "to, about what, and why now"
    ),
    "outcome": "what a good call ends with, as a few words",
}
#: The most characters kept of one part.
PART_MAX: Final = 400

_PART_SCHEMA: Final[dict[str, object]] = {
    "type": "object",
    "properties": {"quote": {"type": "string"}, "text": {"type": "string"}},
    "required": ["quote", "text"],
    "additionalProperties": False,
}
SCHEMA: Final[dict[str, object]] = {
    "type": "object",
    "properties": {
        **{key: _PART_SCHEMA for key in PARTS},
        "people_kind": {"type": "string", "enum": list(PEOPLE_KINDS)},
    },
    "required": [*PARTS, "people_kind"],
    "additionalProperties": False,
}

ASK: Final = (
    "First fill `reading`: what the owner's description says, taken apart. An owner often says "
    "what the company is and what the agent must do now in one breath, and speech to text leaves "
    "repeated words and misheard names in it: read past those. Each part has quote (the words of "
    "the description or the documents it rests on, copied exactly) and text (plain English, "
    "names spelled as the business name spells them). Leave both empty when nothing says it; "
    "never fill a part from what such businesses usually do. "
    + "; ".join(f"{key}: {meaning}" for key, meaning in PARTS.items())
    + ". people_kind says what the people on the phone are to this business: public, people "
    "calling or called about themselves or their family, such as patients, students, tenants or "
    "shoppers; other_businesses, people called or calling about the business they run or work "
    "for, such as clinic owners, shop owners or distributors; both; or unknown when the "
    "description does not say. The company's own trade does not decide it: a company that makes "
    "software for clinics speaks to people who run clinics, not to patients. "
)


@dataclass(frozen=True, slots=True)
class Reading:
    business: str = ""
    offer: str = ""
    buyers: str = ""
    people: str = ""
    task: str = ""
    outcome: str = ""
    people_kind: PeopleKind = "unknown"

    @property
    def said(self) -> bool:
        """Whether anything was read out of the description at all."""
        return any(getattr(self, key) for key in PARTS)

    @property
    def calls_the_public(self) -> bool:
        """Whether what is written for the public of this trade fits the people on the phone.
        Only a reading that says they are other businesses rules it out."""
        return self.people_kind != "other_businesses"

    def stored(self) -> dict[str, Any]:
        return asdict(self)

    def lines(self) -> list[str]:
        """The reading as facts about the business, for a writer that describes it."""
        named = (
            ("What it is", self.business),
            ("What it offers", self.offer),
            ("Who buys from it or signs up", self.buyers),
            ("Who is on its calls", self.people),
            ("What its calls are for", self.task),
        )
        return [f"{name}: {words}" for name, words in named if words]

    def goal(self) -> str:
        """The first work's goal in the reading's words, or "" when no task was read."""
        if not self.task:
            return ""
        outcome = f" A good call ends with: {self.outcome.rstrip('.')}." if self.outcome else ""
        return f"{self.task}{outcome}"


NOTHING_READ: Final = Reading()


def stored_reading(raw: object) -> Reading:
    """A stored reading, or `NOTHING_READ` for a run read before D-1350."""
    if not isinstance(raw, Mapping):
        return NOTHING_READ
    kind = raw.get("people_kind")
    return Reading(
        **{key: str(raw.get(key) or "") for key in PARTS},
        people_kind=kind if kind in PEOPLE_KINDS else "unknown",
    )


__all__ = [
    "ASK",
    "NOTHING_READ",
    "PARTS",
    "PART_MAX",
    "PEOPLE_KINDS",
    "SCHEMA",
    "PeopleKind",
    "Reading",
    "stored_reading",
]
