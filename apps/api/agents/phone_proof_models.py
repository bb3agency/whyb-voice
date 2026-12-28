"""Phones an account has shown to be its own (migration `b9d3f6a1c827`, D-1304)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin


class PhoneProof(PKMixin, TimestampMixin, Base):
    """One number an account asked a code for (`agents/phone_proof`). Never the number itself."""

    __tablename__ = "phone_proofs"
    __table_args__ = (
        CheckConstraint("phone_ref ~ '^[0-9a-f]{64}$'", name="phone_ref"),
        CheckConstraint("code_attempts >= 0", name="code_attempts"),
        CheckConstraint("(code_hash IS NULL) = (code_expires_at IS NULL)", name="code_ends"),
        UniqueConstraint("tenant_id", "phone_ref"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    #: `trial_calls.own_number_ref`: keyed, so it cannot be read back.
    phone_ref: Mapped[str] = mapped_column(String(64), nullable=False)
    proved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    code_hash: Mapped[bytes | None] = mapped_column(LargeBinary)
    code_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    code_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    code_attempts: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")


__all__ = ["PhoneProof"]
