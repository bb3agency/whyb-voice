"""Calls and the people on them, as the founder approved on 30 Dec 2026 (D-1359)."""

from __future__ import annotations

import uuid

import httpx
import pytest
from apps.api.crm.caller_lookup import WHEN_TO_SAY_IT, caller_variables
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.one_caller_walk_2026_12_25_test import _our_loop_selected, place
from tests.own_call_loop_test import CALLER, Place, carrier, loop, rings
from whyb_shared.call_script import OUTBOUND_OPENING_HEADER
from whyb_shared.engine import (
    CALL_NUMBER_RULE,
    CONFIDENTIALITY_MARKER,
    TRUTHFUL_ANSWER_MARKER,
    WE_RANG_VARIABLE,
    WITHHELD_NUMBER_RULE,
    placed_call_first_words,
)
from whyb_shared.opening_notices import first_words_disclose

__all__ = ["_our_loop_selected", "carrier", "loop", "place"]

pytestmark = pytest.mark.rls

HIDDEN = "Caller number hidden: yes"


# --- 1. a caller who withheld their number ---------------------------------------------------


@pytest.mark.parametrize("shown", ["anonymous", "+266696687"])
async def test_an_agent_is_told_the_caller_withheld_their_number(
    place: Place, loop: httpx.AsyncClient, shown: str
) -> None:
    prompt = (await rings(loop, place.e164, caller=shown))["system_prompt"]
    assert WITHHELD_NUMBER_RULE in prompt
    # After the rule that says it has their number, and before the last word of the instructions.
    assert prompt.index(CALL_NUMBER_RULE) < prompt.index(WITHHELD_NUMBER_RULE)
    assert prompt.index(WITHHELD_NUMBER_RULE) < prompt.index(CONFIDENTIALITY_MARKER)
    assert prompt.index(TRUTHFUL_ANSWER_MARKER) < prompt.index(HIDDEN)
    assert "266696687" not in prompt


async def test_a_caller_whose_number_shows_reads_as_before(
    place: Place, loop: httpx.AsyncClient
) -> None:
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    assert WITHHELD_NUMBER_RULE not in prompt and "number hidden" not in prompt
    assert CALL_NUMBER_RULE in prompt


# --- 2. somebody rings back about a played message -------------------------------------------


MESSAGE = (
    "The clinic is closed on Friday for the festival. If your visit is on Friday, please come on "
    "Saturday at the same time instead. Our phone is answered from nine in the morning, and the "
    "chemist next door stays open."
)
MAIN_TASK = "Ask whether they still have the pain"


async def _played_to_the_caller(place: Place, *, status: str, words: str | None) -> None:
    """The last call this business made to `CALLER` played a campaign's message, or, with no
    `words`, one that is on file nowhere any more."""
    async with tenant_session(place.tenant) as session:
        campaign, message = uuid.uuid4(), uuid.uuid4() if words else None
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, purpose, "
                "plays_message, status, created_at, updated_at) VALUES (:c, :t, :a, 'Closed', "
                "'service', :task, true, 'running', now(), now())"
            ),
            {"c": campaign, "t": place.tenant, "a": place.agent, "task": MAIN_TASK},
        )
        if message:
            await session.execute(
                text(
                    "INSERT INTO campaign_messages (id, tenant_id, campaign_id, source, state, "
                    "body, audio_key, seconds, created_at, updated_at) VALUES (:m, :t, :c, "
                    "'typed', 'ready', :words, 'k', 9, now(), now())"
                ),
                {"m": message, "t": place.tenant, "c": campaign, "words": words},
            )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "campaign_id, played_message_id, played_s, status, created_at, updated_at) VALUES "
                "(:i, :t, :a, 'x-' || :i, 'outbound', :p, :c, :m, 9, :s, "
                "now() - interval '1 hour', now())"
            ),
            {
                "i": uuid.uuid4(),
                "t": place.tenant,
                "a": place.agent,
                "p": CALLER,
                "c": campaign,
                "m": message,
                "s": status,
            },
        )


