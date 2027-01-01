"""Webhook config + forensic delivery log (DATA-MODEL §6/§9, D-23).

inbound_webhooks: lead sources → us (delivery starts M2; table ships now).
outbound_webhooks: us → client tools (D-23; delivery starts M2; table ships now).
webhook_deliveries: forensic log both directions.
"""

from datetime import date, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin

INBOUND_SOURCES = (
    "meta_lead_ads",
    "website_form",
    "zoho",
    "sheets",
    "custom",
    # D-942: senders that post to a URL and cannot set our header (`ingest/portals.py`).
    "indiamart",
    "99acres",
    "magicbricks",
    "housing",
    "leadsquared",
    # D-1416: a Google Form, read from the Google Sheet it saves its answers to.
    "google_form",
)
#: How a source's entries reach us: with a secret in a header or a push address's `token`, by one
#: address that is the whole set-up of a form tool, or from a Google Sheet we read.
ENTRY_KINDS = ("signed", "address", "sheet")
#: Where an enquiry came from, as the owner and the agent read it. One we cannot name is only an
#: enquiry.
_ENQUIRY_FROM: Final[dict[str, str]] = {
    "meta_lead_ads": "a Facebook or Instagram form",
    "website_form": "the website form",
    "zoho": "Zoho",
    "sheets": "Google Sheets",
    "indiamart": "IndiaMART",
    "99acres": "99acres",
    "magicbricks": "MagicBricks",
    "housing": "Housing.com",
    "leadsquared": "LeadSquared",
    "google_form": "a Google Form",
}


def enquiry_from(source: str) -> str:
    named = _ENQUIRY_FROM.get(source)
    return f"Enquiry from {named}" if named else "A new enquiry"


OUTBOUND_KINDS = ("webhook", "google_sheets", "leadsquared")
DELIVERY_DIRECTIONS = ("in", "out")


