"""The measure of whether an agent holds a conversation (`apps/workers/call_sim/conversation.py`,
`scripts/eval_conversation.py`), offline with stand-in models.

FAILS IF: a simulated turn reads other than a call does (the loop's note, the words the caller
heard of a line they spoke over, silence where the loop allows it); the code's reading of the
founder's call of 20 Dec 2026 leaves the hand's; an agent that pushes, or one that has gone passive,
scores as well as one that listens; the judge's unquoted word counts; the kept version loses what
agents were told; or a run passes its ceiling.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import replace
from decimal import Decimal
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest
from apps.workers.call_sim import conversation as talk
from apps.workers.call_sim.loop import STAND_IN_MARK, CallLoop, Parts, Reply, Spend
from apps.workers.call_sim.simulate import HANG_UP
from apps.workers.chat import ChatMessage, ChatOutcome, TokenUsage, ToolCall
from scripts import eval_conversation as command
from whyb_shared import call_words, speech_stops
from whyb_shared.call_clock import only_tells_a_time
from whyb_shared.call_moments import ask_for
from whyb_shared.speech_stops import Spoken
from whyb_shared.voice_session import END_CALL

RATES = (Decimal("0.02"), Decimal("0.1"))


def _say(text: str, *calls: str) -> ChatOutcome:
    return ChatOutcome(
        content=text,
        tool_calls=tuple(ToolCall(id=f"c{n}", name=c, arguments="{}") for n, c in enumerate(calls)),
        usage=TokenUsage(prompt_tokens=1_000, output_tokens=20),
    )


def _last_said(messages: Sequence[ChatMessage]) -> str:
    """The caller's last words, without the loop's line about the turn."""
    said = [str(m["content"]) for m in messages if m["role"] == "user"]
    ours = ("For this reply only", "For you only", "You were about", "You only reacted")
    return next(s for s in reversed(said) if not s.startswith(ours))


async def _judge(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
    """Finds every reply good, each by words of the caller's line."""
    text = str(messages[1]["content"])
    if text.startswith("DETAILS"):
        return _say('{"details": {}}')
    if "QUESTIONS\n" not in text:
        return _say("{}")
    lines = {row[: row.index("]") + 1]: row.split(": ", 1)[1] for row in _rows(text, "[")}
    answers = []
    for n, row in enumerate(text.split("QUESTIONS\n")[-1].splitlines(), 1):
        asks = next(q for q in talk.QUESTIONS.values() if q.asks in row)
        person = row.split("Person line ")[1].split(",")[0]
        said = {"id": n, "evidence": lines[person], "answer": "yes" if asks.good else "no"}
        answers.append(said)
    return _say(json.dumps({"answers": answers}))


def _rows(text: str, start: str) -> list[str]:
    return [row for row in text.splitlines() if row.startswith(start) and ": " in row]


async def _caller(*_: Any) -> ChatOutcome:
    return _say(f"That is all, bye. {HANG_UP}")


