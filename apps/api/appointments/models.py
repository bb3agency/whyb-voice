"""Appointments, their history, each client's settings and Google's notification channels
(D-1332, D-1333; docs/APPOINTMENTS.md section 2).

Queried in SQL by `service.py`, `calls.py` and `calendar_sync.py`; declared here so
`check_rls_coverage` and alembic read the tables from `Base.metadata`.
"""

from datetime import datetime, time
from typing import Final, Literal, get_args
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin

State = Literal["booked", "coming", "wants_time", "no_answer", "arrived", "cancelled"]
Source = Literal["call", "typed", "list", "calendar"]
CallKind = Literal["reminder", "late", "after", "new_time"]
#: How a reminder, a missed time and the word after a visit reach somebody (D-1400).
ReminderBy = Literal["call", "whatsapp", "both"]
ReachBy = Literal["call", "whatsapp"]
#: A WhatsApp about a booking, how it went, and what they tapped on it.
MessageKind = Literal["booked", "reminder", "late", "after"]
MessageStatus = Literal["queued", "sending", "sent", "refused", "failed", "not_delivered"]
#: `wrote`: they answered in words, which we never read, instead of pressing a button.
MessageAnswer = Literal["coming", "new_time", "cancel", "no", "call_me", "wrote"]
By = Literal["person", "agent", "caller", "calendar", "system"]

STATES: Final[tuple[str, ...]] = get_args(State)
SOURCES: Final[tuple[str, ...]] = get_args(Source)
CALL_KINDS: Final[tuple[CallKind, ...]] = get_args(CallKind)
BY_KINDS: Final[tuple[str, ...]] = get_args(By)
REMINDER_BY: Final[tuple[str, ...]] = get_args(ReminderBy)
REACH_BY: Final[tuple[str, ...]] = get_args(ReachBy)
MESSAGE_KINDS: Final[tuple[MessageKind, ...]] = get_args(MessageKind)
MESSAGE_STATUSES: Final[tuple[str, ...]] = get_args(MessageStatus)
MESSAGE_ANSWERS: Final[tuple[str, ...]] = get_args(MessageAnswer)


def _tenant() -> Mapped[UUID]:
    return mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )


