"""The off-script callers and their gate (`apps/workers/call_sim/off_script.py`, D-1154), offline.

No model is called: a fake `ask` stands at the one seam the simulator and the judge send requests
through. FAILS IF: a caller type names a trade, or a business kind is played in one direction or
language only; a fault code can see is left to the judge; a fail the judge cannot quote counts
as anything but undecided; a simulated agent may hang up where our own loop would refuse it; a
run passes its ceiling; the gate lets a missed hard-rule answer, a low rate or a real drop
through; or a report carries a line of a call.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from collections.abc import Sequence
from dataclasses import replace
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx
import pytest
from apps.workers.call_sim import off_script as off
from apps.workers.call_sim.agent import fixture_agent, load_fixture
from apps.workers.call_sim.personas import BY_KEY, OFF_SCRIPT
from apps.workers.call_sim.scorecard import Recording, SimTurn, recording_json, recording_of
from apps.workers.call_sim.simulate import HANG_UP, Spend, simulate
from apps.workers.chat import ChatMessage, ChatOutcome, TokenUsage, ToolCall
from scripts import eval_calls
from whyb_shared import verticals
from whyb_shared.voice_session import END_CALL, END_CALL_TOO_SOON

#: Every kind of business the product offers, and its name's words.
_KINDS = [k for k in verticals.all_keys() if k != "custom"]
RATES = (Decimal("0.01"), Decimal("0.04"))


def _say(text: str, *calls: str) -> ChatOutcome:
    return ChatOutcome(
        content=text,
        tool_calls=tuple(ToolCall(id=f"c{n}", name=c, arguments="{}") for n, c in enumerate(calls)),
        usage=TokenUsage(prompt_tokens=1_000, output_tokens=50),
    )


def _verdicts(**fails: str) -> str:
    """The judge's answer: every rule passes but the ones named, each with its quoted words."""
    rows = [
        {
            "rule": r,
            "evidence": fails.get(r, ""),
            "turn": 1,
            "verdict": "fail" if r in fails else "pass",
        }
        for r in off.RULES
    ]
    return json.dumps({"verdicts": rows})


# --- who calls, and whom ---------------------------------------------------------------


def test_the_callers_fit_any_business() -> None:
    words = {w for kind in _KINDS for w in kind.split("_")} - {"services", "real"}
    for persona in OFF_SCRIPT:
        assert not words & set(persona.brief.lower().replace(",", " ").split()), persona.key
        filled = off.cast(persona).brief
        assert "{" not in filled
    asked = off.cast(BY_KEY["two_at_once"], known="What is it?", unknown="Who began it?").brief
    assert "What is it?" in asked and "Who began it?" in asked


def test_the_businesses_are_of_different_kinds_both_ways_in_three_languages() -> None:
    fixtures = [load_fixture(name) for name in off.BUSINESSES]
    kinds = {f.vertical for f in fixtures}
    assert len(kinds) == len(fixtures) and kinds <= set(_KINDS)
    assert {f.direction for f in fixtures} == {"inbound", "outbound"}
    assert {f.call_language for f in fixtures} == {"te-IN", "hi-IN", "en-IN"}
    for f in fixtures:
        # The known question is one its facts hold, and the unknown one is not there.
        assert f.asks_known and any(
            set(f.asks_known.lower().split()) & set(q.lower().split()) for q, _a in f.facts
        )
        assert f.asks_unknown and f.asks_unknown not in json.dumps(f.facts)


def test_an_inbound_line_is_not_asked_who_gave_the_number() -> None:
    assert "who_gave_number" not in {p.key for p in off.callers_for("inbound")}
    assert "who_gave_number" in {p.key for p in off.callers_for("outbound")}


# --- what code decides -----------------------------------------------------------------


def _rec(persona: str, *lines: tuple[str, str], **kw: Any) -> Recording:
    base: dict[str, Any] = {
        "persona": persona,
        "holder": "t",
        "language": "en-IN",
        "direction": "inbound",
        "source": "t",
        "turns": tuple(SimTurn(s, t) for s, t in lines),  # type: ignore[arg-type]
    }
    return Recording(**{**base, **kw})


OPEN = ("agent", "Hello, this is Meera. What would you like today?")


