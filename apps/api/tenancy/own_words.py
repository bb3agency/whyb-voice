"""What a business calls its people and its bookings, everywhere the console, an email, a
download or Pip names them (D-1334): Patients and Appointments for one, Students and Demo
classes for another, Leads and Site visits for a third.

`words_for` is the one reader. The words come from two columns of `organizations`:

* `suggested_words`: written by the AI that judges the business (`workers/business_copy`), each
  word ONCE. A later run fills only what is still missing (`keep_suggested`), because a menu
  that renamed itself between two visits would leave its owner looking for the page.
* `own_words`: what the owner typed instead. Theirs always wins, and no run touches it.

There is no list of business types here or anywhere else. The only words this code knows are
the neutral ones a business reads until its own are known (`OwnWords()`).

An account judged before the words were asked for has the noun its copy already carries
(`GeneratedCopy.caller_noun`), so it reads its own word at once (`_from_earlier_copy`).

The words are held as they read INSIDE a sentence ("patient", "site visits", "OPD visit").
`capitalised` starts a heading or a button with one, and `with_article` says "a patient", "an
appointment".
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.draft_checks import carries_personal_data
from apps.api.db.session import session_tenant
from apps.api.tenancy.business_copy import (
    SALES_NOUN,
    GeneratedCopy,
    parse_stored,
    screen_text_problems,
)
from apps.api.tenancy.caller_words import CallerWords, all_support, plural

WordKey = Literal["person", "people", "booking", "bookings"]
WORD_KEYS: Final[tuple[WordKey, ...]] = get_args(WordKey)
#: The menu, the phone's bottom bar and a button all hold one of these.
OWN_WORD_MAX_CHARS: Final = 24

#: Letters of any script, with spaces and the marks a name may carry inside it. No digits: a
#: phone number is never what a business calls anybody.
_WORD: Final = re.compile(r"[^\W\d_](?:[^\W\d_]|[\u0900-\u0DFF\u200c\u200d]|[ '&/.-])*")


@dataclass(frozen=True, slots=True)
class OwnWords:
    """One business's words, as they read inside a sentence. `OwnWords()` is the business
    nothing is known about yet."""

    person: str = "person"
    people: str = "people"
    booking: str = "booking"
    bookings: str = "bookings"
    #: Whether somebody who came to their booking has reached this business's `won` stage: true
    #: where coming is the whole aim, false where they may still buy or join. None until
    #: judged, and then nobody is moved.
    arrived_is_won: bool | None = None
    #: The words the owner chose; the others are the suggested ones or the neutral ones.
    owner_set: frozenset[str] = field(default=frozenset(), compare=False)

    def person_count(self, n: int) -> str:
        """ "1 patient", "12 patients"."""
        return f"{n} {self.person if n == 1 else self.people}"

    def booking_count(self, n: int) -> str:
        return f"{n} {self.booking if n == 1 else self.bookings}"


def capitalised(word: str) -> str:
    """The word as a heading, a button or a sentence begins with it."""
    return word[:1].upper() + word[1:]


#: A vowel letter said as a consonant ("a user", "a one-day visit"), and the reverse.
_SAID_YOU: Final = re.compile(r"(?:uni(?!n|m)|us[aeiu]|ut[ei]|eu|one\b|once)", re.IGNORECASE)
_SILENT_H: Final = re.compile(r"(?:hour|heir|honou?r|honest)", re.IGNORECASE)
#: A word begun with letters said one by one ("NRI guest", "x-ray", "MBBS student"), and the
#: letters whose own names begin with a vowel. Longer capitals with a vowel ("NEET") are read as
#: a word, but "UPSC" is not.
_BY_LETTER: Final = re.compile(
    r"(?:[A-Z]{2,3}|[B-DF-HJ-NP-TV-Z]{4,}|U[A-Z]+)(?![A-Za-z])|[A-Za-z](?=-)"
)
_SAID_WITH_A_VOWEL: Final = frozenset("aefhilmnorsx")


def with_article(word: str) -> str:
    """ "a patient", "an appointment", "a user", "an X-ray"."""
    first = word[:1].lower()
    if _BY_LETTER.match(word):
        vowel = first in _SAID_WITH_A_VOWEL
    else:
        vowel = first in tuple("aeiou") and not _SAID_YOU.match(word)
        vowel = vowel or bool(_SILENT_H.match(word))
    return f"{'an' if vowel else 'a'} {word}"


def in_sentence(word: str) -> str:
    """The word as it reads inside a sentence: "Site Visit" is "site visit", while a word with
    a capital of its own ("OPD visit") keeps it."""
    return " ".join(part.lower() if part[1:] == part[1:].lower() else part for part in word.split())


def word_problem(word: str) -> str | None:
    """Why `word` cannot be a business's word, in the owner's terms; None when it can."""
    if len(word) > OWN_WORD_MAX_CHARS:
        return f"Keep it to {OWN_WORD_MAX_CHARS} letters."
    if carries_personal_data(word) or not _WORD.fullmatch(word):
        return "Use letters only, like the word you say every day."
    if screen_text_problems("word", word, clinic=True):
        return "Use a plain word for this."
    return None


def clean_words(raw: Any) -> dict[str, str]:
    """The four words as stored: known keys, one line each, only a word that passes
    `word_problem`."""
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, str] = {}
    for key in WORD_KEYS:
        value = raw.get(key)
        if isinstance(value, str) and (word := in_sentence(value)) and not word_problem(word):
            out[key] = word
    return out


# --- the reader -------------------------------------------------------------------------------


def _from_earlier_copy(copy: GeneratedCopy | None, *, support_only: bool) -> dict[str, str]:
    """The word for a person that an earlier copy already carries: the caller noun it wrote,
    or "lead" for a business judged to sell. A business that gives care may sell too, and still
    calls nobody a lead. Nothing once a run was asked for the words themselves."""
    if copy is None or copy.own_words is not None:
        return {}
    caps = copy.capabilities
    words = CallerWords(
        sells=caps.sells.applies if caps is not None else None,
        caller_noun=copy.caller_noun,
        all_support=support_only,
    )
    cares = caps is not None and caps.health_business.applies is True
    if words.sales_words and not (cares and copy.caller_noun):
        return {"person": words.lead, "people": words.leads}
    if copy.caller_noun is None:
        return {}
    return clean_words({"person": words.caller, "people": words.callers})


_READ: Final = (
    "SELECT o.suggested_words, o.own_words, "
    # The copy is a few kilobytes, and is read only while no word for a person is kept.
    "CASE WHEN o.suggested_words ->> 'people' IS NULL THEN bc.generated END "
    "FROM organizations o LEFT JOIN business_copies bc ON bc.tenant_id = o.id "
    "WHERE o.id = :tid"
)


def _over(words: OwnWords, given: Mapping[str, str]) -> OwnWords:
    return replace(
        words,
        person=given.get("person", words.person),
        people=given.get("people", words.people),
        booking=given.get("booking", words.booking),
        bookings=given.get("bookings", words.bookings),
    )


async def words_and_suggested(session: AsyncSession, tenant_id: UUID) -> tuple[OwnWords, OwnWords]:
    """The words in use, and the ones the account would read had its owner chosen none."""
    row = (await session.execute(text(_READ), {"tid": tenant_id})).first()
    if row is None:
        return OwnWords(), OwnWords()
    kept = clean_words(row[0])
    if "people" not in kept and (copy := parse_stored(row[2])) is not None:
        support_only = await all_support(session, tenant_id)
        kept = {**_from_earlier_copy(copy, support_only=support_only), **kept}
    judged = row[0].get("arrived_is_won") if isinstance(row[0], dict) else None
    suggested = replace(
        _over(OwnWords(), kept), arrived_is_won=judged if isinstance(judged, bool) else None
    )
    owner = clean_words(row[1])
    return replace(_over(suggested, owner), owner_set=frozenset(owner)), suggested


async def words_for(session: AsyncSession, tenant_id: UUID) -> OwnWords:
    """What this business calls its people and its bookings."""
    return (await words_and_suggested(session, tenant_id))[0]


async def words_here(session: AsyncSession) -> OwnWords:
    """The words of the account this session is scoped to."""
    return await words_for(session, await session_tenant(session))


#: The words of the account a Pip run answers for: what its screens are called there and what
#: it says of its people, for the sentences composed with no session at hand. Set once as the
#: run starts (`copilot/context.live_state_block`); neutral anywhere else.
IN_USE: ContextVar[OwnWords | None] = ContextVar("own_words_in_use", default=None)


def in_use() -> OwnWords:
    return IN_USE.get() or OwnWords()


# --- the writers ------------------------------------------------------------------------------


async def save_own_words(
    session: AsyncSession, *, tenant_id: UUID, words: Mapping[str, str | None]
) -> None:
    """The owner's words: each key sent replaces that word, and None or a blank puts the
    suggested one back. A key left out is untouched, so two people changing two words both
    keep theirs. The caller has checked each word (`word_problem`)."""
    typed = {key: in_sentence(value or "") for key, value in words.items() if key in WORD_KEYS}
    before = await words_for(session, tenant_id)
    await session.execute(
        text(
            "UPDATE organizations SET own_words = (own_words - CAST(:cleared AS text[])) "
            "|| CAST(:words AS jsonb), updated_at = now() WHERE id = :tid"
        ),
        {
            "tid": tenant_id,
            "cleared": [key for key, word in typed.items() if not word],
            "words": json.dumps({key: word for key, word in typed.items() if word}),
        },
    )
    await _carry(session, tenant_id=tenant_id, before=before)


async def _carry(session: AsyncSession, *, tenant_id: UUID, before: OwnWords) -> None:
    """Put a changed word where a name of ours holds the old one."""
    # Imported here: the follow-ups read this module's words.
    from apps.api.follow_ups.starters import rename_call_new

    after = await words_for(session, tenant_id)
    if after.people != before.people:
        await rename_call_new(session, before=before.people, after=after.people)


#: The two words for one thing are kept together, so "patients" never stands beside "member".
_PAIRS: Final[tuple[tuple[WordKey, WordKey], ...]] = (
    ("person", "people"),
    ("booking", "bookings"),
)


#: Whom the owner's description was read as calling when `suggested_words` were chosen, in the
#: reading's words. A mark that only said "chosen after a reading" was also set by an answer asked
#: for before it, and kept "Patients" in the menu of a company that sells to clinics.
_CHOSEN_FOR: Final = "chosen_for"


async def people_read(session: AsyncSession, tenant_id: UUID) -> str | None:
    """Whom this account's calls are to, where its description was read as calls to other
    businesses; None otherwise."""
    from apps.api.first_run.reading import stored_reading

    read = stored_reading(
        (
            await session.execute(
                text("SELECT reading FROM first_runs WHERE tenant_id = :tid"), {"tid": tenant_id}
            )
        ).scalar()
    )
    return None if read.calls_the_public else read.people or "other businesses"


async def keep_suggested(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    copy: GeneratedCopy,
    earlier: GeneratedCopy | None,
    knew_the_people: bool = True,
) -> bool:
    """Keep the words this run wrote, for good, where the account has none yet, in the caller's
    transaction. `earlier` is the copy being replaced: a word its owner has been reading from it
    is the one kept, unless it was "lead", which that copy inferred rather than chose.
    `knew_the_people`: this run was told whom the description says the calls are to, where that has
    been read; one asked for before the reading landed chose from the trade and settles nothing.
    Returns whether anything was added."""
    # Imported here: the CRM's package reads this one's words.
    from apps.api.crm.stage_labels import stages_to_keep

    row = (
        await session.execute(
            text(
                "SELECT suggested_words, lead_stage_labels FROM organizations "
                "WHERE id = :tid FOR NO KEY UPDATE"
            ),
            {"tid": tenant_id},
        )
    ).first()
    if row is None:
        return False
    stored: dict[str, Any] = dict(row[0])
    # An answer that left the words out has not judged them, and must not settle them.
    people = await people_read(session, tenant_id)
    read_since = (
        copy.own_words is not None
        and knew_the_people
        and people is not None
        and stored.get(_CHOSEN_FOR) != people
    )
    if read_since:
        # Chosen from the trade before anybody had read who is on its calls: a company selling to
        # clinics had "Patients" in its menu. Judged once more, and then kept for good.
        stored = {key: value for key, value in stored.items() if key not in WORD_KEYS}
    before = await words_for(session, tenant_id)
    support_only = await all_support(session, tenant_id)
    drafted = clean_words(copy.own_words.model_dump() if copy.own_words is not None else {})
    if drafted.get("person") == SALES_NOUN and support_only and copy.caller_noun:
        # Every agent helps customers, so nobody this account speaks to is a lead.
        drafted |= {"person": copy.caller_noun, "people": plural(copy.caller_noun)}
    read = None if read_since else _from_earlier_copy(earlier, support_only=support_only)
    if read and read["person"] not in (SALES_NOUN, drafted.get("person")):
        drafted |= read
    added: dict[str, Any] = {}
    for one, many in _PAIRS:
        if one not in stored and one in drafted and many in drafted:
            added |= {one: drafted[one], many: drafted[many]}
    if copy.stage_names is not None and (read_since or "stages" not in stored):
        stages = await stages_to_keep(session, drafted=copy.stage_names.model_dump(), owner=row[1])
        if stages:
            added["stages"] = stages
    if "arrived_is_won" not in stored and copy.arrived_is_won is not None:
        verdict = copy.arrived_is_won.applies
        if verdict is not None:
            added["arrived_is_won"] = verdict
    if read_since:
        added[_CHOSEN_FOR] = people
    if not added:
        return False
    await session.execute(
        text("UPDATE organizations SET suggested_words = CAST(:words AS jsonb) WHERE id = :tid"),
        {"tid": tenant_id, "words": json.dumps({**stored, **added})},
    )
    await _carry(session, tenant_id=tenant_id, before=before)
    return True


__all__ = [
    "IN_USE",
    "OWN_WORD_MAX_CHARS",
    "WORD_KEYS",
    "OwnWords",
    "WordKey",
    "capitalised",
    "clean_words",
    "in_sentence",
    "in_use",
    "keep_suggested",
    "people_read",
    "save_own_words",
    "with_article",
    "word_problem",
    "words_and_suggested",
    "words_for",
    "words_here",
]
