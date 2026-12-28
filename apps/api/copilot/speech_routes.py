"""Speaking to Pip (D-1319): one piece of speech in, its words out — both realms.

`copilot/speech.py` says why the provider is called within the request, who may speak and who
pays. The body is the recording itself, not a form: Starlette would spool a form's file to
disk, and nginx is told not to buffer these two paths for the same reason
(`infra/nginx/whyb.conf.template`), so the sound is on no disk of ours.
"""

from __future__ import annotations

from typing import Annotated, Any, Final

from fastapi import APIRouter, Depends, Header, Request

from apps.api.billing.platform_ai import require_platform_ai
from apps.api.compliance.audit import write_audit
from apps.api.copilot import speech
from apps.api.copilot.consent import require_consent
from apps.api.copilot.fair_use import require_copilot_fair_use
from apps.api.copilot.identity import ASSISTANT_NAME
from apps.api.copilot.schemas import CopilotSpeechOut
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.logging import get_logger
from apps.api.core.rbac import permission_meta
from apps.api.db.session import tenant_session, untenanted_session

log = get_logger(__name__)

router = APIRouter(prefix="/v1/copilot/speech", tags=["copilot"])
admin_router = APIRouter(prefix="/v1/admin/copilot/speech", tags=["admin-copilot"])

ClientUser = Annotated[Principal, Depends(requires("copilot:use"))]
AdminUser = Annotated[Principal, Depends(requires("copilot:admin", realm="admin"))]
DeclaredType = Annotated[str, Header(alias="Content-Type", max_length=100)]
DeclaredLength = Annotated[int | None, Header(alias="Content-Length", ge=0)]

_BODY: Final[dict[str, Any]] = {
    "requestBody": {
        "required": True,
        "content": {
            kind: {"schema": {"type": "string", "format": "binary"}}
            for kind in ("audio/webm", "audio/mp4", "audio/ogg")
        },
    }
}

_DESCRIPTION: Final = f"""\
Turn one piece of speech into words for {ASSISTANT_NAME}'s ask box. The body IS the recording,
with `Content-Type` set to the type the browser recorded (`audio/webm`, `audio/mp4` or
`audio/ogg`); at most 30 seconds and 1 MB. Record something longer as several pieces.

`words` is empty when nothing was said. Nothing is asked of {ASSISTANT_NAME}: the person reads
the words, corrects them and sends them with the ask. The sound is not stored.

`copilot_speech_busy` (503) is worth another try with the same recording;
`copilot_speech_unreadable` is not. `copilot_speech_off` (503) while speaking is not switched
on for this console, which the conversation read says beforehand in `speech_available`.\
"""


@router.post(
    "",
    response_model=CopilotSpeechOut,
    openapi_extra={**permission_meta("copilot:use"), **_BODY},
    summary=f"Say something to {ASSISTANT_NAME} — one recording in, its words out",
    description=_DESCRIPTION,
)
async def hear_client(
    request: Request,
    principal: ClientUser,
    content_type: DeclaredType,
    content_length: DeclaredLength = None,
) -> CopilotSpeechOut:
    tenant_id = principal.tenant_id
    assert tenant_id is not None
    speech.require_switched_on("client")
    # Everything that can refuse, before a byte of the sound is read or a rupee spent. The
    # session closes here: none is held while the provider listens.
    async with tenant_session(tenant_id) as session:
        await require_consent(session, tenant_id=tenant_id)
        await require_copilot_fair_use(session, tenant_id=tenant_id)
        await speech.require_client_day(session, tenant_id=tenant_id)
        names = await speech.client_names(session, tenant_id=tenant_id)
    clip = await speech.read_clip(content_type, content_length, request.stream())
    words = await speech.hear(clip, content_type, names=names)
    try:
        await speech.meter_client(tenant_id)
    except Exception:
        # The words are paid for and somebody is waiting for them.
        log.exception("copilot_speech_unmetered", extra={"tenant_id": str(tenant_id)})
    return CopilotSpeechOut(words=words)


@admin_router.post(
    "",
    response_model=CopilotSpeechOut,
    openapi_extra={**permission_meta("copilot:admin"), **_BODY},
    summary=f"Say something to {ASSISTANT_NAME} (admin console)",
    description=_DESCRIPTION,
)
async def hear_operator(
    request: Request,
    principal: AdminUser,
    content_type: DeclaredType,
    content_length: DeclaredLength = None,
) -> CopilotSpeechOut:
    # Resolved by `requires` on the admin realm.
    assert principal.user_id is not None
    speech.require_switched_on("admin")
    async with untenanted_session() as session:
        await require_platform_ai(session)
        await speech.require_operator_day(session, admin_user_id=principal.user_id)
    clip = await speech.read_clip(content_type, content_length, request.stream())
    words = await speech.hear(clip, content_type, names=speech.admin_names())
    try:
        async with untenanted_session() as session:
            await speech.meter_operator(session, admin_user_id=principal.user_id)
            # SEC-COMP §5: every admin-realm act that spends leaves a row. The size, never a word.
            await write_audit(
                session,
                action="admin_copilot.speech_heard",
                actor=principal,
                tenant_id=None,
                object_type="admin_copilot_speech",
                object_id=str(principal.user_id),
                ip=client_request_ip(request),
                summary={"size_bytes": len(clip)},
            )
    except Exception:
        log.exception("copilot_speech_unmetered", extra={"admin_user_id": str(principal.user_id)})
    return CopilotSpeechOut(words=words)


__all__ = ["admin_router", "router"]
