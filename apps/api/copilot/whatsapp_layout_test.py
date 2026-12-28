"""Pip's answer as WhatsApp shows it (D-1320): marks, tables, charts, and where one breaks."""

from __future__ import annotations

import re

import pytest

from apps.api.copilot import whatsapp_layout as layout
from apps.api.copilot.chart_spec import (
    ChartArgs,
    ChartAxis,
    ChartColumn,
    ChartOpen,
    ChartSeries,
    ChartSpec,
)
from apps.api.copilot.whatsapp_words import _file, say, short_answer


def test_only_bold_survives_and_a_table_becomes_lines() -> None:
    answer = (
        "## This week\n\n**42 calls** came in, *mostly* on `Monday`. "
        "[Open calls](https://app.whybvoice.com/c/x/calls)\n\n"
        "| Day | Calls | Leads |\n|---|---:|---:|\n| Monday | 20 | 6 |\n| Tuesday | 22 | |\n\n"
        "* one\n* two"
    )
    assert layout.to_whatsapp(answer) == (
        "*This week*\n\n*42 calls* came in, mostly on Monday. "
        "Open calls: https://app.whybvoice.com/c/x/calls\n\n"
        "- Monday: Calls 20, Leads 6\n- Tuesday: Calls 22\n\n- one\n- two"
    )


def test_a_two_column_table_reads_as_name_and_value() -> None:
    assert layout.to_whatsapp("|Agent|Calls|\n|--|--|\n|Asha|12|") == "- Asha: 12"


def test_a_name_with_underscores_and_a_sum_keep_their_characters() -> None:
    assert layout.to_whatsapp("Field lead_name is 5 * 3 * 2") == "Field lead_name is 5 * 3 * 2"


WHOLE = [
    "₹12,34,567.50",
    "Rs. 4,500",
    "+91 98480 01210",
    "10:30 am",
    "inv-2026-00431",
    "https://app.whybvoice.com/c/sunrise/assistant?tab=approvals",
    "25 lakh",
]


@pytest.mark.parametrize("whole", WHOLE)
@pytest.mark.parametrize("before", range(60, 110, 3))
def test_a_break_never_falls_inside_an_amount_a_number_or_an_id(whole: str, before: int) -> None:
    words = ("word " * 40)[:before].rstrip() + " "
    parts = layout.split(words + whole + " and then some more words follow here", 100)
    assert all(len(part) <= 100 for part in parts)
    assert any(whole in part for part in parts), parts


def test_a_long_answer_breaks_between_paragraphs_and_keeps_steps_whole() -> None:
    steps = [f"{n}. Open the screen called number {n}, then press Save there." for n in range(1, 9)]
    text = "How to do it:\n" + "\n".join(steps) + "\n\nThen tell your team."
    parts = layout.split(text, 260)
    assert "\n".join(parts).replace("\n\n", "\n") == text.replace("\n\n", "\n")
    for step in steps:
        assert sum(step in part for part in parts) == 1
    assert not any(part.endswith("How to do it:") for part in parts)


def test_an_answer_past_four_messages_says_where_the_rest_is() -> None:
    long = "\n\n".join(f"Paragraph {n}. " + "word " * 250 for n in range(12))
    parts = layout.answer_messages(long, slug="sunrise")
    assert len(parts) == layout.MAX_MESSAGES
    assert parts[-1].endswith("https://app.whybvoice.com/c/sunrise/assistant")
    assert all(len(part) <= layout.MAX_TEXT for part in parts)


def _spec(**over: object) -> ChartSpec:
    base: dict[str, object] = {
        "chart": "calls_by_day",
        "args": ChartArgs(days=7),
        "kind": "bar",
        "title": "Calls each day",
        "unit": "calls",
        "counted": "Every call in the last 7 days.",
        "total": "1284",
        "x": ChartAxis(
            label="Day", bucket="day", labels=["2026-12-25", "2026-12-26", "2026-12-27"]
        ),
        "series": [ChartSeries(key="c", label="Calls", values=["400", "684", "200"])],
        "open": ChartOpen(screen="Calls", path="/calls", query={"days": "7"}),
    }
    return ChartSpec.model_validate({**base, **over})


