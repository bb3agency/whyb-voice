"""The retention tick: what it COSTS, and what it actually erases (SEC-COMP §1/§4).

Two audits landed on the same job.

**Cost.** `apply_retention` opened a session per organization — ~16k of them on this
database — so the nightly tick's price was the client list, not the data. A platform
that signs its 200th client must not thereby make its legal obligation slower to
discharge. The tests here measure the SHAPE, not the clock: which tenants get visited,
how many sessions are opened, how many write statements are issued. Wall time on a
shared box is not evidence.

**Derived copies.** `calls.summary` and `call_extractions.data` are both written FROM
the transcript. When the transcript aged out, they stayed — so "transcripts are
retained for N days" was true of a table and false of a person. The policy this suite
pins, in a compliance reviewer's words:

  - The summary is a retelling of the call. It carries the same personal data as the
    turns it paraphrases, so it expires ON THE TRANSCRIPT CLOCK.
  - The extraction payload is the client's CRM — name, callback number, captured fields
    — the same class of record as `leads.data`. It survives the transcript, as the
    client needs it to, and expires ON THE LEAD CLOCK. Not never.
  - Both facts come from the tenant's own `retention_policies` rows, by `data_category`.
    Remove the row and the sweep does nothing: there is no hardcoded erasure.

Every tenant here is created by this module, because other suites run against the same
database.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.core.redis import get_redis
from apps.api.db.session import get_engine, tenant_session
from apps.workers import retention, storage
from apps.workers.fleet_walk import WalkBudget
from apps.workers.retention import REDACTED_MARK, sweep_tenant, sweep_tenants
from sqlalchemy import event, text
from tests.conftest import FakeS3, accept_agreements, create_org_with_receptionist
from whyb_shared.calling_window import IST

SUMMARY = "Caller asked to reschedule Tuesday's appointment"
EXTRACTED: str = '{"name": "Ravi", "callback": "+919876500099", "intent": "book"}'


# ------------------------------------------------------------------ fixtures/helpers


async def _org(*, published: bool = True) -> tuple[uuid.UUID, uuid.UUID]:
    """A tenant with the default retention policies. `published` writes the engine
    route — the bridge row `publish_agent` writes for every agent that can take a call,
    and therefore the marker that this tenant can hold call data at all."""
    created = await create_org_with_receptionist(
        name="Retention Scale",
        slug=f"rsc-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    # The four agreements, accepted (migration a9d4e70c31b8) — supplied, never assumed
    # away, in the shape `arm_agent_for_outbound` established. Every dial, launch and
    # publish gate now refuses an organisation that has not accepted them, so a fixture
    # without this reports `agreements_not_accepted` in place of the answer under test.
    await accept_agreements(uuid.UUID(str(created["id"])))
    tenant_id, agent_id = created["id"], created["agent_id"]
    if published:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "INSERT INTO engine_agent_routes (engine, engine_agent_ref, tenant_id, "
                    "agent_id, active, created_at, updated_at) VALUES ('fake', :ref, :t, :a, "
                    "true, now(), now())"
                ),
                {"ref": f"rsc_{uuid.uuid4().hex[:12]}", "t": tenant_id, "a": agent_id},
            )
    return tenant_id, agent_id


async def _call(
    tenant_id: uuid.UUID,
    agent_id: uuid.UUID,
    *,
    days_ago: int,
    summary: str | None = SUMMARY,
    extraction_days_ago: int | None = None,
) -> uuid.UUID:
    """One completed call with a transcript turn, and optionally its extraction."""
    call_id = uuid.uuid4()
    when = datetime.now(UTC) - timedelta(days=days_ago)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, started_at, ended_at, duration_s, recording_url, summary, "
                "created_at, updated_at) VALUES (:id, :t, :a, :e, 'inbound', 'completed', "
                "'+919876500021', '+911140000000', :w, :w, 90, 'recordings/x.wav', :s, :w, :w)"
            ),
            {
                "id": call_id,
                "t": tenant_id,
                "a": agent_id,
                "e": f"exec_{call_id.hex[:10]}",
                "w": when,
                "s": summary,
            },
        )
        await session.execute(
            text(
                "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                "text_redacted, created_at, updated_at) VALUES (:i, :t, :c, 0, 'caller', "
                "'naaku appointment kavali', 'naaku appointment kavali', :w, :w)"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "c": call_id, "w": when},
        )
        if extraction_days_ago is not None:
            stamp = datetime.now(UTC) - timedelta(days=extraction_days_ago)
            await session.execute(
                text(
                    "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                    "model, valid, created_at, updated_at) VALUES (:i, :t, :c, 1, "
                    "CAST(:d AS jsonb), 'sarvam-105b', true, :w, :w)"
                ),
                {"i": uuid.uuid4(), "t": tenant_id, "c": call_id, "d": EXTRACTED, "w": stamp},
            )
    return call_id


async def _leads(tenant_id: uuid.UUID, agent_id: uuid.UUID, *, count: int, days_ago: int) -> None:
    when = datetime.now(UTC) - timedelta(days=days_ago)
    async with tenant_session(tenant_id) as session:
        for _ in range(count):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, "
                    "status, data, created_at, updated_at) VALUES (:i, :t, :a, :p, 'Ravi', "
                    "'inbound_call', 'new', '{\"intent\": \"book\"}'::jsonb, :w, :w)"
                ),
                {
                    "i": uuid.uuid4(),
                    "t": tenant_id,
                    "a": agent_id,
                    "p": f"+9198{uuid.uuid4().int % 100000000:08d}",
                    "w": when,
                },
            )


async def _row(tenant_id: uuid.UUID, sql: str, params: dict[str, Any]) -> Any:
    async with tenant_session(tenant_id) as session:
        return (await session.execute(text(sql), params)).first()


@contextmanager
def _statements() -> Iterator[list[str]]:
    """Every SQL statement the sweep sends, in order. The honest unit of cost."""
    seen: list[str] = []
    engine = get_engine().sync_engine

    def record(conn: Any, cursor: Any, statement: str, *args: Any) -> None:
        seen.append(" ".join(statement.split()))

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _writes(statements: list[str]) -> list[str]:
    return [s for s in statements if s.upper().startswith(("UPDATE", "DELETE"))]


@contextmanager
def _counting_sessions(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[uuid.UUID]]:
    """Records which tenants the sweep actually enters."""
    visited: list[uuid.UUID] = []
    real = retention.tenant_session

    @asynccontextmanager
    async def counting(tenant_id: uuid.UUID) -> AsyncIterator[Any]:
        visited.append(tenant_id)
        async with real(tenant_id) as session:
            yield session

    monkeypatch.setattr(retention, "tenant_session", counting)
    yield visited


# ----------------------------------------------------------------- 1. the cost shape


async def test_the_tick_visits_tenants_with_data_not_the_client_directory() -> None:
    """The regression, stated as a set: adding organizations that can hold no call data
    must not add a single tenant to the sweep's worklist.

    Asserted as a difference rather than a total, because other suites are creating
    tenants against this database at the same time.
    """
    with_data, agent_id = await _org()
    await _call(with_data, agent_id, days_ago=400)

    before = set(await retention._due_tenants())
    newcomers = [(await _org(published=False))[0] for _ in range(5)]
    after = set(await retention._due_tenants())

    assert with_data in after, "a tenant that can hold call data must be swept"
    assert not (set(newcomers) & after), "five new clients added five sessions to the tick"
    assert set(newcomers).isdisjoint(before | after)


async def test_the_sweep_opens_exactly_one_session_per_tenant(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    first, agent = await _org()
    await _call(first, agent, days_ago=400)
    second, _ = await _org()
    third, _ = await _org()

    with _counting_sessions(monkeypatch) as visited:
        await sweep_tenants([first, second, third])

    assert visited == [first, second, third]


async def test_a_tenant_with_nothing_expired_costs_a_probe_and_no_writes() -> None:
    """The old shape issued four blind UPDATEs per tenant per tick — writes against
    tables where nothing had aged out. Now a tenant is asked once."""
    tenant_id, agent_id = await _org()
    await _call(tenant_id, agent_id, days_ago=5, extraction_days_ago=5)
    await _leads(tenant_id, agent_id, count=2, days_ago=5)

    with _statements() as statements:
        counts = await sweep_tenant(tenant_id)

    assert not any(counts.values()), "nothing was old enough to sweep"
    assert _writes(statements) == [], "an idle tenant paid for writes that matched no rows"
    probes = [s for s in statements if "retention_policies" in s]
    assert len(probes) == 1, "the tenant's policies and its backlog are one question"


async def test_work_is_proportional_to_the_rows_that_expired(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Statement count tracks the data, not the tenant count: a busy tenant issues
    write statements, its idle neighbours issue none."""
    busy, busy_agent = await _org()
    await _call(busy, busy_agent, days_ago=400)
    idle = [(await _org())[0] for _ in range(3)]

    with _statements() as statements:
        await sweep_tenants([*idle, busy])

    assert len(_writes(statements)) > 0
    # 3 idle tenants + 1 busy one: the writes belong to the busy one alone, and the
    # idle ones cost one probe each.
    probes = [s for s in statements if "retention_policies" in s]
    assert len(probes) == 4


