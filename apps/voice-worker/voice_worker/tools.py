"""What the agent can do on a call besides talk.

The business's tools are requests to our own API, described and signed by the session. Four
more belong to the line itself: hang up after a goodbye, hang up on a recorded message, put the
caller through to a person, and connect an urgent one to everybody chosen for it.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any, Final

from loguru import logger
from pipecat.adapters.llm.schemas.function_schema import FunctionSchema
from pipecat.adapters.llm.schemas.tools_schema import ToolsSchema
from pipecat.frames.frames import FunctionCallResultProperties
from pipecat.services.llm_service import FunctionCallParams
from whyb_shared.call_clock import told_at
from whyb_shared.turn_checks import looks_something_up
from whyb_shared.voice_session import (
    ARRANGE_CALL,
    CALLER_WILL_CALL,
    END_CALL,
    END_CALL_ASK,
    END_CALL_NO_GOODBYE,
    END_CALL_TOO_SOON,
    HAND_OVER,
    HAND_OVER_REASON,
    HAND_OVER_REASON_ASK,
    LOOK_UP_PUBLIC,
    LOOK_UP_PUBLIC_FIRST,
    MAX_HAND_OVER_REASON,
    URGENT_HAND_OVER,
    VOICEMAIL,
    HandOver,
    SessionTool,
    VoiceSession,
)

from voice_worker.api_client import ApiClient
from voice_worker.manners import Conductor
from voice_worker.providers import Thinking

#: Pipecat stops waiting a little after the request itself has given up (`api_client.
#: TOOL_TIMEOUT_S`), and that begins once the reply that asked for it is written (`manners.
#: REPLY_WRITTEN_S`): cut off sooner, what it did is told as cancelled.
_TOOL_LIMIT_S: Final = 10.0
#: How long "I am putting you through" may take to say.
_SAY_BEFORE_S: Final = 12.0

#: When our API did not say what to tell them.
_NOBODY: Final = (
    "Nobody could be reached and the call was not put through. Say so plainly, and offer a call "
    "back instead."
)

#: The business's own knowledge (`apps/api/engine/hosted_platform.OWN_KNOWLEDGE_TOOL`).
SEARCH_KNOWLEDGE: Final = "search_knowledge"

_QUIETLY: Final = FunctionCallResultProperties(run_llm=False)


def looks_up_only(name: str) -> bool:
    """One of our own two lookups, which change nothing. Not a business's own action, whatever it
    is called: that one may write to a system of theirs."""
    return name in (SEARCH_KNOWLEDGE, LOOK_UP_PUBLIC)


def _schema(tool: SessionTool) -> FunctionSchema:
    return FunctionSchema(
        name=tool.name,
        description=tool.description,
        properties=dict(tool.properties),
        required=list(tool.required),
    )


def offered(session: VoiceSession) -> ToolsSchema:
    """What the model may call on this call: the business's, then the line's own."""
    tools = [_schema(tool) for tool in session.tools]
    manners = session.manners
    if manners.end_when_finished:
        tools.append(
            FunctionSchema(
                name=END_CALL,
                description=END_CALL_ASK,
                properties={},
                required=[],
            )
        )
    if manners.leave_on_voicemail and session.direction == "outbound":
        tools.append(
            FunctionSchema(
                name=VOICEMAIL,
                description=(
                    "Call this at once, saying nothing, when what you hear is a recorded "
                    "message and not a person: a mailbox greeting, a request to leave a "
                    "message after the tone, or the network saying the number cannot be "
                    "reached."
                ),
                properties={},
                required=[],
            )
        )
    for name, over in (
        (HAND_OVER, session.hand_over),
        (URGENT_HAND_OVER, session.urgent_hand_over),
    ):
        if over is None:
            continue
        tools.append(
            FunctionSchema(
                name=name,
                description=over.trigger,
                properties={
                    HAND_OVER_REASON: {"type": "string", "description": HAND_OVER_REASON_ASK}
                },
                required=[],
            )
        )
    return ToolsSchema(standard_tools=list(tools))


class CallTools:
    def __init__(self, session: VoiceSession, api: ApiClient, conductor: Conductor) -> None:
        self._session = session
        self._api = api
        self._conductor = conductor
        self._by_name = {tool.name: tool for tool in session.tools}
        self._late: set[asyncio.Task[Any]] = set()

    @property
    def names(self) -> list[str]:
        return [*self._by_name, END_CALL, VOICEMAIL, HAND_OVER, URGENT_HAND_OVER]

    def schema(self) -> ToolsSchema:
        return offered(self._session)

    def register(self, model: Thinking) -> None:
        ours = {
            END_CALL: self._end_call,
            VOICEMAIL: self._voicemail,
            HAND_OVER: self._hand_over,
            URGENT_HAND_OVER: self._hand_over,
        }
        for tool in self.schema().standard_tools:
            handler = ours.get(tool.name, self._business_tool)
            limit = None if tool.name in ours else _TOOL_LIMIT_S
            model.register_function(tool.name, handler, timeout_secs=limit)

    async def _business_tool(self, params: FunctionCallParams) -> None:
        tool = self._by_name[params.function_name]
        await self._conductor.reply_written()
        if not looks_up_only(tool.name) and await self._fresh_from_a_page(params):
            return
        if tool.name == ARRANGE_CALL and self._conductor.will_call_us():
            logger.info("call_back_not_asked_for")
            await params.result_callback({"status": "not_booked", "say": CALLER_WILL_CALL})
            return
        self._conductor.tool_started()
        try:
            if tool.say_before and not self._conductor.spoke_this_turn:
                # A waiting line and not the agent's words: in the conversation it would stand after
                # the tool's answer, where the model reads it as a reply already begun.
                await self._conductor.say(tool.say_before, kind="filler")
            self._conductor.looking_up()
            request = asyncio.create_task(self._api.run_tool(tool, params.arguments))
            try:
                answer = await asyncio.shield(request)
            except asyncio.CancelledError:
                # The caller spoke while it ran. The request is already with our API and may
                # have booked something, so its answer still has to reach the model.
                self._late.add(request)
                request.add_done_callback(lambda done: self._tell_late(tool.name, done))
                raise
        finally:
            self._conductor.tool_ended()
        logger.bind(tool=tool.name, status=str(answer.get("status", ""))).info("tool_ran")
        self._answered(tool.name, answer)
        await params.result_callback(told_at(answer, datetime.now(UTC)))

    def _answered(self, name: str, answer: Mapping[str, Any]) -> None:
        """`answer` has reached the model, or is about to."""
        if name != LOOK_UP_PUBLIC:
            self._conductor.tool_answered(name, answer)
            return
        # The search company's terms bar keeping what it found, and it is nobody's record.
        self._conductor.tool_answered(name, {"status": str(answer.get("status", ""))})
        self._conductor.page_read()

    async def _fresh_from_a_page(self, params: FunctionCallParams) -> bool:
        """Refuse to act when the model has read public pages since the caller last spoke: what
        asks for this may be the page. Their own next words lift it."""
        if not self._conductor.only_a_page_spoke:
            return False
        logger.bind(tool=params.function_name).warning("refused_after_public_page")
        await params.result_callback({"status": "not_done", "say": LOOK_UP_PUBLIC_FIRST})
        return True

    def _tell_late(self, name: str, request: asyncio.Task[Mapping[str, Any]]) -> None:
        self._late.discard(request)
        if request.cancelled() or request.exception() is not None:
            return
        self._answered(name, request.result())
        # All of it: what it says to do is about what it found ("answer from 'facts' only").
        found = json.dumps(request.result(), ensure_ascii=False)
        self._conductor.note(f"The {name} tool finished after the person spoke: {found}")
        if not looks_something_up(name):
            # Something may have been booked or sent. What a search found is for the question they
            # have gone on from.
            self._conductor.told_late()

    async def _end_call(self, params: FunctionCallParams) -> None:
        await self._conductor.reply_written()
        if await self._fresh_from_a_page(params):
            return
        if self._conductor.hang_up_refused():
            await params.result_callback({"status": "not_ended", "say": END_CALL_TOO_SOON})
            return
        self._conductor.after_goodbye_hang_up()
        if self._conductor.spoke_this_turn:
            await params.result_callback({"status": "ending"}, properties=_QUIETLY)
        elif not self._conductor.may_ask_goodbye():
            await params.result_callback({"status": "ending"}, properties=_QUIETLY)
            await self._conductor.finish("agent_finished")
        else:
            await params.result_callback({"status": "ending", "say": END_CALL_NO_GOODBYE})

    async def _voicemail(self, params: FunctionCallParams) -> None:
        if await self._fresh_from_a_page(params):
            return
        await params.result_callback({"status": "ending"}, properties=_QUIETLY)
        await self._conductor.finish("voicemail")

    async def _hand_over(self, params: FunctionCallParams) -> None:
        urgent = params.function_name == URGENT_HAND_OVER
        over = self._session.urgent_hand_over if urgent else self._session.hand_over
        await self._conductor.reply_written()
        # The most a page could do here is ring a few phones, and somebody in danger must not be
        # asked to say it again.
        if not urgent and await self._fresh_from_a_page(params):
            return
        # Settled at once and carried on apart from the model: a caller who says "okay, thank
        # you" while being put through would otherwise cancel it.
        await params.result_callback({"status": "putting_through"}, properties=_QUIETLY)
        if over is None or not self._conductor.takes_turns():
            return
        # What the agent has just told an urgent caller says it already, and costs no second line.
        said = urgent and self._conductor.spoke_this_turn
        self._conductor.handing_over(True)
        reason = str(params.arguments.get(HAND_OVER_REASON) or "")[:MAX_HAND_OVER_REASON]
        task = asyncio.create_task(
            self._put_through(over, "" if said else over.say_before, reason, urgent=urgent)
        )
        self._late.add(task)
        task.add_done_callback(self._late.discard)

    async def _put_through(
        self, over: HandOver, say_before: str, reason: str, *, urgent: bool
    ) -> None:
        if say_before.strip():
            await self._conductor.say(say_before, interruptible=False)
            await asyncio.sleep(0.3)
        await self._conductor.quiet(_SAY_BEFORE_S)
        with self._conductor.asking_to_put_through():
            answer = await self._api.hand_over(
                self._session.engine_call_id, reason=reason, urgent=urgent
            )
            if answer.connecting:
                self._conductor.put_through()
                if answer.close:
                    await self._conductor.finish("handed_over")
                return
        self._conductor.handing_over(False)
        self._conductor.note(answer.say or over.nobody or _NOBODY)
        await self._conductor.ask_model()

    def stop(self) -> None:
        for task in list(self._late):
            task.cancel()


__all__ = ["CallTools", "offered"]
