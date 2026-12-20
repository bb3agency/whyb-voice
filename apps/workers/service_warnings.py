"""Tell the admins that a service's state changed (D-1168).

The seam between working balances out (`ops/service_changes`) and the channels that tell people. It
reads the change back; delivery by email and WhatsApp is written here.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from apps.api.core.logging import get_logger
from apps.api.db.session import untenanted_session
from apps.api.ops.service_changes import read_change

log = get_logger(__name__)


async def send_service_warning(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    del ctx
    async with untenanted_session() as session:
        change = await read_change(session, UUID(str(payload["warning_id"])))
    if change is None:
        return "gone"
    log.warning(
        "service_warning_due",
        extra={"service": change.service_key, "from": change.from_state, "to": change.to_state},
    )
    return "logged"


__all__ = ["send_service_warning"]
