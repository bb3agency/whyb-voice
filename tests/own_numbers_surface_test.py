"""What the client number screens are told, so they offer only what the server does.

* `GET /v1/campaigns/numbers` says `releasable` exactly when the client release route would
  accept the number (one the client bought itself), and says `answerable` for a voice-platform
  number from the agent our record has it answer.
* A replayed purchase reports `first_period = "replayed"`.
* Uploading KYC documents and accepting the pledge are named view-as acts, so `/v1/me`
  reports them and the page can disable them with the server's own reason.
"""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns.engine_number_purchase import (
    purchase_readiness,
    release_engine_number,
)
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import VIEW_AS_WITHHELD_ACTS
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.numbers_support import attested_price as _attested
from tests.numbers_support import buy_headers
from tests.numbers_support import client_headers as _client_headers
from tests.numbers_support import http as _http
from tests.plivo_chain_test import (  # noqa: F401 - the fixtures
    Phones,
    _buy,
    _client,
    _ready,
    phones,
    store,
)

pytestmark = [pytest.mark.rls]

NUMBERS = "/v1/campaigns/numbers"


async def _operator_number(tenant_id: UUID) -> UUID:
    """A number an operator gave the client from our phone company's account."""
    digits = f"9180{uuid.uuid4().int % 10**8:08d}"
    async with tenant_session(tenant_id) as session:
        return UUID(
            str(
                (
                    await session.execute(
                        text(
                            "INSERT INTO phone_numbers (id, tenant_id, e164, series, provider, "
                            "direction, dlt_status, engine_number_ref, engine_owned, created_at, "
                            "updated_at) VALUES (gen_random_uuid(), :t, :e, 'standard', 'pipecat', "
                            "'both', 'pending', :ref, true, now(), now()) RETURNING id"
                        ),
                        {"t": tenant_id, "e": f"+{digits}", "ref": f"pipecat:plivo:{digits}"},
                    )
                ).scalar_one()
            )
        )


async def _answering(tenant_id: UUID, *, direction: str) -> UUID:
    async with tenant_session(tenant_id) as session:
        agent_id = (
            await session.execute(
                text("SELECT id FROM agents WHERE tenant_id = :tid ORDER BY created_at LIMIT 1"),
                {"tid": tenant_id},
            )
        ).scalar_one()
        await session.execute(
            text(
                "UPDATE agents SET engine_agent_ref = :ref, engine = 'pipecat', status = 'live', "
                "direction = :d WHERE id = :aid"
            ),
            {"ref": f"pipecat:ag_{uuid.uuid4().hex[:10]}", "d": direction, "aid": agent_id},
        )
    return UUID(str(agent_id))


async def _bind(tenant_id: UUID, number_id: UUID, agent_id: UUID | None) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE phone_numbers SET agent_id = :a WHERE id = :n"),
            {"a": agent_id, "n": number_id},
        )


async def _listed(tenant_id: UUID) -> dict[str, dict[str, Any]]:
    headers = await _client_headers(tenant_id)
    async with _http() as http:
        response = await http.get(NUMBERS, headers=headers)
    assert response.status_code == 200, response.text
    return {row["id"]: row for row in response.json()}


# --- releasable and answerable on the voice platform ----------------------------------------


