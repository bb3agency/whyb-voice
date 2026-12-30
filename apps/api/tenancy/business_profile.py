"""The business profile: what a client's agents know about the business (D-695).

One profile per client, read by every agent. This module is the READ side and the pure
rules — the shapes, the [T0 FACTS] lines compiled from a profile, and what is still
missing before an agent may go live. It imports nothing from `agents/` or `kb/`, so both
can import it; the write path and the fan-out to agents live in `profile_service.py`.

Hours are a map from weekday to `{"opens", "closes"}` or null, with `{"shut_from",
"opens_again"}` beside them on a day that shuts in between
(`agents/business_hours.day_sittings`). Null is CLOSED; an absent
day is NOT ANSWERED YET. The agent says "we are closed on Sunday" for the first and says
nothing about Sunday for the second.

Escalation contacts are rows (`business_contacts`), never prompt text: a mobile number in
a prompt is a number the agent can read out to whoever asks.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, StringConstraints, ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import verticals
from whyb_shared.verticals import FACT_LABEL_MAX, FactSlot

from apps.api.agents.handoff import india_handoff_number
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.schemas import Strict as _Strict
from apps.api.tenancy.models import PROFILE_STEPS

log = get_logger(__name__)

DAYS: Final = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_HHMM = r"^(?:[01]\d|2[0-3]):[0-5]\d$"

StepId = Literal[
    "hours", "branches", "services", "faqs", "staff", "booking", "contacts", "languages"
]
StepState = Literal["done", "skipped"]

#: Caps on each list. They bound the prompt, the screen and the request.
MAX_BRANCHES: Final = 20
MAX_SERVICES: Final = 100
MAX_FAQS: Final = 50
MAX_STAFF: Final = 50
MAX_CONTACTS: Final = 10
MAX_LANGUAGES: Final = 6
MAX_FACTS: Final = 30
#: One common question and its answer.
FAQ_QUESTION_MAX: Final = 300
FAQ_ANSWER_MAX: Final = 1000
#: One business fact: its name and what the agent says.
FACT_VALUE_MAX: Final = 1000


class DayHours(_Strict):
    """One day of the week. `closed` is explicit: "closed on Sunday" and "Sunday not
    answered yet" are different answers, and a day that is not closed needs both times.
    `opens` and `closes` are the first opening and the last closing; a day open twice also
    gives when it shuts in between and when it opens again."""

    day: Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    opens: str | None = Field(default=None, pattern=_HHMM)
    closes: str | None = Field(default=None, pattern=_HHMM)
    closed: bool = False
    shut_from: str | None = Field(default=None, pattern=_HHMM)
    opens_again: str | None = Field(default=None, pattern=_HHMM)


def openings_problem(
    opens: str, closes: str, shut_from: str | None, opens_again: str | None
) -> str | None:
    """What is wrong with a day's second opening, or None. "HH:MM" compares as time does; a
    last closing at or before the first opening is past midnight."""
    if not shut_from and not opens_again:
        return None
    if not (shut_from and opens_again):
        return "Give both times of the second opening, or remove it."
    if not opens < shut_from < opens_again or opens < closes <= opens_again:
        return "The two openings overlap. The second starts after the first has closed."
    return None


#: What callers are told is never spaces alone: a blank one counted as answered, so an agent
#: could go live saying "Address (Main): ".
Said80 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Said120 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class Branch(_Strict):
    label: Said80
    address: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]


class ServiceItem(_Strict):
    """`price_inr` is a digit STRING (hard rule 7): the price read aloud must be exactly
    what the client typed, which a float cannot promise. Optional, because "ask at
    reception" is a real answer."""

    name: Said120
    price_inr: str | None = Field(default=None, max_length=20, pattern=r"^[0-9]+(\.[0-9]{1,2})?$")
    notes: str | None = Field(default=None, max_length=200)


class Faq(_Strict):
    question: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=FAQ_QUESTION_MAX)
    ]
    answer: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=FAQ_ANSWER_MAX)
    ]


