"""What the tests of a company's voices on our own loop share: a call opened by a loop that knows
them, what it reports, and the usage rows metered apart from its minute."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
from apps.api.db.session import tenant_session
from apps.api.engine import voice_records as records
from apps.api.reliability.call_claims import inbound_claim
from sqlalchemy import text
from tests.own_call_loop_test import CALLER, Place, _signed
from tests.own_loop_fakes import a_report
from whyb_shared.voice_session import SESSIONS_PATH, CallReport

EVERY_VOICE = ["sarvam", "cartesia", "plivo"]


async def opened(
    loop: httpx.AsyncClient, place: Place, *, call: str | None = None, voices: Any = EVERY_VOICE
) -> dict[str, Any]:
    call = call or f"in-{uuid.uuid4()}"
    claim = inbound_claim(call, from_number=CALLER, to_number=place.e164)
    body = _signed(claim, call) | ({"voices": voices} if voices is not None else {})
    answer = await loop.post(f"{SESSIONS_PATH}/open", json=body)
    assert answer.status_code == 200, answer.text
    return {**answer.json(), "_call": call}


async def told(loop: httpx.AsyncClient, ref: str, path: str = "end", **more: Any) -> None:
    body = a_report(await records.read_call(ref), **more)
    answer = await loop.post(f"{SESSIONS_PATH}/{ref}/{path}", json=body.model_dump(mode="json"))
    assert answer.status_code == 200, answer.text


def call_report(**more: Any) -> CallReport:
    ended = datetime.now(UTC)
    return CallReport(
        **{
            "engine_call_id": "pipecat:x",
            "carrier_call_id": "c",
            "end_reason": "caller_hung_up",
            "answered_at": ended - timedelta(seconds=65),
            "ended_at": ended,
            "prompt_sha256": "x",
            **more,
        }
    )


async def metered_apart(tenant_id: UUID, call_id: UUID) -> list[tuple[Any, ...]]:
    async with tenant_session(tenant_id) as session:
        found = await session.execute(
            text(
                "SELECT meta->>'backup_provider', meta->>'unit', qty, unit_cost_paid "
                "FROM usage_events WHERE call_id = :c AND unit_type = 'other' ORDER BY 1"
            ),
            {"c": call_id},
        )
        return [tuple(row) for row in found.all()]
