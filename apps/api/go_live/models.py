"""The go-live guide's marker and the agents' own-test copies (D-859, migration b5d8f2a9c741)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin


class GoLiveGuide(PKMixin, TimestampMixin, Base):
    """Whether the owner is still owed the go-live guide."""

    __tablename__ = "go_live_guides"
    __table_args__ = (UniqueConstraint("tenant_id", name="uq_go_live_guides_tenant"),)

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    #: The first payment's instant: from then the guide is offered.
    owed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AgentTestCopy(PKMixin, TimestampMixin, Base):
    """An agent's engine agent for the owner's own tests: the "Just the business" holder of
    the agent page's chat and test calls (`agents/business_only`)."""

    __tablename__ = "agent_test_copies"
    __table_args__ = (
        UniqueConstraint("agent_id", name="uq_agent_test_copies_agent"),
        UniqueConstraint("engine_agent_ref", name="uq_agent_test_copies_ref"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    agent_id: Mapped[UUID] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE"), nullable=False
    )
    #: The copy's engine handle.
    engine_agent_ref: Mapped[str] = mapped_column(Text, nullable=False)
    #: The last test call placed through it; the idle retirement counts from here.
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    #: It was last published as "Just the business" (`agents/business_only`) rather than as
    #: the agent, so a knowledge attach re-sends that config.
    business_only: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")


__all__ = ["AgentTestCopy", "GoLiveGuide"]
