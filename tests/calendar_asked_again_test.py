"""A calendar asked again on the same call answers with the diary as it is now.

The scene: the agent checks the afternoon, the caller takes four o'clock, and somebody else is
booked into it in between. The agent is told to check other times, and the second check must not
be answered from the first.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from typing import Any

import httpx
import pytest
from apps.api.actions import execution, in_call
from apps.api.actions.execution import CallFacts, ExecutionResult
from apps.api.actions.schema import CalendarConfig
from apps.api.actions.service import LoadedTool
from whyb_shared.calling_window import IST

CAL = "frontdesk@example.com"


def _tool(operation: str, **config: Any) -> LoadedTool:
    names = ("start", "end") if operation == "check" else ("start",)
    return LoadedTool(
        id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        agent_id=uuid.uuid4(),
        kind="calendar",
        provider="google",
        name=operation,
        description="Calendar.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=uuid.uuid4(),
        config=CalendarConfig(
            operation=operation,  # type: ignore[arg-type]
            calendar_id=CAL,
            start_param="start",
            end_param="end" if operation == "check" else None,
            duration_min=30,
            **config,
        ).model_dump(),
        params=[{"name": n, "source": "ai", "description": n} for n in names],
    )


async def _ask(
    monkeypatch: pytest.MonkeyPatch,
    tool: LoadedTool,
    answers: list[ExecutionResult],
    args: dict[str, Any],
) -> tuple[list[str], int]:
    """The same request made once per answer on one call: the statuses, and how many ran."""
    ran = 0

    async def in_call_tool(_session: Any, **_: Any) -> LoadedTool:
        return tool

    async def execute_action(_session: Any, **_: Any) -> ExecutionResult:
        nonlocal ran
        ran += 1
        return answers[ran - 1]

    monkeypatch.setattr(in_call, "in_call_tool", in_call_tool)
    monkeypatch.setattr(in_call, "execute_action", execute_action)
    call = CallFacts(call_ref=f"pc-{uuid.uuid4()}", caller_e164="+919876500021")
    said = [
        (
            await in_call.run_in_call_action(
                tenant_id=tool.tenant_id,
                agent_id=tool.agent_id,
                name=tool.name,
                args=args,
                call=call,
                job=None,
            )
        ).body()
        for _ in answers
    ]
    return [json.dumps(b.get("free_slots") or b["status"]) for b in said], ran


async def test_a_second_check_of_the_same_window_reads_the_diary_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: the slot taken a second ago is offered to the caller again."""
    said, ran = await _ask(
        monkeypatch,
        _tool("check"),
        [
            ExecutionResult(ok=True, payload={"free_slots": ["16:00", "16:30"]}, status="checked"),
            ExecutionResult(ok=True, payload={"free_slots": ["16:30"]}, status="checked"),
        ],
        {"start": "2027-01-05T16:00", "end": "2027-01-05T18:00"},
    )
    assert said == ['["16:00", "16:30"]', '["16:30"]']
    assert ran == 2


async def test_a_booking_that_was_not_made_can_be_tried_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The slot came free, or Google was busy for a second. A booking that was made is still
    answered from the first, and one that got no answer is not sent again."""
    taken = ExecutionResult(ok=False, payload={"error": "slot_taken"}, status="slot_taken")
    booked = ExecutionResult(ok=True, payload={"status": "booked"}, status="booked")
    said, ran = await _ask(
        monkeypatch, _tool("book"), [taken, booked, booked], {"start": "2027-01-05T16:00"}
    )
    assert said == ['"slot_taken"', '"booked"', '"booked"']
    assert ran == 2

    lost = ExecutionResult(ok=False, payload={"error": "timeout"}, status="timeout")
    said, ran = await _ask(
        monkeypatch, _tool("book"), [lost, booked], {"start": "2027-01-05T17:00"}
    )
    assert said == ['"timeout"', '"timeout"']
    assert ran == 1


# --- a window that has already begun ---------------------------------------------------


async def _check(
    monkeypatch: pytest.MonkeyPatch, start: datetime, end: datetime, now: datetime
) -> ExecutionResult:
    async def _credential(*_: Any, **__: Any) -> Any:
        return object()

    async def _token(*_: Any, **__: Any) -> tuple[str, dict[str, Any]]:
        return "at", {}

    async def _english(*_: Any) -> str:
        return "en"

    async def _send(request: Any, **_: Any) -> httpx.Response:
        return httpx.Response(200, json={"calendars": {CAL: {"busy": []}}})

    class _Now(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return now.astimezone(tz)

    monkeypatch.setattr(execution, "_credential", _credential)
    monkeypatch.setattr(execution, "_access_token", _token)
    monkeypatch.setattr(execution, "agent_language", _english)

    async def _no_hours(session: Any) -> None:
        return None

    monkeypatch.setattr(execution, "opening_hours", _no_hours)

    async def _open_every_day(session: Any) -> frozenset[Any]:
        return frozenset()

    monkeypatch.setattr(execution, "_closed_on", _open_every_day)

    async def _none_waiting(session: Any, **_: Any) -> list[Any]:
        return []

    monkeypatch.setattr(execution, "kept_here", _none_waiting)
    monkeypatch.setattr(execution, "_send", _send)
    monkeypatch.setattr(execution, "datetime", _Now)
    async with httpx.AsyncClient() as client:
        return await execution._run_calendar(
            object(),  # type: ignore[arg-type]
            tool=_tool("check"),
            values={"start": start.isoformat(), "end": end.isoformat()},
            client=client,
            call=CallFacts(call_ref="pc-1", caller_e164=None),
        )


async def test_free_times_today_are_what_is_left_of_today(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: "are you free today?" at 3:10 PM, asked of the calendar as the whole day, is
    answered with "that time has already passed"."""
    nine, now = datetime(2027, 1, 5, 9, 0, tzinfo=IST), datetime(2027, 1, 5, 15, 10, tzinfo=IST)
    result = await _check(monkeypatch, nine, nine + timedelta(hours=9), now)
    assert result.status == "checked"
    assert [s["start"][11:16] for s in result.payload["free_slots"]] == ["15:30", "16:00", "16:30"]
    # Nine o'clock itself is not to be had any more.
    assert result.payload["available"] is False


async def test_a_window_that_is_over_is_still_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    nine, now = datetime(2027, 1, 5, 9, 0, tzinfo=IST), datetime(2027, 1, 5, 15, 10, tzinfo=IST)
    result = await _check(monkeypatch, nine, nine + timedelta(hours=6), now)
    assert result.status == "time_in_past"
