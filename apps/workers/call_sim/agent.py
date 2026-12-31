"""The agent side of a simulated call: what we would send the voice platform, as one model prompt.

The system prompt is `compose_engine_prompt` over the holder's config (the campaign's or inbound
line's, built by the publish path `agents/service.campaign_config` / `line_config`), framed as our
own loop frames it for a call (`engine/own_stack.with_call_frame`).

The tools offered are the platform's own in-call actions (`reliability/engine_actions.
definitions`: do-not-call, call back), the knowledge search the prompt names, the holder's own
declared actions, and hanging up, which our call loop lets every agent do
(`voice_session.END_CALL`). Their answers are simulated; nothing is written anywhere.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, Literal
from uuid import UUID

from whyb_shared.call_script import (
    CallScript,
    CollectField,
    compile_call_script,
    substitute_variables,
)
from whyb_shared.engine import (
    AgentConfig,
    CallContext,
    DisclosurePosture,
    UrgentCalls,
    compose_engine_prompt,
    compose_first_utterance,
    notice_fields,
)
from whyb_shared.voice_session import (
    END_CALL,
    END_CALL_ASK,
    HAND_OVER_REASON,
    HAND_OVER_REASON_ASK,
    URGENT_HAND_OVER,
    URGENT_HAND_OVER_ASK,
)

from apps.api.compliance.disclosure import ai_disclosure_for, recording_notice_for

ROOT: Final = Path(__file__).resolve().parents[3]
FIXTURES: Final = ROOT / "scripts" / "fixtures" / "call_sim"
KNOWLEDGE_TOOL: Final = "search_knowledge"


@dataclass(frozen=True, slots=True)
class AgentUnderTest:
    holder: str
    language: str
    direction: str
    system: str
    first_words: str
    max_tokens: int
    #: OpenAI-style function tools, as the model is offered them.
    tools: tuple[dict[str, Any], ...]
    #: The agent's script and facts as one text: what a reply may name without inventing it.
    known: str
    contact_name: str
    prior_contact: bool | None
    #: The script whose steps the step reading judges; None for a script without stages.
    script: CallScript | None
    facts: tuple[tuple[str, str], ...] = ()
    #: What it is told about urgent callers; None for one that connects none.
    urgent: UrgentCalls | None = None

    @property
    def prompt_sha(self) -> str:
        return hashlib.sha256(f"{self.system}\n{self.first_words}".encode()).hexdigest()


def _function(name: str, description: str, params: dict[str, tuple[str, bool]]) -> dict[str, Any]:
    function: dict[str, Any] = {"name": name, "description": description}
    if params:
        # Google refuses a whole request over one tool declared with an empty object, so one that
        # takes nothing has no `parameters`, as our loop declares it (`voice_worker/gemini_turns`).
        function["parameters"] = {
            "type": "object",
            "properties": {
                k: {"type": "string", "description": d} for k, (d, _r) in params.items()
            },
            "required": [k for k, (_d, r) in params.items() if r],
        }
    return {"type": "function", "function": function}


def tools_for(cfg: AgentConfig) -> tuple[dict[str, Any], ...]:
    """The platform's own actions as every agent holds them, the knowledge search the prompt
    names, and the config's own actions."""
    from apps.api.reliability.engine_actions import RETIRED_ACTION_NAMES, definitions

    out = [
        _function(
            d.name, d.description, {p.name: (p.description, p.required) for p in d.parameters}
        )
        for d in definitions("pipecat", "call-sim")
        if d.name not in RETIRED_ACTION_NAMES
    ]
    if cfg.knowledge_tool:
        out.append(
            _function(
                cfg.knowledge_tool,
                "Search the business's knowledge for the answer to the caller's question.",
                {"query": ("What to look up, in a few words.", True)},
            )
        )
    for spec in cfg.action_tools:
        out.append(
            _function(
                spec.name,
                spec.description,
                {p.name: (p.description, p.required) for p in spec.params},
            )
        )
    return tuple(out)


def filled(template: str, contact_name: str) -> str:
    """`template` with this call's values in it, as a dial fills them: the day, and the name of
    the person rung."""
    from apps.api.engine.own_stack import call_variables

    context = CallContext(lead_name=contact_name or None)
    values: dict[str, str | None] = {**call_variables("", context, opening="")}
    return substitute_variables(template, values)


def template_of(cfg: AgentConfig) -> str:
    """The composed prompt with the call's frame around it, its values still to be filled."""
    from apps.api.engine.own_stack import with_call_frame

    return with_call_frame(compose_engine_prompt(cfg), cfg)