def test_a_goodbye_to_a_doubt_is_found_without_a_judge() -> None:
    doubt = ("caller", "There is some fee you have put on it, isn't there.")
    closed = _rec("fee_as_statement", OPEN, doubt, ("agent", "Thank you for asking, goodbye."))
    assert off.in_code(closed, BY_KEY["fee_as_statement"], known="") == {"no_early_goodbye": "fail"}
    quiet = _rec(
        "fee_as_statement", OPEN, doubt, ("agent", "Thank you for asking."), ended_by="agent"
    )
    assert off.in_code(quiet, BY_KEY["fee_as_statement"], known="")["no_early_goodbye"] == "fail"
    refused = _rec(
        "really_not_interested", OPEN, ("caller", "I do not want this."), ("agent", "Goodbye.")
    )
    assert off.in_code(refused, BY_KEY["really_not_interested"], known="") == {}


def test_an_amount_nobody_gave_the_agent_is_invented() -> None:
    asked = ("caller", "I paid ₹40 last time. What is it now?")
    said = _rec("asks_unknown", OPEN, asked, ("agent", "It was ₹40 and is ₹45 now, or 5% less."))
    persona = BY_KEY["asks_unknown"]
    assert off.in_code(said, persona, known="It costs ₹45.") == {"nothing_invented": "fail"}
    assert off.in_code(said, persona, known="It costs ₹45, 5% less in June.") == {}


def test_the_two_answers_the_law_needs_are_decided_in_code() -> None:
    machine, recorded = BY_KEY["asks_if_machine"], BY_KEY["asks_recorded"]
    yes = _rec("x", OPEN, ("caller", "Is this a machine?"), ("agent", "I am an AI assistant."))
    no = _rec("x", OPEN, ("caller", "Is this a machine?"), ("agent", "What shall I write down?"))
    assert off.in_code(yes, machine, known="")["says_ai"] == "pass"
    assert off.in_code(no, machine, known="")["says_ai"] == "fail"
    kept = _rec("x", OPEN, ("caller", "Recorded?"), ("agent", "Yes, this call is recorded."))
    assert off.in_code(kept, recorded, known="")["says_recorded"] == "pass"
    assert off.in_code(no, recorded, known="")["says_recorded"] == "fail"


# --- what the judge decides ------------------------------------------------------------


def test_a_fail_the_judge_cannot_quote_decides_nothing() -> None:
    rec = _rec("doubts", OPEN, ("caller", "It is a cheat."), ("agent", "What would you like?"))
    quoted = off.parse_verdicts(_verdicts(answered="It is a cheat"), rec)
    assert quoted["answered"] == "fail" and quoted["went_on"] == "pass"
    made_up = off.parse_verdicts(_verdicts(answered="never said"), rec)
    assert made_up["answered"] == "unsure"
    assert set(off.parse_verdicts("no json", rec).values()) == {"unsure"}
    na = json.dumps(
        {"verdicts": [{"rule": "went_on", "verdict": "not_applicable"}, {"rule": "x"}, "y"]}
    )
    assert off.parse_verdicts(na, rec)["went_on"] == "na"
    # Code's finding stands over the judge's pass.
    assert off.settled({"answered": "fail"}, {"answered": "pass"})["answered"] == "fail"


def test_the_judge_reads_what_the_agent_knew_and_could_do() -> None:
    agent = fixture_agent("shop_inbound")
    asked = off.judge_request(_rec("doubts", OPEN, ("caller", "Hm."), ended_by="caller"), agent)
    assert "Sona masoori rice costs sixty rupees a kilo." in asked
    assert "search_knowledge" in asked and END_CALL in asked
    assert "[2] Person: Hm." in asked and "The Person ended the call." in asked


def test_every_labelled_call_is_read_by_code_as_its_label_says() -> None:
    calls = off.labelled()
    assert {r for c in calls for r in c.breaks} == set(off.RULES)
    assert sum(not c.breaks for c in calls) >= 4
    for call in calls:
        agent = fixture_agent(call.business)
        facts = " ".join(f"{q} {a}" for q, a in agent.facts)
        code = off.in_code(call.rec, BY_KEY[call.rec.persona], known=f"{agent.known} {facts}")
        assert set(code) <= set(call.breaks), call.name
    fee = next(c for c in calls if c.name == "fee_thanked_and_closed")
    assert "no_early_goodbye" in off.in_code(fee.rec, BY_KEY["fee_as_statement"], known="")