class StaffMember(_Strict):
    """`pronunciation` is how the agent should SAY the name (PROMPT-GUIDE §3): a
    mispronounced name is the first thing a caller notices."""

    name: Said120
    pronunciation: str | None = Field(default=None, max_length=120)
    role: str | None = Field(default=None, max_length=80)


class BusinessFact(_Strict):
    """One fact the agents tell callers that the common sections do not hold: delivery
    areas, batch timings, an app link. `slot` is the business type's fact it answers
    (`whyb_shared.verticals.FactSlot.key`), so the form keeps it beside that slot's
    hint; None for a fact the owner named themselves. The label is stored with the value,
    so a fact keeps its name when the business type changes."""

    slot: str | None = Field(default=None, pattern=r"^[a-z][a-z0-9_]{0,39}$")
    label: str = Field(min_length=1, max_length=FACT_LABEL_MAX)
    value: str = Field(min_length=1, max_length=FACT_VALUE_MAX)


class BusinessContactIn(_Strict):
    """One escalation contact as the client writes it. `id` keeps an existing contact
    (and its place in every agent's handover list); omit it to add a new one."""

    id: UUID | None = None
    #: Trimmed before it is measured: the table refuses a label of spaces.
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    phone_e164: Annotated[
        str, Field(pattern=r"^\+[1-9][0-9]{7,18}$"), AfterValidator(india_handoff_number)
    ]
    note: str | None = Field(default=None, max_length=200)


class BusinessContactOut(_Strict):
    id: UUID
    label: str
    phone_e164: str
    note: str | None


@dataclass(frozen=True, slots=True)
class Contact:
    id: UUID
    position: int
    label: str
    phone_e164: str
    note: str | None


@dataclass(frozen=True, slots=True)
class Profile:
    """The stored profile, parsed. An absent row is an empty profile, never an error."""

    tenant_id: UUID
    hours: dict[str, dict[str, str] | None] = field(default_factory=dict)
    branches: list[Branch] = field(default_factory=list)
    services: list[ServiceItem] = field(default_factory=list)
    faqs: list[Faq] = field(default_factory=list)
    staff: list[StaffMember] = field(default_factory=list)
    booking_rules: str | None = None
    facts: list[BusinessFact] = field(default_factory=list)
    languages: list[str] = field(default_factory=list)
    contacts: list[Contact] = field(default_factory=list)
    setup_steps: dict[str, str] = field(default_factory=dict)
    setup_started_at: datetime | None = None
    setup_dismissed_at: datetime | None = None
    merge_notes: list[Any] = field(default_factory=list)
    updated_at: datetime | None = None
    exists: bool = False


# ------------------------------------------------------------------------- reading


_PROFILE_SQL: Final = (
    "SELECT hours, branches, services, faqs, staff, booking_rules, languages, setup_steps, "
    "setup_started_at, setup_dismissed_at, merge_notes, updated_at, facts "
    "FROM business_profiles WHERE tenant_id = :tid"
)
_CONTACTS_SQL: Final = (
    "SELECT id, position, label, phone_e164, note FROM business_contacts "
    "WHERE tenant_id = :tid ORDER BY position, id"
)


def _parsed(model: type[BaseModel], rows: Any, *, tenant_id: UUID, name: str) -> list[Any]:
    """Each stored item through its model; an item that no longer parses is skipped and
    logged (by id and field name only) rather than failing the whole read."""
    out: list[Any] = []
    for row in rows if isinstance(rows, list) else []:
        try:
            out.append(model.model_validate(row))
        except ValidationError:
            log.warning(
                "business_profile_item_unreadable",
                extra={"tenant_id": str(tenant_id), "field": name},
            )
    return out


