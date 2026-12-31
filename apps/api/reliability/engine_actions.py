"""Per-agent in-call actions: registered at publish, kept in shape, removed at unpublish.

On every engine that runs our agents the in-call tools (opt-out, call-back, call-back cancel,
the client's own, and the knowledge search where the engine has none) are HTTPS calls from
that engine to `worker/engine_actions.py`, carrying a header whose value is ours. WHAT they
are is decided here and is one set on every engine (`definitions`); HOW an engine is told is
`engine/in_call_client`. One function answers "make this agent's actions exist, be ours and
be switched on", and the publish path and the drift sweep both use it, as
`engine_webhooks.ensure_agent_webhook` does for the results endpoint.

THE SECRET. Minted here (`secrets.token_urlsafe`), sealed under `PLATFORM_KEK` on the
agent's `engine_agent_routes` row (migration e8a4c2f17b39) and sent as the action header.
The vendor never returns a header value (create-action.md:7), so when we hold no usable
secret — first publish, a lost KEK, a downgraded column — a new one is minted and every
action's header set is replaced with it (update-action.md:7: sending headers replaces the
whole set), which leaves no action carrying a value we cannot verify.

WHY NO `test` BEFORE ENABLING AT PUBLISH, although the vendor recommends it
(create-action.md:7). A test makes the vendor call our endpoint, and our endpoint verifies
the header against the secret this publish has not committed yet: on a first publish every
test would fail. The drift sweep, which runs on committed state, makes that probe instead
(`check_agent_actions`).

NO HAND-OVER ACTION OF OURS (founder decision 9, 10 Oct 2026). With a destination on duty the
agent hands over through the vendor's built-in `escalate_to_human` (D-690). With nobody on
duty it used to hold `connect_to_staff_member`, which could only answer "nobody can be put
through, offer a call back": the model fired it for questions it could not answer, ahead of
searching its knowledge (first live call, `docs/evidence/first-call-review-2026-10-10.md`
F-2). So it is never registered, and one held from before is removed at the next publish or
drift sweep. What the agent says when nobody is on duty is in its prompt
(`whyb_shared.engine.compose_engine_prompt`).

DESCRIPTIONS. Our actions carry platform text only (hard rule 5, D-674): an action
description is a prompt the model obeys. A CLIENT's action (D-700, `client_definitions`)
carries the description the client wrote for it — saying when to use their own system is
the point of the feature — and every one ends with platform text that binds the model to
the answer's `say`. It cannot withdraw the truthful answers: those are in the agent's
instructions, which `compose_engine_prompt` writes after the client's fence, and an
action description is not an instruction the platform composes above them.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass
from typing import Final, Literal, cast
from urllib.parse import urlencode
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import SELECTABLE_ENGINES, EngineName
from whyb_shared.voice_session import ANSWER_BOOKING, ARRANGE_CALL, LOOK_UP_PUBLIC

from apps.api.actions.jobs import in_call_tools
from apps.api.actions.schema import CALLER_AGREED_ARG, CALLER_WORDS_ARG, ParamSpec
from apps.api.actions.service import LoadedTool
from apps.api.campaigns.job_ref import Job
from apps.api.core.alerting import alert
from apps.api.core.console_links import DOMAIN
from apps.api.core.envelope import Envelope, envelope_from_row, seal, unseal
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings, is_public_callback_base
from apps.api.crm.note_language import ENGLISH, plain_name
from apps.api.db.session import tenant_session
from apps.api.engine.hosted_platform import (
    OWN_KNOWLEDGE_TOOL,
    PUBLIC_LOOKUP_ENGINES,
    hosted_agent_limits,
)
from apps.api.engine.in_call_actions import ActionDefinition, ActionParam, ActionTestResult
from apps.api.engine.in_call_client import InCallClient, WritesActionsTogether, in_call_client
from apps.api.team_alerts import service as team_alerts

log = get_logger(__name__)

#: Engines whose in-call tools are requests to our API: every engine that runs real calls.
#: `fake` runs none.
ACTION_ENGINES: Final = frozenset(SELECTABLE_ENGINES) - {"fake"}

#: Where the actions land: `/v1/worker/` is already the in-call write surface (its rate
#: profile, its load-shed exemption and its nginx zone are what a caller waiting on a tool
#: needs), and `check_public_routes` declares each route under it by name.
ACTIONS_PATH: Final = "/v1/worker/engine-actions"
AGENT_QUERY_PARAM: Final = "agent"

#: Tool leaf -> the action name the model sees, `^[a-z][a-z0-9_]{2,39}$`
#: (`in_call_actions.action_problems`).
OPT_OUT: Final = "opt-out"
CALLBACK: Final = "callback"
CALLBACK_CANCEL: Final = "callback-cancel"
HANDOFF: Final = "handoff"
KNOWLEDGE: Final = "knowledge"
PUBLIC_FACTS: Final = "public-facts"
BOOKING: Final = "booking"
ACTION_NAMES: Final[dict[str, str]] = {
    OPT_OUT: "add_number_to_do_not_call",
    CALLBACK: ARRANGE_CALL,
    CALLBACK_CANCEL: "cancel_return_call",
    HANDOFF: "connect_to_staff_member",
}
#: The search of the business's knowledge. Apart from the set above because only an engine
#: with no search of its own is given it.
KNOWLEDGE_ACTION_NAME: Final = OWN_KNOWLEDGE_TOOL
#: The names registered before 10 Oct 2026. An agent published under them may still hold
#: them, so publishing and retiring remove them as ours.
LEGACY_ACTION_NAMES: Final = frozenset(
    {"record_do_not_call", "schedule_call_back", "cancel_call_back", "request_human_handoff"}
)
#: Names of ours an agent may still hold and must not: the pre-10 Oct set and the hand-over
#: action no agent is given any more (module docstring).
RETIRED_ACTION_NAMES: Final = LEGACY_ACTION_NAMES | {ACTION_NAMES[HANDOFF]}

_OPT_OUT_DESCRIPTION = (
    "Call this the moment the caller asks not to be contacted again: 'stop calling me', "
    "'remove my number', 'don't call again', or the same in any language. It is what "
    "actually removes them, so call it before you promise anything. Do NOT call it when "
    "they only want a different time or no call-back about this one thing; use "
    "cancel_return_call for that. Read the answer's 'say' before you speak: it tells you "
    "whether they were really removed."
)
#: "Book exactly what they said": told "call back in two days", an agent booked ten in the
#: morning on its own (Rytu Khata call of 29 Nov 2026), reading "resolve it yourself" as leave
#: to choose. Resolving is only turning their words into a date and a clock time, and a wait is
#: not even that: told "in ten minutes" at 1:57 PM, an agent with no clock gave 16:10, and said
#: "16:10" because this asked for a 24-hour time. Corrected three times, it agreed each time and
#: never called this again, so 4:10 PM stayed booked (Rytu Khata call of 20 Dec 2026, D-1163).
_CALLBACK_DESCRIPTION = (
    "Book a call back for this caller, or change the time of the one you booked: until you call "
    "it again, the old time stands. Ask once which day and time suit them, never again. "
    "They said how long from now ('in ten minutes', 'after an hour')? Give in_minutes or "
    "in_hours and no day or time; never work the time out yourself. "
    "Given a day or a part of the day only, give just that: the answer offers a "
    "time to ask once. Book only what they said or agreed to. Call it FIRST with confirmed "
    "set to no, before you say any time yourself; say the answer's time to them once, and only "
    "when they agree call it again with confirmed set to "
    "yes. If the answer "
    "refuses the time, offer what it suggests instead. Do what the answer's 'say' tells you."
)
_CALLBACK_CANCEL_DESCRIPTION = (
    "Call this when the caller no longer wants a call back they were promised: "
    "'actually, don't ring me back'. It cancels every call back waiting for them and stops "
    "their follow-up calls. If they asked never to be called again at all, use "
    "add_number_to_do_not_call instead. Do what the answer's 'say' tells you."
)


_KNOWLEDGE_DESCRIPTION = (
    "Search this business's own knowledge: what it sells and what that costs, its rules and "
    "offers, its people and places, and how things are done. Call it before you say you do "
    "not know something about the business, and before you state a fact your instructions do "
    "not give. Do what the answer's 'say' tells you."
)


def _url(engine: str, engine_agent_ref: str, leaf: str) -> str:
    base = (get_settings().engine_actions_base_url or "").strip().rstrip("/")
    query = urlencode({AGENT_QUERY_PARAM: engine_agent_ref})
    return f"{base}{ACTIONS_PATH}/{engine}/{leaf}?{query}"


def knowledge_definition(engine: str, engine_agent_ref: str) -> ActionDefinition:
    """The search of the business's knowledge, on an engine with none of its own. The question
    is asked for in English, which a passage in any language is found by once it has its English
    line, and the caller's own words find one that has none yet (`retrieval/pgvector`)."""
    return ActionDefinition(
        name=KNOWLEDGE_ACTION_NAME,
        description=_KNOWLEDGE_DESCRIPTION,
        url=_url(engine, engine_agent_ref, KNOWLEDGE),
        parameters=(
            ActionParam(
                "question",
                "What to look up, in plain English, with every name the caller said (a "
                "product, a place, a person).",
                True,
            ),
            ActionParam(
                "caller_words",
                "The caller's own words for what they asked about, exactly as they said them, in "
                "their language.",
                False,
            ),
        ),
    )