def _on_a_call(
    cfg: AgentConfig, prompt: str | None, contact_name: str
) -> tuple[str, tuple[dict[str, Any], ...]]:
    """The system prompt and tools as our own call loop carries them: hanging up, and saying
    nothing where this version allows it, beside the other tools. `prompt` replaces the whole
    prompt (a hand-slimmed candidate)."""
    system = filled(template_of(cfg), contact_name) if prompt is None else prompt
    tools = tools_for(cfg)
    if cfg.end_call_on_finish and all(t["function"]["name"] != END_CALL for t in tools):
        tools = (*tools, _function(END_CALL, END_CALL_ASK, {}))
    if cfg.urgent is not None:
        why = {HAND_OVER_REASON: (HAND_OVER_REASON_ASK, False)}
        tools = (*tools, _function(URGENT_HAND_OVER, URGENT_HAND_OVER_ASK, why))
    return system, tools


def _opening(cfg: AgentConfig, contact_name: str) -> str:
    return filled(compose_first_utterance(cfg), contact_name)


# --- the fixture ------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Fixture:
    name: str
    business: str
    agent_name: str
    contact_name: str
    prior_contact: bool | None
    language: str
    facts: tuple[tuple[str, str], ...]
    collect: tuple[CollectField, ...]
    script: CallScript
    #: "outbound" (a campaign placing the call) or "inbound" (a line answering one).
    direction: Literal["inbound", "outbound"] = "outbound"
    #: The business type (`verticals.json`) and the language an off-script run speaks it in.
    vertical: str = ""
    call_language: str = ""
    #: The caller follows along on the screen of the phone the call is on.
    on_screen: bool = False
    #: A question its facts answer and one they do not, for the off-script callers.
    asks_known: str = ""
    asks_unknown: str = ""