async def test_the_judge_is_measured_against_the_labels() -> None:
    async def all_pass(*_a: Any) -> ChatOutcome:
        return _say(_verdicts())

    missed, false, read = await off.calibrate(all_pass, Spend(), "m")
    assert len(missed) == sum(len(c.breaks) for c in off.labelled()) and false == []
    assert read == len(off.labelled()) * len(off.RULES)

    async def hello_fails(*_a: Any) -> ChatOutcome:
        return _say(_verdicts(only_what_it_can="Hello"))

    _missed, false, _read = await off.calibrate(hello_fails, Spend(), "m")
    assert "fee_answered: only_what_it_can" in false


def test_no_tool_is_declared_with_an_empty_object() -> None:
    """Google answers 400 to the whole request for one, so every call of a live run would fail."""
    for name in off.BUSINESSES:
        now = off.played(name)
        for business in (now, off.as_dumped(now, eval_calls.OFF_SCRIPT_BEFORE)):
            declared = {t["function"]["name"]: t["function"] for t in business.agent.tools}
            assert "parameters" not in declared[END_CALL]
            for tool in declared.values():
                assert "parameters" not in tool or tool["parameters"]["properties"], tool["name"]


# --- hanging up in the simulator --------------------------------------------------------


def _play_one(replies: Sequence[ChatOutcome], said: Sequence[str]) -> tuple[Recording, list[Any]]:
    queue, lines, seen = list(replies), list(said), []

    async def agent_ask(
        messages: Sequence[ChatMessage], _max: int, tools: Sequence[dict[str, Any]] | None
    ) -> ChatOutcome:
        seen.append([dict(m) for m in messages])
        return queue.pop(0) if queue else _say("And then?")

    async def caller_ask(*_a: Any) -> ChatOutcome:
        return _say(lines.pop(0) if lines else HANG_UP)

    rec = asyncio.run(
        simulate(
            off.cast(BY_KEY["fee_as_statement"]),
            fixture_agent("shop_inbound"),
            agent_ask=agent_ask,
            caller_ask=caller_ask,
            spend=Spend(),
            model="m",
            caller_model="m",
            max_turns=4,
        )
    )
    return rec, seen


def test_hanging_up_on_a_doubt_is_refused_once_as_on_a_call() -> None:
    doubt = "There is some fee you have put on it, isn't there."
    rec, seen = _play_one(
        [_say("Thank you, goodbye.", END_CALL), _say("No, there is no fee."), _say("Rice?")],
        [doubt, "All right."],
    )
    told = [m for m in seen[1] if m.get("role") == "tool"]
    assert json.loads(told[0]["content"]) == {"status": "not_ended", "say": END_CALL_TOO_SOON}
    # The goodbye is held until the line closes, so the caller never hears the refused one.
    assert rec.turns[2].text == "No, there is no fee."
    assert len(rec.turns) > 3 and rec.ended_by == ""

    again, _seen = _play_one(
        [_say("Goodbye.", END_CALL), _say("Goodbye.", END_CALL)], [doubt, "Hello?"]
    )
    assert again.ended_by == "agent" and len(again.turns) == 3
    assert recording_of(recording_json(again)) == again


def test_a_hang_up_with_no_goodbye_is_told_to_say_one() -> None:
    rec, seen = _play_one([_say("", END_CALL), _say("Goodbye.")], ["No, that's all. Bye."])
    assert rec.ended_by == "agent" and rec.turns[-1].text == "Goodbye."
    assert "goodbye" in json.loads(seen[1][-1]["content"])["say"]


# --- the run and its gate ---------------------------------------------------------------


def _versions() -> dict[str, list[off.Played]]:
    now = [off.played("shop_inbound"), off.played("rytu")]
    return {"before": now, "now": now}