_PUBLIC_DESCRIPTION = (
    "Look up one public fact that changes: the weather, a festival or holiday date, a market "
    "rate, news. Only when the caller asks for it and you do not already know it. Never for this "
    "business, what it sells, its prices or rules, never for medical, legal or money advice, and "
    "never with anything about the caller in it. Do what the answer's 'say' tells you."
)


def public_facts_definition(engine: str, engine_agent_ref: str) -> ActionDefinition:
    """The lookup of public facts (D-1164). An agent whose owner switched it on keeps it; whether a
    call is offered it is decided as the call opens (`engine/voice_sessions.session_tools`)."""
    return ActionDefinition(
        name=LOOK_UP_PUBLIC,
        description=_PUBLIC_DESCRIPTION,
        url=_url(engine, engine_agent_ref, PUBLIC_FACTS),
        parameters=(
            ActionParam("question", "The question in plain English, as for a web search.", True),
            ActionParam("about", "One of: weather, price, news, other.", True),
            ActionParam(
                "place",
                "The town or district it is for, in English letters. Weather needs it.",
                False,
            ),
        ),
    )


_BOOKING_DESCRIPTION = (
    "This person's own booking with the business. Call it when they say whether they are coming, "
    "ask for another time, want to cancel, or ask when it is. It finds the booking by the number "
    "they are on: never read one out or change one without it. For a new time call it first with "
    "confirmed no; only when they agree to the time it gives you, call it again with confirmed "
    "yes. Never say anything is moved or cancelled unless its answer says so."
)


