"""Tables behind the ACTIONS feature (migration e1f7a3c920b4).

`integration_credentials` — one saved, reusable, envelope-encrypted credential per
(tenant, vendor). Reused across agents and actions: an action references it by id, so
rotating the row updates every action that points at it ("rotate-updates-all", the
founder's requirement). NOT append-only — a rotation is an UPDATE of the sealed columns
under an optimistic-concurrency `version` bump, which is the standard shape for a mutable
credential and the one `credentials.py` argues for.

`action_setups` — an in-call action as the CLIENT set it up, once, for any of its agents to
use (D-1155).

`action_tools` — one in-call tool definition per (agent, name): an agent's use of a set-up,
with every value in it. Carries the LLM-facing
description, the parameter spec (each slot bound to a static value, a call variable, or an
AI-inferred argument), the kind-specific config, the trigger (during/after the call) and
the reusable credential it uses. Mutable: editing a tool is an UPDATE; the change reaches
live calls at the next publish (the "Apply to live calls" action), exactly as a voice or
cap change does.

`job_actions` — what one campaign or inbound line does with one of its agent's actions
(D-1178): its switch, and only the settings it changed.

All are tenant-scoped with FORCEd RLS (hard rule 1). The migration ships the policy and a
cross-tenant zero-rows test lives beside it.

WHY THE SECRET IS BYTES HERE AND NOT AN `sm://` REFERENCE. The platform's own vendor keys
live in `platform_secrets` and the outbound-webhook signing secret is a raw column; a
TENANT's third-party credential is a third case, and DATA-MODEL §11's `tenant_secrets`
names it: envelope-encrypted in-row under a per-tenant AAD context, so one tenant's
ciphertext cannot be moved into another's row (`core/envelope.seal`). It is never returned
by any route — `credentials.py` has no read-back, only `last_four`.
"""

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from apps.api.db.base import Base, PKMixin, TimestampMixin

# Which vendor a saved credential authenticates to. `custom_api` is the generic REST case
# (a bearer token or api key for the client's own endpoint); the WhatsApp BSPs and Google
# each get their own so a screen can label them and `whatsapp.py`/`calendar.py` can refuse
# a credential of the wrong kind.
INTEGRATION_KINDS = (
    "aisensy",
    "meta_cloud",
    "interakt",
    "custom_api",
    "google_calendar",
    # D-700: the CLIENT's own Razorpay key pair (never WHYB Voice's billing keys, which are
    # platform secrets) and the two CRMs' OAuth refresh tokens.
    "razorpay",
    "zoho_crm",
    "hubspot",
    # D-703: the client's own Google connection for Sheets, scope `drive.file`: it reaches
    # only the spreadsheets they pick in Google's Picker.
    "google_sheets",
    # D-942: the client's LeadSquared access key and secret key, sealed together.
    "leadsquared",
)

# The three top-level action types the founder's spec names. The WhatsApp BSP variant and
# the calendar provider are sub-selections in `provider` below, not separate kinds — a
# client picks "send a WhatsApp" and then which BSP delivers it.
ACTION_KINDS = (
    "custom_api",
    "whatsapp",
    "calendar",
    # D-700. `caller_lookup` is the agent's first call on an inbound call: the voice platform
    # has no pre-call hook for inbound calls, so "who is this" is an action like any other.
    "sheets",
    "payment_link",
    "crm",
    "caller_lookup",
)

# When the action runs. `during_call` is declared to the engine as a function the LLM may
# invoke mid-conversation; `after_call` is NOT a tool at all — it runs in the post-call
# pipeline once the transcript is in, so it never touches the latency path. No new
# `after_call` tool is accepted (D-966: after-call work is a Follow-up, results go out from
# Integrations); the value stays for the rows stored before, which still run.
ACTION_TRIGGERS = ("during_call", "after_call")

