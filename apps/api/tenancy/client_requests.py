"""A client asking us for something, and our yes or no (D-1225, founder 26 Dec 2026).

Every "Ask us" in the client console that a yes can answer is one of these. It is
`tenancy/call_line_requests` made general: calls at once keep their own table because a request
for them carries numbers and is closed by the raise itself, and the console shows both the same way.

    open ──(an operator says yes)──▶ done
         ├─(an operator says no, with a reason the client reads)──▶ declined
         └─(the client takes it back)──▶ withdrawn

What a yes does is the kind's (`client_request_kinds.KINDS`): it opens something the feature reads
from here (`is_open`), makes a change in the transaction that answers the request, or records that
a person has done it.

* **One open request per client, kind and subject**, held by the unique partial index: the insert
  is `ON CONFLICT DO NOTHING`, and a second tap is answered with the request already open.
* **Operators are told through the outbox** (`OPERATOR_NOTICE_JOB`, keyed on the request), in the
  transaction that opened it. The console's bell reads the open requests themselves.
* **The client is told on its bell** from the answered row, for `NOTICE_DAYS`, and the same row is
  what the place that asked shows.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.tenancy.call_line_requests import clean_text
from apps.api.tenancy.client_request_kinds import KINDS, RequestKind
from apps.api.tenancy.models import CLIENT_REQUEST_TEXT_MAX

log = get_logger(__name__)

#: The ARQ name of `workers/client_requests.notify_client_request`.
OPERATOR_NOTICE_JOB: Final = "notify_client_request"

#: How long an answer stays on the client's bell and where it was asked.
NOTICE_DAYS: Final = 7

#: After a no, how long before the same thing may be asked again: each request emails every
#: operator, so asking again at once would be the same question twice.
ASK_AGAIN_AFTER: Final = timedelta(days=1)

#: Requests one client may have waiting at once.
MAX_OPEN: Final = 20

RequestStatus = Literal["open", "done", "declined", "withdrawn"]


@dataclass(frozen=True, slots=True)
class ClientAsk:
    id: UUID
    #: A `RequestKind`, or one an older build offered.
    kind: str
    subject: str
    subject_label: str | None
    note: str | None
    status: RequestStatus
    requested_by: UUID | None
    created_at: datetime
    resolved_at: datetime | None
    answer: str | None


_COLUMNS = (
    "id, kind, subject, subject_label, note, status, requested_by, created_at, resolved_at, answer"
)


def _ask(row: Any) -> ClientAsk:
    return ClientAsk(
        id=UUID(str(row[0])),
        kind=str(row[1]),
        subject=str(row[2]),
        subject_label=row[3],
        note=row[4],
        status=row[5],
        requested_by=UUID(str(row[6])) if row[6] is not None else None,
        created_at=row[7],
        resolved_at=row[8],
        answer=row[9],
    )


def _opening_kinds() -> list[str]:
    return [key for key, kind in KINDS.items() if kind.how == "opens"]


async def is_open(session: AsyncSession, kind: RequestKind) -> bool:
    """Whether we said yes to an `opens` kind for the session's own account."""
    assert KINDS[kind].how == "opens"
    row = (
        await session.execute(
            text("SELECT 1 FROM client_requests WHERE kind = :kind AND status = 'done' LIMIT 1"),
            {"kind": kind},
        )
    ).first()
    return row is not None


async def current(session: AsyncSession, *, tenant_id: UUID) -> list[ClientAsk]:
    """What the client console shows beside each "Ask us": every open request, every answer of the
    last `NOTICE_DAYS`, and each thing we have opened. The newest one of each kind and subject."""
    rows = await session.execute(
        text(
            f"SELECT DISTINCT ON (kind, subject) {_COLUMNS} FROM client_requests "
            "WHERE tenant_id = :tid AND status <> 'withdrawn' AND (status = 'open' "
            "OR resolved_at > now() - make_interval(days => :days) "
            "OR (status = 'done' AND kind = ANY(:opens))) "
            "ORDER BY kind, subject, (status = 'open') DESC, created_at DESC LIMIT 200"
        ),
        {"tid": tenant_id, "days": NOTICE_DAYS, "opens": _opening_kinds()},
    )
    return [_ask(r) for r in rows.all()]


async def answered_recently(session: AsyncSession, *, limit: int) -> list[ClientAsk]:
    """The answers the client's bell carries, newest first. Tenant session."""
    rows = await session.execute(
        text(
            f"SELECT {_COLUMNS} FROM client_requests WHERE status IN ('done', 'declined') "
            "AND resolved_at > now() - make_interval(days => :days) "
            "ORDER BY resolved_at DESC LIMIT :lim"
        ),
        {"days": NOTICE_DAYS, "lim": limit},
    )
    return [_ask(r) for r in rows.all()]


