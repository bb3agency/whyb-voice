"""What a script says to a question nobody has answered for it, and that it says it once.

On a call of 2 Jan 2027 a caller asked a price three times and heard three ways back to a visit,
and one who wanted a flat was never told the business had only villas. Recorded answers in Telugu,
Hindi and English, for a clinic, a school and a shop. No model is called; the Telugu and Hindi here
need native review and are never said to a caller.

FAILS IF: a line with a question behind it, a figure nobody gave, a promise the agent cannot keep or
another language's letters is kept; what the business has is said with no fact behind it; a real
answer the owner gave is heard beside "I don't have that"; or anything stored is changed for it.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest
from apps.api.agents.capability_manifest import CapabilityManifest
from apps.api.agents.linked_details import ASKED_FIRST, unhurried
from apps.api.agents.one_answer import (
    asked_again,
    honest_pairs,
    settled,
    without_answered,
    without_holding,
)
from apps.api.agents.script_lint import LintContext, own_script_line_problems
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers import honest_answers, script_writer
from apps.workers.honest_answers import HonestAsk, answers_from
from apps.workers.script_assist import ScriptBrief
from apps.workers.script_writer import with_honest
from apps.workers.step_writer import NO_CALL_BACK_NOTE, booking_notes, parsed_frame
from sqlalchemy import text
from tests.ai_rails_w3_c1_test import _tenant
from tests.writer_goal_2027_01_02_test import NAMES, PLANS, STEPS, _parts, _write
from tests.writer_standard_2027_01_02_test import GOALS, LANGUAGES
from whyb_shared.call_script import (
    QUICK_FACTS_HEADER,
    CallScript,
    ConversationStage,
    FaqEntry,
    Objection,
    ScenarioQa,
)

every_language = pytest.mark.parametrize("language", LANGUAGES)
CANNOT = CapabilityManifest(direction="outbound")
#: First answer, a second one in other words, and a question to push back with.
SAID = {
    "te-IN": (
        "fee details నా దగ్గర లేవండి, మా reception చెప్తారు.",
        "అది నాకు తెలీదండి, desk లో అడగొచ్చు.",
        "ఏ రోజు వస్తారు?",
    ),
    "hi-IN": (
        "फीस की डिटेल्स मेरे पास नहीं हैं जी, रिसेप्शन बताएगा।",
        "वो मुझे नहीं पता जी, डेस्क पर पूछ सकते हैं।",
        "कौन से दिन आएंगे?",
    ),
    "en-IN": (
        "I don't have the fee with me, our reception will say.",
        "That one I can't see, sorry, the desk knows it.",
        "Which day can you come?",
    ),
}
#: What a business has, as its file says it, and the line for a person who asks for something else.
HAS = {
    "te-IN": ("మా దగ్గర దంతాల చికిత్స మాత్రమే ఉంది", "అది మా దగ్గర లేదండి, దంతాల చికిత్స మాత్రమే ఉంది."),
    "hi-IN": ("हम सिर्फ दाँतों का इलाज करते हैं", "वो हमारे यहाँ नहीं है जी, सिर्फ दाँतों का इलाज है।"),
    "en-IN": ("We treat only teeth and gums", "We don't have that here, only teeth and gums."),
}


def _ask(language: str, **changes: Any) -> HonestAsk:
    base = HonestAsk(
        business="Maple Clinic",
        language=language,
        goal="Call patients and ask which day suits them.",
        facts=("Open daily",),
        documents=f"Our clinic. {HAS[language][0]}. Come by bus.",
        can=CANNOT,
    )
    return replace(base, **changes)


def _raw(line: str, again: str = "", **other: str) -> dict[str, Any]:
    row = {"asked": "What is the fee?", "line": line, "again": again}
    return {"gaps": [row], "other": {"has": "", "line": "", "again": "", **other}}


def _kept(raw: dict[str, Any], ask: HonestAsk) -> list[tuple[str, str]]:
    return [(o.objection, o.response) for o in answers_from(raw, ask) or ()]


@every_language
def test_a_question_nobody_answered_gets_two_honest_answers(language: str) -> None:
    line, again, push = SAID[language]
    ask = _ask(language)
    assert _kept(_raw(line, again), ask) == [
        ("What is the fee?", line),
        ("What is the fee? (asked again)", again),
    ]
    # Nothing is asked behind it, and the same answer twice is one answer.
    assert _kept(_raw(f"{line} {push}", line), ask) == [("What is the fee?", line)]
    assert _kept(_raw(push), ask) == []


@every_language
def test_an_honest_answer_holds_nothing_nobody_gave(language: str) -> None:
    line, _again, _push = SAID[language]
    ask = _ask(language)
    other = SAID["hi-IN" if language != "hi-IN" else "te-IN"][0]
    assert _kept(_raw(f"{line} 500"), ask) == []
    assert _kept(_raw(f"{line} 500"), _ask(language, facts=("Fee 500",))) != []
    if language != "en-IN":
        assert _kept(_raw("I don't have that."), ask) == []
        assert _kept(_raw(other), ask) == []
    for nothing in ({}, {"gaps": "x"}):
        assert answers_from(nothing, ask) is None
    assert _kept({"gaps": ["x", {"asked": "ఫీజు", "line": line}], "other": "x"}, ask) == []


def test_it_promises_no_call_back_the_account_cannot_keep() -> None:
    line = "I don't have that, we will call you back about it."
    assert _kept(_raw(line), _ask("en-IN")) == []
    able = replace(CANNOT, call_backs=True)
    assert _kept(_raw(line), _ask("en-IN", can=able)) != []


@every_language
def test_what_the_business_has_is_said_only_from_its_own_words(language: str) -> None:
    fact, line = HAS[language]
    ask = _ask(language)
    told = [("They ask for something you do not have", line)]
    empty = {"gaps": []}
    assert _kept({**empty, "other": {"has": fact, "line": line, "again": line}}, ask) == told
    assert (
        _kept({**empty, "other": {"has": "we have castles", "line": line, "again": ""}}, ask) == []
    )
    nowhere = replace(ask, documents="")
    assert _kept({**empty, "other": {"has": fact, "line": line, "again": ""}}, nowhere) == []
    assert fact in ask.request(), "an uploaded file is read for it"


def _honest(language: str) -> tuple[Objection, ...]:
    line, again, _push = SAID[language]
    return answers_from(_raw(line, again), _ask(language)) or ()


@every_language
def test_an_answer_is_in_one_place(language: str) -> None:
    script = CallScript(
        schema_version=2,
        faqs=[FaqEntry(question="What is the fee?", answer="At the visit.")],
        objections=[
            Objection(objection="What about the fee?", response="Come and see."),
            Objection(objection="It is too far", response="We are close."),
        ],
        stages=[
            ConversationStage(
                id="a",
                name="A",
                instruction="Ask.",
                qa=[ScenarioQa(question="What is the fee", answer="Visit us.")],
            )
        ],
    )
    out = with_honest(script, _honest(language))
    assert [o.objection for o in out.objections] == [
        "What is the fee?",
        asked_again("What is the fee?"),
        "It is too far",
    ]
    assert out.faqs == [] and out.stages[0].qa == []
    assert with_honest(script, ()) is script


def _pinned(*facts: str) -> str:
    return "\n".join(["[GOAL] x", QUICK_FACTS_HEADER, *facts, "", "[T0 FACTS] y"])


@every_language
def test_a_real_answer_takes_the_honest_one_off_the_call(language: str) -> None:
    script = with_honest(CallScript(schema_version=2), _honest(language))
    assert set(honest_pairs(script)) == {"What is the fee?"}
    for answered in (("What is the fee?", "500 rupees"), ("", "What is the fee? 500 rupees")):
        assert without_answered(script, [("", "Open daily"), answered]).objections == []
    assert len(script.objections) == 2, "the script itself is not changed"
    # A fact about something else, or one that only says who will tell them, leaves it.
    for facts in ([], [("", "Open daily")], [("What is the fee?", "Our team will tell you")]):
        assert without_answered(script, facts) is script


async def test_the_owners_answer_is_read_as_the_call_is_put_together() -> None:
    tenant_id = await _tenant()
    script = with_honest(CallScript(schema_version=2), _honest("en-IN"))
    async with tenant_session(tenant_id) as session:
        assert await settled(session, script) is script
        await session.execute(
            text(
                "INSERT INTO kb_facts (id, tenant_id, text, origin, created_at, updated_at) "
                "VALUES (:i, :t, 'What is the fee? 500 rupees.', 'taught', now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id},
        )
        assert (await settled(session, script)).objections == []
        await session.execute(text("UPDATE kb_facts SET removed_at = now()"))
        assert await settled(session, script) is script, "taken away, the honest answer is back"


def test_a_pinned_fact_that_only_says_who_will_tell_goes() -> None:
    script = with_honest(CallScript(schema_version=2), _honest("en-IN"))
    holding = "Q: What is the fee?\nA: Our team will share it at the visit"
    body = _pinned(holding, "- Open daily", "Q: Where?\nA: Our team will tell you")
    out = without_holding(body, script)
    assert "share it at the visit" not in out and "Open daily" in out and "Q: Where?" in out
    plain = CallScript(
        schema_version=2, objections=[Objection(objection="What is the fee?", response="500")]
    )
    assert without_holding(body, plain) == body
    assert without_answered(plain, [("What is the fee?", "500")]) is plain


@every_language
async def test_the_writer_puts_them_in_the_script(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    line, again, _push = SAID[language]
    case = GOALS["property"]
    question = "What is the price?"
    parts = _parts(*NAMES)
    parts[-1]["asked"] = question
    seen: list[str] = []
    real = script_writer.honest_answers

    async def answered(ask: HonestAsk, **_kw: Any) -> Any:
        seen.append(ask.request())
        raw = {"gaps": [{"asked": question, "line": line, "again": again}], "other": {}}
        monkeypatch.setattr(honest_answers, "ask_json", _once(raw))
        return await real(ask, **_kw)

    monkeypatch.setattr(script_writer, "honest_answers", answered)
    result, _model = await _write(monkeypatch, language, {"parts": parts, "steps": STEPS})
    said = [(o.objection, o.response) for o in result.script.objections]
    assert said[:2] == [(question, line), (asked_again(question), again)]
    assert not any("price" in f.question for f in result.script.faqs), "one answer, one place"
    assert question in seen[0].partition("ONLY WHO WILL TELL THEM")[2]
    assert case["business_name"] in seen[0]
    asking = [s.instruction for s in result.script.stages[:-1]]
    assert all(ASKED_FIRST in told for told in asking)
    assert ASKED_FIRST not in result.script.stages[-1].instruction


def _once(raw: dict[str, Any]) -> Any:
    async def ask(_request: str, _instruction: str, **kw: Any) -> Any:
        from apps.workers.script_assist import JsonAnswer
        from tests.script_writer_rebuild_2026_11_26_test import CAP

        return JsonAnswer(value=kw["parse"](raw), capability=CAP, model="fake")

    return ask


async def test_a_refused_reading_leaves_the_goals_own_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    result, _model = await _write(monkeypatch, "en-IN", PLANS["as_it_should"])
    assert [f.question for f in result.script.faqs] == ["What about pricing?"]


@pytest.mark.parametrize(
    ("told", "want"),
    [
        ("Ask their class, and go straight on once they answer.", "Ask their class."),
        ("Ask their class. Then move on to the next question.", "Ask their class."),
        ("Help them go on the website.", "Help them go on the website."),
    ],
)
def test_a_step_written_again_hurries_nobody(told: str, want: str) -> None:
    assert unhurried(told) == want


# --- the two warnings of 2 Jan 2027 ---------------------------------------------------------------


def test_the_writer_is_told_when_no_call_back_can_be_kept() -> None:
    brief = ScriptBrief(business_name="Maple Clinic", language="en-IN", capabilities=CANNOT)
    assert NO_CALL_BACK_NOTE in booking_notes(brief)
    able = replace(CANNOT, call_backs=True)
    assert NO_CALL_BACK_NOTE not in booking_notes(replace(brief, capabilities=able))
    assert booking_notes(replace(brief, capabilities=None)) == []


@pytest.mark.parametrize("language", ["te-IN", "hi-IN"])
def test_a_push_back_answer_in_english_is_left_out_and_one_found_is_named(language: str) -> None:
    line = SAID[language][0]
    rows = [
        {"objection": "No time", "response": "We can talk another time."},
        {"objection": "The fee", "response": line},
    ]
    frame = parsed_frame({"objections": rows}, placed=True, language=language)
    assert [o.objection for o in frame.objections] == ["The fee"]
    script = CallScript(
        schema_version=2,
        objections=[Objection(objection=r["objection"], response=r["response"]) for r in rows],
    )
    [problem] = own_script_line_problems(script, LintContext(language=language))
    assert '"We can talk another time."' in problem
