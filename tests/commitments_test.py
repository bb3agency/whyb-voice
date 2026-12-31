"""Committed monthly usage (D-1326): ask, offer, accept, end, and what is kept of each.

The founder's rules under test: an operator makes the offer after a talk, only the account's owner
accepts it, what they saw is kept word for word and cannot be changed, only we can end it, and the
price a client pays follows it with no second place that says what that is.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing import commitment_routes, commitments, payments
from apps.api.billing.client_price import client_price_at
from apps.api.billing.client_price_routes import end_price_confirmation, set_price_confirmation
from apps.api.billing.commitment_routes import end_confirmation, offer_confirmation
from apps.api.billing.commitments import Month, month_holding
from apps.api.billing.plans import IST
from apps.api.billing.rates import RateMargin
from apps.api.billing.service import PAID_ON_META_KEY, record_entry
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.workers import call_line_requests as mailer
from apps.workers import commitments as worker
from arq import Retry
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from tests.call_handling_test import _operator, _tenant
from tests.call_line_requests_test import _admin_with_email, _Mailbox
from tests.conftest import purge_platform_list_rates
from tests.credit_expiry_test import _accepts_terms
from tests.spend_attribution_test import _tenant as _never_accepted_terms
from whyb_shared import commitment_prices

pytestmark = [pytest.mark.rls]

MINE = "/v1/billing/commitment"
MONTHLY, CLEAR, STUDIO = Decimal("150000"), Decimal("3.75"), Decimal("5.25")


@pytest.fixture(autouse=True)
async def _standard_card() -> AsyncIterator[None]:
    await purge_platform_list_rates()
    yield
    await purge_platform_list_rates()


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


def _path(tenant_id: UUID, step: str = "") -> str:
    return f"/v1/admin/tenants/{tenant_id}/commitment{step}"


def _code(response: Any) -> str:
    return str(response.json()["type"]).rsplit("/", 1)[1]


async def _prepaid() -> tuple[UUID, dict[str, str]]:
    tenant_id, _agent, owner = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET plan_tier = 'prepaid' WHERE id = :t"), {"t": tenant_id}
        )
    return tenant_id, owner


async def _offer(
    operator: dict[str, str],
    tenant_id: UUID,
    *,
    monthly: Decimal = MONTHLY,
    clear: Decimal = CLEAR,
    studio: Decimal = STUDIO,
) -> Any:
    async with _client() as http:
        return await http.post(
            _path(tenant_id, "/offer"),
            headers={
                **operator,
                "X-Confirm-Action": offer_confirmation(tenant_id, monthly, clear, studio),
            },
            json={
                "monthly_inr": str(monthly),
                "clear_inr_per_min": str(clear),
                "studio_inr_per_min": str(studio),
            },
        )


async def _answer(owner: dict[str, str], commitment_id: str, answer: str) -> Any:
    async with _client() as http:
        return await http.post(f"{MINE}/{commitment_id}/{answer}", headers=owner)


async def _end(operator: dict[str, str], tenant_id: UUID) -> Any:
    async with _client() as http:
        return await http.post(
            _path(tenant_id, "/end"),
            headers={**operator, "X-Confirm-Action": end_confirmation(tenant_id)},
            json={"reason": "they called and asked to stop"},
        )


async def _running() -> tuple[UUID, dict[str, str], dict[str, str], str]:
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    made = await _offer(operator, tenant_id)
    assert made.status_code == 200, made.text
    commitment_id = made.json()["current"]["id"]
    yes = await _answer(owner, commitment_id, "accept")
    assert yes.status_code == 200, yes.text
    return tenant_id, owner, operator, commitment_id


async def _price(tenant_id: UUID) -> tuple[Decimal | None, Decimal | None] | None:
    async with tenant_session(tenant_id) as session:
        own = await client_price_at(session, tenant_id=tenant_id, at=datetime.now(UTC))
    return None if own is None else (own.clear_inr_per_min, own.studio_inr_per_min)


async def _notices(tenant_id: UUID) -> list[str]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload->>'event' FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :tid ORDER BY created_at"
            ),
            {"job": commitments.COMMITMENT_NOTICE_JOB, "tid": str(tenant_id)},
        )
        return list(rows.scalars())


async def _paid(tenant_id: UUID, amount: str, at: datetime, reason: str = "topup") -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO credit_ledger (id, tenant_id, delta, balance_after, reason, "
                "occurred_at, created_at) VALUES (:i, :t, :d, :d, :r, :at, now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "d": Decimal(amount), "r": reason, "at": at},
        )


# --- from asking to a running commitment ---------------------------------------------------


async def test_a_client_asks_is_offered_accepts_and_pays_the_agreed_price() -> None:
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    async with _client() as http:
        before = (await http.get(MINE, headers=owner)).json()
        asked = await http.post(
            "/v1/client-requests",
            headers=owner,
            json={"kind": "commitment", "note": "About 1.5 lakh a month"},
        )
        waiting = (await http.get(_path(tenant_id), headers=operator)).json()
    assert (before["state"], Decimal(before["from_inr"])) == ("none", Decimal("100000"))
    assert asked.status_code == 201, asked.text
    assert waiting["asked_note"] == "About 1.5 lakh a month"

    made = await _offer(operator, tenant_id)
    assert made.status_code == 200, made.text
    assert (made.json()["state"], made.json()["asked_at"]) == ("offered", None)
    assert await _price(tenant_id) is None, "an offer changes nothing until it is accepted"

    async with _client() as http:
        mine = (await http.get(MINE, headers=owner)).json()
        asks = (await http.get("/v1/client-requests", headers=owner)).json()["requests"]
    offer = mine["current"]
    assert mine["state"] == "offered"
    assert [
        (v["label"], v["standard_inr_per_min"], v["price_inr_per_min"]) for v in offer["voices"]
    ]
    assert [a["status"] for a in asks if a["kind"] == "commitment"] == ["done"]

    yes = await _answer(owner, offer["id"], "accept")
    assert yes.status_code == 200, yes.text
    now = yes.json()["current"]
    assert (yes.json()["state"], Decimal(now["added_inr"])) == ("active", Decimal(0))
    assert now["month_first"] == datetime.now(IST).date().isoformat()
    assert await _price(tenant_id) == (CLEAR, STUDIO)
    assert await _notices(tenant_id) == ["offered", "accepted"]


async def test_what_the_owner_saw_is_kept_word_for_word_and_cannot_be_changed() -> None:
    tenant_id, _owner, operator, commitment_id = await _running()
    async with _client() as http:
        steps = (await http.get(_path(tenant_id), headers=operator)).json()["steps"]
    assert [step["event"] for step in steps] == ["accepted", "offered"]
    shown = steps[0]["shown"].split("\n")
    assert shown[:3] == [
        "You add every month: ₹1,50,000",
        "Clear: ₹3.75 a minute",
        "Studio: ₹5.25 a minute",
    ]
    async with tenant_session(tenant_id) as session:
        words = await commitments.offer_words(session, tenant_id=tenant_id)
    assert shown[3:6] == list(words)
    assert shown[6].startswith("I accept this commitment for ")
    for statement in (
        "UPDATE commitment_events SET monthly_inr = 1",
        "DELETE FROM commitment_events",
    ):
        with pytest.raises(DBAPIError):
            async with tenant_session(tenant_id) as session:
                await session.execute(text(statement))
    async with tenant_session((await _prepaid())[0]) as other:
        seen = await other.scalar(text("SELECT count(*) FROM commitment_events"))
    assert seen == 0, "no client reads another's agreement"
    assert commitment_id


async def test_the_offer_says_how_long_this_clients_own_credit_lasts() -> None:
    """Credit has no end until the owner accepted the Terms that give it one (D-900)."""
    tenant_id, _agent = await _never_accepted_terms()

    async def said() -> str:
        async with tenant_session(tenant_id) as session:
            return (await commitments.offer_words(session, tenant_id=tenant_id))[0]

    assert await said() == "The credit is yours and does not expire."
    await _accepts_terms(tenant_id, "19")
    months = get_settings().credit_pack_expiry_months
    assert await said() == f"The credit is yours and lasts {months} months."


async def test_only_the_owner_answers_and_only_once() -> None:
    tenant_id, owner, operator, commitment_id = await _running()
    assert _code(await _answer(owner, commitment_id, "accept")) == "commitment_moved_on"
    assert _code(await _answer(owner, commitment_id, "decline")) == "commitment_moved_on"
    assert _code(await _offer(operator, tenant_id)) == "commitment_already_there"
    assert (await _answer(operator, commitment_id, "accept")).status_code in (401, 403)


async def test_a_client_may_take_its_request_back_and_ask_again() -> None:
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    ask = {"kind": "commitment", "note": "About a lakh"}
    async with _client() as http:
        first = (await http.post("/v1/client-requests", headers=owner, json=ask)).json()
        back = await http.post(f"/v1/client-requests/{first['id']}/withdraw", headers=owner)
        twice = await http.post(f"/v1/client-requests/{first['id']}/withdraw", headers=owner)
        ours = await http.post(f"/v1/client-requests/{first['id']}/withdraw", headers=operator)
        left = (await http.get("/v1/client-requests", headers=owner)).json()["requests"]
        waiting = (await http.get(_path(tenant_id), headers=operator)).json()["asked_at"]
        again = await http.post("/v1/client-requests", headers=owner, json=ask)
    assert first["note"] == "About a lakh"
    assert (back.status_code, back.json()["status"]) == (200, "withdrawn")
    assert _code(twice) == "client_request_not_open"
    assert ours.status_code in (401, 403)
    assert (left, waiting, again.status_code) == ([], None, 201)


async def test_an_offer_can_be_declined_taken_back_and_lapses() -> None:
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    first = (await _offer(operator, tenant_id)).json()["current"]["id"]
    assert _code(await _offer(operator, tenant_id)) == "commitment_already_there"
    no = await _answer(owner, first, "decline")
    assert no.json()["state"] == "none"

    second = (await _offer(operator, tenant_id)).json()["current"]["id"]
    async with _client() as http:
        back = await http.post(_path(tenant_id, "/withdraw"), headers=operator)
        again = await http.post(_path(tenant_id, "/withdraw"), headers=operator)
    assert back.json()["state"] == "none"
    assert _code(again) == "commitment_moved_on"
    assert _code(await _answer(owner, second, "accept")) == "commitment_moved_on"

    assert (await _offer(operator, tenant_id)).status_code == 200
    late = datetime.now(UTC) + timedelta(days=get_settings().commitment_offer_days + 1)
    async with tenant_session(tenant_id) as session:
        state, found = await commitments.in_force(session, tenant_id=tenant_id, at=late)
    assert (state, found) == ("none", None)
    assert await _price(tenant_id) is None


async def test_only_we_end_it_and_the_client_is_back_on_the_standard_price() -> None:
    tenant_id, owner, operator, _ = await _running()
    ended = await _end(operator, tenant_id)
    assert ended.status_code == 200, ended.text
    assert ended.json()["state"] == "none"
    assert ended.json()["steps"][0]["reason"] == "they called and asked to stop"
    assert await _price(tenant_id) is None
    assert _code(await _end(operator, tenant_id)) == "commitment_not_running"
    async with _client() as http:
        assert (await http.get(MINE, headers=owner)).json()["state"] == "none"
    assert await _notices(tenant_id) == ["offered", "accepted", "ended"]


async def test_the_price_moves_only_through_the_commitment_while_it_runs() -> None:
    tenant_id, _owner, operator, _ = await _running()
    async with _client() as http:
        set_ = await http.post(
            f"/v1/admin/tenants/{tenant_id}/client-price",
            headers={
                **operator,
                "X-Confirm-Action": set_price_confirmation(
                    tenant_id, Decimal("4.00"), Decimal("5.50")
                ),
            },
            json={
                "clear_inr_per_min": "4.00",
                "studio_inr_per_min": "5.50",
                "reason": "another price",
                "include_held_credit": False,
                "accept_below_cost": True,
            },
        )
        end = await http.post(
            f"/v1/admin/tenants/{tenant_id}/client-price/end",
            headers={**operator, "X-Confirm-Action": end_price_confirmation(tenant_id)},
            json={"reason": "back to standard"},
        )
    assert (_code(set_), _code(end)) == ("client_price_is_committed", "client_price_is_committed")
    assert await _price(tenant_id) == (CLEAR, STUDIO)


async def test_a_yes_never_raises_what_a_client_pays() -> None:
    """A lower price of their own, given while the offer waited, is not replaced by the offer's."""
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    offer = (await _offer(operator, tenant_id)).json()["current"]["id"]
    clear, studio = Decimal("3.60"), Decimal("5.00")

    async def lower() -> Any:
        async with _client() as http:
            return await http.post(
                f"/v1/admin/tenants/{tenant_id}/client-price",
                headers={
                    **operator,
                    "X-Confirm-Action": set_price_confirmation(tenant_id, clear, studio),
                },
                json={
                    "clear_inr_per_min": str(clear),
                    "studio_inr_per_min": str(studio),
                    "reason": "agreed on the phone",
                    "include_held_credit": False,
                    "accept_below_cost": True,
                },
            )

    assert _code(await lower()) == "client_price_offer_waiting"
    assert (await _answer(owner, offer, "decline")).status_code == 200
    assert (await lower()).status_code == 200
    assert await _price(tenant_id) == (clear, studio)


