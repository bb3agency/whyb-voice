"""Action-tool CRUD, validation, and the publish-time engine declaration.

This module owns the RULES of the ACTIONS feature that are not vendor-specific:
what a valid tool looks like, how its parameter bindings cross-check against its config,
which tools become engine functions at publish, and how a stored tool is loaded for
execution. The vendor rendering is an adapter's (hard rule 2); the external calls
are in `whatsapp.py` / `calendar.py` / the custom-API path in `execution.py`.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final, Protocol
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import ActionToolParam, ActionToolSpec
from whyb_shared.lead_fields import CORE_KEYS
from whyb_shared.voice_session import LINE_TOOLS

from apps.api.actions.credentials import credential_kind
from apps.api.actions.models import ACTION_KINDS, ACTION_PROVIDERS, ACTION_TRIGGERS
from apps.api.actions.schema import (
    SHEET_SETTINGS,
    SPOKEN_CONSENT_ARGS,
    CalendarConfig,
    CallerLookupConfig,
    CrmConfig,
    CustomApiConfig,
    ParamSpec,
    PaymentLinkConfig,
    SheetsConfig,
    WhatsAppConfig,
    lead_field_key,
)
from apps.api.core.errors import ProblemError, validation_fields
from apps.api.db.base import uuid7
from apps.api.db.ownership import assert_visible
from apps.api.db.result import rowcount_of
from apps.api.db.session import session_tenant
from apps.api.engine.in_call_actions import MIN_DESCRIPTION_CHARS
from apps.api.integrations.egress_guard import assert_public_http_url

# A function name the LLM can call, because every enabled during-call action becomes a tool
# of the agent under this name: 3 to 40 characters, lower case letters, numbers and
# underscores, starting with a letter.
_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,39}$")

#: Names a client action may not take: our own in-call actions
#: (`reliability/engine_actions.ACTION_NAMES`) and the names they had before, which a client
#: action would shadow.
RESERVED_ACTION_NAMES: frozenset[str] = frozenset(
    {
        "search_knowledge",
        "look_up_public",
        "capture_lead",
        "escalate_to_human",
        "schedule_callback",
        "call_them_now",
        "send_whatsapp",
        "send_sms",
        "reply_by_email",
        "send_media",
        "send_link",
        "add_number_to_do_not_call",
        "arrange_return_call",
        "cancel_return_call",
        "connect_to_staff_member",
        "record_do_not_call",
        "schedule_call_back",
        "cancel_call_back",
        "request_human_handoff",
        # Tell my team (D-904, `team_alerts/service.TEAM_ACTION_NAME`).
        "tell_the_team",
        # A person's own booking (D-1332, `appointments/in_call.TOOL_NAME`).
        "answer_booking",
    }
    # What the call engine itself lets an agent do on the line.
    | LINE_TOOLS
)
#: Compared with underscores removed, so a near-twin of a reserved name is refused too.
_RESERVED_SQUASHED: frozenset[str] = frozenset(n.replace("_", "") for n in RESERVED_ACTION_NAMES)

# Ceilings on the caller-controlled counts this feature exposes in a response. A tenant mints
# tools (like endpoints or knowledge sources), and `ActionsSettingsOut.tools` /
# `ToolOut.params` echo the stored rows in full — so the counts get a stated bound rather
# than trusting that operators keep them small (`scripts/check_list_bounds.py`, D-302). Both
# are generous relative to any real agent; a request past them is misuse, not a shape we
# materialise. `MAX_TOOL_PARAMS` also bounds the request model in `actions/routes.py`.
MAX_TOOLS_PER_AGENT = 100
MAX_TOOL_PARAMS = 50
#: Set-ups one business may keep (`action_setups`), which its agents' pages list.
MAX_SETUPS_PER_TENANT = 200
#: The voice platform takes up to 20 parameters on an action (create-action.md,
#: `parameters.maxItems`); the agent-filled ones are what it declares.
MAX_AGENT_FILLED_PARAMS = 20

#: Which providers each action kind may name. `None` in a set means "no provider".
_KIND_PROVIDERS: dict[str, frozenset[str | None]] = {
    "custom_api": frozenset({None}),
    "whatsapp": frozenset({"aisensy", "meta_cloud", "interakt", "custom"}),
    # A booking kept in a calendar, or in a sheet with one row for each time (D-1427).
    "calendar": frozenset({"google", "sheet"}),
    "sheets": frozenset({None}),
    "payment_link": frozenset({"razorpay"}),
    "crm": frozenset({"zoho", "hubspot"}),
    "caller_lookup": frozenset({"zoho", "hubspot", "sheet", "api"}),
}

#: The saved-credential kind each (action kind, provider) must use; absent means the action
#: takes no credential of its own.
_CREDENTIAL_KIND: dict[tuple[str, str | None], str] = {
    ("custom_api", None): "custom_api",
    ("whatsapp", "aisensy"): "aisensy",
    ("whatsapp", "meta_cloud"): "meta_cloud",
    ("whatsapp", "interakt"): "interakt",
    ("calendar", "google"): "google_calendar",
    ("calendar", "sheet"): "google_sheets",
    ("sheets", None): "google_sheets",
    ("caller_lookup", "sheet"): "google_sheets",
    ("payment_link", "razorpay"): "razorpay",
    ("crm", "zoho"): "zoho_crm",
    ("crm", "hubspot"): "hubspot",
    ("caller_lookup", "zoho"): "zoho_crm",
    ("caller_lookup", "hubspot"): "hubspot",
    ("caller_lookup", "api"): "custom_api",
}
#: Kinds whose credential is REQUIRED (the custom API's is optional: an open endpoint).
_CREDENTIAL_REQUIRED: frozenset[tuple[str, str | None]] = frozenset(
    key for key in _CREDENTIAL_KIND if key not in {("custom_api", None), ("caller_lookup", "api")}
)
#: Kinds that only make sense while the caller is on the line.
_DURING_CALL_ONLY: frozenset[str] = frozenset({"caller_lookup", "payment_link"})

ActionConfig = (
    CustomApiConfig
    | WhatsAppConfig
    | CalendarConfig
    | SheetsConfig
    | PaymentLinkConfig
    | CrmConfig
    | CallerLookupConfig
)
_CONFIG_MODELS: dict[str, type[ActionConfig]] = {
    "custom_api": CustomApiConfig,
    "whatsapp": WhatsAppConfig,
    "calendar": CalendarConfig,
    "sheets": SheetsConfig,
    "payment_link": PaymentLinkConfig,
    "crm": CrmConfig,
    "caller_lookup": CallerLookupConfig,
}


@dataclass(frozen=True, slots=True)
class LoadedTool:
    """A stored tool parsed for execution — what every in-call door and the background
    job need, with no ORM object crossing the boundary."""

    id: UUID
    tenant_id: UUID
    agent_id: UUID
    kind: str
    provider: str | None
    name: str
    description: str
    pre_call_message: str | None
    trigger: str
    enabled: bool
    credential_id: UUID | None
    config: dict[str, Any]
    params: list[dict[str, Any]]
    #: The business's set-up it comes from, and the settings it keeps for itself
    #: (`actions/setups.py`).
    setup_id: UUID | None = None
    own_settings: tuple[str, ...] = ()


def kept_in_a_sheet(tool: Configured) -> bool:
    """A booking whose times are rows of the client's own Google Sheet (D-1427)."""
    return tool.kind == "calendar" and tool.provider == "sheet"


