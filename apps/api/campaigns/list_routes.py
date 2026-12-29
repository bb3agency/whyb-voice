"""A campaign's raw lists of people: add one, check it, put its rows right, add its people
(D-1313). The work is in `lists.py`; the reading of a file is `workers/contact_lists`."""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Header, Query, Request, Response, UploadFile
from pydantic import Field, StringConstraints
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.document_ingest import MAX_OCR_IMAGES

from apps.api.actions import sheets as gsheets
from apps.api.actions.routes import ask_sheets, sheets_token
from apps.api.campaigns import lists
from apps.api.campaigns.list_check import DETAIL_MAX_CHARS, NAME_MAX_CHARS
from apps.api.campaigns.list_table import (
    MAX_COLUMNS,
    MAX_DETAILS,
    MAX_ROWS,
    MOST_ROWS_READ,
    PeopleTable,
    from_grid,
    from_text,
)
from apps.api.campaigns.service import assert_takes_people
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import MAX_OFFSET, Strict
from apps.api.core.stepup import ClientActionCode, client_confirmation
from apps.api.core.upload_route import UploadRoute
from apps.api.crm import lens as crm_lens
from apps.api.crm.import_columns import HEADER_MAX_CHARS, ColumnRole
from apps.api.crm.schemas import LeadLensIn
from apps.api.db.base import uuid7

router = APIRouter(
    prefix="/v1/campaigns/{campaign_id}/lists", tags=["campaigns"], route_class=UploadRoute
)

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Dispatcher = Annotated[Principal, Depends(requires("leads:dispatch"))]
ConfirmAction = Annotated[str | None, Header(alias="X-Confirm-Action")]

#: One request's files together: one list, or the photos of one register.
LIST_MAX_BYTES: Final = 20 * 1024 * 1024
#: The tabs read of one Google spreadsheet, in one request to Google.
_MAX_TABS: Final = 20

_PHOTOS: Final = frozenset({"jpg", "jpeg", "png", "webp", "heic", "heif"})
#: What each file is stored as: ours, by its ending, never what the browser said it was.
_STORED_AS: Final[dict[str, str]] = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pdf": "application/pdf",
    "csv": "text/plain",
    "tsv": "text/plain",
    "txt": "text/plain",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "heic": "image/heic",
    "heif": "image/heif",
}
_OLD_OFFICE: Final[dict[str, str]] = {"xls": ".xlsx", "doc": ".docx"}


class ListOut(Strict):
    id: UUID
    name: str
    source: lists.Source
    #: `ready` has been read and can be checked; `failed` says why in `detail`.
    state: Literal["reading", "ready", "failed"]
    #: Why it could not be read, or what of it was not.
    detail: str | None
    #: Sheets or pages people were found on.
    parts: int
    #: Photos it was made of.
    files: int
    rows_read: int
    #: Pictures to read and read so far; null when there are none.
    pages: int | None
    pages_read: int | None
    created_at: datetime
    added_at: datetime | None
    #: On the campaign now from this list.
    added: int
    #: Rows still in it, by where they stand.
    ready: int
    fix: int
    left_out: int


class ListsOut(Strict):
    lists: list[ListOut] = Field(max_length=lists.MAX_LISTS)


def _out(summary: lists.ListSummary) -> ListOut:
    return ListOut.model_validate({name: getattr(summary, name) for name in ListOut.model_fields})


async def _audited(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    campaign_id: UUID,
    action: str,
    summary: dict[str, Any],
) -> None:
    await write_audit(
        session,
        action=action,
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="campaign",
        object_id=str(campaign_id),
        ip=client_request_ip(request),
        summary=summary,
    )


@router.get(
    "",
    response_model=ListsOut,
    openapi_extra=permission_meta("leads:read"),
    summary="The raw lists of people given to this campaign, newest first",
)
async def campaign_lists(campaign_id: UUID, session: Session, _: Reader) -> ListsOut:
    held = await lists.lists_of(session, campaign_id=campaign_id)
    return ListsOut(lists=[_out(summary) for summary in held])


def _refused_file(name: str, why: str, instead: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code="campaign_list_file",
        title=f"{name} was not added" if name else "That file was not added",
        detail=why,
        remediation=instead,
    )


