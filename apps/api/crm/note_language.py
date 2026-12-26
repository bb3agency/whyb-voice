"""The language an account reads what we write about its calls in (D-1221, founder, 26 Dec 2026).

English until the owner chooses another on Settings (`organizations.notes_language`). It covers
the summary, the headline, the next step, the goal's reason, the details a call captured and the
names of its key moments. It never changes a transcript, a quote kept as evidence, or anything
said or sent to a caller.

WHERE THE WORDS LIVE. The prose columns (`calls.summary`, `headline`, ...) stay English: every
check of what a call booked or reached (`workers/reading_truth`, `workers/step_truth`,
`callbacks/on_call`) and the agent's own "earlier calls" read English. Another language is kept
beside them in `calls.notes_local`, each text with the md5 of the English it says, so a note whose
English changed afterwards is shown in English rather than out of date (`shown_note`). A captured
detail is one value many places read, so it is stored in the account's language itself, with the
caller's own words in `data_said`.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable
from hashlib import md5
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.languages import find_language, get_language

from apps.api.agents.languages import client_language_tags
from apps.api.core.errors import ProblemError

ENGLISH: Final[str] = get_language("english_india").bcp47

NoteColumn = Literal["summary", "headline", "next_step", "goal_reason"]
NOTE_COLUMNS: Final[tuple[NoteColumn, ...]] = ("summary", "headline", "next_step", "goal_reason")
#: The key moments' names in `calls.notes_local`, keyed by the English one.
MOMENTS_KEY: Final = "moments"


def _account_language(call: str) -> str:
    """The language of the account a row aliased `call` belongs to."""
    return f"(SELECT nl.notes_language FROM organizations nl WHERE nl.id = {call}.tenant_id)"


def local_notes_sql(call: str) -> str:
    """`calls.notes_local` of the row aliased `call`, or NULL when it is not in the language the
    account reads now. An account on English reads no other row for it."""
    return (
        f"(CASE WHEN {call}.notes_local IS NOT NULL "
        f"AND {call}.notes_local->>'language' = {_account_language(call)} "
        f"THEN {call}.notes_local END)"
    )


def shown_note(call: str, column: NoteColumn) -> str:
    """The SQL for one prose note of the call aliased `call`, in the account's language when it
    has been written in it and still says what the English says."""
    held = f"{call}.notes_local->'{column}'"
    return (
        f"(CASE WHEN {call}.notes_local IS NOT NULL AND {held}->>'of' = md5({call}.{column}) "
        f"AND {call}.notes_local->>'language' = {_account_language(call)} "
        f"THEN {held}->>'text' ELSE {call}.{column} END)"
    )


def said_first(row: str) -> str:
    """The SQL for a lead's or a reading's details in the caller's own words where they gave
    them: for a message to the caller, and what an agent is told before ringing them."""
    return f"(COALESCE({row}.data, '{{}}'::jsonb) || COALESCE({row}.data_said, '{{}}'::jsonb))"


def in_callers_words(row: str, key: str, matches: str) -> str:
    """The SQL for a condition on one detail: true when `matches` (a template taking the value's
    SQL as `{value}`) holds for the value shown or for the caller's own words, so a filter typed
    in the call's language finds the same people after the value was put in English."""
    return (
        "("
        + " OR ".join(
            matches.format(value=f"({row}.{column} ->> {key})") for column in ("data", "data_said")
        )
        + ")"
    )


def callers_words(data: Any, said: Any) -> dict[str, Any]:
    """`said_first` for a row already read."""
    return {**(data if isinstance(data, dict) else {}), **(said if isinstance(said, dict) else {})}


def said_after(*, held: str, held_data: str, new: str, new_data: str, new_wins: bool) -> str:
    """The SQL for `data_said` after two sets of details are merged: a key's own words stay
    only with the side whose value stood. `held`/`new` are the `data_said` expressions."""
    winner, loser, winner_data = (new, held, new_data) if new_wins else (held, new, held_data)
    return (
        f"NULLIF((COALESCE({loser}, '{{}}'::jsonb) - ARRAY(SELECT jsonb_object_keys("
        f"COALESCE({winner_data}, '{{}}'::jsonb)))) || COALESCE({winner}, '{{}}'::jsonb), "
        "'{}'::jsonb)"
    )


async def read_language(session: AsyncSession, tenant_id: UUID) -> str:
    value = await session.scalar(
        text("SELECT notes_language FROM organizations WHERE id = :tid"), {"tid": tenant_id}
    )
    if value is None:
        raise ProblemError.not_found("Business")
    return str(value)


def offered(tenant_id: UUID, *, current: str) -> tuple[str, ...]:
    """The languages this account may choose, English first: what its agents may speak, and the
    one it is on, should that no longer be offered."""
    tags = client_language_tags(tenant_id)
    return tuple(dict.fromkeys([ENGLISH, *tags, current]))