def booking_definition(engine: str, engine_agent_ref: str) -> ActionDefinition:
    """The caller's booking (D-1332), for an account that keeps its bookings with us."""
    return ActionDefinition(
        name=ANSWER_BOOKING,
        description=_BOOKING_DESCRIPTION,
        url=_url(engine, engine_agent_ref, BOOKING),
        parameters=(
            ActionParam(
                "answer",
                "One of: coming, new_time, cancel, ask (they want to know when it is).",
                True,
            ),
            ActionParam(
                "which",
                "Only when they have more than one: the one they mean, by its day and time or its "
                "name exactly as you were given it, or all.",
                False,
            ),
            ActionParam("day", "For new_time: today, tomorrow, or YYYY-MM-DD.", False),
            ActionParam("time", "For new_time: the time in India, like 4:10 PM.", False),
            ActionParam("said_when", "Their own words for the time, exactly as said.", False),
            ActionParam(
                "confirmed", "yes ONLY after they agreed to the time the answer gave you.", False
            ),
        ),
    )


def definitions(
    engine: str, engine_agent_ref: str, *, notes_in: str = "English"
) -> tuple[ActionDefinition, ...]:
    """The actions every agent holds, in a fixed order. `notes_in` names the language the
    account reads its notes in (D-1221), which a call back's note is written in."""

    def url(leaf: str) -> str:
        return _url(engine, engine_agent_ref, leaf)

    return (
        ActionDefinition(
            name=ACTION_NAMES[OPT_OUT],
            description=_OPT_OUT_DESCRIPTION,
            url=url(OPT_OUT),
            parameters=(
                ActionParam(
                    "reason",
                    "A few of the caller's own words asking not to be called, in the "
                    "language they said them. Leave it empty if they gave none.",
                    False,
                ),
                ActionParam(
                    "language",
                    "BCP-47 code of the language they said it in, e.g. te-IN.",
                    False,
                ),
            ),
        ),
        ActionDefinition(
            name=ACTION_NAMES[CALLBACK],
            description=_CALLBACK_DESCRIPTION,
            url=url(CALLBACK),
            parameters=(
                ActionParam("callback_date", "The day: today, tomorrow, or YYYY-MM-DD.", False),
                ActionParam(
                    "callback_time",
                    "The time in India, like 4:10 PM; or morning, afternoon or evening. Empty when "
                    "they gave a day only.",
                    False,
                ),
                ActionParam("in_minutes", "Minutes from now, when they said so.", False),
                ActionParam("in_hours", "Hours from now, when they said so.", False),
                ActionParam(
                    "said_when", "Their own words for when to call, exactly as said.", False
                ),
                ActionParam(
                    "confirmed",
                    "yes ONLY after you read the resolved time back to the caller and they "
                    "agreed to it, or when they correct it to this one; no on the first call.",
                    True,
                ),
                ActionParam(
                    "note",
                    f"One short line in {notes_in} on what the call back is for, for the "
                    "person who makes it, who has heard none of this conversation.",
                    False,
                ),
                ActionParam("language", "BCP-47 code of the caller's language, e.g. te-IN.", False),
            ),
        ),
        ActionDefinition(
            name=ACTION_NAMES[CALLBACK_CANCEL],
            description=_CALLBACK_CANCEL_DESCRIPTION,
            url=url(CALLBACK_CANCEL),
            parameters=(),
        ),
    )


# --- the client's own actions (D-700) ------------------------------------------------

#: The path leaf under `ACTIONS_PATH/{engine}/` that a client action's url carries. It is
#: also how a held vendor action is recognised as one WE registered for a client, whatever
#: host `ENGINE_ACTIONS_BASE_URL` named when it was made.
CLIENT_LEAF: Final = "client"

#: Appended to every client action's description: platform text that tells the model to
#: follow the answer's `say`, as our own actions do, so a client's description cannot leave
#: the model to improvise about whether something happened.
CLIENT_DESCRIPTION_SUFFIX: Final = (
    " Always do what the answer's 'say' tells you, and never tell the caller something was "
    "done unless the answer says it was."
)


#: Appended to a caller lookup's description. No pre-answer hook exists for an inbound call
#: (D-700, `actions/pre_dial.py`), so the lookup is the agent's first action and its opening
#: line is what the caller hears while it runs; on an outbound call the dial already carried
#: what it found, so a second lookup is a wasted turn.
CALLER_LOOKUP_TIMING: Final = (
    " On a call that came IN, call this once, straight after your opening line and before "
    "you ask anything; on a call you placed, do not call it."
)


