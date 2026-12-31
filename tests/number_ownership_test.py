"""Who pays for a number, kept while the platform that answers it changes.

A number our own Plivo account rents (the main account or a client's sub-account) is ours whichever
engine answers it: the client pays one rent, and it can be released, held and forwarded to. One a
client brought is the client's. Plivo is `plivo_subaccount_fakes.PlivoReseller`.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import httpx
import pytest
from apps.api.billing.cost_attestations import AttestedCost
from apps.api.campaigns import number_accounts, number_supply
from apps.api.campaigns.number_holds import place_holds
from apps.api.campaigns.number_pricing import AttestedNumberPrice
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine.carriers import PlivoCarrier, install_carrier, number_handle, on_our_plivo
from apps.api.engine.number_shapes import renting_carrier
from apps.api.engine.vendor_http import EngineRejectedError
from apps.api.forwarding.service import whyb_numbers
from apps.workers import number_rental
from sqlalchemy import text
from tests.engine_switch_test import Account, NamedEngine
from tests.engine_switch_test import account as account
from tests.engine_switch_test import engines as engines
from tests.number_accounts_test import _e164, _headers, _http
from tests.plivo_subaccount_fakes import MAIN_AUTH, PlivoReseller
from tests.plivo_subaccounts_test import plivo as plivo
from whyb_shared.engine import ProvisionedNumber

pytestmark = [pytest.mark.rls, pytest.mark.asyncio]


@pytest.fixture(autouse=True)
def _priced(monkeypatch: pytest.MonkeyPatch) -> None:
    async def price(_session: Any) -> AttestedNumberPrice:
        return AttestedNumberPrice(
            id=uuid.uuid4(),
            inr_per_month=Decimal("700"),
            source="test",
            attested_at=datetime.now(UTC),
        )

    monkeypatch.setattr(number_accounts, "attested_price_inr", price)


def _held(plivo: PlivoReseller, e164: str, *, subaccount: str | None = None) -> None:
    plivo.numbers[e164[1:]] = {
        "number": e164[1:],
        "voice_enabled": True,
        "subaccount": subaccount,
        "application": None,
    }


def _lists(monkeypatch: pytest.MonkeyPatch, engines: dict[str, NamedEngine], e164: str) -> str:
    """Our loop lists the number from Plivo. Its handle for it."""
    ref = number_handle("plivo", e164[1:])

    async def on_our_loop() -> Sequence[ProvisionedNumber]:
        return [
            ProvisionedNumber(e164=e164, provider="plivo", engine_number_ref=ref, engine_owned=True)
        ]

    monkeypatch.setattr(engines["pipecat"], "list_engine_numbers", on_our_loop)
    return ref


async def _give(account: Account, provider: str, e164: str) -> Any:
    async with _http() as http:
        return await http.post(
            f"/v1/admin/tenants/{account.tenant_id}/numbers",
            json={"e164": e164, "series": "standard", "provider": provider, "direction": "both"},
            headers={
                **await _headers(),
                "X-Confirm-Action": f"provision_number:{account.tenant_id}",
            },
        )


async def _row(account: Account, e164: str) -> Any:
    async with tenant_session(account.tenant_id) as session:
        return (
            await session.execute(
                text(
                    "SELECT id, provider, engine_number_ref, engine_owned, client_inr_per_month, "
                    "inbound_line_id FROM phone_numbers WHERE e164 = :e AND released_at IS NULL"
                ),
                {"e": e164},
            )
        ).one()


async def _rents_charged(account: Account) -> int:
    async with tenant_session(account.tenant_id) as session:
        return int(
            await session.scalar(
                text(
                    "SELECT (SELECT count(*) FROM credit_ledger "
                    "WHERE meta->>'kind' = 'number_rental') "
                    "+ (SELECT count(*) FROM one_time_charges WHERE kind = 'number_rental')"
                )
            )
            or 0
        )


async def _meter(
    account: Account, monkeypatch: pytest.MonkeyPatch
) -> tuple[list[str], list[Decimal]]:
    """What the monthly cost run asked the rent of, and every rent metered for this client."""
    asked: list[str] = []

    async def only() -> list[uuid.UUID]:
        return [account.tenant_id]

    async def attested(_session: Any, *, subject: Any, at: datetime) -> AttestedCost:
        asked.append(subject)
        return AttestedCost(
            subject=subject,
            value=Decimal("250") if subject == "carrier_number_month" else Decimal("400"),
            effective_from=at,
            attested_at=at,
            attested_by=None,
            source_note="fixture",
        )

    monkeypatch.setattr(number_rental, "_directory", only)
    monkeypatch.setattr(number_rental, "attested_cost", attested)
    await number_rental.meter_number_rentals({"job_try": 3})
    async with tenant_session(account.tenant_id) as session:
        costs = await session.scalars(
            text("SELECT unit_cost_paid FROM usage_events WHERE unit_type = 'number_rental'")
        )
        return asked, [Decimal(c) for c in costs]


# --- the handle says who rents it ----------------------------------------------------------------


async def test_a_handle_says_which_carrier_of_ours_rents_the_number() -> None:
    assert renting_carrier("pipecat:plivo:9180") == "plivo"
    assert renting_carrier("pipecat:exotel:SID1") == "exotel"
    # A row the engine D-1408 removed left names it the same way.
    assert renting_carrier("bolna:plivo:abc") == "plivo"
    for other in (None, "", "bolna:abc", "bolna:trunk-1", "num_1"):
        assert renting_carrier(other) is None


# --- recorded for a client -----------------------------------------------------------------------


async def test_a_number_of_our_plivo_account_recorded_on_our_loop_is_ours(
    account: Account,
    engines: dict[str, NamedEngine],
    plivo: PlivoReseller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    number = _e164()
    _held(plivo, number)
    raw = _lists(monkeypatch, engines, number)
    given = await _give(account, "pipecat", number)
    assert given.status_code == 201, given.text
    row = await _row(account, number)
    assert (row.provider, row.engine_owned) == ("pipecat", True)
    assert row.engine_number_ref == raw
    assert row.client_inr_per_month == Decimal("700")
    assert await _rents_charged(account) == 1
    async with tenant_session(account.tenant_id) as session:
        assert row.id in {n.id for n in await whyb_numbers(session)}
        assert row.id in await place_holds(
            session, tenant_id=account.tenant_id, reason="account_closed"
        )
    # What it costs us is the carrier's rent.
    asked, costs = await _meter(account, monkeypatch)
    assert "carrier_number_month" in asked and costs == [Decimal("250")]


async def test_a_number_taken_back_and_recorded_again_is_not_charged_twice(
    account: Account,
    engines: dict[str, NamedEngine],
    plivo: PlivoReseller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Three records of one number in one month: the first paid for it, the second was covered by
    the first, and the third by the second."""
    number = _e164()
    _held(plivo, number)
    _lists(monkeypatch, engines, number)
    for _record in range(3):
        assert (await _give(account, "pipecat", number)).status_code == 201
        held = await _row(account, number)
        _asked, costs = await _meter(account, monkeypatch)
        assert costs == [Decimal("250")]
        assert await _rents_charged(account) == 1
        async with tenant_session(account.tenant_id) as session:
            await number_supply.release_number(
                session, engines["pipecat"], number_id=held.id, keep=True, knowingly=True
            )
    assert number[1:] in plivo.numbers


