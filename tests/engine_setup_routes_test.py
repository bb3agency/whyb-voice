"""The Call loop page's own routes: its steps, voices, addresses and checks.

1. Our loop's voices are read and put on offer whichever engine this server runs, so it is ready
   before it is chosen.
2. Every step that is not ready names what fixes it, so the page has something to show.
3. The address that carries our callback secret is shown only to a confirmed operator.
4. An engine that does not answer is said with the time since when.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import pytest
import pytest_asyncio
from apps.api.agents.hosted_voices import offered_hosted_voices
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, untenanted_session
from apps.api.engine import on_engine, sarvam_voices
from apps.api.main import app
from apps.api.ops import engine_setup
from apps.api.ops import engine_setup_routes as setup
from apps.api.ops.secret_probes import ProbeOutcome, ProbeResult
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.agent_lifecycle_test import _tenant

BASE = "/v1/ops/engine-setup"


async def _operator() -> dict[str, str]:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    return {"Authorization": f"Bearer dev:admin:{admin_id}"}


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


@pytest_asyncio.fixture
async def own_loop_voices() -> AsyncIterator[None]:
    """The voices our own loop lists, taken out again: the catalogue is every test's."""
    yield
    async with admin_session() as session:
        await session.execute(
            text("DELETE FROM platform_voice_catalog WHERE voice_id = ANY(:ids)"),
            {"ids": [f"engine:{voice_id}" for voice_id in sarvam_voices.catalogue()]},
        )


async def test_our_loops_voices_are_put_on_offer_before_a_server_runs_it(
    own_loop_voices: None,
) -> None:
    assert get_settings().engine != "pipecat"
    headers = await _operator()
    async with _client() as http:
        read = await http.post(f"{BASE}/pipecat/voices/refresh", headers=headers)
        assert read.status_code == 200, read.text
        telugu = next(v for v in read.json()["voices"] if v["language"] == "te-IN")
        assert telugu["offered"] is False

        put = await http.put(
            f"{BASE}/pipecat/voices",
            headers=headers,
            json={"voice_id": telugu["voice_id"], "offered": True},
        )
        assert put.status_code == 200, put.text
        assert put.json()["offered"] == 1

    async with untenanted_session() as session:
        with on_engine("pipecat"):
            offered = {row.voice_id for row in await offered_hosted_voices(session, tenant_id=None)}
        ready = await engine_setup.readiness(session, "pipecat")
    assert telugu["voice_id"] in offered
    assert next(check for check in ready.checks if check.code == "voices").ok


async def test_a_client_reaches_none_of_it() -> None:
    _tenant_id, _agent_id, token = await _tenant()
    headers = {"Authorization": f"Bearer {token}"}
    async with _client() as http:
        for method, path in (
            ("GET", "/pipecat/voices"),
            ("POST", "/pipecat/answer-address"),
            ("POST", "/pipecat/check"),
            ("GET", "/pipecat"),
        ):
            answer = await http.request(method, f"{BASE}{path}", headers=headers)
            assert answer.status_code in {401, 403}, path


async def test_the_answer_address_is_shown_only_when_confirmed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = await _operator()
    path = f"{BASE}/pipecat/answer-address"
    confirmed = {**headers, "X-Confirm-Action": setup.answer_address_confirmation("pipecat")}
    monkeypatch.setattr(get_settings(), "carrier", "exotel")
    async with _client() as http:
        assert (await http.post(path, headers=headers)).status_code >= 400
        shown = await http.post(path, headers=confirmed)
        assert shown.status_code == 200, shown.text
        assert "/hooks/v1/carrier/exotel/answer?callback_key=" in shown.json()["address"]
        connect = shown.json()["hand_over_address"]
        assert "/hooks/v1/carrier/exotel/hand-over?callback_key=" in connect
        monkeypatch.setattr(get_settings(), "carrier", "plivo")
        assert (await http.post(path, headers=confirmed)).status_code >= 400


