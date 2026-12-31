"""Setting DigiLocker up from the console (D-1213).

    GET  /v1/ops/digilocker         the address to register, and what is still missing
    POST /v1/ops/digilocker/check   does DigiLocker take our credentials (audited)

The ID, the secret and the switch are ordinary settings (`digilocker_client_id`,
`digilocker_client_secret`, `kyc_verification_provider`), changed where every other one is.
Checking sends nothing about any person (`DigiLocker.check_credentials`).
"""

from __future__ import annotations

from typing import Annotated, Final

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.compliance.kyc_providers.registry import digilocker_adapter
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.console_links import digilocker_return_address
from apps.api.core.context import Principal
from apps.api.core.deps import global_db
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings

router = APIRouter(prefix="/v1/ops/digilocker", tags=["ops"])

GlobalSession = Annotated[AsyncSession, Depends(global_db, scope="function")]
Operator = Annotated[Principal, Depends(requires("platform:config", realm="admin"))]


class DigiLockerSetupOut(Strict):
    #: Registered at DigiLocker exactly as it stands.
    return_address: str
    #: What still has to be saved here, in order, in plain words.
    missing: list[str]
    #: Clients are offered it now.
    offered: bool


class DigiLockerCheckOut(Strict):
    ok: bool
    #: What DigiLocker said, in plain words.
    said: str


_SAID: Final = {
    "accepted": "DigiLocker accepted the ID and secret. Only a real check shows that its "
    "answers reach us, so do one yourself before a client does.",
    "refused": "DigiLocker refused the ID or the secret. Copy both again from the partner "
    "portal and save them.",
    "unreachable": "DigiLocker did not give an answer we can use. Try again in a few minutes.",
}


def _missing() -> list[str]:
    settings = get_settings()
    return [
        words
        for value, words in (
            (
                settings.digilocker_client_id,
                "Save DigiLocker: our ID.",
            ),
            (settings.digilocker_client_secret, "Save the DigiLocker client secret."),
        )
        if not value
    ]


@router.get(
    "",
    response_model=DigiLockerSetupOut,
    openapi_extra=permission_meta("platform:config"),
    summary="What DigiLocker still needs, and the address to register with it",
)
async def digilocker_setup(principal: Operator) -> DigiLockerSetupOut:
    del principal
    missing = _missing()
    return DigiLockerSetupOut(
        return_address=digilocker_return_address(),
        missing=missing,
        offered=not missing and get_settings().kyc_verification_provider == "digilocker",
    )


@router.post(
    "/check",
    response_model=DigiLockerCheckOut,
    openapi_extra=permission_meta("platform:config"),
    summary="Ask DigiLocker whether it accepts the saved client ID and secret",
)
async def check_digilocker(
    session: GlobalSession, request: Request, principal: Operator
) -> DigiLockerCheckOut:
    adapter = digilocker_adapter()
    if adapter is None:
        return DigiLockerCheckOut(ok=False, said=" ".join(_missing()))
    said = await adapter.check_credentials()
    await write_audit(
        session,
        action="ops.digilocker_checked",
        actor=principal,
        object_type="platform_config",
        object_id="digilocker",
        ip=client_request_ip(request),
        summary={"outcome": said},
    )
    return DigiLockerCheckOut(ok=said == "accepted", said=_SAID[said])


__all__ = ["router"]
