"""A step that is talked about and a step that is done in order (D-1165).

The founder's call of 20 Dec 2026: "which phone do you have?" was a gate the call could not pass, so
it was asked again over "hello?", talk with somebody beside the caller and "who are you?". The gate
is now for steps the person does. What the earlier calls fixed (a tap left before it was done, the
business's own questions never asked) must stay."""

from __future__ import annotations

import pytest
from apps.api.agents import script_checks, speech_heal
from apps.api.agents.call_mistakes import LESSONS, mistakes_in, step_mistakes
from apps.api.agents.call_rules import CALL_RULES, SCRIPT_FLOW_RULE
from apps.api.agents.repair_map import REPAIRS, SUPERSEDED, pushes, ready_rules, rule_allowed
from apps.api.agents.script_lint import LintContext
from apps.api.agents.starters import CATALOGUE
from apps.workers import step_progress as judge
from apps.workers.repair_replay import WRITE_ASK
from apps.workers.step_writer import STEP_INSTRUCTION
from whyb_shared.call_script import (
    ORDERED_OUTCOMES_LEAD,
    OUTCOMES_LEAD,
    PROCEDURE_HEADER,
    STEP_EXAMPLES_LEAD,
    STOPPED_EARLY_RULE,
    TALK_OUTCOMES_LEAD,
    CallScript,
    CollectField,
    ConversationStage,
    ProcedureStep,
    StageBranch,
    StepExamples,
    StepOutcome,
    compile_call_script,
    in_order,
    native_steps,
    ordered_steps,
)
from whyb_shared.engine import CALLER_LEADS_MARKER
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionSchemaSpec


def _stage(instruction: str, **more: object) -> ConversationStage:
    return ConversationStage.model_validate(
        {"id": "a", "name": "A", "instruction": instruction, **more}
    )


def _script(**more: object) -> CallScript:
    turns = StepExamples(turns=["Which phone is it?", "What phone?"], confused="C", stuck="Stuck.")
    return CallScript.model_validate(
        {
            "schema_version": 2,
            "goal": "The app is on their phone.",
            "stages": [
                _stage(
                    "Ask which phone they have.", step=1, collect=["Phone", "Village"]
                ).model_copy(update={"id": "ask", "name": "Phone", "examples": {"en-IN": turns}}),
                _stage(
                    "Put the app on their phone.",
                    step=2,
                    procedure=[ProcedureStep(action="Open the browser", wait_for="It is open")],
                ).model_copy(update={"id": "do", "name": "Install", "examples": {"en-IN": turns}}),
                _stage("Thank them and say goodbye.", step=3).model_copy(
                    update={"id": "close", "name": "Close"}
                ),
            ],
            "step_outcomes": [
                StepOutcome(step=1, outcome="The person says which phone they have."),
                StepOutcome(step=2, outcome="The person sees the app."),
                StepOutcome(step=3, outcome="The person has been thanked."),
            ],
            **more,
        }
    )


def _line(body: str, name: str) -> str:
    return next(line for line in body.splitlines() if line.partition(". ")[2].startswith(name))


@pytest.mark.parametrize(
    "instruction",
    [
        "Ask whether they use the app or need to install it, and which phone they have.",
        "Hear why they called and answer it from your facts.",
        "Search your knowledge and answer what they asked.",
        "Ask them to say which day suits them.",
        "Find out if they installed the app.",
        "Remind them of the appointment and ask if they will come.",
        "Offer two times to choose from and agree one.",
    ],
)
def test_a_step_that_only_asks_or_tells_is_talk(instruction: str) -> None:
    assert not in_order(_stage(instruction))


@pytest.mark.parametrize(
    "stage",
    [
        _stage("Restart it.", procedure=[ProcedureStep(action="Switch it off")]),
        # Written before action lists: the order must not be lost.
        _stage("Guide them to install the app from the browser."),
        _stage("Open the browser and tap Install."),
        _stage("Ask them to open the app and tap Save."),
        _stage("Ask which phone they have, then help them install the app."),
        _stage("Walk the caller through restarting the pump."),
        # Nothing says who does it: the gate stays.
        _stage("The app goes on from the browser."),
        _stage("Check the icon is on the home screen."),
        _stage("Read it out.", step=1, mode="say", scripts={"en-IN": "As written."}),
    ],
)
def test_a_step_the_person_does_keeps_its_order(stage: ConversationStage) -> None:
    assert in_order(stage)