class Configured(Protocol):
    """An action as somebody keeps it: a `LoadedTool`, or the business's `setups.Setup`."""

    @property
    def kind(self) -> str: ...
    @property
    def provider(self) -> str | None: ...
    @property
    def description(self) -> str: ...
    @property
    def trigger(self) -> str: ...
    @property
    def pre_call_message(self) -> str | None: ...
    @property
    def credential_id(self) -> UUID | None: ...
    @property
    def params(self) -> list[dict[str, Any]]: ...
    @property
    def config(self) -> dict[str, Any]: ...


def _stored(config: ActionConfig) -> str:
    """The settings as their row keeps them. The ones a calendar booking does not use are left
    out: the release before D-1427 refuses a name it has never heard, and reads the same rows
    after a roll-back."""
    kept = config.model_dump(mode="json")
    if isinstance(config, CalendarConfig) and config.spreadsheet_id is None:
        kept = {k: v for k, v in kept.items() if k not in SHEET_SETTINGS}
    return json.dumps(kept)


def normal_config(kind: str, config: Mapping[str, Any]) -> dict[str, Any]:
    """A stored config with every setting of its kind present, for comparing two. One its
    model no longer reads is compared as it stands."""
    try:
        return _CONFIG_MODELS[kind].model_validate(config).model_dump(mode="json")
    except ValueError:
        return dict(config)