class Appointment(PKMixin, TimestampMixin, Base):
    __tablename__ = "appointments"
    __table_args__ = (
        CheckConstraint(f"state IN {STATES}", name="state_enum"),
        CheckConstraint(f"source IN {SOURCES}", name="source_enum"),
        CheckConstraint(f"call_kind IS NULL OR call_kind IN {CALL_KINDS}", name="call_kind_enum"),
        CheckConstraint("ends_at > starts_at", name="ends_after_start"),
        CheckConstraint(
            "(next_call_at IS NULL AND call_booked_at IS NULL) OR call_kind IS NOT NULL",
            name="call_named",
        ),
        Index("ix_appointments_day", "tenant_id", "starts_at", "id"),
        Index(
            "ix_appointments_phone",
            "tenant_id",
            "phone_e164",
            "starts_at",
            postgresql_where=text("phone_e164 IS NOT NULL"),
        ),
        Index(
            "ix_appointments_lead",
            "tenant_id",
            "lead_id",
            postgresql_where=text("lead_id IS NOT NULL"),
        ),
        Index(
            "ix_appointments_call_due",
            "tenant_id",
            "next_call_at",
            postgresql_where=text("next_call_at IS NOT NULL OR call_booked_at IS NOT NULL"),
        ),
        Index(
            "ix_appointments_call_key",
            "tenant_id",
            "call_key",
            postgresql_where=text("call_key IS NOT NULL"),
        ),
        Index(
            "uq_appointments_event",
            "tenant_id",
            "calendar_id",
            "event_id",
            unique=True,
            postgresql_where=text("event_id IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = _tenant()
    lead_id: Mapped[UUID | None] = mapped_column(ForeignKey("leads.id", ondelete="SET NULL"))
    name: Mapped[str | None] = mapped_column(Text)
    #: NULL for a calendar event that carries no number: shown, never called.
    phone_e164: Mapped[str | None] = mapped_column(Text)
    starts_at: Mapped[datetime] = mapped_column(nullable=False)
    ends_at: Mapped[datetime] = mapped_column(nullable=False)
    with_whom: Mapped[str | None] = mapped_column(Text)
    state: Mapped[str] = mapped_column(Text, nullable=False, server_default="booked")
    #: The time they asked for instead, when we could not give it on the call.
    wanted_at: Mapped[datetime | None] = mapped_column()
    wanted_words: Mapped[str | None] = mapped_column(Text)
    #: The last of our calls they picked up, and when they last answered the question on one.
    asked_at: Mapped[datetime | None] = mapped_column()
    answered_at: Mapped[datetime | None] = mapped_column()
    arrived_at: Mapped[datetime | None] = mapped_column()
    cancelled_at: Mapped[datetime | None] = mapped_column()
    source: Mapped[str] = mapped_column(Text, nullable=False)
    agent_id: Mapped[UUID | None] = mapped_column(ForeignKey("agents.id", ondelete="SET NULL"))
    source_call_id: Mapped[UUID | None] = mapped_column(ForeignKey("calls.id", ondelete="SET NULL"))
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    #: Up on every change a booked call or the calendar must follow.
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    #: The call planned (`next_call_at`) or placed and not yet read back (`call_booked_at`).
    call_kind: Mapped[str | None] = mapped_column(Text)
    call_attempt: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    next_call_at: Mapped[datetime | None] = mapped_column()
    call_booked_at: Mapped[datetime | None] = mapped_column()
    #: A person pressed Call now, so it goes out whoever has been marked as arrived today.
    call_by_person: Mapped[bool] = mapped_column(nullable=False, server_default=text("false"))
    #: The call-back that speaks of this booking (`scheduled_callbacks.source_execution_id`): its
    #: own, or that of another booking of the same number close to it (D-1370).
    call_key: Mapped[str | None] = mapped_column(Text)
    #: Why no call is planned, as a code (`rules.NoCall`).
    no_call_reason: Mapped[str | None] = mapped_column(Text)
    #: They said no to a WhatsApp about this booking on the call they made it on.
    no_whatsapp: Mapped[bool] = mapped_column(nullable=False, server_default=text("false"))
    calls_made: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="SET NULL")
    )
    calendar_id: Mapped[str | None] = mapped_column(Text)
    event_id: Mapped[str | None] = mapped_column(Text)
    #: Google's version of the event as we last wrote or read it: our own write coming back is
    #: recognised by it.
    event_etag: Mapped[str | None] = mapped_column(Text)
    #: The `version` the calendar holds; behind `version`, a write is on its way.
    event_synced_version: Mapped[int | None] = mapped_column(Integer)
    calendar_problem: Mapped[str | None] = mapped_column(Text)


class AppointmentStep(PKMixin, Base):
    """What happened to one, INSERT-only: ids, codes and times, never a name or words."""

    __tablename__ = "appointment_steps"
    __table_args__ = (
        CheckConstraint("char_length(kind) <= 32", name="kind_length"),
        CheckConstraint(f"by_kind IN {BY_KINDS}", name="by_kind_enum"),
        Index("ix_appointment_steps_of", "appointment_id", "at"),
        Index(
            "ix_appointment_steps_call",
            "tenant_id",
            "call_id",
            postgresql_where=text("call_id IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = _tenant()
    appointment_id: Mapped[UUID] = mapped_column(
        ForeignKey("appointments.id", ondelete="RESTRICT"), nullable=False
    )
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    by_kind: Mapped[str] = mapped_column(Text, nullable=False)
    by_user: Mapped[UUID | None] = mapped_column()
    call_id: Mapped[UUID | None] = mapped_column()
    from_at: Mapped[datetime | None] = mapped_column()
    to_at: Mapped[datetime | None] = mapped_column()
    #: The desk says they were given this time just now (D-1400), as a call's own booking was.
    talked: Mapped[bool] = mapped_column(nullable=False, server_default=text("false"))
    at: Mapped[datetime] = mapped_column(nullable=False, server_default=text("now()"))


class AppointmentMessage(PKMixin, TimestampMixin, Base):
    """One WhatsApp of one kind about one time they were given: ids, codes and times only. The
    unique index is what keeps it to one, whatever runs twice."""

    __tablename__ = "appointment_messages"
    __table_args__ = (
        CheckConstraint(f"kind IN {MESSAGE_KINDS}", name="kind_enum"),
        CheckConstraint(f"status IN {MESSAGE_STATUSES}", name="status_enum"),
        CheckConstraint(f"answer IS NULL OR answer IN {MESSAGE_ANSWERS}", name="answer_enum"),
        Index("uq_appointment_messages_once", "appointment_id", "kind", "step_id", unique=True),
        Index(
            "ix_appointment_messages_ref",
            "tenant_id",
            "message_ref",
            postgresql_where=text("message_ref IS NOT NULL"),
        ),
        Index(
            "ix_appointment_messages_told_by",
            "told_by",
            postgresql_where=text("told_by IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = _tenant()
    appointment_id: Mapped[UUID] = mapped_column(
        ForeignKey("appointments.id", ondelete="RESTRICT"), nullable=False
    )
    #: The step that gave them the time it speaks of (booked, moved or a new number).
    step_id: Mapped[UUID] = mapped_column(nullable=False)
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    #: The message that speaks for this booking too: one goes to a number holding several at a time.
    told_by: Mapped[UUID | None] = mapped_column(
        ForeignKey("appointment_messages.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="queued")
    refusal_code: Mapped[str | None] = mapped_column(Text)
    language: Mapped[str | None] = mapped_column(Text)
    account_id: Mapped[UUID | None] = mapped_column()
    #: `webhooks.message_ref` of Meta's id, which a tap and a failed delivery name.
    message_ref: Mapped[str | None] = mapped_column(Text)
    sent_at: Mapped[datetime | None] = mapped_column()
    answer: Mapped[str | None] = mapped_column(Text)
    answered_at: Mapped[datetime | None] = mapped_column()


class AppointmentSettings(TimestampMixin, Base):
    """What one client chose; a NULL follows the platform's value (`settings.Resolved`)."""

    __tablename__ = "appointment_settings"
    __table_args__ = (
        CheckConstraint("(credential_id IS NULL) = (calendar_id IS NULL)", name="calendar_whole"),
        CheckConstraint(
            f"reminder_by IS NULL OR reminder_by IN {REMINDER_BY}", name="reminder_by_enum"
        ),
        CheckConstraint(f"late_by IS NULL OR late_by IN {REACH_BY}", name="late_by_enum"),
        CheckConstraint(f"after_by IS NULL OR after_by IN {REACH_BY}", name="after_by_enum"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), primary_key=True
    )
    shown: Mapped[bool | None] = mapped_column()
    agent_id: Mapped[UUID | None] = mapped_column(ForeignKey("agents.id", ondelete="SET NULL"))
    reminder_on: Mapped[bool | None] = mapped_column()
    reminder_minutes: Mapped[int | None] = mapped_column(Integer)
    evening_at: Mapped[time | None] = mapped_column()
    tries: Mapped[int | None] = mapped_column(Integer)
    retry_minutes: Mapped[int | None] = mapped_column(Integer)
    late_on: Mapped[bool | None] = mapped_column()
    late_minutes: Mapped[int | None] = mapped_column(Integer)
    duration_minutes: Mapped[int | None] = mapped_column(Integer)
    booked_message_on: Mapped[bool | None] = mapped_column()
    booked_message_address: Mapped[bool | None] = mapped_column()
    reminder_by: Mapped[str | None] = mapped_column(Text)
    reply_wait_minutes: Mapped[int | None] = mapped_column(Integer)
    late_by: Mapped[str | None] = mapped_column(Text)
    after_on: Mapped[bool | None] = mapped_column()
    after_by: Mapped[str | None] = mapped_column(Text)
    after_days: Mapped[int | None] = mapped_column(Integer)
    after_at: Mapped[time | None] = mapped_column()
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="CASCADE")
    )
    calendar_id: Mapped[str | None] = mapped_column(Text)
    take_new_events: Mapped[bool | None] = mapped_column()


class CalendarChannel(PKMixin, TimestampMixin, Base):
    """One calendar we keep in step and the channel Google tells us of its changes on."""

    __tablename__ = "calendar_channels"
    __table_args__ = (
        Index(
            "uq_calendar_channels_calendar",
            "tenant_id",
            "credential_id",
            "calendar_id",
            unique=True,
        ),
        Index(
            "uq_calendar_channels_channel",
            "channel_id",
            unique=True,
            postgresql_where=text("channel_id IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = _tenant()
    credential_id: Mapped[UUID] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="CASCADE"), nullable=False
    )
    calendar_id: Mapped[str] = mapped_column(Text, nullable=False)
    channel_id: Mapped[UUID | None] = mapped_column()
    token_hash: Mapped[str | None] = mapped_column(Text)
    resource_id: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime | None] = mapped_column()
    last_pulled_at: Mapped[datetime | None] = mapped_column()
    last_problem: Mapped[str | None] = mapped_column(Text)
