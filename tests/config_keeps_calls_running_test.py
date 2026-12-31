"""A console save or revert may not take away what calls run on.

Written against the service with a staging server's settings: the rule reads the same
readiness list `/healthz/ready` reads, and `local` is exempt inside it.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from apps.api.core import platform_config as pc
from apps.api.core.errors import ProblemError
from apps.api.core.settings import apply_platform_overrides, get_settings
from apps.api.db.session import untenanted_session
from apps.api.engine import reset_engine_cache
from apps.api.ops import config_service
from sqlalchemy import text
from tests.admin_security_test import _make_admin

ACTOR = uuid.UUID(int=0)
WEBHOOK = "https://hooks.example.com"
RUNNING = {
    "webhook_base_url": WEBHOOK,
    "engine_actions_base_url": "https://api.example.com",
    "voice_worker_stream_url": "wss://voice.example.com",
    "carrier": "plivo",
    "plivo_auth_id": "MAEXAMPLE",
    "plivo_auth_token": "token",
    "voice_worker_api_token": "token",
    "sarvam_voice_api_key": "key",
    "gemini_api_key": "key",
}


async def _clear() -> None:
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM platform_settings WHERE key = ANY(:keys)"), {"keys": list(RUNNING)}
        )


@pytest_asyncio.fixture(autouse=True)
async def _running_server(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    monkeypatch.setenv("APP_ENV", "staging")
    monkeypatch.setenv("ENGINE", "pipecat")
    for key in RUNNING:
        monkeypatch.delenv(key.upper(), raising=False)
    await _clear()
    pc.reset_for_test()
    reset_engine_cache()
    apply_platform_overrides(dict(RUNNING))
    yield
    await _clear()
    monkeypatch.undo()
    pc.reset_for_test()
    reset_engine_cache()


async def _stored(key: str) -> object:
    async with untenanted_session() as session:
        return (
            await session.execute(
                text("SELECT value FROM platform_settings WHERE key = :k"), {"k": key}
            )
        ).scalar()


async def _row(key: str, value: str) -> int:
    admin_id = (await _make_admin()).removeprefix("dev:admin:")
    async with untenanted_session() as session:
        return int(
            (
                await session.execute(
                    text(
                        "INSERT INTO platform_settings (key, value, note, updated_by) "
                        "VALUES (:k, to_jsonb(CAST(:v AS text)), 'test', :by) RETURNING revision"
                    ),
                    {"k": key, "v": value, "by": admin_id},
                )
            ).scalar_one()
        )


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("webhook_base_url", "http://localhost:8100"),
        ("engine_actions_base_url", "https://localhost"),
        ("carrier", "exotel"),
        ("voice_worker_runs_on", "pipecat_cloud"),
    ],
)
async def test_a_save_that_would_stop_calls_is_refused(key: str, value: str) -> None:
    assert get_settings().engine == "pipecat"
    with pytest.raises(ProblemError) as caught:
        async with untenanted_session() as session:
            await config_service.set_value(
                session, key=key, value=value, note="test", actor_id=ACTOR, expected_revision=0
            )
    assert caught.value.code == "config_value_stops_service"
    assert await _stored(key) is None


async def test_reverting_the_webhook_address_to_the_local_default_is_refused() -> None:
    revision = await _row("webhook_base_url", WEBHOOK)
    with pytest.raises(ProblemError) as caught:
        async with untenanted_session() as session:
            await config_service.clear_value(
                session, key="webhook_base_url", actor_id=ACTOR, expected_revision=revision
            )
    assert caught.value.code == "config_value_stops_service"
    assert "Address for news about calls" in str(caught.value.detail)
    assert await _stored("webhook_base_url") == WEBHOOK


async def test_a_deployment_already_missing_a_key_can_still_change_another() -> None:
    """The refusal is about what this change breaks, never about what was broken before."""
    assert not get_settings().alerts_email, "the case needs a server that already lacks a key"
    config_service._refuse_breaking_calls("webhook_base_url", "https://other.example.com")


async def test_the_refusal_names_only_what_would_be_missing() -> None:
    with pytest.raises(ProblemError) as caught:
        config_service._refuse_breaking_calls("carrier", "exotel")
    assert "Exotel" in str(caught.value.detail) and "Plivo" not in str(caught.value.detail)
    assert "Gemini" not in str(caught.value.detail)
