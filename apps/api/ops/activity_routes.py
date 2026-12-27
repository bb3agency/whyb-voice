"""What WHYB Voice's own people did to the platform: the audit log's entries of no one client.

    GET /v1/ops/activity   newest first, `ops:manage`, admin realm

Every act on a setting, a key, a price, a halt or an admin account writes one (`write_audit`),
and `GET /v1/admin/tenants/{id}/activity` shows only the entries of one client. Reading this
writes no entry of its own: it names no client.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.deps import admin_db
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import MAX_OFFSET
from apps.api.ops.config_catalog import FIELD_META

router = APIRouter(prefix="/v1/ops/activity", tags=["ops"])

AdminSession = Annotated[AsyncSession, Depends(admin_db, scope="function")]
Operator = Annotated[Principal, Depends(requires("ops:manage", realm="admin"))]

MAX_PAGE: Final = 100


class PlatformActivityEntryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    at: datetime
    #: The name `write_audit` was called with, such as `platform.config_set`.
    action: str
    object_type: str | None
    object_id: str | None
    #: The object in words, where we have any: a setting's or a key's name, a person's name.
    object_label: str | None
    #: The admin who did it, by name or sign-in address; none for an account no longer held.
    actor_label: str | None
    #: Why, in the words they typed; none where the act asks for none.
    reason: str | None


class PlatformActivityOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entries: list[PlatformActivityEntryOut]
    total: int
    limit: int
    offset: int


#: Our own acts only: the sign-in attempts of strangers carry no client either.
_OURS: Final = "FROM audit_log a WHERE a.tenant_id IS NULL AND a.actor_type = 'admin'"

_PAGE: Final = (
    "SELECT p.id, p.at, p.action, p.object_type, p.object_id, "
    "coalesce(u.name, u.email) AS actor_label, coalesce(o.name, o.email) AS person, r.reason "
    "FROM (SELECT a.id, a.at, a.action, a.object_type, a.object_id, a.actor_id "
    f"{_OURS} ORDER BY a.at DESC, a.id DESC LIMIT :limit OFFSET :offset) p "
    "LEFT JOIN admin_users u ON u.id = p.actor_id "
    "LEFT JOIN audit_reasons r ON r.entry_id = p.id "
    "LEFT JOIN admin_users o ON p.object_type IN ('admin_user', 'auth_subject') "
    "AND o.id::text = p.object_id "
    "ORDER BY p.at DESC, p.id DESC"
)


def _label(object_type: str | None, object_id: str | None) -> str | None:
    if object_type not in ("platform_settings", "platform_secrets") or object_id is None:
        return None
    meta = FIELD_META.get(object_id)
    return None if meta is None else meta.label


@router.get(
    "",
    response_model=PlatformActivityOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="What our own admins did to the platform, and which of them",
)
async def read_platform_activity(
    session: AdminSession,
    _: Operator,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE)] = 25,
    offset: Annotated[int, Query(ge=0, le=MAX_OFFSET)] = 0,
) -> PlatformActivityOut:
    rows = (await session.execute(text(_PAGE), {"limit": limit, "offset": offset})).all()
    total = (await session.execute(text(f"SELECT count(*) {_OURS}"))).scalar_one()
    return PlatformActivityOut(
        entries=[
            PlatformActivityEntryOut(
                id=row.id,
                at=row.at,
                action=row.action,
                object_type=row.object_type,
                object_id=row.object_id,
                object_label=row.person or _label(row.object_type, row.object_id),
                actor_label=row.actor_label,
                reason=row.reason,
            )
            for row in rows
        ],
        total=int(total),
        limit=limit,
        offset=offset,
    )