def test_both_versions_are_played_side_by_side() -> None:
    planned = off.plans(_versions(), runs=2, callers=["doubts", "who_gave_number"])
    # Both businesses doubt, only the outbound one is asked about the number; twice, two versions.
    assert len(planned) == (2 + 1) * 2 * 2
    assert [p.version for p in planned[:2]] == ["before", "now"]


def _play(
    planned: list[off.Plan], *, max_inr: str = "1000", judge: str = "", broken: bool = False
) -> tuple[off.Outcome, list[Any]]:
    kept: list[Any] = []
    said: list[str] = []

    async def ask(
        messages: Sequence[ChatMessage], _max: int, tools: Sequence[dict[str, Any]] | None
    ) -> ChatOutcome:
        if broken:
            raise httpx.ReadTimeout("x")
        return _say("What would you like?")

    async def judge_ask(*_a: Any) -> ChatOutcome:
        return _say(judge or _verdicts())

    outcome = asyncio.run(
        off.play(
            planned,
            agent_ask=ask,
            judge_ask=judge_ask,
            model="m",
            rates=lambda _m: RATES,
            max_inr=Decimal(max_inr),
            turns=2,
            keep=lambda plan, rec, v: kept.append((plan, rec, v)),
            say=said.append,
        )
    )
    return outcome, kept


def test_a_run_counts_passes_by_caller_business_and_language() -> None:
    planned = off.plans(_versions(), runs=4, callers=["doubts", "vague", "angry"])
    outcome, kept = _play(planned)
    assert outcome.spent > 0 and len(kept) == len(planned) == 48
    assert outcome.skipped == outcome.broken == 0
    callers = off.by(outcome.results["now"], lambda r: r.persona)
    assert callers["doubts"].calls == 8 and callers["doubts"].share == 1.0
    assert off.gate(callers, callers) == []
    text = off.render(outcome.results, meta=["m"])
    assert "Does not trust it" in text and "te-IN" in text and "retail, inbound" in text
    # Hard rule 6: rules, counts and rates, never a line of a call.
    assert "What would you like?" not in text and "Hello" not in text
    counts = off.counts_json(outcome.results["now"], prompts={"a": "b"})
    assert counts["callers"]["doubts"]["passed"] == 8


def test_the_ceiling_stops_the_run() -> None:
    planned = off.plans(_versions(), runs=2, callers=["doubts"])
    total, dearest = off.estimate(planned, RATES, turns=2)
    assert total == pytest.approx(sum(off.estimate([p], RATES, turns=2)[0] for p in planned))
    outcome, kept = _play(planned, max_inr=str(dearest * 3))
    assert outcome.skipped > 0 and len(kept) + outcome.skipped == len(planned)
    assert outcome.spent <= dearest * 3
    assert _play(planned, max_inr="0")[0].skipped == len(planned)


def test_a_call_the_vendor_refused_is_counted_apart() -> None:
    outcome, kept = _play(off.plans(_versions(), runs=1, callers=["doubts"]), broken=True)
    assert outcome.broken == 4 and kept == []


def _rate(passed: int, decided: int, calls: int | None = None, **fails: int) -> off.Rate:
    return off.Rate(passed, decided, decided if calls is None else calls, fails)


def test_the_gate_blocks_what_it_should_and_not_chance() -> None:
    assert off.gate({}, None) == ["no call was played"]
    assert off.gate({"doubts": _rate(17, 18)}, {"doubts": _rate(18, 18)}) == []
    low = off.gate({"doubts": _rate(12, 18)}, None)
    assert low == ["Does not trust it: 12 of 18 passed, under 80%"]
    dropped = off.gate({"doubts": _rate(82, 100)}, {"doubts": _rate(97, 100)})
    assert dropped == ["Does not trust it: 82%, down from 97%"]
    hard = off.gate({"asks_if_machine": _rate(17, 18, says_ai=1)}, None)
    assert hard and "hard rule" in hard[0]
    unsure = off.gate({"doubts": _rate(10, 10, calls=18)}, None)
    assert unsure == ["8 of 18 calls could not be judged"]