async def _taken_in(files: list[UploadFile]) -> list[tuple[str, str, bytes]]:
    """Each file's name, ending and bytes, refused in a sentence its owner can act on."""
    if len(files) > MAX_OCR_IMAGES:
        raise _refused_file(
            "", f"Add at most {MAX_OCR_IMAGES} photos at a time.", "Add the rest next."
        )
    taken: list[tuple[str, str, bytes]] = []
    left = LIST_MAX_BYTES
    for file in files:
        name = lists.shown_name((file.filename or "").replace("\\", "/").rpartition("/")[2])
        ending = name.rpartition(".")[2].lower() if "." in name else ""
        if ending in _OLD_OFFICE:
            raise _refused_file(
                name, "It is in an old format.", f"Save it as {_OLD_OFFICE[ending]} and add that."
            )
        if ending not in _STORED_AS:
            raise _refused_file(
                name,
                "We can't read a list from this kind of file.",
                "Add an Excel, CSV, PDF or Word file, or a photo.",
            )
        data = await file.read(left + 1)
        if not data:
            raise _refused_file(name, "It is empty.", "Choose the file again.")
        if len(data) > left:
            raise _refused_file(
                name,
                f"Files can be up to {LIST_MAX_BYTES // (1024 * 1024)} MB together.",
                "Add fewer at a time, or split it.",
            )
        left -= len(data)
        taken.append((name, ending, data))
    if len(taken) > 1 and any(ending not in _PHOTOS for _, ending, _ in taken):
        raise _refused_file(
            "", "Only photos are read together as one list.", "Add each file on its own."
        )
    return taken


@router.post(
    "/files",
    response_model=ListOut,
    status_code=201,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Add a list as a file: Excel, CSV, PDF, Word or text, or the photos of one register",
)
async def add_files(
    campaign_id: UUID,
    session: Session,
    request: Request,
    principal: Dispatcher,
    files: Annotated[list[UploadFile], File()],
) -> ListOut:
    """Stored, and read in the background; the list says `reading` until its people are ready to
    check. The file is deleted once it has been read."""
    assert principal.tenant_id is not None
    tenant_id = principal.tenant_id
    taken = await _taken_in(files)
    # Deferred import: boto3 is heavy and this is on the API's request path (`kb/uploads`).
    from apps.api.kb.uploads import or_no_file
    from apps.workers.storage import kb_object_key, store_kb_object

    list_id = uuid7()
    photos = taken[0][1] in _PHOTOS
    name = taken[0][0] if len(taken) == 1 else f"{len(taken)} photos"
    await lists.begin(
        session,
        tenant_id=tenant_id,
        campaign_id=campaign_id,
        name=name,
        source="photos" if photos else "file",
        files=len(taken) if photos else 0,
        list_id=list_id,
    )
    stored: list[tuple[str, str]] = []
    for number, (_, ending, data) in enumerate(taken, start=1):
        key = kb_object_key(
            tenant_id=tenant_id, upload_id=list_id, slot=f"list-{number}", suffix=ending
        )
        async with or_no_file(key):
            await store_kb_object(key=key, data=data, content_type=_STORED_AS[ending])
        stored.append((key, ending))
    await lists.queue_reading(session, tenant_id=tenant_id, list_id=list_id, files=stored)
    await _audited(
        session,
        request,
        principal,
        campaign_id,
        "campaign.list_added",
        {"list_id": str(list_id), "from": "photos" if photos else taken[0][1], "files": len(taken)},
    )
    return _out(await lists.list_of(session, campaign_id=campaign_id, list_id=list_id))


async def _read_here(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    campaign_id: UUID,
    *,
    name: str,
    source: lists.Source,
    table: PeopleTable,
    note: str | None = None,
) -> ListOut:
    """A list whose words came with the request, read at once."""
    assert principal.tenant_id is not None
    if not table.rows:
        raise ProblemError.business_rule(
            "campaign_list_nobody", lists.NOBODY_DETAIL, remediation="Check it and add it again."
        )
    list_id = await lists.begin(
        session,
        tenant_id=principal.tenant_id,
        campaign_id=campaign_id,
        name=name,
        source=source,
    )
    await lists.store_table(
        session, tenant_id=principal.tenant_id, list_id=list_id, table=table, note=note
    )
    await _audited(
        session,
        request,
        principal,
        campaign_id,
        "campaign.list_added",
        {"list_id": str(list_id), "from": source, "rows": len(table.rows)},
    )
    return _out(await lists.list_of(session, campaign_id=campaign_id, list_id=list_id))


