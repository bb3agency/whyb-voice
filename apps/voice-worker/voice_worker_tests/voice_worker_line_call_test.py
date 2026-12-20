"""A whole call reports its caller's line (`CallReport.line`)."""

from __future__ import annotations

from voice_worker_tests.conftest import Stand, report_of
from voice_worker_tests.doubles import Reply


async def test_a_call_reports_its_callers_line(stand: Stand) -> None:
    key, call = stand.call(Reply(["We are open from nine to six."]), words=("when are you open",))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(2.0)
    await phone.until_agent_stops()
    await phone.hang_up()
    line = (await report_of(call))["line"]
    assert line is not None
    assert line["missing_ms"] is not None and line["missing_ms"] < 500
    assert line["longest_wait_ms"] < 2000
    assert line["spells"] == [], "a good line is never called bad"