async def test_the_prices_kept_are_the_ones_on_the_screen(monkeypatch: pytest.MonkeyPatch) -> None:
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    offer = (await _offer(operator, tenant_id)).json()["current"]["id"]

    async def fallen(*_a: Any, **_k: Any) -> dict[str, Decimal]:
        return {"clear": Decimal("3.70"), "studio": Decimal("6.00")}

    monkeypatch.setattr(commitment_routes, "standard_prices", fallen)
    async with _client() as http:
        seen = (await http.get(MINE, headers=owner)).json()["current"]["voices"]
        await http.post(f"{MINE}/{offer}/accept", headers=owner)
        steps = (await http.get(_path(tenant_id), headers=operator)).json()["steps"]
    assert [Decimal(voice["price_inr_per_min"]) for voice in seen] == [Decimal("3.70"), STUDIO]
    assert steps[0]["shown"].split("\n")[1:3] == ["Clear: ₹3.70 a minute", "Studio: ₹5.25 a minute"]


# --- what an offer may say -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("clear", "studio", "code"),
    [
        ("4.50", "6.00", "commitment_not_lower"),
        ("4.60", "5.25", "commitment_not_lower"),
        ("4.40", "4.30", "commitment_studio_below_clear"),
        ("1.00", "5.25", "commitment_below_cost"),
    ],
)
async def test_an_offer_that_cannot_stand_is_refused(clear: str, studio: str, code: str) -> None:
    operator = await _operator()
    tenant_id, _owner = await _prepaid()
    refused = await _offer(operator, tenant_id, clear=Decimal(clear), studio=Decimal(studio))
    assert _code(refused) == code