class InboundWebhook(PKMixin, TimestampMixin, Base):
    __tablename__ = "inbound_webhooks"
    __table_args__ = (
        CheckConstraint(f"source IN {INBOUND_SOURCES!r}", name="source_enum"),
        # The retiring secret and its deadline are one fact (migration a1c7d4e93b02):
        # a previous secret with no expiry never dies, an expiry with no secret is a
        # window onto nothing.
        CheckConstraint(
            "(previous_secret_ref IS NULL) = (previous_secret_expires_at IS NULL)",
            name="previous_secret_paired",
        ),
        # Mirrors `compliance.models.LEAD_CONSENT_BASES` (D-943, migration f2a9c4e7d613).
        CheckConstraint("consent_basis IN ('inquiry', 'application')", name="consent_basis_enum"),
        CheckConstraint(f"entry_kind IN {ENTRY_KINDS!r}", name="entry_kind_enum"),
        # (tenant_id, campaign_id), so a source cannot point at another tenant's campaign.
        ForeignKeyConstraint(
            ["tenant_id", "campaign_id"],
            ["campaigns.tenant_id", "campaigns.id"],
            name="fk_inbound_webhooks_campaign_same_tenant",
            ondelete="SET NULL (campaign_id)",
            use_alter=True,
        ),
        Index(
            "ix_inbound_webhooks_campaign",
            "campaign_id",
            postgresql_where=text("campaign_id IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    source: Mapped[str] = mapped_column(String, nullable=False)
    #: What a submission to this source IS (D-943): an `inquiry` grants the 7-day window,
    #: an `application` the 3-month one (`compliance.consent.relationship_window`).
    consent_basis: Mapped[str] = mapped_column(String(16), nullable=False, server_default="inquiry")
    # What the sender presents, sealed (`ingest/sealed_secret`).
    secret_ref: Mapped[str] = mapped_column(Text, nullable=False)
    # The secret this one replaced, honoured until `previous_secret_expires_at` so a
    # rotation does not 401 every submission a client has not finished re-pasting yet
    # (ingest/service.py `accepted_secrets`). Bounded by construction: nothing renews it.
    previous_secret_ref: Mapped[str | None] = mapped_column(Text)
    previous_secret_expires_at: Mapped[datetime | None] = mapped_column()
    agent_id: Mapped[UUID | None] = mapped_column(ForeignKey("agents.id", ondelete="SET NULL"))
    mapping: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    #: The owner's own name for it ("Farm visit sign-up").
    name: Mapped[str | None] = mapped_column(Text)
    #: The one campaign that calls its people (D-1416); NULL is the account's new-people calls.
    campaign_id: Mapped[UUID | None]
    entry_kind: Mapped[str] = mapped_column(String(16), nullable=False, server_default="signed")
    #: The field names its entries came with, never a value: what the owner matches to Phone, Name
    #: and May we call?.
    seen_fields: Mapped[list[str] | None] = mapped_column(JSONB)
    #: Entries taken, in all and on `entries_day` (India).
    entries: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    entries_day: Mapped[date | None] = mapped_column(Date)
    entries_today: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    last_entry_at: Mapped[datetime | None]
    #: The newest day new people of this form were given to, and how many it has
    #: (`campaigns/forms.take_a_day`).
    calls_day: Mapped[date | None] = mapped_column(Date)
    calls_that_day: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")


class FormSheet(PKMixin, TimestampMixin, Base):
    """The Google Sheet a Google Form saves its answers to, and where reading it stands."""

    __tablename__ = "form_sheets"
    __table_args__ = (UniqueConstraint("webhook_id"),)

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    webhook_id: Mapped[UUID] = mapped_column(
        ForeignKey("inbound_webhooks.id", ondelete="CASCADE"), nullable=False
    )
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="SET NULL")
    )
    spreadsheet_id: Mapped[str] = mapped_column(Text, nullable=False)
    worksheet: Mapped[str] = mapped_column(Text, nullable=False)
    #: The header of the column Google stamps each answer's time in: what a row is known by.
    time_column: Mapped[str] = mapped_column(Text, nullable=False)
    time_zone: Mapped[str | None] = mapped_column(Text)
    next_read_at: Mapped[datetime] = mapped_column(server_default=text("now()"), nullable=False)
    last_read_at: Mapped[datetime | None]
    #: Somebody is reading it until then.
    held_until: Mapped[datetime | None]
    failures: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    #: Why it cannot be read, as a code `ingest/form_sheets.PROBLEMS` has words for.
    problem: Mapped[str | None] = mapped_column(Text)


class FormSheetRow(PKMixin, Base):
    """A row of a form's sheet that was taken, or was there when the form was linked."""

    __tablename__ = "form_sheet_rows"
    __table_args__ = (UniqueConstraint("webhook_id", "row_key"),)

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    webhook_id: Mapped[UUID] = mapped_column(
        ForeignKey("inbound_webhooks.id", ondelete="CASCADE"), nullable=False
    )
    row_key: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(server_default=text("now()"), nullable=False)


class OutboundWebhook(PKMixin, TimestampMixin, Base):
    __tablename__ = "outbound_webhooks"
    __table_args__ = (
        CheckConstraint(f"kind IN {OUTBOUND_KINDS!r}", name="kind_enum"),
        # Migration d5f1a3c7e902, the inbound twin's rule: a retiring secret and its
        # deadline are one fact.
        CheckConstraint(
            "(previous_secret_ref IS NULL) = (previous_secret_expires_at IS NULL)",
            name="previous_secret_paired",
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String, nullable=False)
    url: Mapped[str | None] = mapped_column(Text)
    # A webhook's signing secret, sealed (`integrations/sealed_signing`); for a sheet and
    # LeadSquared the id of the connection they write with.
    secret_ref: Mapped[str | None] = mapped_column(Text)
    # A webhook's signing secret before its last rotation. Every delivery is signed with it
    # as well as with `secret_ref` until `previous_secret_expires_at`, so a receiver can
    # switch secrets without refusing a single delivery (`service.rotate_endpoint_secret`).
    previous_secret_ref: Mapped[str | None] = mapped_column(Text)
    previous_secret_expires_at: Mapped[datetime | None] = mapped_column()
    events: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False)
    mapping: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")

    # Per-endpoint opt-ins for `call.completed` (migration c3a9f1b48e70). All default
    # FALSE: the base contract is summary-and-outcome only, and each of these lets a
    # client ask for more against their OWN endpoint — a fact recorded in the config row
    # rather than assumed. `include_raw_transcript` is the unredacted transcript and is
    # gated at the registration route with the same role control as a raw read
    # (`calls:read_raw`); every delivery that carries it writes an `audit_log` row
    # (hard rule 5). See `integrations.service.call_completed_payload`.
    include_recording_url: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    include_transcript: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    include_raw_transcript: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    #: Registered with `*` and asked for event types added later as well (D-1049). Off,
    #: `*` is the events that existed when the endpoint was saved.
    auto_subscribe_new_events: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    #: For every call of the business, or only for the campaigns and lines that chose it
    #: (`job_destinations`, D-1178).
    every_call: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    #: The breaker (D-1049, `integrations/breaker.py`): set when every delivery failed for
    #: 72 hours. Deliveries are held, not sent, until Resume clears it.
    paused_at: Mapped[datetime | None] = mapped_column()
    #: When the failing streak that paused it began; Resume also replays failures from then.
    failing_since: Mapped[datetime | None] = mapped_column()
    #: Why it is paused when the breaker did not do it: `key_maker_left`, the person whose API
    #: key made it was taken off the team. Read only while `paused_at` is set.
    pause_reason: Mapped[str | None] = mapped_column(String)
    #: The API key that created this endpoint through `/api/v1`; NULL when a person did.
    managed_by_key_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("api_keys.id", ondelete="SET NULL")
    )


