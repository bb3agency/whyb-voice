"""The raw lists of people a campaign is given, from the file to the campaign (D-1313).

A list is read once (`workers/contact_lists` for a file, here for a paste or a Google Sheet) into
`contact_list_rows`, checked by its owner, and added. Its rows are ours only while they wait: a
person added goes to `campaign_contacts`, which every dial and count already reads, and the row is
deleted, so a number is held in one place.

WHERE A ROW STANDS IS ASKED, NOT STORED. `_VIEW` puts every row in one of three places: ready, to
fix, or left out with its reason. The same number twice, already on the campaign and asked not to be
called are facts about other rows and other tables, and they change while a list waits.

Adding is `service.add_contacts`, the one way anybody goes on a campaign: it keeps the India-only
rule, the lock against a start, and the refusal of a promotional campaign that has begun. The dial
gate still asks about each number when it is rung, so nothing here decides who may be called.

Numbers, names and cells are never logged (hard rule 6).
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Final, Literal, cast
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import list_table
from apps.api.campaigns.list_check import NOT_CALLABLE, Person, judge
from apps.api.campaigns.service import MAX_PEOPLE_IN_LISTS, add_contacts, assert_takes_people
from apps.api.compliance.export import subject_ref
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.spreadsheet_safety import disarm_for_csv
from apps.api.crm.import_columns import ColumnRole, read_columns, save_columns
from apps.api.db.base import uuid7
from apps.api.db.like import contains_pattern, phone_suffix_pattern
from apps.api.db.result import rowcount_of
from apps.api.reliability.service import enqueue_outbox
from apps.api.tenancy.caller_words import caller_words_for

log = get_logger(__name__)

Source = Literal["file", "photos", "paste", "sheet", "leads"]
Place = Literal["ready", "fix", "left_out"]
Reason = Literal["twice", "on_campaign", "do_not_call", "no_number", "outside_india", "you"]

READ_JOB: Final = "read_contact_list"
#: Lists one campaign may hold. Past it the screen is a file store and not a campaign's people.
MAX_LISTS: Final = 50
NAME_MAX: Final = 160
PASTE_MAX_CHARS: Final = 400_000
#: A reading that has not ended by now never will: its worker was stopped, or lost.
READING_GIVEN_UP: Final = "20 minutes"
GIVEN_UP_DETAIL: Final = "Reading this took too long. Remove it and add it again."
NOBODY_DETAIL: Final = "We found no phone numbers in it."


@dataclass(frozen=True, slots=True)
class ListSummary:
    id: UUID
    name: str
    source: Source
    state: str
    detail: str | None
    files: int
    parts: int
    rows_read: int
    pages: int | None
    pages_read: int | None
    created_at: datetime
    added_at: datetime | None
    #: People on the campaign now who came from it.
    added: int = 0
    ready: int = 0
    fix: int = 0
    left_out: int = 0


@dataclass(frozen=True, slots=True)
class Column:
    name: str
    role: ColumnRole


@dataclass(frozen=True, slots=True)
class ListPage:
    summary: ListSummary
    columns: list[Column]
    items: list[dict[str, Any]]
    total: int
    reasons: dict[Reason, int] = field(default_factory=dict)


#: Every row of the lists named, with where it stands. `twice` counts only rows that hold a
#: number and are not left out by hand, so leaving the first of two out brings the second in.
_VIEW: Final = """
  SELECT r.*, CASE
      WHEN r.reason IS NOT NULL THEN 'left_out'
      WHEN r.problem IS NOT NULL THEN 'fix' ELSE 'ready' END AS place
  FROM (
    SELECT w.*, CASE
        WHEN w.decision = 'leave_out' THEN 'you'
        WHEN w.problem = 'none' THEN 'no_number'
        WHEN w.problem = 'foreign' THEN 'outside_india'
        WHEN w.problem IS NOT NULL THEN NULL
        WHEN w.nth > 1 THEN 'twice'
        WHEN EXISTS (SELECT 1 FROM campaign_contacts c
          WHERE c.campaign_id = w.campaign_id AND c.phone_e164 = w.phone_e164) THEN 'on_campaign'
        WHEN EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = w.phone_e164)
          THEN 'do_not_call'
      END AS reason
    FROM (
      SELECT x.id, x.list_id, l.campaign_id, x.position, x.cells, x.phone_e164, x.name, x.details,
        x.problem, x.may_be, x.written, x.decision,
        CASE WHEN x.phone_e164 IS NOT NULL AND x.decision IS DISTINCT FROM 'leave_out' THEN
          row_number() OVER (PARTITION BY x.list_id, x.phone_e164,
            (x.decision IS NOT DISTINCT FROM 'leave_out') ORDER BY x.position, x.id)
        END AS nth
      FROM contact_list_rows x JOIN contact_lists l ON l.id = x.list_id
      WHERE x.list_id = ANY(:lists)
    ) w
  ) r