class PasteListIn(Strict):
    text: str = Field(min_length=1, max_length=lists.PASTE_MAX_CHARS)
    name: str | None = Field(default=None, max_length=lists.NAME_MAX)


@router.post(
    "/paste",
    response_model=ListOut,
    status_code=201,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Add a list as pasted text: rows from a sheet, a message, or names and numbers",
)
async def paste_list(
    campaign_id: UUID,
    payload: PasteListIn,
    session: Session,
    request: Request,
    principal: Dispatcher,
) -> ListOut:
    await assert_takes_people(session, campaign_id=campaign_id)
    return await _read_here(
        session,
        request,
        principal,
        campaign_id,
        name=payload.name or "Pasted list",
        source="paste",
        # Off the loop: a long paste takes a second, and everybody else's requests would wait.
        table=await asyncio.to_thread(from_text, payload.text),
    )


#: `MAX_COLUMNS` in a sheet's own letters.
_LAST_COLUMN: Final = chr(ord("A") + (MAX_COLUMNS - 1) // 26 - 1) + chr(
    ord("A") + (MAX_COLUMNS - 1) % 26
)


def _joined(grids: list[list[list[str]]]) -> PeopleTable:
    table = PeopleTable()
    for grid in grids:
        table.add(from_grid(grid))
    return table


async def _sheet_people(spreadsheet_id: str, token: str) -> tuple[PeopleTable, str | None]:
    """The people on the tabs its owner sees, and what of them was not read. A hidden tab is left
    out, as a hidden sheet of an Excel file is (`document_text.workbook_grids`)."""
    tabs = gsheets.tabs_of(
        await ask_sheets(gsheets.read_tabs(spreadsheet_id=spreadsheet_id, token=token)),
        shown_only=True,
    )
    if not tabs:
        return PeopleTable(), None
    # One row past the most a list may have, so that a longer one is refused and not cut.
    ranges = [
        f"'{tab.replace(chr(39), chr(39) * 2)}'!A1:{_LAST_COLUMN}{MOST_ROWS_READ + 1}"
        for tab in tabs[:_MAX_TABS]
    ]
    body = await ask_sheets(
        gsheets.read_ranges(spreadsheet_id=spreadsheet_id, ranges=ranges, token=token)
    )
    table = await asyncio.to_thread(_joined, gsheets.ranges_of(body))
    if len(tabs) <= _MAX_TABS:
        return table, None
    return (
        table,
        f"We read the first {_MAX_TABS} tabs of {len(tabs)}. Put the rest in another file.",
    )


class SheetListIn(Strict):
    credential_id: UUID
    spreadsheet_id: str = Field(pattern=r"^[A-Za-z0-9_-]{20,200}$")
    name: str = Field(min_length=1, max_length=lists.NAME_MAX)


@router.post(
    "/google-sheet",
    response_model=ListOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Add a list from a Google spreadsheet the owner picked, every tab of it",
)
async def sheet_list(
    campaign_id: UUID,
    payload: SheetListIn,
    session: Session,
    request: Request,
    principal: Annotated[Principal, Depends(requires("org:manage", realm="client"))],
) -> ListOut:
    """Read once, as a file is: a later change in the sheet does not follow. The connection is the
    owner's own, which is why this asks for more than the other ways in."""
    await assert_takes_people(session, campaign_id=campaign_id)
    token = await sheets_token(session, principal, payload.credential_id)
    table, note = await _sheet_people(payload.spreadsheet_id, token)
    return await _read_here(
        session,
        request,
        principal,
        campaign_id,
        name=payload.name,
        source="sheet",
        table=table,
        note=note,
    )


class LeadsListIn(Strict):
    #: One stage of the Leads page; null is everybody on it.
    status: str | None = Field(default=None, max_length=40)
    name: str = Field(min_length=1, max_length=lists.NAME_MAX)