class JobDestination(PKMixin, TimestampMixin, Base):
    """Does one campaign or inbound line send its results to one destination? No row means as
    the destination says (`OutboundWebhook.every_call`)."""

    __tablename__ = "job_destinations"
    __table_args__ = (
        CheckConstraint("(campaign_id IS NULL) <> (inbound_line_id IS NULL)", name="one_job"),
        Index(
            "uq_job_destinations_campaign_id",
            "campaign_id",
            "endpoint_id",
            unique=True,
            postgresql_where=text("campaign_id IS NOT NULL"),
        ),
        Index(
            "uq_job_destinations_inbound_line_id",
            "inbound_line_id",
            "endpoint_id",
            unique=True,
            postgresql_where=text("inbound_line_id IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    endpoint_id: Mapped[UUID] = mapped_column(
        ForeignKey("outbound_webhooks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    campaign_id: Mapped[UUID | None] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    inbound_line_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("inbound_lines.id", ondelete="CASCADE")
    )
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False)


class WebhookDelivery(PKMixin, Base):
    """Forensic trail (SEC-COMP §4 breach forensics). Not tenant-RLS'd: engine
    webhooks arrive before tenant resolution; rows carry payload refs, not payloads.

    **THE TWO DIRECTIONS ARE NOT THE SAME KIND OF RECORD, AND AN INVESTIGATOR MEETS THIS
    DECLARATION BEFORE THEY MEET ANY QUERY** (D-219; the finding is R-9 in
    `docs/evidence/audit-reliability.md`).

    `direction='out'` IS complete: `integrations.service.record_delivery` upserts a row
    per delivery id whatever the outcome, so every attempt we made — delivered, failed,
    skipped — is on file with its status, attempts and `payload_ref`.

    `direction='in'` is a record of what we ACCEPTED, not of what arrived. The receiver
    (`apps/voice-runtime/webhook_routes.py`) writes its row inside `if claimed:`, so a
    delivery refused at the source-IP check, refused over the size cap, refused as
    unkeyable, or abandoned at the claim deadline leaves NOTHING here. That is not an
    omission to be fixed by writing more rows: those four refusals happen before the
    request has become an event at all, hard rule 3 forbids a DB write on that path, and
    the write rate on an unauthenticated endpoint is the CALLER'S to choose. Inbound
    scope is read from the alert stream instead —
    `integrations.service.INBOUND_REFUSAL_ALERTS` names the codes and
    `integrations/service.py` carries the full argument.

    A `duplicate` is the one inbound outcome that leaves no row here and IS still
    durably recorded: `webhook_inbox_events.duplicate_count` counts it, keyed on the
    transition."""

    __tablename__ = "webhook_deliveries"
    __table_args__ = (
        CheckConstraint(f"direction IN {DELIVERY_DIRECTIONS!r}", name="direction_enum"),
        Index(
            "ix_webhook_deliveries_retry_due",
            "next_attempt_at",
            postgresql_where=text("status = 'retrying'"),
        ),
    )

    direction: Mapped[str] = mapped_column(String, nullable=False)
    source: Mapped[str | None] = mapped_column(Text)
    event_type: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    signature_valid: Mapped[bool | None] = mapped_column(Boolean)
    payload_ref: Mapped[str | None] = mapped_column(Text)  # object-storage key
    # Why a failed delivery failed, in OUR vocabulary: an authored refusal code
    # (`sheet_not_shared`, `no_credential_ref`) or an exception type. NEVER vendor prose
    # — a provider's error string is untrusted text that can quote the payload we handed
    # it, and this column is read by a client-facing screen (hard rule 6).
    reason: Mapped[str | None] = mapped_column(Text)
    # Outbound only (D-23): which client endpoint this attempt targeted. The delivery
    # screen scopes by it THROUGH `outbound_webhooks`, which is tenant-RLS'd, so this
    # table needs no policy of its own (migration 4be32bf3d12c).
    # RESTRICT, NOT SET NULL. The delivery screen scopes by this column THROUGH
    # `outbound_webhooks` (the tenant-RLS'd parent), so a NULLed `endpoint_id` is not a
    # tidy orphan — it is a delivery attempt that has left its tenant's visibility
    # entirely, unreachable by the screen and by anything that scopes through the parent.
    # SET NULL turned "you cannot delete an endpoint that has delivery history" into
    # "deleting it silently detaches that history", which is the weaker guarantee wearing
    # the stronger one's clothes. Nullable stays: an INBOUND delivery has no endpoint.
    endpoint_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("outbound_webhooks.id", ondelete="RESTRICT")
    )
    # Outbound webhooks only (migration d5f1a3c7e902): a transient failure leaves the row
    # `retrying` until this instant, when `workers/outbound_webhooks.
    # retry_outbound_deliveries` re-enqueues the delivery from `outbox_message_id`, the
    # outbox message whose payload is its body. NULL when nothing is waiting.
    next_attempt_at: Mapped[datetime | None] = mapped_column()
    outbox_message_id: Mapped[UUID | None] = mapped_column()
    #: A test delivery (`POST /v1/integrations/endpoints/{id}/test`): synthetic data, one
    #: attempt, never counted by the breaker.
    is_test: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    first_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)
    last_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)


