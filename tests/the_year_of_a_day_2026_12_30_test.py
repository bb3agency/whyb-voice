"""A day says its year where that is not this one: in January, "30 Dec" alone could be either."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from apps.api.compliance.pacing import when_text
from apps.api.copilot.appointment_actions import _when
from apps.api.copilot.tools import day_and_time
from apps.api.crm.attention import _day_and_time, rights_request_title
from apps.workers.reading_truth import slot_words
from whyb_shared.calling_window import IST, day_words


def test_a_day_of_another_year_says_which() -> None:
    new_year = datetime(2026, 12, 31, 19, tzinfo=UTC)  # half past midnight on the 1st, in India
    assert day_words(date(2026, 12, 31), now=new_year) == "31 Dec 2026"
    assert day_words(date(2027, 1, 1), now=new_year) == "1 Jan"
    before = datetime(2026, 12, 31, 18, tzinfo=UTC)
    assert day_words(new_year.astimezone(IST), now=before) == "1 Jan 2027"
    assert when_text(datetime(2027, 1, 2, 5, tzinfo=UTC), now=before - timedelta(days=2)) == (
        "on 2 Jan 2027 at 10:30 AM"
    )


def test_what_a_client_reads_of_another_year_says_which() -> None:
    now = datetime.now(IST)
    noon = now.replace(hour=12, minute=0, second=0, microsecond=0)
    last, this = noon.replace(year=now.year - 1, month=3, day=5), noon.replace(month=3, day=5)
    for words in (_when, _day_and_time, day_and_time, slot_words):
        assert f"5 Mar {last.year}" in words(last)
        assert "5 Mar" in words(this) and str(this.year) not in words(this)
    assert rights_request_title("access", last).endswith(f"by 5 Mar {last.year}")