def plain_name(tag: str) -> str:
    """The language without its locale: "English (India)" reads "English"."""
    language = find_language(tag)
    return language.english_name.split(" (")[0] if language is not None else tag


async def write_language(session: AsyncSession, tenant_id: UUID, *, language: str) -> bool:
    """Set the account's language of notes; True when it changed. Calls already saved follow in
    the hourly pass (`workers/call_translation`), newest first."""
    current = await read_language(session, tenant_id)
    if language not in offered(tenant_id, current=current):
        raise ProblemError(
            kind="validation",
            code="notes_language_not_offered",
            title="Choose one of the languages in the list",
            detail="That language is not one we write your notes in.",
            status=422,
        )
    if language == current:
        return False
    await session.execute(
        text("UPDATE organizations SET notes_language = :to, updated_at = now() WHERE id = :tid"),
        {"to": language, "tid": tenant_id},
    )
    return True


def shown_line(turn: str) -> str:
    """The SQL for one transcript line (aliased `turn`) quoted outside its transcript: in
    English for an account that reads English and once the line has it, else as it was said."""
    return (
        f"(CASE WHEN {turn}.text_en IS NOT NULL AND {_account_language(turn)} LIKE 'en%' "
        f"THEN btrim({turn}.text_en) ELSE btrim({turn}.text_redacted) END)"
    )


def asked_in(prompt: str, language: str, what: str) -> str:
    """An English prompt whose answer an owner reads, with `what` of it asked for in the
    account's language. Unchanged for an account that reads English."""
    if language == ENGLISH:
        return prompt
    row = find_language(language)
    name = plain_name(language)
    letters = f"{name} ({row.endonym})" if row is not None else name
    return (
        f"{prompt}\nThis owner reads {name}: write {what} in {letters}, in its own script, in "
        "everyday words. Everything else stays exactly as asked above."
    )


_QUOTES_SQL: Final = (
    "SELECT btrim(t.text_redacted) AS said, min(t.text_en) FROM transcript_turns t "
    "WHERE t.text_en IS NOT NULL AND btrim(t.text_redacted) = ANY(:quotes) AND t.call_id IN ("
    "  SELECT o.call_id FROM knowledge_gap_occurrences o "
    "  WHERE o.question_redacted = ANY(:quotes) OR o.answer_redacted = ANY(:quotes)) "
    "AND EXISTS (SELECT 1 FROM organizations nl WHERE nl.id = t.tenant_id "
    "            AND nl.notes_language = :english) "
    "GROUP BY 1"
)


async def quotes_shown(session: AsyncSession, quotes: Iterable[str | None]) -> dict[str, str]:
    """The English line for each quoted line that has one, for an account that reads English.

    A quote outside the transcript (Questions to answer, what the agent did not know) is stored
    as it was said, which is the evidence; it is shown as the line the call's own language pass
    wrote for that turn. Empty for an account on another language, whose reader gets the words
    as said, and for a line whose English has not arrived."""
    wanted: Collection[str] = {q.strip() for q in quotes if q and q.strip()}
    if not wanted:
        return {}
    rows = await session.execute(text(_QUOTES_SQL), {"quotes": list(wanted), "english": ENGLISH})
    return {str(r[0]): str(r[1]) for r in rows}


def quote(shown: dict[str, str], words: str | None) -> str | None:
    return shown.get(words.strip(), words) if words else words


def note_in(notes: Any, column: NoteColumn, english: str | None) -> str | None:
    """`shown_note` for a row already read, from `local_notes_sql`'s value; None when the
    English is what is shown."""
    held = notes.get(column) if isinstance(notes, dict) else None
    if not english or not isinstance(held, dict) or held.get("of") != digest(english):
        return None
    return str(held["text"]) if held.get("text") else None


def digest(english: str) -> str:
    """The database's `md5(column)`, which ties a note to the English it says. No secret."""
    return md5(english.encode(), usedforsecurity=False).hexdigest()


def moment_name(notes: Any, label: str) -> str:
    """A key moment's name in the account's language, from `local_notes_sql`'s value."""
    held = notes.get(MOMENTS_KEY) if isinstance(notes, dict) else None
    named = held.get(label) if isinstance(held, dict) else None
    return named if isinstance(named, str) and named else label


__all__ = [
    "ENGLISH",
    "MOMENTS_KEY",
    "NOTE_COLUMNS",
    "NoteColumn",
    "asked_in",
    "callers_words",
    "digest",
    "in_callers_words",
    "local_notes_sql",
    "moment_name",
    "note_in",
    "offered",
    "plain_name",
    "quote",
    "quotes_shown",
    "read_language",
    "said_after",
    "said_first",
    "shown_line",
    "shown_note",
    "write_language",
]