# --- given up ------------------------------------------------------------------------------------


async def test_our_number_left_by_a_removed_engine_is_given_up_at_the_phone_company(
    account: Account,
    engines: dict[str, NamedEngine],
    plivo: PlivoReseller,
) -> None:
    """No adapter reaches that engine, and our own carrier account goes on being charged."""
    number, number_id = _e164(), uuid.uuid4()
    _held(plivo, number)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, e164, series, provider, direction, "
                "dlt_status, engine_number_ref, engine_owned, created_at, updated_at) VALUES "
                "(:id, :t, :e, 'standard', 'bolna', 'both', 'pending', :ref, true, now(), now())"
            ),
            {
                "id": number_id,
                "t": account.tenant_id,
                "e": number,
                "ref": f"bolna:plivo:{number_id}",
            },
        )
        await number_supply.release_number(
            session, engines["pipecat"], number_id=number_id, knowingly=True
        )
        assert await session.scalar(
            text("SELECT released_at IS NOT NULL FROM phone_numbers WHERE id = :id"),
            {"id": number_id},
        )
    assert number[1:] not in plivo.numbers


async def test_the_number_check_knows_our_number_on_our_loop(
    account: Account,
    engines: dict[str, NamedEngine],
    plivo: PlivoReseller,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    number = _e164()
    _held(plivo, number)
    raw = _lists(monkeypatch, engines, number)
    assert (await _give(account, "pipecat", number)).status_code == 201
    assert (await _row(account, number)).engine_number_ref == raw

    async def only() -> list[uuid.UUID]:
        return [account.tenant_id]

    raised: list[str] = []
    monkeypatch.setattr(number_rental, "_directory", only)
    monkeypatch.setattr(number_rental, "alert", lambda _stage, code, **_kw: raised.append(code))
    assert get_settings().engine == "pipecat"
    await number_rental.reconcile_engine_numbers({})
    assert raised == []


# --- what Plivo cannot say -----------------------------------------


async def test_without_a_plivo_account_of_ours_no_number_is_ours_there(
    plivo: PlivoReseller, monkeypatch: pytest.MonkeyPatch
) -> None:
    number = _e164()
    _held(plivo, number)
    assert await on_our_plivo(number) is not None
    monkeypatch.setattr(get_settings(), "plivo_auth_id", None)
    assert await on_our_plivo(number) is None


async def test_plivo_failing_to_answer_is_not_read_as_the_clients_number() -> None:
    """Recorded as the client's, it would be rented by us and charged to nobody."""

    def refuses(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": "not authorised"})

    client = httpx.AsyncClient(
        transport=httpx.MockTransport(refuses), base_url="https://api.plivo.com"
    )
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(get_settings(), "plivo_auth_id", MAIN_AUTH)
        patch.setattr(get_settings(), "plivo_auth_token", "token")
        install_carrier(PlivoCarrier(client))
        try:
            with pytest.raises(EngineRejectedError):
                await on_our_plivo(_e164())
        finally:
            install_carrier(None)
