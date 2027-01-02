"""Trying an agent by typing is the agent callers get (`agents/own_stack_chat`): the model it
answers calls on, the actions the engine holds for it and no others, a hand-over only while
somebody would take it, today's date, and the search a call makes. Our own call loop holds the
agent; the language model is a fake."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from apps.api.agents import own_stack_chat
from apps.api.agents.company_training import with_said_names
from apps.api.core.settings import get_settings
from apps.api.engine import on_engine
from apps.api.engine.in_call_actions import ActionDefinition, ActionParam
from apps.api.engine.pipecat import PipecatEngine
from apps.api.engine.pipecat_actions import PipecatActions
from apps.api.reliability.engine_actions import (
    ACTION_NAMES,
    CALLBACK,
    OPT_OUT,
    definitions,
    knowledge_definition,
)
from apps.api.worker import in_call_knowledge
from apps.workers.chat import ChatOutcome, ToolCall
from tests.own_call_loop_test import (  # noqa: F401
    SECRET,
    Place,
    _somebody_on_duty,
    carrier,
    config,
    make_place,
    place,
)
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.call_moments import ask_for, line_for, parting_line
from whyb_shared.engine import today_value
from whyb_shared.speech_stops import LISTEN_MARK, SAY_AGAIN_MARK
from whyb_shared.voice_session import END_CALL, HAND_OVER

pytestmark = [pytest.mark.rls]

BOOK = ActionDefinition(
    name="book_site_visit",
    description="Book a site visit once the caller has chosen a day.",
    url="https://api.example.test/v1/worker/engine-actions/pipecat/client/book_site_visit",
    parameters=(ActionParam("visit_date", "The day, as YYYY-MM-DD.", True),),
    client=True,
)


@pytest.fixture(autouse=True)
def _public_api(monkeypatch: pytest.MonkeyPatch) -> None:
    """An action is registered only at a public https address."""
    monkeypatch.setattr(get_settings(), "engine_actions_base_url", "https://api.example.test")


class Model:
    """The model: each answer in turn, and every request kept."""

    def __init__(self, *answers: ChatOutcome) -> None:
        self.answers = list(answers)
        self.asked: list[dict[str, Any]] = []

    async def complete(self, leg: Any, messages: Any, **kw: Any) -> ChatOutcome:
        self.asked.append(
            {
                "model": leg.wire_model,
                "messages": list(messages),
                "tools": kw.get("tools") or [],
                "max_tokens": kw["max_tokens"],
            }
        )
        return self.answers.pop(0)

    def offered(self, turn: int = 0) -> set[str]:
        return {tool["function"]["name"] for tool in self.asked[turn]["tools"]}


def _uses(name: str, **arguments: str) -> ChatOutcome:
    call = ToolCall(id="1", name=name, arguments=json.dumps(arguments))
    return ChatOutcome(content="", tool_calls=(call,))


async def _holds(ref: str, *wanted: ActionDefinition, off: str | None = None) -> None:
    actions = PipecatActions()
    for one in wanted:
        made = await actions.create(ref, one, secret=SECRET)
        await actions.update(ref, made.action_id, enabled=one.name != off)


async def _try(ref: str, model: Model, monkeypatch: pytest.MonkeyPatch, message: str) -> Any:
    monkeypatch.setattr(own_stack_chat, "complete", model.complete)
    with on_engine("pipecat"):
        chat = own_stack_chat.chat_engine(PipecatEngine())
        assert chat is not None
        return await chat.test_chat(ref, message)


async def test_it_is_offered_what_the_agent_holds_and_nothing_else(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The business's own actions were missing, so an agent that books visits said it could
    not; and a call-back was offered on an account that may not place one."""
    ours = {d.name: d for d in definitions("pipecat", place.ref)}
    await _holds(place.ref, ours[ACTION_NAMES[OPT_OUT]], BOOK)
    model = Model(_uses("book_site_visit", visit_date="2026-12-20"), ChatOutcome(content="Booked."))
    turn = await _try(place.ref, model, monkeypatch, "Book me a visit on the twentieth")
    assert model.offered() == {ACTION_NAMES[OPT_OUT], "book_site_visit", END_CALL}
    assert ACTION_NAMES[CALLBACK] not in model.offered()
    assert turn.tools == ("book_site_visit",) and turn.reply == "Booked."


