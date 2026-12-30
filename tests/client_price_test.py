"""One client's own price per minute (D-1183): `billing/client_price`, `client_price_routes`.

The price belongs to the client, so the property under test is that EVERY way credit arrives
prices it the same: a bank transfer, a card payment, a gift. The rest is what keeps the price
honest: never above the standard one, never below our cost by accident, never another client's.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents.voices import voice_tier
from apps.api.billing import client_price_routes, payment_routes, tier_routes
from apps.api.billing.client_price import ClientPrice, cells_for_client, client_price_at
from apps.api.billing.client_price_routes import end_price_confirmation, set_price_confirmation
from apps.api.billing.credit_packs import PACK_CATALOGUE
from apps.api.billing.display import exact_inr
from apps.api.billing.list_rates import card_with_rates, record_card
from apps.api.billing.lots import read_open_lots
from apps.api.billing.payments import CapturedPayment, credit_captured_payment
from apps.api.billing.rates import VOICE_TIERS, voice_tier_label
from apps.api.billing.service import rate_card_at
from apps.api.billing.wallet_routes import PRICE_LOWERED_LABEL, read_wallet_ledger
from apps.api.copilot.set_actions import dial_estimate
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.stepup import StepUp
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.workers import rate_card_notice
from apps.workers.rate_card_notice import notify_rate_card_change
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from starlette.requests import Request
from tests.admin_security_test import _make_admin
from tests.conftest import create_org_with_receptionist, purge_platform_list_rates

pytestmark = [pytest.mark.rls]

STANDARD = PACK_CATALOGUE[0]
CLEAR, STUDIO = Decimal("4.25"), Decimal("5.90")


@pytest.fixture(autouse=True)
async def _isolated_history() -> AsyncIterator[None]:
    await purge_platform_list_rates()
    yield
    await purge_platform_list_rates()


@pytest.fixture(autouse=True)
def _cheap_minutes(monkeypatch: pytest.MonkeyPatch) -> None:
    """A minute costs us ₹3 on either voice, so which prices are below cost is this file's
    choice and not today's cost model's."""
    real = client_price_routes.card_margins

    def _margins(card: Any, **_kwargs: Any) -> Any:
        return tuple(
            (pack_id, voice, replace(verdict, cost=Decimal("3"), below_cost=verdict.rate < 3))
            for pack_id, voice, verdict in real(card, engine="fake")
        )

    monkeypatch.setattr(client_price_routes, "card_margins", _margins)


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def _tenant(tier: str = "self_serve") -> UUID:
    created = await create_org_with_receptionist(
        name="Price Clinic",
        slug=f"price-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email="owner@example.test",
        language="te-IN",
        created_by=None,
    )
    tenant_id = UUID(str(created["id"]))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET plan_tier = :p WHERE id = :i"),
            {"i": tenant_id, "p": tier},
        )
    return tenant_id


def _path(tenant_id: UUID) -> str:
    return f"/v1/admin/tenants/{tenant_id}/client-price"


def _headers(token: str, confirm: str | None = None) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if confirm is not None:
        headers["X-Confirm-Action"] = confirm
    return headers


async def _set(
    token: str,
    tenant_id: UUID,
    clear: Decimal = CLEAR,
    studio: Decimal = STUDIO,
    **more: Any,
) -> Any:
    async with _client() as http:
        return await http.post(
            _path(tenant_id),
            headers=_headers(token, set_price_confirmation(tenant_id, clear, studio)),
            json={
                "clear_inr_per_min": str(clear),
                "studio_inr_per_min": str(studio),
                "reason": "first client, agreed on the phone",
                "include_held_credit": False,
                **more,
            },
        )


async def _end(token: str, tenant_id: UUID) -> Any:
    async with _client() as http:
        return await http.post(
            f"{_path(tenant_id)}/end",
            headers=_headers(token, end_price_confirmation(tenant_id)),
            json={"reason": "the offer is over"},
        )


async def _pay(token: str, tenant_id: UUID, amount: str = "5000.00") -> None:
    async with _client() as http:
        paid = await http.post(
            f"/v1/admin/tenants/{tenant_id}/credits",
            headers=_headers(token, f"record_payment:{tenant_id}"),
            json={"amount_inr": amount, "payment_ref": f"UTR-{uuid.uuid4().hex[:10]}"},
        )
    assert paid.status_code == 200, paid.text


async def _open_rates(tenant_id: UUID) -> list[tuple[Decimal, Decimal]]:
    async with tenant_session(tenant_id) as session:
        return [
            (lot.clear_inr_per_min, lot.studio_inr_per_min)
            for lot in await read_open_lots(session, tenant_id=tenant_id)
        ]


def _code(response: Any) -> str:
    return str(response.json()["type"]).rsplit("/", 1)[1]


def _owner(tenant_id: UUID) -> Principal:
    return Principal(realm="client", role="owner", user_id=uuid.uuid4(), tenant_id=tenant_id)


# ── the price reaches everything the client buys ─────────────────────────────────────────


async def test_every_way_credit_arrives_is_priced_at_the_clients_own_price() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    assert (await _set(token, tenant_id)).status_code == 200
    await _pay(token, tenant_id)
    async with tenant_session(tenant_id) as session:
        await credit_captured_payment(
            session,
            payment=CapturedPayment(
                payment_id=f"pay_{uuid.uuid4().hex[:12]}",
                tenant_id=tenant_id,
                amount_inr=Decimal("2000"),
                currency="INR",
                pack_id="starter",
            ),
        )
    async with _client() as http:
        gift = await http.post(
            f"/v1/admin/tenants/{tenant_id}/credits/grants",
            headers=_headers(token, "grant_credits:500.00"),
            json={"amount_inr": "500.00", "grant_ref": "welcome", "reason": "a welcome gift"},
        )
    assert gift.status_code == 201, gift.text
    assert await _open_rates(tenant_id) == [(CLEAR, STUDIO)] * 3


async def test_another_client_still_pays_the_standard_price() -> None:
    token, special, other = await _make_admin(), await _tenant(), await _tenant()
    assert (await _set(token, special)).status_code == 200
    await _pay(token, other)
    assert await _open_rates(other) == [(STANDARD.clear_inr_per_min, STANDARD.studio_inr_per_min)]
    async with tenant_session(other) as session:
        assert await client_price_at(session, tenant_id=special, at=datetime.now(UTC)) is None, (
            "one client's price is invisible from another's session"
        )


async def test_a_past_month_is_read_at_the_price_it_had() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    before = datetime.now(UTC)
    assert (await _set(token, tenant_id)).status_code == 200
    async with tenant_session(tenant_id) as session:
        then = (await rate_card_at(session, tenant_id=tenant_id, at=before)).list_rates()
        now = (await rate_card_at(session, tenant_id=tenant_id, at=datetime.now(UTC))).list_rates()
    assert then.clear_inr_per_min == STANDARD.clear_inr_per_min
    assert now.clear_inr_per_min == CLEAR


def test_a_client_pays_the_lower_of_their_price_and_the_standard_one() -> None:
    """A standard price cut below the special price reaches the client too."""
    own = ClientPrice(CLEAR, STUDIO, "agreed", uuid.uuid4(), datetime.now(UTC))
    cut = {"starter": {"clear": Decimal("4.00"), "studio": Decimal("6.00")}}
    assert cells_for_client(cut, own) == {"starter": {"clear": Decimal("4.00"), "studio": STUDIO}}
    assert cells_for_client(cut, None) is cut


# ── the client sees their own price ──────────────────────────────────────────────────────


async def test_the_clients_price_list_and_voice_comparison_show_their_own_price() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    assert (await _set(token, tenant_id)).status_code == 200
    async with untenanted_session() as session:
        mine = await payment_routes.read_credit_packs(session, _owner(tenant_id))
        public = await payment_routes.rate_card_out(session)
    assert {(p.clear_inr_per_min, p.studio_inr_per_min) for p in mine.packs} == {(CLEAR, STUDIO)}
    assert mine.packs[0].clear_minutes == int(STANDARD.amount_inr / CLEAR)
    assert public.packs[0].clear_inr_per_min == STANDARD.clear_inr_per_min
    async with tenant_session(tenant_id) as session:
        tiers = (await tier_routes.voice_tiers(session, _owner(tenant_id))).tiers
    assert {t.tier: t.from_inr_per_min for t in tiers} == {"clear": CLEAR, "studio": STUDIO}


async def _schedule(rise: str, admin: UUID) -> datetime:
    at = datetime.now(UTC) + timedelta(days=40)
    card = card_with_rates(
        {
            pack.pack_id: {v: pack.inr_per_min(v) + Decimal(rise) for v in VOICE_TIERS}
            for pack in PACK_CATALOGUE
        }
    )
    async with untenanted_session() as session:
        await record_card(
            session,
            card=card,
            effective_from=at,
            self_serve_inr_per_min=card[0].clear_inr_per_min,
            recorded_by=admin,
            note="review",
        )
    return at


async def test_a_standard_price_rise_is_not_announced_to_a_client_it_does_not_touch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token, special, other = await _make_admin(), await _tenant(), await _tenant()
    assert (await _set(token, special)).status_code == 200
    at = await _schedule("0.50", UUID(token.rsplit(":", 1)[1]))
    async with untenanted_session() as session:
        assert (
            await payment_routes.read_credit_packs(session, _owner(special))
        ).next_change is None
        assert (await payment_routes.read_credit_packs(session, _owner(other))).next_change

    sent: list[str] = []

    class _Transport:
        def send(self, **message: Any) -> bool:
            sent.append(message["body"])
            return True

    monkeypatch.setattr(rate_card_notice, "get_transport", lambda _purpose=None: _Transport())
    notice = {"effective_from": at.isoformat()}
    assert (
        await notify_rate_card_change({}, {**notice, "tenant_id": str(special)})
        == "price_unchanged"
    )
    assert await notify_rate_card_change({}, {**notice, "tenant_id": str(other)}) == "sent"
    assert len(sent) == 1


async def test_a_standard_cut_below_the_special_price_is_announced_at_the_new_price(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    assert (await _set(token, tenant_id)).status_code == 200
    at = await _schedule("-0.40", UUID(token.rsplit(":", 1)[1]))
    sent: list[str] = []

    class _Transport:
        def send(self, **message: Any) -> bool:
            sent.append(message["body"])
            return True

    monkeypatch.setattr(rate_card_notice, "get_transport", lambda _purpose=None: _Transport())
    told = await notify_rate_card_change(
        {}, {"tenant_id": str(tenant_id), "effective_from": at.isoformat()}
    )
    assert told == "sent"
    assert "₹4.1" in sent[0] and "₹5.6" in sent[0]


# ── the credit they already hold ─────────────────────────────────────────────────────────


async def test_held_credit_keeps_its_price_unless_the_operator_includes_it() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    await _pay(token, tenant_id)
    first = await _set(token, tenant_id)
    assert first.status_code == 200, first.text
    standard = (STANDARD.clear_inr_per_min, STANDARD.studio_inr_per_min)
    assert await _open_rates(tenant_id) == [standard]
    assert Decimal(first.json()["held_above_price_inr"]) == Decimal("5000")

    # The same two prices again, now covering held credit: allowed, because it does something.
    again = await _set(token, tenant_id, include_held_credit=True)
    assert again.status_code == 200, again.text
    assert await _open_rates(tenant_id) == [(CLEAR, STUDIO)]
    assert Decimal(again.json()["held_above_price_inr"]) == 0


async def test_the_clients_own_history_calls_a_lowered_price_what_it_is() -> None:
    """Lowering held credit writes an entry that moves no money, one for each purchase."""
    token, tenant_id = await _make_admin(), await _tenant()
    await _pay(token, tenant_id)
    assert (await _set(token, tenant_id, include_held_credit=True)).status_code == 200
    ledger = await read_wallet_ledger(_owner(tenant_id), limit=10)
    lowered, paid = ledger.entries
    assert (lowered.delta_inr, lowered.label) == (Decimal("0.00"), PRICE_LOWERED_LABEL)
    assert paid.label is None


async def _answered_call(tenant_id: UUID, *, seconds: int) -> UUID:
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, ended_at, duration_s) VALUES (:i, :t, :a, :e, 'outbound', "
                "'completed', now(), now(), :s)"
            ),
            {
                "i": uuid.uuid4(),
                "t": tenant_id,
                "a": agent_id,
                "e": f"x_{uuid.uuid4()}",
                "s": seconds,
            },
        )
    return UUID(str(agent_id))


async def test_pips_estimate_is_at_the_price_of_the_credit_the_calls_will_use() -> None:
    """Held credit keeps its own price and is used first, so "at most" at the new lower price is
    less than the calls will take."""
    token, tenant_id = await _make_admin(), await _tenant()
    agent_id = await _answered_call(tenant_id, seconds=60)

    async def said() -> str:
        async with tenant_session(tenant_id) as session:
            return (
                await dial_estimate(session, tenant_id=tenant_id, agent_id=agent_id, calls=10)
            ).note

    async with tenant_session(tenant_id) as session:
        voice = await session.scalar(
            text("SELECT tts_voice FROM agents WHERE id = :i"), {"i": agent_id}
        )
    tier = voice_tier(voice)
    own = {"clear": CLEAR, "studio": STUDIO}[tier]

    assert (await _set(token, tenant_id)).status_code == 200
    # No credit yet: what they buy next is at their own price.
    assert f"at {exact_inr(own)}/min" in await said()
    assert (await _end(token, tenant_id)).status_code == 200
    await _pay(token, tenant_id)
    assert (await _set(token, tenant_id)).status_code == 200
    assert f"at {exact_inr(STANDARD.inr_per_min(tier))}/min" in await said()


async def test_held_credit_never_gets_dearer_on_either_voice() -> None:
    """Credit bought at a lower Clear price keeps it when the new price is lower on Studio."""
    token, tenant_id = await _make_admin(), await _tenant()
    assert (await _set(token, tenant_id, Decimal("4.00"), Decimal("6.00"))).status_code == 200
    await _pay(token, tenant_id)
    mixed = await _set(token, tenant_id, Decimal("4.30"), Decimal("5.50"), include_held_credit=True)
    assert mixed.status_code == 200, mixed.text
    assert await _open_rates(tenant_id) == [(Decimal("4.0000"), Decimal("5.5000"))]
    # And credit already at or under the price on both voices is left as it is.
    await _set(token, tenant_id, Decimal("4.20"), Decimal("5.60"), include_held_credit=True)
    assert await _open_rates(tenant_id) == [(Decimal("4.0000"), Decimal("5.5000"))]


# ── ending it, and the history ───────────────────────────────────────────────────────────


async def test_ending_it_prices_new_credit_at_the_standard_price_and_keeps_the_history() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    assert (await _set(token, tenant_id)).status_code == 200
    await _pay(token, tenant_id)
    ended = await _end(token, tenant_id)
    assert ended.status_code == 200, ended.text
    body = ended.json()
    assert body["special"] is False
    assert [row["clear_inr_per_min"] for row in body["history"]] == [None, "4.2500"]
    assert body["history"][1]["set_by_name"] == "Ops"
    await _pay(token, tenant_id)
    assert await _open_rates(tenant_id) == [
        (CLEAR, STUDIO),
        (STANDARD.clear_inr_per_min, STANDARD.studio_inr_per_min),
    ]
    twice = await _end(token, tenant_id)
    assert _code(twice) == "client_price_not_set"


async def test_the_read_says_both_prices_and_what_a_minute_costs_us() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    async with _client() as http:
        before = (await http.get(_path(tenant_id), headers=_headers(token))).json()
    assert before["special"] is False and before["history"] == []
    after = (await _set(token, tenant_id)).json()
    assert after["voices"] == [
        {
            "voice": voice,
            "label": voice_tier_label(voice),
            "standard_inr_per_min": str(STANDARD.inr_per_min(voice)),
            "special_inr_per_min": f"{price:.4f}",
            "pays_inr_per_min": f"{price:.4f}",
            "cost_inr_per_min": "3.00",
        }
        for voice, price in (("clear", CLEAR), ("studio", STUDIO))
    ]


async def test_both_acts_are_audited_with_the_operator() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    await _set(token, tenant_id)
    await _end(token, tenant_id)
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT action, object_type, actor_id FROM audit_log "
                    "WHERE tenant_id = :t AND action LIKE 'credit.client_price%' ORDER BY at"
                ),
                {"t": tenant_id},
            )
        ).all()
    assert [(row[0], row[1]) for row in rows] == [
        ("credit.client_price_set", "client_prices"),
        ("credit.client_price_ended", "client_prices"),
    ]
    assert {str(row[2]) for row in rows} == {token.rsplit(":", 1)[1]}


# ── what is refused ──────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("clear", "studio", "code"),
    [
        ("4.60", "5.90", "client_price_above_standard"),
        ("4.00", "6.10", "client_price_above_standard"),
        ("4.20", "4.10", "client_price_studio_below_clear"),
        ("4.50", "6.00", "client_price_is_standard"),
        ("2.90", "5.90", "client_price_below_cost"),
    ],
)
async def test_a_price_that_makes_no_sense_is_refused_and_writes_nothing(
    clear: str, studio: str, code: str
) -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    refused = await _set(token, tenant_id, Decimal(clear), Decimal(studio))
    assert refused.status_code == 422, refused.text
    assert _code(refused) == code
    async with tenant_session(tenant_id) as session:
        assert await client_price_at(session, tenant_id=tenant_id, at=datetime.now(UTC)) is None


async def test_a_refused_price_is_said_to_the_paisa() -> None:
    """Rounded to a tenth this read "Clear ₹4.5 against ₹4.5"."""
    token, tenant_id = await _make_admin(), await _tenant()
    refused = await _set(token, tenant_id, Decimal("4.54"), Decimal("5.90"))
    assert "Clear ₹4.54 against ₹4.50" in refused.json()["detail"]


async def test_a_price_below_our_cost_is_allowed_when_the_operator_says_so() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    allowed = await _set(token, tenant_id, Decimal("2.90"), STUDIO, accept_below_cost=True)
    assert allowed.status_code == 200, allowed.text


async def test_the_same_price_twice_is_refused_as_no_change() -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    await _set(token, tenant_id)
    assert _code(await _set(token, tenant_id)) == "client_price_unchanged"


async def test_an_invoiced_account_has_no_price_to_set() -> None:
    token, tenant_id = await _make_admin(), await _tenant("managed")
    assert _code(await _set(token, tenant_id)) == "client_price_not_prepaid"
    async with _client() as http:
        read = (await http.get(_path(tenant_id), headers=_headers(token))).json()
    assert read["not_available"]


async def test_a_confirmation_works_for_one_client_and_one_pair_of_prices() -> None:
    token, tenant_id, other = await _make_admin(), await _tenant(), await _tenant()
    body = {
        "clear_inr_per_min": str(CLEAR),
        "studio_inr_per_min": str(STUDIO),
        "reason": "agreed",
        "include_held_credit": False,
    }
    async with _client() as http:
        for confirm in (
            None,
            set_price_confirmation(other, CLEAR, STUDIO),
            set_price_confirmation(tenant_id, Decimal("4.00"), STUDIO),
        ):
            refused = await http.post(_path(tenant_id), headers=_headers(token, confirm), json=body)
            assert refused.status_code == 403, refused.text
        ended = await http.post(
            f"{_path(tenant_id)}/end", headers=_headers(token), json={"reason": "agreed"}
        )
    assert ended.status_code == 403, ended.text


@pytest.mark.parametrize(
    "broken",
    [
        {"clear_inr_per_min": 4.25},
        {"clear_inr_per_min": "0"},
        {"studio_inr_per_min": "5.900001"},
        {"studio_inr_per_min": "five"},
        {"reason": "   "},
    ],
)
async def test_a_price_is_an_exact_string_and_a_reason_is_words(broken: dict[str, Any]) -> None:
    token, tenant_id = await _make_admin(), await _tenant()
    assert (await _set(token, tenant_id, **broken)).status_code == 422


async def test_a_session_with_no_admin_identity_sets_nothing() -> None:
    tenant_id = await _tenant()
    nobody = Principal(realm="admin", role="superadmin", user_id=None, tenant_id=None)
    with pytest.raises(ProblemError) as raised:
        await client_price_routes.end_client_price(
            tenant_id,
            client_price_routes.EndClientPriceIn(reason="no name on it"),
            Request({"type": "http", "headers": [], "client": None}),
            nobody,
            StepUp(present=False, verified_at=None),
            end_price_confirmation(tenant_id),
        )
    assert raised.value.code == "client_price_actor_unknown"


# ── the table ────────────────────────────────────────────────────────────────────────────


async def test_the_history_cannot_be_edited_or_read_across_clients() -> None:
    token, tenant_id, other = await _make_admin(), await _tenant(), await _tenant()
    await _set(token, tenant_id)
    async with tenant_session(other) as session:
        seen = (await session.execute(text("SELECT count(*) FROM client_prices"))).scalar_one()
    assert seen == 0
    for statement in ("UPDATE client_prices SET reason = 'x'", "DELETE FROM client_prices"):
        with pytest.raises(DBAPIError):
            async with tenant_session(tenant_id) as session:
                await session.execute(text(statement))