async def read_open(
    session: AsyncSession, *, tenant_id: UUID, request_id: UUID
) -> ClientAsk | None:
    row = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM client_requests "
                "WHERE id = :rid AND tenant_id = :tid AND status = 'open'"
            ),
            {"rid": request_id, "tid": tenant_id},
        )
    ).first()
    return _ask(row) if row is not None else None


async def _open_for(
    session: AsyncSession, *, tenant_id: UUID, kind: RequestKind, subject: str
) -> ClientAsk | None:
    row = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM client_requests WHERE tenant_id = :tid "
                "AND kind = :kind AND subject = :subject AND status = 'open'"
            ),
            {"tid": tenant_id, "kind": kind, "subject": subject},
        )
    ).first()
    return _ask(row) if row is not None else None


async def waiting_since(
    session: AsyncSession, *, tenant_id: UUID, kind: RequestKind
) -> ClientAsk | None:
    """The open request of a kind that is about the whole account, where the screen that does the
    work shows it."""
    return await _open_for(session, tenant_id=tenant_id, kind=kind, subject="")


async def settle_with_offer(session: AsyncSession, *, tenant_id: UUID, admin_id: UUID) -> None:
    """An offer of a lower price answers the request for one (D-1326). Sent without being asked, it
    leaves an answered request of its own, which is what puts "Your offer is ready" on the client's
    bell."""
    waiting = await _open_for(session, tenant_id=tenant_id, kind="commitment", subject="")
    if waiting is not None:
        await _close(
            session,
            tenant_id=tenant_id,
            request_id=waiting.id,
            admin_id=admin_id,
            status="done",
            answer=None,
        )
        return
    await session.execute(
        text(
            "INSERT INTO client_requests (id, tenant_id, kind, subject, status, resolved_at, "
            "resolved_by, created_at, updated_at) VALUES (:id, :tid, 'commitment', '', 'done', "
            "now(), :admin, now(), now())"
        ),
        {"id": uuid7(), "tid": tenant_id, "admin": admin_id},
    )


def _note(kind: RequestKind, value: str | None) -> str | None:
    note = clean_text(value)
    if KINDS[kind].note == "none":
        return None
    if note is None and KINDS[kind].note == "required":
        raise ProblemError(
            kind="validation",
            code="client_request_note_missing",
            title="Tell us what you need",
            detail="Write it in a few words, then send.",
            fields=[{"field": "note", "rule": "required", "message": "Required."}],
        )
    if note is not None and len(note) > CLIENT_REQUEST_TEXT_MAX:
        raise ProblemError(
            kind="validation",
            code="client_request_note_too_long",
            title="The note is too long",
            detail=f"Keep it under {CLIENT_REQUEST_TEXT_MAX} characters.",
            fields=[{"field": "note", "rule": "max_length", "message": "Too long."}],
        )
    return note


async def ask(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    user_id: UUID,
    kind: RequestKind,
    subject: str,
    note: str | None,
) -> tuple[ClientAsk, bool]:
    """Open a request, or answer with the one already open. `(request, created)`; operators are
    owed a notice only for a request this call created."""
    spec = KINDS[kind]
    label: str | None = None
    if spec.subject is not None:
        subject, label = await spec.subject(session, tenant_id, subject)
    else:
        subject = ""
    already = await _open_for(session, tenant_id=tenant_id, kind=kind, subject=subject)
    if already is not None:
        return already, False
    if spec.how == "opens" and await is_open(session, kind):
        raise ProblemError.conflict(
            "client_request_already_open_to_you",
            "You have this already.",
            remediation="Reload the page to see it.",
        )
    kept = _note(kind, note)
    waiting, declined_lately = (
        await session.execute(
            text(
                "SELECT count(*) FILTER (WHERE status = 'open'), "
                "count(*) FILTER (WHERE status = 'declined' AND kind = :kind "
                "AND subject = :subject AND resolved_at > now() - make_interval(secs => :s)) "
                "FROM client_requests WHERE tenant_id = :tid"
            ),
            {
                "tid": tenant_id,
                "kind": kind,
                "subject": subject,
                "s": ASK_AGAIN_AFTER.total_seconds(),
            },
        )
    ).one()
    if declined_lately:
        raise ProblemError.conflict(
            "client_request_too_soon",
            "We have just answered this. You can ask again a day after our answer.",
            remediation="If something has changed, contact us.",
        )
    if waiting >= MAX_OPEN:
        raise ProblemError.conflict(
            "client_request_too_many",
            f"You have {waiting} requests waiting on us.",
            remediation="Ask again once we have answered some.",
        )
    row = (
        await session.execute(
            text(
                "INSERT INTO client_requests (id, tenant_id, requested_by, kind, subject, "
                "subject_label, note, status, created_at, updated_at) "
                "VALUES (:id, :tid, :uid, :kind, :subject, :label, :note, 'open', now(), now()) "
                "ON CONFLICT (tenant_id, kind, subject) WHERE status = 'open' DO NOTHING "
                f"RETURNING {_COLUMNS}"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "uid": user_id,
                "kind": kind,
                "subject": subject,
                "label": label,
                "note": kept,
            },
        )
    ).first()
    if row is None:
        # Two taps raced to the index; the other one's request is the open one.
        winner = await _open_for(session, tenant_id=tenant_id, kind=kind, subject=subject)
        assert winner is not None, "the conflicting open request must be visible"
        return winner, False
    created = _ask(row)
    await enqueue_outbox_once(
        session,
        job=OPERATOR_NOTICE_JOB,
        payload={"tenant_id": str(tenant_id), "request_id": str(created.id)},
        dedupe_key=f"client_request:{created.id}",
    )
    log.info(
        "client_request_opened",
        extra={"tenant_id": str(tenant_id), "request_id": str(created.id), "kind": kind},
    )
    return created, True


