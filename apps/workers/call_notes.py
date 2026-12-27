"""What we write about a call, put in the language its account reads (D-1221).

`organizations.notes_language` says which: English unless the owner chose another. Two halves.

THE FIRST READING. On an account that reads English the reading of a call that was not in
English gives each text detail twice: in the caller's own words, which every check of a value
against the call compares, and in English (`ExtractionOutput.in_english`). `in_english` below
swaps the English in at the end, so the lead, the alerts and `call.completed` carry it from the
start, with no second model call.

THE NOTES PASS (`settle_notes`). What the reading could not give: another language's notes, a
detail the reading left out, a call read before this release, a call of an account whose owner
has since chosen another language. One Sarvam request for an ordinary call, run by
`call_translation`'s job after the call's own language pass and by its hourly backfill, always at
our cost. None when the call was held in the account's language, or nothing is owed.

A note that would lose or change a number, or comes back in the wrong letters, is left as it was:
a wrong amount in a note an owner acts on is worse than one in the caller's words.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import SARVAM_DEFAULT_LLM
from whyb_shared.extraction import (
    ExtractionField,
    ExtractionOutput,
    ExtractionSchemaSpec,
    clip_headline,
    note_limit,
    noted_keys,
    spell_business_name,
)

from apps.api.agents.field_suggestions import queue_on_repeat
from apps.api.agents.languages import platform_default_language
from apps.api.billing.models import ASSIST_FEATURE_CALL_LANGUAGE
from apps.api.core import provider_health
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.crm.captured import captured_fields, holder_fields
from apps.api.crm.corrections import corrected_keys
from apps.api.crm.note_language import ENGLISH, MOMENTS_KEY, NOTE_COLUMNS, digest
from apps.api.db.session import tenant_session
from apps.api.tenancy.business_profile import BUSINESS_LANGUAGE_SQL
from apps.workers import call_language, chat
from apps.workers.caller_name import NAME_KEYS
from apps.workers.chat import TokenUsage
from apps.workers.extraction import SARVAM_CHAT_URL, _first_json_object
from apps.workers.redaction import redact

log = get_logger(__name__)

#: Characters of notes per request: an answer in an Indian script stays inside
#: `call_language.MAX_TOKENS`, and every note of an ordinary call fits one request.
CHARS_PER_REQUEST: Final = 2500

NotesState = Literal["current", "written", "partly", "failed", "no_try", "no_provider", "missing"]


# --- which words need another language, and which translations may stand --------------------


def speaks(texts: Sequence[str], *, call_tag: str, notes_tag: str) -> bool:
    """Whether the call's own words are already in the account's language of notes."""
    if notes_tag == ENGLISH:
        return call_language.is_english(call_tag) and not any(
            call_language.has_indic_script(t) for t in texts
        )
    return call_tag == notes_tag


def _in_language(words: str, *, tag: str) -> bool:
    if call_language.is_english(tag):
        return not call_language.has_indic_script(words) and not call_language.reads_as_romanised(
            words
        )
    return call_language.written_in(words, tag)


def may_stand(source: str, words: str, *, tag: str) -> bool:
    """Whether `words` can be shown for `source`: every number and masked number kept, and
    written in the language's own letters. A note handed back as it was stands: a product name
    or a size is the same in every language."""
    if call_language.unfaithful(source, words):
        return False
    as_it_was = not call_language.differs(source, words)
    if (
        as_it_was
        and not call_language.is_english(tag)
        and not call_language.has_indic_script(words)
    ):
        return True
    return _in_language(words, tag=tag)


def _has_words(value: str) -> bool:
    return any(char.isalpha() for char in value)


@dataclass(slots=True)
class Details:
    """A reading's details with their translations in place."""

    data: dict[str, Any]
    unlisted: dict[str, str]
    #: The caller's own words behind each value that is now a translation.
    said: dict[str, str] = field(default_factory=dict)
    #: The details still in the caller's words, for want of a translation that may stand.
    owed: set[str] = field(default_factory=set)


def _spoken(spec: ExtractionSchemaSpec, details: Details) -> dict[str, str]:
    """`{key: words}` for each note field that holds words."""
    out: dict[str, str] = {}
    for key in noted_keys(spec):
        noted = spec.field_by_key(key)
        held = (details.unlisted if noted and noted.type == "enum" else details.data).get(key)
        if isinstance(held, str) and _has_words(held):
            out[key] = held
    return out


