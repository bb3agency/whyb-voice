"""Trying an agent by typing, on an engine that has no test chat of its own (D-1097).

On Bolna and on our own loop an agent thinks with our Gemini, so the same model answering the
same prompt here IS the agent, without the phone. The prompt is read back from the engine, not
composed again: the owner is talking to what callers get, and an agent the engine does not hold
cannot be rehearsed.

On our own loop the model's words are not yet what a caller hears. So a reply here goes through what
the loop puts it through: repeats and next steps stopped (`whyb_shared.speech_stops`), the model
asked once more when nothing is left, and the rest made fit to be said (`whyb_shared.said_aloud`).
The agent may hang up, and its replies are as long as they may be on a call. Not here: what the loop
does with sound, and an action's own questions, because no action is run.

A sandbox: the agent is offered the actions the engine holds for it, the business's own among
them, and a hand-over while somebody is on duty. It is told each was done, and none is. The one
that runs is the look-up in the business's own knowledge, which reaches nobody and without which
every answer would be a guess; it is the search a call makes, not the dashboard's.

The conversation is kept in Redis for an hour after its last line, then it is gone. It is what
the owner typed and what their own agent said; there is no caller in it.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Final, cast
from uuid import UUID, uuid4

import httpx
from pydantic import BaseModel
from sqlalchemy import text
from whyb_shared.call_clock import clock_line, told_at, with_clock
from whyb_shared.call_moments import ask_for
from whyb_shared.call_script import substitute_variables
from whyb_shared.config import OWN_KEY_ENGINES, EngineName
from whyb_shared.engine import (
    CallContext,
    EngineAgentRef,
    VoiceEngine,
    call_temperature,
    google_openai_compat_base_url,
    this_call_facts,
)
from whyb_shared.events import Speaker
from whyb_shared.said_aloud import Wording
from whyb_shared.speech_stops import (
    LISTEN_MARK,
    SAY_AGAIN_MARK,
    SpeechRules,
    SpeechWatch,
    Spoken,
)
from whyb_shared.turn_checks import looks_something_up, sentences
from whyb_shared.voice_session import (
    END_CALL,
    END_CALL_ASK,
    END_CALL_NO_GOODBYE,
    END_CALL_TOO_SOON,
    HAND_OVER,
    HAND_OVER_REASON,
    HAND_OVER_REASON_ASK,
    LOOK_UP_PUBLIC,
    URGENT_HAND_OVER,
    URGENT_HAND_OVER_ASK,
)

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.api.engine import voice_records as records
from apps.api.engine.hosted_platform import hosted_agent_limits
from apps.api.engine.in_call_client import in_call_client
from apps.api.engine.own_stack import call_variables
from apps.api.engine.test_chat import (
    OUR_ARGUMENTS,
    TEST_CHAT_UNAVAILABLE,
    TestChatTool,
    TestChatTurn,
)
from apps.api.engine.voice_sessions import said_names, speech_rules
from apps.api.public_lookup.offer import offered_to
from apps.workers.chat import ChatLeg, ChatMessage, ChatOutcome, ToolCall, complete
from apps.workers.chat import replayed_tool_call as replayed

if TYPE_CHECKING:
    from apps.api.worker.in_call_knowledge import Payer

log = get_logger(__name__)

_KEY: Final = "whyb:own-stack-chat:{session}"
_TTL_S: Final = 3600
#: Lines kept. A rehearsal longer than this forgets its beginning, as a long call does.
_MAX_MESSAGES: Final = 80
_MAX_TOOL_ROUNDS: Final = 3
_TIMEOUT_S: Final = 30.0
#: The cap on an engine that does not say what its agents' calls have.
_MAX_REPLY_TOKENS: Final = 700
#: What every action answers here. It was not run, so anything it would have found is missing.
_DONE_SAY: Final = "Done. Carry on with the call. It gave back no details, so do not make any up."
#: The name the knowledge look-up is offered under when the engine's limits name none.
OWN_KNOWLEDGE_TOOL: Final = "search_knowledge"


@dataclass(frozen=True, slots=True)
class Answered:
    """One turn of the agent's."""

    #: What a caller would have heard.
    said: str
    #: What the model wrote, before our loop stopped or changed any of it.
    written: str
    tools: tuple[TestChatTool, ...]
    #: Every answer the model gave for it, each paid for.
    outcomes: tuple[ChatOutcome, ...]
    model: str
    #: Nothing was said and that was meant: the call loop would stay silent here too.
    stayed_quiet: bool = False