async def test_only_a_number_the_client_bought_is_releasable(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    await _attested()
    tenant_id = await _ready(phones, store)
    bought = await _buy(tenant_id, phones.on_sale("BENGALURU"))
    given = await _operator_number(tenant_id)

    rows = await _listed(tenant_id)

    assert rows[str(bought.number_id)]["releasable"] is True
    assert rows[str(given)]["releasable"] is False, "an operator's number stays an operator's"


async def test_a_voice_platform_number_answers_from_its_recorded_agent(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    tenant_id = await _client()
    number = await _operator_number(tenant_id)

    assert (await _listed(tenant_id))[str(number)]["answerable"] is False, "no agent on it"

    inbound = await _answering(tenant_id, direction="inbound")
    await _bind(tenant_id, number, inbound)
    assert (await _listed(tenant_id))[str(number)]["answerable"] is True

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET direction = 'outbound' WHERE id = :a"), {"a": inbound}
        )
    assert (await _listed(tenant_id))[str(number)]["answerable"] is False, "it answers nothing"


# --- what a purchase refuses -----------------------------------------------------------------


async def test_a_price_changed_since_the_screen_loaded_is_refused(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    price = await _attested()
    tenant_id = await _ready(phones, store)
    with pytest.raises(ProblemError) as changed:
        await _buy(tenant_id, phones.on_sale("BENGALURU"), quoted_inr_per_month=price + 1)
    assert changed.value.code == "number_price_changed"
    assert phones.bought == []


async def test_a_trial_account_buys_nothing(
    phones: Phones,  # noqa: F811 - the fixture
) -> None:
    await _attested()
    tenant_id = await _client(trial=True)
    async with tenant_session(tenant_id) as session:
        readiness = await purchase_readiness(session, tenant_id=tenant_id)
    assert readiness.step == "add_credit"
    with pytest.raises(ProblemError):
        await _buy(tenant_id, phones.on_sale("BENGALURU"))
    assert phones.bought == []


async def test_a_number_our_own_rules_refuse_is_never_bought(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    await _attested()
    tenant_id = await _ready(phones, store)
    with pytest.raises(ProblemError) as refused:
        await _buy(tenant_id, phones.sell("140", "BENGALURU")[:12])
    assert refused.value.code in {"number_series_not_purchasable", "engine_number_unavailable"}
    assert phones.bought == []


async def test_releasing_a_number_twice_changes_nothing_the_second_time(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    await _attested()
    tenant_id = await _ready(phones, store)
    bought = await _buy(tenant_id, phones.on_sale("BENGALURU"))
    outcomes = []
    for _ in range(2):
        async with tenant_session(tenant_id) as session:
            outcomes.append(
                await release_engine_number(
                    session, tenant_id=tenant_id, number_id=bought.number_id
                )
            )
    assert outcomes == [True, False]


async def test_a_resumed_purchase_of_a_number_another_business_recorded_is_refused(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    """A press that never reached the phone company, resumed after another business bought the
    number, is told it is gone rather than "press Buy again" for ever."""
    await _attested()
    first = await _ready(phones, store)
    second = await _ready(phones, store)
    offered, key = phones.on_sale("BENGALURU"), f"key-{uuid.uuid4().hex}"
    phones.search_down = True
    with pytest.raises(ProblemError) as unclear:
        await _buy(second, offered, key=key)
    assert unclear.value.code == "engine_number_purchase_unconfirmed"
    phones.search_down = False
    await _buy(first, offered)
    with pytest.raises(ProblemError) as gone:
        await _buy(second, offered, key=key)
    assert gone.value.code == "engine_number_unavailable"
    assert [one["number"] for one in phones.bought] == [offered]


# --- purchase replay -------------------------------------------------------------------------


async def test_a_replayed_purchase_says_so_in_first_period(
    phones: Phones,  # noqa: F811 - the fixture
    store: dict[str, bytes],  # noqa: F811
) -> None:
    price = await _attested()
    tenant_id = await _ready(phones, store)
    headers = await _client_headers(tenant_id)
    body = {
        "number": phones.on_sale("BENGALURU"),
        "request_key": f"key-{uuid.uuid4().hex}",
        "inr_per_month": str(price),
    }
    async with _http() as http:
        as_float = await http.post(
            "/v1/numbers/own/purchase",
            json={**body, "inr_per_month": float(price)},
            headers=buy_headers(headers),
        )
        assert as_float.status_code == 422, "the confirmed price is a string, never a float"
        first = await http.post("/v1/numbers/own/purchase", json=body, headers=buy_headers(headers))
        again = await http.post("/v1/numbers/own/purchase", json=body, headers=buy_headers(headers))
    assert first.status_code == 201, first.text
    assert first.json()["first_period"] == "charged"
    assert (again.json()["replayed"], again.json()["first_period"]) == (True, "replayed")


# --- the business's own acts, named for view-as ---------------------------------------------


def _operator(tenant_id: UUID) -> Principal:
    return Principal(
        realm="admin",
        user_id=uuid.uuid4(),
        tenant_id=tenant_id,
        role="owner",
        impersonating=True,
    )


class _Request:
    client = None
    headers: dict[str, str] = {}  # noqa: RUF012


async def test_view_as_is_refused_uploads_and_the_pledge_with_the_named_reason() -> None:
    from apps.api.compliance import outbound_pledge
    from apps.api.compliance.kyc_routes import upload_document
    from apps.api.compliance.outbound_pledge_routes import (
        OutboundPledgeIn,
        accept_outbound_pledge,
    )

    tenant_id = await _client()
    operator = _operator(tenant_id)
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as upload:
            await upload_document(
                _Request(),  # type: ignore[arg-type]
                session,
                operator,
                None,  # type: ignore[arg-type]
                "business",
                "gst",
                None,  # type: ignore[arg-type]
            )
        with pytest.raises(ProblemError) as pledge:
            await accept_outbound_pledge(
                OutboundPledgeIn(
                    version=outbound_pledge.PLEDGE_VERSION,
                    text_sha256=outbound_pledge.PLEDGE_TEXT_SHA256,
                ),
                _Request(),  # type: ignore[arg-type]
                session,
                operator,
            )
    assert upload.value.detail == VIEW_AS_WITHHELD_ACTS["compliance.kyc_documents"]
    assert pledge.value.detail == VIEW_AS_WITHHELD_ACTS["compliance.outbound_pledge"]