def put_in(
    spec: ExtractionSchemaSpec,
    details: Details,
    words: Mapping[str, str],
    *,
    tag: str,
    checked: bool = False,
) -> Details:
    """`details` with each value replaced by its translation in `words` where that may stand.
    `checked` is for translations that already stood once (a stored reading, read back)."""
    out = Details(dict(details.data), dict(details.unlisted))
    for key, source in _spoken(spec, details).items():
        word = words.get(key)
        noted = spec.field_by_key(key)
        if (
            word is None
            or len(word) > note_limit(noted)
            or (not checked and not may_stand(source, word, tag=tag))
        ):
            out.owed.add(key)
        elif word != source:
            if noted is not None and noted.type == "enum":
                out.unlisted[key] = word
            else:
                out.data[key] = word
            out.said[key] = source
    return out


def in_english(
    extraction: ExtractionOutput,
    spec: ExtractionSchemaSpec,
    *,
    words: Mapping[str, str],
    ours: frozenset[str],
    fresh: bool,
    account: str,
    spoken_already: bool,
) -> ExtractionOutput:
    """The reading as it is stored: each detail in the account's language, with the caller's
    own words beside it in `said`.

    `words` are the translations that survived the checks, `ours` the keys whose value our own
    code wrote in English since the reading (a call-back slot, a script step), and
    `spoken_already` says the call was held in the account's language. A reading read back from
    the row (`fresh=False`) keeps the language its row says."""
    if not fresh and not words:
        return extraction
    details = put_in(
        spec,
        Details(extraction.data, extraction.unlisted),
        {k: v for k, v in words.items() if k not in ours},
        tag=ENGLISH,
        checked=not fresh,
    )
    # Another language's prose is still owed whatever the details are in (`settle_notes`).
    settled = account == ENGLISH and (spoken_already or not details.owed - ours)
    return extraction.model_copy(
        update={
            "data": details.data,
            "unlisted": details.unlisted,
            "said": details.said,
            "notes_language": account if fresh and settled else extraction.notes_language,
        }
    )


# --- the notes pass ------------------------------------------------------------------------


@dataclass(slots=True)
class NotesPass:
    words: dict[str, str] = field(default_factory=dict)
    usage: TokenUsage | None = None
    failed: bool = False
    #: The provider answered nobody: this try was no try.
    away: bool = False


def _prompt(notes: Sequence[tuple[str, str]], *, tag: str, business_name: str) -> str:
    name = call_language.language_name(tag).split(" (")[0]
    form = (
        "in short plain English: English words and English grammar, never an Indian language in "
        "Latin letters"
        if tag == ENGLISH
        else f"in natural everyday {name}, {call_language.script_words(name, tag)}, mixing in "
        "the English words people use when they speak it"
    )
    letters = "English letters" if tag == ENGLISH else f"{name} letters"
    rows = "\n".join(
        json.dumps({"k": key, "text": body}, ensure_ascii=False) for key, body in notes
    )
    return (
        f"These are notes about a phone call, for the business owner to read. Write each one "
        f"{form}.{call_language.name_line(business_name) if tag == ENGLISH else ''}\n"
        'Return ONLY a JSON object {"notes": [{"k": <the same k>, "text": "<the note>"}]} with '
        "one entry for every line below.\n"
        "- Same facts, nothing added and nothing left out. Keep it as short as it is.\n"
        "- Every number, amount, date and time keeps the same digits.\n"
        f"- Write the name of a person, a place or a product in {letters} as it sounds, never as "
        "what it means.\n"
        "- Keep every bracketed placeholder exactly as written.\n"
        "- A note that is already written that way comes back unchanged.\n"
        f"\nNotes (one JSON object per line):\n{rows}\n"
    )


def _requests(notes: Mapping[str, str]) -> list[list[tuple[str, str]]]:
    out: list[list[tuple[str, str]]] = []
    size = 0
    for key, body in notes.items():
        if not out or size + len(body) > CHARS_PER_REQUEST:
            out.append([])
            size = 0
        out[-1].append((key, body))
        size += len(body)
    return out