class _OnOurLoop(BaseModel):
    """What our own loop would run this agent's replies on, kept with the conversation."""

    language: str
    other_languages: list[str]
    #: (name, how it is said), as a call is given them.
    names: list[tuple[str, str]]
    max_tokens: int
    temperature: float
    hangs_up: bool
    rules: SpeechRules
    can_search: bool
    #: We ring them, so their first "hello" is them picking up.
    placed: bool = False


async def _on_our_loop(engine: str, ref: str, prompt: str) -> _OnOurLoop | None:
    """None on an engine that puts the model's words to the voice as they come."""
    if engine != records.ENGINE:
        return None
    agent = await records.read_agent(ref)
    cfg = agent.config
    return _OnOurLoop(
        language=cfg.language_primary,
        other_languages=list(cfg.languages_extra),
        names=said_names(cfg),
        max_tokens=cfg.max_reply_tokens,
        temperature=call_temperature(cfg),
        hangs_up=agent.override is not None or cfg.end_call_on_finish,
        rules=speech_rules(prompt),
        can_search=any(t["enabled"] and looks_something_up(str(t["name"])) for t in agent.tools),
        placed=cfg.direction == "outbound",
    )


def _spoken(messages: list[dict[str, Any]]) -> list[Spoken]:
    """The conversation as the stops read it (`ledger.CallLedger.conversation` on a call)."""
    lines: list[Spoken] = []
    for message in messages:
        if message["role"] == "tool":
            lines.append(Spoken("tool", ""))
        elif message["role"] in ("user", "assistant") and message.get("content"):
            speaker: Speaker = "caller" if message["role"] == "user" else "agent"
            lines.append(Spoken(speaker, str(message["content"])))
    return lines


def _left_unanswered(messages: list[dict[str, Any]]) -> bool:
    """The agent said nothing to the caller's words before their last."""
    theirs = [at for at, m in enumerate(messages) if m["role"] == "user"]
    return len(theirs) > 1 and theirs[-1] - theirs[-2] == 1


class _Reply:
    """One reply of the model's, as a caller on our loop would hear it."""

    def __init__(self, loop: _OnOurLoop, messages: list[dict[str, Any]]) -> None:
        self._wording = Wording(loop.language, loop.other_languages, loop.names)
        before = _spoken(messages)
        watch = SpeechWatch(
            loop.rules,
            language=loop.language,
            others=loop.other_languages,
            given=str(messages[0]["content"]),
            can_search=loop.can_search,
            can_listen=True,
            placed=loop.placed,
            facts=this_call_facts(str(messages[0]["content"])),
        )
        watch.catch_up(before)
        watch.line_said(next((s.text for s in reversed(before) if s.speaker == "agent"), ""))
        if _left_unanswered(messages):
            watch.keeps_listening()
        self._watch, self._before, self._language = watch, before, loop.language
        #: What our loop says by itself to words about the call, with no model asked.
        ending = watch.ending(before) if loop.hangs_up else None
        parting = watch.parting(before, ending, loop.language)
        self.line = parting or watch.line_answer(before, loop.language)
        #: That line is the agent's last, and the call ends on it.
        self.ends = bool(parting)
        self.note = watch.note(before)
        #: The model chose silence where it was told it may, or had only a question to let be.
        self.stayed_quiet = False
        self._too_soon = watch.ends_too_soon(before)
        #: The agent hung up on what does not close a call, and is asked to think again as on one.
        self.refused = False
        self._gate = watch.reply(before)

    def _sayable(self, text: str) -> list[str]:
        told = [line for line in sentences(text) if not _is_mark(line)]
        return [line for line in map(self._wording.reply, told) if line]

    def _marked(self, text: str) -> str | None:
        """What a mark written in place of a reply stands for: nothing, or the founder's way to ask
        for what was not understood. None for a reply, and for a mark that was not offered."""
        if self.note is None or self._sayable(text):
            return None
        if self.note.may_say_again and SAY_AGAIN_MARK in text.casefold():
            return ask_for("say_again", self._language)
        if self.note.may_listen and LISTEN_MARK in text.casefold():
            return ""
        return None

    async def said(
        self,
        outcome: ChatOutcome,
        ask_again: Callable[[str], Awaitable[ChatOutcome]],
        *,
        may_refuse: bool = True,
    ) -> str:
        gate = self._gate
        if not outcome.tool_calls and (marked := self._marked(outcome.content)) is not None:
            self.stayed_quiet = not marked
            return marked
        said = [line for text in self._sayable(outcome.content) for line in gate.offer(text)]
        hangs_up = any(call.name == END_CALL for call in outcome.tool_calls)
        if hangs_up and self._too_soon and may_refuse:
            self.refused = True
            gate.hang_up_refused()
            return " ".join(said)
        if outcome.tool_calls:
            return " ".join([*said, *gate.tool_called()])
        if gate.needs_another or gate.only_reacted:
            second = gate.second()
            again = (await ask_again(gate.again_note())).content
            other = [line for text in self._sayable(again) for line in second.offer(text)]
            if second.spoke:
                gate.answered_again()
                return " ".join([*said, *other, *second.close()])
        let_be = gate.let_be
        said += gate.close()
        self.stayed_quiet = let_be and not said
        clear = self._watch.ask_if_clear(self._before, gate.reply_so_far, self._language)
        return " ".join([*said, *([clear] if clear else [])])


