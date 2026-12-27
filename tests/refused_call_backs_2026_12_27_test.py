"""People who told us never to call, on calls an earlier release misheard (D-1264).

A waiting call back is held against the words of its own call just before it rings, and an
operator's command finds the refusals already on file."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.callbacks import service as callbacks
from apps.api.compliance import dnc
from apps.api.compliance.audit import write_audit
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers.callbacks import CANCELLED_BY_CALLER_REASON, dispatch_due_callbacks
from apps.workers.retention import REDACTED_MARK
from scripts import file_missed_optouts
from sqlalchemy import text
from tests.callback_dispatch_test import _daytime, _dialable_tenant, _fake_engine, _row
from tests.conftest import create_org_with_receptionist

pytestmark = pytest.mark.anyio
_daytime, _fake_engine = _daytime, _fake_engine

NEVER = "మళ్ళీ కాల్ చేయకండి"
NOT_THIS_ONE = "there is no need for you to call me"
Lines = Sequence[tuple[str, str]]


async def _a_call(
    tenant_id: UUID,
    agent_id: UUID,
    lines: Lines,
    *,
    phone: str,
    ended: timedelta = timedelta(hours=1),
    **columns: Any,
) -> tuple[UUID, str]:
    call_id, ref = uuid7(), f"exec_{uuid.uuid4().hex}"
    held = {"direction": "inbound", "from_e164": phone, "to_e164": "+911140000000", **columns}
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                f"INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, status, ended_at, "
                f"created_at, updated_at, {', '.join(held)}) VALUES (:id, :t, :a, :ref, "
                f"'completed', :ended, now(), now(), {', '.join(f':{c}' for c in held)})"
            ),
            {
                "id": call_id,
                "t": tenant_id,
                "a": agent_id,
                "ref": ref,
                "ended": datetime.now(UTC) - ended,
                **held,
            },
        )
        for n, (speaker, said) in enumerate(lines):
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                    "text_redacted, created_at, updated_at) "
                    "VALUES (:i, :t, :c, :n, :s, :said, :said, now(), now())"
                ),
                {"i": uuid7(), "t": tenant_id, "c": call_id, "n": n, "s": speaker, "said": said},
            )
    return call_id, ref


async def _due(tenant_id: UUID, agent_id: UUID, phone: str, *, key: str, call_id: UUID) -> UUID:
    async with tenant_session(tenant_id) as session:
        booked = await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=call_id,
            source_execution_id=key,
            lead_id=None,
            phone_e164=phone,
            requested_at=datetime.now(UTC) - timedelta(minutes=1),
            booked_at=datetime.now(UTC),
            note=None,
            language=None,
        )
    assert booked is not None
    return booked[0]


async def _on_the_list(tenant_id: UUID, phone: str) -> str | None:
    async with tenant_session(tenant_id) as session:
        source = await session.scalar(
            text("SELECT source FROM dnc_list WHERE tenant_id = :t AND phone_e164 = :p"),
            {"t": tenant_id, "p": phone},
        )
    return str(source) if source else None


async def _evidence(tenant_id: UUID, call_id: UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int(
            await session.scalar(
                text(
                    "SELECT count(*) FROM consent_ledger WHERE call_id = :c "
                    "AND purpose = 'marketing' AND status = 'withdrawn'"
                ),
                {"c": call_id},
            )
            or 0
        )


def _phone() -> str:
    return f"+9198{uuid.uuid4().int % 10**8:08d}"


async def test_a_waiting_call_back_is_held_against_its_callers_words() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    offered = ("agent", "Shall I call you back tomorrow?")
    asked_after = [("caller", NOT_THIS_ONE), ("caller", "ok, call me tomorrow")]
    after, default = callbacks.AFTER_CALL_PREFIX, callbacks.AFTER_CALL_DEFAULT_PREFIX
    cases: list[tuple[str, Lines, str, str]] = [
        # (what it is, the call's words, what booked it, what becomes of it)
        ("never, after the call", [("caller", NEVER)], default, "listed"),
        ("never, a time read from it", [("caller", NEVER)], after, "listed"),
        ("never, booked in the call", [("caller", NEVER)], "", "listed"),
        ("not this one", [("caller", NOT_THIS_ONE)], default, "cancelled"),
        ("offered and not taken", [("caller", NOT_THIS_ONE), offered], "", "cancelled"),
        (
            "offered and refused",
            [("caller", NOT_THIS_ONE), offered, ("caller", "no, not needed")],
            "",
            "cancelled",
        ),
        ("offered and taken", [("caller", NOT_THIS_ONE), offered, ("caller", "ok")], "", "rung"),
        ("asked after all", asked_after, default, "rung"),
        ("another time", [("caller", "ఇప్పుడు కాల్ చేయకండి, సాయంత్రం కాల్ చేయండి")], default, "rung"),
        ("asked", [("caller", "call me tomorrow")], default, "rung"),
        ("no words", [], default, "rung"),
        ("words erased", [("caller", REDACTED_MARK)], default, "rung"),
        # What a person set is theirs, whatever was said on the call it came from.
        ("a person's own", [("caller", NEVER)], callbacks.CLIENT_SCHEDULE_PREFIX, "rung"),
    ]
    became = {}
    for name, lines, prefix, _expected in cases:
        phone = _phone()
        call_id, ref = await _a_call(tenant_id, agent_id, lines, phone=phone)
        key = f"{prefix}{call_id}" if prefix else ref
        callback_id = await _due(tenant_id, agent_id, phone, key=key, call_id=call_id)
        await dispatch_due_callbacks(tenant_id, slots=5)
        row = await _row(tenant_id, callback_id)
        listed = await _on_the_list(tenant_id, phone)
        if row["status"] == "dialing":
            became[name] = "rung"
            assert listed is None, name
        else:
            assert (row["status"], row["last_refusal_reason"]) == (
                "cancelled",
                CANCELLED_BY_CALLER_REASON,
            ), name
            became[name] = "listed" if listed == "call_optout" else "cancelled"
            assert await _evidence(tenant_id, call_id) == (1 if listed else 0), name
        async with tenant_session(tenant_id) as session:
            # The line is free for the next case.
            await session.execute(
                text("UPDATE calls SET status = 'completed' WHERE status <> 'completed'")
            )
    assert became == {name: expected for name, _lines, _prefix, expected in cases}


async def _client() -> tuple[UUID, UUID]:
    created = await create_org_with_receptionist(
        name="Missed Refusals",
        slug=f"missed-{uuid.uuid4().hex[:8]}",
        vertical_template="retail",
        billing_email=None,
        created_by=None,
    )
    return UUID(str(created["id"])), UUID(str(created["agent_id"]))


async def test_the_command_counts_then_files_each_missed_person_once(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(file_missed_optouts, "BATCH", 2)
    tenant_id, agent_id = await _client()
    rang_us, we_rang, listed, by_hand = _phone(), _phone(), _phone(), _phone()
    first, _ = await _a_call(tenant_id, agent_id, [("caller", NEVER)], phone=rang_us)
    await _a_call(tenant_id, agent_id, [("caller", NEVER)], phone=rang_us)
    ours, _ = await _a_call(
        tenant_id,
        agent_id,
        [("agent", "never call me again"), ("caller", NEVER)],
        phone="+911140000000",
        direction="outbound",
        to_e164=we_rang,
    )
    for phone in (listed, by_hand):
        await _a_call(tenant_id, agent_id, [("caller", NEVER)], phone=phone)
    async with tenant_session(tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[listed], source="regulator"
        )
        await dnc.add_numbers(session, tenant_id=tenant_id, raw_numbers=[by_hand], source="manual")
    # Nothing to file: not a refusal for good, only the agent's words, the business's own number,
    # and words that are gone.
    await _a_call(tenant_id, agent_id, [("caller", "call me later")], phone=_phone())
    await _a_call(tenant_id, agent_id, [("agent", "never call me again")], phone=_phone())
    await _a_call(
        tenant_id, agent_id, [("caller", NEVER)], phone=_phone(), caller_id_hidden=True
    )
    await _a_call(tenant_id, agent_id, [("caller", REDACTED_MARK)], phone=_phone())
    await _a_call(
        tenant_id, agent_id, [("caller", NEVER)], phone=_phone(), erased_subject_ref="gone"
    )

    counted = await file_missed_optouts.run(apply=False, only_tenant=tenant_id)
    assert counted == {"to_add": 2, "to_make_theirs": 1, "on_the_list": 1, "number_unknown": 1}
    assert [await _on_the_list(tenant_id, p) for p in (rang_us, we_rang)] == [None, None]
    printed = capsys.readouterr().out
    assert str(first) in printed and str(ours) in printed and "READ ONLY" in printed
    assert not any(p in printed for p in (rang_us, we_rang, listed, by_hand, NEVER))

    filed = await file_missed_optouts.run(apply=True, only_tenant=tenant_id)
    assert (filed["added"], filed["made_theirs"]) == (2, 1)
    for phone in (rang_us, we_rang, by_hand):
        assert await _on_the_list(tenant_id, phone) == "call_optout"
    assert await _on_the_list(tenant_id, listed) == "regulator"
    assert (await _evidence(tenant_id, first), await _evidence(tenant_id, ours)) == (1, 1)

    again = await file_missed_optouts.run(apply=True, only_tenant=tenant_id)
    assert again == {"on_the_list": 4, "number_unknown": 1}
    assert await _evidence(tenant_id, first) == 1


async def test_a_person_the_client_took_off_since_is_left_off() -> None:
    tenant_id, agent_id = await _client()
    restored, removed, again = _phone(), _phone(), _phone()
    for phone in (restored, removed, again):
        await _a_call(
            tenant_id, agent_id, [("caller", NEVER)], phone=phone, ended=timedelta(days=2)
        )
    await file_missed_optouts.run(apply=True, only_tenant=tenant_id)

    async with tenant_session(tenant_id) as session:
        entries = {
            str(phone): entry_id
            for entry_id, phone in await session.execute(
                text("SELECT id, phone_e164 FROM dnc_list WHERE tenant_id = :t"), {"t": tenant_id}
            )
        }
    for phone in (restored, again):
        async with tenant_session(tenant_id) as session:
            shown = await dnc.optout_evidence(session, entry_id=entries[phone])
            await dnc.restore_optout(
                session,
                tenant_id=tenant_id,
                entry_id=entries[phone],
                ground=dnc.RESTORE_NEVER_ASKED,
                note="They rang to say they never asked for this.",
                latest_evidence_id=shown.records[0].id,
            )
            await write_audit(
                session,
                action=dnc.restore_audit_action(dnc.RESTORE_NEVER_ASKED),
                actor_type="system",
                tenant_id=tenant_id,
                object_type="dnc_list",
                object_id=str(entries[phone]),
            )
    # One the client had added itself, and removed.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("DELETE FROM dnc_list WHERE id = :i"), {"i": entries[removed]}
        )
    left = await file_missed_optouts.run(apply=True, only_tenant=tenant_id)
    assert left == {"taken_off_by_hand": 3}, left
    assert await _on_the_list(tenant_id, restored) is None

    # Said again after the client took them off: that is a new refusal.
    newer, _ = await _a_call(
        tenant_id, agent_id, [("caller", NEVER)], phone=again, ended=-timedelta(minutes=1)
    )
    then = await file_missed_optouts.run(apply=True, only_tenant=tenant_id)
    assert then == {"added": 1, "taken_off_by_hand": 2}, then
    assert await _on_the_list(tenant_id, again) == "call_optout"
    assert await _evidence(tenant_id, newer) == 1


@pytest.mark.parametrize("gone", ["churned", "erasure"])
async def test_a_closed_account_is_not_read(gone: str) -> None:
    tenant_id, agent_id = await _client()
    phone = _phone()
    await _a_call(tenant_id, agent_id, [("caller", NEVER)], phone=phone)
    async with tenant_session(tenant_id) as session:
        if gone == "erasure":
            await session.execute(
                text(
                    "INSERT INTO tenant_erasure_requests (id, tenant_id, reason, requested_at, "
                    "created_at) VALUES (gen_random_uuid(), :t, 'engagement ended', now(), now())"
                ),
                {"t": tenant_id},
            )
    if gone == "churned":
        async with untenanted_session() as session:
            await session.execute(text("SELECT set_config('app.admin', 'on', true)"))
            await session.execute(
                text("UPDATE organizations SET status = 'churned' WHERE id = :t"), {"t": tenant_id}
            )
    assert await file_missed_optouts.run(apply=True, only_tenant=tenant_id) == {"account_closed": 1}
    assert await _on_the_list(tenant_id, phone) is None


def test_the_command_reads_only_unless_told() -> None:
    assert file_missed_optouts.build_parser().parse_args([]).apply is False