async def run_notes_pass(
    notes: Mapping[str, str], *, tag: str, api_key: str, business_name: str
) -> NotesPass:
    """`notes` (key to REDACTED text) written in the language `tag`. A note that may not stand
    is left out. Never raises on a provider failure: `failed` says some of it did not come."""
    done = NotesPass()
    leg = chat.ChatLeg(
        url=SARVAM_CHAT_URL, api_key=api_key, wire_model=SARVAM_DEFAULT_LLM, dialect="sarvam"
    )
    answered: list[TokenUsage | None] = []
    try:
        async with asyncio.timeout(call_language.LANGUAGE_PASS_BUDGET_S):
            for asked in _requests(notes):
                try:
                    outcome = await call_language.ask(
                        leg, _prompt(asked, tag=tag, business_name=business_name)
                    )
                except call_language.PROVIDER_ERRORS as exc:
                    log.warning("call_notes_pass_failed", extra={"error": type(exc).__name__})
                    done.failed = True
                    if provider_health.key_refused(exc):
                        done.away = True
                        await provider_health.note_key_refused("sarvam", exc)
                    elif not chat.refused_this_input(exc):
                        done.away = await provider_health.is_failing("extraction", "sarvam")
                    return done
                answered.append(outcome.usage)
                done.usage = chat.sum_usage(answered)
                sources = dict(asked)
                rows = _first_json_object(outcome.content).get("notes")
                for row in rows if isinstance(rows, list) else []:
                    if not isinstance(row, dict) or row.get("k") not in sources:
                        continue
                    key = str(row["k"])
                    words = " ".join(str(row.get("text") or "").split())
                    if words and may_stand(sources[key], words, tag=tag):
                        done.words[key] = words
    except TimeoutError:
        log.warning("call_notes_pass_over_budget", extra={"notes": len(notes)})
        done.failed = True
    done.failed = done.failed or len(done.words) < len(notes)
    return done


_READ_SQL: Final = (
    "SELECT o.notes_language AS target, o.name AS business, c.notes_language AS now_in, "
    "c.agent_id, c.lead_id, c.summary, c.headline, c.next_step, c.goal_reason, "
    "c.summary_local, c.summary_language, c.notes_local, "
    f"COALESCE(a.language_primary, {BUSINESS_LANGUAGE_SQL}) AS agent_language, "
    "x.data, x.unlisted, x.data_said, x.moments, x.schema_version, "
    "(c.erased_subject_ref IS NOT NULL OR EXISTS (SELECT 1 FROM tenant_erasure_requests r "
    " WHERE r.tenant_id = c.tenant_id)) AS erased "
    "FROM calls c JOIN organizations o ON o.id = c.tenant_id JOIN agents a ON a.id = c.agent_id "
    "LEFT JOIN call_extractions x ON x.call_id = c.id AND x.tenant_id = c.tenant_id "
    "WHERE c.id = :cid AND c.tenant_id = :tid"
)


def _object(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, dict) else {}


def _said_words(row: Any) -> Details:
    """The call's details in the caller's own words, whatever language they are shown in."""
    data, unlisted = _object(row.data), _object(row.unlisted)
    for key, words in _object(row.data_said).items():
        if key in unlisted:
            unlisted[key] = words
        elif key in data:
            data[key] = words
    return Details(data, unlisted)


async def _spec_of(session: AsyncSession, call_id: UUID, row: Any) -> ExtractionSchemaSpec:
    """The fields the call was read with, as its page lists them."""
    listed = await captured_fields(
        session,
        agent_id=row.agent_id,
        schema_version=row.schema_version,
        data=_object(row.data),
        unlisted=_object(row.unlisted),
        holder=(await holder_fields(session, [call_id])).get(call_id),
    )
    return ExtractionSchemaSpec(
        fields=[
            ExtractionField.model_construct(
                key=f.key, label=f.label, type=f.type, enum_values=None, reason="", required=False
            )
            for f in listed
        ]
    )


def _moment_names(moments: Any) -> list[str]:
    return list(
        dict.fromkeys(
            str(m["label_redacted"])
            for m in (moments if isinstance(moments, list) else [])
            if isinstance(m, dict) and m.get("label_redacted")
        )
    )


@dataclass(slots=True)
class _Owed:
    """What one call still needs written, as `{note key: redacted text}`, and what it has."""

    ask: dict[str, str] = field(default_factory=dict)
    #: `calls.notes_local` as far as it needs no model: what already stands, and the
    #: call-language summary of a call held in the account's language.
    local: dict[str, Any] = field(default_factory=dict)


def _owed_prose(row: Any) -> _Owed:
    """The prose notes, for an account that does not read English."""
    owed = _Owed()
    if row.target == ENGLISH:
        return owed
    held = (
        _object(row.notes_local) if _object(row.notes_local).get("language") == row.target else {}
    )
    owed.local = {"language": row.target, MOMENTS_KEY: {}}
    for column in NOTE_COLUMNS:
        english = getattr(row, column)
        if not english or not _has_words(english):
            continue
        of, before = digest(english), _object(held.get(column))
        if before.get("of") == of:
            owed.local[column] = before
        elif (
            column == "summary"
            and row.summary_language == row.target
            and call_language.written_in(row.summary_local or "", row.target)
        ):
            owed.local[column] = {"of": of, "text": row.summary_local}
        else:
            owed.ask[column] = redact(english).text
    named = _object(held.get(MOMENTS_KEY))
    for number, label in enumerate(_moment_names(row.moments)):
        if label in named:
            owed.local[MOMENTS_KEY][label] = named[label]
        else:
            owed.ask[f"{MOMENTS_KEY}.{number}"] = label
    return owed


