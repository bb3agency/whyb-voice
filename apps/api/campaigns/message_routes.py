"""The message a campaign plays instead of its agent talking (`campaigns/played_message`, D-1335)"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import played_message
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.client_features import refuse_switched_off
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import permission_meta
from apps.api.core.settings import get_settings
from apps.api.core.upload_route import UploadRoute
from apps.api.db.base import uuid7
from apps.api.teach.routes import read_bounded_upload
from apps.workers.storage import campaign_message_key, presigned_url, store_campaign_message

router = APIRouter(prefix="/v1/campaigns", tags=["campaigns"], route_class=UploadRoute)
Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Dispatcher = Annotated[Principal, Depends(requires("leads:dispatch"))]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PlayedMessageOut(_Strict):
    id: UUID
    source: Literal["typed", "recording"]
    status: Literal["making", "ready", "failed"]
    #: Why it could not be made, in words for its owner.
    problem: str | None
    #: The typed words, or what was heard in the recording once it is ready.
    words: str | None
    voice_id: str | None
    voice_name: str | None
    file_name: str | None
    seconds: float | None
    #: Its loudness along its length, 0 to 100, for drawing it.
    bars: list[int]
    #: Where to play it, for a short while.
    audio_url: str | None
    created_at: datetime


class CampaignPlaysOut(_Strict):
    #: Playing a message may be chosen. False while WHYB Voice has it off: a campaign that already
    #: plays one is held, and may still be given back to its agent.
    offered: bool
    plays_message: bool
    #: What its calls play now.
    message: PlayedMessageOut | None
    #: The newest one while it is being made, or when it could not be.
    making: PlayedMessageOut | None
    can_change: bool
    #: The AI sentence a typed message starts with; null while the account's notice is off.
    begins_with: str | None
    max_chars: int
    max_seconds: int
    max_upload_bytes: int
    #: A call costs `step_inr` for each started `step_seconds`.
    step_seconds: int
    step_inr: Decimal


class CampaignPlaysIn(_Strict):
    plays_message: bool


class TypedMessageIn(_Strict):
    #: Bounded again by the console's `played_message_max_chars`.
    words: str = Field(min_length=1, max_length=10_000)
    voice_id: str = Field(min_length=1, max_length=200)


def _shown(message: played_message.Message | None) -> PlayedMessageOut | None:
    if message is None:
        return None
    playable = message.state == "ready" and message.audio_key is not None
    return PlayedMessageOut(
        id=message.id,
        source=message.source,
        status=message.state,
        problem=played_message.PROBLEMS[message.problem] if message.problem else None,
        words=message.body,
        voice_id=message.voice_id,
        voice_name=message.voice_name,
        file_name=message.file_name,
        seconds=float(message.seconds) if message.seconds is not None else None,
        bars=list(message.bars),
        audio_url=presigned_url(message.audio_key, disposition="inline")
        if playable and message.audio_key
        else None,
        created_at=message.created_at,
    )


async def _out(session: AsyncSession, principal: Principal, campaign_id: UUID) -> CampaignPlaysOut:
    assert principal.tenant_id is not None
    view = await played_message.read_view(
        session, tenant_id=principal.tenant_id, campaign_id=campaign_id
    )
    settings = get_settings()
    return CampaignPlaysOut(
        offered=played_message.offered(),
        plays_message=view.plays_message,
        message=_shown(view.message),
        making=_shown(view.making),
        can_change=view.can_change,
        begins_with=view.begins_with,
        max_chars=settings.played_message_max_chars,
        max_seconds=settings.played_message_max_seconds,
        max_upload_bytes=played_message.most_upload_bytes(),
        step_seconds=settings.played_message_step_seconds,
        step_inr=settings.played_message_step_inr,
    )


async def _record(
    session: AsyncSession,
    principal: Principal,
    request: Request,
    campaign_id: UUID,
    action: str,
    summary: dict[str, str],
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
    "/{campaign_id}/message",
    response_model=CampaignPlaysOut,
    openapi_extra=permission_meta("leads:read"),
    summary="Whether this campaign plays a message, and the message",
)
async def read_message(campaign_id: UUID, session: Session, principal: Reader) -> CampaignPlaysOut:
    return await _out(session, principal, campaign_id)


@router.put(
    "/{campaign_id}/plays",
    response_model=CampaignPlaysOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Let the agent talk on this campaign's calls, or play the message instead",
    description=(
        "Takes effect from the next call, whatever state the campaign is in. The goal, files, "
        "script and notes are kept as they are and used again when the agent talks."
    ),
)
async def choose_plays(
    campaign_id: UUID,
    payload: CampaignPlaysIn,
    request: Request,
    session: Session,
    principal: Dispatcher,
) -> CampaignPlaysOut:
    await played_message.set_plays(
        session, campaign_id=campaign_id, plays_message=payload.plays_message
    )
    await _record(
        session,
        principal,
        request,
        campaign_id,
        "campaign.plays_message_changed",
        {"plays_message": str(payload.plays_message)},
    )
    return await _out(session, principal, campaign_id)


@router.post(
    "/{campaign_id}/message",
    response_model=CampaignPlaysOut,
    status_code=202,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Make a message from typed words, in one of our voices",
)
async def type_message(
    campaign_id: UUID,
    payload: TypedMessageIn,
    request: Request,
    session: Session,
    principal: Dispatcher,
) -> CampaignPlaysOut:
    assert principal.tenant_id is not None
    message_id = await played_message.make_typed(
        session,
        tenant_id=principal.tenant_id,
        campaign_id=campaign_id,
        words=payload.words,
        voice_id=payload.voice_id,
        by=principal.user_id,
    )
    await _record(
        session,
        principal,
        request,
        campaign_id,
        "campaign.message_made",
        {"message_id": str(message_id), "source": "typed"},
    )
    return await _out(session, principal, campaign_id)


@router.post(
    "/{campaign_id}/message/recording",
    response_model=CampaignPlaysOut,
    status_code=202,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Use a recording as this campaign's message",
    description=(
        "A WAV file: one channel, 16 bits, 8,000, 16,000 or 24,000 samples a second. The website "
        "turns any recording a browser can read into one before it sends it."
    ),
)
async def upload_message(
    campaign_id: UUID,
    request: Request,
    session: Session,
    principal: Dispatcher,
    file: Annotated[UploadFile, File()],
    file_name: Annotated[str, Form(max_length=300)] = "",
) -> CampaignPlaysOut:
    assert principal.tenant_id is not None
    # Asked first, so nothing of a campaign that is not theirs is read or stored.
    if not played_message.offered():
        raise refuse_switched_off()
    await played_message.read_view(session, tenant_id=principal.tenant_id, campaign_id=campaign_id)
    sound = await read_bounded_upload(
        file,
        played_message.most_upload_bytes(),
        remediation="Record a shorter message, or type the words for one of our voices to say.",
    )
    played_message.refuse_unplayable(sound)
    message_id = uuid7()
    await store_campaign_message(
        campaign_message_key(
            tenant_id=principal.tenant_id, message_id=message_id, slot="recording"
        ),
        sound,
    )
    await played_message.make_recording(
        session,
        tenant_id=principal.tenant_id,
        campaign_id=campaign_id,
        message_id=message_id,
        file_name=file_name or file.filename or "",
        by=principal.user_id,
    )
    await _record(
        session,
        principal,
        request,
        campaign_id,
        "campaign.message_made",
        {"message_id": str(message_id), "source": "recording"},
    )
    return await _out(session, principal, campaign_id)


__all__ = ["router"]
