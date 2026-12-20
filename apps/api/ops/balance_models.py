"""What we hold about every outside service we pay for: what was typed about it, where it stands,
and the warnings sent about it (D-1168).

Platform-scoped, with no tenant: one account per service for the whole deployment
(`db/registry.RLS_EXEMPT_TENANT_COLUMNS`). The services themselves are `balance_registry`.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PgUUID  # noqa: N811
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin

STATES = ("fine", "low", "very_low", "out", "not_known")
ENTRY_KINDS = ("balance", "top_up", "allowance", "date")
WHYS = ("credit", "key_refused", "date_passed", "figure")
CHANNELS = ("email", "whatsapp")
#: `pending`: claimed and being sent.
DELIVERY_STATUSES = ("pending", "sent", "failed", "skipped")


class OutsideServiceEntry(PKMixin, Base):
    """What an operator typed about one service. A correction is another entry, so what the
    estimate was worked out from stays answerable."""

    __tablename__ = "outside_service_entries"
    __table_args__ = (
        CheckConstraint(f"kind IN {ENTRY_KINDS!r}", name="kind_enum"),
        Index("ix_outside_service_entries_service_at", "service_key", "at"),
    )

    service_key: Mapped[str] = mapped_column(Text, nullable=False)
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    amount_inr: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    allowed: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    used: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    on_date: Mapped[date | None] = mapped_column(Date)
    #: The instant the entry speaks of: now for a balance read off a page, the day a top-up landed.
    at: Mapped[datetime] = mapped_column(nullable=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, server_default="")
    recorded_by: Mapped[uuid.UUID | None] = mapped_column(
        PgUUID(as_uuid=True), ForeignKey("admin_users.id")
    )
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)


class OutsideServiceState(Base):
    """Where one service stands, as last judged, and its own warning levels."""

    __tablename__ = "outside_service_states"
    __table_args__ = (
        CheckConstraint(f"state IN {STATES!r}", name="state_enum"),
        CheckConstraint(f"why IN {WHYS!r}", name="why_enum"),
    )

    service_key: Mapped[str] = mapped_column(Text, primary_key=True)
    state: Mapped[str] = mapped_column(Text, nullable=False, server_default="not_known")
    state_since: Mapped[datetime | None] = mapped_column()
    why: Mapped[str | None] = mapped_column(Text)
    left_inr: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    left_text: Mapped[str | None] = mapped_column(Text)
    pace_inr_per_day: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    days_left: Mapped[Decimal | None] = mapped_column(Numeric(10, 1))
    as_of: Mapped[datetime | None] = mapped_column()
    #: How we know, and the allowance or date behind the text (`service_changes.Known`).
    known: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    #: The service itself said that it has no credit or refuses our key, and has not yet answered
    #: since. This, and never an estimate, is what stops calls.
    refused_why: Mapped[str | None] = mapped_column(Text)
    refused_since: Mapped[datetime | None] = mapped_column()
    #: When it was last asked whether it answers again.
    asked_at: Mapped[datetime | None] = mapped_column()
    low_inr: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    very_low_inr: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    low_days: Mapped[int | None] = mapped_column(Integer)
    very_low_days: Mapped[int | None] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)


class OutsideServiceWarning(PKMixin, Base):
    """One change of state somebody is told about, as it stood then."""

    __tablename__ = "outside_service_warnings"
    __table_args__ = (
        CheckConstraint(f"from_state IN {STATES!r}", name="from_state_enum"),
        CheckConstraint(f"to_state IN {STATES!r}", name="to_state_enum"),
        Index("ix_outside_service_warnings_service_at", "service_key", text("created_at DESC")),
    )

    service_key: Mapped[str] = mapped_column(Text, nullable=False)
    from_state: Mapped[str] = mapped_column(Text, nullable=False)
    to_state: Mapped[str] = mapped_column(Text, nullable=False)
    why: Mapped[str | None] = mapped_column(Text)
    left_text: Mapped[str | None] = mapped_column(Text)
    days_left: Mapped[Decimal | None] = mapped_column(Numeric(10, 1))
    calls_stopped: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    #: 0 for the change itself, then one more for each daily reminder of it.
    repeat: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)
    acknowledged_at: Mapped[datetime | None] = mapped_column()
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(
        PgUUID(as_uuid=True), ForeignKey("admin_users.id")
    )


class AdminWarningChannel(Base):
    """How one admin is told. No row means email only. WhatsApp is on only for a number the admin
    proved is theirs, with a code kept as a hash, for a while and for a few tries."""

    __tablename__ = "admin_warning_channels"
    __table_args__ = (
        CheckConstraint(
            "NOT whatsapp_on OR whatsapp_verified_at IS NOT NULL", name="whatsapp_on_verified"
        ),
        CheckConstraint(
            "whatsapp_verified_at IS NULL OR whatsapp_e164 IS NOT NULL", name="verified_number"
        ),
        CheckConstraint("code_hash IS NULL OR code_expires_at IS NOT NULL", name="code_expires"),
        CheckConstraint("code_attempts >= 0", name="code_attempts_positive"),
    )

    admin_user_id: Mapped[uuid.UUID] = mapped_column(
        PgUUID(as_uuid=True), ForeignKey("admin_users.id"), primary_key=True
    )
    email_on: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    whatsapp_on: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    whatsapp_e164: Mapped[str | None] = mapped_column(Text)
    whatsapp_verified_at: Mapped[datetime | None] = mapped_column()
    code_hash: Mapped[bytes | None] = mapped_column(LargeBinary)
    code_expires_at: Mapped[datetime | None] = mapped_column()
    code_sent_at: Mapped[datetime | None] = mapped_column()
    code_attempts: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)


class OutsideServiceDelivery(PKMixin, Base):
    """One warning to one admin on one channel. `detail` is a code, never a number or an address."""

    __tablename__ = "outside_service_deliveries"
    __table_args__ = (
        CheckConstraint(f"channel IN {CHANNELS!r}", name="channel_enum"),
        CheckConstraint(f"status IN {DELIVERY_STATUSES!r}", name="status_enum"),
        UniqueConstraint(
            "warning_id", "admin_user_id", "channel", name="uq_outside_service_deliveries_once"
        ),
    )

    warning_id: Mapped[uuid.UUID] = mapped_column(
        PgUUID(as_uuid=True),
        ForeignKey(
            "outside_service_warnings.id",
            ondelete="CASCADE",
            name="fk_outside_service_deliveries_warning",
        ),
        nullable=False,
    )
    admin_user_id: Mapped[uuid.UUID] = mapped_column(
        PgUUID(as_uuid=True), ForeignKey("admin_users.id"), nullable=False
    )
    channel: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    detail: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    #: What finds this message again in the provider's delivery report: Resend's email id, or a hash
    #: of Meta's message id, which itself holds the number.
    provider_ref: Mapped[str | None] = mapped_column(Text)
    arrived_at: Mapped[datetime | None] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)


__all__ = [
    "CHANNELS",
    "DELIVERY_STATUSES",
    "ENTRY_KINDS",
    "STATES",
    "WHYS",
    "AdminWarningChannel",
    "OutsideServiceDelivery",
    "OutsideServiceEntry",
    "OutsideServiceState",
    "OutsideServiceWarning",
]
