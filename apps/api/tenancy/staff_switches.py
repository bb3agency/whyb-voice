"""What the owner lets the account's staff do beyond the staff role (D-1305).

Two switches on the Team screen: call one person, and play a recording. Each is one permission
(`core/rbac.STAFF_SWITCHES`), off until the owner turns it on, for every member of staff alike, and
read with the membership on every request, so turning one off takes effect at the next press.
Campaigns, taking a number off the do-not-call list (any member may add one, D-1372), saving a
recording as a file, exports and full transcripts stay the owner's whatever is on. Adding
knowledge is its own switch, on the Knowledge screen (`kb/curation.py`).
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict

router = APIRouter(prefix="/v1/organization/staff-switches", tags=["tenancy"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]


class StaffSwitches(Strict):
    may_place_calls: bool
    may_play_recordings: bool


class StaffSwitchesIn(Strict):
    """The switches to change. One left out stays as it is, so a screen that has not yet seen
    another change cannot undo it."""

    may_place_calls: bool | None = None
    may_play_recordings: bool | None = None


async def _read(session: AsyncSession, tenant_id: UUID, *, held: bool = False) -> StaffSwitches:
    row = (
        await session.execute(
            text(
                "SELECT staff_may_place_calls, staff_may_play_recordings FROM organizations "
                "WHERE id = :tid" + (" FOR NO KEY UPDATE" if held else "")
            ),
            {"tid": tenant_id},
        )
    ).one()
    return StaffSwitches(may_place_calls=row[0], may_play_recordings=row[1])


@router.get(
    "",
    response_model=StaffSwitches,
    openapi_extra=permission_meta("org:read"),
    summary="What this account's staff may do beyond their role",
)
async def read_staff_switches(
    session: Session, principal: Annotated[Principal, Depends(requires("org:read"))]
) -> StaffSwitches:
    assert principal.tenant_id is not None
    return await _read(session, principal.tenant_id)


@router.put(
    "",
    response_model=StaffSwitches,
    openapi_extra=permission_meta("org:manage"),
    summary="Let staff call one person, or play recordings; a switch left out stays as it is",
)
async def set_staff_switches(
    payload: StaffSwitchesIn,
    session: Session,
    request: Request,
    principal: Annotated[Principal, Depends(requires("org:manage"))],
) -> StaffSwitches:
    # Who may do what in the account is the owner's to say, as its members are.
    assert_view_as_may(principal, "org.membership")
    assert principal.tenant_id is not None
    before = await _read(session, principal.tenant_id, held=True)
    after = before.model_copy(update=payload.model_dump(exclude_none=True))
    if after != before:
        await session.execute(
            text(
                "UPDATE organizations SET staff_may_place_calls = :calls, "
                "staff_may_play_recordings = :recordings, updated_at = now() WHERE id = :tid"
            ),
            {
                "tid": principal.tenant_id,
                "calls": after.may_place_calls,
                "recordings": after.may_play_recordings,
            },
        )
        await write_audit(
            session,
            action="organization.staff_switches_set",
            actor=principal,
            tenant_id=principal.tenant_id,
            object_type="organization",
            object_id=str(principal.tenant_id),
            ip=client_request_ip(request),
            summary={"from": before.model_dump(), "to": after.model_dump()},
        )
    return after


__all__ = ["StaffSwitches", "router"]
