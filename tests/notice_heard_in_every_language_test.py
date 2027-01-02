"""The AI and recording sentences every new agent has are found in what it says with them."""

from __future__ import annotations

import importlib.util
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from apps.api.compliance.disclosure import (
    AI_DISCLOSURE_TEMPLATES,
    VoiceGender,
    ai_disclosure_for,
    disclosure_spoken,
    recording_notice_for,
)
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from whyb_shared.engine import join_first_words
from whyb_shared.events import TranscriptTurn


def _agent(text: str) -> TranscriptTurn:
    return TranscriptTurn(call_id="call", idx=0, speaker="agent", text=text)


@pytest.mark.parametrize("gender", ["female", "male"])
@pytest.mark.parametrize("language", sorted(AI_DISCLOSURE_TEMPLATES))
def test_a_notice_that_was_said_is_found(language: str, gender: VoiceGender) -> None:
    """FAILS IF: a call whose opening says the notice is filed as one that did not. Telugu calls
    were: the voice is sent text without the invisible join mark the stored sentence holds."""
    ai = ai_disclosure_for(language=language, business="Sample Homes", name="Anjali", gender=gender)
    recording = recording_notice_for(language=language)
    said = join_first_words(
        f"{ai} {recording}", "Can we talk now?", ai_notice=ai, language=language
    )
    turns = [_agent(said)]
    assert disclosure_spoken(turns, disclosure_line=ai) is True
    assert disclosure_spoken(turns, disclosure_line=recording) is True
    only_opening = [_agent("Can we talk now?")]
    assert disclosure_spoken(only_opening, disclosure_line=ai) is False


def _correction() -> str:
    path = next(
        (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob("f1b7d3e9c5a2_*.py")
    )
    spec = importlib.util.spec_from_file_location("said_in_telugu", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return str(module.CORRECT)


async def test_an_old_telugu_call_that_said_it_is_put_right_and_no_other() -> None:
    """FAILS IF: a call that said the sentence stays marked as one that did not, or a call that did
    not say it, or whose caller said it, is marked as one that did."""
    org = await create_org_with_receptionist(
        name="Join Mark Traders",
        slug=f"join-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    said, unsaid, by_caller = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    async with tenant_session(org["id"]) as session:
        line = str(await session.scalar(text("SELECT ai_disclosure_line FROM agents LIMIT 1")))
        heard = join_first_words(line, "", ai_notice=line, language="te-IN")
        assert line not in heard, "the stored sentence holds the mark and the spoken one does not"
        for call_id, speaker, words in (
            (said, "agent", heard),
            (unsaid, "agent", "Can we talk now?"),
            (by_caller, "caller", heard),
        ):
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                    "status, started_at, disclosure_played) VALUES (:id, :t, :a, :e, 'outbound', "
                    "'completed', :at, false)"
                ),
                {
                    "id": call_id,
                    "t": org["id"],
                    "a": org["agent_id"],
                    "e": f"join-{call_id}",
                    "at": datetime(2027, 1, 2, 8, 0, tzinfo=UTC),
                },
            )
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text) "
                    "VALUES (:id, :t, :c, 0, :who, :words)"
                ),
                {
                    "id": uuid.uuid4(),
                    "t": org["id"],
                    "c": call_id,
                    "who": speaker,
                    "words": words,
                },
            )
        await session.execute(text(_correction()))
        played = {
            row[0]: row[1]
            for row in await session.execute(text("SELECT id, disclosure_played FROM calls"))
        }
    assert played == {said: True, unsaid: False, by_caller: False}
