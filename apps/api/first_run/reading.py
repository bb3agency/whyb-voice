"""What the owner's description says, read once and used by everything written from it (D-1350).

An owner describes two things in one breath: what the business is, and what they want the agent
to do now. Every writer used to read the whole paragraph for itself, and each guessed: the
campaign's goal was the paragraph, the training kept a line about somebody else, and a health
technology company that sells to clinics got an agent that asks a clinic's patients for their
symptoms, because its type is "Clinic or health" (a client's account, 30 Dec 2026).

So the description is read into named parts first (`workers/first_run`, in the same call that
writes the follow-up questions, before them). It is given as numbered lines (`numbered`) and a
part names the lines it rests on, which code checks are there: a number cannot be copied a
letter wrong, as a quote of dictated words so often is. It is read from the owner's words alone,
never their files or website, which say what the business is and not what these calls are for:

* `business`, `offer`, `buyers`: what it is, what it sells, who pays for it or signs up;
* `people` and `people_kind`: who is on the phone, which is not always who the business serves;
* `task`, `outcome`: what these calls are for and what a good one ends with.

`people_kind` is the part code acts on: `other_businesses` means the person called is asked
about their business, so nothing written for the public of that trade fits them
(`calls_the_public`). Unknown changes nothing.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from typing import Any, Final, Literal, get_args

from apps.api.agents.owner_words import sentences
from apps.api.kb.figures import missing_figures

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
    "properties": {
        "from": {"type": "array", "items": {"type": "integer"}},
        "text": {"type": "string"},
    },
    "required": ["from", "text"],
    "additionalProperties": False,
}
SCHEMA: Final[dict[str, object]] = {
    "type": "object",
    "properties": {
        **dict.fromkeys(PARTS, _PART_SCHEMA),
        "people_kind": {"type": "string", "enum": list(PEOPLE_KINDS)},
    },
    "required": [*PARTS, "people_kind"],
    "additionalProperties": False,
}

PEOPLE_KINDS_MEANING: Final = (
    "public, people speaking for themselves or their family, such as shoppers, "
    "students or tenants; other_businesses, people speaking for a business they run or "
    "work for, such as shopkeepers, school owners or distributors; both; or unknown when the "
    "lines do not say"
)

ASK: Final = (
    "First fill `reading`: what the owner's description says, taken apart. Read it from the "
    "owner's numbered lines only, never from their documents. An owner often says what the "
    "company is and what they want done now in one breath: separate the two. Speech to text "
    "leaves repeated words and misheard names: read past them, and spell the business as its "
    "name is given. The company's customers, the people who use what it makes and the people on "
    "these calls can be three different groups. Each part has from (the numbers of the lines it "
    "rests on) and text (plain English, in your own words, not the owner's sentence again); "
    "leave text empty and from [] when no line says it. "
    + "; ".join(f"{key}: {meaning}" for key, meaning in PARTS.items())
    + ". people_kind says what the people on the phone are to this business, never judged from "
    "its trade: "
    + PEOPLE_KINDS_MEANING
    + ". A company that makes software for schools and wants more schools speaks "
    "to people who run schools, not to students. "
)


def numbered(brief: str) -> list[str]:
    """The owner's description as the lines a reading points at."""
    return sentences(brief)


def as_numbered(lines: Sequence[str]) -> str:
    return "\n".join(f"[{at}] {line}" for at, line in enumerate(lines, 1))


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


def read_out(raw: object, lines: Sequence[str]) -> Reading:
    """The model's `reading` with only the parts that name a line there is, and say no figure
    those lines do not."""
    if not isinstance(raw, Mapping):
        return NOTHING_READ
    kept: dict[str, str] = {}
    for key in PARTS:
        part = raw.get(key)
        if not isinstance(part, Mapping):
            continue
        said = " ".join(str(part.get("text") or "").split())[:PART_MAX]
        named = part.get("from")
        rests = [
            lines[at - 1]
            for at in (named if isinstance(named, list) else [])
            if isinstance(at, int) and 1 <= at <= len(lines)
        ]
        # An offer or a price the owner never said would become what the agent calls about.
        if said and rests and not missing_figures(said, " ".join(rests)):
            kept[key] = said
    # Who they are is a judgement about the people a line names; with none named it is a guess
    # from the trade, which is the mistake this reading exists to stop.
    named_people = "people" in kept or "task" in kept
    kind = people_kind_of(raw.get("people_kind")) if named_people else "unknown"
    return Reading(**kept, people_kind=kind)


def people_kind_of(value: object) -> PeopleKind:
    return next((kind for kind in PEOPLE_KINDS if kind == value), "unknown")


def stored_reading(raw: object) -> Reading:
    """A stored reading, or `NOTHING_READ` for a run read before D-1350."""
    if not isinstance(raw, Mapping):
        return NOTHING_READ
    return Reading(
        **{key: str(raw.get(key) or "") for key in PARTS},
        people_kind=people_kind_of(raw.get("people_kind")),
    )


__all__ = [
    "ASK",
    "NOTHING_READ",
    "PARTS",
    "PART_MAX",
    "PEOPLE_KINDS",
    "PEOPLE_KINDS_MEANING",
    "SCHEMA",
    "PeopleKind",
    "Reading",
    "as_numbered",
    "numbered",
    "people_kind_of",
    "read_out",
    "stored_reading",
]
