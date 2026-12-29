"""Find, for the client console (W7.4): people, their calls and the screens, from one box.

People are leads matched by name, by the last digits of their number (a suffix, the way
`db.like.phone_suffix_pattern` matches the Leads search), and, for a name written in Telugu
or Hindi script, by a Latin spelling of it. Erased and retention-expired leads carry
`deleted_at` and are never matched; RLS scopes every read to the account. A number is answered
with its last four digits only, and nothing here logs the term (hard rule 6).

TELUGU TYPED IN ENGLISH LETTERS. No transliteration library is installed (see
`admin.service.slug_from_name`), and a full romanisation is not needed to FIND a name: both
spellings are reduced to a consonant skeleton and compared. Vowels are where romanisations
disagree ("Sreenivas", "Srinivas", "Shrinivaas" all read శ్రీనివాస్), so they are dropped;
aspiration is dropped (`h`, ఖ = క); the sibilants శ ష స are one `s`; retroflex and dental
pairs fold together (ట త, డ ద, ణ న, ళ ల); `y` is dropped, because "Naidu" spells నాయుడు's
య as a vowel; an anusvara is `n`, and `m` before `p`/`b` in one word is `n` on both sides ("Sampath"
for సంపత్). A Hindi name is read the same way: its letters are the same sounds in
another script. The Indic half runs in SQL as one `translate()` plus a few passes over the
name, so the match happens in the database under RLS and its LIMIT; the Latin half is
`latin_skeleton` below, and `tests/lead_notes_test.py` pins that the two agree on real names.
The Leads search matches the same way (`crm/service._lead_scope`), so the box and the table
find the same people.

The rejected alternative was matching in Python over every lead: an account's whole list
read into memory for every keystroke, which is the unbounded read `check_list_bounds` exists
to stop.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any, Final, cast
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.extraction import OutcomeTag, ascii_digits

from apps.api.copilot.screens import CLIENT_SCREENS, Screen, called, spoken
from apps.api.core.rbac import ROLE_PERMISSIONS
from apps.api.crm.note_language import shown_note
from apps.api.crm.outcomes import normalise as normalise_outcome
from apps.api.crm.schemas import LeadStatus
from apps.api.db.like import contains_pattern, escape_like
from apps.api.tenancy.own_words import OwnWords

#: Each Telugu letter and the skeleton letter it reads as. Every other Telugu character
#: (vowels, vowel signs, the virama, the visarga, length marks, digits) is deleted.
_TELUGU_TO_LATIN: Final[dict[str, str]] = {
    "క": "k", "ఖ": "k", "గ": "g", "ఘ": "g", "ఙ": "n",
    "చ": "c", "ఛ": "c", "జ": "j", "ఝ": "j", "ఞ": "n",
    "ట": "t", "ఠ": "t", "డ": "d", "ఢ": "d", "ణ": "n",
    "త": "t", "థ": "t", "ద": "d", "ధ": "d", "న": "n",
    "ప": "p", "ఫ": "p", "బ": "b", "భ": "b", "మ": "m",
    "ర": "r", "ఱ": "r", "ల": "l", "ళ": "l", "ఴ": "l", "వ": "v",
    "శ": "s", "ష": "s", "స": "s",
    "\u0c01": "n", "\u0c02": "n",  # candrabindu, anusvara
    "ఋ": "r", "ౠ": "r", "ృ": "r", "ౄ": "r",
    "ఌ": "l", "ౡ": "l", "ౢ": "l", "ౣ": "l",
}  # fmt: skip
#: The same for Devanagari. A nukta is deleted, so ज़ typed as two characters reads as ज.
_HINDI_TO_LATIN: Final[dict[str, str]] = {
    "क": "k", "ख": "k", "ग": "g", "घ": "g", "ङ": "n",
    "च": "c", "छ": "c", "ज": "j", "झ": "j", "ञ": "n",
    "ट": "t", "ठ": "t", "ड": "d", "ढ": "d", "ण": "n",
    "त": "t", "थ": "t", "द": "d", "ध": "d", "न": "n", "\u0929": "n",
    "प": "p", "फ": "p", "ब": "b", "भ": "b", "म": "m",
    "र": "r", "\u0931": "r", "ल": "l", "ळ": "l", "\u0934": "l", "व": "v",
    "श": "s", "ष": "s", "स": "s",
    "\u0901": "n", "\u0902": "n",  # candrabindu, anusvara
    "ऋ": "r", "ॠ": "r", "ृ": "r", "ॄ": "r", "ऌ": "l", "ॡ": "l", "ॢ": "l", "ॣ": "l",
    "\u0958": "k", "\u0959": "k", "\u095a": "g", "\u095b": "j", "\u095c": "d",
    "\u095d": "d", "\u095e": "p",
}  # fmt: skip
_TO_LATIN: Final = _TELUGU_TO_LATIN | _HINDI_TO_LATIN
_BLOCKS: Final = (*range(0x0C00, 0x0C80), *range(0x0900, 0x0980))
_DELETED: Final = "".join(chr(cp) for cp in _BLOCKS if chr(cp) not in _TO_LATIN)
#: `translate(name, FROM, TO)`: the mapped letters first, then the deleted ones, which have
#: no counterpart in TO and are therefore removed (postgresql.org/docs/16/functions-string).
TRANSLATE_FROM: Final = "".join(_TO_LATIN) + _DELETED
TRANSLATE_TO: Final = "".join(_TO_LATIN.values())

#: The letters a skeleton is made of.
_SKELETON_KEEP: Final = "bcdgjklmnprstv"

#: The name's skeleton, in SQL. Mirrors `_skeleton` below step for step.
NAME_SKELETON_SQL: Final = (
    "regexp_replace(replace(regexp_replace(regexp_replace("
    "lower(translate(l.name, :indic_from, :indic_to)), "
    f"'[^{_SKELETON_KEEP} ]', '', 'g'), "
    r"'m([pb])', 'n\1', 'g'), ' ', ''), "
    r"'(.)\1+', '\1', 'g')"
)

_LATIN_ONLY: Final = re.compile(r"\A[a-z\s.'\-]+\Z")
_INDIC_SQL: Final = "l.name ~ '[\u0900-\u097f\u0c00-\u0c7f]'"

#: Fewer letters than this match too many names to be worth a skeleton search.
MIN_SKELETON_LETTERS: Final = 3
#: A number is matched on its last digits from this many on; one digit matches a tenth of
#: every list.
MIN_PHONE_DIGITS: Final = 4


def _skeleton(latin: str) -> str:
    # The spaces stay until the nasals are read: the "m" of "Lakshmi Prasad" is before
    # another word's "p", and is an "m".
    kept = re.sub(f"[^{_SKELETON_KEEP} ]", "", latin)
    nasal = re.sub(r"m([pb])", r"n\1", kept).replace(" ", "")
    return re.sub(r"(.)\1+", r"\1", nasal)


def latin_skeleton(term: str) -> str | None:
    """The skeleton of a name typed in English letters, or None when it is not one."""
    lowered = term.strip().lower()
    if not _LATIN_ONLY.match(lowered) or sum(ch.isalpha() for ch in lowered) < MIN_SKELETON_LETTERS:
        return None
    # Hindi writes the end of "Singh" with an "h" and no "g"; Telugu's "g" is still found, because
    # the skeleton is looked for inside the name's. A name's first "gy" or "gn" is one Indian
    # letter of a "j" and an "n" (Gyanesh, Gnaneswar).
    lowered = re.sub(r"\bg(?=[yn])", "jn", re.sub(r"ngh\b", "nh", lowered))
    spelled = (
        lowered.replace("ch", "C")
        .replace("c", "k")
        .replace("q", "k")
        .replace("x", "ks")
        .replace("z", "j")
        .replace("w", "v")
        .replace("f", "p")
        .replace("C", "c")
    )
    skeleton = _skeleton(spelled)
    return skeleton if len(skeleton) >= 2 else None


def spelled_like(term: str, params: dict[str, Any]) -> str | None:
    """The clause over `leads l` for a name in Telugu or Hindi script that `term`, typed in
    English letters, spells; its values go into `params`. None when `term` is no such name."""
    skeleton = latin_skeleton(term)
    if skeleton is None:
        return None
    # Typed no further than "ram", రాంబాబు is still to be found: its "m" was read as "n".
    pattern = f"{skeleton[:-1]}(m|n[pb])" if skeleton.endswith("m") else skeleton
    params.update(skeleton=pattern, indic_from=TRANSLATE_FROM, indic_to=TRANSLATE_TO)
    return f"({_INDIC_SQL} AND {NAME_SKELETON_SQL} ~ :skeleton)"


def indic_skeleton(name: str) -> str:
    """`NAME_SKELETON_SQL` in Python, for tests that compare the two halves."""
    table: dict[int, str | None] = {ord(ch): to for ch, to in _TO_LATIN.items()}
    table.update(dict.fromkeys(map(ord, _DELETED)))
    return _skeleton(name.translate(table).lower())


@dataclass(frozen=True, slots=True)
class FoundPerson:
    lead_id: UUID
    name: str | None
    phone_last4: str
    status: LeadStatus


@dataclass(frozen=True, slots=True)
class FoundCall:
    call_id: UUID
    lead_id: UUID
    name: str | None
    phone_last4: str
    direction: str
    at: datetime
    outcome_tag: OutcomeTag | None
    business_outcome_label: str | None
    headline: str | None


async def find_people(session: AsyncSession, term: str, *, limit: int) -> list[FoundPerson]:
    """Leads matching `term` by name, last digits, or a Latin spelling of a Telugu or Hindi one."""
    clauses: list[str] = []
    params: dict[str, Any] = {"limit": limit, "prefix": f"{escape_like(term)}%"}
    stripped = term.strip()
    digits = ascii_digits(stripped)
    phone_shaped = bool(re.fullmatch(r"[\d\s()+.\-]+", stripped))
    if phone_shaped:
        if len(digits) < MIN_PHONE_DIGITS:
            return []
        clauses.append("l.phone_e164 LIKE :phone_suffix")
        params["phone_suffix"] = f"%{digits[-10:]}"
    else:
        clauses.append("l.name ILIKE :contains")
        params["contains"] = contains_pattern(stripped)
        spelled = spelled_like(stripped, params)
        if spelled is not None:
            clauses.append(spelled)
    rows = (
        await session.execute(
            text(
                "SELECT l.id, l.name, right(l.phone_e164, 4) AS last4, l.status FROM leads l "
                f"WHERE l.deleted_at IS NULL AND ({' OR '.join(clauses)}) "
                # A name that starts with what was typed first, then the freshest.
                "ORDER BY (l.name ILIKE :prefix) DESC NULLS LAST, l.updated_at DESC, l.id DESC "
                "LIMIT :limit"
            ),
            params,
        )
    ).all()
    return [
        FoundPerson(
            lead_id=row.id,
            name=(row.name or "").strip() or None,
            phone_last4=row.last4,
            status=cast(LeadStatus, row.status),
        )
        for row in rows
    ]


async def calls_of(session: AsyncSession, lead_ids: list[UUID], *, limit: int) -> list[FoundCall]:
    """The latest calls with the people found, newest first. Erased calls are left out."""
    if not lead_ids:
        return []
    rows = (
        await session.execute(
            text(
                "SELECT c.id, c.lead_id, l.name, right(l.phone_e164, 4) AS last4, c.direction, "
                "COALESCE(c.started_at, c.created_at) AS at, c.outcome_tag, "
                f"c.business_outcome_label, {shown_note('c', 'headline')} AS headline FROM calls c "
                "JOIN leads l ON l.id = c.lead_id "
                "WHERE c.lead_id = ANY(:ids) AND c.erased_subject_ref IS NULL "
                "AND l.deleted_at IS NULL "
                "ORDER BY COALESCE(c.started_at, c.created_at) DESC, c.id DESC LIMIT :limit"
            ),
            {"ids": lead_ids, "limit": limit},
        )
    ).all()
    return [
        FoundCall(
            call_id=row.id,
            lead_id=row.lead_id,
            name=(row.name or "").strip() or None,
            phone_last4=row.last4,
            direction=row.direction,
            at=row.at,
            outcome_tag=normalise_outcome(row.outcome_tag),
            business_outcome_label=row.business_outcome_label,
            headline=row.headline,
        )
        for row in rows
    ]


def _named(called: str, words: str) -> bool:
    """Whether a screen's name holds the words, together or each on its own: "close account" is
    "Close this account"."""
    heard = spoken(called)
    parts = heard.split()
    return words in heard or all(any(p.startswith(w) for p in parts) for w in words.split())


def find_screens(
    term: str,
    *,
    role: str | None,
    limit: int,
    own: OwnWords | None = None,
    granted: frozenset[str] = frozenset(),
) -> list[Screen]:
    """The console screens this role may open whose name or a client word for it matches.
    `own` is what the account calls its people and its bookings, as its menu does; `granted` is
    what its owner switched on for staff (`Principal.granted`)."""
    words = spoken(term)
    if not words:
        return []
    held = ROLE_PERMISSIONS.get(role or "", frozenset()) | granted
    open_to_role = [s for s in CLIENT_SCREENS if s.permission is None or s.permission in held]
    shown = [replace(s, name=called(s.name, own)) for s in open_to_role]
    named = [s for s in shown if _named(s.name, words)]
    aliased = [
        s
        for s in shown
        if s not in named and any(_named(one, words) for one in (*s.aliases, *s.formerly))
    ]
    return [*named, *aliased][:limit]
