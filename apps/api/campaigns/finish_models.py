"""What we said of when a campaign ends, and when it did (`campaigns/finish`)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, Integer, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin

FINISH_STATES = ("ready", "learning")
FINISH_SOURCES = ("campaign", "client", "similar", "everyone")


class CampaignFinish(PKMixin, TimestampMixin, Base):
    """One estimate. The newest is the campaign's; each is kept with what really happened, which is
    what the range's width is corrected by."""

    __tablename__ = "campaign_finishes"
    __table_args__ = (
        CheckConstraint(f"state IN {FINISH_STATES!r}", name="state_enum"),
        CheckConstraint(
            f"based_on IS NULL OR based_on IN {FINISH_SOURCES!r}", name="based_on_enum"
        ),
        CheckConstraint(
            "(state = 'ready') = (finish_at IS NOT NULL AND finish_from IS NOT NULL "
            "AND finish_to IS NOT NULL AND raw_from IS NOT NULL AND raw_to IS NOT NULL "
            "AND based_on IS NOT NULL)",
            name="ready_is_whole",
        ),
        Index("ix_campaign_finishes_campaign_made", "campaign_id", text("made_at DESC")),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    campaign_id: Mapped[UUID] = mapped_column(
        ForeignKey("campaigns.id", ondelete="CASCADE"), nullable=False
    )
    made_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    state: Mapped[str] = mapped_column(Text, nullable=False)
    finish_at: Mapped[datetime | None]
    #: What the client was told, and the simulation's own range it was widened from.
    finish_from: Mapped[datetime | None]
    finish_to: Mapped[datetime | None]
    raw_from: Mapped[datetime | None]
    raw_to: Mapped[datetime | None]
    #: Whose past calls it rests on most, and how many there were.
    based_on: Mapped[str | None] = mapped_column(Text)
    calls_used: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    people_left: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    #: How long the list was: people added since make it an estimate of something else.
    people_listed: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    #: False once the campaign was paused or changed: the finish it foresaw is not the one that
    #: came.
    counted: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    finished_at: Mapped[datetime | None]


__all__ = ["FINISH_SOURCES", "FINISH_STATES", "CampaignFinish"]
