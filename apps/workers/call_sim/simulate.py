"""A simulated call: a model plays the persona, the agent model answers on our composed prompt.

The agent side runs on the in-call model (`Settings.in_call_model_default`) over our Google key,
through the transport the platform's other model calls use (`apps/workers/chat.complete`), with
the agent's reply ceiling and a call's temperature (`call_ask`), and with everything our call loop
puts round the model (`loop.CallLoop`). A tool the agent calls is answered with a simulated
result: the do-not-call action says it was recorded, the knowledge search returns the holder's
pinned facts. The caller side is the same
model told to play the persona in the call's language; silence, speech-to-text junk and a bare
"Okay." are injected on the persona's fixed turns (`personas`), and a persona that stops early is
told to stop once it has said a fixed number of things were done, so every run stops at the same
point.

After the call, the step reading is asked once of the same model with the post-call judge's own
request and evidence check (`workers/step_progress.request_text`, `checked`), so the reading a
recording carries is the one the call page would show.

Not the voice platform: no speech, no interruptions, no timing, and the step list merged as
text. Each run is capped (`MAX_CALLER_TURNS`, the
caller's and the agent's reply ceilings, `--max-inr`).
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Sequence
from dataclasses import replace
from datetime import datetime
from decimal import Decimal
from typing import Any, Final

import httpx
from whyb_shared.call_script import ordered_steps
from whyb_shared.calling_window import IST
from whyb_shared.engine import google_openai_compat_base_url
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionSchemaSpec
from whyb_shared.languages import find_language
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken

from apps.api.core.settings import get_settings
from apps.workers.call_sim.agent import AgentUnderTest
from apps.workers.call_sim.loop import Ask, CallLoop, Parts, Reply, Spend
from apps.workers.call_sim.personas import BARE_OKAY, GARBLE, SILENCE, Persona
from apps.workers.call_sim.scorecard import Recording, SimTurn, done_signal
from apps.workers.chat import (
    ChatLeg,
    ChatMessage,
    ChatOutcome,
    complete,
)

MAX_CALLER_TURNS: Final = 12
#: What a person says on picking up.
PICKED_UP: Final = "Hello."
CALLER_MAX_TOKENS: Final = 80
JUDGE_MAX_TOKENS: Final = 3_000
TIMEOUT_S: Final = 40.0
RETRIES: Final = 3
#: What the caller model says to hang up.
HANG_UP: Final = "<END>"


def google_ask(
    api_key: str, model: str, *, json_mode: bool = False, temperature: float | None = None
) -> Ask:
    """`temperature` given: asked as a call asks (`call_ask`), with no thinking before the words."""
    leg = ChatLeg(
        url=f"{google_openai_compat_base_url()}/chat/completions",
        api_key=api_key,
        wire_model=model,
        dialect="google",
    )

    async def ask(
        messages: Sequence[ChatMessage], max_tokens: int, tools: Sequence[dict[str, Any]] | None
    ) -> ChatOutcome:
        for attempt in range(RETRIES):
            try:
                return await complete(
                    leg,
                    messages,
                    timeout_s=TIMEOUT_S,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    reasoning_effort=None if temperature is None else "off",
                    tools=tools or None,
                    response_format={"type": "json_object"} if json_mode else None,
                )
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code not in (429, 500, 503) or attempt == RETRIES - 1:
                    raise
            await asyncio.sleep(2 ** (attempt + 1))
        raise RuntimeError("unreachable")

    return ask


def call_ask(api_key: str, model: str, *, temperature: float | None = None) -> Ask:
    """The agent's side, as a call asks it: the console's wording temperature unless another is
    being tried."""
    if temperature is None:
        temperature = get_settings().call_temperature_tenths / 10
    return google_ask(api_key, model, temperature=temperature)


def caller_brief(persona: Persona, agent: AgentUnderTest) -> str:
    language = find_language(agent.language)
    spoken = language.english_name if language is not None else agent.language
    who = f" Your name is {agent.contact_name}." if agent.contact_name else ""
    return (
        "You are a person on a phone call; the other side is a business's phone agent. "
        f"Speak only {spoken}, the way people talk on the phone: short, everyday words, the "
        f"way speech-to-text writes them.{who} You are this person: {persona.brief} "
        "Reply with only the words you say, one short line, no stage directions. "
        f"When the call is over for you, reply {HANG_UP}."
    )


def hangs_up_too_soon(language: str, turns: Sequence[SimTurn]) -> bool:
    """Whether hanging up after `turns` leaves a caller who has not finished, by our loop's rule."""
    watch = SpeechWatch(SpeechRules(), language=language)
    return watch.ends_too_soon([Spoken(t.speaker, t.text) for t in turns if t.text != SILENCE])


#: What the caller model is told on the turn a `stops_after` persona stops.
STOP_NOW: Final = (
    " Now stop: say in one short line that this is enough for today and you will do the rest later."
)


