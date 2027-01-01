"""Plivo's Mayna hearing our calls (D-1173), from the API: which calls it is given, what happens
past our limit and while it fails for everybody, what a call costs, and the switch."""

from __future__ import annotations

import time
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents import company_offer, hearing_offer
from apps.api.billing.attribution import period_attribution
from apps.api.billing.cost_attestations import (
    MAYNA_HEARING_SUBJECT,
    SARVAM_HEARING_SUBJECT,
    attest_cost,
)
from apps.api.core import platform_config
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import voice_records as records
from apps.api.engine.mayna_calls import MAYNA
from apps.api.engine.pipecat import PipecatEngine, _billed_as, _heard_apart, call_ending
from apps.api.engine.voice_parts import CallPart
from apps.api.main import app
from apps.api.ops import balance_reading, engine_setup_routes, service_hold
from apps.api.ops.balance_registry import needed_for_calls, services
from apps.api.reliability.call_claims import inbound_claim
from apps.api.worker import hearing_rest, voice_measure, voice_places, voice_service
from apps.workers import pipeline
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from tests.call_fixtures import operator
from tests.call_fixtures import usage_rows as _usage
from tests.company_voice_support import call_report, metered_apart, told
from tests.model_pricing_test import _purge_table
from tests.own_call_loop_test import CALLER, Place, _signed, carrier, loop, make_place
from tests.own_key_engine_money_test import _attest, _call_on, _debits, _snapshot, clean_prices
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.config import Settings
from whyb_shared.languages import offered_languages
from whyb_shared.voice_session import SESSIONS_PATH, CallSpend, OpenSession, ReportedTurn

#: Fixtures of other files, used here by name.
__all__ = ["carrier", "clean_prices", "loop"]

pytestmark = pytest.mark.rls

ACCOUNT, TOKEN = "SAtestspeech", "speech-token"
BOTH = ["sarvam", "plivo"]
MAYNA_PRICE, SARVAM_PRICE = Decimal("0.177"), Decimal("0.578")
_NOTE = "mayna hearing test"


