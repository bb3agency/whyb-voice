"""The one address a form tool is given (D-1416).

`POST /hooks/v1/form/{webhook_id}?token=…` takes JSON, an ordinary form post or a multipart one.
Most form tools cannot sign or send a header of ours, so the address itself is the secret: kept
sealed like every source's (`ingest/sealed_secret`), replaced by the owner at any time, and carried
in `token`, which nginx's access log leaves out.

WHAT A SENDER LEARNS. An address that does not exist, one switched off and one with a wrong secret
are the same 404. Once it is right, every entry is a plain 200, one we could not use too: a form
tool shows a refusal to the visitor or switches itself off after a few, and the owner reads what
became of an entry on their own pages.
"""

from __future__ import annotations

import hashlib
import hmac
import time
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict

from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.ratelimit import LimitProfile, consume, too_many_requests
from apps.api.core.settings import get_settings
from apps.api.db.session import ingest_config_session
from apps.api.ingest import form_entries, form_intake, meta, portals
from apps.api.ingest.routes import FORM_PREFIX, submission_key
from apps.api.ingest.service import (
    IngestConfig,
    load_config,
    normalize_phone,
    verify_ingest_secret,
)
from apps.api.reliability.service import body_hash

log = get_logger(__name__)

router = APIRouter(prefix="/hooks/v1", tags=["lead-ingest"])


class FormAckOut(BaseModel):
    """The same words for every entry, so a sender learns nothing of the person or the account."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["received"] = "received"


async def _room_for_one_more(config: IngestConfig) -> None:
    most = get_settings().form_entries_per_minute
    decision = await consume(
        LimitProfile("form_entry", per_client=most, per_tenant=None), "form", str(config.id), most
    )
    if not decision.allowed:
        # Not a 200: a form tool sends it again later, and nobody is lost.
        raise too_many_requests(decision)


async def _too_often(config: IngestConfig, phone: str) -> bool:
    """One number filling one form again and again. Counted under a hash only this source's secret
    makes, so the counter holds nobody's number."""
    most = get_settings().form_entries_per_phone_per_hour
    who = hmac.new(config.secret_ref.encode(), phone.encode(), hashlib.sha256).hexdigest()[:32]
    decision = await consume(
        LimitProfile("form_phone", per_client=most, per_tenant=None, window_s=3600),
        "phone",
        f"{config.id}.{who[:24]}",
        most,
    )
    return not decision.allowed


@router.post(
    f"/{FORM_PREFIX}/{{webhook_id}}",
    response_model=FormAckOut,
    summary="One entry of a website form, from any form tool (D-1416)",
    description=(
        "The address shown once when a website form is linked. Takes JSON, "
        "`application/x-www-form-urlencoded` or `multipart/form-data`. Every entry sent to a "
        "right address is answered 200; what became of it is on the account's own pages."
    ),
)
async def form_entry(webhook_id: UUID, request: Request) -> FormAckOut:
    received_at = time.time()
    async with ingest_config_session(webhook_id) as session:
        config = await load_config(session, webhook_id)
    presented = request.query_params.get(portals.TOKEN_PARAM) or ""
    known = config is not None and config.entry_kind == "address"
    if config is None or not known:
        # The comparison an address that exists would have had.
        hmac.compare_digest(hashlib.sha256(presented.encode()).digest(), bytes(32))
        raise ProblemError.not_found("Source")
    if not verify_ingest_secret(config, presented):
        # Most often the owner replaced the address and the form still sends to the old one.
        alert("ROUTE_HANDLER", "form_address_bad_token", webhook_id=str(webhook_id))
        raise ProblemError.not_found("Source")
    await _room_for_one_more(config)

    raw = await meta.read_bounded_body(request)
    if raw is None:
        raise ProblemError(
            kind="validation",
            code="payload_too_large",
            title="Entry too large",
            detail="This entry is larger than a form's answers should be.",
            status=413,
        )
    entry = await form_entries.read(raw, request.headers.get("content-type", ""))
    fields = entry.fields if entry is not None else {}
    reading = await form_intake.learn(config, fields) if fields else config
    phone = normalize_phone(fields.get(str(reading.mapping.get("phone") or ""), ""))
    if phone is not None and await _too_often(config, phone):
        log.warning("form_entries_from_one_phone", extra={"webhook_id": str(webhook_id)})
        return FormAckOut()
    digest = body_hash(fields) if fields else hashlib.sha256(raw).hexdigest()
    key = entry.key if entry is not None else None
    taken = await form_intake.take(
        reading,
        fields,
        event_key=key
        or (lambda session: submission_key(session, provider=f"ingest:{config.id}", digest=digest)),
        received_at=received_at,
        submitted_at=entry.sent_at if entry is not None else None,
    )
    log.info("form_entry_taken", extra={"webhook_id": str(webhook_id), "outcome": taken})
    return FormAckOut()


__all__ = ["router"]