def _hours(raw: Any) -> dict[str, dict[str, str] | None]:
    hours: dict[str, dict[str, str] | None] = {}
    if not isinstance(raw, dict):
        return hours
    for day in DAYS:
        if day not in raw:
            continue
        value = raw[day]
        if value is None:
            hours[day] = None
        elif (
            isinstance(value, dict)
            and isinstance(value.get("opens"), str)
            and isinstance(value.get("closes"), str)
        ):
            kept = {"opens": value["opens"], "closes": value["closes"]}
            shut_from, opens_again = value.get("shut_from"), value.get("opens_again")
            if isinstance(shut_from, str) and isinstance(opens_again, str):
                kept |= {"shut_from": shut_from, "opens_again": opens_again}
            hours[day] = kept
    return hours


def hours_map(rows: Sequence[DayHours]) -> dict[str, dict[str, str] | None]:
    """The week as it is stored, from the days as they are sent."""
    by_day = {row.day: row for row in rows}
    out: dict[str, dict[str, str] | None] = {}
    for day in DAYS:
        row = by_day.get(day)
        if row is None:
            continue
        if row.closed:
            out[day] = None
            continue
        window = {"opens": str(row.opens), "closes": str(row.closes)}
        if row.shut_from and row.opens_again:
            window |= {"shut_from": row.shut_from, "opens_again": row.opens_again}
        out[day] = window
    return out


def hours_rows(hours: Mapping[str, Mapping[str, str] | None]) -> list[DayHours]:
    """`hours_map` the other way: the stored week as the days a client reads and sends."""
    return [
        DayHours(day=day, closed=True)
        if (window := hours[day]) is None
        else DayHours(
            day=day,
            opens=window["opens"],
            closes=window["closes"],
            shut_from=window.get("shut_from"),
            opens_again=window.get("opens_again"),
        )
        for day in DAYS
        if day in hours
    ]


async def load_profile(session: AsyncSession, *, tenant_id: UUID) -> Profile:
    """The tenant's profile under the caller's tenant session. RLS scopes both reads;
    `tenant_id` is restated as a narrowing, never as the isolation."""
    row = (await session.execute(text(_PROFILE_SQL), {"tid": tenant_id})).first()
    contacts = [
        Contact(id=r[0], position=int(r[1]), label=str(r[2]), phone_e164=str(r[3]), note=r[4])
        for r in (await session.execute(text(_CONTACTS_SQL), {"tid": tenant_id})).all()
    ]
    if row is None:
        return Profile(tenant_id=tenant_id, contacts=contacts)
    return Profile(
        tenant_id=tenant_id,
        hours=_hours(row[0]),
        branches=_parsed(Branch, row[1], tenant_id=tenant_id, name="branches"),
        services=_parsed(ServiceItem, row[2], tenant_id=tenant_id, name="services"),
        faqs=_parsed(Faq, row[3], tenant_id=tenant_id, name="faqs"),
        staff=_parsed(StaffMember, row[4], tenant_id=tenant_id, name="staff"),
        booking_rules=row[5],
        facts=_parsed(BusinessFact, row[12], tenant_id=tenant_id, name="facts"),
        languages=list(row[6] or []),
        contacts=contacts,
        setup_steps={k: v for k, v in (row[7] or {}).items() if k in PROFILE_STEPS},
        setup_started_at=row[8],
        setup_dismissed_at=row[9],
        merge_notes=list(row[10] or []),
        updated_at=row[11],
        exists=True,
    )


# ----------------------------------------------------------------- the compiled facts


def _open_words(hours: Mapping[str, str]) -> str:
    """One day's hours. "23:59" is how an hours box says the end of the day
    (`agents/business_hours.UNTIL_MIDNIGHT`), so an agent must not say "closes at 11:59"."""
    first, again = _gap(hours) or (None, None)
    closes = "midnight" if hours["closes"] == "23:59" else hours["closes"]
    if first is not None:
        return f"{hours['opens']}-{first} and {again}-{closes}"
    if closes == "midnight" and hours["opens"] == "00:00":
        return "open 24 hours"
    return f"{hours['opens']}-{closes}"