async def test_the_page_reads_its_steps_and_since_when_calls_are_held(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    since = datetime(2026, 12, 31, 8, 20, tzinfo=UTC)
    held = True

    async def is_held() -> bool:
        return held

    async def started() -> datetime:
        return since

    monkeypatch.setattr(setup, "hold_is_on", is_held)
    monkeypatch.setattr(setup, "hold_started_at", started)
    headers = await _operator()
    async with _client() as http:
        down = (await http.get(f"{BASE}/pipecat", headers=headers)).json()
        held = False
        up = (await http.get(f"{BASE}/pipecat", headers=headers)).json()
    assert (down["engine"], down["label"], down["selected"]) == (
        "pipecat",
        "Our own call loop",
        False,
    )
    assert down["held"] and datetime.fromisoformat(down["held_since"]) == since
    assert (up["held"], up["held_since"]) == (False, None)
    codes = [check["code"] for check in up["checks"]]
    assert codes[:2] == ["carrier", "stream_address"] and {"price", "voices"} <= set(codes)
    assert up["ready"] == all(check["ok"] or check["optional"] for check in up["checks"])


async def test_every_step_names_what_fixes_it(monkeypatch: pytest.MonkeyPatch) -> None:
    cfg = get_settings()
    async with untenanted_session() as session:
        for chosen in ("plivo", "exotel"):
            monkeypatch.setattr(cfg, "carrier", chosen)
            ready = await engine_setup.readiness(session, "pipecat")
            for check in ready.checks:
                assert check.credentials or check.settings or check.panel, check.code
                for name in (*check.credentials, *check.settings):
                    assert name in type(cfg).model_fields, name
            assert any(check.gives_address for check in ready.checks) == (chosen == "exotel")


async def test_check_now_asks_every_account_a_call_runs_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = get_settings()
    monkeypatch.setattr(cfg, "sarvam_voice_api_key", "a-sarvam-key")
    monkeypatch.setattr(cfg, "gemini_api_key", "a-google-key")
    for unset in ("cartesia_api_key", "plivo_auth_token"):
        monkeypatch.setattr(cfg, unset, None)
    outcomes: dict[str, ProbeOutcome] = {
        "sarvam_voice_api_key": "accepted",
        "gemini_api_key": "rejected",
    }

    async def probe(key: str, candidate: str) -> ProbeResult:
        return ProbeResult(outcomes[key], 200, "", True, None)

    async def loop(_cfg: object) -> setup.SetupProbeOut:
        return setup.SetupProbeOut(label="Our call loop", ok=True, said="It is running.")

    monkeypatch.setattr(setup, "probe_credential", probe)
    monkeypatch.setattr(setup, "_loop_health", loop)
    async with _client() as http:
        answer = await http.post(f"{BASE}/pipecat/check", headers=await _operator())
    assert answer.status_code == 200, answer.text
    said = {row["label"]: (row["ok"], row["said"]) for row in answer.json()["results"]}
    assert said["Sarvam, hearing and Clear voices"] == (True, "It answered.")
    assert said["Google, the answers"] == (False, "It refused our key. Save a new one above.")
    assert said["Cartesia, Studio voices"] == (False, "Its key is not saved.")


async def test_our_loop_is_not_priced_without_the_line(monkeypatch: pytest.MonkeyPatch) -> None:
    """A call a person takes over runs on our line after the agent leaves, and is metered with
    no cost at all while the line has no price."""
    attested: set[str] = {"studio", "byok_llm_voice"}

    async def prices(_session: Any, *, engine: str, at: Any) -> dict[str, object]:
        del engine, at
        return dict.fromkeys(attested, object())

    monkeypatch.setattr(engine_setup, "attested_minute_prices", prices)

    async def step() -> engine_setup.Check:
        async with untenanted_session() as session:
            ready = await engine_setup.readiness(session, "pipecat")
        return next(check for check in ready.checks if check.code == "price")

    asked = await step()
    assert not asked.ok and "phone line" in (asked.missing or "")
    attested.add("carrier")
    assert (await step()).ok