#: Appended to every action that sends the caller a WhatsApp (a message or a payment link),
#: with the two parameters below (D-784). The instruction lives in the action, not the
#: platform prompt: it is read exactly when the model is about to send, and it costs the
#: in-call prompt budget nothing (`tests/agent_prompt_budget_test.py`).
WHATSAPP_CONSENT_TIMING: Final = (
    " Before you call this, ask the caller in their own language: 'Shall I send this on "
    "WhatsApp to this number?' Call it only after they answer, and pass their answer."
)
WHATSAPP_CONSENT_PARAMS: Final = (
    ActionParam(
        CALLER_AGREED_ARG,
        "yes ONLY if you asked 'Shall I send this on WhatsApp to this number?' on this "
        "call and the caller clearly said yes; no if they said no. Never yes without asking.",
        True,
    ),
    ActionParam(
        CALLER_WORDS_ARG,
        "The caller's own reply to that question, word for word in the language they "
        "said it, for example 'haan, bhej do'. Never invent it.",
        True,
    ),
)
#: The same question on an action that books, for a business whose bookings speak on WhatsApp
#: (D-1400). The booking is made whatever they answer.
BOOKING_CONSENT_TIMING: Final = (
    " Before you call this, ask the caller once, in their own language: 'Shall I send this on "
    "WhatsApp to this number?' Pass their answer and book whatever it is."
)
#: The kinds that send the caller a WhatsApp.
WHATSAPP_SENDING_KINDS: Final = frozenset({"whatsapp", "payment_link"})


def is_client_action(engine: str, url: str) -> bool:
    return f"{ACTIONS_PATH}/{engine}/{CLIENT_LEAF}/" in url


def client_action_url(engine: str, engine_agent_ref: str, name: str) -> str:
    return _url(engine, engine_agent_ref, f"{CLIENT_LEAF}/{name}")


def client_actions_max(engine: str) -> int:
    """How many of a client's own actions one agent of `engine` may carry. Refused here by
    name rather than discovered as a vendor's 400 at publish."""
    return hosted_agent_limits(engine).client_actions_max


def too_many_client_actions(engine: str) -> ProblemError:
    return ProblemError.business_rule(
        "client_actions_over_limit",
        f"An agent can use at most {client_actions_max(engine)} actions during a call.",
        remediation="Switch off an action you use less, then try again.",
    )


#: Appended to a calendar action's time parameters: the executor reads ISO 8601 only, and
#: the model needs the shape before its first call rather than after a refusal.
CALENDAR_TIME_FORMAT: Final = (
    " Give it as YYYY-MM-DDTHH:MM in Indian time, never the caller's words. If you do not "
    "know today's date, call anyway: the answer tells you the date."
)


def _param_description(tool: LoadedTool, name: str, description: str) -> str:
    if tool.kind == "calendar" and name in (
        tool.config.get("start_param"),
        tool.config.get("end_param"),
    ):
        return description.strip() + CALENDAR_TIME_FORMAT
    return description


async def _notes_in(session: AsyncSession, agent_id: UUID | None) -> str:
    """The language this agent's account reads its notes in, by name."""
    tag = await session.scalar(
        text(
            "SELECT o.notes_language FROM organizations o JOIN agents a ON a.tenant_id = o.id "
            "WHERE a.id = :aid"
        ),
        {"aid": agent_id},
    )
    return plain_name(str(tag or ENGLISH))


def is_booking(tool: LoadedTool) -> bool:
    return tool.kind == "calendar" and tool.config.get("operation") == "book"


async def bookings_message(session: AsyncSession) -> bool:
    """Whether a booking of the session's account sends them a WhatsApp."""
    # Imported here: bookings reach this module.
    from apps.api.appointments import messages
    from apps.api.appointments import settings as booking_settings
    from apps.api.db.session import session_tenant

    tenant_id = await session_tenant(session)
    resolved = await booking_settings.resolve(session, tenant_id=tenant_id)
    return await messages.uses_whatsapp(session, resolved)


