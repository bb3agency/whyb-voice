"""Half an emoji, a NUL or a NaN in what a machine sends us costs those characters and no more.

A person's request with one is refused (`nul_character_boundary_test`). A client's own API, our
call loop and an engine have nobody to refuse, and what they send with it still counts.
"""

from __future__ import annotations

import importlib
import json
from datetime import UTC, datetime

import httpx
import pytest
from apps.api.actions import execution
from apps.api.core.storable import storable
from apps.api.worker import engine_actions, voice_routes
from whyb_shared.voice_session import CallReport


@pytest.mark.parametrize(
    "body",
    [
        rb'{"stock": "in \ud83d stock\u0000", "price": NaN}',
        b'{"stock": "in \xed\xa0\xbd stock", "price": 1e999}',
    ],
)
def test_a_clients_api_answer_can_be_said_and_stored(body: bytes) -> None:
    read = execution._json(httpx.Response(200, content=body))
    assert read == {"stock": "in  stock", "price": None}
    json.dumps(read, ensure_ascii=False, allow_nan=False).encode()


def test_a_call_report_keeps_its_call_when_a_line_holds_half_an_emoji() -> None:
    now = datetime.now(UTC).isoformat()
    report = {
        "engine_call_id": "pipecat:t:c",
        "carrier_call_id": "CA1",
        "answered_at": now,
        "ended_at": now,
        "end_reason": "caller_hung_up",
        "prompt_sha256": "",
        "turns": [{"speaker": "agent", "text": "Thank you \ud83d\x00", "start_ms": 0}],
    }
    read = voice_routes._from_the_loop(CallReport)(report)
    assert [turn.text for turn in read.turns] == ["Thank you "]


def test_an_in_call_action_reads_past_them_and_survives_deep_nesting() -> None:
    assert engine_actions._arguments(rb'{"reason": "stop calling \ud83d"}') == {
        "reason": "stop calling"
    }
    assert engine_actions._arguments(b'{"a":' * 5_000) is None
    assert engine_actions._arguments(b"[" * 5_000) is None


def test_an_engines_event_named_by_half_an_emoji_is_no_event() -> None:
    intake = importlib.import_module("engine_intake")
    assert intake.extract({"id": "ex-\ud83d", "status": "completed"}, engine="fake") is None
    assert intake.extract({"id": "ex-1", "status": "completed"}, engine="fake") is not None


def test_json_nested_past_walking_is_cut_not_a_fault() -> None:
    kept = json.dumps(storable(json.loads('{"a": 1, "b": ' + "[" * 5_000 + "]" * 5_000 + "}")))
    assert kept.startswith('{"a": 1, "b": [[') and len(kept) < 300


def test_whole_emoji_and_indian_scripts_are_kept() -> None:
    said = {"నమస్తే": ["ठीक है \U0001f600", 1.5, None, True]}
    assert storable(said) == said
