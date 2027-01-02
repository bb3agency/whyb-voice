"""The agent's side of a typed call, on what our own call loop puts round the model.

The instructions are not all the model reads on a call. The loop adds a line about this very turn
(`speech_stops.SpeechWatch.note`), stops repeats before they are heard, asks once more when
nothing is left to say, refuses a hang-up on somebody who has not finished, and shortens a line the
caller spoke over to the words they heard. All of it is here, from the same shared code, kept for
the whole call as the loop keeps it.

Not here: sound and everything timed by it (the question put again after a quiet line, "are you
there?", waiting lines), and an action's effect, which is simulated.

`Parts` is what an older version of the loop did. A comparison that gave yesterday's instructions
today's notes would measure neither version.
"""

from __future__ import annotations

import importlib
import inspect
import json
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from types import ModuleType
from typing import Any, Final

from whyb_shared import speech_stops, turn_checks, voice_session
from whyb_shared.call_moments import ask_for, will_call_us
from whyb_shared.said_aloud import Wording
from whyb_shared.turn_checks import looks_something_up, sentences
from whyb_shared.voice_session import CALLER_WILL_CALL, END_CALL

from apps.api.engine.voice_sessions import speech_rules
from apps.api.reliability.engine_actions import ACTION_NAMES, CALLBACK, OPT_OUT
from apps.api.worker.in_call_knowledge import FOUND_SAY, NOT_FOUND_SAY
from apps.workers.call_sim.agent import AgentUnderTest
from apps.workers.chat import ChatMessage, ChatOutcome, TokenUsage, replayed_tool_call

#: A turn may call tools at most this many rounds before it must speak.
MAX_TOOL_ROUNDS: Final = 2
#: What the model writes to say nothing, on a loop that has no mark of its own (`Parts.stand_in`).
STAND_IN_MARK: Final = "keep_listening"

Ask = Callable[
    [Sequence[ChatMessage], int, Sequence[dict[str, Any]] | None], Awaitable[ChatOutcome]
]


@dataclass(slots=True)
class Spend:
    """Tokens across a run, priced at the end by the caller (`eval_calls`)."""

    tokens_in: int = 0
    tokens_out: int = 0
    by_model: dict[str, list[int]] = field(default_factory=dict)
    #: Of each model's input, what it says it charged as read before. Inside `by_model`'s count.
    cached: dict[str, int] = field(default_factory=dict)

    def add(self, model: str, usage: TokenUsage | None) -> None:
        if usage is None:
            return
        row = self.by_model.setdefault(model, [0, 0])
        row[0] += usage.prompt_tokens
        row[1] += usage.output_tokens
        if usage.cached_reported:
            self.cached[model] = self.cached.get(model, 0) + usage.cached_prompt_tokens
        self.tokens_in += usage.prompt_tokens
        self.tokens_out += usage.output_tokens

    def add_kept(self, model: str, tokens: int) -> None:
        """Input paid in full outside any answer: reading what is kept for later requests, and
        keeping it (`workers/stored_prompts`)."""
        self.by_model.setdefault(model, [0, 0])[0] += tokens
        self.tokens_in += tokens


def _clock() -> ModuleType | None:
    """The line with the time now that a later loop puts before the caller's last words."""
    try:
        return importlib.import_module("whyb_shared.call_clock")
    except ModuleNotFoundError:
        return None


@dataclass(frozen=True, slots=True)
class Parts:
    """The loop's own share of what the model reads, as one version of it had."""

    stops: ModuleType = speech_stops
    too_soon: str = voice_session.END_CALL_TOO_SOON
    no_goodbye: str = voice_session.END_CALL_NO_GOODBYE
    #: (what the agent has them do, what it waits for) of the script's small steps; None reads
    #: them from the instructions.
    waits: tuple[tuple[str, str], ...] | None = None
    #: How a loop that cannot stay silent is told it may, to try the model on it alone.
    stand_in: str = ""
    #: None: the model is told the day and no time.
    clock: ModuleType | None = field(default_factory=_clock)

    @property
    def mark(self) -> str:
        """What the model writes in place of a reply; empty where every turn is answered."""
        own: str = getattr(self.stops, "LISTEN_MARK", "")
        return own or (STAND_IN_MARK if self.stand_in else "")


@dataclass(frozen=True, slots=True)
class Reply:
    #: What a caller would have heard.
    text: str
    #: What the model wrote, before the loop stopped any of it.
    written: str = ""
    tools: tuple[str, ...] = ()
    #: The agent hung up in this turn.
    ended: bool = False
    #: Nothing was said, and that was meant: not an answer that got lost.
    quiet: bool = False
    #: The model was told that it may say nothing.
    may_listen: bool = False
    #: Requests to the model, and the tokens it wrote.
    asked: int = 1
    tokens: int = 0
    #: The loop said a line of the founder's at once, and no model was asked.
    by_the_loop: bool = False