async def client_definitions(
    session: AsyncSession, engine: str, engine_agent_ref: str, agent_id: UUID
) -> tuple[ActionDefinition, ...]:
    """The client's live during-call actions as vendor actions on THIS agent. Only the
    agent-filled parameters are declared; static and call values are applied by our
    executor."""
    # A campaign's or line's engine agent carries the actions as that job uses them (D-1178), as
    # its config's `action_tools` does; the route names the job.
    held_for = (
        await session.execute(
            text(
                "SELECT campaign_id, inbound_line_id FROM engine_agent_routes "
                "WHERE engine = :engine AND engine_agent_ref = :ref"
            ),
            {"engine": engine, "ref": engine_agent_ref},
        )
    ).first()
    job = None if held_for is None else Job.of(campaign_id=held_for[0], inbound_line_id=held_for[1])
    tools = await in_call_tools(session, agent_id=agent_id, job=job)
    # Tell my team (D-904) shares the client's action budget: it is one more action the vendor
    # agent carries, and whether the vendor counts it against the eight is not documented.
    tell_team = await team_alerts.in_call_live(session, agent_id)
    count = len(tools) + (1 if tell_team else 0)
    if count > client_actions_max(engine):
        raise too_many_client_actions(engine)
    writes_to = any(map(is_booking, tools)) and await bookings_message(session)
    out: list[ActionDefinition] = []
    if tell_team:
        out.append(
            ActionDefinition(
                name=team_alerts.TEAM_ACTION_NAME,
                description=team_alerts.TEAM_ACTION_DESCRIPTION + CLIENT_DESCRIPTION_SUFFIX,
                url=client_action_url(engine, engine_agent_ref, team_alerts.TEAM_ACTION_NAME),
                parameters=(
                    ActionParam(
                        team_alerts.TEAM_PROBLEM_PARAM,
                        team_alerts.team_problem_description(await _notes_in(session, agent_id)),
                        True,
                    ),
                ),
                speak_before=None,
                client=True,
            )
        )
    for tool in tools:
        params = tuple(
            ActionParam(
                spec.name, _param_description(tool, spec.name, spec.description), spec.required
            )
            for spec in (ParamSpec.model_validate(raw) for raw in tool.params)
            if spec.source == "ai"
        )
        lookup = tool.kind == "caller_lookup"
        sends_whatsapp = tool.kind in WHATSAPP_SENDING_KINDS
        books = writes_to and is_booking(tool)
        if sends_whatsapp or books:
            params = (*params, *WHATSAPP_CONSENT_PARAMS)
        out.append(
            ActionDefinition(
                name=tool.name,
                description=(
                    tool.description.strip()
                    + (CALLER_LOOKUP_TIMING if lookup else "")
                    + (WHATSAPP_CONSENT_TIMING if sends_whatsapp else "")
                    + (BOOKING_CONSENT_TIMING if books else "")
                    + CLIENT_DESCRIPTION_SUFFIX
                ),
                url=client_action_url(engine, engine_agent_ref, tool.name),
                parameters=params,
                # The lookup runs under the opening line, so it says nothing of its own.
                speak_before=None
                if lookup
                else (tool.pre_call_message or "").strip()[:200] or None,
                client=True,
            )
        )
    return tuple(out)


async def sync_client_actions_now(session: AsyncSession, *, agent_id: UUID) -> str:
    """Bring every LIVE engine agent in this agent's voice in line with its client actions
    now, after a change on the Actions or Connections screen or the in-call team switch,
    rather than at the next publish.

    Every active route, not the newest: since D-1019 each campaign and inbound line holds its
    own engine agent with the agent's actions, so syncing one left the others carrying the
    old set until the drift sweep. A no-op for an agent with no active route on an action
    engine. Returns `deferred` when any one could not be updated, else `synced`.
    """
    rows = (
        await session.execute(
            text(
                "SELECT engine, engine_agent_ref FROM engine_agent_routes "
                "WHERE agent_id = :aid AND active AND engine = ANY(:engines) "
                "ORDER BY updated_at DESC"
            ),
            {"aid": agent_id, "engines": sorted(ACTION_ENGINES)},
        )
    ).all()
    routes = [(str(r[0]), str(r[1])) for r in rows if str(r[0]) in ACTION_ENGINES]
    if not routes:
        return "not_applicable"
    outcomes = [
        await _sync_one(session, agent_id=agent_id, engine=engine, ref=ref)
        for engine, ref in routes
    ]
    return "deferred" if "deferred" in outcomes else "synced"


async def _sync_one(session: AsyncSession, *, agent_id: UUID, engine: str, ref: str) -> str:
    """One engine agent. A failure never fails the client's save: the in-call door executes
    only what is live here (`actions.service.in_call_tool`), so a vendor action left behind
    answers "cannot be done right now", and the drift sweep repairs it; an operator is told.
    """
    try:
        await ensure_agent_actions(session, engine=engine, engine_agent_ref=ref)
    except ProblemError as exc:
        if exc.code == "client_actions_over_limit":
            raise
        log.warning(
            "client_actions_sync_deferred", extra={"agent_id": str(agent_id), "reason": exc.code}
        )
        alert(
            "CORE_LOGIC",
            "client_actions_not_synced",
            detail=(
                "a client changed an agent's actions and the voice platform could not be "
                f"updated ({exc.code}); the drift sweep will retry. Until then a removed "
                "action answers 'cannot be done right now' and a new one is not offered."
            ),
            agent_id=str(agent_id),
        )
        return "deferred"
    except Exception as exc:
        # Not only our own refusals: a transport error or a vendor answer we cannot read
        # would otherwise turn a saved action into a 500 the client retries.
        log.exception(
            "client_actions_sync_failed",
            extra={"agent_id": str(agent_id), "error": type(exc).__name__},
        )
        alert(
            "CORE_LOGIC",
            "client_actions_not_synced",
            detail=(
                "a client changed an agent's actions and updating the voice platform failed "
                f"unexpectedly ({type(exc).__name__}); the drift sweep will retry."
            ),
            agent_id=str(agent_id),
        )
        return "deferred"
    return "synced"


# --- the secret ----------------------------------------------------------------------


def action_secret_context(engine: str, engine_agent_ref: str) -> str:
    """The AAD binding a sealed secret to ONE route row, so it cannot be moved to another
    agent's row and verify that agent's actions."""
    return f"engine_action_secret:{engine}:{engine_agent_ref}"