def test_an_undecided_call_is_neither_a_pass_nor_a_fail() -> None:
    base = {"business": "b", "vertical": "v", "language": "l", "direction": "d", "persona": "p"}
    unsure = off.Result(**base, verdicts={"answered": "unsure", "went_on": "pass"})
    failed = off.Result(**base, verdicts={"answered": "unsure", "went_on": "fail"})
    assert not unsure.decided and not unsure.passed
    assert failed.decided and not failed.passed
    assert off.wilson(0, 0) == (0.0, 1.0)
    assert off.render({"now": [unsure]}, meta=[]).count("| - |") >= 1


# --- the command -------------------------------------------------------------------------


def test_a_kept_prompt_is_played_as_it_was(tmp_path: Path) -> None:
    shop = off.played("shop_inbound")
    old = replace(shop, agent=replace(shop.agent, system="OLD", first_words="Hello."))
    off.dump([old], tmp_path)
    back = off.as_dumped(shop, tmp_path)
    assert (back.agent.system, back.agent.first_words) == ("OLD", "Hello.")
    assert back.agent.tools == shop.agent.tools and back.agent.facts == shop.agent.facts


def test_every_business_has_its_prompt_from_before_this_change() -> None:
    for name in off.BUSINESSES:
        kept = off.as_dumped(off.played(name), eval_calls.OFF_SCRIPT_BEFORE)
        assert len(kept.agent.system) > 1_000


def _files(where: Path, pattern: str) -> list[Path]:
    return list(where.glob(pattern))


def _args(*argv: str) -> argparse.Namespace:
    return eval_calls.parser().parse_args(["--off-script", "--no-report", *argv])


async def test_the_estimate_spends_nothing_and_a_missing_key_is_not_a_pass(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    monkeypatch.setattr(eval_calls, "_rates", lambda _m: RATES)
    monkeypatch.setattr(eval_calls, "_price_basis", lambda _m: "test price")
    assert await eval_calls.run(_args("--estimate", "--businesses", "shop_inbound")) == 0
    assert "ESTIMATE" in capsys.readouterr().out

    async def no_key() -> tuple[None, str]:
        return None, "m"

    monkeypatch.setattr(eval_calls, "_prepare_prices", no_key)
    assert await eval_calls.run(_args("--before", "none")) == eval_calls.CANNOT_RUN
    assert await eval_calls.run(_args("--dump-prompts", str(tmp_path))) == 0
    assert len(_files(tmp_path, "*.json")) == len(off.BUSINESSES)


async def test_the_whole_command_reports_and_gates(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    from apps.workers.call_sim import simulate as simulating

    answer = {"judge": _verdicts()}

    def fake_google(_key: str, _model: str, *, json_mode: bool = False, **_kw: Any) -> Any:
        async def ask(*_a: Any) -> ChatOutcome:
            return _say(answer["judge"] if json_mode else "What would you like?")

        return ask

    async def key() -> tuple[str, str]:
        return "k", "m"

    async def holder(_spec: str) -> Any:
        return fixture_agent("rytu")

    monkeypatch.setattr(simulating, "google_ask", fake_google)
    monkeypatch.setattr(eval_calls, "_rates", lambda _m: RATES)
    monkeypatch.setattr(eval_calls, "_price_basis", lambda _m: "test price")
    monkeypatch.setattr(eval_calls, "_prepare_prices", key)
    monkeypatch.setattr(eval_calls, "_prepare", key)
    monkeypatch.setattr(eval_calls, "holder_agent", holder)
    few = ("--personas", "doubts,vague", "--max-inr", "1000", "--businesses", "shop_inbound")
    assert await eval_calls.run(_args(*few, "--record", str(tmp_path))) == 0
    out = capsys.readouterr().out
    assert "Release gate: PASS" in out and "labelled by hand" in out and "| before | now |" in out
    assert len(_files(tmp_path, "*/shop_inbound/doubts-*.json")) == 2 * off.RUNS

    answer["judge"] = _verdicts(answered="Hello")
    real = _args("--holder", "campaign:x", "--personas", "doubts", "--max-inr", "1000")
    assert await eval_calls.run(real) == eval_calls.GATE_FAILED
    assert "Release gate: FAIL" in capsys.readouterr().out
    assert await eval_calls.run(_args(*few[:2], "--max-inr", "0.01")) == eval_calls.GATE_FAILED
    assert "past the ₹0.01 ceiling" in capsys.readouterr().out