async def test_one_enormous_tenant_cannot_starve_the_rest(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A churned client with years of leads must not own the whole tick. The budget cuts
    them off, reports the remainder as deferred, and the next tenant is still swept."""
    huge, huge_agent = await _org()
    await _leads(huge, huge_agent, count=5, days_ago=1200)
    small, small_agent = await _org()
    await _leads(small, small_agent, count=1, days_ago=1200)

    monkeypatch.setattr(retention, "TENANT_ROW_BUDGET", 2)
    monkeypatch.setattr(retention, "SWEEP_BATCH_ROWS", 1)

    first_tick = await sweep_tenants([huge, small])
    assert first_tick["leads"] == 3, "2 from the huge tenant (its budget) + 1 from the small one"
    assert first_tick["deferred"] >= 1, "the remainder must be reported, not forgotten"

    # ...and the remainder is picked up by later ticks rather than sitting past its TTL.
    second = await sweep_tenants([huge, small])
    third = await sweep_tenants([huge, small])
    assert second["leads"] + third["leads"] == 3

    remaining = await _row(
        huge,
        "SELECT count(*) FROM leads WHERE left(phone_e164, 9) <> :anon",
        {"anon": retention.ANONYMIZED_PHONE[:9]},
    )
    assert remaining is not None and remaining[0] == 0


@pytest.mark.parametrize("time_left", [True, False])
async def test_a_client_with_more_than_one_round_is_finished_the_same_night(
    monkeypatch: pytest.MonkeyPatch, time_left: bool
) -> None:
    """A client that writes more in a day than one round removes fell further behind every
    night. With time left the night goes on with it; without, somebody is told."""
    alerts = _Alerts()
    monkeypatch.setattr(retention, "alert", alerts)
    huge, huge_agent = await _org()
    await _leads(huge, huge_agent, count=5, days_ago=1200)
    monkeypatch.setattr(retention, "TENANT_ROW_BUDGET", 2)
    monkeypatch.setattr(retention, "SWEEP_BATCH_ROWS", 1)

    async def _tenants() -> list[uuid.UUID]:
        return [huge]

    monkeypatch.setattr(retention, "_due_tenants", _tenants)
    if not time_left:
        walk = retention.sweep_tenants

        async def _uses_the_night_up(tenants: Any, *, budget: WalkBudget, **kw: Any) -> Any:
            totals = await walk(tenants, budget=budget, **kw)
            budget.exhausted = True
            return totals

        monkeypatch.setattr(retention, "sweep_tenants", _uses_the_night_up)

    totals = json.loads(await retention.apply_retention({}))

    fired = [call[1] for call in alerts.calls]
    if time_left:
        assert (totals["leads"], fired) == (5, [])
    else:
        assert (totals["leads"], fired) == (2, ["retention_sweep_behind"])


@pytest.mark.parametrize("held", ["recording", "engine_payload"])
async def test_a_file_the_store_will_not_delete_does_not_keep_the_others(
    monkeypatch: pytest.MonkeyPatch, s3: FakeS3, held: str
) -> None:
    """The oldest is refused every night. The ones behind it expire all the same, its own
    reference stays, and somebody is told."""
    tenant_id, agent_id = await _org()
    calls = [await _call(tenant_id, agent_id, days_ago=900 - n) for n in range(3)]
    column = "recording_url" if held == "recording" else "engine_payload_ref"
    keys = [
        f"{storage.payload_call_prefix(tenant_id=tenant_id, call_id=call_id)}one.json"
        for call_id in calls
    ]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("DELETE FROM retention_policies WHERE data_category = :h"), {"h": held}
        )
        await session.execute(
            text(
                "INSERT INTO retention_policies (id, tenant_id, data_category, ttl_days, action, "
                "created_at) VALUES (:i, :t, :h, 365, 'delete', now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "h": held},
        )
        await session.execute(text("UPDATE calls SET recording_url = NULL"))
        for call_id, key in zip(calls, keys, strict=True):
            s3.objects[key] = b"x"
            await session.execute(
                text(f"UPDATE calls SET {column} = :k WHERE id = :c"),
                {"k": key, "c": call_id},
            )
    delete = s3.delete_objects

    def refusing(**asked: Any) -> dict[str, Any]:
        wanted = [o for o in asked["Delete"]["Objects"] if o["Key"] != keys[0]]
        delete(Bucket=asked["Bucket"], Delete={"Objects": wanted})
        refused = len(wanted) < len(asked["Delete"]["Objects"])
        return {"Errors": [{"Key": keys[0], "Code": "AccessDenied"}]} if refused else {}

    told: list[str] = []
    monkeypatch.setattr(s3, "delete_objects", refusing)
    monkeypatch.setattr(retention, "SWEEP_BATCH_ROWS", 1)
    monkeypatch.setattr(retention, "alert", lambda _stage, code, **_kw: told.append(code))
    await sweep_tenants([tenant_id])
    async with tenant_session(tenant_id) as session:
        left = (
            await session.execute(text(f"SELECT id FROM calls WHERE {column} IS NOT NULL"))
        ).scalars()
        assert list(left) == [calls[0]]
    assert list(s3.objects) == [keys[0]] and told == ["retention_objects_refused"]


async def test_leads_written_in_the_same_minute_anonymise_without_colliding() -> None:
    """Lead ids are UUIDv7, whose leading hex is a ~65-second timestamp bucket. Two leads of
    one agent written in the same minute must anonymise to two different numbers, or
    `uq_leads_tenant_id_phone_e164_agent_id` refuses the sweep and the tenant's whole
    retention transaction rolls back every night."""
    from apps.api.db.base import uuid7

    tenant_id, agent_id = await _org()
    when = datetime.now(UTC) - timedelta(days=1200)
    async with tenant_session(tenant_id) as session:
        for _ in range(2):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, "
                    "status, data, created_at, updated_at) VALUES (:i, :t, :a, :p, 'Ravi', "
                    "'inbound_call', 'new', '{}'::jsonb, :w, :w)"
                ),
                {
                    "i": uuid7(),
                    "t": tenant_id,
                    "a": agent_id,
                    "p": f"+9198{uuid.uuid4().int % 100000000:08d}",
                    "w": when,
                },
            )

    counts = await sweep_tenant(tenant_id)

    assert counts["leads"] == 2
    remaining = await _row(
        tenant_id,
        "SELECT count(*) FROM leads WHERE left(phone_e164, 9) <> :anon",
        {"anon": retention.ANONYMIZED_PHONE[:9]},
    )
    assert remaining is not None and remaining[0] == 0


async def test_the_sweep_never_leaves_its_tenant_context(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The cheap way to make this fast would be the admin role or an RLS exemption.
    Neither is available to a data-touching job (hard rule 1): the tenant list comes
    from the global routing bridge, and every row it touches is touched inside that
    tenant's session."""
    mine, agent = await _org()
    await _call(mine, agent, days_ago=400)
    neighbour, neighbour_agent = await _org()
    neighbour_call = await _call(neighbour, neighbour_agent, days_ago=400)

    # Not a style point: the enumeration this job used to do went through
    # `admin_session`, and the tempting "make it fast" fix is to widen that further.
    # The module must not hold a handle to any cross-tenant data path at all.
    assert "admin_session" not in vars(retention), "the sweep reacquired a directory-wide session"

    await sweep_tenants([mine])

    survived = await _row(
        neighbour, "SELECT summary FROM calls WHERE id = :c", {"c": neighbour_call}
    )
    assert survived is not None and survived[0] == SUMMARY, "the sweep reached another tenant"


async def _words(tenant_id: uuid.UUID, call_id: uuid.UUID) -> str:
    row = await _row(
        tenant_id, "SELECT text FROM transcript_turns WHERE call_id = :c", {"c": call_id}
    )
    return str(row[0])


async def _summaries(tenant_id: uuid.UUID) -> set[uuid.UUID]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(text("SELECT id FROM calls WHERE summary IS NOT NULL"))
        return set(rows.scalars())


async def _whole_look_was(tenant_id: uuid.UUID, *, days_ago: int) -> None:
    """Move the client's last whole look back, as that many nights would."""
    key = retention._WORDS_MARK_KEY.format(tenant=tenant_id)
    clean_to = json.loads(str(await get_redis().get(key)))[0]
    day = datetime.now(IST).date() - timedelta(days=days_ago)
    await get_redis().set(key, json.dumps([clean_to, day.isoformat()]))


@pytest.mark.parametrize("action", ["anonymize", "delete"])
async def test_an_ordinary_night_reads_the_words_that_came_due_and_not_the_whole_history(
    action: str,
) -> None:
    """Every old call was asked again every night for lines already emptied: at two years of
    calls that alone was longer than the night. What came due is still taken the same night, and
    a line that came late to an old call the next time the whole history is asked."""
    tenant_id, agent_id = await _org()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE retention_policies SET action = :a, ttl_days = 365 "
                "WHERE data_category = 'transcript'"
            ),
            {"a": action},
        )
    old = await _call(tenant_id, agent_id, days_ago=500)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1, "the first look is whole"

    came_due = await _call(tenant_id, agent_id, days_ago=366)
    not_yet = await _call(tenant_id, agent_id, days_ago=364)
    came_late = await _call(tenant_id, agent_id, days_ago=450)
    with _statements() as seen:
        assert (await sweep_tenants([tenant_id]))["transcripts"] == 1
    for asked in ("FROM transcript_turns t JOIN calls c", "c.headline IS NOT NULL"):
        words = [s for s in seen if asked in s]
        assert words and all("c.created_at >= " in s for s in words)
    assert await _words(tenant_id, not_yet) != REDACTED_MARK
    assert await _words(tenant_id, came_late) != REDACTED_MARK
    assert await _summaries(tenant_id) == {not_yet, came_late}

    await _whole_look_was(tenant_id, days_ago=retention.WHOLE_LOOK_EVERY_DAYS)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1
    if action == "anonymize":
        assert [await _words(tenant_id, c) for c in (old, came_due, came_late)] == (
            [REDACTED_MARK] * 3
        )
    assert await _words(tenant_id, not_yet) != REDACTED_MARK
    assert await _summaries(tenant_id) == {not_yet}


