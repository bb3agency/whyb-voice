"""The forms linked to a campaign: see them, link one, give one back (D-1416).

A form is a lead source of the account, so whoever may change those (`org:manage`) may link one;
anybody who sees the campaign's people sees its forms and their counts, and no secret is in either.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import oauth
from apps.api.actions.routes import sheets_token, vendor_unreachable
from apps.api.campaigns import forms
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.ingest import form_entries, form_sheets
from apps.api.ingest.routes import SOURCE_NAME_MAX, push_path
from apps.api.ingest.service import create_lead_source

router = APIRouter(prefix="/v1/campaigns/{campaign_id}/forms", tags=["campaigns"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Manager = Annotated[Principal, Depends(requires("org:manage"))]
#: The Google connection is the owner's own, so an operator looking in does not open it.
Owner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]

Name = Annotated[str, Field(min_length=1, max_length=SOURCE_NAME_MAX)]
FieldName = Annotated[str, Field(min_length=1, max_length=form_entries.MAX_NAME)]

WEBSITE_SOURCE: Final = "website_form"


class FormOut(Strict):
    id: UUID
    #: The owner's own name for it; null when they gave none.
    name: str | None
    source: str
    kind: Literal["google_form", "website", "other"]
    #: Switched on. One that is off brings nobody and keeps the campaign open for nobody.
    active: bool
    #: Times it was filled in, in all and today (India).
    entries: int
    entries_today: int
    last_entry_at: datetime | None
    #: Its people still to be called, and how many of them on a later day, today being full.
    waiting: int
    waiting_for_a_day: int
    daily_limit: int
    #: Its people the time to call passed for.
    late: int
    #: Why it cannot be read now, in words for the owner; null when it can.
    problem: str | None
    #: The fields it came with, and which of them is which of ours.
    fields: list[str] = Field(max_length=form_entries.MAX_FIELDS)
    mapping: dict[str, str]


class FormsOut(Strict):
    forms: list[FormOut] = Field(max_length=forms.MAX_LINKED)
    #: Why no form can be linked to this campaign; null when one can.
    refusal: str | None


@router.get(
    "",
    response_model=FormsOut,
    openapi_extra=permission_meta("leads:read"),
    summary="The forms linked to this campaign, and how many people each brought",
)
async def linked_forms(campaign_id: UUID, session: Session, _: Reader) -> FormsOut:
    refusal, found = await forms.linked(session, campaign_id)
    return FormsOut(
        refusal=refusal,
        forms=[
            FormOut(
                id=form.id,
                name=form.name,
                source=form.source,
                kind=_KINDS.get(form.entry_kind, "other"),
                active=form.active,
                entries=form.entries,
                entries_today=form.entries_today,
                last_entry_at=form.last_entry_at,
                waiting=form.waiting,
                waiting_for_a_day=form.waiting_for_a_day,
                daily_limit=form.daily_limit,
                late=form.late,
                problem=form_sheets.PROBLEMS.get(form.problem) if form.problem else None,
                fields=form.fields,
                mapping=form.mapping,
            )
            for form in found
        ],
    )


_KINDS: Final[dict[str, Literal["google_form", "website", "other"]]] = {
    "sheet": "google_form",
    "address": "website",
}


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


class WebsiteFormIn(Strict):
    name: Name


class WebsiteFormOut(Strict):
    """The one moment the address is shown: it is the form's whole secret."""

    id: UUID
    push_path: str


@router.post(
    "/website",
    response_model=WebsiteFormOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Link a website form: one address to paste into any form tool, shown once",
)
async def link_website_form(
    campaign_id: UUID,
    payload: WebsiteFormIn,
    session: Session,
    request: Request,
    principal: Manager,
) -> WebsiteFormOut:
    assert principal.tenant_id is not None
    await forms.assert_linkable(session, campaign_id)
    source_id, secret = await create_lead_source(
        session,
        tenant_id=principal.tenant_id,
        source=WEBSITE_SOURCE,
        # What the form calls each thing is learnt from the first entry it sends.
        mapping={},
        supplied_secret=None,
        name=payload.name,
        entry_kind="address",
    )
    await forms.link(session, source_id=source_id, campaign_id=campaign_id)
    await _audited(
        session,
        request,
        principal,
        campaign_id,
        "campaign.form_linked",
        {"source_id": str(source_id), "kind": "website"},
    )
    path = push_path(source_id, WEBSITE_SOURCE, secret, "address")
    assert path is not None
    return WebsiteFormOut(id=source_id, push_path=path)


class SheetIn(Strict):
    credential_id: UUID
    spreadsheet_id: str = Field(pattern=r"^[A-Za-z0-9_-]{20,200}$")


class FormSheetTabOut(Strict):
    name: str
    columns: list[str]
    #: Our reading of the columns: `phone`, `name` or `first_name` and `last_name`,
    #: `consent_field`; one we could not tell is absent.
    suggestion: dict[str, str]


class FormSheetTabsOut(Strict):
    """The tabs of the spreadsheet that hold a Google Form's answers. Names only, no answer."""

    tabs: list[FormSheetTabOut]