def normal_params(params: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The same for the parameter list."""
    try:
        return [ParamSpec.model_validate(p).model_dump() for p in params]
    except ValueError:
        return list(params)


def _parse_config(kind: str, config: dict[str, Any]) -> ActionConfig:
    """Validate a raw config dict against its kind's model, as a client-facing refusal."""
    try:
        return _CONFIG_MODELS[kind].model_validate(config)
    except ValueError as exc:
        # `detail=str(exc)` here round-tripped the operator's own submitted config back to
        # them, and a `custom_api` action config can contain a credential they typed — in
        # pydantic v2 `str(ValidationError)` embeds `input_value=…`. Emit the flat field
        # triple instead (field name + rule, value dropped), which is what they need to fix
        # it, via the one converter the global validation handler's shape comes from.
        raise ProblemError(
            kind="validation",
            code="action_config_invalid",
            title="That action is not configured correctly",
            detail="Some of the settings for this action need another look.",
            fields=validation_fields(exc),
            remediation="Check the highlighted settings and save again.",
        ) from exc


def _is_sheet_record(kind: str, config: Mapping[str, Any]) -> bool:
    return kind == "sheets" and config.get("operation") == "record"


def _assert_not_after_call_work(
    *, kind: str, trigger: str, config: Mapping[str, Any], previous: Configured | None
) -> None:
    """What happens after a call has one home each: a Follow-up started by "call ended"
    does the work, and an Integrations destination receives the results (a sheet row, the
    client's own system, their CRM). An agent action is something the agent does ON the
    call, so a new after-call action, or a new sheet-writing one, is refused.

    A tool already stored that way keeps it: those rows still run in the post-call
    pipeline until their owner turns them off, so an edit that leaves the trigger or the
    sheet write as it was is allowed. Refusing those edits would only stop an owner fixing
    a broken account on a live row."""
    if trigger == "after_call" and (previous is None or previous.trigger != "after_call"):
        raise ProblemError.business_rule(
            "action_after_call_moved",
            "Actions run during the call. What happens after a call is a Follow-up.",
            remediation="Make a Follow-up that starts when a call ends.",
        )
    if _is_sheet_record(kind, config) and (
        previous is None or not _is_sheet_record(previous.kind, previous.config)
    ):
        raise ProblemError.business_rule(
            "action_sheet_moved",
            "Call results reach a Google Sheet from Integrations.",
            remediation="Add the sheet on Integrations, under Results go to.",
        )


def _validate(
    *,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    params_raw: list[dict[str, Any]],
    config_raw: dict[str, Any],
    previous: Configured | None,
) -> tuple[list[ParamSpec], ActionConfig]:
    """Every rule a tool must satisfy before it can be stored, as actionable refusals.
    `previous` is the stored tool an edit replaces, None for a new one."""
    if kind not in ACTION_KINDS:
        raise ProblemError.business_rule(
            "action_kind_unknown",
            f"{kind!r} is not an action type.",
            remediation=f"Use one of: {', '.join(ACTION_KINDS)}.",
        )
    if trigger not in ACTION_TRIGGERS:
        raise ProblemError.business_rule(
            "action_trigger_unknown",
            f"{trigger!r} is not a valid trigger.",
            remediation=f"Use one of: {', '.join(ACTION_TRIGGERS)}.",
        )
    if trigger == "after_call" and kind in _DURING_CALL_ONLY:
        raise ProblemError.business_rule(
            "action_during_call_only",
            "This action only works while the caller is on the line.",
            remediation="Set it to run during the call.",
        )
    _assert_not_after_call_work(kind=kind, trigger=trigger, config=config_raw, previous=previous)
    if not _NAME_RE.match(name):
        raise ProblemError(
            kind="validation",
            code="action_name_invalid",
            title="That action name will not work",
            detail=(
                "An action name must be 3 to 40 characters: lowercase letters, digits and "
                "underscores, starting with a letter."
            ),
            remediation="For example: `send_price_list` or `book_a_slot`.",
        )
    if len(description.strip()) < MIN_DESCRIPTION_CHARS:
        raise ProblemError(
            kind="validation",
            code="action_description_too_short",
            title="Say a little more about when to use this",
            detail=(
                f"The agent decides from this sentence alone; write at least "
                f"{MIN_DESCRIPTION_CHARS} characters."
            ),
            remediation="Say when the agent should use it, and when not to.",
        )
    if name.replace("_", "") in _RESERVED_SQUASHED:
        raise ProblemError(
            kind="validation",
            code="action_name_reserved",
            title="That name is already used by the agent",
            detail="Your agent already has a built-in ability with this name.",
            remediation="Choose a different name for this action.",
        )
    if provider is not None and provider not in ACTION_PROVIDERS:
        raise ProblemError.business_rule(
            "action_provider_unknown",
            f"{provider!r} is not a known provider.",
            remediation=f"Use one of: {', '.join(ACTION_PROVIDERS)}.",
        )
    allowed = _KIND_PROVIDERS[kind]
    if provider not in allowed:
        choices = sorted(p for p in allowed if p is not None)
        raise ProblemError.business_rule(
            "action_provider_required" if choices else "action_provider_unexpected",
            "This action needs a provider." if choices else "This action takes no provider.",
            remediation=(
                f"Use one of: {', '.join(choices)}." if choices else "Leave the provider unset."
            ),
        )

    params = [ParamSpec.model_validate(p) for p in params_raw]
    names = [p.name for p in params]
    if len(names) != len(set(names)):
        raise ProblemError(
            kind="validation",
            code="action_param_duplicate",
            title="Two values share a name",
            detail="Each value this action sends needs its own name.",
            remediation="Rename one of the two.",
        )
    reserved = sorted({"call_id", *SPOKEN_CONSENT_ARGS} & set(names))
    if reserved:
        # Our body template names the call `call_id`, filled by the platform, and a WhatsApp
        # action carries the caller's spoken answer in `caller_agreed`/`caller_words`; a
        # client parameter of either name would be overwritten by it, or overwrite it.
        raise ProblemError(
            kind="validation",
            code="action_param_reserved",
            title="That name is already used",
            detail=f"`{reserved[0]}` is filled in by WHYB Voice on every call.",
            remediation="Give this value another name.",
        )
    # A WhatsApp-sending action also declares the caller's spoken answer (two parameters).
    most = MAX_AGENT_FILLED_PARAMS - (
        len(SPOKEN_CONSENT_ARGS) if kind in ("whatsapp", "payment_link") else 0
    )
    if sum(1 for p in params if p.source == "ai") > most:
        raise ProblemError.business_rule(
            "action_too_many_questions",
            f"An action may ask the agent for at most {most} values.",
            remediation="Remove some of the values the agent collects.",
        )
    known = set(names)
    config = _parse_config(kind, config_raw)
    _cross_check(config, known, provider=provider)
    return params, config


def check_definition(
    *,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    params: list[dict[str, Any]],
    config: dict[str, Any],
    previous: Configured | None,
) -> None:
    """The stored-tool rules, asked before anything is written — so a card describing an
    action that `create_tool` or `update_tool` would refuse is never shown."""
    _validate(
        kind=kind,
        provider=provider,
        name=name,
        description=description,
        trigger=trigger,
        params_raw=params,
        config_raw=config,
        previous=previous,
    )


async def assert_usable(
    session: AsyncSession,
    *,
    agent_id: UUID | None,
    previous: Configured | None,
    vet_urls: bool = True,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    pre_call_message: str | None,
    credential_id: UUID | None,
    params: list[dict[str, Any]],
    config: dict[str, Any],
) -> tuple[list[ParamSpec], ActionConfig]:
    """Every rule an action must meet before it is stored, whoever keeps it: an agent, the
    business's shared set-up (`agent_id=None`) or one campaign or line."""
    del pre_call_message
    # Proved this tenant's before anything else (`_assert_credential_fits` says why).
    await assert_visible(session, "credential", credential_id)
    parsed_params, parsed_config = _validate(
        kind=kind,
        provider=provider,
        name=name,
        description=description,
        trigger=trigger,
        params_raw=params,
        config_raw=config,
        previous=previous,
    )
    await _assert_lead_fields(session, agent_id=agent_id, params=parsed_params)
    await _assert_credential_fits(
        session, kind=kind, provider=provider, credential_id=credential_id, config=parsed_config
    )
    if vet_urls:
        await _vet_urls(parsed_config)
    return parsed_params, parsed_config


async def agent_field_keys(session: AsyncSession, *, agent_id: UUID | None) -> set[str]:
    """The keys of the details this agent's calls note (any agent's, for None), for
    validating `field:<key>` bindings: what any campaign or line in its voice notes (D-1028),
    and the core every call notes (`whyb_shared.lead_fields`). RLS scopes the read to this
    tenant."""
    from apps.api.campaigns.notes import account_fields

    return set(CORE_KEYS) | {f.key for f in await account_fields(session, agent_id=agent_id)}


async def _assert_lead_fields(
    session: AsyncSession, *, agent_id: UUID | None, params: list[ParamSpec]
) -> None:
    """A `field:<key>` binding must name a detail THIS agent captures. Checked on write, so a
    binding to another agent's field, or to one never defined, is refused with its name rather
    than resolving to nothing on every call."""
    wanted = {
        p.name: key
        for p in params
        if p.source == "lead_var" and (key := lead_field_key(p.lead_var)) is not None
    }
    if not wanted:
        return
    known = await agent_field_keys(session, agent_id=agent_id)
    for name, key in wanted.items():
        if key not in known:
            raise ProblemError(
                kind="validation",
                code="action_param_field_unknown",
                title="This agent does not note that detail",
                detail=f"“{name}” takes a detail this agent does not note.",
                remediation="Pick a detail this agent notes, or add it to that list.",
                fields=[{"name": name, "reason": "unknown captured detail"}],
            )


def _cross_check(config: ActionConfig, known: set[str], *, provider: str | None) -> None:
    """Every binding NAME a config references must exist in `params`. A config that names a
    binding nobody defined is a request field that would be silently dropped."""

    def require(name: str | None) -> None:
        if name is not None and name not in known:
            raise ProblemError(
                kind="validation",
                code="action_param_unbound",
                title="A value is missing",
                detail=f"This action uses “{name}”, which is not among the values it sends.",
                remediation="Add that value, or choose one that is there.",
            )

    def needs(field: str, present: object) -> None:
        if not present:
            raise ProblemError(
                kind="validation",
                code="action_config_incomplete",
                title="That action is missing a setting",
                detail=f"This kind of action needs {field}.",
                remediation="Fill it in and save again.",
            )

    if isinstance(config, CustomApiConfig):
        for field in (*config.headers, *config.query, *config.body):
            require(field.param)
    elif isinstance(config, WhatsAppConfig):
        require(config.recipient_param)
        require(config.header_param)
        for name in config.body_params:
            require(name)
    elif isinstance(config, CalendarConfig):
        require(config.start_param)
        require(config.end_param)
        require(config.summary_param)
        if provider == "sheet":
            needs("the spreadsheet", config.spreadsheet_id)
            if config.operation == "book":
                needs("the value that is the caller's name", config.summary_param)
    elif isinstance(config, SheetsConfig):
        for column in config.columns:
            require(column.param)
    elif isinstance(config, PaymentLinkConfig):
        require(config.amount_param)
    elif isinstance(config, CrmConfig):
        for crm_field in config.fields:
            require(crm_field.param)
        valid = ("Leads", "Contacts") if provider == "zoho" else ("contacts",)
        if config.module not in valid:
            raise ProblemError.business_rule(
                "crm_module_invalid",
                "That record type does not exist in this CRM.",
                remediation=f"Use one of: {', '.join(valid)}.",
            )
    elif provider == "sheet":
        needs("the spreadsheet", config.spreadsheet_id)
        needs("the sheet tab", config.worksheet)
        needs("the phone number column", config.match_header)
        needs("the columns to read", config.return_headers)
    elif provider == "api":
        needs("the address", config.url)
        if not (config.url or "").lower().startswith("https://"):
            raise ProblemError(
                kind="validation",
                code="action_url_not_https",
                title="The address must be secure",
                detail="Only https:// addresses can be called during a call.",
                remediation="Use the https:// address of your API.",
            )


async def _assert_credential_fits(
    session: AsyncSession,
    *,
    kind: str,
    provider: str | None,
    credential_id: UUID | None,
    config: ActionConfig,
) -> None:
    """The credential must be this tenant's AND of the vendor this action talks to: an AiSensy
    key on a Meta action would send one vendor's secret to another.

    Proved BEFORE anything is written: RLS cannot do it, because the FK from
    `action_tools.credential_id` is checked by a system trigger that bypasses row security,
    so a caller-supplied id belonging to another tenant would otherwise be stored as a live
    cross-tenant reference. `assert_visible` answers 404, the doctrine every other
    caller-supplied ref in this tree follows.
    """
    await assert_visible(session, "credential", credential_id)
    expected = _CREDENTIAL_KIND.get((kind, provider))
    if credential_id is None:
        if (kind, provider) in _CREDENTIAL_REQUIRED:
            raise ProblemError.business_rule(
                "action_credential_required",
                "This action needs a connected account.",
                remediation="Connect the account on the Integrations screen, then choose it here.",
            )
    elif (
        expected is None or await credential_kind(session, credential_id=credential_id) != expected
    ):
        raise ProblemError.business_rule(
            "action_credential_wrong_kind",
            "That connected account is for a different service.",
            remediation="Choose the account for the service this action uses.",
        )
    if isinstance(config, PaymentLinkConfig):
        message = config.message
        await assert_visible(session, "credential", message.credential_id)
        if await credential_kind(session, credential_id=message.credential_id) != message.provider:
            raise ProblemError.business_rule(
                "action_credential_wrong_kind",
                "The WhatsApp account chosen for the payment message is for a different service.",
                remediation="Choose the WhatsApp account that matches the provider.",
            )


async def _vet_urls(config: ActionConfig) -> None:
    """SSRF-vet a client-chosen address before the row exists — and again at execution,
    because the tenant owns that name's DNS (egress_guard's TOCTOU argument)."""
    url = config.url if isinstance(config, CustomApiConfig | CallerLookupConfig) else None
    if url:
        await assert_public_http_url(url, field="config.url")


# ---------------------------------------------------------------- CRUD ----


async def list_tools(session: AsyncSession, *, agent_id: UUID) -> list[LoadedTool]:
    rows = (
        await session.execute(
            text(
                f"SELECT {_TOOL_COLUMNS} FROM action_tools "
                "WHERE agent_id = :aid ORDER BY created_at, id"
            ),
            {"aid": agent_id},
        )
    ).all()
    return [_loaded(r) for r in rows]


async def get_tool(session: AsyncSession, *, tool_id: UUID) -> LoadedTool | None:
    """A tool by id alone, WITHIN THE TENANT (RLS).

    FOR THE WRITERS IN THIS MODULE ONLY — `create_tool` and `update_tool` re-read the row
    they just wrote inside the same transaction, where the agent is not in question. A
    ROUTE must not use this: the id in a route's URL is the caller's to choose, and this
    function cannot tell whether the tool belongs to the agent the URL also names. Use
    `get_agent_tool`, which is why it exists.
    """
    row = (
        await session.execute(
            text(f"SELECT {_TOOL_COLUMNS} FROM action_tools WHERE id = :id"),
            {"id": tool_id},
        )
    ).first()
    return _loaded(row) if row is not None else None


async def get_agent_tool(
    session: AsyncSession, *, agent_id: UUID, tool_id: UUID
) -> LoadedTool | None:
    """A tool that belongs to THIS agent, or nothing.

    The failure it prevents: `_assert_agent` proves the AGENT in a route's URL is the
    caller's, and a tool fetched by id alone (`get_tool`) then pairs any agent id with any
    tool id in the same tenant — so a route could toggle, delete or test a tool configured
    for a different agent. RLS keeps that inside one tenant (hard rule 1 is intact); what it
    breaks is that the URL does not mean what it says.

    A FILTER RATHER THAN A COMPARISON, deliberately: `... WHERE id = :id AND agent_id =
    :agent_id` cannot be forgotten by a caller the way an `if` can, and a mismatch returns
    the same `None` a deleted tool returns, so a probe cannot tell "not yours" from "not
    there" (the property `get_tool`'s RLS behaviour already provides across tenants).
    """
    row = (
        await session.execute(
            text(f"SELECT {_TOOL_COLUMNS} FROM action_tools WHERE id = :id AND agent_id = :agent"),
            {"id": tool_id, "agent": agent_id},
        )
    ).first()
    return _loaded(row) if row is not None else None


_TOOL_COLUMNS = (
    "id, tenant_id, agent_id, kind, provider, name, description, pre_call_message, "
    "trigger, enabled, credential_id, config, params, setup_id, own_settings"
)


def _loaded(r: Any) -> LoadedTool:
    return LoadedTool(
        id=r[0],
        tenant_id=r[1],
        agent_id=r[2],
        kind=str(r[3]),
        provider=r[4],
        name=str(r[5]),
        description=str(r[6]),
        pre_call_message=r[7],
        trigger=str(r[8]),
        enabled=bool(r[9]),
        credential_id=r[10],
        config=r[11] or {},
        params=list(r[12] or []),
        setup_id=r[13],
        own_settings=tuple(r[14] or ()),
    )


async def create_tool(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    pre_call_message: str | None,
    credential_id: UUID | None,
    params: list[dict[str, Any]],
    config: dict[str, Any],
    enabled: bool = True,
    setup_id: UUID | None = None,
) -> LoadedTool:
    """One action on one agent. `setup_id` is the business's set-up it uses; without one, a
    new set-up with these values is made for it (D-1155)."""
    parsed_params, parsed_config = await assert_usable(
        session,
        agent_id=agent_id,
        previous=None,
        kind=kind,
        provider=provider,
        name=name,
        description=description,
        trigger=trigger,
        pre_call_message=pre_call_message,
        credential_id=credential_id,
        params=params,
        config=config,
    )
    # A per-agent ceiling so the tool list a tenant can mint (and that every Actions-tab read
    # materialises) cannot grow without bound. Counted under RLS, so it is this tenant's own
    # tools for this agent. Checked before the INSERT rather than trusting the UI, and under a
    # per-agent lock so two adds at one under the ceiling cannot both read room for themselves.
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:lock, 0))"),
        {"lock": f"action-tools:{agent_id}"},
    )
    existing = (
        await session.execute(
            text("SELECT count(*) FROM action_tools WHERE agent_id = :aid"), {"aid": agent_id}
        )
    ).scalar_one()
    if existing >= MAX_TOOLS_PER_AGENT:
        raise ProblemError.business_rule(
            "action_tool_limit",
            f"An agent may have at most {MAX_TOOLS_PER_AGENT} actions.",
            remediation="Remove an unused action before adding another.",
        )
    tool_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO action_tools (id, tenant_id, agent_id, kind, provider, name, "
            "description, enabled, trigger, pre_call_message, credential_id, config, params, "
            "created_at, updated_at) VALUES (:id, :tid, :aid, :kind, :prov, :name, "
            ":desc, :en, :trig, :pcm, :cid, CAST(:config AS jsonb), CAST(:params AS jsonb), "
            "now(), now())"
        ),
        _write_params(
            tool_id,
            tenant_id,
            agent_id,
            kind,
            provider,
            name,
            description,
            trigger,
            pre_call_message,
            credential_id,
            parsed_config,
            parsed_params,
        )
        | {"en": enabled},
    )
    if setup_id is None:
        setup_id = await insert_setup(session, tool_id=tool_id, tenant_id=tenant_id)
    await session.execute(
        text("UPDATE action_tools SET setup_id = :setup WHERE id = :id"),
        {"setup": setup_id, "id": tool_id},
    )
    if enabled:
        await _settle_jobs(session, tool_id=tool_id, enabled=False)
    loaded = await get_tool(session, tool_id=tool_id)
    assert loaded is not None
    return loaded