async def test_a_closed_account_is_not_sent_an_offer() -> None:
    operator = await _operator()
    tenant_id, _owner = await _prepaid()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned', closed_at = now() WHERE id = :t"),
            {"t": tenant_id},
        )
    refused = await _offer(operator, tenant_id)
    assert refused.status_code == 409, refused.text
    assert _code(refused) == "account_closed"


async def test_an_invoiced_account_has_no_commitment() -> None:
    operator = await _operator()
    tenant_id, _agent, _owner = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET plan_tier = 'managed' WHERE id = :t"), {"t": tenant_id}
        )
    async with _client() as http:
        read = (await http.get(_path(tenant_id), headers=operator)).json()
    assert read["not_available"]
    assert _code(await _offer(operator, tenant_id)) == "commitment_not_prepaid"


async def test_the_offer_form_is_told_what_we_would_keep() -> None:
    operator = await _operator()
    tenant_id, _owner = await _prepaid()
    async with _client() as http:
        good = await http.get(
            _path(tenant_id, "/check"), headers=operator, params={"clear": "4.40", "studio": "5.90"}
        )
        bad = await http.get(
            _path(tenant_id, "/check"), headers=operator, params={"clear": "1", "studio": "5.90"}
        )
        missing = await http.get(_path(uuid.uuid4()), headers=operator)
    clear = good.json()["voices"][0]
    assert Decimal(clear["keep_inr_per_min"]) == Decimal(clear["price_inr_per_min"]) - Decimal(
        clear["cost_inr_per_min"]
    )
    assert clear["verdict"] in ("good", "thin")
    assert bad.json()["voices"][0]["verdict"] == "below_cost"
    assert missing.status_code == 404