@router.post(
    "/leads",
    response_model=ListOut,
    status_code=201,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Add a list made of the account's own leads",
)
async def leads_list(
    campaign_id: UUID,
    payload: LeadsListIn,
    session: Session,
    request: Request,
    principal: Dispatcher,
) -> ListOut:
    """Their names and numbers, checked as any list is. What a lead already told us reaches the
    call by itself (`contact_details.lead_details`)."""
    await assert_takes_people(session, campaign_id=campaign_id)
    scope = await crm_lens.resolve_lead_scope(session, LeadLensIn(status=payload.status))
    ids = await crm_lens.lead_ids(session, scope)
    if len(ids) > MAX_ROWS:
        raise ProblemError.business_rule(
            "campaign_list_too_long",
            f"That is {len(ids):,} people. A list holds {MAX_ROWS:,}.",
            remediation="Pick one stage at a time.",
        )
    rows = (
        await session.execute(
            # Held until the copies are committed, as `controls.add_leads` holds them: an erasure
            # takes the lead first and these rows after it.
            text(
                "SELECT phone_e164, coalesce(name, '') FROM leads WHERE id = ANY(:ids) "
                "AND deleted_at IS NULL ORDER BY id FOR SHARE"
            ),
            {"ids": ids},
        )
    ).all()
    return await _read_here(
        session,
        request,
        principal,
        campaign_id,
        name=payload.name,
        source="leads",
        table=PeopleTable(
            columns=["Phone", "Name"],
            rows=[[str(phone), str(name)] for phone, name in rows],
            parts=0,
        ),
    )


class ListColumnOut(Strict):
    name: str
    role: ColumnRole


class ListPersonOut(Strict):
    id: UUID
    #: The number that will be called; null while there is something to put right.
    phone_e164: str | None
    #: The phone as the file has it.
    written: str
    name: str | None
    #: What the agent is told, by the file's own column names.
    details: dict[str, str]
    #: What the file has in the columns left out.
    skipped: dict[str, str]
    #: What is wrong: a `list_check.RowProblem`.
    problem: (
        Literal[
            "two",
            "landline",
            "foreign",
            "letter",
            "cut",
            "short",
            "long",
            "none",
            "name_long",
            "detail_long",
        ]
        | None
    )
    #: The numbers it may mean, to choose from.
    may_be: list[str] = Field(max_length=20)
    #: Why this person is left out.
    reason: lists.Reason | None


class ListPageOut(Strict):
    about: ListOut
    columns: list[ListColumnOut] = Field(max_length=MAX_COLUMNS)
    items: list[ListPersonOut] = Field(max_length=100)
    total: int
    #: How many are left out for each reason.
    reasons: dict[lists.Reason, int]


@router.get(
    "/{list_id}",
    response_model=ListPageOut,
    openapi_extra=permission_meta("leads:read"),
    summary="One list's rows: ready to add, to put right, or left out and why",
)
async def list_page(
    campaign_id: UUID,
    list_id: UUID,
    session: Session,
    _: Reader,
    place: lists.Place = "ready",
    reason: lists.Reason | None = None,
    q: str | None = Query(None, max_length=60),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0, le=MAX_OFFSET),
) -> ListPageOut:
    found = await lists.page(
        session,
        campaign_id=campaign_id,
        list_id=list_id,
        place=place,
        reason=reason,
        search=q.strip() if q and q.strip() else None,
        limit=limit,
        offset=offset,
    )
    return ListPageOut(
        about=_out(found.summary),
        columns=[ListColumnOut(name=c.name, role=c.role) for c in found.columns],
        items=[ListPersonOut.model_validate(item) for item in found.items],
        total=found.total,
        reasons=found.reasons,
    )


class ListChangeIn(Strict):
    name: str | None = Field(default=None, min_length=1, max_length=lists.NAME_MAX)
    #: What each column holds, in the file's order.
    roles: list[ColumnRole] | None = Field(default=None, min_length=1, max_length=MAX_COLUMNS)


@router.patch(
    "/{list_id}",
    response_model=ListOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Rename a list, or say what its columns hold; every row is checked again",
)
async def change_list(
    campaign_id: UUID,
    list_id: UUID,
    payload: ListChangeIn,
    session: Session,
    principal: Dispatcher,
) -> ListOut:
    assert principal.tenant_id is not None
    if payload.name is not None:
        await lists.rename(session, campaign_id=campaign_id, list_id=list_id, name=payload.name)
    if payload.roles is not None:
        await lists.set_columns(
            session,
            tenant_id=principal.tenant_id,
            campaign_id=campaign_id,
            list_id=list_id,
            roles=payload.roles,
        )
    return _out(await lists.list_of(session, campaign_id=campaign_id, list_id=list_id))