_SECRET_COLUMNS: Final = (
    "action_secret_ciphertext, action_secret_nonce, action_secret_dek_wrapped, "
    "action_secret_dek_nonce, action_secret_kek_version"
)


def open_action_secret(envelope: Envelope, *, engine: str, engine_agent_ref: str) -> str | None:
    """The plaintext, or None when no configured key opens it (`unseal` has logged why)."""
    try:
        return unseal(envelope, context=action_secret_context(engine, engine_agent_ref))
    except ProblemError:
        return None


async def _store_secret(
    session: AsyncSession, *, engine: str, engine_agent_ref: str, secret: str
) -> None:
    envelope = seal(secret, context=action_secret_context(engine, engine_agent_ref))
    await session.execute(
        text(
            "UPDATE engine_agent_routes SET action_secret_ciphertext = :ct, "
            "action_secret_nonce = :n, action_secret_dek_wrapped = :dw, "
            "action_secret_dek_nonce = :dn, action_secret_kek_version = :kek, "
            "updated_at = now() WHERE engine = :engine AND engine_agent_ref = :ref"
        ),
        {
            "ct": envelope.ciphertext,
            "n": envelope.nonce,
            "dw": envelope.dek_wrapped,
            "dn": envelope.dek_nonce,
            "kek": envelope.kek_id,
            "engine": engine,
            "ref": engine_agent_ref,
        },
    )


async def _held_secret(
    session: AsyncSession, engine: str, engine_agent_ref: str
) -> tuple[bool, str | None, UUID | None]:
    """(route exists, usable secret, our agent). Locks the row so two publishes cannot both
    mint one."""
    row = (
        await session.execute(
            text(
                f"SELECT {_SECRET_COLUMNS}, agent_id FROM engine_agent_routes "
                "WHERE engine = :engine AND engine_agent_ref = :ref FOR UPDATE"
            ),
            {"engine": engine, "ref": engine_agent_ref},
        )
    ).first()
    if row is None:
        return False, None, None
    agent_id = UUID(str(row[5])) if row[5] is not None else None
    envelope = envelope_from_row(tuple(row[:5]))
    if envelope is None:
        return True, None, agent_id
    return (
        True,
        open_action_secret(envelope, engine=engine, engine_agent_ref=engine_agent_ref),
        agent_id,
    )


# --- converge ------------------------------------------------------------------------

ActionsOutcome = Literal["not_applicable", "converged"]


@dataclass(frozen=True, slots=True)
class ActionsReconciliation:
    outcome: ActionsOutcome
    #: Actions that did not exist and were made.
    created: int = 0
    #: Actions that existed and differed from ours (or carried a header we no longer hold).
    repaired: int = 0
    #: Actions that matched but had been switched off.
    reenabled: int = 0
    #: A new secret was minted and every action's header replaced.
    rekeyed: bool = False
    #: Client actions held at the vendor that are no longer live here, deleted.
    removed: int = 0

    @property
    def changed_live_agent(self) -> bool:
        """Something at the vendor had moved away from what we published."""
        return bool(self.repaired or self.reenabled or self.removed or self.rekeyed)


async def _call_backs_allowed(session: AsyncSession, agent_id: UUID | None) -> bool:
    """Can this agent's account keep a call back?"""
    if agent_id is None:
        return True
    from apps.api.compliance.call_backs import call_backs_off

    tenant_id = (
        await session.execute(text("SELECT tenant_id FROM agents WHERE id = :a"), {"a": agent_id})
    ).scalar()
    return tenant_id is None or await call_backs_off(session, tenant_id=tenant_id) is None


def _platform_names(engine: str) -> frozenset[str]:
    """The names that are ours on `engine`, whatever address they were registered with."""
    names = frozenset(ACTION_NAMES.values())
    if hosted_agent_limits(engine).knowledge_is_ours:
        names |= {KNOWLEDGE_ACTION_NAME}
    # On every engine, so one that held it loses it when the agent moves to another.
    return names | {LOOK_UP_PUBLIC, ANSWER_BOOKING}


async def _looks_up_public(session: AsyncSession, engine: str, agent_id: UUID | None) -> bool:
    if engine not in PUBLIC_LOOKUP_ENGINES or agent_id is None:
        return False
    return bool(
        (
            await session.execute(
                text("SELECT looks_up_public_facts FROM agents WHERE id = :a"), {"a": agent_id}
            )
        ).scalar()
    )


async def _keeps_bookings(session: AsyncSession, agent_id: UUID | None) -> bool:
    # Deferred: the bookings reach this module through the leads they keep.
    from apps.api.appointments.in_call import offered_on

    if agent_id is None:
        return False
    tenant_id = await session.scalar(
        text("SELECT tenant_id FROM agents WHERE id = :a"), {"a": agent_id}
    )
    return tenant_id is not None and await offered_on(session, UUID(str(tenant_id)))


async def _searchable(session: AsyncSession) -> bool:
    # Deferred: `kb.service` reaches this module through the agents it publishes.
    from apps.api.kb.service import has_searchable_knowledge

    return await has_searchable_knowledge(session)


def _client_for(engine: str) -> InCallClient:
    # `ACTION_ENGINES` holds only names `in_call_client` answers for.
    return in_call_client(cast("EngineName", engine))


