"""A complaint the phone company forwarded does not keep the person's number for ever (D-1377).

1. It goes with the numbers on the call records: past the longest period the account keeps, and not
   a day before.
2. A person's erasure deletes it at once from a closed complaint. One still being answered keeps it
   until it is over, or 90 days, and the certificate says which, with the day.
3. A complaint that arrives after the erasure, about a call from before it, waits the same way. One
   about a later call is a new record.
4. Being told of the complaint again does not bring the number back.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from apps.api.compliance import carrier_complaints as complaints
from apps.api.compliance import deletion
from apps.api.compliance.deletion_proof import certificate
from apps.api.compliance.deletion_routes import ErasureProofOut
from apps.api.core.owner_text import ist_day
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.workers import retention
from sqlalchemy import text
from tests.carrier_complaints_test import _complaint, _holding, _number, _ref, _row, _tenant
from tests.own_loop_fakes import LOOP_SETTINGS

DAY = timedelta(days=1)


@pytest.fixture(autouse=True)
def _carrier(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in LOOP_SETTINGS.items():
        monkeypatch.setattr(get_settings(), name, value)


async def _kept(tenant_id: uuid.UUID, *, days_ago: float, status: str, person: str) -> str:
    """A complaint of this person's, registered `days_ago`; its reference."""
    ref = _ref()
    recorded = await complaints.record_complaint(
        _complaint(
            await _holding(tenant_id),
            ref=ref,
            status=status,
            registered=datetime.now(UTC) - days_ago * DAY,
            to_e164=person,
        )
    )
    assert recorded is not None
    return ref


async def _erase(tenant_id: uuid.UUID, person: str) -> dict[str, Any]:
    """This person's erasure, run; the certificate the client hands on."""
    async with tenant_session(tenant_id) as session:
        request = await deletion.request_erasure(session, tenant_id=tenant_id, phone_e164=person)
    await retention.execute_deletion_request(
        {}, {"tenant_id": str(tenant_id), "request_id": str(request.id)}
    )
    async with tenant_session(tenant_id) as session:
        proof = await session.scalar(
            text("SELECT proof FROM deletion_requests WHERE id = :id"), {"id": request.id}
        )
    document = certificate(proof)
    assert document is not None
    ErasureProofOut(**document)
    return document


def _entry(document: dict[str, Any]) -> dict[str, Any]:
    [entry] = [e for e in document["not_erased"] if e["outcome"] == deletion.COMPLAINT_OUTCOME]
    return dict(entry)


async def _number_on(tenant_id: uuid.UUID, ref: str) -> str | None:
    number = (await _row(tenant_id, ref)).to_e164
    return None if number is None else str(number)


async def _longest_period(tenant_id: uuid.UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int(
            await session.scalar(
                text(
                    "SELECT max(ttl_days) FROM retention_policies "
                    "WHERE data_category <> 'consent_log'"
                )
            )
            or 0
        )


async def test_the_number_goes_with_the_call_records_and_not_before() -> None:
    tenant_id = await _tenant()
    person, other = _number(), _number()
    period = await _longest_period(tenant_id)
    old = await _kept(tenant_id, days_ago=period + 1, status="open", person=person)
    recent = await _kept(tenant_id, days_ago=period - 1, status="accepted", person=other)

    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 1
    assert await _number_on(tenant_id, old) is None
    assert await _number_on(tenant_id, recent) == other
    row = await _row(tenant_id, old)
    assert row.reference_id == old and row.proof_due_at is not None, "the record itself stays"
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 0


async def test_a_closed_complaint_gives_the_number_up_at_the_erasure() -> None:
    tenant_id, person = await _tenant(), _number()
    ref = await _kept(tenant_id, days_ago=5, status="accepted", person=person)
    bystander = _number()
    theirs = await _kept(tenant_id, days_ago=5, status="accepted", person=bystander)

    document = await _erase(tenant_id, person)

    assert await _number_on(tenant_id, ref) is None
    assert await _number_on(tenant_id, theirs) == bystander
    assert any("1 complaint to the phone company" in line for line in document["erased"])
    entry = _entry(document)
    assert entry["count"] == 0
    assert "No complaint that is still being answered held this number." in entry["why"]


@pytest.mark.parametrize("status", ["open", "proof_submitted", "rejected"])
async def test_one_still_being_answered_waits_and_the_certificate_says_until_when(
    status: str,
) -> None:
    tenant_id, person = await _tenant(), _number()
    ref = await _kept(tenant_id, days_ago=5, status=status, person=person)

    document = await _erase(tenant_id, person)

    assert await _number_on(tenant_id, ref) == person, "the proof still has to name them"
    entry = _entry(document)
    last_day = (await _row(tenant_id, ref)).registered_at + 90 * DAY
    assert entry["count"] == 1
    assert f"By {ist_day(last_day)} at the latest" in entry["why"]
    assert person not in str(document)
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 0

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE carrier_complaints SET status = 'accepted' WHERE reference_id = :r"),
            {"r": ref},
        )
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 1
    assert await _number_on(tenant_id, ref) is None