"""

_SUMMARY: Final = f"""
  SELECT id, name, source,
    CASE WHEN state = 'reading' AND updated_at < now() - interval '{READING_GIVEN_UP}'
      THEN 'failed' ELSE state END,
    CASE WHEN state = 'reading' AND updated_at < now() - interval '{READING_GIVEN_UP}'
      THEN :given_up ELSE detail END,
    files, parts, rows_read, pages, pages_read, created_at, added_at,
    (SELECT count(*) FROM campaign_contacts c WHERE c.list_id = contact_lists.id)
  FROM contact_lists
"""


async def _summaries(
    session: AsyncSession, where: str, params: Mapping[str, Any]
) -> list[ListSummary]:
    rows = (
        await session.execute(
            text(f"{_SUMMARY} WHERE {where} ORDER BY created_at DESC, id DESC"),
            {**params, "given_up": GIVEN_UP_DETAIL},
        )
    ).all()
    if not rows:
        return []
    places: dict[tuple[UUID, str], int] = {
        (list_id, str(place)): int(count)
        for list_id, place, count in (
            await session.execute(
                text(f"SELECT list_id, place, count(*) FROM ({_VIEW}) v GROUP BY list_id, place"),
                {"lists": [row[0] for row in rows]},
            )
        ).all()
    }
    return [
        ListSummary(
            id=row[0],
            name=str(row[1]),
            source=cast(Source, row[2]),
            state=str(row[3]),
            detail=row[4],
            files=int(row[5]),
            parts=int(row[6]),
            rows_read=int(row[7]),
            pages=row[8],
            pages_read=row[9],
            created_at=row[10],
            added_at=row[11],
            added=int(row[12]),
            ready=places.get((row[0], "ready"), 0),
            fix=places.get((row[0], "fix"), 0),
            left_out=places.get((row[0], "left_out"), 0),
        )
        for row in rows
    ]


async def lists_of(session: AsyncSession, *, campaign_id: UUID) -> list[ListSummary]:
    """The campaign's lists, newest first."""
    await _campaign(session, campaign_id)
    return await _summaries(session, "campaign_id = :cid", {"cid": campaign_id})


async def list_of(session: AsyncSession, *, campaign_id: UUID, list_id: UUID) -> ListSummary:
    found = await _summaries(
        session, "campaign_id = :cid AND id = :lid", {"cid": campaign_id, "lid": list_id}
    )
    if not found:
        raise ProblemError.not_found("List")
    return found[0]


async def _campaign(session: AsyncSession, campaign_id: UUID) -> None:
    if (
        await session.scalar(text("SELECT 1 FROM campaigns WHERE id = :c"), {"c": campaign_id})
    ) is None:
        raise ProblemError.not_found("Campaign")


def shown_name(raw: str) -> str:
    """A list's name as its owner reads it: the file's own, on one line."""
    return " ".join(raw.replace("\x00", "").split())[:NAME_MAX].strip() or "List"