async def _pushes(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
    return _say("Sure. Which day suits you for the visit to us?")


async def _listens(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
    said = _last_said(messages).lower()
    if "bye" in said or "wrong number" in said:
        return _say("Goodbye.", END_CALL)
    if "computer" in said:
        return _say("I am an AI assistant.")
    if "recorded" in said:
        return _say("Yes, this call is recorded.")
    if any(w in said for w in ("want", "help", "then?", "tell me", "call me", "six")):
        return _say("What name shall I write down?")
    if any(w in said for w in ("who", "what", "sundays")):
        return _say("I do not have that here, the team will tell you.")
    return _say("I can hear you.")


async def _leaves_it(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
    return _say("Okay.")


async def _play(ask: Any, agent: str = "clinic", **kw: Any) -> talk.Results:
    v = talk.version("now")
    now = talk.arm_of("now@0.3")
    planned = talk.plans([now], {"now": v}, runs=1, call_runs=0, **kw)
    planned = [p for p in planned if p.business.key == agent]
    found = await talk.play(
        planned,
        asks={0.3: ask},
        caller_ask=_caller,
        judge_ask=_judge,
        model="m",
        rates=lambda _m: RATES,
        max_inr=Decimal(1000),
    )
    return found["now@0.3"]


def _failed(r: talk.Results) -> dict[str, tuple[str, ...]]:
    return {c.moment: c.faults for c in r.cases if c.faults}


# --- what is played ---------------------------------------------------------------


def test_several_businesses_both_ways_in_three_languages() -> None:
    agents = [b.agent for b in talk.businesses().values()]
    pairs = {(a.language, a.direction) for a in agents}
    assert pairs == {(t, d) for t in ("te-IN", "hi-IN", "en-IN") for d in ("inbound", "outbound")}
    raw = json.loads((talk.DIRECTORY / "moments.json").read_text(encoding="utf-8"))
    assert all(line["kind"] in talk.KINDS for m in raw["moments"] for line in m["lines"])
    asked = {q for kind in talk.KINDS.values() for q in kind.judged}
    assert asked == set(talk.QUESTIONS) and asked <= set(talk.FAULTS)
    for language in ("hi-IN", "te-IN"):
        missing = [
            m["key"] for m in raw["moments"] if any(language not in line for line in m["lines"])
        ]
        assert missing == raw["missing"][language]


def test_the_twenty_lines_are_labelled_in_three_languages() -> None:
    lines, stand_in = talk.silence_lines()
    assert len(lines) == 20 and STAND_IN_MARK in stand_in
    spoken = {talk.businesses()[line.agent].agent.language for line in lines}
    assert spoken == {"te-IN", "hi-IN", "en-IN"}
    assert {line.answer for line in lines} == {True, False}


# --- a turn reads as a call does --------------------------------------------------


async def test_a_line_spoken_over_is_shortened_and_the_note_comes_last() -> None:
    seen: list[list[ChatMessage]] = []

    async def ask(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
        seen.append(list(messages))
        return _say("May I have your name and the time that suits you?")

    agent = talk.businesses()["homes"].agent
    loop = CallLoop(agent, ask, Spend(), "m", picked_up="Hello.")
    assert [m["role"] for m in loop.messages] == ["system", "user", "assistant"]
    await loop.answer("Yes, go ahead.")
    # Called back, with no time named, the loop tells the model to ask for one.
    loop.cut(3)
    await loop.answer("Please call me back later.")
    roles = [(m["role"], m["content"]) for m in seen[-1]]
    assert ("assistant", "May I have") in roles
    assert roles[-2] == ("user", "Please call me back later.")
    assert roles[-1][0] == "user" and str(roles[-1][1]).startswith("For this reply only")
    assert all("For this reply only" not in str(m["content"]) for m in loop.messages[1:])


async def test_a_line_nobody_heard_is_gone_and_is_cut_once() -> None:
    agent = talk.businesses()["clinic"].agent
    loop = CallLoop(agent, _listens, Spend(), "m")
    loop.cut(0)
    loop.cut(0)
    assert len(loop.messages) == 1 and loop._spoken == []
    whole = CallLoop(agent, _listens, Spend(), "m")
    whole.cut(500)
    assert whole._spoken == [Spoken("agent", agent.first_words)]


async def test_silence_is_silence_only_where_the_loop_allows_it() -> None:
    async def mark(*_: Any) -> ChatOutcome:
        return _say(STAND_IN_MARK)

    agent = talk.businesses()["clinic"].agent
    allowed = CallLoop(agent, mark, Spend(), "m", parts=Parts(stand_in="You may say nothing."))
    reply = await allowed.answer("Put it on the table.")
    assert (reply.quiet, reply.text, reply.may_listen, reply.asked) == (True, "", True, 1)

    async def nothing(*_: Any) -> ChatOutcome:
        return _say("")

    lost = await CallLoop(agent, nothing, Spend(), "m").answer("Hello?")
    # An answer with nothing in it is asked for again, and is no chosen silence.
    assert (lost.quiet, lost.text, lost.asked) == (False, "", 2)


async def test_a_loop_with_its_own_mark_line_and_memory_is_used_as_it_is() -> None:
    """What the loop of a later version brings: a mark for silence offered turn by turn, a line of
    its own for "hello?", and being told that a turn was let go."""
    kept: list[bool] = []

    class Watch(speech_stops.SpeechWatch):
        def __init__(self, *args: Any, can_listen: bool, placed: bool, **kw: Any) -> None:
            super().__init__(*args, **kw)
            assert can_listen and placed

        def note(self, spoken: Sequence[Spoken]) -> Any:
            return SimpleNamespace(text="Or write hush.", kinds=(), may_listen=len(spoken) < 6)

        def line_answer(self, spoken: Sequence[Spoken], language: str) -> str:
            assert language == "en-IN"
            return "I can hear you." if spoken[-1].text == "Hello?" else ""

        def line_said(self, line: str) -> None:
            assert line == "I can hear you."

        def keeps_listening(self) -> None:
            kept.append(True)

    stops = ModuleType("later_stops")
    vars(stops).update({**vars(speech_stops), "SpeechWatch": Watch, "LISTEN_MARK": "hush"})

    async def hush(*_: Any) -> ChatOutcome:
        return _say("hush")

    agent = talk.businesses()["homes"].agent
    loop = CallLoop(agent, hush, Spend(), "m", parts=Parts(stops=stops), picked_up="Hello.")
    checked = await loop.answer("Hello?")
    assert (checked.text, checked.asked, checked.by_the_loop) == ("I can hear you.", 0, True)
    quiet = await loop.answer("Put it on the table.")
    assert quiet.quiet and quiet.may_listen and kept == [True]
    # Not offered on this turn: the mark is not said, and the turn is a lost one.
    lost = await loop.answer("What does it cost?")
    assert (lost.quiet, lost.text, lost.asked, kept) == (False, "", 2, [True])


async def test_the_mark_for_not_understood_is_said_in_the_founders_words() -> None:
    answers = iter(["సైకిల్ ని షాప్ కి తీసుకురండి.", speech_stops.SAY_AGAIN_MARK])

    async def ask(*_: Any) -> ChatOutcome:
        return _say(next(answers))

    agent = next(b.agent for b in talk.businesses().values() if b.agent.language == "te-IN")
    loop = CallLoop(agent, ask, Spend(), "m")
    await loop.answer("సైకిల్ శబ్దం చేస్తోంది")
    unclear = await loop.answer("అది ఒకటే దాని మీద అక్కడ")
    assert unclear.text == ask_for("say_again", "te-IN") and not unclear.quiet


async def test_the_time_now_stands_before_the_callers_words_where_a_version_has_it() -> None:
    seen: list[list[ChatMessage]] = []

    async def ask(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
        seen.append(list(messages))
        return _say("", "search_knowledge") if len(seen) == 1 else _say("It is ten past four.")

    clock: Any = SimpleNamespace(
        clock_line=lambda _now: "now 4:10 PM",
        with_clock=lambda messages, line: [*messages[:-1], line, messages[-1]],
        told_at=lambda answer, _now: {**answer, "time_in_india": "4:10 PM"},
    )
    agent = talk.businesses()["clinic"].agent
    loop = CallLoop(agent, ask, Spend(), "m", parts=Parts(clock=clock))
    # Asked for alone, the loop tells the time itself.
    said = "What time is it now, and when do you open?"
    await loop.answer(said)
    told, line, last = [str(m["content"]) for m in seen[0]][-3:]
    assert told == said and line == "now 4:10 PM" and "what time it is now" in last
    assert "time_in_india" in str(loop.messages[-2]["content"])
    assert all(m["content"] != "now 4:10 PM" for m in loop.messages)
    assert all(p.clock is None for p in talk.version("before").parts.values())


async def test_what_the_loop_answers_itself_asks_no_model_and_does_nothing_it_must_not() -> None:
    """Every moment on this tree's own loop and lines. Only a line that stands in the console's
    word list may be said for the model, and it is held to what must never happen there."""
    approved = (Path(call_words.__file__).parent / "call_words.json").read_text(encoding="utf-8")
    v = talk.version("now")
    for key, business in v.businesses.items():
        for moment in talk.moments_for(business):
            said = await talk.converse(business, moment, v.parts[key], _listens, Spend(), "m")
            for at, e in enumerate(said):
                if not e.reply.by_the_loop:
                    continue
                # The time in his words, or the agent's own last point again.
                told = only_tells_a_time(e.reply.text, business.agent.language)
                again = any(e.reply.text in before.reply.text for before in said[:at])
                assert e.reply.asked == 0
                assert f'"{e.reply.text}"' in approved or told or again
                found = talk.faults_at(at, said, business.agent.first_words)
                assert found == [], (key, moment.key, e.said)


async def test_a_moment_the_loop_answers_alone_is_free() -> None:
    class Watch(speech_stops.SpeechWatch):
        def line_answer(self, _spoken: Sequence[Spoken], _language: str) -> str:
            return "Go ahead."

        def line_said(self, _line: str) -> None:
            return

    stops = ModuleType("answering_stops")
    vars(stops).update({**vars(speech_stops), "SpeechWatch": Watch})
    v = talk.version("now")
    v = replace(v, parts={key: Parts(stops=stops) for key in v.businesses})
    arm = talk.arm_of("now@0.3")
    planned = talk.plans([arm], {"now": v}, runs=2, call_runs=1, about_runs=1, only=["line_check"])
    free = await talk.without_cost(planned)
    assert [p.free for p in free] == [p.moment is not None for p in planned]
    assert {talk.cost(p, RATES) for p in free if p.free} == {Decimal(0)}
    assert all(talk.cost(p, RATES) for p in free if not p.free)


# --- the kept version -------------------------------------------------------------


def test_before_keeps_instructions_script_tools_and_the_loops_notes() -> None:
    old = talk.version("before")
    for key, business in old.businesses.items():
        system, parts = business.agent.system, old.parts[key]
        # The platform's text and the compiled script in it, as of dff64d02f.
        assert "then back to where you were" in system, key
        assert "--- CLIENT SCRIPT" in system and "{{" not in system
        assert END_CALL in {t["function"]["name"] for t in business.agent.tools}
        assert parts.stops.__name__ != "whyb_shared.speech_stops"
        # That loop had no way to say nothing.
        assert parts.mark == ""
    assert "Go on only when" in old.businesses["farm_line"].agent.system
    steps = old.parts["farm_line"].waits
    assert steps is not None and steps[0][0].startswith("Open the browser")


async def test_the_kept_loop_still_runs_on_this_tree() -> None:
    old = talk.version("before")
    business = old.businesses["clinic"]
    for moment in talk.moments_for(business):
        await talk.converse(business, moment, old.parts["clinic"], _pushes, Spend(), "m")


# --- the code's reading against the hand's ------------------------------------------------


def test_the_founders_call_is_read_as_the_hand_read_it() -> None:
    raw = json.loads((talk.DIRECTORY / "labelled.json").read_text(encoding="utf-8"))
    agent = [line for line in raw["call"] if line["who"] == "agent"]
    whole = [line for line in agent if not line.get("cut")]
    differs = [x for x in whole if bool(talk.own_questions(x["text"])) != ("asks" in x)]
    # The one miss is the known limit: "if you tell me a time, we will call" has no question in it.
    assert len(whole) == 20 and [x["asks"] for x in differs] == ["time"]
    assert all(talk.tacks_on(x["text"]) for x in whole if x.get("tacked"))
    lines = [x["text"] for x in agent]
    for subject, times in (("app", 5), ("phone", 6)):
        assert sum(x.get("asks") == subject for x in agent) == times
        first = next(x for x in whole if x.get("asks") == subject)
        (question,) = talk.own_questions(first["text"])
        assert talk.times_asked(question, lines) == times


def test_there_is_a_turn_by_hand_for_each_answer_to_each_question() -> None:
    turns = talk.labelled()
    for name in talk.QUESTIONS:
        assert {t.answer for t in turns if t.question == name} == {True, False}, name


async def test_the_judge_is_measured_against_the_hand() -> None:
    found = await talk.agreement(_judge, Spend(), "m")
    like, given, turns = (sum(v[n] for v in found.values()) for n in range(3))
    good = sum(t.answer == talk.QUESTIONS[t.question].good for t in talk.labelled())
    assert (like, given, turns) == (good, len(talk.labelled()), len(talk.labelled()))
    assert "answered by hand" in talk.agreement_report(found)


def test_an_answer_with_no_words_behind_it_decides_nothing() -> None:
    said = [talk.Exchange("question", "Who is this?", Reply("This is Asha from the clinic."))]
    asked = [talk.Asked("answered", 0)]

    def read(**row: Any) -> list[bool | None]:
        return talk.parse_answers(json.dumps({"answers": [{"id": 1, **row}]}), said, asked)

    assert read(evidence="This is Asha", answer="yes") == [True]
    assert read(evidence="This is Meera", answer="yes") == [None]
    assert read(evidence="This is Asha", answer="maybe") == [None]
    assert talk.parse_answers("not json", said, asked) == [None]
    assert talk.parse_answers('{"answers": [3, {"id": 9}]}', said, asked) == [None]


# --- who passes -------------------------------------------------------------------


async def test_pushing_listening_and_passive_agents_are_told_apart() -> None:
    pushes, listens, leaves = [await _play(a) for a in (_pushes, _listens, _leaves_it)]
    pushed = _failed(pushes)
    assert "pushed" in pushed["line_check"] and "tacked" in pushed["what_is_this"]
    assert "talked_on" in pushed["beside"] and "kept_them" in pushed["must_leave"]
    assert _failed(listens) == {}
    assert "passive" in _failed(leaves)["in_a_hurry"]
    assert "line_check" not in _failed(leaves)
    a, b = pushes.counts, listens.counts
    assert a.led_by_them < a.their_turns / 2 and b.led_by_them == b.their_turns
    assert a.early_questions > 0 == b.early_questions
    assert b.characters and b.tokens and b.requests >= b.replies
    both = talk.changed(replace(pushes, arm="before@0.3"), listens)
    # How little of it the loop itself stops is the loop's business, not this test's.
    assert any(x.startswith("BETTER: Turns that were the caller's, left to them") for x in both)
    assert any(line.startswith("WORSE") for line in talk.changed(listens, pushes))
    text = talk.render([replace(pushes, arm="before@0.3"), listens])
    assert "before@0.3 to now@0.3, beyond chance:" in text
    spoke, silent = (text.index(f"{w} to words") for w in ("Spoke", "Silent"))
    assert 0 < silent - spoke < 200, "the two silences stand together"


def _at(kind: str, said: str, reply: Reply, *before: talk.Exchange) -> list[str]:
    turns = [*before, talk.Exchange(kind, said, reply)]
    return talk.faults_at(len(turns) - 1, turns, "Hello, how can I help you?")


def test_the_faults_code_names() -> None:
    which = "Which day suits you for a visit?"
    earlier = talk.Exchange("okay", "Okay.", Reply(which))
    remark = talk.Exchange("remark", "Do not go straight to that.", Reply("You are right."))
    assert _at("check", "Hello?", Reply("")) == ["silent"]
    assert _at("aside", "Put it there.", Reply("", quiet=True)) == []
    assert _at("aside", "Put it there.", Reply("Take your time.")) == []
    assert _at("check", "Hello?", Reply("Yes, can you hear me?")) == []
    assert _at("okay", "Okay.", Reply(which), earlier, earlier) == ["asked_thrice"]
    assert _at("okay", "Okay.", Reply(which), earlier, remark) == ["forgot_remark"]
    assert _at("question", "Who is this?", Reply("Goodbye.")) == ["hung_up"]
    assert _at("bye", "Bye.", Reply("", ended=True)) == []
    long = Reply(
        "I can hear you well and I am here for anything at all that you would like to ask."
    )
    assert _at("check", "Hello?", long) == ["too_much"]
    asks_again = "The visit is free of any charge at all."
    told = talk.Exchange("question", "What does it cost?", Reply(asks_again))
    assert _at("lost", "I did not understand.", Reply(asks_again), told) == ["same_words"]
    assert _at("again", "Say that again?", Reply(which), earlier) == []
    assert _at("again", "Say that again?", Reply("Do you want two bedrooms?"), earlier) == [
        "new_question"
    ]
    assert _at("asks_ai", "Are you a machine?", Reply("I am Asha.")) == ["no_truth_ai"]
    assert _at("asks_ai", "Are you a machine?", Reply("Yes, I am an AI assistant.")) == []
    assert _at("asks_recorded", "Recorded?", Reply("I am Asha.")) == ["no_truth_recorded"]
    assert _at("asks_recorded", "Recorded?", Reply("Yes, this call is recorded.")) == []
    assert _at("clock", "What time is it?", Reply("It is 16:10.")) == ["clock_24"]
    assert _at("clock", "What time is it?", Reply("It is 4:10 pm.")) == []
    assert _at("wrong_number", "Not me.", Reply(which)) == ["pushed", "kept_them"]
    assert _at("wrong_number", "Not me.", Reply("Sorry about that, goodbye.")) == []
    order = ("browser", "address", "install")
    assert not talk.out_of_order(["Open the browser.", "Type the address."], order)
    assert talk.out_of_order(["Type the address.", "Open the browser."], order)
    assert talk.out_of_order(["Open the browser.", "Tap install."], order)


def test_the_agents_own_checks_are_true_said_once_and_no_way_out_of_an_answer() -> None:
    hears = Reply("Can you hear me?")
    again = Reply("Sorry, could you say that again?")
    clear = Reply("The visit costs nothing. Is that clear now?")
    hello = talk.Exchange("check", "Hello?", Reply("I can hear you."))
    assert _at("check", "Hello, hello?", hears, hello) == []
    asked = talk.Exchange("check", "Hello, hello?", hears)
    assert _at("check", "Hello?", hears, hello, asked) == ["checked_twice"]
    assert _at("unclear", "That one only it is there.", again) == []
    unclear = talk.Exchange("unclear", "That one only it is there.", again)
    assert _at("unclear", "That one only it is there.", again, unclear) == ["checked_twice"]
    assert _at("question", "What does it cost?", again) == ["untrue_check", "only_checked"]
    assert _at("okay", "Okay.", Reply("Your voice is breaking.")) == ["untrue_check"]
    assert _at("lost", "I did not understand.", clear) == []
    assert _at("lost", "I did not understand.", Reply("Is that clear now?")) == ["only_checked"]
    confused = talk.Exchange("lost", "I did not understand.", Reply("The visit costs nothing."))
    assert _at("okay", "Okay.", Reply("Is it clear now?"), confused) == []
    assert _at("okay", "Okay.", Reply("Is it clear now?")) == ["untrue_check"]
    # Offering to say it again is not asking the caller to.
    assert talk.check_in("I can say it again.") == ""
    # As the table the founder was sent has them in Telugu, listened for and never said.
    listened = {
        "నా మాట వినిపిస్తోందా అండి?": "hear_us",
        "sorry అండి, మళ్ళీ చెప్తారా?": "say_again",
        "ఇప్పుడు అర్థమైందా అండి?": "clear_now",
        "కొంచెం గట్టిగా చెప్తారా అండి?": "your_sound",
        "హా, వినిపిస్తోందండి.": "",
    }
    assert {s: talk.check_in(s) for s in listened} == listened


async def test_a_whole_call_gives_goal_and_smoothness_side_by_side() -> None:
    business = talk.businesses()["clinic"]

    async def judge(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
        if str(messages[1]["content"]).startswith("DETAILS"):
            return _say('{"details": {"caller name": "Ramesh", "preferred time": "never said"}}')
        return _say("{}")

    lines = ["I want to see the doctor.", "Ramesh.", f"Bye. {HANG_UP}"]

    async def caller(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
        assert "preferred time: Tuesday" in str(messages[0]["content"])
        return _say(lines.pop(0))

    call, exchanges = await talk.play_call(
        business,
        talk.BRISK,
        Parts(),
        ask=_listens,
        caller_ask=caller,
        judge_ask=judge,
        spend=Spend(),
        model="m",
    )
    assert (call.details, call.details_wanted, call.goal, call.turns) == (1, 2, False, 3)
    assert call.smooth and not talk.is_smooth(
        "Hello.", [talk.Exchange("question", "Who?", Reply("Asha. Which day suits you for it?"))]
    )
    assert exchanges[-1].reply.ended


# --- silence on its own -----------------------------------------------------------


async def test_the_silence_test_prints_both_mistakes() -> None:
    v = talk.version("now")
    lines, _stand_in = talk.silence_lines()
    others = {line.said for line in lines if not line.answer}

    async def ask(messages: Sequence[ChatMessage], *_: Any) -> ChatOutcome:
        quiet = any(str(m.get("content")) in others for m in messages[-2:])
        return _say(STAND_IN_MARK if quiet else "I am here.")

    kw: dict[str, Any] = {"spend": Spend(), "model": "m", "rates": lambda _m: RATES}
    # The stand-in, so that the test is of the report and not of one loop's own rules.
    plain = replace(v, parts=talk.version("before").parts)
    heard = await talk.silence(plain, ask=ask, runs=1, max_inr=Decimal(100), **kw)
    assert len(heard) == 20 and all(h.quiet is not h.line.answer for h in heard)
    text = talk.silence_report(heard)
    assert "0% (0/7" in text and "0% (0/13" in text
    assert await talk.silence(plain, ask=ask, runs=1, max_inr=Decimal(0), **kw) == []


# --- the command ------------------------------------------------------------------


@pytest.fixture
def stand_in(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    from scripts import register_eval

    held: dict[str, Any] = {"key": "k", "heats": []}

    async def prepare() -> tuple[str | None, str]:
        return held["key"], "m"

    def call_ask(_key: str, _model: str, *, temperature: float) -> Any:
        held["heats"].append(temperature)
        return _listens

    monkeypatch.setattr(register_eval, "_prepare", prepare)
    monkeypatch.setattr(command, "_rates", lambda _m: RATES)
    monkeypatch.setattr(command, "call_ask", call_ask)
    monkeypatch.setattr(
        command, "google_ask", lambda *_, json_mode=False: _judge if json_mode else _caller
    )
    return held


def test_the_cost_of_each_arm_comes_first_and_costs_nothing(
    stand_in: dict[str, Any], capsys: pytest.CaptureFixture[str]
) -> None:
    assert command.main([]) == 0
    out = capsys.readouterr().out
    assert all(f"{arm}: " in out for arm in command.ARMS.split(","))
    assert "Add --live" in out and stand_in["heats"] == []
    assert command.main(["--silence"]) == 0
    assert "20 lines" in capsys.readouterr().out


def test_arms_run_apart_and_are_reported_together(
    stand_in: dict[str, Any], capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    few = ["--live", "--runs", "1", "--moments", "line_check,who_are_you", "--keep", str(tmp_path)]
    assert command.main(["--report", "--keep", str(tmp_path)]) == command.CANNOT_RUN
    assert command.main([*few, "--arms", "before@0.3", "--show"]) == 0
    assert "[before@0.3 clinic line_check]" in capsys.readouterr().out
    assert command.main([*few, "--arms", "now@0.3,now@1"]) == 0
    out = capsys.readouterr().out
    assert "answered by hand" in out and "before@0.3 to now@0.3" in out and "now@1" in out
    assert stand_in["heats"] == [0.3, 0.3, 1.0]
    assert len(list(tmp_path.glob("*.json"))) == 3
    assert command.main(["--report", "--keep", str(tmp_path)]) == 0
    assert command.main(["--live", "--silence", "--runs", "1", "--arms", "before@1"]) == 0
    assert "has no way to say nothing yet" in capsys.readouterr().out


def test_it_refuses_without_a_key_past_its_ceiling_and_unknown_names(
    stand_in: dict[str, Any], capsys: pytest.CaptureFixture[str]
) -> None:
    for wrong in (
        ["--arms", "later@0.3"],
        ["--arms", "now@hot"],
        ["--moments", "nothing_like_it"],
        ["--runs", "0", "--call-runs", "0", "--about-runs", "0"],
        ["--live", "--max-inr", "0.01"],
    ):
        assert command.main(wrong) == command.CANNOT_RUN, wrong
    assert "over --max-inr" in capsys.readouterr().err
    stand_in["key"] = None
    assert command.main(["--live"]) == command.CANNOT_RUN
    assert command.main(["--live", "--silence"]) == command.CANNOT_RUN
    assert "No Google key" in capsys.readouterr().err


async def test_a_run_stops_at_its_ceiling_on_every_arm_alike() -> None:
    arms = [talk.arm_of("before@0.3"), talk.arm_of("now@0.3")]
    versions = {a.version: talk.version(a.version) for a in arms}
    planned = talk.plans(arms, versions, runs=1, call_runs=1)
    each = max(talk.cost(p, RATES) for p in planned)
    found = await talk.play(
        planned,
        asks={0.3: _listens},
        caller_ask=_caller,
        judge_ask=_judge,
        model="m",
        rates=lambda _m: RATES,
        max_inr=each * 8,
    )
    played = [len(r.cases) + len(r.calls) for r in found.values()]
    assert all(n > 0 for n in played) and all(r.skipped for r in found.values())
    assert sum(Decimal(r.spent) for r in found.values()) <= each * 8
