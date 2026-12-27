"""What is left at each outside service, when somebody is told, and the page's reads and writes
(`ops/balance_*`, D-1168)."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx
import pytest
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.api.ops import balance_reading, balance_watch, carrier_balance, service_changes
from apps.api.ops.balance_models import OutsideServiceEntry
from apps.api.ops.balance_reading import (
    Allowance,
    Left,
    Levels,
    Spent,
    _filled_on,
    _period,
    judge,
    start_of,
)
from apps.api.ops.balance_registry import EMAIL_SERVICE, WHATSAPP_SERVICE, services
from apps.api.ops.service_changes import Judged, settle
from apps.workers import balances
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.call_fixtures import forget_outside_services
from tests.dispatch_budget_test import _tenant

NOW = datetime(2026, 12, 20, 11, 0, tzinfo=UTC)
LEVELS = Levels(Decimal(200), Decimal(75), 7, 2)


@pytest.fixture(autouse=True)
async def _clean(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    await forget_outside_services()
    yield
    await forget_outside_services()


def _judged(key: str, left: Left, before: str = "not_known") -> Judged:
    return judge(services()[key], left, LEVELS, before=before, now=NOW)


# --- judging ------------------------------------------------------------------------------------


def test_the_two_that_carry_warnings_are_on_the_list() -> None:
    assert {EMAIL_SERVICE, WHATSAPP_SERVICE} <= services().keys()


@pytest.mark.parametrize(
    ("left", "pace", "state", "days"),
    [
        ("1000", "10", "fine", "100.0"),
        ("1000", None, "fine", None),
        ("199.99", "1", "low", "199.9"),
        ("1000", "150", "low", "6.6"),
        ("1000", "600", "very_low", "1.6"),
        ("74", "0.10", "very_low", "740.0"),
    ],
)
def test_rupees_or_days_whichever_comes_first(
    left: str, pace: str | None, state: str, days: str | None
) -> None:
    found = _judged("gemini", Left("estimate", Decimal(left), pace=pace and Decimal(pace)))
    assert found.state == state
    assert found.days_left == (days and Decimal(days))


def test_an_estimate_never_says_a_service_has_run_out_and_a_reading_does() -> None:
    guessed = _judged("gemini", Left("estimate", Decimal("-12.26"), pace=Decimal(4)))
    assert (guessed.state, guessed.left_text) == ("very_low", "About ₹0")
    read = _judged("plivo", Left("read", Decimal(0)))
    assert (read.state, read.why) == ("out", "credit")
    later = _judged("plivo", Left("read", Decimal(0), billed_after=True))
    assert later.state != "out"


def test_what_nobody_knows_is_never_fine() -> None:
    assert _judged("sarvam", Left()).state == "not_known"
    assert _judged("server", Left()).state == "not_known"


def test_a_figure_that_hovers_at_a_level_is_not_told_of_again_and_again() -> None:
    assert _judged("gemini", Left("estimate", Decimal(205)), "low").state == "low"
    assert _judged("gemini", Left("estimate", Decimal(205)), "fine").state == "fine"
    assert _judged("gemini", Left("estimate", Decimal(230)), "low").state == "fine"


def test_an_allowance_that_is_filled_again_first_is_fine() -> None:
    def left(used: int, pace: int, resets: date) -> Left:
        return Left(
            "estimate",
            allowance=Allowance(Decimal(used), Decimal(1000), resets),
            pace=Decimal(pace),
        )

    assert _judged("cartesia", left(700, 100, date(2026, 12, 22))).state == "fine"
    assert _judged("cartesia", left(700, 100, date(2027, 1, 10))).state == "low"
    assert _judged("cartesia", left(960, 1, date(2026, 12, 22))).state == "very_low"


def test_a_date_warns_before_it_and_is_out_after_it() -> None:
    def on(day: date) -> tuple[str, str | None]:
        found = _judged("server", Left("typed", until=day))
        return found.state, found.why

    assert on(date(2027, 3, 1)) == ("fine", None)
    assert on(date(2026, 12, 26)) == ("low", None)
    assert on(date(2026, 12, 21)) == ("very_low", None)
    assert on(date(2026, 12, 19)) == ("out", "date_passed")


# --- estimating ---------------------------------------------------------------------------------


def _entry(kind: str, amount: str | None, at: datetime, **more: Any) -> OutsideServiceEntry:
    return OutsideServiceEntry(
        service_key="gemini",
        kind=kind,
        amount_inr=amount and Decimal(amount),
        at=at,
        created_at=at,
        **more,
    )


def test_a_balance_starts_the_estimate_again_and_later_top_ups_add_to_it() -> None:
    day = timedelta(days=1)
    entries = [
        _entry("top_up", "1000", NOW - 60 * day),
        _entry("balance", "-12.26", NOW - 2 * day),
        _entry("top_up", "2000", NOW - day),
    ]
    found = start_of(entries)
    assert found is not None
    assert (found.amount, found.at) == (Decimal("1987.74"), NOW - 2 * day)
    assert start_of([]) is None


def test_a_monthly_allowance_is_counted_from_the_day_it_was_last_filled() -> None:
    typed = _entry(
        "allowance",
        None,
        datetime(2026, 10, 20, tzinfo=UTC),
        allowed=Decimal(100),
        used=Decimal(40),
        on_date=date(2026, 10, 31),
    )
    since, used, resets = _period(typed, date(2026, 10, 25))
    assert (used, resets) == (Decimal(40), date(2026, 10, 31))
    since, used, resets = _period(typed, date(2026, 12, 20))
    assert (used, resets) == (Decimal(0), date(2026, 12, 31))
    assert since.date() == _filled_on(typed, since, resets) == date(2026, 11, 30)
    # A short month moves only itself: the month after is on the 31st again.
    since, used, resets = _period(typed, date(2027, 3, 1))
    assert (since.date(), resets) == (date(2027, 2, 28), date(2027, 3, 31))


async def _spent_on(rows: list[tuple[str, str, str, dict[str, str]]]) -> Spent:
    """What these usage rows come to, at an hour nobody else writes rows in: the sum is over every
    account."""
    tenant_id, _ = await _tenant()
    at = datetime(2031, 1, 1, tzinfo=UTC) + timedelta(minutes=uuid.uuid4().int % 4_000_000)
    async with tenant_session(tenant_id) as session:
        for unit, qty, cost, meta in rows:
            await session.execute(
                text(
                    "INSERT INTO usage_events (id, tenant_id, unit_type, qty, unit_cost_paid, ref, "
                    "occurred_at, meta, created_at) VALUES (:id, :t, :u, :q, :c, :r, :at, "
                    "CAST(:m AS jsonb), now())"
                ),
                {
                    "id": uuid7(),
                    "t": tenant_id,
                    "u": unit,
                    "q": Decimal(qty),
                    "c": Decimal(cost),
                    "r": f"assist:{uuid.uuid4()}",
                    "at": at,
                    "m": json.dumps(meta),
                },
            )
    return await balance_reading.spent(at - timedelta(minutes=5), at + timedelta(minutes=5))


async def test_our_own_ledgers_say_what_each_service_took() -> None:
    rows = [
        ("ai_assist_ktok_in", "100", "0.02", {"model": "gemini-3.1-flash-lite"}),
        ("ai_assist_ktok_out", "10", "0.15", {"model": "gemini-3.1-flash-lite"}),
        ("ai_assist_ktok_in", "5", "9", {"model": "gpt-4o-mini"}),
        ("public_lookup", "1", "0.45", {"kind": "web"}),
        ("public_lookup", "1", "0.01", {"kind": "weather"}),
        ("ai_stt_min", "2", "0.5", {"model": "saaras"}),
    ]
    found = await _spent_on(rows)
    assert found == Spent(
        gemini_inr=Decimal("3.5"), brave_inr=Decimal("0.45"), sarvam_inr=Decimal(1)
    )
    # What Google takes off the credit holds its tax.
    taken = balance_reading._taken(services()["gemini"], found, Decimal(0))
    assert taken == Decimal("4.13")


async def test_what_plivo_heard_and_spoke_is_not_taken_off_sarvams_credit() -> None:
    clear = {"engine": "pipecat", "engine_rate_key": "studio", "llm_model": "gemini-2.5-flash-lite"}
    studio = {**clear, "engine_rate_key": "byok_llm_voice"}

    def apart(base: dict[str, str], part: str, provider: str, model: str) -> dict[str, str]:
        return {
            **base,
            "kind": "backup_provider",
            "backup_component": part,
            "backup_provider": provider,
            "backup_model": model,
        }

    found = await _spent_on(
        [
            # A Koyal call Mayna heard for eight of its ten minutes, and Sarvam for two.
            ("platform_min", "10", "2", clear),
            ("other", "8", "0.15", apart(clear, "hearing", "plivo", "mayna")),
            ("other", "2", "0.49", apart(clear, "hearing", "sarvam", "saaras")),
            ("other", "6", "1", apart(clear, "voice", "plivo", "koyal")),
            # Its stand-in, whose voice the Clear minute already holds.
            ("other", "2", "3", apart(clear, "voice", "sarvam", "bulbul:v3")),
            # A Studio call whose own voice failed: Sarvam spoke, and another Gemini answered.
            ("platform_min", "5", "2", studio),
            ("other", "1", "3", apart(studio, "voice", "sarvam", "bulbul:v3")),
            ("other", "10", "0.05", apart(studio, "model", "google", "gemini-3.1-flash-lite")),
        ]
    )
    assert found == Spent(
        gemini_inr=Decimal("0.5"),
        minutes=Decimal(7),
        clear_minutes=Decimal(10),
        sarvam_kchars=Decimal(-5),
    )
    sarvam = services()["sarvam"]
    # Seven minutes heard, and the ten thousand characters of ten Clear minutes less five.
    before_tax = 7 * Decimal("0.49") + 5 * Decimal("3.00")
    tax = 1 + sarvam.tax_pct / Decimal(100)
    assert balance_reading._taken(sarvam, found, Decimal(1000)) == before_tax * tax
    # A week Plivo alone served took nothing.
    plivos = Spent(minutes=Decimal(-1), clear_minutes=Decimal(1), sarvam_kchars=Decimal(-2))
    assert balance_reading._taken(sarvam, plivos, Decimal(1000)) == 0


async def test_what_a_late_report_added_is_taken_off_too() -> None:
    """A call metered before its loop's last word has the rest in `late_report` rows. Left out, a
    credit that is nearly gone reads as enough."""

    def late(paid_for: str, unit: str, own_model: str | None = None) -> dict[str, Any]:
        return {
            "kind": "late_report",
            "paid_for": paid_for,
            "unit": unit,
            "engine": "pipecat",
            "own_model": own_model,
        }

    found = await _spent_on(
        [
            ("other", "10", "0.02", late("call", "llm_ktok_in", "gemini-2.5-flash-lite")),
            ("other", "2", "0.1", late("model:google:gemini-3.1-flash-lite", "ktok_out")),
            ("other", "3", "0.5", late("call", "tts_kchars")),
            ("other", "4", "0.49", late("hearing:sarvam:saaras", "audio_min")),
            ("other", "2", "3", late("voice:sarvam:bulbul:v3", "kchars")),
            ("other", "5", "0.3", late("phone_line", "line_min")),
        ]
    )
    assert found == Spent(
        gemini_inr=Decimal("0.4"),
        cartesia_chars=Decimal(3000),
        sarvam_kchars=Decimal(2),
    )


async def test_the_domain_is_read_from_its_registry(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[str] = []

    async def get(url: str, headers: dict[str, str] | None = None) -> httpx.Response:
        asked.append(url)
        events = [
            {"eventAction": "registration", "eventDate": "2026-12-18T03:05:46Z"},
            {"eventAction": "expiration", "eventDate": "2027-12-18T03:05:46Z"},
        ]
        return httpx.Response(200, json={"events": events}, request=httpx.Request("GET", url))

    monkeypatch.setattr(balance_reading, "_get", get)
    monkeypatch.setattr(get_settings(), "webhook_base_url", "https://hooks.whybvoice.com")
    found = await balance_reading.what_is_left(services()["domain"], [], now=NOW)
    assert asked == ["https://rdap.verisign.com/com/v1/domain/whybvoice.com"]
    assert (found.known_by, found.until) == ("read", date(2027, 12, 18))


async def test_the_email_count_is_read_from_its_headers(monkeypatch: pytest.MonkeyPatch) -> None:
    said = {"x-resend-daily-quota": "96", "x-resend-monthly-quota": "400"}

    async def get(url: str, headers: dict[str, str] | None = None) -> httpx.Response:
        # A key that may only send is refused this read, and the counts come all the same.
        return httpx.Response(401, headers=said, request=httpx.Request("GET", url))

    monkeypatch.setattr(balance_reading, "_get", get)
    found = await balance_reading.what_is_left(services()["resend"], [], now=NOW)
    judged = _judged("resend", found)
    assert judged.left_text == "4 of 100 emails left" and judged.state == "very_low"
    said.clear()
    nothing = await balance_reading.what_is_left(services()["resend"], [], now=NOW)
    assert _judged("resend", nothing).state == "not_known"


async def test_plivos_reading_is_the_one_its_own_watch_kept(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime.now(UTC)
    held = carrier_balance.BalanceReading(
        balance="900", currency="INR", read_at=now.timestamp(), tried_at=now.timestamp()
    )

    async def kept() -> carrier_balance.BalanceReading:
        return held

    monkeypatch.setattr(balance_reading, "kept_balance", kept)
    plivo = services()["plivo"]
    found = await balance_reading.what_is_left(plivo, [], now=now)
    assert (found.known_by, found.left_inr) == ("read", Decimal(900))
    late = await balance_reading.what_is_left(plivo, [], now=now + timedelta(hours=2))
    assert late.known_by == "nothing", "an old reading is not known, never fine"


# --- telling somebody ---------------------------------------------------------------------------


async def _walk(*steps: tuple[str, timedelta]) -> list[tuple[str, str, int]]:
    for state, after in steps:
        async with untenanted_session() as session:
            await settle(session, "gemini", Judged(state), now=NOW + after)  # type: ignore[arg-type]
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT from_state, to_state, repeat FROM outside_service_warnings "
                "ORDER BY created_at, id"
            )
        )
        return [(row[0], row[1], row[2]) for row in rows.all()]


async def test_each_change_for_the_worse_is_told_once_and_so_is_back_to_normal() -> None:
    hour = timedelta(hours=1)
    told = await _walk(
        ("fine", 0 * hour),
        ("low", 1 * hour),
        ("low", 2 * hour),
        ("very_low", 3 * hour),
        ("low", 4 * hour),
        ("not_known", 5 * hour),
        ("low", 6 * hour),
        ("fine", 7 * hour),
        ("fine", 8 * hour),
    )
    assert told == [
        ("fine", "low", 0),
        ("low", "very_low", 0),
        ("not_known", "low", 0),
        ("low", "fine", 0),
    ]


async def test_very_low_is_told_again_each_day_until_somebody_says_they_saw_it() -> None:
    day = timedelta(days=1)
    told = await _walk(("very_low", 0 * day), ("very_low", day / 2), ("very_low", day))
    assert [repeat for *_, repeat in told] == [0, 1]
    async with untenanted_session() as session:
        await session.execute(text("UPDATE outside_service_warnings SET acknowledged_at = now()"))
    assert len(await _walk(("very_low", 2 * day), ("very_low", 3 * day))) == 2
    assert (await _walk(("out", 4 * day)))[-1] == ("very_low", "out", 0)


async def test_low_is_told_once_however_long_it_lasts() -> None:
    day = timedelta(days=1)
    assert len(await _walk(*(("low", n * day) for n in range(5)))) == 1


# --- the page -----------------------------------------------------------------------------------


@pytest.fixture
def ledger(monkeypatch: pytest.MonkeyPatch) -> dict[str, Spent]:
    """What we spent, whatever the shared database holds."""
    held = {"now": Spent(gemini_inr=Decimal(70))}

    async def spent(since: datetime, until: datetime) -> Spent:
        del since, until
        return held["now"]

    monkeypatch.setattr(balance_reading, "spent", spent)
    monkeypatch.setattr(get_settings(), "gemini_api_key", "gemini-test")
    return held


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Balances', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    headers = {"Authorization": f"Bearer dev:admin:{admin_id}"}
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://api", headers=headers) as http:
        yield http
    await _forget_entries()


async def _forget_entries() -> None:
    async with untenanted_session() as session:
        await session.execute(text("DELETE FROM outside_service_warnings"))
        await session.execute(text("DELETE FROM outside_service_entries"))


async def test_typing_a_balance_gives_an_estimate_that_says_it_is_one(
    client: AsyncClient, ledger: dict[str, Spent]
) -> None:
    before = (await client.get("/v1/ops/balances")).json()
    row = next(s for s in before["services"] if s["key"] == "gemini")
    assert (row["state"], row["known_by"], row["typed"]) == ("not_known", "nothing", None)
    assert before["calls_stopped"] is None

    path = "/v1/ops/balances/gemini/entries"
    answer = await client.post(path, json={"kind": "balance", "amount_inr": "987.74"})
    assert answer.status_code == 200, answer.text
    row = answer.json()
    # 987.74 less 70 with 18% tax, and a week's 82.60 is 11.80 a day.
    assert (row["left_inr"], row["pace_inr_per_day"]) == ("905.14", "11.80")
    assert (row["left_text"], row["known_by"], row["days_left"]) == (
        "About ₹905",
        "estimate",
        "76.7",
    )
    assert row["state"] == "fine" and "estimate" in row["known_how"]
    assert row["typed"]["by"] == "Balances"


async def test_what_cannot_be_typed_is_refused_by_name(client: AsyncClient) -> None:
    wrong = [
        ("gemini", {"kind": "balance"}),
        ("gemini", {"kind": "top_up", "amount_inr": "1000"}),
        ("gemini", {"kind": "top_up", "amount_inr": "1000", "on": "2099-01-01"}),
        ("gemini", {"kind": "date", "on": "2027-01-01"}),
        ("cartesia", {"kind": "allowance"}),
        ("server", {"kind": "date"}),
        ("plivo", {"kind": "balance", "amount_inr": "5"}),
        # A year typed short in a date box is still a date, and the page could not read it back.
        ("gemini", {"kind": "top_up", "amount_inr": "1000", "on": "0001-01-01"}),
        ("gemini", {"kind": "top_up", "amount_inr": "1000", "on": "0026-12-01"}),
        ("cartesia", {"kind": "allowance", "limit": "1000", "on": "0027-01-05"}),
        ("server", {"kind": "date", "on": "0027-01-05"}),
        ("server", {"kind": "date", "on": "9999-12-31"}),
    ]
    for key, body in wrong:
        answer = await client.post(f"/v1/ops/balances/{key}/entries", json=body)
        assert answer.status_code == 422, (key, body)
        assert "balance_entry_invalid" in answer.text, answer.text
    assert (await client.post("/v1/ops/balances/nobody/check")).status_code == 404
    assert (await client.get("/v1/ops/balances")).status_code == 200


async def test_a_service_has_levels_of_its_own_and_a_warning_can_be_seen(
    client: AsyncClient, ledger: dict[str, Spent]
) -> None:
    path = "/v1/ops/balances/gemini"
    await client.post(f"{path}/entries", json={"kind": "balance", "amount_inr": "987.74"})
    upside_down = {"low_inr": "100", "very_low_inr": "500"}
    assert (await client.put(f"{path}/levels", json=upside_down)).status_code == 422
    row = (await client.put(f"{path}/levels", json={"low_inr": "1000"})).json()
    assert (row["state"], row["levels"]["own"]) == ("low", True)
    assert row["warning"]["acknowledged_at"] is None
    seen = f"/v1/ops/balances/warnings/{row['warning']['id']}/acknowledge"
    assert (await client.post(seen)).json()["warning"]["acknowledged_by"] == "Balances"
    page = (await client.get("/v1/ops/balances")).json()
    assert page["counts"]["low"] >= 1
    states = [s["state"] for s in page["services"] if s["in_use"]]
    assert "fine" not in states or states.index("fine") == len(states) - states.count("fine")


async def test_a_typed_date_is_believed_where_nothing_can_be_asked(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    raised: list[str] = []
    monkeypatch.setattr(service_changes, "alert", lambda _s, code, **kw: raised.append(code))
    past = await client.post(
        "/v1/ops/balances/server/entries", json={"kind": "date", "on": "2026-01-01"}
    )
    assert (past.json()["state"], past.json()["why"]) == ("out", "date_passed")
    assert raised == ["service_ran_out"]
    ahead = (date.today() + timedelta(days=90)).isoformat()
    paid = await client.post("/v1/ops/balances/server/entries", json={"kind": "date", "on": ahead})
    assert (paid.json()["state"], paid.json()["date"]) == ("fine", ahead)


async def test_one_service_that_breaks_leaves_the_others_judged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    done: list[str] = []

    async def work_out(service: Any) -> str:
        if service.key == "gemini":
            raise RuntimeError
        done.append(service.key)
        return "fine"

    monkeypatch.setattr(balances, "work_out", work_out)
    assert (await balances.work_out_balances({})).startswith("failed=1")
    assert len(done) == len(services()) - 1
    assert balance_watch.work_out is not work_out
