"""Every call runs at the console's temperature, whichever model answers it (D-1088).

D-1078 published our own Gemini 3 agents at Google's default 1.0; after the production call of
1 Dec 2026 (a reaction before nearly every reply, the call-back time asked three times) the
console's `call_temperature_tenths` governs the in-call model again.
"""

from __future__ import annotations

from apps.api.engine.pipecat import PipecatEngine
from apps.api.engine.publish_view import publish_view
from tests.loop_session import loop_cfg, session_for
from whyb_shared.engine import IN_CALL_MODEL_DEFAULT, call_temperature


def test_our_gemini_3_model_runs_at_the_console_temperature() -> None:
    cfg = loop_cfg(temperature=0.3, engine_own_model=IN_CALL_MODEL_DEFAULT)
    assert call_temperature(cfg) == 0.3
    assert session_for(cfg).thinking.temperature == 0.3


def test_what_was_sent_shows_the_temperature_the_call_runs_at() -> None:
    cfg = loop_cfg(temperature=0.3, engine_own_model=IN_CALL_MODEL_DEFAULT)
    view = publish_view(PipecatEngine(), cfg)
    assert {s.key: s.value for s in view.settings}["temperature"] == "0.3"