DetailName = Annotated[str, StringConstraints(min_length=1, max_length=HEADER_MAX_CHARS)]
DetailValue = Annotated[str, StringConstraints(max_length=DETAIL_MAX_CHARS)]


class RowFixIn(Strict):
    phone: str | None = Field(default=None, min_length=1, max_length=60)
    name: str | None = Field(default=None, max_length=NAME_MAX_CHARS)
    details: dict[DetailName, DetailValue] | None = Field(default=None, max_length=MAX_DETAILS)
    leave_out: bool | None = None
    #: Ring this landline.
    call_landline: bool = False
    #: Both numbers of a row that has two, each as a person.
    both: bool = False


@router.patch(
    "/{list_id}/rows/{row_id}",
    response_model=ListOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Put one row right: its number, name or details, or leave the person out",
)
async def fix_list_row(
    campaign_id: UUID,
    list_id: UUID,
    row_id: UUID,
    payload: RowFixIn,
    session: Session,
    principal: Dispatcher,
) -> ListOut:
    assert principal.tenant_id is not None
    await lists.fix_row(
        session,
        tenant_id=principal.tenant_id,
        campaign_id=campaign_id,
        list_id=list_id,
        row_id=row_id,
        fix=lists.RowFix(**payload.model_dump()),
    )
    return _out(await lists.list_of(session, campaign_id=campaign_id, list_id=list_id))


class ListAddedOut(Strict):
    added: int
    about: ListOut


@router.post(
    "/{list_id}/add",
    response_model=ListAddedOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Add everybody ready on a list to the campaign; the rest stay to be put right",
)
async def add_list(
    campaign_id: UUID, list_id: UUID, session: Session, request: Request, principal: Dispatcher
) -> ListAddedOut:
    assert principal.tenant_id is not None
    result = await lists.add_people(
        session, tenant_id=principal.tenant_id, campaign_id=campaign_id, list_id=list_id
    )
    await _audited(
        session,
        request,
        principal,
        campaign_id,
        "campaign.contacts_added",
        {"from": "list", "list_id": str(list_id), **result},
    )
    return ListAddedOut(
        added=result["added"],
        about=_out(await lists.list_of(session, campaign_id=campaign_id, list_id=list_id)),
    )


class ListRemovedOut(Strict):
    #: People taken off the campaign with it: those nobody had called yet.
    people: int


@router.delete(
    "/{list_id}",
    response_model=ListRemovedOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Remove a list, and with `people` everybody from it who has not been called",
)
async def remove_list(
    campaign_id: UUID,
    list_id: UUID,
    session: Session,
    request: Request,
    principal: Dispatcher,
    people: bool = False,
) -> ListRemovedOut:
    taken_off = await lists.remove(
        session, campaign_id=campaign_id, list_id=list_id, with_people=people
    )
    await _audited(
        session,
        request,
        principal,
        campaign_id,
        "campaign.list_removed",
        {"list_id": str(list_id), "people": taken_off},
    )
    return ListRemovedOut(people=taken_off)


@router.post(
    "/{list_id}/clean.csv",
    # The gate, the emailed code and the audit row of `POST /v1/leads/export.csv`: this file also
    # carries every number in full out of the building. A POST for that code, and it writes nothing.
    openapi_extra=permission_meta("calls:read_raw"),
    summary="Download a list as it was cleaned — full phone numbers, owner-only, audit-logged",
    response_class=Response,
)
async def download_clean_list(
    campaign_id: UUID,
    list_id: UUID,
    session: Session,
    request: Request,
    code: ClientActionCode,
    principal: Annotated[Principal, Depends(requires("calls:read_raw"))],
    x_confirm_action: ConfirmAction = None,
) -> Response:
    if not principal.impersonating:
        await code.require(x_confirm_action, client_confirmation(request, "export_leads"))
    csv, rows = await lists.clean_csv(session, campaign_id=campaign_id, list_id=list_id)
    await write_audit(
        session,
        action="campaign.list_exported",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="campaign",
        object_id=str(campaign_id),
        ip=client_request_ip(request),
        summary={"list_id": str(list_id), "rows": rows},
    )
    return Response(
        content=csv,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="clean-list.csv"'},
    )


__all__ = ["LIST_MAX_BYTES", "router"]