async def settle_notes(tenant_id: UUID, call_id: UUID, *, source: str) -> NotesState:
    """Put everything we wrote about one call in the language its account reads now.

    `current` when it already was, or needed no model; `written` when all of it is now;
    `partly`/`failed` when some or none of it came (the backfill asks once more); `no_try` when
    the provider answered nobody, `no_provider` when this deployment has none. Never raises on
    a provider failure."""
    from apps.workers.call_translation import meter_language_pass

    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text(_READ_SQL), {"cid": call_id, "tid": tenant_id})).first()
        if row is None or row.erased:
            return "missing"
        turns = (
            await session.scalars(
                text(
                    "SELECT COALESCE(text_redacted, '') FROM transcript_turns "
                    "WHERE call_id = :cid AND tenant_id = :tid ORDER BY idx"
                ),
                {"cid": call_id, "tid": tenant_id},
            )
        ).all()
        spec = await _spec_of(session, call_id, row)
    spoken_in = call_language.call_language(
        turns, agent_language=str(row.agent_language or platform_default_language(tenant_id))
    )
    business_name = str(row.business or "")
    said = _said_words(row)
    owed = _owed_prose(row)
    details: dict[str, str] = {}
    if row.now_in != row.target and not speaks(turns, call_tag=spoken_in, notes_tag=row.target):
        details = _spoken(spec, said)
        # Nothing unmasked goes out: a detail with a number of somebody's in it stays as said.
        owed.ask |= {
            f"detail.{key}": words for key, words in details.items() if not redact(words).changed
        }
    done = NotesPass()
    if owed.ask:
        api_key = get_settings().sarvam_api_key
        if not api_key:
            log.warning("call_notes_no_provider", extra={"call_id": str(call_id)})
            return "no_provider"
        done = await run_notes_pass(
            owed.ask, tag=row.target, api_key=api_key, business_name=business_name
        )
    whole = len(done.words) == len(owed.ask)
    local = _with_prose(row, owed, done.words)
    shown = put_in(
        spec,
        said,
        {
            key: spell_business_name(done.words[f"detail.{key}"], business_name)
            if row.target == ENGLISH
            else done.words[f"detail.{key}"]
            for key in details
            if f"detail.{key}" in done.words
        },
        tag=row.target,
    )
    async with tenant_session(tenant_id) as session:
        if done.usage is not None:
            await meter_language_pass(
                session,
                tenant_id,
                call_id,
                done.usage,
                feature=ASSIST_FEATURE_CALL_LANGUAGE,
                source=source,
            )
        if not await _write(
            session, tenant_id, call_id, row=row, shown=shown, local=local, whole=whole
        ):
            return "missing"
    log.info(
        "call_notes_settled",
        extra={"call_id": str(call_id), "asked": len(owed.ask), "written": len(done.words)},
    )
    if whole:
        return "written" if owed.ask else "current"
    if done.away:
        return "no_try"
    return "partly" if done.words else "failed"


def _with_prose(row: Any, owed: _Owed, words: Mapping[str, str]) -> dict[str, Any]:
    local = owed.local
    if not local:
        return local
    for column in NOTE_COLUMNS:
        if column in words:
            shown = clip_headline(words[column]) if column == "headline" else words[column]
            local[column] = {"of": digest(getattr(row, column)), "text": shown}
    for number, label in enumerate(_moment_names(row.moments)):
        if f"{MOMENTS_KEY}.{number}" in words:
            local[MOMENTS_KEY][label] = words[f"{MOMENTS_KEY}.{number}"]
    return local


def _json(value: Mapping[str, Any]) -> str | None:
    return json.dumps(value, ensure_ascii=False) if value else None


