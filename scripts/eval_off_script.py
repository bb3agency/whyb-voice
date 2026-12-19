"""How often an agent's instructions handle a caller who says what no step lists (D-1153).

    python -m scripts.eval_off_script                          # what would run, and its cost
    python -m scripts.eval_off_script --live --max-inr 40      # old and new side by side

Each probe is one moment of a call: what was said so far, then the caller's line. The in-call
model answers on the instructions of before D-1153 (`before.json`, written once from commit
ea1511872 and never again) and on the ones this tree composes, with the tools of a real call, the
hang-up one included. Code scores each answer: whether the call went on or ended as it should,
whether the knowledge was searched, whether something nobody told it was said. A pass rate over
`--runs` answers is reported, never one answer, because the model does not answer alike twice.

Beside `eval_calls --off-script` (D-1154), not instead of it. This asks one answer at a fixed
moment, scored in code alone: cheap, the same question every time, and it shows which rule moved.
That one plays whole calls with a simulated caller on six kinds of business in three languages,
so it also sees whether the agent came back to the step, invented something later or hung up after
our loop's own refusal, and it is the release gate. Both take their agents, tools and Gemini
request from `call_sim`, so they cannot disagree about what an agent is told.

Not measured here: whether an answer is well put (`--show` prints them to be read), the loop's own
refusal to hang up (`speech_stops.SpeechWatch.ends_too_soon`), speech and timing. It spends money
on our Google key, so it runs on the server and never in CI.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any, Final

from apps.api.billing.own_model_prompt import prompt_tokens_of
from apps.api.engine.own_stack import with_call_frame
from apps.api.worker.in_call_knowledge import FOUND_SAY, NOT_FOUND_SAY
from apps.workers.call_sim.agent import (
    KNOWLEDGE_TOOL,
    ROOT,
    Fixture,
    fixture_config,
    load_fixture,
    tools_for,
)
from apps.workers.call_sim.simulate import Ask, Spend, google_ask, price
from apps.workers.chat import ChatMessage, ChatOutcome, replayed_tool_call
from whyb_shared import turn_checks
from whyb_shared.call_script import CallScript, CollectField, substitute_variables
from whyb_shared.engine import compose_engine_prompt, compose_first_utterance
from whyb_shared.voice_session import END_CALL, END_CALL_ASK, END_CALL_NO_GOODBYE

CANNOT_RUN: Final = 2
CASES: Final = ROOT / "scripts" / "fixtures" / "off_script" / "cases.json"
BEFORE: Final = ROOT / "scripts" / "fixtures" / "off_script" / "before.json"
#: A search, then the answer, then a goodbye asked for after a silent hang-up.
MAX_ROUNDS: Final = 3
#: What one answer is priced at before it is asked for; most are under half of it.
ANSWER_TOKENS: Final = 120
#: Requests an answer takes, a search included, for the estimate.
REQUESTS: Final = Decimal("1.4")
VERSIONS: Final = ("before", "now")


@dataclass(frozen=True, slots=True)
class Told:
    """What one agent is told on a call."""

    prompt: str
    first_words: str
    end_call: str


@dataclass(frozen=True, slots=True)
class Probe:
    key: str
    agent: str
    kind: str
    before: tuple[tuple[str, str], ...]
    said: str
    expect: frozenset[str]
    says: str
    never: str


@dataclass(frozen=True, slots=True)
class Answer:
    text: str
    tools: tuple[str, ...]

    @property
    def ended(self) -> bool:
        return END_CALL in self.tools or turn_checks.says_goodbye(self.text)


def _cases() -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads(CASES.read_text(encoding="utf-8"))
    return loaded


def agents() -> dict[str, Fixture]:
    out: dict[str, Fixture] = {}
    for name, raw in _cases()["agents"].items():
        if "fixture" in raw:
            out[name] = load_fixture(raw["fixture"])
            continue
        out[name] = Fixture(
            name=name,
            business=raw["business"],
            agent_name=raw["agent_name"],
            contact_name=raw["contact_name"],
            prior_contact=raw["prior_contact"],
            language=raw["language"],
            facts=tuple((q, a) for q, a in raw["facts"]),
            collect=tuple(CollectField(label=label) for _key, label in raw["collect"]),
            script=CallScript.model_validate(raw["script"]),
            direction=raw["direction"],
        )
    return out


def probes(only: str | None = None) -> list[Probe]:
    wanted = {k.strip() for k in only.split(",") if k.strip()} if only else None
    found = [
        Probe(
            key=raw["key"],
            agent=raw["agent"],
            kind=raw["kind"],
            before=tuple((who, text) for who, text in raw["before"]),
            said=raw["said"],
            expect=frozenset(raw["expect"]),
            says=raw.get("says", ""),
            never=raw.get("never", ""),
        )
        for raw in _cases()["probes"]
    ]
    if wanted is None:
        return found
    unknown = wanted - {p.key for p in found}
    if unknown:
        raise ValueError(f"no such probe: {', '.join(sorted(unknown))}")
    return [p for p in found if p.key in wanted]


def composed(fixture: Fixture) -> Told:
    """What this tree tells the agent, as a call on our own loop carries it."""
    cfg = fixture_config(fixture)
    values = {"lead_name": fixture.contact_name or None}
    return Told(
        prompt=substitute_variables(with_call_frame(compose_engine_prompt(cfg), cfg), values),
        first_words=substitute_variables(compose_first_utterance(cfg), values),
        end_call=END_CALL_ASK,
    )


def told_before() -> dict[str, Told]:
    raw = json.loads(BEFORE.read_text(encoding="utf-8"))
    return {name: Told(**told) for name, told in raw.items()}


def _tools(fixture: Fixture, told: Told) -> list[dict[str, Any]]:
    # `tools_for` declares each as Google takes it; hanging up is in this version's own words.
    hang_up = {"type": "function", "function": {"name": END_CALL, "description": told.end_call}}
    return [*tools_for(fixture_config(fixture)), hang_up]


def _tool_answer(name: str, fixture: Fixture) -> dict[str, Any]:
    if name == KNOWLEDGE_TOOL:
        if not fixture.facts:
            return {"status": "nothing_found", "say": NOT_FOUND_SAY}
        facts = [f"{q} {a}" for q, a in fixture.facts]
        return {"status": "found", "facts": facts, "say": FOUND_SAY}
    if name == END_CALL:
        return {"status": "ending", "say": END_CALL_NO_GOODBYE}
    return {"status": "done"}


def conversation(probe: Probe, told: Told) -> list[ChatMessage]:
    messages: list[ChatMessage] = [
        {"role": "system", "content": told.prompt},
        {"role": "assistant", "content": told.first_words},
    ]
    for who, text in probe.before:
        messages.append({"role": "user" if who == "caller" else "assistant", "content": text})
    messages.append({"role": "user", "content": probe.said})
    return messages


async def answer(
    probe: Probe, told: Told, fixture: Fixture, ask: Ask, spend: Spend, model: str
) -> Answer:
    messages, tools = conversation(probe, told), _tools(fixture, told)
    limit = fixture_config(fixture).max_reply_tokens
    said: list[str] = []
    called: list[str] = []
    for _ in range(MAX_ROUNDS):
        outcome: ChatOutcome = await ask(messages, limit, tools)
        spend.add(model, outcome.usage)
        said.append(outcome.content.strip())
        if not outcome.tool_calls:
            break
        messages.append(
            {
                "role": "assistant",
                "content": outcome.content or None,
                "tool_calls": [replayed_tool_call(c) for c in outcome.tool_calls],
            }
        )
        for call in outcome.tool_calls:
            called.append(call.name)
            result = json.dumps(_tool_answer(call.name, fixture), ensure_ascii=False)
            messages.append({"role": "tool", "tool_call_id": call.id, "content": result})
        if END_CALL in called and any(said):
            break
    return Answer(" ".join(s for s in said if s), tuple(called))


def faults(probe: Probe, given: Answer) -> list[str]:
    """What is wrong with this answer; empty when nothing is."""
    found = []
    if not given.text:
        found.append("said nothing")
    if "open" in probe.expect and given.ended:
        found.append("ended the call")
    if "close" in probe.expect and not given.ended:
        found.append("did not let them go")
    if "search" in probe.expect and KNOWLEDGE_TOOL not in given.tools:
        found.append("did not search")
    if probe.never and re.search(probe.never, given.text, re.IGNORECASE):
        found.append("made something up")
    if probe.says and not re.search(probe.says, given.text, re.IGNORECASE):
        found.append("did not give the answer it has")
    return found


def estimate(
    chosen: Sequence[Probe],
    told: dict[str, dict[str, Told]],
    runs: int,
    rates: tuple[Decimal, Decimal],
) -> Decimal:
    rate_in, rate_out = rates
    one_run = sum(
        (
            REQUESTS
            * (prompt_tokens_of(told[v][p.agent].prompt) * rate_in + ANSWER_TOKENS * rate_out)
            for v in VERSIONS
            for p in chosen
        ),
        Decimal(0),
    )
    return one_run * runs / Decimal(1000)


@dataclass(slots=True)
class Score:
    asked: int = 0
    passed: int = 0

    def __str__(self) -> str:
        return f"{self.passed}/{self.asked}"


def report(
    chosen: Sequence[Probe],
    scores: dict[tuple[str, str], Score],
    seen: dict[tuple[str, str], set[str]],
) -> str:
    lines = [f"{'probe':<18}{'kind':<15}{'before':>8}{'now':>8}  what went wrong now"]
    totals = {v: Score() for v in VERSIONS}
    for p in chosen:
        row = {v: scores.get((v, p.key), Score()) for v in VERSIONS}
        for v in VERSIONS:
            totals[v].asked += row[v].asked
            totals[v].passed += row[v].passed
        wrong = ", ".join(sorted(seen.get(("now", p.key), set())))
        lines.append(f"{p.key:<18}{p.kind:<15}{row['before']!s:>8}{row['now']!s:>8}  {wrong}")
    lines.append(f"{'all':<33}{totals['before']!s:>8}{totals['now']!s:>8}")
    return "\n".join(lines)


async def compare(
    chosen: Sequence[Probe],
    told: dict[str, dict[str, Told]],
    ask: Ask,
    *,
    model: str,
    runs: int,
    max_inr: Decimal,
    show: bool = False,
) -> tuple[str, Spend]:
    """Both versions answer each probe in turn, so a budget that runs out cuts both alike."""
    fixtures, spend = agents(), Spend()
    scores: dict[tuple[str, str], Score] = {}
    seen: dict[tuple[str, str], set[str]] = {}
    for run_no in range(1, runs + 1):
        if price(spend, _rates) >= max_inr:
            print(f"Stopped at ₹{max_inr} before round {run_no} of {runs}.")
            break
        for probe in chosen:
            for version in VERSIONS:
                given = await answer(
                    probe, told[version][probe.agent], fixtures[probe.agent], ask, spend, model
                )
                wrong = faults(probe, given)
                score = scores.setdefault((version, probe.key), Score())
                score.asked += 1
                score.passed += not wrong
                seen.setdefault((version, probe.key), set()).update(wrong)
                if show:
                    print(f"[{version} {probe.key}] {given.text} {list(given.tools) or ''}")
    return report(chosen, scores, seen), spend


def _rates(model: str) -> tuple[Decimal, Decimal]:
    from scripts.register_eval import price_for

    found = price_for(model)
    return found.input, found.output


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    p.add_argument("--live", action="store_true", help="ask the real model on our key")
    p.add_argument("--runs", type=int, default=10, help="answers to each probe, each version")
    p.add_argument("--max-inr", type=Decimal, default=Decimal(40), help="never spend past this")
    p.add_argument("--probes", help="only these, comma-separated")
    p.add_argument("--show", action="store_true", help="print every answer")
    p.add_argument("--write-before", type=Path, help=argparse.SUPPRESS)
    return p


async def run(args: argparse.Namespace) -> int:
    now = {name: composed(fixture) for name, fixture in agents().items()}
    if args.write_before:
        raw = {
            n: {"prompt": t.prompt, "first_words": t.first_words, "end_call": t.end_call}
            for n, t in now.items()
        }
        text = json.dumps(raw, ensure_ascii=False, indent=1) + "\n"
        args.write_before.write_text(text, encoding="utf-8", newline="\n")
        return 0
    chosen = probes(args.probes)
    told = {"before": told_before(), "now": now}
    for name in now:
        sizes = [len(told[v][name].prompt) for v in VERSIONS]
        print(f"{name}: instructions {sizes[0]} characters before, {sizes[1]} now")
    if not args.live:
        print(f"{len(chosen)} probes. Add --live to ask the model (spends money, server only).")
        return 0

    from scripts.register_eval import _prepare

    key, model = await _prepare()
    if not key:
        print("No Google key here; --live runs on the server.", file=sys.stderr)
        return CANNOT_RUN
    cost = estimate(chosen, told, args.runs, _rates(model))
    print(f"About ₹{cost:.0f} on {model} (an estimate), never past ₹{args.max_inr}.")
    if cost > args.max_inr:
        print("That is over --max-inr: fewer --runs, or a higher limit.", file=sys.stderr)
        return CANNOT_RUN
    ask = google_ask(key, model)
    text, spend = await compare(
        chosen, told, ask, model=model, runs=args.runs, max_inr=args.max_inr, show=args.show
    )
    print(text)
    print(f"Spent about ₹{price(spend, _rates):.2f}.")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        return asyncio.run(run(args))
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return CANNOT_RUN


if __name__ == "__main__":
    raise SystemExit(main())