class IntegrationEvent(Base):
    """One event as it left the fan-out, for the pull feed (D-1049, `integrations/feed.py`).

    Holds the domain data before any endpoint's masking; the feed masks at read. Never
    updated (trigger); deleted by the 30-day sweep and by an erasure, which is why it is
    not an append-only ledger. `txid` orders the feed by commit visibility, see
    `feed.VISIBLE_SQL`."""

    __tablename__ = "integration_events"
    __table_args__ = (
        Index("ix_integration_events_feed", "tenant_id", "txid", "id"),
        Index("ix_integration_events_created_at", "created_at"),
        Index(
            "ix_integration_events_lead_id",
            "lead_id",
            postgresql_where=text("lead_id IS NOT NULL"),
        ),
        Index(
            "ix_integration_events_call_id",
            "call_id",
            postgresql_where=text("call_id IS NOT NULL"),
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False
    )
    event_type: Mapped[str] = mapped_column(Text, nullable=False)
    data: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False)
    lead_id: Mapped[UUID | None] = mapped_column()
    call_id: Mapped[UUID | None] = mapped_column()
    txid: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("(pg_current_xact_id()::text)::bigint")
    )
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)


class IntegrationEventCursor(Base):
    """One consumer's durable position in the feed (D-1049). `consumer_id` is the API key."""

    __tablename__ = "integration_event_cursors"
    __table_args__ = (
        CheckConstraint("(after_txid IS NULL) = (after_event_id IS NULL)", name="position_paired"),
    )

    consumer_id: Mapped[UUID] = mapped_column(
        ForeignKey("api_keys.id", ondelete="CASCADE"), primary_key=True
    )
    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    after_txid: Mapped[int | None] = mapped_column(BigInteger)
    after_event_id: Mapped[UUID | None] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), nullable=False)