def tool_result(name: str, facts: Sequence[tuple[str, str]], *, said: str = "") -> str:
    if name == ACTION_NAMES[OPT_OUT]:
        return json.dumps({"status": "recorded", "say": "Their number is removed."})
    if name == ACTION_NAMES[CALLBACK]:
        if will_call_us(said):
            return json.dumps({"status": "not_booked", "say": CALLER_WILL_CALL})
        return json.dumps({"status": "proposed", "say": "Read the time back and ask them."})
    if "knowledge" in name or "search" in name:
        if not facts:
            return json.dumps({"status": "nothing_found", "say": NOT_FOUND_SAY})
        found = " ".join(f"{q} {a}" for q, a in facts)
        return json.dumps({"status": "found", "facts": found, "say": FOUND_SAY})
    return json.dumps({"status": "done"})


class CallLoop:
    """One call: what was said so far, and the agent's next turn."""

    def __init__(
        self,
        agent: AgentUnderTest,
        ask: Ask,
        spend: Spend,
        model: str,
        *,
        parts: Parts | None = None,
        picked_up: str = "",
    ) -> None:
        self._agent = agent
        self._ask = ask
        self._spend = spend
        self._model = model
        self._parts = parts or Parts()
        self.messages: list[ChatMessage] = [{"role": "system", "content": agent.system}]
        self._spoken: list[Any] = []
        #: Where the agent's last words stand in both lists, for a caller who speaks over them.
        self._last: tuple[int, int] | None = None
        names = [t["function"]["name"] for t in agent.tools]
        watch = self._parts.stops.SpeechWatch
        more = {"can_listen": True, "placed": agent.direction == "outbound"}
        taken = inspect.signature(watch).parameters
        self._watch = watch(
            self._rules(),
            language=agent.language,
            given=agent.system,
            can_search=any(looks_something_up(n) for n in names),
            **{k: v for k, v in more.items() if k in taken},
        )
        self._turn = 0
        self._wording = Wording(agent.language, [], [])
        if picked_up:
            self._hear(picked_up)
        self._say(agent.first_words)

    def _rules(self) -> Any:
        rules = speech_rules(self._agent.system)
        if self._parts.waits is None and self._parts.stops is speech_stops:
            return rules
        kept = self._parts.stops.SpeechRules
        held = {k: v for k, v in rules.model_dump().items() if k in kept.model_fields}
        if self._parts.waits is not None:
            held["steps_waiting"] = [{"action": a, "wait_for": w} for a, w in self._parts.waits]
        return kept.model_validate(held)

    # -- the conversation --------------------------------------------------

    def _hear(self, said: str) -> None:
        self.messages.append({"role": "user", "content": said})
        self._spoken.append(self._parts.stops.Spoken("caller", said))

    def _say(
        self,
        text: str,
        tool_calls: Sequence[dict[str, Any]] = (),
        native: Sequence[Mapping[str, Any]] = (),
    ) -> None:
        if tool_calls:
            message: dict[str, Any] = {
                "role": "assistant",
                "content": text or None,
                "tool_calls": list(tool_calls),
            }
            # Google's own address takes its calls back only as it signed them. The words stay the
            # ones the caller heard.
            if calls := [dict(part) for part in native if "functionCall" in part]:
                message["_native_parts"] = [*([{"text": text}] if text else []), *calls]
            self.messages.append(message)
        elif text:
            self.messages.append({"role": "assistant", "content": text})
        if text:
            self._spoken.append(self._parts.stops.Spoken("agent", text))
            self._last = (len(self.messages) - 1, len(self._spoken) - 1)

    def cut(self, words: int) -> None:
        """The caller spoke over the agent's last words and heard `words` of them, as
        `voice_worker.ledger` keeps it: the line is shortened, or gone if none were heard."""
        if self._last is None:
            return
        at, line = self._last
        whole = self._spoken[line].text.split()
        if len(whole) <= words:
            return
        heard = " ".join(whole[:words])
        self._last = None
        message = self.messages[at]
        opening = self._turn == 0
        if heard:
            self.messages[at] = {**message, "content": heard}
            spoken = self._parts.stops.Spoken
            # The opening carries the notices, which are never told to be let be.
            notice = {"notice": True} if opening and "notice" in spoken.__match_args__ else {}
            self._spoken[line] = spoken("agent", heard, cut=True, **notice)
            return
        del self._spoken[line]
        if message.get("tool_calls"):
            self.messages[at] = {**message, "content": None}
        else:
            del self.messages[at]

    # -- one turn --------------------------------------------------

    async def _request(self, tools: Sequence[dict[str, Any]], told: str = "") -> ChatOutcome:
        asked = [*self.messages]
        if told:
            # Last, about this reply alone, and kept nowhere.
            asked.append({"role": "user", "content": told})
        clock = self._parts.clock
        if clock is not None:
            line = {"role": "user", "content": clock.clock_line(datetime.now(UTC))}
            asked = clock.with_clock(asked, line)
        outcome = await self._ask(asked, self._agent.max_tokens, list(tools))
        self._spend.add(self._model, outcome.usage)
        return outcome

    def _offer(self, gate: Any, text: str) -> list[str]:
        lines = [line for s in sentences(text) if (line := self._wording.reply(s))]
        unasked = getattr(turn_checks, "tells_the_time", None)
        if self._parts.clock is not None and unasked is not None:
            theirs = [s.text for s in self._spoken if s.speaker == "caller"]
            lines = [line for line in lines if not unasked(line, " ".join(theirs[-3:]))]
        return [said for line in lines for said in gate.offer(line)]

    def _told(self) -> tuple[Any, str, bool]:
        """The loop's note about this turn, the line the model reads, and whether it may say
        nothing."""
        note = self._watch.note(self._spoken)
        told = note.text if note else ""
        if self._parts.stand_in:
            return note, f"{told} {self._parts.stand_in}".strip(), True
        return note, told, bool(getattr(note, "may_listen", False))

    def _not_understood(self, note: Any, words: str) -> str:
        """The founder's way to ask for what was not understood, where the model calls for it."""
        mark = getattr(self._parts.stops, "SAY_AGAIN_MARK", "")
        if not mark or mark not in words.casefold() or not getattr(note, "may_say_again", False):
            return ""
        return ask_for("say_again", self._agent.language)

    async def answer(self, said: str) -> Reply:
        """The agent's turn after the caller said `said`."""
        self._hear(said)
        self._turn += 1
        own = getattr(self._watch, "line_answer", None)
        if own is not None and (line := own(self._spoken, self._agent.language)):
            self._watch.line_said(line)
            self._say(line)
            return Reply(text=line, asked=0, by_the_loop=True)
        heard: list[str] = []
        written: list[str] = []
        tools: list[str] = []
        ended = refused = let_be = listens = may_listen = False
        asked = tokens = 0

        def count(outcome: ChatOutcome) -> str:
            nonlocal asked, tokens
            asked += 1
            tokens += outcome.usage.output_tokens if outcome.usage else 0
            words = (outcome.content or "").strip()
            if words:
                written.append(words)
            return words

        for round_no in range(MAX_TOOL_ROUNDS + 1):
            offered = self._agent.tools if round_no < MAX_TOOL_ROUNDS and not ended else ()
            note, told, may = self._told()
            may_listen = may_listen or may
            outcome = await self._request(offered, told)
            words = count(outcome)
            marked = bool(self._parts.mark) and self._parts.mark in words
            if marked and may and not outcome.tool_calls:
                listens = True
                break
            asks = self._not_understood(note, words)
            if asks and not outcome.tool_calls:
                heard.append(asks)
                self._say(asks)
                break
            if (marked or not words) and not outcome.tool_calls:
                # A turn lost to nothing sayable is asked for again, as on a call.
                outcome = await self._request(offered, told)
                words = count(outcome)
            if self._parts.mark:
                words = words.replace(self._parts.mark, "").strip()
            if note:
                self._watch.note_used(note)
            too_soon = self._watch.ends_too_soon(self._spoken)
            gate = self._watch.reply(self._spoken)
            now = self._offer(gate, words)
            names = [c.name for c in outcome.tool_calls]
            let_be = bool(getattr(gate, "let_be", False))
            if END_CALL in names and too_soon and not refused:
                gate.hang_up_refused()
            elif names:
                now += gate.tool_called()
            elif gate.needs_another or gate.only_reacted:
                again = count(await self._request((), gate.again_note()))
                second = gate.second()
                other = self._offer(second, again)
                if second.spoke:
                    gate.answered_again()
                    now, gate = [*now, *other, *second.close()], second
                else:
                    now += gate.close()
            else:
                now += gate.close()
            heard += now
            self._say(
                " ".join(now),
                [replayed_tool_call(c) for c in outcome.tool_calls],
                outcome.native_parts,
            )
            gate.over()
            if not names:
                break
            tools += names
            for call in outcome.tool_calls:
                result = tool_result(call.name, self._agent.facts, said=said)
                if self._parts.clock is not None:
                    now_told = self._parts.clock.told_at(json.loads(result), datetime.now(UTC))
                    result = json.dumps(now_told)
                if call.name == END_CALL and too_soon and not refused:
                    refused = True
                    result = json.dumps({"status": "not_ended", "say": self._parts.too_soon})
                elif call.name == END_CALL:
                    ended = True
                    result = json.dumps({"status": "ending", "say": self._parts.no_goodbye})
                self.messages.append({"role": "tool", "tool_call_id": call.id, "content": result})
                self._spoken.append(self._parts.stops.Spoken("tool", ""))
            if ended and heard:
                break
        quiet = not heard and (listens or let_be)
        keeps = getattr(self._watch, "keeps_listening", None)
        if quiet and keeps is not None:
            keeps()
        return Reply(
            text=" ".join(heard),
            written=" ".join(written),
            tools=tuple(tools),
            ended=ended,
            quiet=quiet,
            may_listen=may_listen,
            asked=asked,
            tokens=tokens,
        )


__all__ = ["STAND_IN_MARK", "Ask", "CallLoop", "Parts", "Reply", "Spend", "tool_result"]