@router.post(
    "/google-sheet/read",
    response_model=FormSheetTabsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="See which columns a Google Form's sheet has, before linking it",
)
async def read_form_sheet(
    campaign_id: UUID, payload: SheetIn, session: Session, principal: Owner
) -> FormSheetTabsOut:
    await forms.assert_linkable(session, campaign_id)
    token = await sheets_token(session, principal, payload.credential_id)
    async with form_sheets.google() as client:
        try:
            found = await form_sheets.look(
                spreadsheet_id=payload.spreadsheet_id, token=token, client=client
            )
        except (form_sheets.SheetAwayError, form_sheets.SheetRefusedError) as exc:
            raise _unreadable(exc) from exc
    if not found.tabs:
        raise ProblemError.business_rule("not_a_forms_sheet", form_sheets.NOT_A_FORMS_SHEET)
    return FormSheetTabsOut(
        tabs=[
            FormSheetTabOut(name=tab.name, columns=tab.columns, suggestion=tab.suggestion)
            for tab in found.tabs
        ]
    )


def _unreadable(exc: Exception) -> ProblemError:
    if isinstance(exc, form_sheets.SheetRefusedError):
        return ProblemError.business_rule(
            "form_sheet_unreadable", form_sheets.PROBLEMS[exc.problem]
        )
    return vendor_unreachable(oauth.label("google_sheets"))


class LinkSheetIn(SheetIn):
    worksheet: str = Field(min_length=1, max_length=200)
    name: Name
    phone: FieldName
    #: The column of the whole name, or of the first and the last name.
    person: FieldName | None = None
    first_name: FieldName | None = None
    last_name: FieldName | None = None
    #: The column of their answer to "May we call you?".
    consent: FieldName | None = None

    def mapping(self) -> dict[str, str]:
        ours = {
            "phone": self.phone,
            "name": self.person,
            "first_name": self.first_name,
            "last_name": self.last_name,
            "consent_field": self.consent,
        }
        return {key: value for key, value in ours.items() if value}


class FormLinkedOut(Strict):
    id: UUID


@router.post(
    "/google-sheet/link",
    response_model=FormLinkedOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Link a Google Form by the sheet it saves to; only answers after this are taken",
)
async def link_form_sheet(
    campaign_id: UUID,
    payload: LinkSheetIn,
    session: Session,
    request: Request,
    principal: Owner,
) -> FormLinkedOut:
    assert principal.tenant_id is not None
    await forms.assert_linkable(session, campaign_id)
    token = await sheets_token(session, principal, payload.credential_id)
    async with form_sheets.google() as client:
        try:
            zone = await form_sheets.zone_of(
                spreadsheet_id=payload.spreadsheet_id, token=token, client=client
            )
            grid = await form_sheets.whole_tab(
                spreadsheet_id=payload.spreadsheet_id,
                worksheet=payload.worksheet,
                token=token,
                client=client,
            )
        except (form_sheets.SheetAwayError, form_sheets.SheetRefusedError) as exc:
            raise _unreadable(exc) from exc
    source_id = await form_sheets.link(
        session,
        tenant_id=principal.tenant_id,
        campaign_id=campaign_id,
        credential_id=payload.credential_id,
        spreadsheet_id=payload.spreadsheet_id,
        worksheet=payload.worksheet,
        name=payload.name,
        mapping=payload.mapping(),
        time_zone=zone,
        grid=grid,
    )
    await _audited(
        session,
        request,
        principal,
        campaign_id,
        "campaign.form_linked",
        {"source_id": str(source_id), "kind": "google_form"},
    )
    return FormLinkedOut(id=source_id)


@router.put(
    "/{webhook_id}",
    status_code=204,
    openapi_extra=permission_meta("org:manage"),
    summary="Move a lead source of the account into this campaign, which alone calls its people",
)
async def link_source(
    campaign_id: UUID, webhook_id: UUID, session: Session, request: Request, principal: Manager
) -> None:
    before = await forms.link(session, source_id=webhook_id, campaign_id=campaign_id)
    if before != campaign_id:
        await _audited(
            session,
            request,
            principal,
            campaign_id,
            "campaign.form_linked",
            {"source_id": str(webhook_id), "was_in": str(before) if before else None},
        )


@router.delete(
    "/{webhook_id}",
    status_code=204,
    openapi_extra=permission_meta("org:manage"),
    summary="Give a form back to the account's own new-people calls",
    description=(
        "Who it brought already stays on the campaign and is called by it. From now on the "
        "account's own new-people calls take whoever fills it in."
    ),
)
async def unlink_source(
    campaign_id: UUID, webhook_id: UUID, session: Session, request: Request, principal: Manager
) -> None:
    if await forms.unlink(session, source_id=webhook_id, campaign_id=campaign_id):
        await _audited(
            session,
            request,
            principal,
            campaign_id,
            "campaign.form_unlinked",
            {"source_id": str(webhook_id)},
        )
        return
    raise ProblemError.not_found("Form")


__all__ = ["router"]