def test_a_reason_that_names_a_device_is_no_gate_beside_listed_actions() -> None:
    why = _stage("Learn which phone it is. The install differs by phone.")
    assert in_order(why) and not in_order(why, lists_actions=True)
    assert in_order(_stage("Help them install the app."), lists_actions=True)


def test_no_ready_made_step_is_a_gate() -> None:
    """They are answering, calling and booking: talk, in every trade and job."""
    for starter in CATALOGUE.values():
        assert not [s.name for s in starter.sections() if in_order(s)]


def test_each_kind_of_step_compiles_in_its_own_words() -> None:
    body = compile_call_script(_script())
    ask, do, close = (_line(body, name) for name in ("Phone", "Install", "Close"))
    assert "Settled when: The person says which phone they have." in ask
    assert "Listen for: Phone, Village." in ask
    assert "Go on only when" not in ask and "Have in hand" not in ask and "per turn" not in ask
    assert "Go on only when: The person sees the app." in do
    assert "Done when: It is open." in do
    # Being thanked is nothing to get from them before they may go.
    assert "Settled when" not in close and "Go on only when" not in close
    assert f"{TALK_OUTCOMES_LEAD} {ORDERED_OUTCOMES_LEAD}" in body
    assert OUTCOMES_LEAD not in body
    # The engine's own steps say the same.
    first, second, _ = native_steps(_script())
    assert "Settled when" in first.detail and "Go on only when" in second.detail


def test_a_talking_step_does_not_offer_its_question_over_again() -> None:
    body = compile_call_script(_script())
    blocks = body[body.index(PROCEDURE_HEADER) :]
    talk, do = blocks[blocks.index("Phone:\n") :].split("Install:\n")
    assert "if stuck" not in talk and "if stuck" in do
    # `engine._how_to_speak` finds the lead, so it stays whole.
    assert STEP_EXAMPLES_LEAD in body


def test_a_script_with_no_ordered_step_reads_no_gate() -> None:
    script = _script()
    talk = script.model_copy(update={"stages": [script.stages[0], script.stages[2]]})
    body = compile_call_script(talk)
    assert TALK_OUTCOMES_LEAD in body
    for gate in ("Go on only when", STOPPED_EARLY_RULE, TALK_OUTCOMES_LEAD + " " + "It"):
        assert gate not in body
    assert ordered_steps(talk) == frozenset()


def test_a_strict_script_is_all_in_order_as_before() -> None:
    script = _script(adherence="strict")
    body = compile_call_script(script)
    assert OUTCOMES_LEAD in body and TALK_OUTCOMES_LEAD not in body
    assert body.count("Go on only when: ") == 3
    assert "Have in hand first: Phone, Village." in body
    assert ordered_steps(script) == frozenset({1, 2, 3})


def test_the_business_still_has_its_own_questions_asked() -> None:
    """D-969: "when it fits" read as optional, and they were never asked."""
    body = compile_call_script(_script(), collect=[CollectField("Village", required=True)])
    assert "[WHAT TO COLLECT] Ask these.\n- Village — needed" in body


# --- the judges -------------------------------------------------------------------------------


def _left(step: int, ordered: frozenset[int]) -> dict[str, int]:
    turns = [
        TranscriptTurn(call_id="c", idx=n, speaker="agent" if n % 2 else "caller", text="words")
        for n in range(1, 6)
    ]
    raw = {
        "steps": [
            {"step": step, "state": "not_reached", "caller_turn": -1, "quote": ""}
            | {"moved_on_turn": 3}
        ]
    }
    progress = judge.checked(
        raw,
        names={1: "Phone", 2: "Install", 3: "Close"},
        lines=judge.redacted_lines(turns),
        spec=ExtractionSchemaSpec(fields=[]),
        ordered=ordered,
    )
    return step_mistakes(progress, turns)


def test_only_leaving_an_ordered_step_is_a_mistake() -> None:
    ordered = ordered_steps(_script())
    assert ordered == frozenset({2})
    assert _left(1, ordered) == {}
    assert _left(2, ordered) == {"moved_on_unconfirmed": 3}