# The concrete implementation behind a `whatsapp` or `calendar` action. `custom` is the
# "Other WhatsApp provider" fallback the spec asks for, delivered through the generic REST
# path. NULL for a `custom_api` action, whose implementation is the kind itself.
ACTION_PROVIDERS = (
    "aisensy",
    "meta_cloud",
    "interakt",
    "custom",
    "google",
    # D-700: the CRM behind a `crm` or `caller_lookup` action, the payment provider, and the
    # two other sources a caller lookup reads (a shared sheet, the client's own API).
    "zoho",
    "hubspot",
    "razorpay",
    "sheet",
    "api",
)


class IntegrationCredential(PKMixin, TimestampMixin, Base):
    __tablename__ = "integration_credentials"
    __table_args__ = (
        CheckConstraint(f"kind IN {INTEGRATION_KINDS!r}", name="kind_enum"),
        # A non-blank human label per credential, so the picker on a tool form shows
        # something a person chose rather than a uuid.
        CheckConstraint("length(btrim(label)) > 0", name="label_not_blank"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String, nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)

    # Envelope (core/envelope.py). The secret plaintext is NEVER a column — sealed under
    # `integration_cred:<tenant_id>:<id>` so a row cannot be moved between tenants.
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    nonce: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    dek_wrapped: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    dek_nonce: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    kek_version: Mapped[int] = mapped_column(Integer, nullable=False)
    # Enough to tell two credentials apart in a support call; masked below 8 chars by
    # `core/envelope.last_four`. The only fragment of the secret this table can carry.
    last_four: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    # Optimistic-concurrency counter, bumped on every rotation. A rotate reads the version
    # it saw and writes `WHERE version = :seen`, so two concurrent rotations cannot both
    # land (BACKEND-PATTERNS §5) — CAS rather than read-then-write.
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")

    # Non-secret configuration bound to THIS credential rather than to a tool, so it is
    # reused with the credential. Google Calendar's connected account email and granted
    # scopes go here; a plain api-key credential leaves it NULL.
    non_secret: Mapped[dict[str, object] | None] = mapped_column(JSONB)


#: What messages a customer or asks for money: chosen agent by agent, never for every agent.
PER_AGENT_KINDS = ("whatsapp", "payment_link")


class ActionSetup(PKMixin, TimestampMixin, Base):
    """One action as the business set it up, used by any number of its agents (D-1155).

    The agents' own rows (`action_tools`) carry the values a call reads; `actions/setups.py`
    is the one writer that keeps them the same as this one, setting by setting.
    """

    __tablename__ = "action_setups"
    __table_args__ = (
        CheckConstraint(f"kind IN {ACTION_KINDS!r}", name="kind_enum"),
        CheckConstraint(f"trigger IN {ACTION_TRIGGERS!r}", name="trigger_enum"),
        CheckConstraint(
            f"provider IS NULL OR provider IN {ACTION_PROVIDERS!r}", name="provider_enum"
        ),
        CheckConstraint("length(btrim(name)) > 0", name="name_not_blank"),
        CheckConstraint(
            f"NOT (every_agent AND kind IN {PER_AGENT_KINDS!r})", name="every_agent_kind"
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String, nullable=False)
    provider: Mapped[str | None] = mapped_column(String)
    name: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    trigger: Mapped[str] = mapped_column(String, nullable=False, server_default="during_call")
    pre_call_message: Mapped[str | None] = mapped_column(Text)
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="SET NULL")
    )
    config: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False)
    params: Mapped[list[dict[str, object]]] = mapped_column(JSONB, nullable=False)
    #: The owner made it one for every agent: a new agent starts with it.
    every_agent: Mapped[bool] = mapped_column(nullable=False, server_default="false")


