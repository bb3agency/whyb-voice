"""A recorded call heard again, for an operator to read beside its transcript (D-1175)."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, Text, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin

#: `sent` covers one whose answer we do not know: it is never sent twice, because each is paid for.
HEARING_STATUSES = ("queued", "sent", "heard", "failed")


class RecordingHearing(PKMixin, TimestampMixin, Base):
    """One asking. `words` is raw transcript, so it goes when the call's transcript goes
    (`workers/retention`) and is read only behind `calls:read_raw` and an audit row."""

    __tablename__ = "recording_hearings"
    __table_args__ = (
        CheckConstraint(f"status IN {HEARING_STATUSES!r}", name="status_enum"),
        CheckConstraint("(status = 'failed') = (failure IS NOT NULL)", name="failure_said"),
        CheckConstraint("(status = 'heard') = (words IS NOT NULL)", name="words_heard"),
        CheckConstraint("words IS NULL OR jsonb_typeof(words) = 'array'", name="words_a_list"),
        Index("ix_recording_hearings_call_id", "call_id"),
        Index(
            "uq_recording_hearings_one_per_call",
            "call_id",
            unique=True,
            postgresql_where=text("status <> 'failed'"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    call_id: Mapped[UUID] = mapped_column(
        ForeignKey("calls.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="queued")
    #: The agent's own languages when it was asked, its main one first.
    languages: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False)
    #: `admin_users.id`.
    asked_by: Mapped[UUID] = mapped_column(postgresql.UUID(as_uuid=True), nullable=False)
    asked_at: Mapped[datetime] = mapped_column(server_default=text("now()"), nullable=False)
    sent_at: Mapped[datetime | None]
    ended_at: Mapped[datetime | None]
    #: The company's id for the request, for a question to its support.
    api_id: Mapped[str | None] = mapped_column(Text)
    #: Why it failed, in our words (`engine/mayna_recordings.Failure`).
    failure: Mapped[str | None] = mapped_column(Text)
    #: The length it was charged for, in whole seconds.
    heard_s: Mapped[int | None] = mapped_column(Integer)
    #: `[{side, start_ms, end_ms, text}]`, in order.
    words: Mapped[list[Any] | None] = mapped_column(JSONB)


__all__ = ["HEARING_STATUSES", "RecordingHearing"]
