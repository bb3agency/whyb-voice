"""What our own loop is sent for one agent config, for tests of what one setting does on a call."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from apps.api.engine.voice_records import HeldAgent
from apps.api.engine.voice_sessions import SessionCall, build_session
from tests.agent_config_fixtures import _cfg
from whyb_shared.engine import AgentConfig
from whyb_shared.voice_session import VoiceSession


def loop_cfg(**update: Any) -> AgentConfig:
    """`_cfg` with a voice our loop speaks."""
    voiced = {} if "engine_byok_voice_id" in update else {"engine_voice_id": "sarvam-v3-priya"}
    return _cfg(**{**voiced, **update})


def session_for(cfg: AgentConfig) -> VoiceSession:
    held = HeldAgent(
        ref="pipecat:t:a",
        config=cfg,
        tools=(),
        override=None,
        forward=None,
        updated_at=datetime.now(UTC),
    )
    call = SessionCall(ref="pipecat:t:c", direction="inbound", time_limit_s=600, values={})
    return build_session(held, call)


__all__ = ["loop_cfg", "session_for"]
