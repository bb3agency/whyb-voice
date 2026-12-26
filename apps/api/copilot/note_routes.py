"""Pip's notes (D-936): what it noticed, read by the panel and the launcher's count.

Client routes share the assistant's door (`copilot:use`, withheld from a view-as session)
and read under the account's RLS. A note belongs to the ACCOUNT, not to one person: the
thing it is about (a waiting lead, the credit) is the account's, so one person dismissing it
puts it away for the team, the way an announcement's dismissal does.

Operators have no notes: their menu counts the clients at risk (D-936).
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.copilot import notes
from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import Permission, permission_meta
from apps.api.core.schemas import Strict as _Strict

router = APIRouter(prefix="/v1", tags=["copilot"])

_USE: Permission = "copilot:use"
_BOARD: Permission = "org:read"

CopilotUser = Annotated[Principal, Depends(requires(_USE))]
BoardReader = Annotated[Principal, Depends(requires(_BOARD, realm="admin"))]
# The notes are the account's, filtered by role, so reading them is an `org:read` like the
# pinned cards: support viewing as the client sees what the client sees. Changing them is not.
NotesReader = Annotated[Principal, Depends(requires(_BOARD))]


class CopilotNoteButtonOut(_Strict):
    #: `open` moves to a screen; `ask` prefills Pip's ask box (never sends it).
    kind: Literal["open", "ask"]
    label: str
    #: For `open`: the screen's name and its route TEMPLATE (`/c/{slug}/leads`), a constant
    #: from the screen inventory. The browser substitutes the slug and checks the result
    #: against its own sidebar before it moves (`lib/copilot/navigate.ts`).
    screen: str | None
    route: str | None
    prompt: str | None


class CopilotNoteOut(_Strict):
    #: A stored note's uuid, or `linked:<kind>` for an item another screen owns.
    id: str
    kind: str
    #: `pip` — Pip noticed it (dismissible); `linked` — another screen's item in Pip's voice.
    source: Literal["pip", "linked"]
    tone: Literal["info", "success", "warning", "critical"]
    line: str
    button: CopilotNoteButtonOut
    created_at: datetime
    unread: bool
    dismissible: bool


class CopilotNotesOut(_Strict):
    notes: list[CopilotNoteOut]
    #: Pip's own notes nobody in the account has seen yet: the launcher's count. Linked items
    #: are left out of it because the bell already counts them.
    unread: int


class CopilotNoteAckOut(_Strict):
    ok: bool


def _out(view: notes.NoteView) -> CopilotNoteOut:
    b = view.button
    return CopilotNoteOut(
        id=view.id,
        kind=view.kind,
        source=view.source,
        tone=view.tone,
        line=view.line,
        button=CopilotNoteButtonOut(
            kind=b.kind, label=b.label, screen=b.screen, route=b.route, prompt=b.prompt
        ),
        created_at=view.created_at,
        unread=view.unread,
        dismissible=view.dismissible,
    )


def _not_found() -> ProblemError:
    # The plain `not_found`, so a neighbour's note id reads exactly like no id at all.
    return ProblemError.not_found("Note")


@router.get(
    "/copilot/notes",
    response_model=CopilotNotesOut,
    openapi_extra=permission_meta(_BOARD),
    summary="What Pip noticed in this account, and the items it repeats from other screens",
)
async def list_copilot_notes(
    session: Annotated[AsyncSession, Depends(db, scope="function")], principal: NotesReader
) -> CopilotNotesOut:
    assert principal.tenant_id is not None
    views = await notes.read_notes(session, tenant_id=principal.tenant_id, role=principal.role)
    return CopilotNotesOut(
        notes=[_out(v) for v in views],
        unread=sum(1 for v in views if v.source == "pip" and v.unread),
    )


@router.post(
    "/copilot/notes/seen",
    response_model=CopilotNoteAckOut,
    openapi_extra=permission_meta(_USE),
    summary="Mark Pip's open notes as seen (the panel was opened)",
)
async def mark_copilot_notes_seen(
    session: Annotated[AsyncSession, Depends(db, scope="function")], principal: CopilotUser
) -> CopilotNoteAckOut:
    del principal
    await notes.mark_seen(session)
    return CopilotNoteAckOut(ok=True)


@router.post(
    "/copilot/notes/{note_id}/dismiss",
    response_model=CopilotNoteAckOut,
    openapi_extra=permission_meta(_USE),
    summary="Put one of Pip's notes away for the account",
)
async def dismiss_copilot_note(
    note_id: UUID,
    session: Annotated[AsyncSession, Depends(db, scope="function")],
    principal: CopilotUser,
) -> CopilotNoteAckOut:
    if not await notes.dismiss(session, note_id=note_id, user_id=principal.client_user_id):
        raise _not_found()
    return CopilotNoteAckOut(ok=True)


@router.post(
    "/copilot/notes/{note_id}/acted",
    response_model=CopilotNoteAckOut,
    openapi_extra=permission_meta(_USE),
    summary="Record that a note's button was pressed",
)
async def mark_copilot_note_acted(
    note_id: UUID,
    session: Annotated[AsyncSession, Depends(db, scope="function")],
    principal: CopilotUser,
) -> CopilotNoteAckOut:
    del principal
    if not await notes.mark_acted(session, note_id=note_id):
        raise _not_found()
    return CopilotNoteAckOut(ok=True)


__all__ = ["CopilotNoteOut", "CopilotNotesOut", "router"]