@pytest.mark.parametrize(("cost", "said", "kept"), [("3.1432", "3.15", "1.10"), ("3", "3", "1.25")])
def test_what_a_minute_costs_us_and_what_we_keep_add_up_to_the_price(
    cost: str, said: str, kept: str
) -> None:
    """The screen cuts at the paisa: ₹3.14 and ₹1.10 stood under a price of ₹4.25, and an operator
    who then typed ₹3.14 was told that ₹3.14 is less than ₹3.14."""
    judged = RateMargin(Decimal("4.25"), Decimal(cost), Decimal("0.26"), False, False)
    out = commitment_routes._check("clear", judged)
    assert (out.cost_inr_per_min, out.keep_inr_per_min) == (Decimal(said), Decimal(kept))


def test_the_suggested_prices_are_read_from_the_console() -> None:
    steps = commitments.price_steps()
    reached = commitments.suggested(Decimal("150000"), steps)
    assert reached is not None
    assert (reached.from_inr, reached.prices["clear"]) == (Decimal("100000"), Decimal("4.25"))
    assert commitments.suggested(Decimal("10"), steps) is None
    assert commitment_prices.parse("") == ()
    for wrong in ("100000", "100000 = 3 / x", "0 = 3 / 5", "1000 = 5 / 4"):
        with pytest.raises(ValueError):
            commitment_prices.parse(wrong)