def _is_mark(line: str) -> bool:
    return any(mark in line.casefold() for mark in (LISTEN_MARK, SAY_AGAIN_MARK))


_WHY_HAND_OVER: Final = {HAND_OVER_REASON: (HAND_OVER_REASON_ASK, False)}
#: What hanging up answers.
_ENDING: Final = {"status": "ending"}


def _unavailable(detail: str) -> ProblemError:
    return ProblemError(
        kind="business_rule",
        code=TEST_CHAT_UNAVAILABLE,
        title="This agent cannot be tested here",
        detail=detail,
        remediation="Get the agent ready again, then try it here.",
    )


def _function(name: str, description: str, params: dict[str, tuple[str, bool]]) -> dict[str, Any]:
    function: dict[str, Any] = {"name": name, "description": description}
    if params:
        # Google refuses a whole request over one action declared with an empty object
        # (`voice_worker/gemini_turns`).
        function["parameters"] = {
            "type": "object",
            "properties": {
                k: {"type": "string", "description": d} for k, (d, _required) in params.items()
            },
            "required": [k for k, (_d, required) in params.items() if required],
        }
    return {"type": "function", "function": function}


def _with_time(answer: dict[str, str]) -> str:
    """A tool's answer as a call hands it to the model: it brings the time, because no clock line
    goes behind one (`call_clock.with_clock`)."""
    return json.dumps(told_at(answer, datetime.now(UTC)), ensure_ascii=False)