def _refuse_private_base() -> None:
    if not is_public_callback_base(get_settings().engine_actions_base_url):
        raise ProblemError(
            kind="validation",
            code="engine_actions_url_not_public",
            title="The address for in-call actions is not reachable from the internet",
            detail=(
                "ENGINE_ACTIONS_BASE_URL must be the API's public, secure address before agents "
                "publish on this voice platform."
            ),
            remediation=(
                "Set ENGINE_ACTIONS_BASE_URL in the ops console to the API's public secure "
                f"address, such as api.{DOMAIN}, and publish again."
            ),
        )


async def ensure_agent_actions(
    session: AsyncSession,
    *,
    engine: str,
    engine_agent_ref: str,
    client: InCallClient | None = None,
) -> ActionsReconciliation:
    """Make this vendor agent's actions exist, carry our header, and be switched on.

    Call it in the SAME tenant session that wrote the agent's `engine_agent_routes` row,
    after that write. A no-op on an engine whose tools are not vendor-side actions, so the
    publish path may call it for every engine. Converges by NAME, which the vendor keeps
    unique per agent (create-action.md:162-164), so a republish never makes a second one.

    A hand-over action of ours still held from before founder decision 9 is removed.
    """
    if engine not in ACTION_ENGINES:
        return ActionsReconciliation(outcome="not_applicable")
    exists, secret, agent_id = await _held_secret(session, engine, engine_agent_ref)
    if not exists:
        raise ProblemError(
            kind="conflict",
            code="engine_route_absent",
            title="The agent has no engine route yet",
            detail="In-call actions are registered against the agent's engine route.",
            remediation="Save the agent's engine route in this same transaction first.",
        )
    _refuse_private_base()
    actions = client or _client_for(engine)
    rekeyed = secret is None
    if secret is None:
        secret = secrets.token_urlsafe(32)
        await _store_secret(
            session, engine=engine, engine_agent_ref=engine_agent_ref, secret=secret
        )

    clients = (
        await client_definitions(session, engine, engine_agent_ref, agent_id)
        if agent_id is not None
        else ()
    )
    held = {action.name: action for action in await actions.list_actions(engine_agent_ref)}
    created = repaired = reenabled = 0
    # An account that can ring nobody back (`compliance/call_backs`) has agents without the
    # booking action at all (founder decision 1); the prompt says the same, and the tool
    # refuses either way. Read here, so the drift sweep follows a change.
    ours = [
        d
        for d in definitions(engine, engine_agent_ref, notes_in=await _notes_in(session, agent_id))
        if d.name != ACTION_NAMES[CALLBACK] or await _call_backs_allowed(session, agent_id)
    ]
    if hosted_agent_limits(engine).knowledge_is_ours and await _searchable(session):
        ours.append(knowledge_definition(engine, engine_agent_ref))
    if await _looks_up_public(session, engine, agent_id):
        ours.append(public_facts_definition(engine, engine_agent_ref))
    if await _keeps_bookings(session, agent_id):
        ours.append(booking_definition(engine, engine_agent_ref))
    wanted_names = {d.name for d in (*ours, *clients)}
    # A client action we registered that is no longer live on the agent: switched off,
    # deleted, its connection removed, or the master switch turned off. Or one of ours under a
    # name this module no longer uses, or one this account may not hold.
    stale = [
        action.action_id
        for action in held.values()
        if action.name in RETIRED_ACTION_NAMES
        or (action.name in _platform_names(engine) and action.name not in wanted_names)
        or (is_client_action(engine, action.url) and action.name not in wanted_names)
    ]
    removed = len(stale)
    changed: list[ActionDefinition] = []
    off: list[str] = []
    for wanted in (*ours, *clients):
        current = held.get(wanted.name)
        if current is None:
            changed.append(wanted)
            created += 1
        elif (
            rekeyed
            or not current.matches(wanted)
            or (current.secret is not None and current.secret != secret)
        ):
            changed.append(wanted)
            repaired += 1
        elif not current.enabled:
            off.append(current.action_id)
            reenabled += 1
    if isinstance(actions, WritesActionsTogether):
        if stale or changed:
            await actions.apply(engine_agent_ref, remove=stale, write=changed, secret=secret)
    else:
        for action_id in stale:
            await actions.delete(engine_agent_ref, action_id)
        for wanted in changed:
            current = held.get(wanted.name)
            if current is None:
                made = await actions.create(engine_agent_ref, wanted, secret=secret)
                await actions.update(engine_agent_ref, made.action_id, enabled=True)
            else:
                await actions.update(
                    engine_agent_ref,
                    current.action_id,
                    definition=wanted,
                    secret=secret,
                    enabled=True,
                )
    for action_id in off:
        await actions.update(engine_agent_ref, action_id, enabled=True)
    result = ActionsReconciliation(
        outcome="converged",
        created=created,
        repaired=0 if rekeyed else repaired,
        reenabled=reenabled,
        rekeyed=rekeyed,
        removed=removed,
    )
    log.info(
        "engine_actions_converged",
        extra={
            "engine": engine,
            "actions_created": created,
            "actions_repaired": repaired,
            "actions_reenabled": reenabled,
            "actions_removed": removed,
            "client_actions": len(clients),
            "rekeyed": rekeyed,
        },
    )
    return result