def test_a_chart_is_its_total_then_its_high_point_and_latest_and_a_link() -> None:
    assert layout.chart_message(_spec(), slug="sunrise") == (
        "*Calls each day: 1,284*\n- Highest, 26 Dec 2026: 684\n- Latest, 27 Dec 2026: 200\n\n"
        "Every call in the last 7 days.\n"
        "See the chart: https://app.whybvoice.com/c/sunrise/calls?days=7"
    )


def test_a_table_chart_and_money_are_written_the_indian_way() -> None:
    said = layout.chart_message(
        _spec(
            kind="table",
            unit="inr",
            total="1234567.5",
            x=None,
            series=[],
            columns=[ChartColumn(key="a", label="Agent"), ChartColumn(key="c", label="Cost")],
            rows=[["Asha", "₹400"], ["Ravi", "₹300"]],
        ),
        slug="sunrise",
    )
    assert said.startswith("*Calls each day: ₹12,34,567.50*\n- Asha: ₹400\n- Ravi: ₹300\n")


@pytest.mark.parametrize(
    ("said", "meant"),
    [
        ("Yes!", "yes"),
        ("అవును", "yes"),
        ("no thanks", "no"),
        ("SWITCH", "switch"),
        ("yes but", None),
    ],
)
def test_a_short_answer_is_read_only_when_it_is_the_whole_message(
    said: str, meant: str | None
) -> None:
    assert short_answer(said) == meant


def test_every_sentence_has_its_blanks_filled_by_name_and_fits_its_place() -> None:
    blanks = {
        name: "x" for line in _file()["replies"].values() for name in re.findall(r"{(\w+)}", line)
    }
    for key in _file()["replies"]:
        assert "{" not in say(key, **{k: v for k, v in blanks.items() if k != "console"})
    for key in ("yes_button", "no_button", "undo_button", "open_button", "which_button"):
        assert len(say(key)) <= layout.MAX_BUTTON


def _rates(bucket: str, labels: list[str], *values: list[str]) -> ChartSpec:
    names = ("Diwali offer", "New arrivals")
    return ChartSpec.model_validate(
        {
            "chart": "data_query",
            "args": {},
            "kind": "bar",
            "title": "Answer rate",
            "unit": "percent",
            "x": {"label": "Hour", "bucket": bucket, "labels": labels},
            "series": [
                {"key": str(at), "label": names[at], "values": shown}
                for at, shown in enumerate(values)
            ],
            "counted": "Last 30 days.",
        }
    )


def test_a_rate_with_nothing_behind_it_is_left_out_and_not_written_as_a_blank() -> None:
    by_hour = _rates("category", ["9am", "10am", "11am"], ["50", "", ""], ["40", "", "62.5"])
    text = layout.chart_message(by_hour, slug="sunrise")
    assert "- 9am: Diwali offer 50%, New arrivals 40%\n- 11am: New arrivals 62.5%\n" in text
    assert "10am" not in text
    by_day = _rates("day", ["2026-12-01", "2026-12-02", "2026-12-03"], ["50", "61", ""])
    lines = layout.chart_message(by_day, slug="sunrise").splitlines()
    assert lines[1].startswith("- Highest,") and lines[1].endswith(": 61%")
    assert not any(line.startswith("- Latest") for line in lines)


@pytest.mark.parametrize(("unit", "shown"), [("minutes", "12.5 min"), ("seconds", "12.5 sec")])
def test_a_length_of_time_carries_its_unit(unit: str, shown: str) -> None:
    spec = _rates("category", ["Asha"], ["12.5"]).model_copy(update={"unit": unit})
    assert f"- Asha: {shown}\n" in layout.chart_message(spec, slug="sunrise")