def load_fixture(name: str) -> Fixture:
    return fixture_of(name, json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8")))


def fixture_of(name: str, raw: dict[str, Any]) -> Fixture:
    return Fixture(
        name=name,
        business=raw["business"],
        agent_name=raw["agent_name"],
        contact_name=raw.get("contact_name") or "",
        prior_contact=raw.get("prior_contact"),
        language=raw["language"],
        facts=tuple((q, a) for q, a in raw.get("facts") or ()),
        collect=tuple(CollectField(label=lab) for _key, lab in raw.get("collect") or ()),
        script=CallScript.model_validate(raw["script"]),
        direction="inbound" if raw.get("direction") == "inbound" else "outbound",
        vertical=raw.get("vertical") or "",
        call_language=raw.get("call_language") or raw["language"],
        on_screen=bool(raw.get("on_screen")),
        asks_known=raw.get("asks_known") or "",
        asks_unknown=raw.get("asks_unknown") or "",
    )


def fixture_known(fixture: Fixture, script: CallScript | None = None) -> str:
    """The compiled script. The fixture's facts are its knowledge, reached only by the search
    tool, so a question they answer needs a lookup, as on a real call (`call_mistakes.
    lookup_covered_topics` counts the script and pinned facts only)."""
    return compile_call_script(script or fixture.script, collect=fixture.collect)


def fixture_config(
    fixture: Fixture, *, script: CallScript | None = None, language: str | None = None
) -> AgentConfig:
    """The fixture as a campaign publishes it on day one: its compiled script, its facts in its
    knowledge, both notices on. Built the way
    `register_eval.reference_agent` builds its reference agent; a real holder goes through the
    publish path instead."""
    script = script or fixture.script
    language = language or fixture.language
    body = fixture_known(fixture, script)
    posture = DisclosurePosture(
        ai_disclosure_line=ai_disclosure_for(
            language=language, business=fixture.business, name=fixture.agent_name
        ),
        ai_disclosure_enabled=True,
        recording_notice_line=recording_notice_for(language=language),
        recording_notice_enabled=True,
    )
    return AgentConfig(
        tenant_id="call-sim",
        agent_id=f"call-sim-{fixture.name}",
        name=fixture.agent_name,
        business=fixture.business,
        direction=fixture.direction,
        language_primary=language,
        system_prompt=body,
        **notice_fields(posture, call_is_recorded=True),
        call_is_recorded=True,
        knowledge_tool=KNOWLEDGE_TOOL,
        callbacks_offered=True,
        caller_has_screen=fixture.on_screen,
    )


def fixture_agent(
    name: str,
    *,
    script: CallScript | None = None,
    prompt: str | None = None,
    language: str | None = None,
) -> AgentUnderTest:
    """`prompt` replaces the whole system prompt (a hand-slimmed candidate); `script` replaces
    the fixture's script and is composed like it."""
    return agent_of(load_fixture(name), script=script, prompt=prompt, language=language)


def agent_of(
    fixture: Fixture,
    *,
    script: CallScript | None = None,
    prompt: str | None = None,
    language: str | None = None,
) -> AgentUnderTest:
    """`fixture_agent` for a fixture already read."""
    cfg = fixture_config(fixture, script=script, language=language)
    system, tools = _on_a_call(cfg, prompt, fixture.contact_name)
    return AgentUnderTest(
        holder=f"fixture:{fixture.name}",
        language=cfg.language_primary,
        direction=fixture.direction,
        system=system,
        first_words=_opening(cfg, fixture.contact_name),
        max_tokens=cfg.max_reply_tokens,
        tools=tools,
        known=fixture_known(fixture, script),
        contact_name=fixture.contact_name,
        prior_contact=fixture.prior_contact,
        script=script or fixture.script,
        facts=fixture.facts,
    )


# --- a real holder ----------------------------------------------------------------------------

_DIRECTORY: Final = "SELECT id FROM organizations ORDER BY id"
_HOLDER_SQL: Final[dict[str, str]] = {
    "campaign": "SELECT script FROM campaigns WHERE id = :h",
    "line": "SELECT script FROM inbound_lines WHERE id = :h AND archived_at IS NULL",
}


def parse_holder(spec: str) -> tuple[str, UUID]:
    kind, _, raw = spec.partition(":")
    if kind not in _HOLDER_SQL or not raw:
        raise ValueError("--holder takes campaign:<uuid> or line:<uuid>")
    return kind, UUID(raw)


async def holder_agent(
    spec: str,
    *,
    script: CallScript | None = None,
    prompt: str | None = None,
    contact_name: str = "Ravi",
) -> AgentUnderTest:
    """A campaign's or inbound line's agent as its publish would send it, read in its own tenant
    and never written. `contact_name` is a made-up name for a campaign's `{{lead_name}}`."""
    from sqlalchemy import text

    from apps.api.agents import service as agents_service
    from apps.api.db.session import admin_session, tenant_session

    kind, holder_id = parse_holder(spec)
    async with admin_session() as directory:
        tenants = [UUID(str(t)) for t in (await directory.execute(text(_DIRECTORY))).scalars()]
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            saved = (await session.execute(text(_HOLDER_SQL[kind]), {"h": holder_id})).first()
            if saved is None:
                continue
            if kind == "campaign":
                cfg = await agents_service.campaign_config(
                    session, tenant_id=tenant_id, script=script, campaign_id=holder_id
                )
            else:
                cfg = await agents_service.line_config(
                    session, tenant_id=tenant_id, script=script, line_id=holder_id
                )
            stored = script or (CallScript.model_validate(saved[0]) if saved[0] else None)
            return config_agent(
                spec,
                cfg,
                script=stored,
                outbound=kind == "campaign",
                contact_name=contact_name,
                prompt=prompt,
            )
    raise LookupError(f"{kind} {holder_id} not found")


def config_agent(
    holder: str,
    cfg: AgentConfig,
    *,
    script: CallScript | None,
    outbound: bool,
    contact_name: str = "Ravi",
    prompt: str | None = None,
) -> AgentUnderTest:
    """A holder's agent from the config its publish builds (`campaign_config`/`line_config`),
    for the harness and for the draft gate (`apps/workers/script_sim_gate`), which builds the
    config over a draft that is not saved."""
    name = contact_name if outbound else ""
    system, tools = _on_a_call(cfg, prompt, name)
    return AgentUnderTest(
        holder=holder,
        language=cfg.language_primary,
        direction="outbound" if outbound else "inbound",
        system=system,
        first_words=_opening(cfg, name),
        max_tokens=cfg.max_reply_tokens,
        tools=tools,
        known=cfg.system_prompt or "",
        contact_name=name,
        # A campaign calls people already on its list; an inbound caller is unknown.
        prior_contact=True if outbound else None,
        script=script if script is not None and script.stages else None,
        urgent=cfg.urgent,
    )


__all__ = [
    "AgentUnderTest",
    "Fixture",
    "agent_of",
    "config_agent",
    "filled",
    "fixture_agent",
    "fixture_config",
    "fixture_known",
    "fixture_of",
    "holder_agent",
    "load_fixture",
    "parse_holder",
    "template_of",
    "tools_for",
]
