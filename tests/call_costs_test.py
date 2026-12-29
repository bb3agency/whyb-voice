"""What a minute of call costs us, by week, month, voice and part (D-1325, `billing/call_costs`)."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx
import pytest
from apps.api.billing import call_costs
from apps.api.billing.call_costs import Costs, DayCosts, Rise
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.workers import call_costs as worker
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.conftest import create_org_with_receptionist
from tests.spend_attribution_test import _make_admin

pytestmark = pytest.mark.rls

#: Years ahead of every other test's rows and prices, whose tables nobody may clear.
DAY = date(2041, 3, 5)
AT = datetime(2041, 3, 5, 6, 30, tzinfo=UTC)
D = Decimal


async def _client(name: str = "Costs Clinic") -> tuple[uuid.UUID, uuid.UUID]:
    made = await create_org_with_receptionist(
        name=name,
        slug=f"costs-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    return uuid.UUID(str(made["id"])), uuid.UUID(str(made["agent_id"]))


async def _use(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    call_id: uuid.UUID | None,
    unit: str,
    qty: str,
    price: str | None,
    meta: dict[str, Any] | None = None,
    at: datetime = AT,
) -> None:
    await session.execute(
        text(
            "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, unit_cost_paid, "
            "occurred_at, meta, created_at, ref) VALUES (:i, :t, :c, :u, :q, "
            "CAST(:p AS numeric), :at, CAST(:m AS jsonb), now(), :r)"
        ),
        {
            "i": uuid7(),
            "t": tenant_id,
            "c": call_id,
            "u": unit,
            "q": D(qty),
            "p": price,
            "at": at,
            "m": json.dumps(meta or {}),
            "r": None if call_id else f"assist:{uuid.uuid4()}",
        },
    )


async def _call(session: AsyncSession, tenant_id: uuid.UUID, agent_id: uuid.UUID) -> uuid.UUID:
    call_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
            "created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', 'completed', now(), now())"
        ),
        {"i": call_id, "t": tenant_id, "a": agent_id, "e": f"pipecat:{call_id}"},
    )
    return call_id


async def _attest(session: AsyncSession, rate_key: str, price: str) -> None:
    operator = uuid.uuid4()
    await session.execute(
        text(
            "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
            "VALUES (:i, 'Ops', 'operator', now(), now())"
        ),
        {"i": operator},
    )
    await session.execute(
        text(
            "INSERT INTO platform_engine_minute_prices (engine, rate_key, effective_from, "
            "inr_per_min, attested_by, source_note, includes_hosting) "
            "VALUES ('pipecat', :k, :at, :p, :by, 'test', true)"
        ),
        {"k": rate_key, "at": AT - timedelta(days=1), "p": D(price), "by": operator},
    )


async def _days(session: AsyncSession, tenant_id: uuid.UUID) -> DayCosts:
    return await call_costs.tenant_day_costs(
        session, tenant_id=tenant_id, since=AT - timedelta(days=2), until=AT + timedelta(days=2)
    )


# --- one account's rows -------------------------------------------------------------------------


async def test_every_row_of_a_call_is_counted_with_its_minutes_and_under_its_part() -> None:
    tenant_id, agent_id = await _client()
    next_day = AT + timedelta(days=1)
    async with tenant_session(tenant_id) as session:
        call = await _call(session, tenant_id, agent_id)
        meta = {
            "voice_tier": "studio",
            "engine": "pipecat",
            "engine_rate_key": "byok_llm_voice",
            "billed_minutes": "2",
            "tts_characters": 1000,
        }
        await _use(session, tenant_id, call, "telephony_s", "100", None, meta)
        await _use(session, tenant_id, call, "platform_min", "1.6667", "1.8", meta)
        await _use(session, tenant_id, call, "tts_kchars", "1", "4.84", meta)
        await _use(session, tenant_id, call, "llm_ktok_in", "10", "0.02", meta)
        await _use(session, tenant_id, call, "llm_10ktok_cached_in", "2", "0.03", meta)
        await _use(session, tenant_id, call, "llm_ktok_out", "1", "0.14", meta)
        heard = {**meta, "kind": "backup_provider", "unit": "min", "backup_component": "hearing"}
        await _use(session, tenant_id, call, "other", "2", "0.177", heard)
        # Said a day later, and still this call's: a late report of its voice, and its summary.
        late = {"kind": "late_report", "paid_for": "call", "unit": "tts_kchars"}
        await _use(session, tenant_id, call, "other", "0.5", "4.84", late, next_day)
        summary = {"call_id": str(call), "feature": "call_extraction"}
        await _use(session, tenant_id, None, "ai_assist_ktok_in", "4", "0.015", summary, next_day)
        # Nobody's call: rent, and an assistant question.
        await _use(session, tenant_id, None, "ai_assist_ktok_in", "9", "1", {"feature": "pip"})
        await _use(session, tenant_id, None, "number_rental", "1", "200")
        days = await _days(session, tenant_id)
        await session.rollback()
    assert set(days) == {(DAY, "studio"), (DAY, "fixed")}
    costs = days[DAY, "studio"]
    assert (costs.calls, costs.minutes, costs.unpriced) == (1, D(2), 0)
    assert costs.voice_inr == D("7.26")
    assert costs.voice_kchars == D(1)
    assert costs.service_inr == D("3.00006")
    assert costs.thinking_inr == D("0.40")
    assert costs.thinking_ktok == D(31)
    assert costs.hearing_inr == D("0.354")
    assert costs.after_inr == D("0.060")
    assert days[DAY, "fixed"] == Costs(service_inr=D(200))


async def test_a_clear_minutes_price_gives_up_the_voice_it_holds() -> None:
    tenant_id, agent_id = await _client()
    async with tenant_session(tenant_id) as session:
        await _attest(session, "studio", "3.15")
        await _attest(session, "byok_llm_voice", "1.98")
        call = await _call(session, tenant_id, agent_id)
        meta = {
            "voice_tier": "clear",
            "engine": "pipecat",
            "engine_rate_key": "studio",
            "billed_minutes": "1",
        }
        await _use(session, tenant_id, call, "telephony_s", "60", None, meta)
        await _use(session, tenant_id, call, "platform_min", "1", "3.15", meta)
        # One cheaper than the voice in it can only be all voice, never a cost below nothing.
        other = await _call(session, tenant_id, agent_id)
        await _use(session, tenant_id, other, "telephony_s", "60", None, meta)
        await _use(session, tenant_id, other, "platform_min", "1", "1.00", meta)
        costs = (await _days(session, tenant_id))[DAY, "clear"]
        dear = await call_costs.dearest_calls(
            session,
            tenant_id=tenant_id,
            since=AT - timedelta(days=1),
            until=AT + timedelta(days=1),
            kind="clear",
            limit=1,
        )
        none = await call_costs.dearest_calls(
            session,
            tenant_id=tenant_id,
            since=AT - timedelta(days=1),
            until=AT + timedelta(days=1),
            kind="studio",
            limit=5,
        )
        await session.rollback()
    assert (costs.voice_inr, costs.service_inr) == (D("2.17"), D("1.98"))
    assert [(call_.call_id, call_.per_min) for call_ in dear] == [(call, D("3.15"))]
    assert none == []


async def test_a_call_with_a_part_nobody_priced_is_said_to_be_short() -> None:
    tenant_id, agent_id = await _client()
    async with tenant_session(tenant_id) as session:
        call = await _call(session, tenant_id, agent_id)
        await _use(session, tenant_id, call, "telephony_s", "30", None, {"billed_minutes": "0.5"})
        await _use(session, tenant_id, call, "tts_kchars", "1", None, {})
        costs = (await _days(session, tenant_id))[DAY, "clear"]
        await session.rollback()
    assert (costs.unpriced, costs.voice_kchars, costs.total_inr) == (1, D(1), D(0))


# --- the hourly job ------------------------------------------------------------------------------


@pytest.fixture
async def table() -> AsyncIterator[None]:
    """The derived table empty before and after: it is made again from the ledger."""
    async with untenanted_session() as session:
        await session.execute(text("DELETE FROM platform_call_costs"))
    yield
    async with untenanted_session() as session:
        await session.execute(text("DELETE FROM platform_call_costs"))


async def _keep(days: DayCosts, since: date) -> None:
    async with untenanted_session() as session:
        await call_costs.replace_days(session, days, since=since)


@pytest.mark.usefixtures("table")
async def test_the_job_replaces_recent_days_and_leaves_older_ones(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    today = call_costs.ist_today(datetime.now(UTC))
    old, gone = today - timedelta(days=200), today - timedelta(days=1)
    held = {(old, "clear"): Costs(1, D(5), D(9)), (gone, "clear"): Costs(1, D(5), D(9))}
    await _keep(held, old)
    a, _ = await _client("Costs A")
    b, _ = await _client("Costs B")
    asked: list[datetime] = []

    async def day_costs(session: Any, *, tenant_id: uuid.UUID, since: datetime, until: datetime):
        asked.append(since)
        return {(today, "studio"): Costs(1, D(2), D(3))} if tenant_id in (a, b) else {}

    monkeypatch.setattr(call_costs, "tenant_day_costs", day_costs)
    await worker.refresh_call_costs({})
    async with untenanted_session() as session:
        days, made = await call_costs.held_days(session, since=old)
    # Two accounts added together, yesterday's stale figure gone, and the old day as it was.
    assert days == {
        (old, "clear"): Costs(1, D(5), D(9)),
        (today, "studio"): Costs(2, D(4), D(6)),
    }
    assert made is not None
    assert call_costs.ist_today(asked[0]).day == 1


@pytest.mark.usefixtures("table")
async def test_one_account_that_cannot_be_read_stores_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _client()

    async def broken(*_: Any, **__: Any) -> DayCosts:
        raise RuntimeError("no connection")

    monkeypatch.setattr(call_costs, "tenant_day_costs", broken)
    with pytest.raises(RuntimeError):
        await worker.refresh_call_costs({})
    async with untenanted_session() as session:
        assert (await call_costs.held_days(session, since=date(2020, 1, 1))) == ({}, None)


@pytest.mark.usefixtures("table")
async def test_the_first_run_counts_everything_there_ever_was(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _client()
    asked: list[datetime] = []

    async def none(session: Any, *, since: datetime, **_: Any) -> DayCosts:
        asked.append(since)
        return {}

    monkeypatch.setattr(call_costs, "tenant_day_costs", none)
    await worker.refresh_call_costs({})
    assert asked[0].year == 2020


# --- why a minute moved --------------------------------------------------------------------------


def _both(clear: Costs | None = None, studio: Costs | None = None) -> dict[str, Costs]:
    a, b = clear or Costs(), studio or Costs()
    return {"clear": a, "studio": b, "all": a + b}


def test_a_dearer_character_and_more_characters_are_told_apart() -> None:
    before = Costs(1, D(10), voice_inr=D(20), voice_kchars=D(5))
    price = call_costs.part_change(
        Costs(1, D(10), voice_inr=D(26), voice_kchars=D(5)), before, "voice"
    )
    use = call_costs.part_change(
        Costs(1, D(10), voice_inr=D(26), voice_kchars=D("6.5")), before, "voice"
    )
    assert (price.pct, price.because) == (D("30.0"), "price")
    assert (use.pct, use.because) == (D("30.0"), "use")
    # A part charged by the minute has no count to blame, and a paisa is no change.
    service = call_costs.part_change(
        Costs(1, D(10), service_inr=D(30)), Costs(1, D(10), service_inr=D(20)), "service"
    )
    assert (service.pct, service.because) == (D("50.0"), None)
    same = call_costs.part_change(
        Costs(1, D(10), voice_inr=D("20.1"), voice_kchars=D(5)), before, "voice"
    )
    assert (same.because, same.same, price.same) == (None, True, False)


def test_more_studio_calls_are_not_a_price_rise() -> None:
    clear, studio = Costs(1, D(10), service_inr=D(30)), Costs(1, D(10), service_inr=D(50))
    before = _both(Costs(1, D(90), service_inr=D(270)), Costs(1, D(10), service_inr=D(50)))
    moved = call_costs.minute_change(_both(clear, studio), before, "all")
    assert (moved.total.because, moved.moved) == ("mix", None)
    # The same calls each dearer than before: that is not the mix, and the part is named.
    dearer = _both(Costs(1, D(90), thinking_inr=D(90), service_inr=D(270)), before["studio"])
    said = call_costs.minute_change(dearer, before, "all")
    assert (said.total.because, said.moved) == (None, "thinking")
    # Studio had no calls to compare with, so the mix is not blamed.
    first = call_costs.minute_change(_both(clear, studio), _both(clear), "all")
    assert first.total.because is None


def test_no_minutes_is_no_figure_and_not_nothing() -> None:
    change = call_costs.minute_change(_both(), _both(Costs(1, D(1), D(3))), "clear")
    assert (change.total.now, change.total.pct, change.moved) == (None, None, None)


# --- weeks and months ----------------------------------------------------------------------------


def test_weeks_start_on_monday_and_stand_beside_the_four_before() -> None:
    weeks = call_costs.spans("week", today=date(2026, 12, 29))  # a Tuesday
    assert len(weeks) == 12
    last, before = weeks[-1]
    assert (last.first, last.last) == (date(2026, 12, 28), date(2027, 1, 3))
    assert (before.first, before.last) == (date(2026, 11, 30), date(2026, 12, 27))


def test_months_stand_beside_the_month_before() -> None:
    months = call_costs.spans("month", today=date(2027, 1, 31))
    assert [span.first for span, _ in months][:2] == [date(2026, 2, 1), date(2026, 3, 1)]
    last, before = months[-1]
    assert (last.first, last.last) == (date(2027, 1, 1), date(2027, 1, 31))
    assert (before.first, before.last) == (date(2026, 12, 1), date(2026, 12, 31))


# --- the morning's check -------------------------------------------------------------------------

TODAY = date(2026, 12, 29)


def _weeks(now: Costs, usual: Costs, kind: str = "studio") -> DayCosts:
    return {(TODAY - timedelta(days=3), kind): now, (TODAY - timedelta(days=20), kind): usual}


def _rises(days: DayCosts, over: str = "10", minutes: str = "30") -> list[Rise]:
    return call_costs.rises(days, today=TODAY, over_pct=D(over), min_minutes=D(minutes))


def test_a_minute_dearer_than_allowed_is_found_with_the_part_that_did_it() -> None:
    usual = Costs(9, D(100), voice_inr=D(200), voice_kchars=D(50), service_inr=D(200))
    now = Costs(9, D(100), voice_inr=D(260), voice_kchars=D(65), service_inr=D(200))
    whole, part = _rises(_weeks(now, usual))
    assert (whole.part, whole.pct, whole.change.because) == (None, D("15.0"), "use")
    assert (part.part, part.pct) == ("voice", D("30.0"))
    assert _rises(_weeks(now, usual), over="31") == []


def test_today_is_not_judged_and_few_minutes_are_no_measure() -> None:
    usual = Costs(9, D(100), service_inr=D(200))
    dear = Costs(9, D(40), service_inr=D(200))
    assert _rises(_weeks(dear, usual))
    assert _rises(_weeks(dear, usual), minutes="41") == []
    assert _rises({(TODAY, "studio"): dear, (TODAY - timedelta(days=20), "studio"): usual}) == []


def test_a_small_part_that_doubled_is_no_alarm() -> None:
    usual = Costs(9, D(100), service_inr=D(300), hearing_inr=D(2))
    now = Costs(9, D(100), service_inr=D(300), hearing_inr=D(4))
    assert _rises(_weeks(now, usual)) == []


@pytest.mark.usefixtures("table")
async def test_the_check_alarms_once_for_all_and_clears(monkeypatch: pytest.MonkeyPatch) -> None:
    raised: list[tuple[str, str]] = []
    cleared: list[str] = []
    monkeypatch.setattr(worker, "alert", lambda _s, code, *, detail: raised.append((code, detail)))
    monkeypatch.setattr(worker, "resolve_alert", lambda _s, code: cleared.append(code))
    today = call_costs.ist_today(datetime.now(UTC))
    usual = Costs(9, D(100), voice_inr=D(200), voice_kchars=D(50))
    days = {
        (today - timedelta(days=3), "studio"): Costs(
            9, D(100), voice_inr=D(260), voice_kchars=D(50)
        ),
        (today - timedelta(days=20), "studio"): usual,
    }
    await _keep(days, date(2020, 1, 1))
    assert await worker.check_call_costs({}) == "rose:2"
    [(code, detail)] = raised
    assert code == "call_cost_rose"
    assert "On Studio, a minute cost 2.60 rupees" in detail
    assert "30.0% more" in detail
    assert "The price we pay for it went up." in detail
    assert cleared == []
    monkeypatch.setattr(get_settings(), "call_cost_rise_pct", 50)
    assert await worker.check_call_costs({}) == "as_usual"
    assert cleared == ["call_cost_rose"]


# --- the page ------------------------------------------------------------------------------------

PATH = "/v1/admin/spend/cost-per-minute"


async def _get(path: str, token: str) -> httpx.Response:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
        return await http.get(path, headers={"Authorization": f"Bearer {token}"})


@pytest.mark.usefixtures("table")
async def test_the_page_says_each_months_cost_price_and_change() -> None:
    today = call_costs.ist_today(datetime.now(UTC))
    last_month = today.replace(day=1) - timedelta(days=1)
    await _keep(
        {
            (last_month, "studio"): Costs(2, D(10), voice_inr=D(20), voice_kchars=D(5)),
            (today, "studio"): Costs(3, D(10), voice_inr=D(15), voice_kchars=D(5), unpriced=1),
            (today, "fixed"): Costs(service_inr=D(200)),
        },
        date(2020, 1, 1),
    )
    answer = await _get(f"{PATH}?unit=month", await _make_admin())
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert len(body["periods"]) == 12
    now = body["periods"][-1]
    assert (now["running"], now["fixed_inr"]) == (True, "200.0000")
    studio = now["studio"]
    assert (studio["inr_per_min"], studio["before_inr_per_min"]) == ("1.5000", "2.0000")
    assert (studio["change_pct"], studio["because"], studio["moved"]) == ("-25.0", "price", "voice")
    assert Decimal(studio["keeps_inr_per_min"]) == Decimal(studio["sells_inr_per_min"]) - D("1.5")
    assert studio["unpriced_calls"] == 1
    assert now["clear"]["inr_per_min"] is None
    assert now["all"]["sells_inr_per_min"] is None
    assert body["rise"] is None
    weekly = await _get(f"{PATH}?unit=week", await _make_admin())
    assert weekly.json()["unit"] == "week"


@pytest.mark.usefixtures("table")
async def test_the_page_says_what_rose() -> None:
    today = call_costs.ist_today(datetime.now(UTC))
    await _keep(
        {
            (today - timedelta(days=2), "clear"): Costs(9, D(50), service_inr=D(200)),
            (today - timedelta(days=15), "clear"): Costs(9, D(50), service_inr=D(150)),
        },
        date(2020, 1, 1),
    )
    rise = (await _get(PATH, await _make_admin())).json()["rise"]
    assert (rise["voice"], rise["part"], rise["rise_pct"]) == ("clear", None, "33.3")
    assert (rise["inr_per_min"], rise["usual_inr_per_min"]) == ("4.0000", "3.0000")


async def test_the_dearest_calls_are_listed_over_every_client() -> None:
    # A day of its own each run: the ledger keeps what a run writes.
    at = AT + timedelta(days=365 + uuid.uuid4().int % 15_000)
    day = f"start={at:%Y-%m-%d}&end={at:%Y-%m-%d}"
    tenant_id, agent_id = await _client("Costs Dear")
    async with tenant_session(tenant_id) as session:
        call = await _call(session, tenant_id, agent_id)
        meta = {"voice_tier": "studio"}
        await _use(session, tenant_id, call, "telephony_s", "60", None, meta, at)
        await _use(session, tenant_id, call, "platform_min", "1", "987.5", meta, at)
    token = await _make_admin()
    body = (await _get(f"{PATH}/calls?{day}", token)).json()
    first = body["calls"][0]
    assert (first["tenant_id"], first["client"]) == (str(tenant_id), "Costs Dear")
    assert (first["voice"], first["minutes"], first["inr_per_min"]) == ("studio", "1", "987.5000")
    clear = await _get(f"{PATH}/calls?{day}&voice=clear", token)
    assert clear.json()["calls"] == []


@pytest.mark.parametrize(
    "days", ["start=2041-03-05&end=2041-03-04", "start=2041-01-01&end=2041-03-04"]
)
async def test_a_stretch_nobody_can_mean_is_refused(days: str) -> None:
    answer = await _get(f"{PATH}/calls?{days}", await _make_admin())
    assert answer.status_code == 422
    assert answer.json()["type"].endswith("/cost_per_minute_days")