def _gap(hours: Mapping[str, str] | None) -> tuple[str, str] | None:
    """When a day open twice shuts in between, and when it opens again."""
    if not hours or not hours.get("shut_from") or not hours.get("opens_again"):
        return None
    return hours["shut_from"], hours["opens_again"]


#: Beside the hours an agent is given, so a caller at 3 pm is told the shop is shut until 5.
CLOSED_BETWEEN: Final = "Closed between the two openings of a day."


def hours_line(hours: Mapping[str, Mapping[str, str] | None]) -> str | None:
    if not hours:
        return None
    parts = [
        f"{day} {_open_words(h)}" if (h := hours[day]) else f"{day} closed"
        for day in DAYS
        if day in hours
    ]
    return "Hours: " + "; ".join(parts)


@dataclass(frozen=True, slots=True)
class FactWords:
    """How this business names what it offers, for its [T0 FACTS] lines.

    `offer_label` is its own word for one thing it offers ("Service", "Plan", "Feature",
    `profile_wording.ProfileWording.offer_label`). `quotes_prices=False` drops the price
    clause: "price on request" told a free app's agent that its features had a price.
    `on_request=False` drops only that sentence, so a price the owner gave is still said."""

    offer_label: str = "Service"
    quotes_prices: bool = True
    on_request: bool = True


#: The business's first language (`business_profiles.languages`, primaries first), for a read
#: that has a call `c` but no agent language: the platform's default is the last resort,
#: never the first. A correlated subquery so it rides in the read that needs it.
BUSINESS_LANGUAGE_SQL: Final = (
    "(SELECT bp.languages[1] FROM business_profiles bp WHERE bp.tenant_id = c.tenant_id)"
)


def fact_lines(profile: Profile, words: FactWords | None = None) -> list[str]:
    """The business half of [T0 FACTS], header excluded, in PROMPT-GUIDE §2's order:
    hours, address, services and prices, FAQs, staff, booking rules; then the business's
    own facts, each under its own name.

    Deterministic, so an unchanged profile compiles to the same bytes and the recompile
    mints nothing. No contacts and no languages: neither is something the agent says, and
    contact numbers must never reach a prompt.
    """
    words = words or FactWords()
    offer = _one_line(words.offer_label).lstrip("[") or "Service"
    lines: list[str] = []
    hours = hours_line(profile.hours)
    if hours:
        twice = any(_gap(day) for day in profile.hours.values())
        lines.append(f"{hours}. {CLOSED_BETWEEN}" if twice else hours)
    for branch in profile.branches:
        lines.append(f"Address ({_one_line(branch.label)}): {_one_line(branch.address)}")
    for item in profile.services:
        if not words.quotes_prices:
            price = ""
        else:
            unpriced = " — price on request" if words.on_request else ""
            price = f" — ₹{item.price_inr}" if item.price_inr else unpriced
        notes = f" ({_one_line(item.notes)})" if item.notes else ""
        lines.append(f"{offer}: {_one_line(item.name)}{price}{notes}")
    for faq in profile.faqs:
        lines.append(f"FAQ: {_one_line(faq.question)} — {_one_line(faq.answer)}")
    for person in profile.staff:
        said = f" (said: {_one_line(person.pronunciation)})" if person.pronunciation else ""
        role = f", {_one_line(person.role)}" if person.role else ""
        lines.append(f"Staff: {_one_line(person.name)}{said}{role}")
    if profile.booking_rules and profile.booking_rules.strip():
        lines.append(f"Booking: {_one_line(profile.booking_rules)}")
    for fact in profile.facts:
        label = _one_line(fact.label).lstrip("[") or "Fact"
        lines.append(f"{label}: {_one_line(fact.value)}")
    return lines


def _one_line(value: str) -> str:
    """One line of single spaces. A newline in client text could start a line with `[`,
    which ends the [T0 FACTS] section for every splicer."""
    return " ".join(value.split())