async def test_one_never_closed_gives_the_number_up_after_ninety_days() -> None:
    tenant_id, person = await _tenant(), _number()
    ref = await _kept(tenant_id, days_ago=89, status="open", person=person)
    await _erase(tenant_id, person)
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 0
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE carrier_complaints SET registered_at = registered_at - interval '2 days' "
                "WHERE reference_id = :r"
            ),
            {"r": ref},
        )
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 1
    assert await _number_on(tenant_id, ref) is None


async def test_a_complaint_nobody_asked_to_erase_keeps_its_number_when_it_closes() -> None:
    tenant_id, person = await _tenant(), _number()
    ref = await _kept(tenant_id, days_ago=5, status="accepted", person=person)
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == 0
    assert await _number_on(tenant_id, ref) == person


@pytest.mark.parametrize(("call_before_erasure", "goes"), [(True, True), (False, False)])
async def test_a_complaint_that_arrives_after_the_erasure(
    call_before_erasure: bool, goes: bool
) -> None:
    tenant_id, person = await _tenant(), _number()
    await _erase(tenant_id, person)
    if not call_before_erasure:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE deletion_requests SET completed_at = :at, requested_at = :at "
                    "WHERE completed_at IS NOT NULL"
                ),
                # `_complaint`'s call was on 1 Dec 2026.
                {"at": datetime(2026, 11, 20, tzinfo=UTC)},
            )
    ref = await _kept(tenant_id, days_ago=0.1, status="accepted", person=person)
    assert (await retention.sweep_tenant(tenant_id))["complaint_numbers"] == int(goes)
    assert await _number_on(tenant_id, ref) == (None if goes else person)


async def test_being_told_again_does_not_bring_the_number_back() -> None:
    tenant_id, person = await _tenant(), _number()
    ref = await _kept(tenant_id, days_ago=5, status="accepted", person=person)
    await _erase(tenant_id, person)
    again = await complaints.record_complaint(
        _complaint(
            (await _row(tenant_id, ref)).from_e164,
            ref=ref,
            status="rejected",
            changed=datetime.now(UTC),
            to_e164=person,
        )
    )
    assert again is not None and not again.fresh and again.status == "rejected"
    assert await _number_on(tenant_id, ref) is None


async def test_the_screens_say_the_number_is_gone() -> None:
    tenant_id, person = await _tenant(), _number()
    ref = await _kept(tenant_id, days_ago=5, status="accepted", person=person)
    await _erase(tenant_id, person)
    async with tenant_session(tenant_id) as session:
        [view] = await complaints.own_complaints(session)
        evidence = await complaints.consent_evidence(session, view)
    assert (view.reference_id, view.to_e164, evidence) == (ref, None, [])


def test_a_certificate_from_before_complaints_were_looked_at_says_so() -> None:
    document = certificate({"scope": {}})
    assert document is not None
    entry = _entry(document)
    assert entry["count"] is None
    assert "before complaints were looked at" in entry["why"]


def test_the_worker_and_the_certificate_spell_the_facts_alike() -> None:
    for name in ("COMPLAINTS_CLEARED_KEY", "COMPLAINTS_OPEN_KEY", "COMPLAINTS_UNTIL_KEY"):
        assert getattr(retention, name) == getattr(deletion, name)
    assert date(2026, 12, 1) == _complaint(_number()).call_date
