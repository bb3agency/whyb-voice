"""Somebody asks for a call back, and then asks never to be called: neither the owner's list nor
their bell goes on saying "call them back"."""

from __future__ import annotations

import httpx
import pytest
from apps.api.callbacks import service as callbacks
from apps.api.crm.attention import NEEDS_YOU_NEVER_RING_DETAIL
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.one_caller_walk_2026_12_25_test import (
    _asks,
    _our_loop_selected,
    _read,
    _reads,
    _said,
    _workers,
    owner,
    place,
)
from tests.own_call_loop_test import Place, carrier, loop, report, rings

__all__ = ["_our_loop_selected", "carrier", "loop", "owner", "place"]

pytestmark = pytest.mark.rls

CALLER = "+919876500078"


async def test_a_call_back_asked_for_before_do_not_call_is_not_asked_of_the_owner(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def needs() -> tuple[str, str, str]:
        (item,) = (await _read(owner, "/v1/attention"))["items"]
        bell = (await _read(owner, "/v1/notifications"))["items"]
        (rung,) = [n for n in bell if n["id"] == f"attention:call_needs_you:{item['id']}"]
        return item["detail"], rung["kind"], rung["detail"]

    first = (await rings(loop, place.e164, caller=CALLER))["engine_call_id"]
    turns = _said(("agent", "Hello."), ("caller", "Somebody call me back about my refund."))
    assert (await report(loop, first, turns=turns, recorded=False)).is_success
    _reads(
        monkeypatch,
        data={"name": "Ravi"},
        summary="Ravi wants his refund.",
        callback_requested=True,
        next_step="Call them back.",
        next_step_by="business",
    )
    await _workers(monkeypatch, first)
    # We book it, and let its time go by.
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE scheduled_callbacks SET requested_at = now() - interval '5 hours'")
        )
        assert await callbacks.expire_stale(session) == 1
    detail, kind, _ = await needs()
    assert detail.startswith("Call them back") and kind == "callback_asked"

    again = (await rings(loop, place.e164, caller=CALLER))["engine_call_id"]
    stop = await _asks(loop, place, again, "opt-out", reason="do not call me again")
    assert stop["status"] == "recorded"
    never = NEEDS_YOU_NEVER_RING_DETAIL
    assert await needs() == (never, "message_left", never), "the refund may still be owed"


async def test_a_call_the_agent_could_not_finish_is_not_said_to_be_a_message(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The caller hung up on a hand-over nobody took: they left no message for anybody."""
    first = (await rings(loop, place.e164, caller=CALLER))["engine_call_id"]
    turns = _said(("agent", "Hello."), ("caller", "I want to talk about my refund."))
    assert (await report(loop, first, turns=turns, recorded=False)).is_success
    _reads(
        monkeypatch,
        data={"name": "Ravi"},
        summary="Ravi asked about his refund.",
        next_step="Look up his refund.",
        next_step_by="business",
    )
    await _workers(monkeypatch, first)
    async with tenant_session(place.tenant) as session:
        await session.execute(text("UPDATE calls SET outcome_tag = 'needs_you'"))
    bell = (await _read(owner, "/v1/notifications"))["items"]
    (rung,) = [n for n in bell if n["id"].startswith("attention:call_needs_you:")]
    assert rung["title"] == "Ravi needs you"