@pytest.mark.parametrize(
    ("status", "why"),
    [("completed", "we played them a message"), ("no_answer", "to play them a message")],
)
async def test_an_agent_rung_back_about_a_message_knows_what_it_said(
    place: Place, loop: httpx.AsyncClient, status: str, why: str
) -> None:
    await _played_to_the_caller(place, status=status, words=MESSAGE)
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    [line] = [ln for ln in prompt.splitlines() if ln.startswith("We rang: ")]
    assert f'{why}. The message: "{MESSAGE}". {WHEN_TO_SAY_IT}' in line
    assert MAIN_TASK not in prompt


async def test_with_no_words_on_file_it_knows_only_that_a_message_was_played(
    place: Place, loop: httpx.AsyncClient
) -> None:
    await _played_to_the_caller(place, status="completed", words=None)
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    assert f"we played them a message. {WHEN_TO_SAY_IT}" in prompt
    assert MAIN_TASK not in prompt


async def test_a_call_the_agent_talked_on_is_still_told_by_its_task(place: Place) -> None:
    await _played_to_the_caller(place, status="completed", words=MESSAGE)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE calls SET played_s = NULL, played_message_id = NULL WHERE to_e164 = :p"),
            {"p": CALLER},
        )
        known = await caller_variables(session, agent_id=place.agent, phone_e164=CALLER)
    assert f"about: {MAIN_TASK}" in known[WE_RANG_VARIABLE]
    assert len(known[WE_RANG_VARIABLE]) <= 150


# --- 3. who is calling is said once ----------------------------------------------------------

BUSINESS = "शर्मा क्लिनिक"
AI_LINE = f"मैं {BUSINESS} से रिया, एआई असिस्टेंट, बात कर रही हूँ।"
RECORDED = "यह कॉल रिकॉर्ड हो रही है।"
QUESTION = "क्या अभी बात कर सकते हैं?"


def _placed(opening: str, *, ai: str = AI_LINE) -> str:
    said = placed_call_first_words(
        body=f"{OUTBOUND_OPENING_HEADER}\n{opening}\n",
        notices=f"{ai} {RECORDED}",
        ai_notice=ai,
        language="hi-IN",
        business=BUSINESS,
        agent_name="रिया",
    )
    assert first_words_disclose(said, ai_notice=ai, recording_notice=RECORDED)
    return said


def test_a_placed_call_names_the_business_once() -> None:
    said = _placed(f"नमस्ते जी, मैं {BUSINESS} से बोल रही हूँ। {QUESTION}")
    assert said == f"नमस्ते जी, {AI_LINE} {QUESTION} {RECORDED}"


def test_the_persons_name_in_that_sentence_is_still_said() -> None:
    said = _placed(f"{{{{lead_name}}}} जी, मैं {BUSINESS} से बोल रही हूँ। {QUESTION}")
    assert said.count(BUSINESS) == 1 and f"{{{{lead_name}}}} जी, {QUESTION}" in said


@pytest.mark.parametrize(
    "sentence",
    [
        # Why it calls, and a notice in the same sentence, are not said by the introduction.
        f"मैं {BUSINESS} से आपकी अपॉइंटमेंट के लिए बोल रही हूँ।",
        f"हम {BUSINESS} से बोल रहे हैं और यह कॉल रिकॉर्ड हो रही है।",
    ],
)
def test_a_sentence_that_says_more_than_the_business_stays(sentence: str) -> None:
    assert sentence in _placed(f"नमस्ते जी, {sentence} {QUESTION}")


def test_the_business_is_kept_where_the_introduction_does_not_say_it() -> None:
    sentence = f"मैं {BUSINESS} से बोल रही हूँ।"
    assert sentence in _placed(f"नमस्ते जी, {sentence} {QUESTION}", ai="मैं एक एआई असिस्टेंट हूँ।")