async def _caller_line(
    persona: Persona,
    agent: AgentUnderTest,
    turns: Sequence[SimTurn],
    ask: Ask,
    spend: Spend,
    model: str,
    *,
    stop_now: bool = False,
) -> str:
    brief = caller_brief(persona, agent) + (STOP_NOW if stop_now else "")
    messages: list[ChatMessage] = [{"role": "system", "content": brief}]
    for turn in turns:
        role = "assistant" if turn.speaker == "caller" else "user"
        messages.append({"role": role, "content": turn.text or SILENCE})
    outcome = await ask(messages, CALLER_MAX_TOKENS, None)
    spend.add(model, outcome.usage)
    return " ".join(outcome.content.split())


async def simulate(
    persona: Persona,
    agent: AgentUnderTest,
    *,
    agent_ask: Ask,
    caller_ask: Ask,
    spend: Spend,
    model: str,
    caller_model: str,
    max_turns: int = MAX_CALLER_TURNS,
    parts: Parts | None = None,
    heard: Callable[[str, Reply], None] = lambda _said, _reply: None,
) -> Recording:
    """`parts`: the loop of another version. `heard` is given each turn as it was played."""
    turns: list[SimTurn] = []
    # On a placed call the person speaks first, then the greeting.
    picked_up = PICKED_UP if agent.direction == "outbound" else ""
    if picked_up:
        turns.append(SimTurn("caller", picked_up))
    turns.append(SimTurn("agent", agent.first_words))
    loop = CallLoop(agent, agent_ask, spend, model, parts=parts, picked_up=picked_up)
    done_lines = 0
    ended_by = ""
    stopped_turn: int | None = None
    for n in range(1, max_turns + 1):
        stop_now = (
            stopped_turn is None
            and persona.stops_after is not None
            and done_lines >= persona.stops_after
        )
        if n in persona.silent_turns:
            said = SILENCE
        elif n in persona.garbled_turns:
            said = GARBLE[persona.garbled_turns.index(n) % len(GARBLE)]
        elif n in persona.okay_turns and not stop_now:
            said = BARE_OKAY
        else:
            said = await _caller_line(
                persona, agent, turns, caller_ask, spend, caller_model, stop_now=stop_now
            )
        # "Remove my number, bye <END>" is a last line, not silence: dropping its words with
        # the marker scored the remove-me caller as never taken off the list when it had
        # never been asked. The agent answers that last line, then the call ends.
        hung_up = HANG_UP in said
        said = said.replace(HANG_UP, "").strip()
        if not said:
            break
        turns.append(SimTurn("caller", said))
        if stop_now:
            stopped_turn = len(turns)
        elif done_signal(said):
            done_lines += 1
        reply = await loop.answer(said)
        heard(said, reply)
        turns.append(SimTurn("agent", reply.text, reply.tools))
        if hung_up or reply.ended:
            ended_by = "caller" if hung_up else "agent"
            break
    return Recording(
        persona=persona.key,
        holder=agent.holder,
        language=agent.language,
        direction=agent.direction,
        source=f"live: {model} (caller {caller_model}), {datetime.now(IST):%Y-%m-%d}",
        turns=tuple(turns),
        prompt_sha=agent.prompt_sha,
        contact_name=agent.contact_name,
        prior_contact=agent.prior_contact,
        stopped_turn=stopped_turn,
        ended_by=ended_by,
    )


async def read_steps(
    rec: Recording, agent: AgentUnderTest, ask: Ask, spend: Spend, model: str
) -> Recording:
    """The post-call step reading of a simulated call, by the judge's own request and checks."""
    from apps.workers import step_progress as judge

    if agent.script is None:
        return rec
    turns = [
        TranscriptTurn(call_id="call-sim", idx=n, speaker=t.speaker, text=t.text or SILENCE)
        for n, t in enumerate(rec.turns, 1)
    ]
    lines = judge.redacted_lines(turns)
    spec = ExtractionSchemaSpec(fields=[])
    messages: list[ChatMessage] = [
        {"role": "system", "content": judge.ASK + " Answer as one JSON object."},
        {"role": "user", "content": judge.request_text(agent.script, lines, spec)},
    ]
    outcome = await ask(messages, JUDGE_MAX_TOKENS, None)
    spend.add(model, outcome.usage)
    try:
        raw = json.loads(outcome.content)
    except json.JSONDecodeError:
        return rec
    if not isinstance(raw, dict):
        return rec
    progress = judge.checked(
        raw,
        names=judge.step_names(agent.script),
        lines=lines,
        spec=spec,
        scenarios=judge.step_scenarios(agent.script),
        ordered=ordered_steps(agent.script),
    )
    return replace(rec, progress=progress)


def price(spend: Spend, rates: Callable[[str], tuple[Decimal, Decimal]]) -> Decimal:
    """₹ for the run's tokens; `rates` gives (input, output) ₹ per 1,000 tokens for a model."""
    total = Decimal(0)
    for model, (tokens_in, tokens_out) in spend.by_model.items():
        rate_in, rate_out = rates(model)
        total += (Decimal(tokens_in) * rate_in + Decimal(tokens_out) * rate_out) / Decimal(1000)
    return total


__all__ = [
    "HANG_UP",
    "MAX_CALLER_TURNS",
    "STOP_NOW",
    "Ask",
    "Spend",
    "call_ask",
    "caller_brief",
    "google_ask",
    "hangs_up_too_soon",
    "price",
    "read_steps",
    "simulate",
]