class ActionTool(PKMixin, TimestampMixin, Base):
    __tablename__ = "action_tools"
    __table_args__ = (
        CheckConstraint(f"kind IN {ACTION_KINDS!r}", name="kind_enum"),
        CheckConstraint(f"trigger IN {ACTION_TRIGGERS!r}", name="trigger_enum"),
        CheckConstraint(
            f"provider IS NULL OR provider IN {ACTION_PROVIDERS!r}", name="provider_enum"
        ),
        # A snake_case-ish function name, non-blank, so the engine declaration and the LLM
        # have something to call. The stricter shape (snake_case, unique per agent) is
        # enforced in `service.py` where a client-facing message can explain it.
        CheckConstraint("length(btrim(name)) > 0", name="name_not_blank"),
        # One tool name per agent — it is the function name the LLM calls, and two tools
        # answering to one name is an ambiguous dispatch. Names the columns the upsert
        # conflict-targets.
        UniqueConstraint("agent_id", "name", name="uq_action_tools_agent_name"),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    # The agent this tool belongs to. CASCADE: a tool has no meaning without its agent, and
    # a soft-deleted agent's tools should go with it rather than dangle.
    agent_id: Mapped[UUID] = mapped_column(
        ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String, nullable=False)
    provider: Mapped[str | None] = mapped_column(String)
    name: Mapped[str] = mapped_column(String, nullable=False)
    # WHEN the LLM should call this — the text the model reads. For a during-call WhatsApp
    # send this is the client's natural-language "when during the call" condition.
    description: Mapped[str] = mapped_column(Text, nullable=False)
    enabled: Mapped[bool] = mapped_column(nullable=False, server_default="true")
    trigger: Mapped[str] = mapped_column(String, nullable=False, server_default="during_call")
    # The filler line the agent speaks while our endpoint runs the external call, so the
    # caller does not hear silence over the round trip.
    pre_call_message: Mapped[str | None] = mapped_column(Text)

    # The saved credential this tool uses. SET NULL rather than RESTRICT so deleting a
    # credential does not wedge on its references — a tool whose credential vanished is
    # refused loudly at execution (`no_credential`) rather than being undeletable.
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="SET NULL")
    )

    # Kind-specific configuration and the parameter spec. JSONB rather than columns because
    # the three kinds carry different shapes and validation lives in `service.py`:
    #   custom_api: {method, url, headers[], query[], body[]}  each field {source, ...}
    #   whatsapp:   {phone_number_id?, template, language?, header_var?, body_vars[]}
    #   calendar:   {calendar_id, operation: book|check}
    # `params` is the normalized parameter spec each field references — a list of
    # {name, source: static|lead_var|ai, ...} — kept beside config so the engine
    # declaration and the executor read one shape.
    config: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False)
    params: Mapped[list[dict[str, object]]] = mapped_column(JSONB, nullable=False)

    #: The set-up this action comes from. NULL only on a row written by the release before
    #: D-1155 during a deploy (`setups.ensure_setup` links it).
    setup_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("action_setups.id", ondelete="SET NULL"), index=True
    )
    #: The settings this agent keeps for itself (`setups.settings_of`'s names). Their values
    #: are the ones in this row; an edit to the set-up leaves them alone.
    own_settings: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default="{}"
    )


class JobActionSetting(PKMixin, TimestampMixin, Base):
    """One campaign's or line's say over one of its agent's actions. No row means on, with the
    agent's settings (`actions/jobs.py`)."""

    __tablename__ = "job_actions"
    __table_args__ = (
        CheckConstraint("(campaign_id IS NULL) <> (inbound_line_id IS NULL)", name="one_job"),
        Index(
            "uq_job_actions_campaign_id",
            "campaign_id",
            "tool_id",
            unique=True,
            postgresql_where=text("campaign_id IS NOT NULL"),
        ),
        Index(
            "uq_job_actions_inbound_line_id",
            "inbound_line_id",
            "tool_id",
            unique=True,
            postgresql_where=text("inbound_line_id IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    tool_id: Mapped[UUID] = mapped_column(
        ForeignKey("action_tools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    campaign_id: Mapped[UUID | None] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    inbound_line_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("inbound_lines.id", ondelete="CASCADE")
    )
    enabled: Mapped[bool] = mapped_column(nullable=False)
    #: The settings it changed, by `settings.settings_of`'s names. Their values are in
    #: `settings`, except the connected account, which is a column so that disconnecting the
    #: account clears it.
    own_settings: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default="{}"
    )
    settings: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False, server_default="{}")
    credential_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("integration_credentials.id", ondelete="SET NULL")
    )