async def retire_agent_actions(
    *, engine: str, engine_agent_ref: str | None, client: InCallClient | None = None
) -> int:
    """Remove our actions from a vendor agent that is no longer published. Returns how many.

    Only OUR names are removed: an action somebody added in the vendor console is not ours
    to delete. The sealed secret stays on the route row, so a later publish reuses it.
    """
    if engine not in ACTION_ENGINES or not engine_agent_ref:
        return 0
    actions = client or _client_for(engine)
    ours = _platform_names(engine) | RETIRED_ACTION_NAMES
    going = [
        action.action_id
        for action in await actions.list_actions(engine_agent_ref)
        if action.name in ours or is_client_action(engine, action.url)
    ]
    if isinstance(actions, WritesActionsTogether):
        if going:
            await actions.apply(engine_agent_ref, remove=going, write=(), secret="")
    else:
        for action_id in going:
            await actions.delete(engine_agent_ref, action_id)
    log.info("engine_actions_retired", extra={"engine": engine, "removed": len(going)})
    return len(going)


async def call_connected_on(
    *, engine: str, engine_agent_ref: str, client: InCallClient | None = None
) -> bool:
    """Does the platform report a call connected on this engine agent now? False on an engine
    with no such API, where our own call rows are the only answer."""
    if engine not in ACTION_ENGINES:
        return False
    return await (client or _client_for(engine)).has_live_call(engine_agent_ref)


#: The probe the drift check sends through the vendor's `test` endpoint: the call-back
#: cancel action, which every agent holds. A test has no conversation, so the platform sends
#: no call id (agent/custom-api.md:111-114) and the action finds no call and writes nothing:
#: a real call through every check the agent's own call passes costs one log line.
PROBE_TOOL: Final = CALLBACK_CANCEL


async def probe_agent_actions(
    *, engine: str, engine_agent_ref: str, client: InCallClient | None = None
) -> ActionTestResult | None:
    """Can the vendor reach our endpoint with this agent's header? None when not applicable
    or the action is missing (the converge reports that)."""
    if engine not in ACTION_ENGINES:
        return None
    actions = client or _client_for(engine)
    name = ACTION_NAMES[PROBE_TOOL]
    target = next((a for a in await actions.list_actions(engine_agent_ref) if a.name == name), None)
    if target is None:
        return None
    return await actions.test(engine_agent_ref, target.action_id, {})


def not_reached(answer: ActionTestResult | None) -> str | None:
    """What was wrong with the probe's answer, or None when the action was reached. "unanswered"
    is an engine whose client does not say what kept its request from being answered."""
    if answer is None or (answer.ok and answer.status == 200):
        return None
    return f"status {answer.status}" if answer.status else answer.error or "unanswered"


ActionsDrift = Literal["in_sync", "repaired", "probe_failed", "unchecked"]


async def check_agent_actions(
    *, tenant_id: UUID, engine: str, engine_agent_ref: str, client: InCallClient | None = None
) -> ActionsDrift | None:
    """The drift sweep's leg for a live vendor agent's actions. None when not applicable.

    `repaired`: an action was missing, different, re-keyed or switched off at the vendor —
    a console edit, or a lost secret — and is ours again. `probe_failed`: the actions are in
    shape but a real call through the vendor did not reach us with this agent's header. One
    request failing is not yet an outage: `workers/action_reach` asks again before anybody is told.
    `unchecked`: the vendor or our settings could not be read; not evidence of drift.
    """
    if engine not in ACTION_ENGINES:
        return None
    try:
        async with tenant_session(tenant_id) as session:
            converged = await ensure_agent_actions(
                session,
                engine=engine,
                engine_agent_ref=engine_agent_ref,
                client=client,
            )
        reachable = await probe_agent_actions(
            engine=engine, engine_agent_ref=engine_agent_ref, client=client
        )
    except ProblemError as exc:
        log.info("engine_actions_check_skipped", extra={"engine": engine, "reason": exc.code})
        return "unchecked"
    if converged.changed_live_agent or converged.created:
        return "repaired"
    if not_reached(reachable) is not None:
        return "probe_failed"
    return "in_sync"


__all__ = [
    "ACTIONS_PATH",
    "ACTION_ENGINES",
    "ACTION_NAMES",
    "AGENT_QUERY_PARAM",
    "CALLBACK",
    "CALLBACK_CANCEL",
    "CLIENT_DESCRIPTION_SUFFIX",
    "CLIENT_LEAF",
    "HANDOFF",
    "KNOWLEDGE",
    "KNOWLEDGE_ACTION_NAME",
    "OPT_OUT",
    "PUBLIC_FACTS",
    "RETIRED_ACTION_NAMES",
    "ActionsDrift",
    "ActionsReconciliation",
    "action_secret_context",
    "call_connected_on",
    "check_agent_actions",
    "client_action_url",
    "client_actions_max",
    "client_definitions",
    "definitions",
    "ensure_agent_actions",
    "is_client_action",
    "knowledge_definition",
    "not_reached",
    "open_action_secret",
    "probe_agent_actions",
    "public_facts_definition",
    "retire_agent_actions",
    "sync_client_actions_now",
    "too_many_client_actions",
]