async def insert_setup(session: AsyncSession, *, tool_id: UUID, tenant_id: UUID) -> UUID:
    """A set-up of the business's with the values this agent's action has."""
    await room_for_a_setup(session, tenant_id=tenant_id)
    setup_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO action_setups (id, tenant_id, kind, provider, name, description, "
            "trigger, pre_call_message, credential_id, config, params, created_at, updated_at) "
            "SELECT :setup, tenant_id, kind, provider, name, description, trigger, "
            "pre_call_message, credential_id, config, params, now(), now() "
            "FROM action_tools WHERE id = :tool"
        ),
        {"setup": setup_id, "tool": tool_id},
    )
    return setup_id


async def room_for_a_setup(session: AsyncSession, *, tenant_id: UUID) -> None:
    """Refuse one more over the ceiling, under a lock so two adds cannot both read room."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:lock, 0))"),
        {"lock": f"action-setups:{tenant_id}"},
    )
    held = (await session.execute(text("SELECT count(*) FROM action_setups"))).scalar_one()
    if held >= MAX_SETUPS_PER_TENANT:
        raise ProblemError.business_rule(
            "action_setup_limit",
            f"Your business may keep at most {MAX_SETUPS_PER_TENANT} set-ups.",
            remediation="Delete one no agent uses, on the Integrations page.",
        )


async def write_setup(
    session: AsyncSession,
    *,
    setup_id: UUID,
    tenant_id: UUID,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    pre_call_message: str | None,
    credential_id: UUID | None,
    params: list[ParamSpec],
    config: ActionConfig,
) -> None:
    """The business's own row, made or replaced, from values `assert_usable` has passed."""
    await session.execute(
        text(
            "INSERT INTO action_setups (id, tenant_id, kind, provider, name, description, "
            "trigger, pre_call_message, credential_id, config, params) VALUES (:id, :tid, :kind, "
            ":prov, :name, :desc, :trig, :pcm, :cid, CAST(:config AS jsonb), "
            "CAST(:params AS jsonb)) ON CONFLICT (id) DO UPDATE SET provider = EXCLUDED.provider, "
            "name = EXCLUDED.name, description = EXCLUDED.description, "
            "trigger = EXCLUDED.trigger, pre_call_message = EXCLUDED.pre_call_message, "
            "credential_id = EXCLUDED.credential_id, config = EXCLUDED.config, "
            "params = EXCLUDED.params, updated_at = now()"
        ),
        {
            "id": setup_id,
            "tid": tenant_id,
            "kind": kind,
            "prov": provider,
            "name": name,
            "desc": description,
            "trig": trigger,
            "pcm": pre_call_message,
            "cid": credential_id,
            "config": _stored(config),
            "params": json.dumps([p.model_dump() for p in params]),
        },
    )