async def test_an_action_switched_off_is_not_offered(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _holds(place.ref, BOOK, off="book_site_visit")
    model = Model(ChatOutcome(content="Hello."))
    await _try(place.ref, model, monkeypatch, "I need a visit")
    assert model.offered() == {END_CALL}


async def test_it_answers_on_the_agents_own_model_and_knows_today(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await make_place(engine_own_model="gemini-3.1-flash-lite")  # noqa: F811
    model = Model(ChatOutcome(content="Today."))
    await _try(place.ref, model, monkeypatch, "What day is it?")
    assert model.asked[0]["model"] == "gemini-3.1-flash-lite"
    assert today_value(datetime.now(UTC)) in model.asked[0]["messages"][0]["content"]


async def test_it_can_hand_over_only_while_somebody_would_take_the_call(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    nobody = Model(ChatOutcome(content="Nobody is free."))
    await _try(place.ref, nobody, monkeypatch, "Let me talk to a person")
    assert HAND_OVER not in nobody.offered()
    await _somebody_on_duty(place)
    somebody = Model(_uses(HAND_OVER), ChatOutcome(content="Putting you through."))
    turn = await _try(place.ref, somebody, monkeypatch, "Let me talk to a person")
    assert somebody.offered() == {HAND_OVER, END_CALL} and turn.tools == (HAND_OVER,)


async def test_its_look_up_is_the_one_a_call_makes(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[tuple[Any, str, str]] = []

    async def search(
        *, tenant_id: Any, question: str, caller_words: str, paid_by: Any
    ) -> dict[str, str]:
        assert paid_by is None, "a person trying the agent is the client's own search"
        asked.append((tenant_id, question, caller_words))
        return {"status": "found", "facts": "Parking is free.", "say": "Answer from 'facts' only."}

    monkeypatch.setattr(in_call_knowledge, "search_knowledge", search)
    wanted = knowledge_definition("pipecat", place.ref)
    await _holds(place.ref, wanted)
    model = Model(
        _uses(wanted.name, question="Is parking free?", caller_words="parking undha"),
        ChatOutcome(content="Yes."),
    )
    turn = await _try(place.ref, model, monkeypatch, "Parking?")
    assert asked == [(place.tenant, "Is parking free?", "parking undha")]
    assert "Parking is free." in model.asked[1]["messages"][-1]["content"]
    assert turn.tool_results[0].status == "found"


async def test_a_look_up_it_wrote_badly_or_for_an_agent_nobody_holds_finds_nothing(
    carrier: FakeCarrier,  # noqa: F811
) -> None:
    chat = own_stack_chat.chat_engine(PipecatEngine())
    assert chat is not None
    call = ToolCall(id="1", name="search_knowledge", arguments="not json")
    found = await chat._look_up("pipecat:nobody", call)
    assert found["status"] == "nothing_found"


# --- what a caller on our loop would hear ----------------------------------------------------

PARKING = "We have free parking behind the shop for every visitor."


async def _turns(
    place: Place,  # noqa: F811
    model: Model,
    monkeypatch: pytest.MonkeyPatch,
    *said: str,
) -> list[Any]:
    monkeypatch.setattr(own_stack_chat, "complete", model.complete)
    session, turns = None, []
    with on_engine("pipecat"):
        chat = own_stack_chat.chat_engine(PipecatEngine())
        assert chat is not None
        for line in said:
            turns.append(await chat.test_chat(place.ref, line, session=session))
            session = turns[-1].session
    return turns


async def test_a_line_the_caller_has_heard_is_not_shown_twice(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await make_place(language_primary="en-IN", max_reply_tokens=300)  # noqa: F811
    model = Model(
        ChatOutcome(content=PARKING),
        ChatOutcome(content=f"{PARKING} Shall I keep a place for you?"),
        ChatOutcome(content=PARKING),
        ChatOutcome(content="Come any time before six."),
    )
    first, second, third = await _turns(
        place, model, monkeypatch, "I will come by car", "that is nice", "okay that is nice to know"
    )
    assert first.reply == PARKING
    assert second.reply == "Shall I keep a place for you?"
    # Nothing was left of the third, so the model was asked once more, with the reason, as on a
    # call, and what it is told is not kept.
    assert third.reply == "Come any time before six."
    assert "repeats what you already said" in model.asked[3]["messages"][-1]["content"]
    assert model.asked[3]["tools"] == []
    assert {asked["max_tokens"] for asked in model.asked} == {300}


async def test_a_reply_is_made_fit_to_be_said(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = Model(ChatOutcome(content="**Call** 9876543210 (our office)."))
    turn = await _try(place.ref, model, monkeypatch, "What is the number?")
    assert "*" not in turn.reply and "(" not in turn.reply
    assert "nine eight seven six five, four three two one zero" in turn.reply


async def test_figures_and_taught_names_read_as_a_call_says_them(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The practice chat and the loop share one step (`whyb_shared.said_aloud`)."""
    cfg = with_said_names(config(uuid4(), uuid4()), [("Sri Estates", "Shree Estates")])
    place = await make_place(  # noqa: F811
        language_primary="en-IN", system_prompt=cfg.system_prompt
    )
    model = Model(ChatOutcome(content="At Sri Estates it is ₹45,00,000."))
    turn = await _try(place.ref, model, monkeypatch, "How much is it?")
    assert turn.reply == "At Shree Estates it is forty five lakhs."


async def test_it_hangs_up_after_its_goodbye(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ends = ToolCall(id="1", name=END_CALL, arguments="{}")
    model = Model(ChatOutcome(content="Thanks, bye.", tool_calls=(ends,)))
    turn = await _try(place.ref, model, monkeypatch, "That is all")
    assert (turn.reply, turn.tools) == ("Thanks, bye.", (END_CALL,))
    declared = {t["function"]["name"]: t["function"] for t in model.asked[0]["tools"]}
    assert "parameters" not in declared[END_CALL], "Google refuses an empty object"
    assert len(model.asked) == 1 and not turn.failed_part_way

    silent = Model(ChatOutcome(content="", tool_calls=(ends,)), ChatOutcome(content="Bye now."))
    turn = await _try(place.ref, silent, monkeypatch, "That is all")
    assert turn.reply == "Bye now."
    assert "Say a short goodbye now" in silent.asked[1]["messages"][-1]["content"]


async def test_it_thinks_again_before_hanging_up_on_a_worry_as_on_a_call(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """D-1153: a practice run that hung up where a call goes on was judged for what no caller
    hears."""
    ends = ToolCall(id="1", name=END_CALL, arguments="{}")
    bye = ChatOutcome(content="Thanks, bye.", tool_calls=(ends,))
    said = "People say your company delays every project"
    model = Model(bye, ChatOutcome(content="The team will share that. Which day suits you?"))
    turn = await _try(place.ref, model, monkeypatch, said)
    assert (turn.reply, turn.tools) == ("The team will share that. Which day suits you?", ())
    assert "not_ended" in model.asked[1]["messages"][-1]["content"]
    sure = Model(bye, bye)
    turn = await _try(place.ref, sure, monkeypatch, said)
    assert (turn.reply, turn.tools) == ("Thanks, bye.", (END_CALL,)), "once, then it is believed"


async def test_an_agent_that_does_not_hang_up_is_not_offered_it(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await make_place(end_call_on_finish=False)  # noqa: F811
    model = Model(ChatOutcome(content="Hello."))
    await _try(place.ref, model, monkeypatch, "I need a visit")
    assert model.offered() == set()


ASIDE = "put it on the table over there"


async def test_it_stays_quiet_where_a_call_would(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await make_place(language_primary="en-IN")  # noqa: F811
    model = Model(
        ChatOutcome(content=PARKING),
        ChatOutcome(content=LISTEN_MARK),
        ChatOutcome(content="The table is near the door."),
        ChatOutcome(content=f"{LISTEN_MARK}. We open at nine."),
    )
    first, aside, again, asked = await _turns(
        place, model, monkeypatch, "I will come by car", ASIDE, ASIDE, "when do you open"
    )
    assert LISTEN_MARK in model.asked[1]["messages"][-1]["content"], "told that it may"
    assert aside.reply == "" and aside.stayed_quiet and not aside.failed_part_way
    assert "" not in [m.get("content") for m in model.asked[2]["messages"]]
    # Not twice running, never to a question, and the mark is never shown.
    assert LISTEN_MARK not in model.asked[2]["messages"][-1]["content"]
    assert LISTEN_MARK not in model.asked[3]["messages"][-1]["content"]
    assert asked.reply == "We open at nine."
    assert not (first.stayed_quiet or again.stayed_quiet or asked.stayed_quiet)


async def test_an_answer_that_got_lost_is_not_taken_for_silence(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await make_place(language_primary="en-IN")  # noqa: F811
    model = Model(*(ChatOutcome(content="") for _ in range(3)))
    turn = await _try(place.ref, model, monkeypatch, "when do you open")
    assert turn.failed_part_way and not turn.stayed_quiet


async def test_a_question_passed_over_is_let_be_and_not_shown_as_broken_off(
    carrier: FakeCarrier,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await make_place(language_primary="en-IN")  # noqa: F811
    asks = ChatOutcome(content="Which phone do you use now?")
    model = Model(asks, asks, asks, asks, asks)
    turns = await _turns(
        place, model, monkeypatch, "my cycle makes a noise", "it is the blue one", "the light broke"
    )
    assert turns[-1].stayed_quiet and not turns[-1].failed_part_way


async def test_the_founders_own_lines_are_said_as_on_a_call(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = Model(ChatOutcome(content="సైకిల్ ని షాప్ కి తీసుకురండి."), ChatOutcome(content=SAY_AGAIN_MARK))
    first, checks, unclear = await _turns(
        place, model, monkeypatch, "సైకిల్ శబ్దం చేస్తోంది", "ఉన్నారా", "అది ఒకటే దాని మీద అక్కడ"
    )
    assert first.reply and checks.reply == line_for("there", "te-IN")
    assert len(model.asked) == 2, "no model is asked for a line of his"
    assert unclear.reply == ask_for("say_again", "te-IN")


async def test_a_goodbye_gets_his_last_words_and_ends_the_chat_as_it_ends_a_call(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = Model(ChatOutcome(content="సైకిల్ ని షాప్ కి తీసుకురండి."))
    _, last = await _turns(place, model, monkeypatch, "సైకిల్ శబ్దం చేస్తోంది", "Okay నమస్తే")
    assert (last.reply, last.tools) == (parting_line("goodbye", "te-IN"), (END_CALL,))
    assert len(model.asked) == 1


async def test_the_other_engine_says_the_model_as_it_wrote() -> None:
    assert await own_stack_chat._on_our_loop("fake", "fake_a", "Answer.") is None