async def fact_words(session: AsyncSession, *, tenant_id: UUID) -> FactWords:
    """This business's `FactWords`: its drafted offer word, no prices when its capability
    profile says it quotes none, and nothing said of a missing price when its wording has no
    price column. That column still shows a price already on file (`showsPrice` on the screen),
    so an agent says it too. A business with neither judged reads as before ("Service", prices
    shown)."""
    from apps.api.tenancy.business_copy import capabilities_for
    from apps.api.tenancy.profile_wording import stored_wording

    wording = await stored_wording(session, tenant_id=tenant_id)
    caps = await capabilities_for(session, tenant_id)
    return FactWords(
        offer_label=wording.offer_label,
        quotes_prices=caps.quotes_prices.applies is not False,
        on_request=not wording.drafted or wording.price_label is not None,
    )


async def fact_slots(session: AsyncSession, *, tenant_id: UUID) -> tuple[FactSlot, ...]:
    """The facts this business's type asks its owner for (`verticals.json`); an account with
    no type, or one the file no longer has, gets `custom`'s."""
    vertical = (
        await session.execute(
            text("SELECT vertical_template FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        )
    ).scalar_one_or_none()
    return verticals.of(None if vertical is None else str(vertical)).facts


async def profile_fact_lines(session: AsyncSession, *, tenant_id: UUID) -> list[str]:
    return fact_lines(
        await load_profile(session, tenant_id=tenant_id),
        await fact_words(session, tenant_id=tenant_id),
    )


# ------------------------------------------------------------- what an agent needs


#: What must exist before an agent of this client can go live, as stable codes, each
#: with the setup step that fixes it. Every one names something downstream that cannot
#: work without it:
#:
#: * hours: the after-hours branch and the handover rota are judged against them;
#: * an address: "where are you?" is the second question every caller asks;
#: * what it offers: "what do you have?" is the most-asked question, price or no price;
#: * an escalation contact: a handover has nowhere to go without one, so it is asked only
#:   of an agent that hands calls over or answers calls (founder, 20 Oct 2026, D-838); an
#:   outbound agent with hand-over off never puts a caller through to anyone.
#:
#: FAQs, staff, booking rules and languages are not blockers: a one-person shop with none
#: of them is a real client.
BLOCKER_STEPS: Final[dict[str, StepId]] = {
    "business_hours_missing": "hours",
    "branch_missing": "branches",
    "service_missing": "services",
    "escalation_contact_missing": "contacts",
}


def required_steps(*, needs_contact: bool, needs_address: bool = True) -> list[StepId]:
    """The setup steps that must be answered before an agent takes calls, in wizard order."""
    return [
        step
        for code, step in BLOCKER_STEPS.items()
        if (needs_contact or code != "escalation_contact_missing")
        and (needs_address or code != "branch_missing")
    ]


def go_live_blockers(
    profile: Profile, *, needs_contact: bool = True, needs_address: bool = True
) -> list[str]:
    """`needs_address=False` for a business judged to have no place callers come to
    (`account_needs_address`): an app's helpline has no address to read out, and asking for
    one kept it off the phone."""
    blockers: list[str] = []
    if not profile.hours:
        blockers.append("business_hours_missing")
    if needs_address and not profile.branches:
        blockers.append("branch_missing")
    if not profile.services:
        blockers.append("service_missing")
    if needs_contact and not profile.contacts:
        blockers.append("escalation_contact_missing")
    return blockers


async def account_needs_contact(session: AsyncSession) -> bool:
    """Does any of this account's agents need someone to hand a call to: one that answers
    calls, or one with hand-over switched on? For the account-wide reads (the setup
    wizard, onboarding); a publish asks it of the one agent going live."""
    return bool(
        (
            await session.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM agents WHERE deleted_at IS NULL "
                    "AND status <> 'archived' "
                    "AND (handoff_enabled OR direction IN ('inbound', 'both')))"
                )
            )
        ).scalar()
    )