def _answered_already() -> ProblemError:
    return ProblemError.conflict(
        "client_request_not_open",
        "Someone already answered this.",
        remediation="Reload the list to see what is left.",
    )


async def _close(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    request_id: UUID,
    admin_id: UUID | None,
    status: Literal["done", "declined", "withdrawn"],
    answer: str | None,
) -> ClientAsk:
    """A conditional UPDATE: of two operators answering at once, one closes it."""
    row = (
        await session.execute(
            text(
                "UPDATE client_requests SET status = :status, resolved_at = now(), "
                "resolved_by = :admin, answer = :answer, updated_at = now() "
                f"WHERE id = :rid AND tenant_id = :tid AND status = 'open' RETURNING {_COLUMNS}"
            ),
            {
                "rid": request_id,
                "tid": tenant_id,
                "admin": admin_id,
                "status": status,
                "answer": answer,
            },
        )
    ).first()
    if row is None:
        raise _answered_already()
    return _ask(row)


def _answer(value: str | None, *, required: bool) -> str | None:
    answer = clean_text(value)
    if (answer is None and required) or len(answer or "") > CLIENT_REQUEST_TEXT_MAX:
        raise ProblemError(
            kind="validation",
            code="client_request_answer",
            title="Write one short sentence",
            detail=f"1 to {CLIENT_REQUEST_TEXT_MAX} characters.",
            fields=[{"field": "answer", "rule": "length", "message": "Required, short."}],
        )
    return answer


async def approve(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    request_id: UUID,
    admin_id: UUID | None,
    answer: str | None,
) -> ClientAsk:
    """Our yes: the request is closed and, for a kind that `applies`, the change is made in the
    same transaction, so a change that cannot be made leaves the request waiting."""
    waiting = await read_open(session, tenant_id=tenant_id, request_id=request_id)
    if waiting is None:
        raise _answered_already()
    spec = next((kind for key, kind in KINDS.items() if key == waiting.kind), None)
    if spec is None:
        raise ProblemError.conflict(
            "client_request_kind_gone",
            "This version no longer offers what they asked for.",
            remediation="Decline it and say what they can do instead.",
        )
    kept = _answer(answer, required=spec.answer_required)
    closed = await _close(
        session,
        tenant_id=tenant_id,
        request_id=request_id,
        admin_id=admin_id,
        status="done",
        answer=kept,
    )
    if spec.apply is not None:
        await spec.apply(session, tenant_id, closed.subject, kept)
    return closed


async def take_back(session: AsyncSession, *, tenant_id: UUID, request_id: UUID) -> ClientAsk:
    """The client no longer wants it: it leaves our list, and may be asked again at once."""
    held = await session.scalar(
        text("SELECT 1 FROM client_requests WHERE id = :rid AND tenant_id = :tid"),
        {"rid": request_id, "tid": tenant_id},
    )
    if held is None:
        raise ProblemError.not_found("request")
    return await _close(
        session,
        tenant_id=tenant_id,
        request_id=request_id,
        admin_id=None,
        status="withdrawn",
        answer=None,
    )


async def decline(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    request_id: UUID,
    admin_id: UUID | None,
    reason: str,
) -> ClientAsk:
    return await _close(
        session,
        tenant_id=tenant_id,
        request_id=request_id,
        admin_id=admin_id,
        status="declined",
        answer=_answer(reason, required=True),
    )


__all__ = [
    "ASK_AGAIN_AFTER",
    "MAX_OPEN",
    "NOTICE_DAYS",
    "OPERATOR_NOTICE_JOB",
    "ClientAsk",
    "RequestStatus",
    "answered_recently",
    "approve",
    "ask",
    "current",
    "decline",
    "is_open",
    "read_open",
    "settle_with_offer",
    "take_back",
    "waiting_since",
]