# --- the month -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("accepted", "day", "first", "last"),
    [
        ("2026-12-30", "2026-12-30", "2026-12-30", "2027-01-29"),
        ("2026-12-30", "2027-01-29", "2026-12-30", "2027-01-29"),
        ("2026-12-30", "2027-01-30", "2027-01-30", "2027-02-27"),
        ("2026-12-30", "2027-03-01", "2027-02-28", "2027-03-29"),
        ("2026-12-01", "2027-02-28", "2027-02-01", "2027-02-28"),
    ],
)
def test_a_month_runs_from_the_day_it_was_accepted(
    accepted: str, day: str, first: str, last: str
) -> None:
    found = month_holding(date.fromisoformat(accepted), date.fromisoformat(day))
    assert found == Month(date.fromisoformat(first), date.fromisoformat(last))


async def test_only_credit_paid_for_in_the_month_counts() -> None:
    tenant_id, _owner = await _prepaid()
    month = Month(date(2026, 12, 1), date(2026, 12, 31))
    await _paid(tenant_id, "1000", datetime(2026, 11, 30, 18, 30, tzinfo=UTC))  # 1 Dec, 00:00 IST
    await _paid(tenant_id, "20", datetime(2026, 12, 31, 18, 29, tzinfo=UTC))
    await _paid(tenant_id, "300", datetime(2026, 12, 31, 18, 30, tzinfo=UTC))  # 1 Jan
    await _paid(tenant_id, "4000", datetime(2026, 12, 5, tzinfo=UTC), reason="grant")
    async with tenant_session(tenant_id) as session:
        assert await commitments.added_in(session, tenant_id=tenant_id, month=month) == 1020