async def account_needs_address(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Whether this business must give an address before going live: always, unless its
    capability profile judged that callers come to no place of its (`has_premises` False).
    Not yet judged keeps the address required."""
    from apps.api.tenancy.business_copy import capabilities_for

    return (await capabilities_for(session, tenant_id)).has_premises.applies is not False


async def account_go_live_blockers(session: AsyncSession, *, tenant_id: UUID) -> list[str]:
    """`go_live_blockers` for the account as a whole (see `account_needs_contact`)."""
    return go_live_blockers(
        await load_profile(session, tenant_id=tenant_id),
        needs_contact=await account_needs_contact(session),
        needs_address=await account_needs_address(session, tenant_id=tenant_id),
    )


#: What each blocker means to the client, in their words.
BLOCKER_COPY: Final[dict[str, str]] = {
    "business_hours_missing": "Add your opening hours.",
    "branch_missing": "Add your address.",
    "service_missing": "Add at least one thing you offer.",
    "escalation_contact_missing": "Add someone your agent can put a caller through to.",
}


async def assert_ready_to_go_live(
    session: AsyncSession, *, tenant_id: UUID, needs_contact: bool = True
) -> None:
    """Refuse to put an agent on the phone while the business profile lacks what it needs.
    Called when an agent goes LIVE, never on a re-publish of one already live: a client
    editing their profile must not knock a working agent off the phone. `needs_contact` is
    whether THIS agent answers calls or hands them over.

    Each missing item comes back as a field (`setup.<step>`), so the screen can link
    straight to the setup step that fixes it.
    """
    blockers = go_live_blockers(
        await load_profile(session, tenant_id=tenant_id),
        needs_contact=needs_contact,
        needs_address=await account_needs_address(session, tenant_id=tenant_id),
    )
    if not blockers:
        return
    raise ProblemError(
        kind="business_rule",
        code="business_profile_incomplete",
        title="Finish your business profile first",
        detail="Your agent needs a few facts about your business before it can take calls: "
        + " ".join(BLOCKER_COPY[code] for code in blockers),
        status=409,
        remediation="Open Business details, answer these questions, then try again.",
        fields=[
            {"field": f"setup.{BLOCKER_STEPS[code]}", "rule": code, "message": BLOCKER_COPY[code]}
            for code in blockers
        ],
    )


def step_state(profile: Profile, step: str) -> Literal["done", "skipped", "todo"]:
    value = profile.setup_steps.get(step)
    if value == "done":
        return "done"
    if value == "skipped":
        return "skipped"
    return "todo"


def setup_complete(profile: Profile) -> bool:
    """Every step answered or skipped."""
    return all(step_state(profile, step) != "todo" for step in PROFILE_STEPS)


__all__ = [
    "BLOCKER_COPY",
    "BLOCKER_STEPS",
    "BUSINESS_LANGUAGE_SQL",
    "DAYS",
    "FACT_LABEL_MAX",
    "FACT_VALUE_MAX",
    "FAQ_ANSWER_MAX",
    "FAQ_QUESTION_MAX",
    "MAX_BRANCHES",
    "MAX_CONTACTS",
    "MAX_FACTS",
    "MAX_FAQS",
    "MAX_LANGUAGES",
    "MAX_SERVICES",
    "MAX_STAFF",
    "Branch",
    "BusinessContactIn",
    "BusinessContactOut",
    "BusinessFact",
    "Contact",
    "DayHours",
    "FactWords",
    "Faq",
    "Profile",
    "ServiceItem",
    "StaffMember",
    "StepId",
    "StepState",
    "account_go_live_blockers",
    "account_needs_address",
    "account_needs_contact",
    "assert_ready_to_go_live",
    "fact_lines",
    "fact_slots",
    "fact_words",
    "go_live_blockers",
    "hours_line",
    "hours_map",
    "hours_rows",
    "load_profile",
    "openings_problem",
    "profile_fact_lines",
    "required_steps",
    "setup_complete",
    "step_state",
]
