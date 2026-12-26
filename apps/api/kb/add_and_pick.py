"""What is added from the page of a campaign or an inbound line: it goes into Knowledge, the one
place that holds files, links and notes, and that piece of work picks it (founder, 16 Nov 2026).

Each door answers the ids it made and leaves the transaction to its caller, which holds the lock on
the campaign or line and writes the audit row.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.kb.picks import PickTable, add_pick

NOTE_MAX: Final = 4_000
TITLE_MAX: Final = 200


@dataclass(frozen=True)
class Work:
    """The campaign or line that picks what is added, and who is adding it."""

    picks: PickTable
    tenant_id: UUID
    holder_id: UUID
    by: UUID | None
    #: Live at once, or waiting for our review (`kb/curation.goes_live_without_review`).
    auto_approve: bool


@dataclass(frozen=True)
class AddedFile:
    source_id: UUID
    upload_id: UUID
    #: False where these exact bytes were live in Knowledge already, and only the pick is new.
    new: bool


def _fits(value: str, *, limit: int, field: str) -> str:
    cleaned = value.strip()
    if len(cleaned) > limit:
        raise ProblemError(
            kind="validation",
            code=f"{field}_too_long",
            title="That is too long",
            detail=f"Keep this under {limit:,} characters.",
        )
    return cleaned


async def _pick(session: AsyncSession, work: Work, source_id: UUID) -> None:
    await add_pick(
        session,
        work.picks,
        tenant_id=work.tenant_id,
        holder_id=work.holder_id,
        kb_source_id=source_id,
        created_by=work.by,
    )


async def add_note(session: AsyncSession, work: Work, *, title: str | None, note: str) -> UUID:
    """A typed note, picked. Answers its id.

    The name is made free ("Name (2)") rather than taken as given: a note sharing a name with
    an item already there would be that item's next version and replace it, which nobody
    writing on a campaign's or a line's page means."""
    from apps.api.kb.service import submit_source
    from apps.api.kb.uploads import name_for_new_item

    body = _fits(note, limit=NOTE_MAX, field="note")
    if not body:
        raise ProblemError(
            kind="validation",
            code="note_required",
            title="The note is empty",
            detail="Write the note.",
        )
    given = _fits(title or "", limit=TITLE_MAX, field="title")
    name = await name_for_new_item(
        session, tenant_id=work.tenant_id, given=None, fallback=given or body[:60]
    )
    made = await submit_source(
        session,
        tenant_id=work.tenant_id,
        name=name,
        body=body,
        submitted_by=work.by,
        auto_approve=work.auto_approve,
    )
    source_id = UUID(str(made["id"]))
    await _pick(session, work, source_id)
    return source_id


async def add_link(
    session: AsyncSession, work: Work, *, url: str, name: str | None
) -> tuple[UUID, UUID]:
    """A web page, put into Knowledge exactly as `POST /v1/kb/links` puts it, and picked.
    Answers its source and upload ids. A name it is given is made free, as `add_note`'s is."""
    from apps.api.kb.uploads import create_link, name_for_new_item

    given = (name or "").strip()
    free = (
        await name_for_new_item(session, tenant_id=work.tenant_id, given=None, fallback=given)
        if given
        else None
    )
    made = await create_link(
        session,
        tenant_id=work.tenant_id,
        name=free,
        url=url.strip(),
        submitted_by=work.by,
        auto_approve=work.auto_approve,
    )
    source_id = UUID(str(made["source_id"]))
    await _pick(session, work, source_id)
    return source_id, UUID(str(made["id"]))


async def add_file(
    session: AsyncSession,
    work: Work,
    *,
    filename: str | None,
    content_type: str | None,
    data: bytes,
) -> AddedFile:
    """A file, put into Knowledge exactly as `POST /v1/kb/uploads` puts it, and picked. Bytes
    already live there are picked again instead of being refused as a duplicate, because the
    work only needs to point at them."""
    from apps.api.kb.uploads import create_upload, live_duplicate_of

    upload_id = await live_duplicate_of(session, tenant_id=work.tenant_id, data=data)
    new = upload_id is None
    if upload_id is None:
        made = await create_upload(
            session,
            tenant_id=work.tenant_id,
            name=None,
            filename=filename or "document",
            content_type=content_type,
            data=data,
            submitted_by=work.by,
            auto_approve=work.auto_approve,
        )
        upload_id = UUID(str(made["id"]))
    source_id = (
        await session.execute(
            text("SELECT source_id FROM kb_uploads WHERE id = :u"), {"u": upload_id}
        )
    ).scalar_one()
    await _pick(session, work, source_id)
    return AddedFile(source_id=source_id, upload_id=upload_id, new=new)


__all__ = ["NOTE_MAX", "TITLE_MAX", "AddedFile", "Work", "add_file", "add_link", "add_note"]