async def test_a_shorter_period_takes_every_call_it_makes_due_the_same_night() -> None:
    tenant_id, agent_id = await _org()
    await sweep_tenants([tenant_id])
    calls = [await _call(tenant_id, agent_id, days_ago=days) for days in (300, 200, 100)]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE retention_policies SET ttl_days = 90 WHERE data_category = 'transcript'")
        )
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 3
    assert [await _words(tenant_id, c) for c in calls] == [REDACTED_MARK] * 3


async def test_a_night_cut_short_does_not_count_as_a_whole_look(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _org()
    for days in (900, 800, 700):
        await _call(tenant_id, agent_id, days_ago=days)
    monkeypatch.setattr(retention, "TENANT_ROW_BUDGET", 1)
    monkeypatch.setattr(retention, "SWEEP_BATCH_ROWS", 1)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1
    monkeypatch.undo()
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 2


async def test_without_its_mark_a_client_is_looked_at_whole(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A store that is down, or a mark that does not read, costs time and skips nothing."""
    tenant_id, agent_id = await _org()
    await sweep_tenants([tenant_id])
    key = retention._WORDS_MARK_KEY.format(tenant=tenant_id)
    await get_redis().set(key, "not a mark")
    await _call(tenant_id, agent_id, days_ago=500)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1

    def _down() -> Any:
        raise OSError("no store")

    monkeypatch.setattr(retention, "get_redis", _down)
    await _call(tenant_id, agent_id, days_ago=600)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1


async def test_the_clients_whole_looks_fall_on_different_nights() -> None:
    """All on one night would put the cost back on that night."""
    today = datetime.now(IST).date()
    marked = json.dumps([datetime.now(UTC).isoformat(), (today - timedelta(days=1)).isoformat()])
    whole = 0
    for n in range(14):
        tenant_id = uuid.UUID(int=(uuid.uuid4().int // 14) * 14 + n)
        await get_redis().set(retention._WORDS_MARK_KEY.format(tenant=tenant_id), marked, ex=60)
        whole += await retention._words_from(tenant_id, today) is None
    assert whole == 14 // retention.WHOLE_LOOK_EVERY_DAYS


# --------------------------------------------------- 2. the derived copies (policy)


async def test_the_summary_written_from_a_transcript_ages_out_with_the_transcript() -> None:
    """SEC-COMP §4 promises a transcript retention limit. `calls.summary` is model-written
    prose about what the caller said — the same personal data in fewer words — so a
    sweep that anonymized the turns and left the summary made that promise false."""
    tenant_id, agent_id = await _org()
    call_id = await _call(tenant_id, agent_id, days_ago=400)

    counts = await sweep_tenant(tenant_id)

    row = await _row(
        tenant_id,
        "SELECT c.summary, t.text FROM calls c JOIN transcript_turns t ON t.call_id = c.id "
        "WHERE c.id = :c",
        {"c": call_id},
    )
    assert row is not None
    assert row[1] == REDACTED_MARK, "the transcript aged out"
    assert row[0] is None, "the summary of that transcript outlived it"
    assert counts["summaries"] == 1


async def test_crm_fields_outlive_the_transcript_and_expire_on_the_lead_clock() -> None:
    """The other half of the decision, and the one that protects the client: the
    extraction payload is their CRM. It must NOT vanish when the raw transcript does —
    that is much of what they bought — and it must not live forever either. It expires
    under the `lead` policy, the category that already governs this class of record.
    """
    tenant_id, agent_id = await _org()
    # Past the transcript TTL (365d), well inside the lead TTL (1095d).
    call_id = await _call(tenant_id, agent_id, days_ago=400, extraction_days_ago=400)

    await sweep_tenant(tenant_id)

    kept = await _row(
        tenant_id, "SELECT data FROM call_extractions WHERE call_id = :c", {"c": call_id}
    )
    assert kept is not None and kept[0].get("callback"), (
        "the client's CRM fields were deleted on the transcript clock"
    )

    # Now age the same row past the lead TTL and sweep again.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE call_extractions SET updated_at = now() - interval '1200 days' "),
        )
    counts = await sweep_tenant(tenant_id)

    gone = await _row(
        tenant_id, "SELECT data FROM call_extractions WHERE call_id = :c", {"c": call_id}
    )
    assert gone is not None and gone[0] == {}, (
        "the caller's name and callback number outlived every retention promise made about them"
    )
    assert counts["extractions"] == 1


async def test_the_derived_copies_follow_the_policy_row_not_a_hardcoded_rule(
    s3: FakeS3,
) -> None:
    """`data_category` is the vocabulary. A tenant whose transcript policy is absent (a
    BFSI overlay, a bespoke DPA) keeps its summaries — the sweep has no opinion of its
    own about what to erase."""
    tenant_id, agent_id = await _org()
    call_id = await _call(tenant_id, agent_id, days_ago=400)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("DELETE FROM retention_policies WHERE data_category = 'transcript'")
        )

    counts = await sweep_tenant(tenant_id)

    row = await _row(
        tenant_id,
        "SELECT c.summary, t.text FROM calls c JOIN transcript_turns t ON t.call_id = c.id "
        "WHERE c.id = :c",
        {"c": call_id},
    )
    assert row is not None and row[0] == SUMMARY and row[1] != REDACTED_MARK
    assert counts["summaries"] == 0 and counts["transcripts"] == 0
    # And the categories the tenant DOES have a policy for still ran.
    assert counts["recordings"] == 1


async def test_every_derived_copy_is_governed_by_a_category_a_tenant_actually_has() -> None:
    """`DERIVED_COPIES` is the declaration a compliance reviewer reads. It is only true
    if every category it names is a real `retention_policies` category with a seeded
    default — a copy filed under a category no tenant has would be a copy nothing ever
    expires. (This is also the guard on inventing a `summary` category: the CHECK
    constraint enumerates the four, so a fifth is a migration, not a constant.)"""
    tenant_id, _ = await _org()
    async with tenant_session(tenant_id) as session:
        categories = {
            str(row[0])
            for row in (
                await session.execute(text("SELECT data_category FROM retention_policies"))
            ).all()
        }

    assert set(retention.DERIVED_COPIES) <= categories
    assert retention.DERIVED_COPIES["transcript"] == (
        "calls.summary+summary_local+headline+next_step+goal_reason+insights+notes_local",
        "transcript_turns.text_en",
        "recording_hearings.words",
        # The knowledge-gap quote columns hold the caller's own sentences, copied out of
        # `transcript_turns.text_redacted` by the gap detector. They were in NO category,
        # which is exactly the condition this test names: a copy nothing expires. Filed
        # under `transcript` because that is the category owning the words they came from,
        # not a fifth category — see this test's own docstring on why a fifth is a
        # migration rather than a constant.
        "knowledge_gap_occurrences.question_redacted",
        "knowledge_gaps.example_question_redacted",
        # A model's rewording of that question, kept by topic with no call to age by.
        "teach_questions.question+topic+draft",
        # THE VECTOR AND THE LEXEMES (D-503). `caller_chunks` stores no content and is
        # still a copy of the transcript: an embedding is derived from the text by a
        # deterministic function of it and is substantially invertible, and `tsv` is
        # literally the caller's words as lexemes.
        #
        # `caller_memories.fact` AND the caller-memory scope's chunks were HERE until
        # D-507, on the argument that a memory is distilled from what the caller said —
        # plus this test's own point, that a fifth category is a migration and a number the
        # founder has to give. Both halves of that were answered (180/`delete`, migration
        # `e1a4d70c9b52`), which left the argument's weakest half standing alone: the
        # PURPOSE of a memory is to outlive the call, so the call's clock was the wrong one
        # rather than a convenient one. They are asserted under `caller_memory` below.
        "caller_chunks.tsv+embedding (transcript scopes)",
        # THE HANDOVER BRIEF (D-533), which was in no category either and is the same
        # class of thing as the gap quotes above: `workers/handoff.py` writes a model's
        # `reason` and `summary` about a live conversation, redacted on write — and
        # redaction removes identifiers from a sentence, not the sentence. Filed under
        # `transcript` because it paraphrases the turns, for this test's own reason.
        "handoff_attempts.reason+summary",
        # THE PROMISED CALL-BACK (18 Sep 2026), which had no clock of any kind and aged out
        # NEVER: a number plus a model-written note about what one caller asked for, kept
        # for a person who may never be rung. Filed under `transcript` rather than `lead`
        # for precisely this tuple's reason — the note paraphrases one conversation, and on
        # the `lead` clock it would outlive the conversation it came from by three times,
        # which is the failure `DERIVED_COPIES` exists to prevent.
        "scheduled_callbacks.phone_e164+note",
        # The caller's own lines in a test saved from their call, and in the runs that asked it.
        "agent_test_cases.caller_lines+last_result",
        "agent_test_runs.scenarios+results+trial_results",
        "call_test_case_drafts.expected+title",
    )
    assert retention.DERIVED_COPIES["caller_memory"] == (
        "caller_chunks.tsv+embedding (caller memory scope)",
        "caller_memories.fact",
    )
    assert retention.DERIVED_COPIES["lead"] == (
        "call_extractions.data+campaign_answer",
        # What the agent would open with for a few people called again (D-1413).
        "campaigns.again_aim",
        # The delivered webhook body (D-23): the client's CRM payload in object storage,
        # governed by the `lead` policy the tenant already has.
        "webhook_deliveries.payload_ref",
        # The same projection table under the CRM clock: a lead's chunks are the same class
        # of thing as `call_extractions.data`. One table, two clocks, decided by the row's
        # own `retention_category` — which the projection registry sets from
        # `models.SUBJECT_RETENTION`, so a scope cannot choose its own.
        "caller_chunks.tsv+embedding (lead scope)",
        # THE UPLOADED CONTACT LIST (18 Sep 2026), the other store that aged out never: a
        # name, a number and the client's own pasted columns for people who MAY NEVER HAVE
        # BEEN DIALLED. The same class of data as `leads.data`, so the same clock — and a
        # clause in `retention_uploaded_and_promised_test` fails the day somebody merges
        # this with the call-back above under one category.
        "campaign_contacts.phone_e164+name+custom",
        # The same people one step earlier, on a raw list nobody has added yet (D-1313).
        "contact_list_rows.cells+phone_e164+name+details",
        # A Follow-up run's copy of the number it calls (D-940): the lead's number, so the
        # lead's clock.
        "follow_up_runs.phone_e164",
        "appointments.phone_e164+name+wanted_words",
        "notification_deliveries.title+detail",
        "team_alerts.reasons",
        "outbox_messages.payload (failed)",
        # Not before the account's longest period, so an erasure can still find the call.
        "calls.from_e164+to_e164",
    )


async def test_a_longer_transcript_ttl_keeps_the_summary_for_exactly_as_long() -> None:
    """The summary's clock IS the transcript policy's ttl_days, not a constant that
    happens to match the default."""
    tenant_id, agent_id = await _org()
    call_id = await _call(tenant_id, agent_id, days_ago=400)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE retention_policies SET ttl_days = 730 WHERE data_category = 'transcript'")
        )

    await sweep_tenant(tenant_id)
    row = await _row(tenant_id, "SELECT summary FROM calls WHERE id = :c", {"c": call_id})
    assert row is not None and row[0] == SUMMARY, "a 730-day policy erased a 400-day-old call"


# --------------------------------------------------- the fleet-wide wall clock


class _Alerts:
    """The shape `tests/worker_fleet_walk_test.py` uses, for the same reason: what matters
    is which alert code reached an operator, not how it was formatted."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, str]] = []

    def __call__(self, kind: str, code: str, *, detail: str = "", **kw: Any) -> None:
        self.calls.append((kind, code, detail))


def _spent_budget() -> WalkBudget:
    """A budget with nothing left. Monkeypatched rather than the clock wound forward: the
    property under test is that the walk NOTICES and says so, not that 180 seconds is the
    right number, which is a fact about a machine."""
    return WalkBudget(timedelta(seconds=0))


async def test_the_sweep_is_bounded_by_a_wall_clock_and_not_only_by_rows() -> None:
    """`TENANT_ROW_BUDGET` bounds ONE TENANT. Nothing bounded the fleet: the loop was
    `for tenant_id in tenant_ids` with no deadline, so at 03:45 arq's `asyncio.wait_for`
    cancelled the tick with `TimeoutError` — not one of the three exceptions `retry_jobs`
    honours, so the job finished on its first attempt whatever `max_tries` said. The tail
    of an ORDERED tenant list was therefore never swept, the same tenants every night.

    A spent budget must stop the walk BEFORE the first tenant session: this asserts on
    tenants that do not exist, so a walk that opened one would fail rather than pass.
    """
    ghosts = [uuid.uuid4() for _ in range(3)]

    totals = await sweep_tenants(ghosts, budget=_spent_budget())

    assert totals["tenants_scanned"] == 0, totals
    assert totals["tenants_unreached"] == 3, (
        "the tick must count the tenants it never asked — every other number it "
        f"reports is a floor without it: {totals}"
    )
    assert totals["tenants_failed"] == 0, "unreached is not failed, and the fixes differ"


async def test_a_truncated_sweep_reaches_an_operator(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The silence this closes. `apply_retention`'s only alarm counted FAILURES and sits
    after the sweep returns, so a tick killed by arq never ran it at all — a legal
    obligation going undischarged with nothing red anywhere.
    """
    alerts = _Alerts()
    monkeypatch.setattr(retention, "alert", alerts)
    monkeypatch.setattr(retention, "WalkBudget", lambda *a, **k: _spent_budget())
    tenants = [uuid.uuid4(), uuid.uuid4()]

    async def _tenants() -> list[uuid.UUID]:
        return tenants

    monkeypatch.setattr(retention, "_due_tenants", _tenants)

    await retention.apply_retention({})

    fired = [call[1] for call in alerts.calls]
    assert "retention_sweep_truncated" in fired, (
        f"the sweep stopped part-way through the fleet and said nothing: {fired}"
    )
    # NOT the failure alarm: nothing failed, the walk never got there, and the two have
    # different answers (retry vs. the fleet has outgrown one night's window).
    assert "retention_sweep_incomplete" not in fired, fired
    detail = next(call[2] for call in alerts.calls if call[1] == "retention_sweep_truncated")
    assert "2 tenant(s)" in detail and "never swept" in detail, detail


async def test_a_complete_sweep_does_not_alarm(monkeypatch: pytest.MonkeyPatch) -> None:
    """The other half, and the one that keeps the alarm worth reading: a walk that
    finished the fleet inside its budget must be silent. An alarm that fires on a healthy
    night is an alarm nobody opens on the night it matters."""
    alerts = _Alerts()
    monkeypatch.setattr(retention, "alert", alerts)
    tenant_id, agent_id = await _org()
    await _call(tenant_id, agent_id, days_ago=400)

    async def _tenants() -> list[uuid.UUID]:
        return [tenant_id]

    monkeypatch.setattr(retention, "_due_tenants", _tenants)
    await retention.apply_retention({})

    assert [call[1] for call in alerts.calls] == []