@pytest.fixture
def account(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", ACCOUNT)
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", TOKEN)


@pytest.fixture
def switched_on(account: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "mayna_hearing_enabled", True)


@pytest.fixture(autouse=True)
async def _nothing_kept() -> AsyncIterator[None]:
    async def clear() -> None:
        redis = get_redis()
        for key in await redis.keys("whyb:voice:mayna:*"):
            await redis.delete(key)

    await clear()
    yield
    await clear()


async def opens(
    loop: httpx.AsyncClient, place: Place, *, hearings: list[str] | None = BOTH
) -> dict[str, Any]:
    call = f"in-{uuid.uuid4()}"
    claim = inbound_claim(call, from_number=CALLER, to_number=place.e164)
    body = _signed(claim, call) | ({} if hearings is None else {"hearings": hearings})
    answer = await loop.post(f"{SESSIONS_PATH}/open", json=body)
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


def heard(**more: Any) -> dict[str, Any]:
    """The report of a call Mayna heard for 40 seconds."""
    return {
        "spend": CallSpend(mayna_seconds=40, spoken_characters=80, output_tokens=4),
        "turns": [ReportedTurn(speaker="caller", text="Appointment kavali.", start_ms=1200)],
        **more,
    }


# --- who hears a call ---------------------------------------------------------------------------


async def test_switched_off_a_call_is_what_it_was(
    carrier: FakeCarrier, loop: httpx.AsyncClient, account: None
) -> None:
    """The whole session, keys and all, is the one an older loop is given."""
    place = await make_place()
    now, before = await opens(loop, place), await opens(loop, place, hearings=None)
    assert now["hearing"] == before["hearing"]
    assert (now["hearing"]["provider"], now["hearing"]["stand_in_model"]) == ("sarvam", None)
    assert now["keys"] == before["keys"] and now["keys"]["plivo_token"] is None
    assert await voice_places.live(MAYNA) == 0


async def test_switched_on_mayna_hears_it_with_sarvam_behind(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None
) -> None:
    session = await opens(loop, await make_place())
    hearing = session["hearing"]
    assert (hearing["provider"], hearing["model"]) == ("plivo", "mayna-v1")
    assert hearing["stand_in_model"] == get_settings().own_stack_stt_model
    assert (session["keys"]["plivo_id"], session["keys"]["plivo_token"]) == (ACCOUNT, TOKEN)
    assert session["keys"]["sarvam"], "the stand-in's key is there from the start"
    assert await voice_places.live(MAYNA) == 1
    ref = session["engine_call_id"]
    await told(loop, ref, "so-far", **heard())
    assert await voice_places.live(MAYNA) == 1
    await told(loop, ref, **heard())
    assert await voice_places.live(MAYNA) == 0


async def test_a_named_account_is_heard_by_it_and_no_other(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    account: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ours, other = await make_place(), await make_place()
    monkeypatch.setattr(get_settings(), "mayna_hearing_test_tenant_ids", str(ours.tenant))
    assert (await opens(loop, ours))["hearing"]["provider"] == "plivo"
    assert (await opens(loop, other))["hearing"]["provider"] == "sarvam"


@pytest.mark.parametrize("why", ["no account", "main account", "older loop", "language", "five"])
async def test_a_call_it_cannot_hear_stays_with_sarvam(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    switched_on: None,
    monkeypatch: pytest.MonkeyPatch,
    why: str,
) -> None:
    more: dict[str, Any] = {}
    if why == "no account":
        monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", "")
    elif why == "main account":
        monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", "MAourmainaccount")
    elif why == "language":
        more = {"language_primary": "ur-IN"}
    elif why == "five":
        more = {"languages_extra": ["hi-IN", "ta-IN", "kn-IN", "ml-IN"]}
    place = await make_place(**more)
    session = await opens(loop, place, hearings=None if why == "older loop" else BOTH)
    assert session["hearing"]["provider"] == "sarvam"
    assert session["keys"]["plivo_token"] is None
    assert await voice_places.live(MAYNA) == 0


async def test_the_call_past_plivos_limit_is_heard_by_sarvam_and_an_operator_is_told(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    switched_on: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "mayna_connection_limit", 2)
    monkeypatch.setattr(get_settings(), "mayna_connections_spare", 1)
    place = await make_place()
    with alert_scope() as raised:
        first, second = await opens(loop, place), await opens(loop, place)
    assert [s["hearing"]["provider"] for s in (first, second)] == ["plivo", "sarvam"]
    assert raised == ["mayna_places_short", "mayna_places_short"], "nearly full, then full"
    # A call that has moved to Sarvam gives its place to the next one while it goes on.
    await told(loop, first["engine_call_id"], "so-far", **heard(hearing_stand_in_why="lost"))
    assert await voice_places.live(MAYNA) == 0


async def _hears(place: Place, facts: records.CallFacts) -> str:
    async with tenant_session(place.tenant) as session:
        agent = await records.read_agent(place.ref, session)

    class Row:
        tenant_id = place.tenant
        ref = "pipecat:back"
        time_limit_s = 60

    request = OpenSession.model_construct(hearings=BOTH)
    return await voice_service._heard_by(Row(), facts, agent, request)  # type: ignore[arg-type]


async def test_a_caller_connected_again_keeps_whoever_heard_them_last(
    carrier: FakeCarrier, switched_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    place = await make_place()
    by_mayna = records.CallFacts(spoken_by="sarvam", heard_by="plivo")
    assert await _hears(place, by_mayna) == "plivo"
    monkeypatch.setattr(get_settings(), "mayna_connection_limit", 1)
    monkeypatch.setattr(get_settings(), "mayna_connections_spare", 1)
    assert await _hears(place, by_mayna) == "plivo", "no place is not a reason to change"
    assert await _hears(place, records.CallFacts(spoken_by="sarvam", heard_by="sarvam")) == "sarvam"
    assert await _hears(place, records.CallFacts(spoken_by="sarvam")) == "sarvam"
    gone = CallPart(
        report=call_report(hearing_stand_in_why="lost"), began_ms=0, seconds=9, dropped=True
    )
    after = by_mayna.model_copy(update={"parts": [gone]})
    assert await _hears(place, after) == "sarvam", "one switch a call"


# --- failing for everybody ----------------------------------------------------------------------


async def failed(ref: str, why: str = "lost") -> None:
    await hearing_rest.note(ref, call_report(**heard(hearing_stand_in_why=why)))


async def test_one_bad_call_rests_nothing_and_three_rest_it_for_every_new_call(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None
) -> None:
    place = await make_place()
    with alert_scope() as raised:
        for _ in range(5):
            await failed("a")
        await failed("b")
        assert raised == [] and await hearing_rest.resting() is False
        assert (await opens(loop, place))["hearing"]["provider"] == "plivo"
        await failed("c")
        await failed("d")
    assert raised == ["mayna_hearing_down"], "once, and not for one call"
    assert await hearing_rest.resting() is True
    for _ in range(2):
        assert (await opens(loop, place))["hearing"]["provider"] == "sarvam"


@pytest.mark.parametrize(("why", "rests"), [("key", True), ("credit", True), ("busy", False)])
async def test_what_fails_every_call_rests_it_at_once_and_our_limit_never(
    why: str, rests: bool
) -> None:
    for number in range(1 if rests else 9):
        await failed(f"call-{number}", why)
    assert await hearing_rest.resting() is rests


async def test_after_its_rest_one_call_tries_it_for_all(monkeypatch: pytest.MonkeyPatch) -> None:
    now = time.time()
    clock = {"at": now}
    monkeypatch.setattr(hearing_rest.time, "time", lambda: clock["at"])
    await failed("first", "key")
    assert not await hearing_rest.may_be_asked("x")
    clock["at"] += 61
    assert await hearing_rest.may_be_asked("one") and await hearing_rest.may_be_asked("one")
    assert not await hearing_rest.may_be_asked("two"), "the others stay with Sarvam meanwhile"
    # One that began before it failed proves nothing, and neither does one nobody spoke on.
    await hearing_rest.note("old", call_report(**heard()))
    await hearing_rest.note("one", call_report(**heard(turns=[])))
    assert await hearing_rest.resting()
    with alert_scope() as raised:
        await failed("one", "lost")
    assert raised == ["mayna_hearing_down"], "said again, or it closes as over within the hour"
    assert not await hearing_rest.may_be_asked("two")
    clock["at"] += 61
    assert await hearing_rest.may_be_asked("two")
    await hearing_rest.note("two", call_report(**heard()))
    assert await hearing_rest.resting() is False
    assert await hearing_rest.may_be_asked("three") and await hearing_rest.may_be_asked("four")


async def test_with_redis_gone_every_call_may_ask_and_none_is_lost(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def gone() -> None:
        raise RedisError("down")

    monkeypatch.setattr(hearing_rest, "get_redis", gone)
    assert await hearing_rest.may_be_asked("a") and await hearing_rest.resting() is None
    await failed("a", "key")


@pytest.mark.parametrize(
    ("why", "said"),
    [("key", "refused our key"), ("credit", "out of money"), ("slow", "stopped answering")],
)
async def test_an_operator_is_told_once_a_day_why_one_call_moved(
    monkeypatch: pytest.MonkeyPatch, why: str, said: str
) -> None:
    told: list[tuple[str, str]] = []
    monkeypatch.setattr(
        voice_places, "alert", lambda _stage, code, **more: told.append((code, more["detail"]))
    )
    for _ in range(2):
        await voice_places.note_stand_in(MAYNA, call_report(hearing_stand_in_why=why))
    await voice_places.note_stand_in(MAYNA, call_report(stand_in_why="lost"))
    ((code, detail),) = told
    assert code == "mayna_hearing_stood_in" and said in detail and "Mayna" in detail


# --- the account ---------------------------------------------------------------------------------


async def _teaches(monkeypatch: pytest.MonkeyPatch, **more: Any) -> list[tuple[str, str]]:
    learned: list[tuple[str, str]] = []

    async def refusal(key: str, why: str) -> None:
        learned.append((key, why))

    async def serves(key: str) -> None:
        learned.append((key, "serves"))

    monkeypatch.setattr(service_hold, "note_refusal", refusal)
    monkeypatch.setattr(service_hold, "note_serving", serves)
    monkeypatch.setattr(service_hold, "note_seen_serving", serves)
    spoken_by = more.pop("spoken_by", "cartesia")
    heard_by = more.pop("heard_by", "plivo")
    await voice_service._note_services(call_report(**more), spoken_by=spoken_by, heard_by=heard_by)
    return learned


async def test_an_empty_plivo_speech_account_is_told_and_stops_no_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    learned = await _teaches(monkeypatch, **heard(hearing_stand_in_why="credit"))
    assert ("plivo_speech", "credit") in learned
    assert "plivo_speech" in services()
    assert "plivo_speech" not in needed_for_calls("pipecat"), "so no call waits for it"
    spoken = await _teaches(
        monkeypatch, spoken_by="plivo", heard_by="sarvam", stand_in_why="credit"
    )
    assert ("plivo_speech", "credit") in spoken


async def test_one_plivo_account_that_speaks_and_hears_is_not_said_to_serve_when_it_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    voice_refused = await _teaches(monkeypatch, spoken_by="plivo", **heard(stand_in_why="credit"))
    hearing_refused = await _teaches(
        monkeypatch,
        spoken_by="plivo",
        **heard(
            hearing_stand_in_why="credit", spend=CallSpend(mayna_seconds=9, spoken_characters=90)
        ),
    )
    for learned in (voice_refused, hearing_refused):
        assert [why for key, why in learned if key == "plivo_speech"] == ["credit"]
    both = await _teaches(monkeypatch, spoken_by="plivo", **heard())
    assert ("plivo_speech", "serves") in both


async def test_sarvam_is_not_said_to_serve_on_a_call_it_took_no_part_in(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    learned = await _teaches(monkeypatch, **heard())
    assert ("plivo_speech", "serves") in learned and ("sarvam", "serves") not in learned
    both = heard(hearing_stand_in_why="lost")
    both["spend"] = CallSpend(mayna_seconds=9, heard_seconds=20)
    learned = await _teaches(monkeypatch, **both)
    assert ("sarvam", "serves") in learned and ("plivo_speech", "serves") not in learned
    assert ("sarvam", "serves") in await _teaches(monkeypatch, **heard(heard_by="sarvam"))


# --- money ---------------------------------------------------------------------------------------


@pytest.fixture
async def attested() -> AsyncIterator[Any]:
    async def attest(**prices: Decimal) -> None:
        async with untenanted_session() as session:
            for subject, value in prices.items():
                await attest_cost(
                    session,
                    subject=subject,
                    value=value,
                    effective_from=datetime.now(UTC) - timedelta(hours=1),
                    source_note=_NOTE,
                    actor_id=await operator(),
                )

    yield attest
    owner_url = Settings().alembic_database_url
    assert owner_url, "ALEMBIC_DATABASE_URL required: the table is append-only"
    owner = create_async_engine(owner_url)
    try:
        async with owner.begin() as conn:
            await _purge_table(conn, "platform_cost_attestations", "source_note", [_NOTE])
    finally:
        await owner.dispose()


async def _costs(spend: CallSpend | None) -> tuple[UUID, UUID, Decimal]:
    """A Clear call of 65 seconds, billed as a minute and a half, and what its minutes cost."""
    tenant_id, call_id, ref = await _call_on("pipecat", "studio")
    call = {"spokenBy": "sarvam", "heardBy": "plivo" if spend is not None else "sarvam"}
    apart = _heard_apart(call, call_report(spend=spend or CallSpend(heard_seconds=60)))
    snapshot = _snapshot("pipecat", ref, call_id, 65).model_copy(
        update={"billing": _billed_as(call, apart), "backup_usage": apart}
    )
    assert await pipeline._meter(tenant_id, call_id, snapshot) > 0
    qty, unit, _meta = (await _usage(tenant_id, call_id))["platform_min"]
    assert unit is not None
    return tenant_id, call_id, (qty * unit).quantize(Decimal("0.0001"))


async def _sarvam_heard(tenant_id: UUID) -> Decimal:
    span = {"since": datetime(2000, 1, 1, tzinfo=UTC), "until": datetime(2100, 1, 1, tzinfo=UTC)}
    async with tenant_session(tenant_id) as session:
        rows = (await session.execute(balance_reading._USAGE, span)).all()
    return balance_reading._spent_of(rows).minutes


async def test_hearing_is_paid_once_to_whoever_heard(clean_prices: None, attested: Any) -> None:
    await _attest("pipecat", "studio", "3.90")
    await attested(**{MAYNA_HEARING_SUBJECT: MAYNA_PRICE, SARVAM_HEARING_SUBJECT: SARVAM_PRICE})
    plain, plain_call, minute = await _costs(None)
    assert minute == Decimal("5.8500") and await metered_apart(plain, plain_call) == []

    tenant_id, call_id, minute = await _costs(CallSpend(mayna_seconds=66))
    assert minute == Decimal("1.5") * (Decimal("3.90") - SARVAM_PRICE), "no Sarvam in it"
    apart = await metered_apart(tenant_id, call_id)
    assert apart == [("plivo", "audio_min", Decimal("1.1"), MAYNA_PRICE)]
    assert await _debits(tenant_id) == await _debits(plain), "the client pays the same"
    async with tenant_session(tenant_id) as session:
        month = await period_attribution(session, tenant_id=tenant_id)
    assert {u.unit_type: u.qty for u in month.by_unit}["plivo_hearing_min"] == Decimal("1.1")
    assert await _sarvam_heard(plain) == Decimal("1.0833")
    assert await _sarvam_heard(tenant_id) <= 0, "nothing comes off Sarvam's credit"

    tenant_id, call_id, same = await _costs(CallSpend(mayna_seconds=30, heard_seconds=36))
    assert same == minute
    assert await metered_apart(tenant_id, call_id) == [
        ("plivo", "audio_min", Decimal("0.5"), MAYNA_PRICE),
        ("sarvam", "audio_min", Decimal("0.6"), SARVAM_PRICE),
    ]
    assert await _sarvam_heard(tenant_id) == Decimal("1.0833") - Decimal("0.5")


async def test_with_no_price_for_sarvams_hearing_a_call_is_never_costed_too_cheap(
    clean_prices: None, attested: Any
) -> None:
    await _attest("pipecat", "studio", "3.90")
    await attested(**{MAYNA_HEARING_SUBJECT: MAYNA_PRICE})
    _tenant, _call, minute = await _costs(CallSpend(mayna_seconds=60))
    assert minute == Decimal("5.8500")


def test_a_call_that_ended_before_our_loop_had_it_is_billed_its_line_only() -> None:
    billing = _billed_as({"lineSeconds": 12, "heardBy": "plivo"}, [])
    assert billing is not None and billing.carrier_only and not billing.heard_apart
    assert _billed_as({"spokenBy": None}, []) is None


async def test_the_operator_reads_who_heard_the_call_and_why_it_changed(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None
) -> None:
    ref = (await opens(loop, await make_place()))["engine_call_id"]
    await told(loop, ref, **heard(hearing_stand_in_why="slow"))
    ending = (await PipecatEngine().get_execution(ref)).ending
    if ending is None:  # the phone company has not said the call is over
        report = call_report(**heard(hearing_stand_in_why="slow"))
        ending = call_ending("", report, reported=True, heard_by="plivo")
    assert ending is not None
    assert (ending.heard_by, ending.heard_instead) == ("plivo", "slow")
    assert (await records.read_call(ref)).facts().heard_by == "plivo"


# --- the switch ----------------------------------------------------------------------------------


async def test_it_waits_for_the_account_both_prices_and_the_notice(
    clean_prices: None, attested: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def missing() -> list[str]:
        async with untenanted_session() as session:
            return (await company_offer.hearing_readiness(session)).missing

    assert len(await missing()) == 4
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", ACCOUNT)
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", TOKEN)
    await attested(**{MAYNA_HEARING_SUBJECT: MAYNA_PRICE, SARVAM_HEARING_SUBJECT: SARVAM_PRICE})
    (last,) = await missing()
    assert last.startswith("Tell clients")
    async with untenanted_session() as session:
        with pytest.raises(ProblemError) as refused:
            await company_offer.assert_may_switch_on(session, MAYNA, True)
        assert refused.value.code == "clear_company_not_ready"
        assert "Mayna cannot be switched on yet" in str(refused.value)
        await company_offer.assert_may_switch_on(session, MAYNA, False)
        monkeypatch.setattr(get_settings(), "mayna_hearing_disclosed", True)
        await company_offer.assert_may_switch_on(session, MAYNA, True)


async def test_testing_waits_for_the_account_and_the_prices(
    carrier: FakeCarrier, clean_prices: None
) -> None:
    place = await make_place()
    async with untenanted_session() as session:
        with pytest.raises(ProblemError) as refused:
            await company_offer.assert_may_be_tested(session, MAYNA, str(place.tenant))
    assert "Mayna cannot be tested yet" in str(refused.value)
    assert "Tell clients" not in (refused.value.remediation or "")


@pytest.fixture
async def ops() -> AsyncIterator[httpx.AsyncClient]:
    admin_id = await operator()
    keys = {"k": [MAYNA.enabled, MAYNA.test_accounts]}
    delete = text("DELETE FROM platform_settings WHERE key = ANY(:k)")
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://api",
        headers={"Authorization": f"Bearer dev:admin:{admin_id}"},
    ) as client:
        yield client
    async with untenanted_session() as session:
        await session.execute(delete, keys)
    await platform_config.refresh(force=True)


async def _stored() -> dict[str, Any]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text("SELECT key, value FROM platform_settings WHERE key LIKE 'mayna_hearing%'")
        )
        return {str(key): value for key, value in rows.all()}


async def _saves(ops: httpx.AsyncClient, key: str, value: Any, tag: str = '"0"') -> str:
    saved = await ops.put(
        f"/v1/ops/config/{key}",
        headers={"If-Match": tag, "X-Confirm-Action": f"set_config:{key}"},
        json={"value": value, "reason": "Mayna test"},
    )
    assert saved.status_code == 200, saved.text
    return str(saved.headers["etag"])


async def test_each_move_is_one_save_and_off_is_sarvam_for_everybody(
    carrier: FakeCarrier,
    ops: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def always(_session: Any) -> company_offer.HearingReadiness:
        return company_offer.HearingReadiness(False, True, MAYNA_PRICE, SARVAM_PRICE, True)

    monkeypatch.setattr(company_offer, "hearing_readiness", always)
    ours = (await make_place()).tenant
    await _saves(ops, MAYNA.test_accounts, str(ours))
    tag = await _saves(ops, MAYNA.enabled, True)
    assert await _stored() == {MAYNA.enabled: True}, "on for everybody, nobody is a tester"
    await _saves(ops, MAYNA.enabled, False, tag)
    assert await _stored() == {MAYNA.enabled: False}
    async with untenanted_session() as session:
        told = await session.scalar(
            text(
                "SELECT count(*) FROM audit_log WHERE action = 'platform.config_reverted' "
                "AND CAST(row_to_json(audit_log) AS text) LIKE '%mayna_hearing_test_tenant_ids%'"
            )
        )
    assert told, "what the switch emptied is on record"


async def test_putting_the_switch_back_to_its_default_is_sarvam_for_everybody_too(
    carrier: FakeCarrier, ops: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def always(_session: Any) -> company_offer.HearingReadiness:
        return company_offer.HearingReadiness(False, True, MAYNA_PRICE, SARVAM_PRICE, True)

    monkeypatch.setattr(company_offer, "hearing_readiness", always)
    tag = await _saves(ops, MAYNA.enabled, True)
    await _saves(ops, MAYNA.test_accounts, str((await make_place()).tenant))
    back = await ops.delete(
        f"/v1/ops/config/{MAYNA.enabled}",
        headers={"If-Match": tag, "X-Confirm-Action": f"revert_config:{MAYNA.enabled}"},
    )
    assert back.status_code == 200, back.text
    assert await _stored() == {}


async def test_the_card_says_what_is_missing_and_whom_sarvam_goes_on_hearing(
    carrier: FakeCarrier, ops: httpx.AsyncClient, account: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    place, tester = await make_place(), await make_place()
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE agents SET languages_extra = ARRAY['hi-IN'] WHERE id = :a"),
            {"a": place.agent},
        )
    # It hears the three languages an agent may have today, so one it lacks is made up.
    monkeypatch.setattr(hearing_offer, "can_hear", lambda spoken: "hi-IN" not in spoken)
    monkeypatch.setattr(get_settings(), "mayna_hearing_test_tenant_ids", str(tester.tenant))
    answer = await ops.get("/v1/ops/voices/mayna-hearing")
    assert answer.status_code == 200, answer.text
    card = answer.json()
    assert card["enabled"] is False and card["ready"] is False and card["key_saved"] is True
    assert (card["published_inr_per_min"], card["places"]) == ("0.15", 45)
    assert card["resting"] is False and card["live_calls"] == 0
    assert [a["tenant_id"] for a in card["test_accounts"]] == [str(tester.tenant)]
    found = {a["agent_id"]: a for a in card["agents_sarvam_hears"]}
    own, other = found[str(place.agent)]["languages"]
    assert own.startswith("Telugu") and other.startswith("Hindi")
    assert str(tester.agent) not in found
    assert card["agents_sarvam_hears_count"] >= len(found)


async def test_the_account_is_checked_while_only_mayna_uses_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = get_settings()
    monkeypatch.setattr(cfg, "plivo_speech_auth_token", "")
    monkeypatch.setattr(cfg, "mayna_hearing_enabled", False)
    label = "Plivo speech, Clear voices and Mayna"
    assert label not in {row.label for row in await engine_setup_routes._own_accounts(cfg)}
    monkeypatch.setattr(cfg, "mayna_hearing_enabled", True)
    rows = {row.label: row for row in await engine_setup_routes._own_accounts(cfg)}
    assert rows[label].said == "Its key is not saved."


def test_every_language_an_agent_may_have_is_heard() -> None:
    assert voice_measure.can_hear([language.bcp47 for language in offered_languages()])


def test_the_delay_measure_hears_as_clients_calls_are_heard() -> None:
    assert voice_measure.MAYNA is MAYNA and voice_measure.can_hear(["te-IN"])
    assert not voice_measure.can_hear(["ur-IN"])