async def test_money_given_back_does_not_count_as_added() -> None:
    tenant_id, _owner = await _prepaid()
    today = datetime.now(IST).date()
    month = month_holding(today, today)
    returned, kept = f"pay_{uuid.uuid4().hex[:14]}", f"pay_{uuid.uuid4().hex[:14]}"
    async with tenant_session(tenant_id) as session:
        for payment_id, amount in ((returned, "150000"), (kept, "5000")):
            await payments.credit_captured_payment(
                session,
                payment=payments.CapturedPayment(
                    payment_id=payment_id,
                    tenant_id=tenant_id,
                    amount_inr=Decimal(amount),
                    currency="INR",
                ),
            )
        assert await commitments.added_in(session, tenant_id=tenant_id, month=month) == 155000
        await payments.credit_refund(
            session,
            refund=payments.RefundEvent(
                refund_id=f"rfnd_{uuid.uuid4().hex[:14]}",
                payment_id=returned,
                tenant_id=tenant_id,
                amount_inr=Decimal("149000"),
                currency="INR",
            ),
        )
        assert await commitments.added_in(session, tenant_id=tenant_id, month=month) == 6000


async def test_a_payment_counts_in_the_month_it_was_paid_though_we_heard_of_it_later() -> None:
    """Paid ten minutes before midnight on a month's last day, reported after it."""
    tenant_id, _owner = await _prepaid()
    today = datetime.now(IST).date()
    yesterday = today - timedelta(days=1)
    paid_at = datetime.combine(yesterday, time(23, 50), tzinfo=IST)
    async with tenant_session(tenant_id) as session:
        await payments.credit_captured_payment(
            session,
            payment=payments.CapturedPayment(
                payment_id=f"pay_{uuid.uuid4().hex[:14]}",
                tenant_id=tenant_id,
                amount_inr=MONTHLY,
                currency="INR",
                paid_at=paid_at,
            ),
        )
        ended = Month(yesterday - timedelta(days=29), yesterday)
        assert await commitments.added_in(session, tenant_id=tenant_id, month=ended) == MONTHLY
        begun = Month(today, today + timedelta(days=29))
        assert await commitments.added_in(session, tenant_id=tenant_id, month=begun) == 0


async def test_a_bank_transfer_counts_in_the_month_it_was_paid_and_nothing_else_moves() -> None:
    """Paid on a month's last day, typed in after it (D-1374). Its credit is of the day we typed
    it in, so no statement that has closed changes."""
    tenant_id, _owner = await _prepaid()
    today = datetime.now(IST).date()
    yesterday = today - timedelta(days=1)
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=MONTHLY,
            reason="topup",
            ref=f"UTR{uuid.uuid4().hex[:12]}",
            meta={"source": "admin_manual", PAID_ON_META_KEY: yesterday.isoformat()},
        )
        ended = Month(yesterday - timedelta(days=29), yesterday)
        assert await commitments.added_in(session, tenant_id=tenant_id, month=ended) == MONTHLY
        begun = Month(today, today + timedelta(days=29))
        assert await commitments.added_in(session, tenant_id=tenant_id, month=begun) == 0
        on_the_books = await session.scalar(
            text("SELECT (max(occurred_at) AT TIME ZONE 'Asia/Kolkata')::date FROM credit_ledger")
        )
    assert on_the_books == today


async def _alarms(monkeypatch: pytest.MonkeyPatch, tenant_id: UUID) -> list[str]:
    raised: list[str] = []

    def _alert(_stage: str, code: str, **more: str) -> None:
        if more.get("tenant_id") == str(tenant_id):
            raised.append(code)

    monkeypatch.setattr(worker, "alert", _alert)
    return raised


