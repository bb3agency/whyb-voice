"""The WhatsApp tables (migration `c8e5a2f7d914`, D-784), declared so `Base.metadata` is
complete. The migration is the schema of record.

`whatsapp_accounts` is one client's WhatsApp Business Account and sending number, connected
through Meta's Embedded Signup; the business token it sends with is an
`integration_credentials` row (`credential_id`), never a column here. `whatsapp_templates` is
the message templates submitted to that account and the review state Meta reports for them.
Both are FORCE-RLS'd. The account table's read policy also admits the one row a verified
Meta webhook names (`db/session.whatsapp_waba_session`).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin

ACCOUNT_STATUSES: Final = ("connecting", "connected", "needs_attention", "disconnected")
#: How the account arrived: a new WhatsApp Business account, a number already on the
#: WhatsApp Business app (coexistence), or an existing API account the client granted us.
ONBOARDINGS: Final = ("new", "business_app", "grant_access")
TEMPLATE_ORIGINS: Final = ("whyb", "client")
#: The most characters Meta takes in a template's body (templates/components.md).
TEMPLATE_BODY_MAX: Final = 1024
#: What a blank of a template is called, and the example Meta asks for.
DETAIL_LABEL_MAX: Final = 60
DETAIL_EXAMPLE_MAX: Final = 200
#: The categories a client may submit. AUTHENTICATION is Meta's one-time-code category and is
#: not offered: an agent never sends a login code.
TEMPLATE_CATEGORIES: Final = ("UTILITY", "MARKETING")
TEMPLATE_STATUSES: Final = (
    "draft",
    "pending",
    "approved",
    "rejected",
    "paused",
    "disabled",
    "deleted",
    "submit_failed",
)


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _digits(column: str, *, nullable: bool) -> str:
    check = f"{column} ~ '^[0-9]{{1,64}}$'"
    return f"{column} IS NULL OR {check}" if nullable else check


class WhatsAppAccount(PKMixin, TimestampMixin, Base):
    __tablename__ = "whatsapp_accounts"
    __table_args__ = (
        CheckConstraint(_digits("waba_id", nullable=False), name="waba_id_digits"),
        CheckConstraint(_digits("phone_number_id", nullable=True), name="phone_number_id_digits"),
        CheckConstraint(_digits("business_id", nullable=True), name="business_id_digits"),
        CheckConstraint(_in("onboarding", ONBOARDINGS), name="onboarding_enum"),
        CheckConstraint(_in("status", ACCOUNT_STATUSES), name="status_enum"),
        CheckConstraint(
            "(status = 'disconnected') = (disconnected_at IS NOT NULL)", name="disconnected_iff"
        ),
        Index(
            "ux_whatsapp_accounts_live_waba",
            "waba_id",
            unique=True,
            postgresql_where=text("status <> 'disconnected'"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="SET NULL")
    )
    # Meta's ids are numeric strings; digits only because they are spliced into Graph paths.
    waba_id: Mapped[str] = mapped_column(String(64), nullable=False)
    phone_number_id: Mapped[str | None] = mapped_column(String(64))
    business_id: Mapped[str | None] = mapped_column(String(64))
    # The client's OWN business number, as Meta displays it — not a caller's.
    display_phone_number: Mapped[str | None] = mapped_column(String(32))
    verified_name: Mapped[str | None] = mapped_column(Text)
    name_status: Mapped[str | None] = mapped_column(String(32))
    quality_rating: Mapped[str | None] = mapped_column(String(16))
    messaging_limit: Mapped[str | None] = mapped_column(String(32))
    onboarding: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="connecting")
    registered: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    webhooks_subscribed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    #: Our code for the set-up step that did not finish, or NULL.
    setup_error: Mapped[str | None] = mapped_column(String(64))
    templates_seeded_at: Mapped[datetime | None] = mapped_column()
    #: When Meta last told us anything about this account (webhook health).
    last_event_at: Mapped[datetime | None] = mapped_column()
    #: The latest account-level event Meta reported (`account_update` / alerts), as a code.
    account_alert: Mapped[str | None] = mapped_column(String(64))
    account_alert_at: Mapped[datetime | None] = mapped_column()
    #: When Meta says the restriction in `account_alert` ends; NULL when it did not say.
    restricted_until: Mapped[datetime | None] = mapped_column()
    #: The latest failed-delivery error code Meta reported for a message we sent.
    last_send_error: Mapped[str | None] = mapped_column(String(64))
    last_send_error_at: Mapped[datetime | None] = mapped_column()
    #: The last `delivered` or `read` status Meta reported for a message from this number.
    last_delivered_at: Mapped[datetime | None] = mapped_column()
    #: When Meta says the business token stops working; NULL when it states no expiry.
    token_expires_at: Mapped[datetime | None] = mapped_column()
    #: When `token_expires_at` was last read from Meta (NULL: never read).
    token_checked_at: Mapped[datetime | None] = mapped_column()
    #: When Meta refused the token. Set, only a new signup (Reconnect) brings it back.
    token_invalid_at: Mapped[datetime | None] = mapped_column()
    #: The details the owner typed before Meta's window opened (`profile.ProfileFields`), kept
    #: until Meta's business profile takes them. The business's own facts, never a caller's.
    profile_pending: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    #: Our code for why the last try to save them failed, or NULL.
    profile_error: Mapped[str | None] = mapped_column(String(64))
    #: The piece of writing the AI is doing for the owner (`wording.Wording`), or NULL.
    wording: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    #: Meta's reason code for a declined display name (`NAME_FORMAT_UNACCEPTABLE`, …).
    name_rejection: Mapped[str | None] = mapped_column(String(48))
    #: When Meta approved or declined the display name, from its webhook.
    name_decided_at: Mapped[datetime | None] = mapped_column()
    #: When the owner last went through Meta's window for this account (a Reconnect moves it).
    signed_in_at: Mapped[datetime | None] = mapped_column()
    #: The last message Meta counted as billable: the only proof that paying works (`sends`).
    last_charged_at: Mapped[datetime | None] = mapped_column()
    #: The last time Meta refused a message over payment (error 131042).
    payment_error_at: Mapped[datetime | None] = mapped_column()
    #: Meta's error code while its `health_status` says the number cannot send, or NULL.
    send_block_code: Mapped[str | None] = mapped_column(String(16))
    #: When Meta said so. A message delivered after it clears the code.
    send_block_at: Mapped[datetime | None] = mapped_column()
    #: When we last set the number's two-step PIN. The PIN itself is never kept.
    pin_set_at: Mapped[datetime | None] = mapped_column()
    connected_at: Mapped[datetime | None] = mapped_column()
    disconnected_at: Mapped[datetime | None] = mapped_column()


class WhatsAppTemplate(PKMixin, TimestampMixin, Base):
    __tablename__ = "whatsapp_templates"
    __table_args__ = (
        CheckConstraint(r"name ~ '^[a-z0-9_]+$'", name="name_shape"),
        CheckConstraint(r"language ~ '^[a-z]{2,3}(_[A-Z]{2})?$'", name="language_shape"),
        CheckConstraint(_in("category", TEMPLATE_CATEGORIES), name="category_enum"),
        CheckConstraint(_in("origin", TEMPLATE_ORIGINS), name="origin_enum"),
        CheckConstraint(_in("status", TEMPLATE_STATUSES), name="status_enum"),
        CheckConstraint(f"length(body) BETWEEN 1 AND {TEMPLATE_BODY_MAX}", name="body_length"),
        CheckConstraint(_digits("meta_template_id", nullable=True), name="meta_template_id_digits"),
        UniqueConstraint("account_id", "name", "language"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    account_id: Mapped[UUID] = mapped_column(
        ForeignKey("whatsapp_accounts.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(512), nullable=False)
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    category: Mapped[str] = mapped_column(String(16), nullable=False)
    #: The business's own template text with `{{1}}`-style blanks. Never a caller's words.
    body: Mapped[str] = mapped_column(Text, nullable=False)
    #: The bold title above the body and the small line under it. Neither holds a blank.
    header: Mapped[str | None] = mapped_column(String(60))
    footer: Mapped[str | None] = mapped_column(String(60))
    #: `{kind: call | link, text, value}`: one tap to call the business or open its page; or
    #: `{kind: replies, texts}`: up to ten answers, each known by its place.
    button: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    #: One `{label, example}` per blank, in order.
    variables: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    origin: Mapped[str] = mapped_column(String(16), nullable=False)
    #: For a WHYB Voice template, which job it serves (`templates.STANDARD`).
    purpose: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(24), nullable=False, server_default="draft")
    #: Meta's own word for the state, as last reported.
    meta_status: Mapped[str | None] = mapped_column(String(32))
    meta_template_id: Mapped[str | None] = mapped_column(String(64))
    #: Meta's rejection reason code (`INVALID_FORMAT`, …), never free text.
    rejection_code: Mapped[str | None] = mapped_column(String(128))
    category_changed_to: Mapped[str | None] = mapped_column(String(32))
    submitted_at: Mapped[datetime | None] = mapped_column()
    decided_at: Mapped[datetime | None] = mapped_column()
    #: The words Meta last approved, kept when an edit replaced them.
    previous: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    #: When this message was edited while approved: Meta counts those (`template_edit`).
    approved_edits: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )


class CallerMessageProvider(PKMixin, TimestampMixin, Base):
    """One of the two messages to callers as its owner set it up at the company whose key they
    pasted (`caller_messages`, D-1152). Goes with the key."""

    __tablename__ = "caller_message_providers"
    __table_args__ = (
        CheckConstraint(_in("message", ("missed_call", "save_number")), name="message_enum"),
        CheckConstraint(_digits("phone_number_id", nullable=True), name="phone_number_id_digits"),
        UniqueConstraint("tenant_id", "message"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    message: Mapped[str] = mapped_column(String(16), nullable=False)
    credential_id: Mapped[UUID] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="CASCADE"), nullable=False, index=True
    )
    #: AiSensy: the Live API campaign's name. Interakt: the template's code name. Meta: its name.
    template: Mapped[str] = mapped_column(String(512), nullable=False)
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    #: A pasted Meta token names no number of its own.
    phone_number_id: Mapped[str | None] = mapped_column(String(64))


class WhatsAppPerson(PKMixin, TimestampMixin, Base):
    """Which number a person's WhatsApp id at this business stands for (`people`, D-1246). Kept
    while they may be messaged."""

    __tablename__ = "whatsapp_people"
    __table_args__ = (
        UniqueConstraint("tenant_id", "person_ref"),
        Index("ix_whatsapp_people_tenant_phone", "tenant_id", "phone_e164"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    #: `webhooks.person_ref` of Meta's business-scoped user id, never the id.
    person_ref: Mapped[str] = mapped_column(String(64), nullable=False)
    phone_e164: Mapped[str] = mapped_column(Text, nullable=False)


__all__ = [
    "ACCOUNT_STATUSES",
    "ONBOARDINGS",
    "TEMPLATE_CATEGORIES",
    "TEMPLATE_ORIGINS",
    "TEMPLATE_STATUSES",
    "CallerMessageProvider",
    "WhatsAppAccount",
    "WhatsAppPerson",
    "WhatsAppTemplate",
]
