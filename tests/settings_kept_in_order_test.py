"""Two settings that say one thing at two degrees cannot be saved the wrong way round."""

from __future__ import annotations

import pytest
from apps.api.agents import models as agents
from apps.api.core.errors import ProblemError
from apps.api.db.session import untenanted_session
from apps.api.engine.clear_companies import COMPANIES
from apps.api.engine.mayna_calls import MAYNA
from apps.api.ops import config_service
from apps.api.ops.config_catalog import FIELD_META
from apps.api.ops.config_service import ORDERED_PAIRS
from apps.api.tenancy.models import CALL_LINES_MAX, CALL_LINES_MIN
from whyb_shared.config import Settings
from whyb_shared.engine import REPLY_TOKENS_MAX, REPLY_TOKENS_MIN, AgentConfig


def _default(key: str) -> int:
    value = Settings.model_fields[key].default
    assert isinstance(value, int)
    return value


@pytest.mark.parametrize(("lesser", "greater"), ORDERED_PAIRS)
async def test_the_lesser_cannot_pass_the_greater(lesser: str, greater: str) -> None:
    assert _default(lesser) <= _default(greater)
    async with untenanted_session() as session:
        most = await config_service.committed_value(session, greater)
        assert await config_service._gated_value(session, lesser, most) == most
        with pytest.raises(ProblemError) as raised:
            await config_service._gated_value(session, lesser, most + 1)
        assert raised.value.code == "config_pair_out_of_order"
        assert FIELD_META[lesser].label in str(raised.value.detail)
        least = await config_service.committed_value(session, lesser)
        with pytest.raises(ProblemError):
            await config_service._gated_value(session, greater, least - 1 or -1)


#: How many connections each speech company keeps free, and how many it allows.
_KEPT_FREE = [
    (company.connections_spare, company.connection_limit)
    for company in (*COMPANIES.values(), MAYNA)
]


@pytest.mark.parametrize(("spare", "limit"), _KEPT_FREE)
async def test_what_is_kept_free_leaves_at_least_one(spare: str, limit: str) -> None:
    """Every connection kept free is none a call may take: the company's voice is never used."""
    async with untenanted_session() as session:
        most = await config_service.committed_value(session, limit)
        assert await config_service._gated_value(session, spare, most - 1) == most - 1
        for key, value in ((spare, most), (limit, _default(spare))):
            with pytest.raises(ProblemError) as raised:
                await config_service._gated_value(session, key, value)
            assert raised.value.code == "config_none_left_to_use"
            assert FIELD_META[spare].label in str(raised.value.detail)
        assert await config_service._gated_value(session, spare, 0) == 0


async def test_a_warning_switched_off_is_never_out_of_order() -> None:
    async with untenanted_session() as session:
        assert await config_service._gated_value(session, "balance_low_inr", 0) == 0


#: Settings whose names say they come in twos or in an order, each looked at: held above, held by
#: its own check (`topup_band`), or two different things.
_LOOKED_AT = {
    "wallet_topup_min_inr",
    "wallet_topup_max_inr",
}


def test_every_two_step_setting_is_kept_in_order() -> None:
    """`x_very_low_y` beside `x_low_y`, or `x_min_y` beside `x_max_y`, is a pair."""
    held = {key for pair in ORDERED_PAIRS for key in pair} | _LOOKED_AT
    names = set(Settings.model_fields)
    pairs = {
        name
        for name in names
        for lesser, greater in (("very_low", "low"), ("min", "max"), ("short", "long"))
        if f"_{lesser}_" in name and name.replace(f"_{lesser}_", f"_{greater}_") in names
    }
    assert len(pairs) >= 6, "the premise: the pairs were found by their names"
    assert pairs <= held


def _range(key: str) -> tuple[int, int]:
    found: dict[str, int] = {}
    for part in Settings.model_fields[key].metadata:
        for name in ("ge", "le"):
            if (value := getattr(part, name, None)) is not None:
                found[name] = value
    return found["ge"], found["le"]


@pytest.mark.parametrize(
    ("key", "limits"),
    [
        ("agent_call_cap_default_seconds", (agents.CALL_CAP_MIN_S, agents.CALL_CAP_MAX_S)),
        ("call_turn_silence_ms", (agents.TURN_SILENCE_MIN_MS, agents.TURN_SILENCE_MAX_MS)),
        ("call_nudge_after_seconds", (agents.NUDGE_AFTER_MIN_S, agents.NUDGE_AFTER_MAX_S)),
        ("call_nudge_count", (agents.NUDGE_COUNT_MIN, agents.NUDGE_COUNT_MAX)),
        (
            "call_end_after_silence_seconds",
            (agents.END_AFTER_SILENCE_MIN_S, agents.END_AFTER_SILENCE_MAX_S),
        ),
        ("call_opening_wait_ms", (agents.OPENING_WAIT_MIN_MS, agents.OPENING_WAIT_MAX_MS)),
        ("call_reply_length", (REPLY_TOKENS_MIN, REPLY_TOKENS_MAX)),
        ("client_lines_most", (CALL_LINES_MIN, CALL_LINES_MAX)),
        ("client_lines_guaranteed", (CALL_LINES_MIN, CALL_LINES_MAX)),
        ("trial_client_lines", (CALL_LINES_MIN, CALL_LINES_MAX)),
    ],
)
def test_a_platform_default_takes_what_an_agent_or_a_client_takes(
    key: str, limits: tuple[int, int]
) -> None:
    """A platform default outside the column's own range is a value no agent may be given."""
    assert _range(key) == limits


def test_a_call_nobody_capped_ends_when_the_console_says() -> None:
    assert AgentConfig.model_fields["max_call_duration_s"].default == _default(
        "agent_call_cap_default_seconds"
    )