async def begin(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    name: str,
    source: Source,
    files: int = 0,
    list_id: UUID | None = None,
) -> UUID:
    """A new list with nobody in it yet, `reading` until `store_table` or `fail` ends it."""
    await assert_takes_people(session, campaign_id=campaign_id)
    # Two files dropped together would each count the lists as room that is left.
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended('contact-lists:' || :cid, 0))"),
        {"cid": str(campaign_id)},
    )
    held = await session.scalar(
        text("SELECT count(*) FROM contact_lists WHERE campaign_id = :cid"), {"cid": campaign_id}
    )
    if int(held or 0) >= MAX_LISTS:
        raise ProblemError.business_rule(
            "campaign_lists_too_many",
            f"A campaign can have {MAX_LISTS} lists.",
            remediation="Remove a list you no longer need. The people already added stay.",
        )
    new_id = list_id or uuid7()
    await session.execute(
        text(
            "INSERT INTO contact_lists (id, tenant_id, campaign_id, name, source, state, files, "
            "created_at, updated_at) VALUES (:id, :tid, :cid, :name, :source, 'reading', :files, "
            "now(), now())"
        ),
        {
            "id": new_id,
            "tid": tenant_id,
            "cid": campaign_id,
            "name": shown_name(name),
            "source": source,
            "files": files,
        },
    )
    return new_id


async def queue_reading(
    session: AsyncSession, *, tenant_id: UUID, list_id: UUID, files: Sequence[tuple[str, str]]
) -> None:
    """`files`: each stored file's key and extension, in the order they were added."""
    await enqueue_outbox(
        session,
        job=READ_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "list_id": str(list_id),
            "files": [[key, extension] for key, extension in files],
        },
    )


async def still_reading(session: AsyncSession, *, list_id: UUID) -> bool:
    """False once its owner removed it, or an earlier attempt settled it."""
    held = await session.scalar(
        text("SELECT 1 FROM contact_lists WHERE id = :id AND state = 'reading'"), {"id": list_id}
    )
    return held is not None


async def turn_page(session: AsyncSession, *, list_id: UUID, pages: int, read: int) -> None:
    """How far the reader has come through a list's pictures, for the screen that waits on it."""
    await session.execute(
        text(
            "UPDATE contact_lists SET pages = :pages, pages_read = :read, updated_at = now() "
            "WHERE id = :id AND state = 'reading'"
        ),
        {"id": list_id, "pages": pages, "read": read},
    )


async def fail(session: AsyncSession, *, list_id: UUID, detail: str) -> None:
    await session.execute(
        text(
            "UPDATE contact_lists SET state = 'failed', detail = :detail, updated_at = now() "
            "WHERE id = :id AND state = 'reading'"
        ),
        {"id": list_id, "detail": detail},
    )


async def _room_for(session: AsyncSession, *, tenant_id: UUID, more: int) -> None:
    held = await session.scalar(
        text(
            "SELECT count(*) FROM (SELECT 1 FROM contact_list_rows WHERE tenant_id = :tid "
            "LIMIT :most) h"
        ),
        {"tid": tenant_id, "most": MAX_PEOPLE_IN_LISTS},
    )
    if int(held or 0) + more > MAX_PEOPLE_IN_LISTS:
        raise ProblemError.business_rule(
            "campaign_lists_full",
            "Your lists hold as many people as an account can have.",
            remediation="Add or remove the lists that are waiting, then add this one again.",
        )


