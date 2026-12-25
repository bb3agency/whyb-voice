"""What a model writes that Postgres cannot store, or that a malformed answer puts where a
word belongs, costs that one value and never the call it came with."""

from __future__ import annotations

import json
from typing import Any

import pytest
from apps.api.db.session import untenanted_session
from apps.workers import extraction
from apps.workers.call_language import headline_from_summary
from apps.workers.kb_read import page_text
from sqlalchemy import text
from whyb_shared.extraction import ExtractionField, ExtractionSchemaSpec, MomentsBrief

_SPEC = ExtractionSchemaSpec(
    fields=[ExtractionField(key="budget", label="Budget", type="number", reason="")]
)
_FIXED = {"summary": "They asked for a visit.", "sentiment": "neutral", "outcome_tag": "answered"}


@pytest.mark.parametrize(
    "answer",
    [
        '{"summary": "Ravi\\u0000 called", "note": {"k\\u0000": ["a\\ud83d", 1]}}',
        '```json\n{"summary": "Ravi\\ud800 called", "price": NaN, "other": -Infinity}\n```',
    ],
)
async def test_every_answer_we_read_can_be_written_to_the_database(answer: str) -> None:
    read = extraction._first_json_object(answer)
    assert read["summary"] == "Ravi called"
    async with untenanted_session() as session:
        kept = await session.scalar(
            text("SELECT CAST(:body AS jsonb)->>'summary' || CAST(:words AS text)"),
            {"body": json.dumps(read), "words": read["summary"]},
        )
    assert kept == "Ravi calledRavi called"


def test_an_emoji_and_every_indian_script_come_through_whole() -> None:
    said = {"summary": "నమస్తే 🙏 ₹500", "list": ["हाँ"]}
    assert extraction._first_json_object(json.dumps(said)) == said
    assert extraction._first_json_object(json.dumps(said, ensure_ascii=False)) == said


class _Answers:
    model_name = "stub"
    reads_moments = True

    def __init__(self, raw: dict[str, Any]) -> None:
        self.raw = raw

    async def run(self, _spec: object, _transcript: str, **_kw: object) -> dict[str, Any]:
        return self.raw


@pytest.mark.parametrize("kind", [["price_asked"], {"a": 1}, 3, None])
async def test_a_moment_whose_kind_is_not_a_word_never_costs_the_reading(kind: object) -> None:
    moment = {"line": 1, "kind": kind, "field": None, "label": "x", "importance": 1}
    read = await extraction.extract_call(
        _SPEC,
        "agent: hello\ncaller: my budget is 500",
        extractor=_Answers({**_FIXED, "budget": 500, "moments": [moment]}),  # type: ignore[arg-type]
        moments=MomentsBrief(),
    )
    assert read.moments == [] and read.summary == "They asked for a visit."
    assert extraction.model_answered(read)


def test_a_page_that_never_closes_its_head_is_still_read() -> None:
    page = b"<html><head><title>Sri Lakshmi</title><style>p{}</style><body><p>Open 9 to 5</p>"
    assert page_text(page) == "Open 9 to 5"
    closed = b"<head><title>Sri Lakshmi</title></head><body><p>Open 9 to 5</p></body>"
    assert page_text(closed) == "Open 9 to 5"


@pytest.mark.parametrize(
    ("summary", "headline"),
    [
        ("Dr. Rao asked for a visit. He calls again.", "Dr. Rao asked for a visit."),
        ("Paid Rs. 500 to K. Ravi. Done.", "Paid Rs. 500 to K. Ravi."),
        ("Asked if it is open? Yes. Fine.", "Asked if it is open?"),
        ("They said no. They may call later.", "They said no."),
        ("No full stop at all", "No full stop at all"),
        ("  ", None),
    ],
)
def test_a_headline_is_the_summarys_first_whole_sentence(
    summary: str, headline: str | None
) -> None:
    assert headline_from_summary(summary) == headline