async def update_tool(
    session: AsyncSession,
    *,
    tool_id: UUID,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    pre_call_message: str | None,
    credential_id: UUID | None,
    params: list[dict[str, Any]],
    config: dict[str, Any],
    vet_urls: bool = True,
) -> LoadedTool:
    """Write one agent's row, for `setups`, which settles what the change means for the
    campaigns and lines that use it. `vet_urls` is False only when it copies an address it has
    just vetted."""
    existing = await get_tool(session, tool_id=tool_id)
    if existing is None:
        raise ProblemError.not_found("Action")
    parsed_params, parsed_config = await assert_usable(
        session,
        agent_id=existing.agent_id,
        previous=existing,
        vet_urls=vet_urls,
        kind=kind,
        provider=provider,
        name=name,
        description=description,
        trigger=trigger,
        pre_call_message=pre_call_message,
        credential_id=credential_id,
        params=params,
        config=config,
    )
    await session.execute(
        text(
            "UPDATE action_tools SET kind = :kind, provider = :prov, name = :name, "
            "description = :desc, trigger = :trig, pre_call_message = :pcm, "
            "credential_id = :cid, config = CAST(:config AS jsonb), "
            "params = CAST(:params AS jsonb), updated_at = now() WHERE id = :id"
        ),
        _write_params(
            tool_id,
            existing.tenant_id,
            existing.agent_id,
            kind,
            provider,
            name,
            description,
            trigger,
            pre_call_message,
            credential_id,
            parsed_config,
            parsed_params,
        ),
    )
    loaded = await get_tool(session, tool_id=tool_id)
    assert loaded is not None
    return loaded