def test_no_repair_puts_a_gate_back_on_a_talking_step() -> None:
    """The script check asks a way out only of a step done in order, so the healer is given
    nothing to write into a talking one."""
    found = script_checks.run(_script(), LintContext(), ids=("moved_on_unconfirmed",))
    assert [f.path for f in found] == ["stages.1.instruction"]
    way_out = _script()
    way_out.stages[1].branches = [StageBranch(when="They cannot now", target="call_back")]
    assert not script_checks.run(way_out, LintContext(), ids=("moved_on_unconfirmed",))


def test_no_lesson_and_no_rule_teaches_an_agent_to_push() -> None:
    for kind, lesson in LESSONS.items():
        assert not pushes(lesson.instead), kind
    for kind in REPAIRS:
        for rule in ready_rules(kind):
            assert rule_allowed(rule) and not pushes(rule) and rule not in SUPERSEDED, kind
    for rule in ready_rules("moved_on_unconfirmed"):
        assert "step by step" in rule or "walk-through" in rule


@pytest.mark.parametrize(
    "rule",
    [
        "If they do not answer, ask the question again.",
        "Answer them, then go back to your question.",
        "End every reply with a question.",
        "Stay with the question until they answer.",
    ],
)
def test_a_written_rule_that_pushes_is_refused(rule: str) -> None:
    assert pushes(rule)
    assert "The caller leads" in WRITE_ASK


def test_a_rule_we_no_longer_stand_by_leaves_the_calls_at_once() -> None:
    kept = ready_rules("too_long")[0]
    stale = "End each reply with one question or one step, unless they are closing the call."
    assert stale in SUPERSEDED
    assert speech_heal.compose([stale, kept]) == speech_heal.compose([kept])
    assert speech_heal.compose([stale]) == ""


# --- the writer -------------------------------------------------------------------------------


def test_every_reader_is_told_the_caller_leads() -> None:
    rule = next(r for r in CALL_RULES if r.key == "follows_caller")
    assert rule.judge and rule.writer and rule.expect
    assert rule.prompt_marker == CALLER_LEADS_MARKER, "found by it in an agent's instructions"
    assert "left when they pass over it" in SCRIPT_FLOW_RULE
    assert "none is left over" not in SCRIPT_FLOW_RULE


def test_a_talking_steps_turns_are_three_moments_not_three_wordings() -> None:
    assert "three moments, each ending on this step's one short question" in STEP_INSTRUCTION
    assert "empty in a step that only talks" in STEP_INSTRUCTION
    # A step with actions is written as before.
    assert "every turn gives the first action only and asks nothing" in STEP_INSTRUCTION


# --- one question over a whole call --------------------------------------------------------


def _call(*lines: tuple[str, str]) -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id="c", idx=n, speaker=who, text=said)  # type: ignore[arg-type]
        for n, (who, said) in enumerate(lines, 1)
    ]


def test_a_question_put_a_third_time_over_what_they_said_is_a_mistake() -> None:
    """In new words each time, and cut off once, so no check against the last reply sees it."""
    call = _call(
        ("agent", "Hello, this is Asha from the tailor shop. How can I help you?"),
        ("caller", "Hello. Hello."),
        ("agent", "Is the phone you use an Android or an iPhone?"),
        ("caller", "This is the thing, one moment."),
        ("agent", "Is the phone you are using an Android or an iPhone?"),
        ("caller", "It should be a conversation."),
        ("agent", "So is the phone you use an iPhone or an Android?"),
    )
    assert mistakes_in(call, language="en-IN")["asked_too_often"] == 7
    assert "asked_too_often" not in mistakes_in(call[:5], language="en-IN")


def test_asking_again_when_the_caller_comes_back_to_it_is_right() -> None:
    call = _call(
        ("agent", "Hello, this is Asha. How can I help you?"),
        ("caller", "Hello."),
        ("agent", "Which day suits you for the visit?"),
        ("caller", "One moment, please."),
        ("agent", "Which day would suit you for the visit?"),
        ("caller", "About the visit, tell me again."),
        ("agent", "Which day suits you for the visit?"),
    )
    assert "asked_too_often" not in mistakes_in(call, language="en-IN")
