"""The AI writing one WhatsApp message for its owner, who reads it before anything is sent
(D-1162).

Asked for in the message editor: to write the whole message, to tidy up what the owner typed, or to
put right what Meta refused or would refuse. The answer goes back into the editor; only the
owner's own Send takes it to Meta. One piece of writing per account at a time, on
`whatsapp_accounts.wording`; the job is `workers/whatsapp_wording.write_whatsapp_message`. It
spends the account's AI allowance.

Here a detail is written as its label in square brackets, `[Booking date and time]`, the way the
editor shows it. Meta's numbered blanks are the editor's and the server's business, so a message
whose numbers are broken can still be asked about.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.ai_quota import require_ai_assist
from apps.api.core.errors import ProblemError
from apps.api.core.schemas import Strict
from apps.api.db.base import uuid7
from apps.api.reliability.service import enqueue_outbox
from apps.api.whatsapp import accounts, graph
from apps.api.whatsapp.models import TEMPLATE_BODY_MAX
from apps.api.whatsapp.template_edit import TITLE_MAX

#: The worker's name for the job; a literal so `scripts/check_job_wiring` reads it.
JOB: Final = "write_whatsapp_message"
#: A piece still being written after this is read as failed: its worker is gone.
STALE_AFTER: Final = timedelta(minutes=3)
MESSAGE_MAX: Final = TEMPLATE_BODY_MAX

State = Literal["writing", "ready", "failed"]
#: Why nothing came back: the allowance is used up, the model wrote nothing the checks could
#: stand behind, or no model answered.
Failure = Literal["allowance", "not_written", "unavailable"]


class WordingIn(Strict):
    account_id: UUID
    #: Write the whole message, tidy the owner's own, or put right what is wrong with it.
    ask: Literal["write", "tidy", "fix"]
    language: str = Field(min_length=2, max_length=16)
    category: Literal["UTILITY", "MARKETING"] = "UTILITY"
    #: What the message is for, in a few words.
    purpose: str = Field(min_length=1, max_length=200)
    title: str = Field(default="", max_length=200)
    message: str = Field(default="", max_length=2000)
    footer: str = Field(default="", max_length=200)
    #: What the owner asks for in their own words ("say parking is free").
    wish: str = Field(default="", max_length=500)
    #: The details that must be in the message, each once.
    keep: list[str] = Field(default_factory=list, max_length=10)
    #: Details it may also use.
    offer: list[str] = Field(default_factory=list, max_length=30)
    #: What is wrong with it, as the screen says it.
    problem: str = Field(default="", max_length=400)


class WordingOut(Strict):
    id: UUID
    state: State
    title: str | None = None
    message: str | None = None
    footer: str | None = None
    #: What the second reading still doubts, for the owner to check before using it.
    check: list[str] = Field(default_factory=list)
    failure: Failure | None = None


def mark(label: str) -> str:
    return f"[{label}]"


_MARK_RE: Final = re.compile(r"\[([^\[\]\n]{1,60})\]")


def marks(message: str) -> list[str]:
    return [" ".join(m.split()) for m in _MARK_RE.findall(message)]


def unmarked(message: str, labels: Iterable[str]) -> str:
    """The message without its details, to read its own words alone."""
    for label in labels:
        message = message.replace(mark(label), " ")
    return message


async def request(session: AsyncSession, *, tenant_id: UUID, ask: WordingIn) -> WordingOut:
    account = await accounts.get_account(session, ask.account_id)
    if any(re.search(r"[\[\]\n]", label) for label in (*ask.keep, *ask.offer)):
        raise ProblemError(
            kind="validation",
            code="whatsapp_wording_detail_name",
            title="Rename that detail",
            detail="A detail's name cannot hold square brackets.",
            remediation="Use plain words, like Booking time.",
        )
    await require_ai_assist(session, tenant_id=tenant_id)
    piece = uuid7()
    record = {
        "id": str(piece),
        "state": "writing",
        "at": datetime.now(UTC).isoformat(),
        "ask": ask.model_dump(mode="json", exclude={"account_id"}),
    }
    await _store(session, account.id, record)
    await enqueue_outbox(
        session,
        job=JOB,
        payload={
            "tenant_id": str(tenant_id),
            "account_id": str(account.id),
            "wording_id": str(piece),
        },
    )
    return WordingOut(id=piece, state="writing")


async def _store(session: AsyncSession, account_id: UUID, record: dict[str, Any]) -> None:
    await session.execute(
        text("UPDATE whatsapp_accounts SET wording = CAST(:w AS jsonb) WHERE id = :id"),
        {"id": account_id, "w": graph.dumps(record)},
    )


async def read(session: AsyncSession, *, account_id: UUID, wording_id: UUID) -> WordingOut:
    record = await current(session, account_id=account_id, wording_id=wording_id)
    if record is None:
        # A later request took its place, in this tab or another.
        raise ProblemError.not_found("Message")
    state: State = record["state"]
    if state == "writing" and datetime.fromisoformat(record["at"]) + STALE_AFTER < datetime.now(
        UTC
    ):
        return WordingOut(id=wording_id, state="failed", failure="unavailable")
    return WordingOut(
        id=wording_id,
        state=state,
        title=record.get("title"),
        message=record.get("message"),
        footer=record.get("footer"),
        check=record.get("check") or [],
        failure=record.get("failure"),
    )


async def current(
    session: AsyncSession, *, account_id: UUID, wording_id: UUID
) -> dict[str, Any] | None:
    record = (
        await session.execute(
            text("SELECT wording FROM whatsapp_accounts WHERE id = :id"), {"id": account_id}
        )
    ).scalar_one_or_none()
    if not isinstance(record, dict) or record.get("id") != str(wording_id):
        return None
    return record


async def finish(
    session: AsyncSession,
    *,
    account_id: UUID,
    wording_id: UUID,
    answer: dict[str, Any] | None,
    failure: Failure | None = None,
) -> bool:
    """Store the answer, only while this is still the piece the owner waits for."""
    stored = await session.execute(
        text(
            "UPDATE whatsapp_accounts SET wording = wording || CAST(:w AS jsonb) "
            "WHERE id = :id AND wording->>'id' = :piece AND wording->>'state' = 'writing' "
            "RETURNING id"
        ),
        {
            "id": account_id,
            "piece": str(wording_id),
            "w": graph.dumps(
                {"state": "failed", "failure": failure}
                if answer is None
                else {"state": "ready", **answer}
            ),
        },
    )
    return stored.first() is not None


__all__ = [
    "JOB",
    "MESSAGE_MAX",
    "STALE_AFTER",
    "TITLE_MAX",
    "Failure",
    "WordingIn",
    "WordingOut",
    "current",
    "finish",
    "mark",
    "marks",
    "read",
    "request",
    "unmarked",
]