def _write_params(
    tool_id: UUID,
    tenant_id: UUID,
    agent_id: UUID,
    kind: str,
    provider: str | None,
    name: str,
    description: str,
    trigger: str,
    pre_call_message: str | None,
    credential_id: UUID | None,
    config: ActionConfig,
    params: list[ParamSpec],
) -> dict[str, Any]:
    return {
        "id": tool_id,
        "tid": tenant_id,
        "aid": agent_id,
        "kind": kind,
        "prov": provider,
        "name": name,
        "desc": description,
        "trig": trigger,
        "pcm": pre_call_message,
        "cid": credential_id,
        "config": _stored(config),
        "params": json.dumps([p.model_dump() for p in params]),
    }


async def set_enabled(
    session: AsyncSession, *, agent_id: UUID, tool_id: UUID, enabled: bool
) -> bool:
    """Is this agent allowed to use it. False when the agent has no such action. `agent_id` is
    REQUIRED and is in the WHERE clause — see `get_agent_tool`."""
    changed = await session.execute(
        text(
            "UPDATE action_tools SET enabled = :en, updated_at = now() "
            "WHERE id = :id AND agent_id = :agent AND enabled <> :en"
        ),
        {"en": enabled, "id": tool_id, "agent": agent_id},
    )
    if rowcount_of(changed) == 1:
        await _settle_jobs(session, tool_id=tool_id, enabled=not enabled)
        return True
    return await get_agent_tool(session, agent_id=agent_id, tool_id=tool_id) is not None


async def wake(session: AsyncSession, *, agent_id: UUID, keep: UUID) -> None:
    """Turn an agent's actions on for the sake of one, where its owner had them all off.

    The others were set on under a switch that kept them off, so callers never met them: they
    are switched off by name first, or allowing one would quietly bring back the rest. Neither
    they nor `keep` were on any call, so its campaigns and lines hold them all as off."""
    if await actions_enabled(session, agent_id=agent_id):
        return
    for tool in await list_tools(session, agent_id=agent_id):
        if not tool.enabled:
            continue
        await _settle_jobs(session, tool_id=tool.id, enabled=False)
        if tool.id != keep:
            await session.execute(
                text("UPDATE action_tools SET enabled = false, updated_at = now() WHERE id = :id"),
                {"id": tool.id},
            )
    await set_actions_enabled(session, agent_id=agent_id, enabled=True)


