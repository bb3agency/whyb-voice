"""A new voice company on the accounts an operator names for testing, before clients have been told:
those accounts choose, hear and speak with its voices, and no other account ever sees them. And its
switch, which waits for everything before it."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents import company_offer, engine_voices, hosted_voices
from apps.api.agents.engine_catalogue_routes import engine_catalogue, engine_voice_preview
from apps.api.agents.engine_choice import require_engine_choice
from apps.api.agents.hosted_voices import agents_without_their_voice, record_preview
from apps.api.core import platform_config
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine import engine_named, on_engine
from apps.api.engine.clear_companies import KOYAL, heard_voice_id
from apps.api.healer import voice as healer_voice
from apps.api.main import app
from apps.api.ops.config_service import set_value
from apps.api.worker import voice_places
from apps.workers import storage
from sqlalchemy import text
from tests.company_voice_support import opened
from tests.hosted_voice_fakes import CatalogueRows
from tests.koyal_voices_test import (
    EVERY_PRICE,
    MAN,
    _no_places_taken,
    account,
    koyal_row,
    rows,
)
from tests.own_call_loop_test import Place, carrier, loop, make_place
from tests.own_loop_fakes import FakeCarrier

#: Fixtures of other files, used here by name.
__all__ = ["_no_places_taken", "account", "carrier", "loop", "rows"]

pytestmark = pytest.mark.rls

KEY = "koyal_test_tenant_ids"
VOICE = f"engine:{MAN}"


def _readiness(**over: Any) -> company_offer.CompanyReadiness:
    """Everything done but telling clients."""
    done: dict[str, Any] = {
        "enabled": False,
        "key_saved": True,
        "price_inr_per_kchar": 1,
        "minutes_attested": True,
        "voices_on": 1,
        "disclosed": False,
    }
    return company_offer.CompanyReadiness(company=KOYAL, **{**done, **over})


def _is(monkeypatch: pytest.MonkeyPatch, found: company_offer.CompanyReadiness) -> None:
    async def read(*_asked: Any) -> company_offer.CompanyReadiness:
        return found

    monkeypatch.setattr(company_offer, "company_readiness", read)


@pytest.fixture
def named(account: None, monkeypatch: pytest.MonkeyPatch) -> Any:
    """Our account saved, the voices off for clients, and the accounts given named for testing."""

    async def every_price(*_a: Any, **_kw: Any) -> frozenset[str]:
        return EVERY_PRICE

    from apps.api.agents import engine_catalogue_routes, engine_choice

    for module in (engine_catalogue_routes, engine_choice, engine_voices, healer_voice):
        monkeypatch.setattr(module, "attested_rate_keys", every_price)

    def name(*tenants: UUID) -> None:
        monkeypatch.setattr(get_settings(), KEY, ",".join(map(str, tenants)))

    return name


def _client(tenant_id: UUID | None) -> Principal:
    return Principal(realm="client", user_id=uuid.uuid4(), tenant_id=tenant_id, role="owner")


# --- who is offered them ------------------------------------------------------------------------


async def test_another_client_never_sees_hears_or_chooses_them(
    carrier: FakeCarrier,
    rows: CatalogueRows,
    named: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await koyal_row(rows, MAN)
    async with admin_session() as session:
        await record_preview(
            session, voice_id=VOICE, object_key="k", content_type="audio/mpeg", source="vendor"
        )

    async def stored(_key: str) -> bytes:
        return b"ID3"

    monkeypatch.setattr(storage, "read_voice_preview", stored)
    chosen, other = await make_place(), await make_place()
    named(chosen.tenant)

    async def sees(tenant_id: UUID | None) -> bool:
        shown = await engine_catalogue(_client(tenant_id))
        return VOICE in {voice.voice_id for voice in shown.voices}

    async def choose(tenant_id: UUID | None) -> str:
        async with untenanted_session() as session:
            return await require_engine_choice(
                session,
                engine_named("pipecat"),
                voice_id=VOICE,
                model_id=None,
                tenant_id=tenant_id,
            )

    with on_engine("pipecat"):
        assert await sees(chosen.tenant)
        assert (await engine_voice_preview(_client(chosen.tenant), VOICE)).body == b"ID3"
        assert await choose(chosen.tenant) == "studio"
        for stranger in (other.tenant, None):
            assert not await sees(stranger)
            with pytest.raises(ProblemError) as unheard:
                await engine_voice_preview(_client(stranger), VOICE)
            assert unheard.value.kind == "not_found"
            with pytest.raises(ProblemError) as refused:
                await choose(stranger)
            assert refused.value.code == "engine_voice_not_on_offer"

        # The healer and the engine switch pick for one client, and ask for that client.
        backups = {
            tenant: await healer_voice.backup_voices(
                tenant, agent, failed="engine:sarvam-v3-priya", language="te-IN"
            )
            for tenant, agent in ((chosen.tenant, chosen.agent), (other.tenant, other.agent))
        }
        assert VOICE not in backups[other.tenant]
        async with untenanted_session() as session:
            for tenant_id, offered in ((chosen.tenant, True), (other.tenant, False)):
                held = await hosted_voices.offered_hosted_voices(session, tenant_id=tenant_id)
                assert (VOICE in {row.voice_id for row in held}) is offered


def test_the_one_question_is_asked_of_the_key_first(named: Any) -> None:
    ours, theirs = uuid.uuid4(), uuid.uuid4()
    named(ours)
    assert KOYAL.ready(ours) and not KOYAL.ready(theirs) and not KOYAL.ready(None)
    get_settings().plivo_speech_auth_token = ""
    assert not KOYAL.ready(ours)


# --- naming them ----------------------------------------------------------------------------------


async def test_an_account_is_named_once_its_calls_can_be_spoken_and_costed(
    carrier: FakeCarrier, named: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    ours, second = (await make_place()).tenant, (await make_place()).tenant

    async def save(value: str | None) -> None:
        async with untenanted_session() as session:
            await company_offer.assert_may_be_tested(session, KOYAL, value)

    # Clients not having been told does not stand in the way, and everything else does.
    _is(monkeypatch, _readiness())
    await save(str(ours))
    for missing in (
        {"key_saved": False},
        {"price_inr_per_kchar": None},
        {"minutes_attested": False},
        {"voices_on": 0},
    ):
        _is(monkeypatch, _readiness(**missing))
        with pytest.raises(ProblemError) as refused:
            await save(str(ours))
        assert refused.value.code == "clear_company_not_ready"
        assert "Tell clients" not in (refused.value.remediation or "")
    # Keeping one or taking one off is never refused, whatever has gone missing since.
    named(ours, second)
    await save(str(second))
    await save(None)

    _is(monkeypatch, _readiness())
    for unknown in (str(uuid.uuid4()), "Ravi Stores"):
        with pytest.raises(ProblemError) as stranger:
            await save(unknown)
        assert stranger.value.code == "clear_company_test_account_unknown"


async def test_the_list_is_saved_with_a_confirmation_and_a_record(
    carrier: FakeCarrier, monkeypatch: pytest.MonkeyPatch
) -> None:
    _is(monkeypatch, _readiness())
    ours, admin_id = (await make_place()).tenant, uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    headers = {"Authorization": f"Bearer dev:admin:{admin_id}", "If-Match": '"0"'}
    body = {"value": str(ours), "reason": "Hear it on a phone"}
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://api") as http:
            unconfirmed = await http.put(f"/v1/ops/config/{KEY}", headers=headers, json=body)
            assert unconfirmed.status_code >= 400
            saved = await http.put(
                f"/v1/ops/config/{KEY}",
                headers=headers | {"X-Confirm-Action": f"set_config:{KEY}"},
                json=body,
            )
        assert saved.status_code == 200, saved.text
        async with untenanted_session() as session:
            recorded = await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE object_id = :k AND actor_id = :a "
                    "AND action = 'platform.config_set'"
                ),
                {"k": KEY, "a": admin_id},
            )
            assert recorded.scalar_one() == 1
    finally:
        async with untenanted_session() as session:
            await session.execute(text("DELETE FROM platform_settings WHERE key = :k"), {"k": KEY})
        await platform_config.refresh(force=True)


# --- their calls ----------------------------------------------------------------------------------


async def _speaking(loop: httpx.AsyncClient, place: Place) -> str:
    session = await opened(loop, place)
    await voice_places.give_back(KOYAL, session["engine_call_id"])
    return str(session["speaking"]["provider"])


async def test_a_named_accounts_calls_speak_with_it_until_it_is_taken_off(
    carrier: FakeCarrier, loop: httpx.AsyncClient, named: Any
) -> None:
    ours, theirs = (
        await make_place(engine_voice_id=MAN),
        await make_place(engine_voice_id=MAN),
    )
    for place in (ours, theirs):
        async with tenant_session(place.tenant) as session:
            await session.execute(
                text("UPDATE agents SET engine_voice_id = :v WHERE id = :a"),
                {"v": VOICE, "a": place.agent},
            )
    named(ours.tenant)
    assert (await _speaking(loop, ours), await _speaking(loop, theirs)) == ("plivo", "sarvam")

    async def to_change() -> set[UUID]:
        found = await agents_without_their_voice(KOYAL, limit=100_000)
        return {agent.agent_id for agent in found} & {ours.agent, theirs.agent}

    assert await to_change() == {theirs.agent}
    # Taken off: the next call is spoken by the stand-in, and the operator is told whose voice to
    # change.
    named()
    assert await _speaking(loop, ours) == "sarvam"
    assert await to_change() == {ours.agent, theirs.agent}


def test_what_callers_hear_for_a_voice_their_account_may_not_use(named: Any) -> None:
    ours = uuid.uuid4()
    named(ours)
    assert heard_voice_id(MAN, ours) == MAN
    stand_in = heard_voice_id(MAN, uuid.uuid4())
    assert stand_in.startswith("sarvam-v3-") and heard_voice_id(stand_in, None) == stand_in
    assert healer_voice.heard_voice("byok:meera", ours, "te-IN") == "byok:meera"


async def test_the_card_names_the_accounts_and_the_agents_to_change(
    carrier: FakeCarrier, rows: CatalogueRows, named: Any
) -> None:
    from apps.api.ops.hosted_voice_routes import koyal_voices

    ours = (await make_place()).tenant
    named(ours, uuid.uuid4())
    with on_engine("pipecat"):
        async with untenanted_session() as session:
            card = await koyal_voices(session, _client(None))
    assert [account.tenant_id for account in card.test_accounts] == [str(ours)]
    assert card.test_accounts[0].name == "Own Loop Stores" and not card.enabled
    assert "Tell clients about Koyal" in card.missing[-1]


# --- the switch for every client ------------------------------------------------------------------


async def test_the_switch_is_refused_until_nothing_is_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    nothing = _readiness(
        key_saved=False, price_inr_per_kchar=None, minutes_attested=False, voices_on=0
    )
    assert len(nothing.missing) == 5 and not nothing.ready
    _is(monkeypatch, nothing)
    async with untenanted_session() as session:
        with pytest.raises(ProblemError) as refused:
            await set_value(
                session,
                key="koyal_voices_enabled",
                value=True,
                actor_id=uuid.uuid4(),
                note="testing",
                expected_revision=0,
            )
        # Off is always allowed.
        await company_offer.assert_may_switch_on(session, KOYAL, False)
    assert refused.value.code == "clear_company_not_ready"
    assert "Koyal account" in (refused.value.remediation or "")

    _is(monkeypatch, _readiness(price_inr_per_kchar=Decimal("0.65"), disclosed=True))
    async with untenanted_session() as session:
        await company_offer.assert_may_switch_on(session, KOYAL, True)