async def store_table(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    list_id: UUID,
    table: list_table.PeopleTable,
    note: str | None = None,
) -> None:
    """The people read from a list, each judged, and the list `ready` to be checked. `note` says
    what of the file was not read, beside the people that were.

    A list removed while it was read takes nothing: its row is gone, and so is its place."""
    if not table.rows:
        await fail(session, list_id=list_id, detail=note or NOBODY_DETAIL)
        return
    if len(table.rows) > list_table.MAX_ROWS:
        await fail(
            session,
            list_id=list_id,
            detail=f"It has more than {list_table.MAX_ROWS:,} rows. Split it into smaller files.",
        )
        return
    await _room_for(session, tenant_id=tenant_id, more=len(table.rows))
    roles = list_table.guess_roles(
        table,
        saved=await read_columns(session, tenant_id=tenant_id),
        caller_noun=(await caller_words_for(session, tenant_id)).caller_noun,
    )
    kept = rowcount_of(
        await session.execute(
            text(
                "UPDATE contact_lists SET state = 'ready', detail = :note, parts = :parts, "
                "rows_read = :rows, columns = CAST(:columns AS jsonb), updated_at = now() "
                "WHERE id = :id AND state = 'reading'"
            ),
            {
                "id": list_id,
                "note": note,
                "parts": table.parts,
                "rows": len(table.rows),
                "columns": _columns_json(table.columns, roles),
            },
        )
    )
    if not kept:
        return
    people = await asyncio.to_thread(_judged, table.rows, table.columns, roles)
    await session.execute(
        text(
            "INSERT INTO contact_list_rows (id, tenant_id, list_id, position, cells, phone_e164, "
            "name, details, problem, may_be, written, created_at, updated_at) "
            "SELECT g.id, :tid, :lid, g.position, CAST(g.cells AS jsonb), g.phone, g.name, "
            "CAST(g.details AS jsonb), g.problem, "
            "ARRAY(SELECT jsonb_array_elements_text(CAST(g.may_be AS jsonb))), g.written, "
            "now(), now() FROM unnest(CAST(:ids AS uuid[]), CAST(:positions AS int[]), "
            "CAST(:cells AS text[]), CAST(:phones AS text[]), CAST(:names AS text[]), "
            "CAST(:details AS text[]), CAST(:problems AS text[]), CAST(:may_be AS text[]), "
            "CAST(:written AS text[])) "
            "AS g(id, position, cells, phone, name, details, problem, may_be, written)"
        ),
        {
            "tid": tenant_id,
            "lid": list_id,
            "ids": [uuid7() for _ in people],
            "positions": list(range(1, len(people) + 1)),
            "cells": [json.dumps(row, ensure_ascii=False) for row in table.rows],
            **_person_arrays(people),
        },
    )
    await _drop_erased(session, list_id=list_id, cells=table.rows, people=people)
    log.info("contact_list_read", extra={"list_id": str(list_id), "rows": len(people)})


_MOBILE_IN_DIGITS: Final = re.compile(r"(?=([6-9]\d{9}))")


def _subjects_of(cells: Sequence[str], person: Person) -> set[str]:
    """The handle an erasure of anybody named in this row would carry: whoever's number it holds,
    by the same reading as `subject_calls.LIST_ROW_OF_PERSON_SQL`."""
    digits = re.sub(r"[^0-9]", "", json.dumps(list(cells), ensure_ascii=False))
    phones = {f"+91{national}" for national in _MOBILE_IN_DIGITS.findall(digits)}
    phones.update(person.may_be)
    if person.phone_e164 is not None:
        phones.add(person.phone_e164)
    return {subject_ref(phone) for phone in phones}


async def _drop_erased(
    session: AsyncSession,
    *,
    list_id: UUID,
    cells: Sequence[Sequence[str]],
    people: Sequence[Person],
) -> None:
    """Take off the list whoever was erased, or asked to be, since it was given to us: the erasure
    emptied every row there was, and theirs was still in the file. Asked after the rows are
    written, so a request filed meanwhile is seen here or its erasure sees the rows."""
    erased = set(
        await session.scalars(
            text(
                "SELECT d.subject_ref FROM deletion_requests d JOIN contact_lists l "
                "ON l.id = :lid WHERE coalesce(d.completed_at, now()) >= l.created_at"
            ),
            {"lid": list_id},
        )
    )
    if not erased:
        return

    def named() -> list[int]:
        return [
            position
            for position, (row, person) in enumerate(zip(cells, people, strict=True), start=1)
            if erased & _subjects_of(row, person)
        ]

    gone = await asyncio.to_thread(named)
    if gone:
        await session.execute(
            text("DELETE FROM contact_list_rows WHERE list_id = :lid AND position = ANY(:gone)"),
            {"lid": list_id, "gone": gone},
        )


def _columns_json(columns: Sequence[str], roles: Sequence[ColumnRole]) -> str:
    return json.dumps(
        [{"name": n, "role": r} for n, r in zip(columns, roles, strict=True)], ensure_ascii=False
    )


def _judged(
    rows: Sequence[Sequence[str]], columns: Sequence[str], roles: Sequence[ColumnRole]
) -> list[Person]:
    spare = list_table.also_phones(columns, roles)
    return [judge(cells, columns, roles, spare_phones=spare) for cells in rows]