async def _settle_jobs(session: AsyncSession, *, tool_id: UUID, enabled: bool) -> None:
    """Write down what each campaign and line that has said nothing about an action was doing,
    as the agent's switch moves (D-1178). Going on: they were not using it, so it stays off
    there until somebody chooses it. Going off: they were, so it comes back there if the switch
    does. One made afterwards has no row, and uses what its agent may."""
    for column, table in (("campaign_id", "campaigns"), ("inbound_line_id", "inbound_lines")):
        await session.execute(
            text(
                f"INSERT INTO job_actions (id, tenant_id, tool_id, {column}, enabled) "
                "SELECT gen_random_uuid(), j.tenant_id, t.id, j.id, :on "
                f"FROM {table} j JOIN action_tools t ON t.agent_id = j.agent_id "
                "WHERE t.id = :tool ON CONFLICT DO NOTHING"
            ),
            {"on": enabled, "tool": tool_id},
        )
    await session.execute(
        text(
            "UPDATE inbound_lines l SET actions_off = ARRAY("
            "SELECT o.name FROM job_actions j JOIN action_tools o ON o.id = j.tool_id "
            "WHERE j.inbound_line_id = l.id AND NOT j.enabled ORDER BY o.name) "
            "FROM action_tools t WHERE t.id = :tool AND l.agent_id = t.agent_id"
        ),
        {"tool": tool_id},
    )


async def delete_tool(session: AsyncSession, *, agent_id: UUID, tool_id: UUID) -> bool:
    """`agent_id` is REQUIRED and is in the WHERE clause — see `get_agent_tool`."""
    result = await session.execute(
        text("DELETE FROM action_tools WHERE id = :id AND agent_id = :agent"),
        {"id": tool_id, "agent": agent_id},
    )
    return rowcount_of(result) == 1


# ------------------------------------------------ master switch + publish ----


async def actions_enabled(session: AsyncSession, *, agent_id: UUID) -> bool:
    """The agent's master 'Enable API actions' switch. False (default) means no action is
    declared to the engine however many tools exist — one control disables the lot."""
    row = (
        await session.execute(
            text("SELECT api_actions_enabled FROM agents WHERE id = :id"), {"id": agent_id}
        )
    ).first()
    return bool(row[0]) if row is not None else False


async def set_actions_enabled(session: AsyncSession, *, agent_id: UUID, enabled: bool) -> bool:
    result = await session.execute(
        text("UPDATE agents SET api_actions_enabled = :en, updated_at = now() WHERE id = :id"),
        {"en": enabled, "id": agent_id},
    )
    return rowcount_of(result) == 1


def to_spec(tool: LoadedTool) -> ActionToolSpec:
    """One stored tool → the engine-facing `ActionToolSpec`.

    Only `ai` params become parameters the model fills. `static` and `lead_var` params are
    applied by our executor and never declared: a lead variable is the call's own data (the
    other party's number, the call id), which an executing route supplies from our record
    of the call rather than trusting a runtime to substitute it. The (agent, name) unique index
    makes the function name unique within the one agent the declaration is for."""
    return ActionToolSpec(
        name=tool.name,
        description=tool.description,
        pre_call_message=tool.pre_call_message,
        params=tuple(
            ActionToolParam(
                name=spec.name,
                type=spec.type,
                description=spec.description,
                required=spec.required,
            )
            for spec in (ParamSpec.model_validate(raw) for raw in tool.params)
            if spec.source == "ai"
        ),
    )


async def agents_using_credential(session: AsyncSession, *, credential_id: UUID) -> list[UUID]:
    """Agents with an action that uses this credential, directly or as a payment link's
    WhatsApp account — the agents whose voice-platform actions must be re-synced when it is
    rotated or deleted. Agents that tell the team during a call are among them while one of the
    team's WhatsApp numbers hears through it: that action goes with the last address."""
    rows = (
        await session.execute(
            text(
                "SELECT agent_id FROM action_tools WHERE credential_id = :cid "
                "OR config -> 'message' ->> 'credential_id' = :cid_text "
                "UNION SELECT t.agent_id FROM job_actions j JOIN action_tools t "
                "ON t.id = j.tool_id WHERE j.credential_id = :cid "
                "OR j.settings -> 'config.message' ->> 'credential_id' = :cid_text "
                "UNION SELECT agent_id FROM team_alert_rules WHERE in_call AND EXISTS ("
                "SELECT 1 FROM team_alert_contacts WHERE whatsapp_credential_id = :cid "
                "AND removed_at IS NULL)"
            ),
            {"cid": credential_id, "cid_text": str(credential_id)},
        )
    ).all()
    return [UUID(str(r[0])) for r in rows]


