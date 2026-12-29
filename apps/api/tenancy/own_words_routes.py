"""`/v1/own-words`: what this business calls its people and its bookings (D-1334).

    GET  /v1/own-words   the words in use, on every screen from the menu down
    PUT  /v1/own-words   the owner's own words; null puts the suggested one back

Reading is `org:read`, which every role holds; changing is `org:manage`, as naming the stages is
(`crm/stage_routes`, which is where the stages themselves are named).
"""

from __future__ import annotations

from typing import Annotated, Final

from fastapi import APIRouter, Depends, Request
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.crm.lead_definition import STAGE_KEYS, stage_name
from apps.api.crm.stage_labels import stage_labels
from apps.api.crm.stage_routes import StageKey
from apps.api.tenancy import own_words as service
from apps.api.tenancy.business_copy import capabilities_for

#: The audit action a save writes.
OWN_WORDS_AUDIT: Final = "organization.own_words_set"

router = APIRouter(prefix="/v1/own-words", tags=["account"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]


class WordsOut(Strict):
    """Four words, each as it reads inside a sentence."""

    person: str
    people: str
    booking: str
    bookings: str


class OwnWordsOut(WordsOut):
    #: The words the owner chose. The others were suggested from the business's details, or are
    #: the neutral ones until those are known.
    owner_set: list[service.WordKey] = Field(max_length=len(service.WORD_KEYS))
    #: What each word goes back to when the owner's is cleared.
    suggested: WordsOut
    #: Whether its callers book a time; null until judged.
    takes_bookings: bool | None
    #: Whether somebody who came to their booking has reached the `won` stage; null until
    #: judged.
    arrived_is_won: bool | None
    #: Every stage, by the name this business reads it.
    stages: dict[StageKey, str]


#: Longer than any word taken, so a long one is refused in our own sentence (`word_problem`).
Typed = Annotated[str, Field(max_length=200)]


class OwnWordsIn(Strict):
    """The words to change. One left out stays as it is; null or a blank puts the suggested
    one back."""

    person: Typed | None = None
    people: Typed | None = None
    booking: Typed | None = None
    bookings: Typed | None = None


def _words(words: service.OwnWords) -> dict[str, str]:
    return {key: getattr(words, key) for key in service.WORD_KEYS}


async def _render(session: AsyncSession, principal: Principal) -> OwnWordsOut:
    assert principal.tenant_id is not None
    words, suggested = await service.words_and_suggested(session, principal.tenant_id)
    labels = await stage_labels(session, tenant_id=principal.tenant_id)
    caps = await capabilities_for(session, principal.tenant_id)
    return OwnWordsOut.model_validate(
        {
            **_words(words),
            "owner_set": [key for key in service.WORD_KEYS if key in words.owner_set],
            "suggested": _words(suggested),
            "takes_bookings": caps.takes_bookings.applies,
            "arrived_is_won": words.arrived_is_won,
            "stages": {key: stage_name(key, labels) for key in STAGE_KEYS},
        }
    )


@router.get(
    "",
    response_model=OwnWordsOut,
    openapi_extra=permission_meta("org:read"),
    summary="What this business calls its people, its bookings and their stages",
)
async def get_own_words(
    session: Session, principal: Annotated[Principal, Depends(requires("org:read"))]
) -> OwnWordsOut:
    return await _render(session, principal)


@router.put(
    "",
    response_model=OwnWordsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Change what this business calls its people and its bookings",
    description=(
        "Only the word people read changes, on every screen, alert, email and download; paths "
        "and field names stay the same. A word left out is not touched, and null puts back the "
        "one suggested from the business's details."
    ),
)
async def put_own_words(
    payload: OwnWordsIn,
    session: Session,
    request: Request,
    principal: Annotated[Principal, Depends(requires("org:manage"))],
) -> OwnWordsOut:
    assert principal.tenant_id is not None
    sent = {key: getattr(payload, key) for key in payload.model_fields_set}
    for key, typed in sent.items():
        word = service.in_sentence(typed or "")
        if word and (problem := service.word_problem(word)):
            raise ProblemError(
                kind="validation",
                code="own_word_refused",
                title="This word cannot be used",
                detail=problem,
                fields=[{"field": key, "rule": "own_word", "message": problem}],
            )
    if sent:
        await service.save_own_words(session, tenant_id=principal.tenant_id, words=sent)
        await write_audit(
            session,
            action=OWN_WORDS_AUDIT,
            actor=principal,
            tenant_id=principal.tenant_id,
            object_type="organization",
            object_id=str(principal.tenant_id),
            ip=client_request_ip(request),
            # Which words changed; the words themselves are the business's own.
            summary={"changed": sorted(sent)},
        )
    return await _render(session, principal)


__all__ = ["OWN_WORDS_AUDIT", "OwnWordsIn", "OwnWordsOut", "router"]