class OwnStackChat:
    """Typed test turns for an agent on an engine that runs our own keys."""

    def __init__(self, engine: VoiceEngine, *, searches_paid_by: Payer | None = None) -> None:
        self._engine = engine
        self._searches_paid_by = searches_paid_by
        self._knowledge_tool = hosted_agent_limits(engine).knowledge_tool or OWN_KNOWLEDGE_TOOL

    async def _owner(self, ref: str) -> tuple[UUID, UUID] | None:
        """(tenant, agent) of `ref`; None for one no agent of ours holds any more."""
        async with untenanted_session() as session:
            row = (
                await session.execute(
                    text(
                        "SELECT tenant_id, agent_id FROM engine_agent_routes "
                        "WHERE engine = :engine AND engine_agent_ref = :ref"
                    ),
                    {"engine": self._engine.name, "ref": ref},
                )
            ).first()
        return None if row is None else (UUID(str(row[0])), UUID(str(row[1])))

    async def _tools(self, ref: str) -> list[dict[str, Any]]:
        """What the agent is offered on a call, read from the engine that holds it: an action
        the account may not use (a call-back on a trial) or the owner switched off is not
        there, and the business's own are."""
        held = await in_call_client(cast("EngineName", self._engine.name)).list_actions(ref)
        offered = [
            _function(
                a.name, a.description, {p.name: (p.description, p.required) for p in a.parameters}
            )
            for a in held
            if a.enabled and a.name != LOOK_UP_PUBLIC
        ]
        owner = await self._owner(ref)
        if owner is not None and self._searches_paid_by is None and offered_to(owner[0]):
            # As a call is offered it (`voice_sessions.session_tools`). Not a repair tried on a
            # replay: what the web says now is not what it said on the call.
            offered += [
                _function(
                    a.name,
                    a.description,
                    {p.name: (p.description, p.required) for p in a.parameters},
                )
                for a in held
                if a.enabled and a.name == LOOK_UP_PUBLIC
            ]
        trigger = await self._hand_over_trigger(*owner) if owner is not None else None
        if trigger is not None:
            offered.append(_function(HAND_OVER, trigger, _WHY_HAND_OVER))
        if owner is not None and await self._connects_urgent(*owner):
            offered.append(_function(URGENT_HAND_OVER, URGENT_HAND_OVER_ASK, _WHY_HAND_OVER))
        return offered

    async def _connects_urgent(self, tenant_id: UUID, agent_id: UUID) -> bool:
        """Offered whoever could be rung this minute: a practice chat rings nobody, and a test run
        at night must show the same agent as one run in the morning."""
        from apps.api.agents.urgent_calls import urgent_config

        async with tenant_session(tenant_id) as session:
            return await urgent_config(session, agent_id, tenant_id) is not None

    async def _hand_over_trigger(self, tenant_id: UUID, agent_id: UUID) -> str | None:
        """When the agent would put a caller through now; None while nobody would take them."""
        # Imported here: `agents/service` reaches this module's callers.
        from apps.api.agents.handoff import spec_for
        from apps.api.agents.service import _load_agent

        async with tenant_session(tenant_id) as session:
            agent = await _load_agent(session, tenant_id, agent_id)
            spec, _duty = await spec_for(session, dict(agent))
        return None if spec is None else spec.trigger

    async def _begin(self, ref: str) -> dict[str, Any]:
        """A new conversation's state: whose it is, the model and actions of the agent's calls,
        and the instructions and opening it begins on."""
        held = await self._engine.get_agent(ref)
        if not held.system_prompt:
            raise _unavailable("The calling system does not hold this agent's script.")
        # Today's date is filled as on a call; nobody is on the line, so the rest is blank.
        values: dict[str, str | None] = {**call_variables("", CallContext(), opening="")}
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": substitute_variables(held.system_prompt, values)}
        ]
        if held.greeting and held.greeting.strip():
            # What the caller has already heard when they first speak.
            messages.append(
                {"role": "assistant", "content": substitute_variables(held.greeting, values)}
            )
        loop = await _on_our_loop(self._engine.name, ref, str(messages[0]["content"]))
        tools = await self._tools(ref)
        if loop is not None and loop.hangs_up:
            tools.append(_function(END_CALL, END_CALL_ASK, {}))
        return {
            "ref": ref,
            # What the lookups of one practice chat are counted by, as a call's are by the call.
            "chat": uuid4().hex,
            "loop": None if loop is None else loop.model_dump(mode="json"),
            "model": held.engine_own_model or get_settings().in_call_model_default,
            "tools": tools,
            "messages": messages,
        }

    async def _look_up(self, ref: str, call: ToolCall) -> dict[str, str]:
        from apps.api.worker.in_call_knowledge import NOT_FOUND_SAY, search_knowledge

        try:
            given = json.loads(call.arguments or "{}")
            question = str(given.get("question") or "")
            said = str(given.get("caller_words") or "")
        except (ValueError, AttributeError):
            question = said = ""
        owner = await self._owner(ref)
        if owner is None:
            return {"status": "nothing_found", "say": NOT_FOUND_SAY}
        return await search_knowledge(
            tenant_id=owner[0],
            question=question,
            caller_words=said,
            paid_by=self._searches_paid_by,
        )

    async def _look_up_public(self, ref: str, chat: str, call: ToolCall) -> dict[str, str]:
        from apps.api.public_lookup.lookup import UNAVAILABLE_SAY, look_up_public

        try:
            given = json.loads(call.arguments or "{}")
            asked = {name: str(given.get(name) or "") for name in ("question", "place", "about")}
        except (ValueError, AttributeError):
            asked = {"question": ""}
        owner = await self._owner(ref)
        if owner is None:
            return {"status": "unavailable", "say": UNAVAILABLE_SAY}
        return await look_up_public(
            tenant_id=owner[0],
            agent_id=owner[1],
            engine_agent_ref=ref,
            call_ref=f"chat:{chat}" if chat else None,
            **asked,
        )

    async def _answer(
        self, ref: str, call: ToolCall, *, chat: str = ""
    ) -> tuple[str, TestChatTool]:
        if call.name == LOOK_UP_PUBLIC:
            looked = await self._look_up_public(ref, chat, call)
            return (
                _with_time(looked),
                TestChatTool(name=call.name, status=looked["status"]),
            )
        if call.name == self._knowledge_tool:
            found = await self._look_up(ref, call)
            return (
                _with_time(found),
                TestChatTool(name=call.name, status=found["status"]),
            )
        try:
            given = json.loads(call.arguments or "{}")
        except ValueError:
            given = {}
        arguments = tuple(
            (key, str(value))
            for key, value in (given.items() if isinstance(given, dict) else ())
            if key in OUR_ARGUMENTS
        )
        return (
            _with_time({"status": "done", "say": _DONE_SAY}),
            TestChatTool(name=call.name, status="done", arguments=arguments),
        )

    async def _ask(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        model: str,
        loop: _OnOurLoop | None,
        told: str | None = None,
    ) -> ChatOutcome:
        """`told`: a line for the model about this reply alone, which is kept nowhere."""
        clock = {"role": "user", "content": clock_line(datetime.now(UTC))}
        messages = with_clock(messages, clock)
        if told is not None:
            messages = [*messages, {"role": "user", "content": told}]
        cfg = get_settings()
        key = (cfg.gemini_api_key or "").strip()
        if not key:
            raise _unavailable("Our own language model is not set up, so nothing can answer.")
        leg = ChatLeg(
            url=f"{google_openai_compat_base_url()}/chat/completions",
            api_key=key,
            wire_model=model,
            dialect="google",
        )
        try:
            return await complete(
                leg,
                cast("list[ChatMessage]", messages),
                timeout_s=_TIMEOUT_S,
                temperature=loop.temperature if loop else cfg.call_temperature_tenths / 10,
                tools=tools or None,
                max_tokens=loop.max_tokens if loop else _MAX_REPLY_TOKENS,
                # As on the call: a spoken reply is never made to wait for a think.
                reasoning_effort="off",
            )
        except httpx.HTTPError as exc:
            log.warning("own_stack_chat_unanswered", extra={"error": type(exc).__name__})
            raise ProblemError(
                kind="dependency",
                code="test_chat_not_answered",
                title="The agent did not answer",
                detail="The model that speaks for your agent did not answer just now.",
                remediation="Send the message again in a minute.",
            ) from exc

    async def test_chat(
        self,
        ref: EngineAgentRef,
        message: str,
        *,
        session: str | None = None,
    ) -> TestChatTurn:
        """One line of a rehearsal, on the call's own prompt and model."""
        redis = get_redis()
        kept = await redis.get(_KEY.format(session=session)) if session else None
        state = json.loads(kept) if kept else None
        if state is None or state["ref"] != ref or "loop" not in state:
            # A new chat, one gone quiet for an hour, a session of another agent, or one an
            # earlier release kept without what our loop runs it on.
            session, state = uuid4().hex, await self._begin(ref)
        messages = state["messages"]
        messages.append({"role": "user", "content": message[:4000]})
        turn = await self._turn(ref, state, messages)
        await redis.set(
            _KEY.format(session=session),
            json.dumps({**state, "messages": _recent(messages)}, ensure_ascii=False),
            ex=_TTL_S,
        )
        return TestChatTurn(
            session=str(session),
            reply=turn.said,
            tools=tuple(tool.name for tool in turn.tools),
            failed_part_way=not (turn.said or turn.stayed_quiet),
            stayed_quiet=turn.stayed_quiet,
            tool_results=turn.tools,
            mode="call",
        )

    async def _turn(
        self,
        ref: str,
        state: dict[str, Any],
        messages: list[dict[str, Any]],
        *,
        spent: list[ChatOutcome] | None = None,
    ) -> Answered:
        """The agent's turn after the last line of `messages`, which it adds its own lines to.
        `spent` is given every answer the model gives as it comes, so a turn that fails part way
        still says what it cost."""
        tools, model = state["tools"], state["model"]
        loop = _OnOurLoop.model_validate(state["loop"]) if state["loop"] else None
        used: list[TestChatTool] = []
        said: list[str] = []
        refused = False
        written: list[str] = []
        outcomes: list[ChatOutcome] = []
        reply, quiet = "", False
        for round_no in range(_MAX_TOOL_ROUNDS + 1):
            spoken = _Reply(loop, messages) if loop is not None else None
            if spoken is not None and spoken.line:
                said.append(spoken.line)
                messages.append({"role": "assistant", "content": spoken.line})
                if spoken.ends:
                    used.append(TestChatTool(name=END_CALL, status="ending"))
                break
            note = spoken.note if spoken is not None else None
            offered = tools if round_no < _MAX_TOOL_ROUNDS else []
            outcome = await self._ask(
                messages, offered, model=model, loop=loop, told=note.text if note else None
            )
            outcomes.append(outcome)
            if spent is not None:
                spent.append(outcome)
            reply = outcome.content.strip()
            written += [reply] if reply else []
            if spoken is not None:

                async def ask_again(why: str) -> ChatOutcome:
                    again = await self._ask(messages, [], model=model, loop=loop, told=why)
                    outcomes.append(again)
                    if spent is not None:
                        spent.append(again)
                    return again

                reply = await spoken.said(outcome, ask_again, may_refuse=not refused)
                quiet = spoken.stayed_quiet
            said += [reply] if reply else []
            if not outcome.tool_calls:
                if not quiet:
                    messages.append({"role": "assistant", "content": reply})
                break
            messages.append(
                {
                    "role": "assistant",
                    "content": reply or None,
                    "tool_calls": [replayed(c) for c in outcome.tool_calls],
                }
            )
            over = False
            stays = spoken is not None and spoken.refused
            refused = refused or stays
            for call in outcome.tool_calls:
                if call.name == END_CALL and stays:
                    # Not among the actions used: the line was not closed.
                    say = {"status": "not_ended", "say": END_CALL_TOO_SOON}
                    messages.append(
                        {"role": "tool", "tool_call_id": call.id, "content": json.dumps(say)}
                    )
                    continue
                if call.name == END_CALL:
                    over = bool(reply)
                    say = _ENDING if over else {**_ENDING, "say": END_CALL_NO_GOODBYE}
                    answer, tool = json.dumps(say), TestChatTool(name=END_CALL, status="ending")
                else:
                    answer, tool = await self._answer(ref, call, chat=str(state.get("chat") or ""))
                used.append(tool)
                messages.append({"role": "tool", "tool_call_id": call.id, "content": answer})
            if over:
                break
        return Answered(
            # On a call everything said before and after an action is one turn of the agent's.
            said=" ".join(said) if loop is not None else reply,
            written=" ".join(written),
            tools=tuple(used),
            outcomes=tuple(outcomes),
            model=model,
            stayed_quiet=quiet and not said,
        )

    async def begin(self, ref: EngineAgentRef) -> dict[str, Any]:
        """The state `answer_at` runs on: the agent as its calls have it, read once."""
        return await self._begin(ref)

    async def answer_at(
        self,
        ref: EngineAgentRef,
        state: Mapping[str, Any],
        *,
        prompt: str,
        lines: Sequence[Spoken],
        spent: list[ChatOutcome] | None = None,
    ) -> Answered:
        """The agent's next turn after `lines`, on `prompt` in place of its instructions. Nothing
        is kept, so one moment can be answered again and again (`workers/repair_replay`).
        `spent`: as in `_turn`."""
        messages: list[dict[str, Any]] = [{"role": "system", "content": prompt}]
        for line in lines:
            role = "user" if line.speaker == "caller" else "assistant"
            messages.append({"role": role, "content": line.text})
        return await self._turn(ref, dict(state), messages, spent=spent)


def _recent(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The prompt and the last lines, cut only where a person speaks: a tool's answer without
    the request it answers is refused by the model."""
    if len(messages) <= _MAX_MESSAGES:
        return messages
    tail = messages[-(_MAX_MESSAGES - 1) :]
    start = next((i for i, m in enumerate(tail) if m["role"] == "user"), 0)
    return [messages[0], *tail[start:]]


def chat_engine(
    engine: VoiceEngine | None = None, *, searches_paid_by: Payer | None = None
) -> OwnStackChat | None:
    """What an agent on `engine` (the one in use by default) is tried on by typing: our own
    model where the agent runs on it, None on an engine that runs no call (the fake). Its
    knowledge searches are the client's, as on a call, unless `searches_paid_by` pays."""
    held = engine or get_engine()
    if held.name not in OWN_KEY_ENGINES:
        return None
    return OwnStackChat(held, searches_paid_by=searches_paid_by)


__all__ = ["OWN_KNOWLEDGE_TOOL", "Answered", "OwnStackChat", "chat_engine"]