# An agent's actions and the business's set-ups take a connection up alike, so the two never
# differ by it.
_RECONNECT_TOOLS: Final = (
    "UPDATE {table} t SET credential_id = :cid, updated_at = now() "
    "FROM unnest(CAST(:kinds AS text[]), CAST(:providers AS text[])) AS k(kind, provider) "
    "WHERE t.credential_id IS NULL AND t.kind = k.kind AND COALESCE(t.provider, '') = k.provider "
    "RETURNING t.{returning}"
)
#: A payment link names its WhatsApp account inside its config, which no foreign key clears.
_RECONNECT_PAYMENT_LINKS: Final = (
    "UPDATE {table} t SET config = jsonb_set(t.config, '{{message,credential_id}}', "
    "to_jsonb(CAST(:cid_text AS text))), updated_at = now() "
    "WHERE t.kind = 'payment_link' AND t.config -> 'message' ->> 'provider' = :kind "
    "AND NOT EXISTS (SELECT 1 FROM integration_credentials c "
    "WHERE c.id::text = t.config -> 'message' ->> 'credential_id') RETURNING t.{returning}"
)
#: The same two for a campaign or line that chose its own account (D-1178).
_RECONNECT_JOBS: Final = (
    "UPDATE job_actions j SET credential_id = :cid, updated_at = now() FROM action_tools t "
    "JOIN unnest(CAST(:kinds AS text[]), CAST(:providers AS text[])) AS k(kind, provider) "
    "ON t.kind = k.kind WHERE t.id = j.tool_id AND j.credential_id IS NULL "
    "AND 'credential_id' = ANY(j.own_settings) "
    "AND COALESCE(j.settings ->> 'provider', t.provider, '') = k.provider RETURNING t.agent_id"
)
_RECONNECT_JOB_PAYMENT_LINKS: Final = (
    "UPDATE job_actions j SET settings = jsonb_set(j.settings, '{config.message,credential_id}', "
    "to_jsonb(CAST(:cid_text AS text))), updated_at = now() FROM action_tools t "
    "WHERE t.id = j.tool_id AND j.settings -> 'config.message' ->> 'provider' = :kind "
    "AND NOT EXISTS (SELECT 1 FROM integration_credentials c "
    "WHERE c.id::text = j.settings -> 'config.message' ->> 'credential_id') RETURNING t.agent_id"
)
_RECONNECT_SHEETS: Final = (
    "UPDATE outbound_webhooks w SET secret_ref = :cid_text, updated_at = now() "
    "WHERE w.kind = 'google_sheets' AND w.active AND NOT EXISTS "
    "(SELECT 1 FROM integration_credentials c WHERE c.id::text = w.secret_ref)"
)

#: A team WhatsApp number told of calls ("Tell my team") keeps its template and sender when its
#: account goes. Taken up only by an account that holds that template and number, so an alert
#: never goes out in the words of another account.
_RECONNECT_TEAM_NUMBERS: Final = (
    "UPDATE team_alert_contacts c SET whatsapp_credential_id = :cid, updated_at = now() "
    "FROM whatsapp_accounts a JOIN whatsapp_templates t ON t.account_id = a.id "
    "WHERE a.credential_id = :cid AND c.channel = 'whatsapp' AND c.removed_at IS NULL "
    "AND c.whatsapp_credential_id IS NULL AND t.name = c.whatsapp_template "
    "AND t.language = coalesce(c.whatsapp_language, 'en') "
    "AND coalesce(c.whatsapp_number_id, a.phone_number_id) = a.phone_number_id"
)


@dataclass(frozen=True, slots=True)
class Reconnected:
    """What took up a new connection: the agents whose actions did, and how many sheets."""

    agent_ids: tuple[UUID, ...] = ()
    sheets: int = 0


async def reconnect_lost(session: AsyncSession, *, kind: str, credential_id: UUID) -> Reconnected:
    """Give a new connection to everything of its kind whose own was disconnected, the
    calendar the bookings were kept in among them.

    A lapsed account is mended by disconnecting it and connecting it again, which is what the
    Needs attention queue tells the owner to do. The new connection is a new row, so without
    this every action and spreadsheet that used the old one stayed broken under the same
    advice. One that still has a connection, its own or another account's, is left alone."""
    needs = [key for key in _CREDENTIAL_REQUIRED if _CREDENTIAL_KIND[key] == kind]
    params = {"cid": credential_id, "cid_text": str(credential_id), "kind": kind}
    needed = {
        **params,
        "kinds": [tool_kind for tool_kind, _ in needs],
        "providers": [provider or "" for _, provider in needs],
    }
    agents: set[UUID] = set()
    for table, returning in (("action_setups", "id"), ("action_tools", "agent_id")):
        where = {"table": table, "returning": returning}
        rows = await session.execute(text(_RECONNECT_TOOLS.format(**where)), needed)
        touched = {UUID(str(r[0])) for r in rows}
        rows = await session.execute(text(_RECONNECT_PAYMENT_LINKS.format(**where)), params)
        touched |= {UUID(str(r[0])) for r in rows}
        if table == "action_tools":
            agents = touched
    rows = await session.execute(text(_RECONNECT_JOBS), needed)
    agents |= {UUID(str(r[0])) for r in rows}
    rows = await session.execute(text(_RECONNECT_JOB_PAYMENT_LINKS), params)
    agents |= {UUID(str(r[0])) for r in rows}
    if kind == "meta_cloud" and rowcount_of(
        await session.execute(text(_RECONNECT_TEAM_NUMBERS), {"cid": credential_id})
    ):
        rows = await session.execute(text("SELECT agent_id FROM team_alert_rules WHERE in_call"))
        agents |= {UUID(str(r[0])) for r in rows}
    sheets = (
        rowcount_of(await session.execute(text(_RECONNECT_SHEETS), params))
        if kind == "google_sheets"
        else 0
    )
    if kind == "google_calendar":
        # Imported here: bookings reach this module through the actions their agents carry.
        from apps.api.appointments.settings import take_up_calendar

        await take_up_calendar(
            session, tenant_id=await session_tenant(session), credential_id=credential_id
        )
    return Reconnected(tuple(sorted(agents, key=str)), sheets)


__all__ = [
    "MAX_SETUPS_PER_TENANT",
    "RESERVED_ACTION_NAMES",
    "ActionConfig",
    "Configured",
    "LoadedTool",
    "Reconnected",
    "actions_enabled",
    "agents_using_credential",
    "assert_usable",
    "create_tool",
    "delete_tool",
    "get_agent_tool",
    "get_tool",
    "insert_setup",
    "kept_in_a_sheet",
    "list_tools",
    "normal_config",
    "normal_params",
    "reconnect_lost",
    "room_for_a_setup",
    "set_actions_enabled",
    "set_enabled",
    "to_spec",
    "update_tool",
    "wake",
    "write_setup",
]
