"""Records that name a phone carrier we removed (D-1409) stay readable and are closed in our own
books: nothing asks the carrier we have about another's number or call. Beside them, how the daily
check tells a number we cannot reach from one that is gone.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator, Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import number_supply
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine import carriers, pipecat, reset_engine_cache
from apps.api.engine import voice_records as records
from apps.api.engine.carriers import number_at, stranded_carrier
from apps.api.engine.pipecat import PipecatEngine
from apps.api.worker import voice_service as service
from apps.workers import number_rental, voice_calls
from sqlalchemy import text
from tests.conftest import FakeS3
from tests.own_call_loop_test import CALLER, Place, make_place
from tests.own_loop_fakes import LOOP_SETTINGS, FakeCarrier, loop_says
from whyb_shared.engine import ProvisionedNumber


class Line(FakeCarrier):
    """Our carrier account: what it holds, what it was asked."""

    def __init__(self) -> None:
        super().__init__()
        self.keys = True
        self.held: dict[str, str] = {}
        self.released: list[str] = []

    def ready(self) -> bool:
        return self.keys

    async def numbers(self) -> Sequence[ProvisionedNumber]:
        return [
            ProvisionedNumber(e164=e164, provider=self.name, engine_number_ref=ref)
            for e164, ref in self.held.items()
        ]

    async def release(self, e164: str, ref: str) -> None:
        self.released.append(ref)
        self.held.pop(e164, None)


@pytest.fixture
def line(monkeypatch: pytest.MonkeyPatch, s3: FakeS3) -> Iterator[Line]:
    for name, value in LOOP_SETTINGS.items():
        monkeypatch.setattr(get_settings(), name, value)
    # Every dial asks the loop first (D-1120); here it takes calls.
    monkeypatch.setattr(pipecat, "loop_reading", loop_says("takes_calls"))
    monkeypatch.setattr(service, "OPEN_BUDGET_S", 60.0)
    held = Line()
    monkeypatch.setattr(carriers, "_HELD", [held])
    yield held


async def _on(place: Place, handle: str, *, owned: bool = True) -> str:
    """Record the place's number as held under `handle`, as recording it from the list does."""
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "UPDATE phone_numbers SET provider = 'pipecat', engine_number_ref = :ref, "
                "engine_owned = :owned, direction = 'both' WHERE id = :id"
            ),
            {"ref": handle, "owned": owned, "id": place.number_id},
        )
    return handle


def test_a_handle_names_its_carrier_and_nobody_elses() -> None:
    assert number_at("pipecat:exotel:SID1") == ("exotel", "SID1")
    assert number_at("pipecat:plivo:9180") == ("plivo", "9180")
    for other in (None, "", "bolna:abc", "pipecat:twilio:1", "pipecat:plivo:", "9180"):
        assert number_at(other) is None, other


async def test_our_carrier_is_never_asked_about_a_number_of_another(line: Line) -> None:
    number = ProvisionedNumber(
        e164="+918040001234", provider="pipecat", engine_number_ref="pipecat:exotel:SID9"
    )
    for ask in (PipecatEngine().unbind_inbound_number, PipecatEngine().release_number):
        with pytest.raises(ProblemError) as refused:
            await ask(number)
        assert refused.value.code == "engine_number_not_linked"
    assert line.released == [] and line.answering == {}


async def test_its_number_is_given_up_in_our_own_records(line: Line) -> None:
    place = await make_place()
    await _on(place, "pipecat:exotel:SID9")
    async with tenant_session(place.tenant) as session:
        await number_supply.release_number(
            session, PipecatEngine(), number_id=place.number_id, knowingly=True
        )
        released = await session.scalar(
            text("SELECT released_at FROM phone_numbers WHERE id = :id"), {"id": place.number_id}
        )
    assert released is not None and line.released == [] and line.answering == {}


async def test_its_old_call_still_reads_and_is_closed_when_nobody_can_say_how_it_went(
    line: Line,
) -> None:
    place = await make_place()
    call_id = uuid.uuid4()
    async with tenant_session(place.tenant) as session:
        await records.insert_call(
            session,
            call_id=call_id,
            tenant_id=place.tenant,
            engine_agent_ref=place.ref,
            direction="inbound",
            carrier="exotel",
            carrier_call_id=uuid.uuid4().hex,
            status="queued",
            time_limit_s=600,
            facts=records.CallFacts(person=CALLER, ours=place.e164),
        )
        await session.execute(
            text("UPDATE voice_calls SET created_at = now() - interval '2 days' WHERE id = :id"),
            {"id": call_id},
        )
    handle = records.call_ref(place.tenant, call_id)
    row = await records.read_call(handle)
    assert row.carrier == "exotel" and (await PipecatEngine().get_execution(handle)) is not None
    assert await voice_calls._settle_silent(row, datetime.now(UTC)) == "closed"
    assert (await records.read_call(handle)).over


# --- the daily reconciliation -------------------------------------------------------------------


@pytest.fixture
def reconciling(
    line: Line, monkeypatch: pytest.MonkeyPatch
) -> Iterator[list[tuple[str, dict[str, Any]]]]:
    monkeypatch.setattr(get_settings(), "engine", "pipecat")
    reset_engine_cache()
    raised: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(
        number_rental, "alert", lambda _stage, code, **kw: raised.append((code, kw))
    )
    yield raised
    reset_engine_cache()


async def _only(monkeypatch: pytest.MonkeyPatch, *tenants: UUID) -> None:
    async def directory() -> list[UUID]:
        return list(tenants)

    monkeypatch.setattr(number_rental, "_directory", directory)


async def test_a_number_brought_to_the_platform_is_not_called_unrecorded(
    line: Line,
    reconciling: list[tuple[str, dict[str, Any]]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The platform lists a number we rent elsewhere beside its own, and the alarm tells an
    operator to release what it names: never a number a client is answering on."""
    brought = await make_place()
    await _on(brought, f"pipecat:plivo:{brought.e164.lstrip('+')}", owned=False)
    line.held[brought.e164] = brought.e164.lstrip("+")
    await _only(monkeypatch, brought.tenant)
    await number_rental.reconcile_engine_numbers({})
    assert reconciling == []
    # One nobody recorded still is.
    stray = f"+9180{uuid.uuid4().int % 10**8:08d}"
    line.held[stray] = stray.lstrip("+")
    await number_rental.reconcile_engine_numbers({})
    assert [(code, said["count"]) for code, said in reconciling] == [
        ("number_rented_but_unrecorded", "1")
    ]


async def test_numbers_on_a_carrier_whose_keys_were_removed_say_so_and_not_missing(
    line: Line,
    reconciling: list[tuple[str, dict[str, Any]]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ours, theirs = await make_place(), await make_place()
    kept = await _on(ours, f"pipecat:plivo:{ours.e164.lstrip('+')}")
    handle = await _on(theirs, f"pipecat:exotel:SID{uuid.uuid4().hex[:8]}")
    assert (stranded_carrier(kept), stranded_carrier(handle)) == (None, "exotel")
    line.keys = False
    assert stranded_carrier(kept) == "plivo"
    await _only(monkeypatch, ours.tenant, theirs.tenant)
    summary = await number_rental.reconcile_engine_numbers({})
    assert [code for code, _ in reconciling] == ["carrier_numbers_without_credentials"]
    assert (reconciling[0][1]["carriers"], reconciling[0][1]["count"]) == ("exotel,plivo", "2")
    assert "'stranded': 2" in summary