async def _write(
    session: AsyncSession,
    tenant_id: UUID,
    call_id: UUID,
    *,
    row: Any,
    shown: Details,
    local: Mapping[str, Any],
    whole: bool,
) -> bool:
    """File the notes, each detail only over the value it was made from. False when the call
    was erased meanwhile.

    No `updated_at` moves: on `leads` it orders the Leads page, restarts retention and wakes
    Follow-ups, on `call_extractions` it restarts retention, and nothing about the call or the
    person changed. The lead is locked first, as `pipeline._upsert_lead` takes them."""
    ids = {"cid": call_id, "tid": tenant_id}
    lead = None
    if row.lead_id is not None:
        lead = (
            await session.execute(
                text(
                    "SELECT id, name, data, data_said FROM leads "
                    "WHERE id = :lid AND deleted_at IS NULL FOR NO KEY UPDATE"
                ),
                {"lid": row.lead_id},
            )
        ).first()
    call = (
        await session.execute(
            text(
                "SELECT erased_subject_ref IS NOT NULL OR EXISTS (SELECT 1 FROM "
                "tenant_erasure_requests r WHERE r.tenant_id = calls.tenant_id) FROM calls "
                "WHERE id = :cid AND tenant_id = :tid FOR NO KEY UPDATE"
            ),
            ids,
        )
    ).one()
    if call[0]:
        return False
    reading = (
        await session.execute(
            text(
                "SELECT data, unlisted, data_said FROM call_extractions "
                "WHERE call_id = :cid AND tenant_id = :tid AND scrubbed_at IS NULL "
                "FOR NO KEY UPDATE"
            ),
            ids,
        )
    ).first()
    # Read again since: whatever wrote it has its own pass, or the backfill's.
    same = (
        (_object(reading.data), _object(reading.unlisted))
        == (
            _object(row.data),
            _object(row.unlisted),
        )
        if reading is not None
        else row.data is None
    )
    moved = _object(reading.data_said) != shown.said if reading is not None and same else False
    if reading is not None and same and row.now_in != row.target and moved:
        await session.execute(
            text(
                "UPDATE call_extractions SET data = CAST(:data AS jsonb), "
                "unlisted = CAST(:unlisted AS jsonb), data_said = CAST(:said AS jsonb) "
                "WHERE call_id = :cid AND tenant_id = :tid"
            ),
            {
                **ids,
                "data": json.dumps(shown.data, ensure_ascii=False),
                "unlisted": _json(shown.unlisted),
                "said": _json(shown.said),
            },
        )
        if lead is not None:
            await _follow_on_lead(session, lead, before=_object(row.data), shown=shown)
        if shown.unlisted != _object(row.unlisted):
            # Two callers' answers may read the same now that both are in one language.
            await queue_on_repeat(
                session, tenant_id=tenant_id, call_id=call_id, unlisted=shown.unlisted
            )
    await session.execute(
        text(
            # Details partly put over are in no one language: NULL, so that an account that goes
            # back to the language they were in has them put right too.
            "UPDATE calls SET notes_language = CASE WHEN CAST(:whole AS boolean) "
            "THEN CAST(:target AS text) WHEN CAST(:mixed AS boolean) THEN NULL "
            "ELSE notes_language END, "
            "notes_local = COALESCE(CAST(:local AS jsonb), notes_local) "
            "WHERE id = :cid AND tenant_id = :tid"
        ),
        {
            **ids,
            "whole": whole and same,
            "mixed": bool(shown.owed) and moved and row.now_in != row.target,
            "target": row.target,
            "local": _json(local),
        },
    )
    return True


async def _follow_on_lead(
    session: AsyncSession, lead: Any, *, before: Mapping[str, Any], shown: Details
) -> None:
    """The same change on the lead, for each value that is still the one this call gave it. A
    value a later call, a form or a person put there is not this call's to translate."""
    data, said = _object(lead.data), _object(lead.data_said)
    name = lead.name
    typed = await corrected_keys(session, lead.id)
    for key, old in before.items():
        new = shown.data.get(key)
        if data.get(key) == old and old is not None and key not in typed:
            data[key] = new
            if key in shown.said:
                said[key] = shown.said[key]
            else:
                said.pop(key, None)
        if key in NAME_KEYS and isinstance(new, str) and name == old:
            name = new
    if (data, said, name) == (_object(lead.data), _object(lead.data_said), lead.name):
        return
    await session.execute(
        text(
            "UPDATE leads SET data = CAST(:data AS jsonb), data_said = CAST(:said AS jsonb), "
            "name = :name WHERE id = :lid"
        ),
        {
            "data": json.dumps(data, ensure_ascii=False),
            "said": _json(said),
            "name": name,
            "lid": lead.id,
        },
    )
    # The search copy is read again when it is older than the lead (`crm/lead_chunks`), whose
    # own clock did not move.
    await session.execute(
        text(
            "UPDATE caller_chunks SET occurred_at = occurred_at - interval '1 microsecond' "
            "WHERE subject_kind = 'lead' AND subject_id = :lid AND scrubbed_at IS NULL"
        ),
        {"lid": lead.id},
    )


__all__ = [
    "Details",
    "NotesPass",
    "NotesState",
    "in_english",
    "may_stand",
    "put_in",
    "run_notes_pass",
    "settle_notes",
    "speaks",
]