class BookingSheet(PKMixin, TimestampMixin, Base):
    """One tab of a client's own Google Sheet that holds free times (D-1427). What is in it stays
    with Google: no name, number or time is kept here."""

    __tablename__ = "booking_sheets"
    __table_args__ = (UniqueConstraint("tenant_id", "spreadsheet_id", "worksheet"),)

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    spreadsheet_id: Mapped[str] = mapped_column(Text, nullable=False)
    worksheet: Mapped[str] = mapped_column(Text, nullable=False)
    #: We made the file for them, so the days to come are ours to add.
    made: Mapped[bool] = mapped_column(nullable=False, server_default="false")
    #: The last day we wrote times for. It only moves forward.
    filled_to: Mapped[date | None] = mapped_column()
    next_look_at: Mapped[datetime] = mapped_column(server_default=text("now()"), nullable=False)
    #: The file's name, as its owner chose it, for the warning that names it.
    name: Mapped[str | None] = mapped_column(Text)
    #: What the last look found free; NULL while no running campaign or live line uses it.
    free: Mapped[int | None] = mapped_column(Integer)
    #: Since when the owner has been told that few are left, and how many times there were then
    #: (`notifications/few_times`).
    low_since: Mapped[datetime | None] = mapped_column()
    low_times: Mapped[int | None] = mapped_column(Integer)


#: Where an invocation came from: a call, the background job that
#: finished a slow in-call write, the post-call pipeline, or the client's Test button.
INVOCATION_SOURCES = ("in_call", "background", "after_call", "test")


class ActionInvocation(PKMixin, TimestampMixin, Base):
    """One run of an action, for the per-action call log (D-700, migration f8b3d6a2c917).

    Written by `workers/action_audit` beside the `audit_log` row, which has no outcome
    column. Ids, an outcome code and a duration only (hard rule 6): `call_ref` is the
    engine's call id, never a number. Pruned to 90 days by that job.
    """

    __tablename__ = "action_invocations"
    __table_args__ = (
        CheckConstraint(f"source IN {INVOCATION_SOURCES!r}", name="source_enum"),
        CheckConstraint("length(status) BETWEEN 1 AND 64", name="status_len"),
        Index("ix_action_invocations_tool_created", "tool_id", "created_at"),
        Index(
            "ix_action_invocations_message_ref",
            "tenant_id",
            "message_ref",
            postgresql_where=text("message_ref IS NOT NULL"),
        ),
    )

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    agent_id: Mapped[UUID] = mapped_column(nullable=False)
    tool_id: Mapped[UUID] = mapped_column(
        ForeignKey("action_tools.id", ondelete="CASCADE"), nullable=False
    )
    source: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[str] = mapped_column(String, nullable=False)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    call_ref: Mapped[str | None] = mapped_column(String)
    #: The account it ran on: a campaign or line may use another than its agent's (D-1178).
    credential_id: Mapped[UUID | None] = mapped_column()
    #: The WhatsApp it sent (`whatsapp/webhooks.message_ref`), which Meta's "not delivered" and
    #: a reply that answers it name.
    message_ref: Mapped[str | None] = mapped_column(String(64))
    #: That WhatsApp went to the person on the call, whose number the call then says.
    to_caller: Mapped[bool | None] = mapped_column()


__all__ = [
    "ACTION_KINDS",
    "ACTION_PROVIDERS",
    "ACTION_TRIGGERS",
    "INTEGRATION_KINDS",
    "INVOCATION_SOURCES",
    "PER_AGENT_KINDS",
    "ActionInvocation",
    "ActionSetup",
    "ActionTool",
    "BookingSheet",
    "IntegrationCredential",
    "JobActionSetting",
]
