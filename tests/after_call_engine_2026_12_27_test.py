"""What a finished call says stays true when the call is read again (D-1264)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.workers import extraction_reread
from apps.workers.extraction import extract_call
from sqlalchemy import text
from tests.pipeline_audit_test import _completed_call, _outbox_rows, _run_pipeline, _stub_storage
from tests.postcall_crm_events_test import (
    BROWSING,
    READY,
    give_agent_outcomes,
    on_a_line,
    reads_as,
    subscribe,
)
from whyb_shared.engine import ExecutionSnapshot
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import (
    ExtractionField,
    ExtractionSchemaSpec,
    MomentsBrief,
    coerce_value,
    validate_extraction,
)

_stub_storage = _stub_storage


@pytest.mark.parametrize("cited", [[2], [2.0], ["2"], ["[2]"], 2, "[2]"])
async def test_a_detail_stands_however_its_line_number_is_written(cited: object) -> None:
    """Outside a strict schema nothing holds a model to a list of whole numbers, and every detail
    of a call read that way was dropped for want of a line."""
    spec = ExtractionSchemaSpec(
        fields=[
            ExtractionField(key="crop", label="Crop", type="text"),
            ExtractionField(key="size", label="Farm size", type="text"),
        ]
    )

    class Model:
        model_name = "stand-in"
        reads_moments = True

        async def run(self, *_a: object, **_kw: object) -> dict[str, Any]:
            return {
                "crop": "chilli",
                "size": "nine acres",
                "evidence": {"crop": cited, "size": [9, "line two", None, True, 1]},
                "summary": "",
            }

    read = await extract_call(
        spec,
        "agent: What do you grow?\ncaller: Chilli.",
        extractor=Model(),
        moments=MomentsBrief(),
    )
    assert read.data == {"crop": "chilli"}


@pytest.mark.parametrize(
    ("written", "stored"),
    [
        ("0091 98765 43210", "+919876543210"),
        # Two numbers in one answer are the owner's to choose from, not twenty digits.
        ("9876543210 / 9123456789", "9876543210 / 9123456789"),
        ("9876543210, or 9123456789", "9876543210, or 9123456789"),
        ("9876543210 / 9876543210", "+919876543210"),
    ],
)
def test_a_captured_phone_is_one_number_or_what_was_written(written: str, stored: str) -> None:
    field = ExtractionField(key="other_number", label="Call back number", type="text")
    read = validate_extraction(ExtractionSchemaSpec(fields=[field]), {"other_number": written})
    assert read.data == {"other_number": stored}
    assert bool(read.needs_review) is not stored.startswith("+91")


@pytest.mark.parametrize(
    ("written", "stored"),
    [
        ("2026-12-28", "2026-12-28"),
        ("2026-12-28T10:00", "2026-12-28"),
        ("2027-1-5", "2027-01-05"),
        ("28/12/2026", "2026-12-28"),
        ("28-12-2026", "2026-12-28"),
        ("28 December 2026", "2026-12-28"),
        ("5th Jan, 2027", "2027-01-05"),
        # Either of two days, no day, or none there is.
        ("05/01/2027", None),
        ("28 Ju 2026", None),
        ("28 Tuesday 2026", None),
        ("31 February 2027", None),
        ("repu udayam", None),
    ],
)
def test_a_day_the_reading_wrote_another_way_is_not_lost(written: str, stored: str | None) -> None:
    field = ExtractionField(key="visit", label="Visit day", type="date")
    assert coerce_value(field, written) == (stored, None)


def test_a_number_the_model_never_finished_costs_only_itself() -> None:
    """A digit repeated until the answer ends raised out of the check, and the call had no lead."""
    spec = ExtractionSchemaSpec(
        fields=[
            ExtractionField(key="crop", label="Crop", type="text"),
            ExtractionField(key="acres", label="Acres", type="number"),
        ]
    )
    read = validate_extraction(spec, {"crop": "chilli", "acres": 10**400})
    assert read.data == {"crop": "chilli"}


async def _told(call_id: UUID) -> list[tuple[str, Any]]:
    """What the client's CRM was told of the call's result, oldest first."""
    rows = [
        (event, row["data"]["business_outcome"])
        for event in ("call.completed", "call.updated")
        for row in await _outbox_rows(
            "deliver_outbound_webhook", {"event": event, "data": {"call_id": str(call_id)}}
        )
    ]
    return rows


@pytest.mark.parametrize("again", ["run_again", "read_again"])
async def test_a_result_taken_off_the_list_is_not_withdrawn_from_the_clients_crm(
    monkeypatch: pytest.MonkeyPatch, again: str
) -> None:
    tenant_id, execution_id, call_id = await _completed_call(f"unlisted_{again}")
    await on_a_line(tenant_id, call_id)
    await give_agent_outcomes(tenant_id, [READY, BROWSING])
    await subscribe(tenant_id, ["call.completed", "call.updated"])
    reads_as(monkeypatch, "browsing")
    await _run_pipeline(tenant_id, call_id, execution_id)
    assert await _told(call_id) == [("call.completed", "browsing")]

    await give_agent_outcomes(tenant_id, [READY])
    if again == "run_again":
        await _run_pipeline(tenant_id, call_id, execution_id)
    else:
        assert await extraction_reread.reread_extraction(tenant_id, call_id) == "reread"

    async with tenant_session(tenant_id) as session:
        shown = (
            await session.execute(
                text("SELECT business_outcome, business_outcome_label FROM calls WHERE id = :c"),
                {"c": call_id},
            )
        ).one()
    assert tuple(shown) == ("browsing", "Just looking")
    assert await _told(call_id) == [("call.completed", "browsing")]


async def test_a_number_given_with_a_breath_in_it_is_not_in_the_transcript_anybody_reads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, execution_id, call_id = await _completed_call("breath")
    snapshot = await get_engine().get_execution(execution_id)
    said = [("caller", "my number is 98765"), ("agent", "yes"), ("caller", "43210")]
    monkeypatch.setattr(
        get_engine(),
        "get_execution",
        _answers(
            snapshot.model_copy(
                update={
                    "transcript": [
                        TranscriptTurn(call_id=str(call_id), idx=n, speaker=who, text=words)  # type: ignore[arg-type]
                        for n, (who, words) in enumerate(said)
                    ]
                }
            )
        ),
    )
    await _run_pipeline(tenant_id, call_id, execution_id)
    async with tenant_session(tenant_id) as session:
        shown = await session.scalars(
            text("SELECT text_redacted FROM transcript_turns WHERE call_id = :c ORDER BY idx"),
            {"c": call_id},
        )
    assert list(shown) == ["my number is [redacted]", "yes", "[phone ••10]"]


def _answers(snapshot: ExecutionSnapshot) -> Callable[..., Awaitable[ExecutionSnapshot]]:
    async def fetch(*_a: Any, **_kw: Any) -> ExecutionSnapshot:
        return snapshot

    return fetch