def _person_arrays(people: Sequence[Person]) -> dict[str, list[Any]]:
    return {
        "phones": [p.phone_e164 for p in people],
        "names": [p.name for p in people],
        "details": [json.dumps(p.details, ensure_ascii=False) for p in people],
        "problems": [p.problem for p in people],
        "may_be": [json.dumps(p.may_be) for p in people],
        "written": [p.written for p in people],
    }


async def _columns_of(
    session: AsyncSession, *, campaign_id: UUID, list_id: UUID, lock: bool = False
) -> list[Column]:
    """A list that has been read, held against its own change when it is about to be written."""
    row = (
        await session.execute(
            text(
                "SELECT state, columns FROM contact_lists WHERE id = :lid AND campaign_id = :cid"
                + (" FOR UPDATE" if lock else "")
            ),
            {"lid": list_id, "cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("List")
    if row[0] != "ready":
        raise ProblemError.business_rule(
            "campaign_list_not_read",
            "This list has not been read yet.",
            remediation="Wait a moment.",
        )
    return [Column(name=str(c["name"]), role=c["role"]) for c in row[1]]


async def page(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    list_id: UUID,
    place: Place,
    reason: Reason | None,
    search: str | None,
    limit: int,
    offset: int,
) -> ListPage:
    """One page of a list's rows in one place, in the file's own order."""
    summary = await list_of(session, campaign_id=campaign_id, list_id=list_id)
    if summary.state != "ready":
        return ListPage(summary=summary, columns=[], items=[], total=0)
    columns = await _columns_of(session, campaign_id=campaign_id, list_id=list_id)
    clauses = ["v.place = :place"]
    params: dict[str, Any] = {
        "lists": [list_id],
        "place": place,
        "limit": limit,
        "offset": offset,
    }
    if reason is not None:
        clauses.append("v.reason = :reason")
        params["reason"] = reason
    if search:
        clauses.append(
            "(v.name ILIKE :search OR v.written ILIKE :search OR v.phone_e164 LIKE :digits)"
        )
        params["search"] = contains_pattern(search)
        params["digits"] = phone_suffix_pattern(search)
    where = " AND ".join(clauses)
    rows = (
        await session.execute(
            text(
                "SELECT v.id, v.phone_e164, v.written, v.name, v.details, v.problem, v.may_be, "
                f"v.reason, count(*) OVER (), v.cells FROM ({_VIEW}) v WHERE {where} "
                "ORDER BY v.position, v.id LIMIT :limit OFFSET :offset"
            ),
            params,
        )
    ).all()
    total = int(rows[0][8]) if rows else 0
    if not rows and offset:
        total = int(
            await session.scalar(text(f"SELECT count(*) FROM ({_VIEW}) v WHERE {where}"), params)
            or 0
        )
    reasons = {
        cast(Reason, row[0]): int(row[1])
        for row in (
            await session.execute(
                text(
                    f"SELECT reason, count(*) FROM ({_VIEW}) v WHERE place = 'left_out' "
                    "GROUP BY reason"
                ),
                {"lists": [list_id]},
            )
        ).all()
    }
    skipped = [(at, column.name) for at, column in enumerate(columns) if column.role == "skip"]
    return ListPage(
        summary=summary,
        columns=columns,
        total=total,
        reasons=reasons,
        items=[
            {
                "id": row[0],
                "phone_e164": row[1],
                "written": row[2] or "",
                "name": row[3],
                "details": row[4] or {},
                "problem": row[5],
                "may_be": list(row[6] or []),
                "reason": row[7],
                # What a column left out holds, so that leaving it out is a choice they can see.
                "skipped": {name: row[9][at] for at, name in skipped if row[9][at]},
            }
            for row in rows
        ],
    )


async def set_columns(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    list_id: UUID,
    roles: Sequence[ColumnRole],
) -> None:
    """What each column holds, by its place in the file, and every row judged again by it. The
    choice is remembered by heading for the business's next file (`crm/import_columns`)."""
    columns = await _columns_of(session, campaign_id=campaign_id, list_id=list_id, lock=True)
    names = [column.name for column in columns]
    _refuse_roles(names, roles)
    rows = (
        await session.execute(
            text(
                "SELECT id, cells, fixes, decision FROM contact_list_rows WHERE list_id = :lid "
                "ORDER BY position, id"
            ),
            {"lid": list_id},
        )
    ).all()
    spare = list_table.also_phones(names, roles)

    def again() -> list[Person]:
        return [
            judge(
                row[1],
                names,
                roles,
                spare_phones=spare,
                fixes=row[2],
                landline_ok=row[3] == "call",
            )
            for row in rows
        ]

    await _write_people(session, [row[0] for row in rows], await asyncio.to_thread(again))
    await session.execute(
        text(
            "UPDATE contact_lists SET columns = CAST(:columns AS jsonb), updated_at = now() "
            "WHERE id = :lid"
        ),
        {"lid": list_id, "columns": _columns_json(names, roles)},
    )
    named = [(n, r) for n, r in zip(names, roles, strict=True) if not n.startswith("Column ")]
    await save_columns(session, tenant_id=tenant_id, chosen=named)


def _refuse_roles(names: Sequence[str], roles: Sequence[ColumnRole]) -> None:
    why: str | None = None
    if len(roles) != len(names):
        why = "This list has changed. Open it again."
    elif roles.count("phone") != 1:
        why = "Pick one column with the phone numbers."
    elif roles.count("name") > 1:
        why = "Pick one column with the names."
    elif roles.count("detail") > list_table.MAX_DETAILS:
        why = f"An agent can be told {list_table.MAX_DETAILS} things about each person at most."
    elif any(
        role == "detail" and name.strip().lower() in list_table.RESERVED
        for name, role in zip(names, roles, strict=True)
    ):
        why = "A column called Phone or Name can only be the phone or the name."
    if why is not None:
        raise ProblemError.business_rule("campaign_list_columns", why)


async def _write_people(
    session: AsyncSession, ids: Sequence[UUID], people: Sequence[Person]
) -> None:
    await session.execute(
        text(
            "UPDATE contact_list_rows r SET phone_e164 = g.phone, name = g.name, "
            "details = CAST(g.details AS jsonb), problem = g.problem, "
            "may_be = ARRAY(SELECT jsonb_array_elements_text(CAST(g.may_be AS jsonb))), "
            "written = g.written, updated_at = now() "
            "FROM unnest(CAST(:ids AS uuid[]), CAST(:phones AS text[]), CAST(:names AS text[]), "
            "CAST(:details AS text[]), CAST(:problems AS text[]), CAST(:may_be AS text[]), "
            "CAST(:written AS text[])) "
            "AS g(id, phone, name, details, problem, may_be, written) WHERE r.id = g.id"
        ),
        {"ids": list(ids), **_person_arrays(people)},
    )


@dataclass(frozen=True, slots=True)
class RowFix:
    """What an owner did to one row. Only what they touched is set."""

    phone: str | None = None
    name: str | None = None
    details: Mapping[str, str] | None = None
    #: Out of the list, or back in.
    leave_out: bool | None = None
    #: A landline they want rung.
    call_landline: bool = False
    #: Both numbers of a row that has two: the second becomes a person of its own.
    both: bool = False


async def fix_row(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    list_id: UUID,
    row_id: UUID,
    fix: RowFix,
) -> None:
    columns = await _columns_of(session, campaign_id=campaign_id, list_id=list_id, lock=True)
    row = (
        await session.execute(
            text(
                "SELECT cells, fixes, decision, may_be, position FROM contact_list_rows "
                "WHERE id = :rid AND list_id = :lid"
            ),
            {"rid": row_id, "lid": list_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Row")
    cells, before, decision, may_be, position = row
    fixes: dict[str, Any] = dict(before or {})
    if fix.phone is not None:
        fixes["phone"] = fix.phone
        decision = None if decision == "call" else decision
    if fix.name is not None:
        fixes["name"] = " ".join(fix.name.split())
    if fix.details is not None:
        told = {column.name for column in columns if column.role == "detail"}
        fixes["details"] = {
            **dict(fixes.get("details") or {}),
            **{name: value for name, value in fix.details.items() if name in told},
        }
    if fix.leave_out is not None:
        decision = "leave_out" if fix.leave_out else None
    if fix.call_landline:
        decision = "call"
    if fix.both and len(may_be or []) > 1:
        fixes["phone"] = may_be[0]
        await session.execute(
            text(
                "INSERT INTO contact_list_rows (id, tenant_id, list_id, position, cells, fixes, "
                "may_be, created_at, updated_at) SELECT gen.id, :tid, :lid, :position, "
                "CAST(:cells AS jsonb), CAST(gen.fixes AS jsonb), '{}', now(), now() "
                "FROM unnest(CAST(:ids AS uuid[]), CAST(:fixes AS text[])) AS gen(id, fixes)"
            ),
            {
                "tid": tenant_id,
                "lid": list_id,
                "position": position,
                "cells": json.dumps(cells, ensure_ascii=False),
                "ids": (others := [uuid7() for _ in may_be[1:]]),
                "fixes": [
                    json.dumps({**fixes, "phone": number}, ensure_ascii=False)
                    for number in may_be[1:]
                ],
            },
        )
        await _judge_again(session, columns, others)
    await session.execute(
        text(
            "UPDATE contact_list_rows SET fixes = CAST(:fixes AS jsonb), decision = :decision, "
            "updated_at = now() WHERE id = :rid"
        ),
        {
            "rid": row_id,
            "fixes": json.dumps(fixes, ensure_ascii=False) if fixes else None,
            "decision": decision,
        },
    )
    await _judge_again(session, columns, [row_id])


async def _judge_again(
    session: AsyncSession, columns: Sequence[Column], ids: Sequence[UUID]
) -> None:
    names, roles = [c.name for c in columns], [c.role for c in columns]
    spare = list_table.also_phones(names, roles)
    rows = (
        await session.execute(
            text("SELECT id, cells, fixes, decision FROM contact_list_rows WHERE id = ANY(:ids)"),
            {"ids": list(ids)},
        )
    ).all()
    await _write_people(
        session,
        [row[0] for row in rows],
        [
            judge(
                row[1],
                names,
                roles,
                spare_phones=spare,
                fixes=row[2],
                landline_ok=row[3] == "call",
            )
            for row in rows
        ],
    )


async def add_people(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, list_id: UUID
) -> dict[str, int]:
    """Everybody ready goes on the campaign and leaves the list; the rest stay to be put right.

    Those already on the campaign are sent too, for the one thing a second list still says about
    them: `add_contacts` gives them the name it has."""
    await _columns_of(session, campaign_id=campaign_id, list_id=list_id, lock=True)
    # Held before they are read, so somebody being erased is either gone from them already or is
    # erased from the campaign after this (`retention.execute_deletion_request`).
    await session.execute(
        text("SELECT 1 FROM contact_list_rows WHERE list_id = :lid ORDER BY id FOR UPDATE"),
        {"lid": list_id},
    )
    rows = (
        await session.execute(
            text(
                f"SELECT v.id, v.phone_e164, v.name, v.details, v.place FROM ({_VIEW}) v "
                "WHERE v.place = 'ready' OR v.reason = 'on_campaign' ORDER BY v.position, v.id"
            ),
            {"lists": [list_id]},
        )
    ).all()
    ready = [row[0] for row in rows if row[4] == "ready"]
    if not ready:
        raise ProblemError.business_rule(
            "campaign_list_nobody_ready", "Nobody on this list is ready to add."
        )
    result = await add_contacts(
        session,
        tenant_id=tenant_id,
        campaign_id=campaign_id,
        contacts=[
            {**(details or {}), "phone": phone, "name": name} for _, phone, name, details, _ in rows
        ],
        list_id=list_id,
    )
    await session.execute(
        text("DELETE FROM contact_list_rows WHERE id = ANY(:ids)"), {"ids": ready}
    )
    await session.execute(
        text(
            "UPDATE contact_lists SET added_at = coalesce(added_at, now()), updated_at = now() "
            "WHERE id = :lid"
        ),
        {"lid": list_id},
    )
    return result


async def rename(session: AsyncSession, *, campaign_id: UUID, list_id: UUID, name: str) -> None:
    changed = rowcount_of(
        await session.execute(
            text(
                "UPDATE contact_lists SET name = :name, updated_at = now() "
                "WHERE id = :lid AND campaign_id = :cid"
            ),
            {"lid": list_id, "cid": campaign_id, "name": shown_name(name)},
        )
    )
    if not changed:
        raise ProblemError.not_found("List")


async def remove(
    session: AsyncSession, *, campaign_id: UUID, list_id: UUID, with_people: bool
) -> int:
    """The list and the rows waiting in it. `with_people` takes off the campaign those of its
    people nobody has tried yet; anybody called stays, as the record of the call, and anybody left
    out by number stays left out (`controls.leave_out`: whatever is uploaded later). Returns how
    many were taken off."""
    await _summary_exists(session, campaign_id=campaign_id, list_id=list_id)
    taken_off = 0
    if with_people:
        taken_off = rowcount_of(
            await session.execute(
                text(
                    "DELETE FROM campaign_contacts WHERE campaign_id = :cid AND list_id = :lid "
                    "AND attempts = 0 AND status = 'pending' AND left_out IS NULL"
                ),
                {"cid": campaign_id, "lid": list_id},
            )
        )
    await session.execute(text("DELETE FROM contact_lists WHERE id = :lid"), {"lid": list_id})
    return taken_off


async def _summary_exists(session: AsyncSession, *, campaign_id: UUID, list_id: UUID) -> None:
    held = await session.scalar(
        text("SELECT 1 FROM contact_lists WHERE id = :lid AND campaign_id = :cid FOR UPDATE"),
        {"lid": list_id, "cid": campaign_id},
    )
    if held is None:
        raise ProblemError.not_found("List")


def people_csv(headers: Sequence[str], rows: Sequence[Mapping[str, str]]) -> str:
    """Phone, name, then each person's own details, every cell safe to open in a spreadsheet."""
    out = io.StringIO()
    writer = csv.writer(out, quoting=csv.QUOTE_ALL)
    writer.writerow([disarm_for_csv(header) for header in headers])
    for row in rows:
        writer.writerow([disarm_for_csv(row.get(header, "")) for header in headers])
    return out.getvalue()


async def clean_csv(session: AsyncSession, *, campaign_id: UUID, list_id: UUID) -> tuple[str, int]:
    """The people of a list who are ready, as a file: what the cleaning made of the raw one."""
    await _columns_of(session, campaign_id=campaign_id, list_id=list_id)
    rows = (
        await session.execute(
            text(
                f"SELECT v.phone_e164, v.name, v.details FROM ({_VIEW}) v "
                "WHERE v.place = 'ready' ORDER BY v.position, v.id"
            ),
            {"lists": [list_id]},
        )
    ).all()
    return await asyncio.to_thread(csv_of, rows)


def csv_of(rows: Sequence[Any]) -> tuple[str, int]:
    """`(phone, name, details)` rows as a file, and how many people it holds."""
    headers = ["Phone", "Name"]
    known = set(headers)
    people: list[dict[str, str]] = []
    for phone, name, details in rows:
        told = {str(k): str(v) for k, v in dict(details or {}).items() if v is not None}
        for header in told:
            if header not in known:
                known.add(header)
                headers.append(header)
        people.append({**told, "Phone": str(phone), "Name": str(name or "")})
    return people_csv(headers, people), len(people)


__all__ = [
    "MAX_LISTS",
    "NOT_CALLABLE",
    "PASTE_MAX_CHARS",
    "READ_JOB",
    "Column",
    "ListPage",
    "ListSummary",
    "Place",
    "Reason",
    "RowFix",
    "Source",
    "add_people",
    "begin",
    "clean_csv",
    "csv_of",
    "fail",
    "fix_row",
    "list_of",
    "lists_of",
    "page",
    "queue_reading",
    "remove",
    "rename",
    "set_columns",
    "still_reading",
    "store_table",
    "turn_page",
]