@pytest.mark.parametrize(("added", "expected"), [("149999.99", 1), ("150000", 0)])
async def test_a_month_that_ended_short_is_told_to_us_once(
    added: str, expected: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id = (await _running())[0]
    accepted = datetime.now(IST)
    ends = month_holding(accepted.date(), accepted.date()).last
    await _paid(tenant_id, added, accepted.astimezone(UTC))
    raised = await _alarms(monkeypatch, tenant_id)

    class _Later(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return datetime(ends.year, ends.month, ends.day, 6, tzinfo=UTC) + cls.ahead

        ahead = timedelta(days=0)

    monkeypatch.setattr(worker, "datetime", _Later)
    await worker.check_commitment_months({})
    assert raised == [], "the month's last day is still running"
    _Later.ahead = timedelta(days=1)
    await worker.check_commitment_months({})
    _Later.ahead = timedelta(days=2)
    await worker.check_commitment_months({})
    assert raised == ["commitment_month_short"] * expected


def _at_noon(monkeypatch: pytest.MonkeyPatch, day: date) -> None:
    class _Noon(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return datetime(day.year, day.month, day.day, 12, tzinfo=IST).astimezone(tz)

    monkeypatch.setattr(worker, "datetime", _Noon)


async def test_a_commitment_accepted_this_morning_has_no_short_month(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = (await _running())[0]
    raised = await _alarms(monkeypatch, tenant_id)
    _at_noon(monkeypatch, datetime.now(IST).date())
    await worker.check_commitment_months({})
    assert raised == []


async def test_nobody_is_told_to_call_a_client_whose_account_is_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = (await _running())[0]
    today = datetime.now(IST).date()
    raised = await _alarms(monkeypatch, tenant_id)
    _at_noon(monkeypatch, month_holding(today, today).last + timedelta(days=1))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned', closed_at = now() WHERE id = :t"),
            {"t": tenant_id},
        )
    await worker.check_commitment_months({})
    assert raised == []


async def test_a_short_month_is_told_though_the_worker_was_down_that_day_and_only_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = (await _running())[0]
    today = datetime.now(IST).date()
    ends = month_holding(today, today).last
    raised = await _alarms(monkeypatch, tenant_id)
    for days in (4, 5):
        _at_noon(monkeypatch, ends + timedelta(days=days))
        await worker.check_commitment_months({})
        assert raised == ["commitment_month_short"]
    following = month_holding(today, ends + timedelta(days=1)).last
    _at_noon(monkeypatch, following + timedelta(days=1))
    await worker.check_commitment_months({})
    assert raised == ["commitment_month_short"] * 2, "the next month is told by itself"


async def test_one_client_that_cannot_be_read_does_not_hide_the_others(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    broken, tenant_id = [(await _running())[0] for _ in range(2)]
    today = datetime.now(IST).date()
    raised: list[tuple[str, str | None]] = []
    monkeypatch.setattr(
        worker, "alert", lambda _stage, code, **more: raised.append((code, more.get("tenant_id")))
    )
    real = commitments.in_force

    async def in_force(session: Any, *, tenant_id: UUID, at: datetime) -> Any:
        if tenant_id == broken:
            raise RuntimeError("unreadable")
        return await real(session, tenant_id=tenant_id, at=at)

    monkeypatch.setattr(commitments, "in_force", in_force)
    _at_noon(monkeypatch, month_holding(today, today).last + timedelta(days=1))
    await worker.check_commitment_months({})
    assert ("commitment_month_short", str(tenant_id)) in raised
    assert ("commitment_months_incomplete", None) in raised
    monkeypatch.setattr(commitments, "in_force", real)
    await worker.check_commitment_months({})
    assert raised.count(("commitment_month_short", str(broken))) == 1, "made up the next time"
    assert raised.count(("commitment_month_short", str(tenant_id))) == 1


async def test_the_bell_says_an_offer_is_ready_only_while_one_waits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    operator = await _operator()
    tenant_id, owner = await _prepaid()

    async def ready() -> int:
        async with _client() as http:
            feed = (await http.get("/v1/notifications", headers=owner)).json()
        return [item["title"] for item in feed["items"]].count("Your offer is ready in Billing.")

    await _offer(operator, tenant_id)
    assert await ready() == 1
    async with _client() as http:
        await http.post(_path(tenant_id, "/withdraw"), headers=operator)
    assert await ready() == 0
    second = (await _offer(operator, tenant_id)).json()["current"]["id"]
    assert await ready() == 1, "one notice for the offer that waits, none for the one before"
    await _answer(owner, second, "decline")
    assert await ready() == 0
    monkeypatch.setattr(get_settings(), "commitment_offer_days", -1)
    assert (await _offer(operator, tenant_id)).json()["state"] == "none", "run out yesterday"
    assert await ready() == 0


# --- the emails ----------------------------------------------------------------------------


async def test_the_owner_is_emailed_the_offer_and_operators_the_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _admin_with_email("operator")
    box = _Mailbox()
    monkeypatch.setattr(worker, "get_transport", lambda _purpose=None: box)
    monkeypatch.setattr(mailer, "get_transport", lambda _purpose=None: box)
    operator = await _operator()
    tenant_id, owner = await _prepaid()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = 'owner@example.test' WHERE id = :t"),
            {"t": tenant_id},
        )
    made = (await _offer(operator, tenant_id)).json()["current"]["id"]
    owed = {"tenant_id": str(tenant_id), "commitment_id": made}
    assert await worker.tell_about_commitment({}, {**owed, "event": "offered"}) == "sent"
    assert box.sent[-1]["to"] == "owner@example.test"
    assert "₹1,50,000" in box.sent[-1]["body"]

    await _answer(owner, made, "accept")
    # Answered before a late run of the offer's email: nobody is told about it again.
    assert await worker.tell_about_commitment({}, {**owed, "event": "offered"}) == "moved_on"
    told = len(box.sent)
    await worker.tell_about_commitment({}, {**owed, "event": "accepted"})
    assert "accepted your offer" in box.sent[-1]["subject"]
    assert len(box.sent) > told
    await _end(operator, tenant_id)
    assert await worker.tell_about_commitment({}, {**owed, "event": "ended"}) == "sent"
    gone = {**owed, "tenant_id": str(uuid.uuid4()), "event": "ended"}
    assert await worker.tell_about_commitment({}, gone) == "no_account"


async def test_the_end_is_emailed_though_a_new_offer_was_made_before_the_mail_left(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    box = _Mailbox()
    monkeypatch.setattr(worker, "get_transport", lambda _purpose=None: box)
    tenant_id, _owner, operator, commitment_id = await _running()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = 'owner@example.test' WHERE id = :t"),
            {"t": tenant_id},
        )
    await _end(operator, tenant_id)
    assert (await _offer(operator, tenant_id)).status_code == 200
    owed = {"tenant_id": str(tenant_id), "commitment_id": commitment_id}
    assert await worker.tell_about_commitment({}, {**owed, "event": "ended"}) == "sent"
    assert box.sent[-1]["subject"] == "Your commitment has ended"
    assert await worker.tell_about_commitment({}, {**owed, "event": "offered"}) == "moved_on"


async def test_an_email_that_is_refused_is_tried_again_and_then_told_to_us(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _Refusing:
        def send(self, **_: Any) -> bool:
            return False

    monkeypatch.setattr(worker, "get_transport", lambda _purpose=None: _Refusing())
    operator = await _operator()
    tenant_id, _owner = await _prepaid()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = 'owner@example.test' WHERE id = :t"),
            {"t": tenant_id},
        )
    made = (await _offer(operator, tenant_id)).json()["current"]["id"]
    raised = await _alarms(monkeypatch, tenant_id)
    payload = {"tenant_id": str(tenant_id), "commitment_id": made, "event": "offered"}
    with pytest.raises(Retry):
        await worker.tell_about_commitment({"job_try": 1}, payload)
    last = await worker.tell_about_commitment({"job_try": worker.WORKER_MAX_TRIES}, payload)
    assert (last, raised) == ("undelivered", ["commitment_email_undelivered"])
