"""Numbers an account stopped answering (migration `a1f7c3e8d592`, D-1288)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin


class BlockedCaller(PKMixin, TimestampMixin, Base):
    """One caller's number this account does not answer. Not the do-not-call list: it says nothing
    of calls the account makes. Deleted when the number is answered again and when the person asks
    to be erased."""

    __tablename__ = "blocked_callers"
    __table_args__ = (
        CheckConstraint(r"phone_e164 ~ '^\+[1-9][0-9]{7,14}$'", name="phone_e164"),
        CheckConstraint("rang >= 0", name="rang"),
        UniqueConstraint("tenant_id", "phone_e164"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    phone_e164: Mapped[str] = mapped_column(String(20), nullable=False)
    blocked_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    #: One of ours did it for the client, so `blocked_by` names nobody of theirs.
    by_operator: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    #: Calls refused since (`reliability/blocked_callers.count_ring`).
    rang: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    last_rang_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    #: The call counted last, whose ending may be told twice.
    last_carrier_call_id: Mapped[str | None] = mapped_column(String(200))


__all__ = ["BlockedCaller"]
