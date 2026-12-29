"""The last minute before nine in the evening, on the two paths that ring people by themselves.

FAILS IF: a call back or the rest of a campaign's batch is placed so late that the phone is still
ringing at nine; or a call back asked for at 8:59 pm is not made at its time.
"""

from __future__ import annotations

from datetime import datetime

import pytest
from apps.api.engine.fake import FakeEngine
from apps.workers.callbacks import dispatch_due_callbacks
from tests.callback_dispatch_test import _book, _dialable_tenant, _fake_engine, _row
from tests.campaign_dispatch_audit_test import (
    _calls_placed,
    _launched,
    _roomy_platform_pool,
    _settle_what_this_module_started,
    _tick_one_campaign,
)
from whyb_shared.calling_window import IST
from whyb_shared.engine import CallContext

__all__ = ["_fake_engine", "_roomy_platform_pool", "_settle_what_this_module_started"]


class Clock:
    def __init__(self, monkeypatch: pytest.MonkeyPatch, *at: int) -> None:
        self.now = datetime(2026, 8, 11, *at, tzinfo=IST)
        monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: self.now)


@pytest.mark.parametrize(
    ("at", "dialled"),
    [((8, 59, 59), 0), ((9, 0, 0), 1), ((20, 59, 1), 1), ((20, 59, 45), 0), ((21, 0, 0), 0)],
)
async def test_no_call_back_is_still_ringing_at_nine(
    monkeypatch: pytest.MonkeyPatch, at: tuple[int, int, int], dialled: int
) -> None:
    tenant, agent = await _dialable_tenant()
    promised = await _book(tenant, agent)
    Clock(monkeypatch, *at)
    assert (await dispatch_due_callbacks(tenant, slots=5))["dialled"] == dialled
    row = await _row(tenant, promised)
    assert (row["status"], row["attempts"]) == (("dialing", 1) if dialled else ("scheduled", 0))


async def test_a_batch_that_runs_into_the_last_minute_stops_there(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, _, campaign, _, _ = await _launched(phones=("9876670001", "9876670002"))
    clock = Clock(monkeypatch, 20, 58, 50)
    ring = FakeEngine.start_outbound_call

    async def slowly(self: FakeEngine, ref: str, to: str, ctx: CallContext) -> str:
        handle = await ring(self, ref, to, ctx)
        clock.now = clock.now.replace(minute=59, second=40)
        return handle

    monkeypatch.setattr(FakeEngine, "start_outbound_call", slowly)
    await _tick_one_campaign(tenant, campaign)
    assert await _calls_placed(tenant) == 1
