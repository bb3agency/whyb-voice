"""Plivo's Koyal voices on the Clear level, from the API: the list read from Plivo, what is sent,
who is offered them, the calls, the money, and the move to the backup engine."""

from __future__ import annotations

import base64
import hashlib
import json
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents import company_offer, engine_voices, voice_tuning
from apps.api.agents.hosted_voices import (
    HostedSyncResult,
    agent_voice_withdrawn,
    hosted_voice_id,
    hosted_voice_unofferable_reason,
    list_hosted_voices,
    offered_hosted_voices,
    speaks_here,
    sync_hosted_voices,
)
from apps.api.agents.voice_pick import voice_gender
from apps.api.billing.attribution import period_attribution
from apps.api.billing.cost_attestations import KOYAL_VOICE_SUBJECT, attest_cost
from apps.api.billing.engine_minutes import attested_rate_keys
from apps.api.compliance.disclosure import HINDI_PROGRESSIVE, ai_disclosure_for
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine import koyal_voices, on_engine, opening_sound, voice_sessions
from apps.api.engine.clear_companies import KOYAL, heard_voice_id
from apps.api.engine.own_stack import koyal_parts, koyal_voice_id, koyal_voice_of, ran_on
from apps.api.engine.pipecat import PipecatEngine, _voices_apart
from apps.api.healer import voice as healer_voice
from apps.api.ops import secret_probes
from apps.api.ops.config_service import _gated_value, set_value
from apps.api.ops.engine_minute_routes import _cost_row
from apps.api.worker import voice_places
from apps.workers import pipeline
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from tests.agent_lifecycle_test import _tenant
from tests.call_fixtures import operator
from tests.call_fixtures import usage_rows as _usage
from tests.gnani_calls_test import _a_report, _apart, _open, _told
from tests.hosted_voice_fakes import CatalogueRows
from tests.model_pricing_test import _purge_table
from tests.own_call_loop_test import Place, carrier, config, loop, make_place
from tests.own_key_engine_money_test import _attest, _call_on, _debits, _snapshot, clean_prices
from tests.own_loop_fakes import FakeCarrier
from whyb_shared import koyal_speech, loudness, voice_lines
from whyb_shared.config import Settings
from whyb_shared.voice_session import CallSpend, SpeakingConfig, StandInVoice

#: Fixtures of other files, used here by name.
__all__ = ["carrier", "clean_prices", "loop"]

pytestmark = pytest.mark.rls

ACCOUNT, TOKEN = "SAtestspeech", "speech-token"
#: Plivo's ids are its own; these are made up in the same shape.
MAN, WOMAN = "koyal-te-m-cXEjTest", "koyal-hi-f-6uWzTest"
EVERY_PRICE = frozenset({"studio", "byok_llm_voice", KOYAL_VOICE_SUBJECT})
EVERY_VOICE = ["sarvam", "cartesia", "gnani", "plivo"]
_NOTE = "koyal voices test"


def listed(voice_id: str, name: str, gender: str, *languages: str, **more: Any) -> dict[str, Any]:
    """One voice as `api/voices` documents it."""
    return {
        "voice_id": voice_id,
        "is_owner": False,
        "name": name,
        "gender": gender,
        "languages": list(languages),
        "accent_type": "Indian",
        "description": f"{name} speaks.",
        "sample_url": None,
        "created_at": "2026-01-01T00:00:00.000Z",
        **more,
    }


EVERYONE = [
    listed("cXEjTest", "Pavan", "male", "te"),
    listed("6uWzTest", "Meera", "female", "hi"),
    listed("enTest", "Asha", "female", "en-IN"),
    listed("usTest", "Dana", "female", "en-US"),
    listed("taTest", "Kavin", "male", "ta"),
    listed("bnTest", "Ria", "female", "bn"),
    listed("ownTest", "Ours", "male", "te", "en-IN", is_owner=True),
]


class FakePlivo:
    """Plivo's speech API over HTTP."""

    def __init__(self) -> None:
        self.voices: list[dict[str, Any]] = list(EVERYONE)
        self.status = 200
        self.sound = b"ID3audio"
        self.kind = "audio/mpeg"
        self.asked: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request)
        if self.status != 200:
            return httpx.Response(self.status, json={"code": "unauthorized", "number": 4260})
        if request.method == "GET":
            meta = {"limit": 33, "offset": 0, "total_count": len(self.voices), "next": None}
            return httpx.Response(200, json={"api_id": "a", "meta": meta, "objects": self.voices})
        return httpx.Response(200, content=self.sound, headers={"content-type": self.kind})

    @property
    def sent(self) -> dict[str, Any]:
        return dict(json.loads(self.asked[-1].content))


@pytest.fixture
def plivo() -> Iterator[FakePlivo]:
    fake = FakePlivo()
    koyal_voices.set_koyal_client(
        httpx.AsyncClient(transport=httpx.MockTransport(fake), base_url="https://vendor.test")
    )
    yield fake
    koyal_voices.set_koyal_client(None)


@pytest.fixture
def account(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", ACCOUNT)
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", TOKEN)


@pytest.fixture
def switched_on(account: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)


@pytest.fixture
async def rows() -> AsyncIterator[CatalogueRows]:
    made = CatalogueRows()
    yield made
    await made.cleanup()


@pytest.fixture(autouse=True)
async def _no_places_taken() -> AsyncIterator[None]:
    async def clear() -> None:
        redis = get_redis()
        for key in await redis.keys("whyb:voice:plivo:*"):
            await redis.delete(key)

    await clear()
    yield
    await clear()


async def koyal_row(rows: CatalogueRows, vendor: str, **more: Any) -> str:
    parts = koyal_parts(vendor)
    assert parts is not None
    voice_id = await rows.add(
        "engine", vendor_id=vendor, label=vendor, accent=f"{parts.language}-IN", **more
    )
    async with admin_session() as session:
        await session.execute(
            text(
                "UPDATE platform_voice_catalog SET provider = 'plivo', gender = :g, "
                "languages = ARRAY[CAST(:l AS text)] WHERE voice_id = :v"
            ),
            {"v": voice_id, "g": parts.gender, "l": f"{parts.language}-IN"},
        )
    return voice_id


# --- the list Plivo gives ---------------------------------------------------------------------


async def test_every_language_is_listed_and_each_voice_is_named_for_what_it_is(
    plivo: FakePlivo, account: None
) -> None:
    found = {v.label: v for v in await koyal_voices.list_koyal_voices()}
    assert found["Pavan"].voice_id == MAN and found["Meera"].voice_id == WOMAN
    assert {name: voice.language for name, voice in found.items()} == {
        "Pavan": "te-IN",
        "Meera": "hi-IN",
        "Asha": "en-IN",
        "Dana": "en-US",
        "Kavin": "ta-IN",
        "Ria": "bn-IN",
        "Ours": "te-IN",
    }
    assert [v.label for v in found.values() if v.is_custom] == ["Ours"]
    request = plivo.asked[0]
    assert request.url.path == f"/v1/Account/{ACCOUNT}/TTS/Voices/" and not request.url.query
    pair = base64.b64encode(f"{ACCOUNT}:{TOKEN}".encode()).decode()
    assert request.headers["authorization"] == f"Basic {pair}"


@pytest.mark.parametrize(
    "row",
    [
        "not a voice",
        listed("", "No id", "male", "te"),
        listed("x", "No gender", "", "te"),
        listed("x", "No language", "male"),
        listed("x", "Unknown language", "male", "xx"),
        {**listed("x", "Languages not a list", "male"), "languages": None},
    ],
)
async def test_a_voice_we_could_not_sell_is_left_out(
    plivo: FakePlivo, account: None, row: Any
) -> None:
    plivo.voices = [row, EVERYONE[0]]
    assert [v.label for v in await koyal_voices.list_koyal_voices()] == ["Pavan"]


async def test_half_a_list_is_refused_so_that_no_voice_is_withdrawn_by_it(
    account: None, plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def paged(*_a: Any, **_kw: Any) -> dict[str, Any]:
        return {"objects": [EVERYONE[0]], "meta": {"next": "/more"}}

    monkeypatch.setattr(koyal_voices, "vendor_request", paged)
    with pytest.raises(ProblemError):
        await koyal_voices.list_koyal_voices()


async def _sync(rows: CatalogueRows) -> HostedSyncResult:
    engine = PipecatEngine()
    async with untenanted_session() as session:
        before = {r.voice_id for r in await list_hosted_voices(session, scope="all")}
    with on_engine("pipecat"):
        async with admin_session() as session:
            result = await sync_hosted_voices(session, engine, engine_name="pipecat")
    async with untenanted_session() as session:
        after = {r.voice_id for r in await list_hosted_voices(session, scope="all")}
    rows.ids.extend(after - before)
    return result


async def _held() -> dict[str, Any]:
    with on_engine("pipecat"):
        async with untenanted_session() as session:
            return {r.voice_id: r for r in await list_hosted_voices(session, scope="all")}


async def test_a_refresh_adds_new_voices_withdraws_gone_ones_and_survives_no_answer(
    plivo: FakePlivo, switched_on: None, rows: CatalogueRows
) -> None:
    man, tamil = hosted_voice_id("engine", MAN), hosted_voice_id("engine", "koyal-ta-m-taTest")
    bengali = hosted_voice_id("engine", "koyal-bn-f-bnTest")
    await _sync(rows)
    held = await _held()
    pavan = held[man]
    assert (pavan.provider, pavan.gender, pavan.languages) == ("plivo", "male", ("te-IN",))
    assert pavan.language_note.startswith("Speaks Telugu"), "and never that it speaks others"
    assert not pavan.added, "nothing is offered until an operator adds and enables it"
    assert held[tamil].languages == ("ta-IN",) and held[bengali].languages == ()

    # Enabled, a voice of a language we do not sell is still offered to nobody.
    for voice_id in (man, bengali):
        async with admin_session() as session:
            await session.execute(
                text(
                    "UPDATE platform_voice_catalog SET origin = 'operator', "
                    "curation_state = 'enabled' WHERE voice_id = :v"
                ),
                {"v": voice_id},
            )
    with on_engine("pipecat"):
        async with untenanted_session() as session:
            offered = {r.voice_id for r in await offered_hosted_voices(session, tenant_id=None)}
    assert man in offered and bengali not in offered

    # Plivo not answering keeps what was listed, and says so.
    plivo.status = 503
    with alert_scope() as raised:
        await _sync(rows)
    assert "voice_catalogue_empty" in raised
    assert (await _held())[man].withdrawn_at is None

    # A voice Plivo takes away is withdrawn, its curation kept, and its agents are known.
    plivo.status, plivo.voices = 200, [v for v in EVERYONE if v["name"] != "Pavan"]
    tenant_id, agent_id, _ = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET engine_voice_id = :v, engine = 'pipecat' WHERE id = :a"),
            {"v": man, "a": agent_id},
        )
        assert not await agent_voice_withdrawn(session, agent_id=agent_id)
    await _sync(rows)
    gone = (await _held())[man]
    assert gone.withdrawn_at is not None and gone.state == "enabled"
    with on_engine("pipecat"):
        assert not gone.offered_to(None) and not gone.keepable
    async with tenant_session(tenant_id) as session:
        assert await agent_voice_withdrawn(session, agent_id=agent_id)

    plivo.voices = list(EVERYONE)
    await _sync(rows)
    assert (await _held())[man].withdrawn_at is None, "and back when Plivo lists it again"


async def test_with_no_account_plivo_is_not_asked_and_nothing_is_said(
    plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", None)
    found = await PipecatEngine().list_hosted_voices()
    assert not plivo.asked and not any(koyal_voice_of(v.voice_id) for v in found.voices)


# --- what is sent -------------------------------------------------------------------------------


async def test_a_sample_is_spoken_by_plivo_in_the_voices_own_language(
    plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch, account: None
) -> None:
    engine = PipecatEngine()
    heard = await engine.preview_own_key_voice(voice_id=WOMAN, text=None, language="te-IN")
    assert heard.data == b"ID3audio"
    assert plivo.asked[0].url.path == f"/v1/Account/{ACCOUNT}/TTS/"
    greeting = plivo.sent.pop("text")
    assert any("ऀ" <= letter <= "ॿ" for letter in greeting), "a Hindi voice says Hindi"
    assert plivo.sent | {"text": ""} == {
        "text": "",
        "voice_id": "6uWzTest",
        "model_id": "koyal-v1",
        "output_format": {"container": "wav", "encoding": "pcm_s16le", "sample_rate": 24000},
    }
    with pytest.raises(ProblemError) as unknown:
        await koyal_voices.speak(voice_id="koyal-te-x-1", text="Hi", language=None)
    assert unknown.value.code == "engine_voice_not_in_catalogue"
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", None)
    with pytest.raises(ProblemError) as refused:
        await engine.preview_own_key_voice(voice_id=MAN, text="Hello", language="te-IN")
    assert refused.value.code == "engine_not_configured" and len(plivo.asked) == 1


def test_speed_and_volume_stay_inside_what_koyal_takes() -> None:
    def sent(speed: float | None, volume: float | None) -> dict[str, Any]:
        found = koyal_speech.options(voice="v", speed=speed, volume=volume, audio={})
        return {k: v for k, v in found.items() if k in ("pace", "volume")}

    assert sent(0.4, 0.1) == {"pace": 0.7, "volume": 0.5}
    assert sent(1.5, 3.0) == {"pace": 1.2, "volume": 2.0}
    assert sent(1.05, 1.0) == {"pace": 1.05, "volume": 1.0}
    assert sent(None, None) == {}, "a null is refused by Plivo"


def test_the_agents_speed_dial_offers_only_what_koyal_takes() -> None:
    man = hosted_voice_id("engine", MAN)
    low, high, _ = voice_tuning.speed_range(studio=False, voice_id=man)
    assert (low, high) == (Decimal("0.7"), Decimal("1.2"))
    assert voice_tuning.speed_range(studio=False)[1] == Decimal("1.3")
    moved = voice_tuning.fit_speed(Decimal("1.3"), studio=False, voice_id=man)
    assert moved == Decimal("1.20"), "an agent moved to a Koyal voice keeps a speed it can have"


# --- our account ----------------------------------------------------------------------------------


async def test_the_account_that_holds_our_numbers_is_refused_for_speech() -> None:
    async with untenanted_session() as session:
        with pytest.raises(ProblemError) as refused:
            await set_value(
                session,
                key="plivo_speech_auth_id",
                value="MAmainaccount",
                actor_id=uuid.uuid4(),
                note="testing",
                expected_revision=0,
            )
    assert refused.value.code == "koyal_account_not_a_subaccount"
    for fine in (ACCOUNT, "", None):
        koyal_voices.assert_speech_account(fine)


async def test_an_id_pasted_with_a_space_is_saved_without_it() -> None:
    async with untenanted_session() as session:
        assert await _gated_value(session, "plivo_speech_auth_id", f" {ACCOUNT}\n") == ACCOUNT


async def test_the_main_account_left_in_the_servers_environment_is_never_used(
    plivo: FakePlivo, switched_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Settings read there pass no console check."""
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", "MAmainaccount")
    assert not KOYAL.key_saved() and not KOYAL.ready(uuid.uuid4())
    assert heard_voice_id(MAN, uuid.uuid4()).startswith("sarvam-")
    with pytest.raises(ProblemError) as refused:
        await koyal_voices.speak(voice_id=MAN, text="Hello", language="te-IN")
    assert refused.value.code == "engine_not_configured" and not plivo.asked


async def test_check_now_asks_plivo_for_the_list_and_tells_a_wrong_token(
    plivo: FakePlivo, account: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = httpx.AsyncClient

    def through_the_fake(**_kw: Any) -> httpx.AsyncClient:
        return real(transport=httpx.MockTransport(plivo))

    monkeypatch.setattr(secret_probes.httpx, "AsyncClient", through_the_fake)
    found = await secret_probes.probe_credential("plivo_speech_auth_token", TOKEN)
    assert found.outcome == "accepted" and "7 voices" in found.detail
    assert str(plivo.asked[0].url) == f"https://api.plivo.com/v1/Account/{ACCOUNT}/TTS/Voices/"
    plivo.status = 401
    found = await secret_probes.probe_credential("plivo_speech_auth_token", "wrong")
    assert found.outcome == "rejected"
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", None)
    found = await secret_probes.probe_credential("plivo_speech_auth_token", TOKEN)
    assert found.outcome == "incomplete", "half of a pair proves nothing"


# --- who is offered them ------------------------------------------------------------------------


async def test_they_are_offered_once_switched_on_and_only_on_our_own_loop(
    rows: CatalogueRows, account: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    voice_id, ours = await koyal_row(rows, MAN), uuid.uuid4()

    async def offered(engine: str, tenant_id: UUID | None = None) -> bool:
        with on_engine(engine):  # type: ignore[arg-type]
            async with untenanted_session() as session:
                found = await offered_hosted_voices(session, tenant_id=tenant_id)
                return voice_id in {row.voice_id for row in found}

    assert not await offered("pipecat"), "off until an operator switches it on"
    monkeypatch.setattr(get_settings(), "koyal_test_tenant_ids", str(ours))
    assert await offered("pipecat", ours) and not await offered("pipecat", uuid.uuid4())
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)
    assert await offered("pipecat") and not await offered("bolna")
    assert speaks_here("pipecat", voice_id) and not speaks_here("bolna", voice_id)


async def test_the_switch_waits_for_the_account_the_price_the_minutes_a_voice_and_the_notice(
    rows: CatalogueRows,
    clean_prices: None,
    koyal_price: Decimal,
    account: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def found() -> company_offer.CompanyReadiness:
        with on_engine("pipecat"):
            async with untenanted_session() as session:
                return await company_offer.company_readiness(session, KOYAL)

    assert len((await found()).missing) == 3, "the minutes, a voice and the notice"
    await _attest("pipecat", "studio", "3.90")
    await _attest("pipecat", "byok_llm_voice", "2.90")
    await koyal_row(rows, MAN)
    last = await found()
    assert last.price_inr_per_kchar == koyal_price and last.voices_on == 1
    assert last.missing == ["Tell clients about Koyal, then record it in Platform configuration."]
    async with untenanted_session() as session:
        with on_engine("pipecat"), pytest.raises(ProblemError) as refused:
            await company_offer.assert_may_switch_on(session, KOYAL, True)
        monkeypatch.setattr(get_settings(), "koyal_disclosed", True)
        with on_engine("pipecat"):
            await company_offer.assert_may_switch_on(session, KOYAL, True)
    assert refused.value.code == "clear_company_not_ready"


async def test_no_client_reads_the_companys_name(rows: CatalogueRows, switched_on: None) -> None:
    voice_id = await koyal_row(rows, MAN)
    with on_engine("pipecat"):
        row = (await _held())[voice_id]
        for attested in (frozenset(), EVERY_PRICE - {KOYAL_VOICE_SUBJECT}):
            said = hosted_voice_unofferable_reason(
                row,
                attested=attested,
                voice_key_priced=False,
                platform="our own call loop",
                audience="client",
            )
            assert said is not None and "Koyal" not in said and "Plivo" not in said
        operator_reads = hosted_voice_unofferable_reason(
            row,
            attested=EVERY_PRICE - {KOYAL_VOICE_SUBJECT},
            voice_key_priced=False,
            platform="our own call loop",
            audience="operator",
        )
    assert "Koyal" in (operator_reads or "") and "Plivo" not in row.language_note


async def test_the_voices_gender_words_the_agents_ai_sentence(rows: CatalogueRows) -> None:
    man, woman = await koyal_row(rows, "koyal-hi-m-amanTest"), await koyal_row(rows, WOMAN)
    async with untenanted_session() as session:
        genders = [await voice_gender(session, voice) for voice in (man, woman)]
    assert genders == ["male", "female"]
    for gender in genders:
        line = ai_disclosure_for(language="hi-IN", business="Shop", name="Aman", gender=gender)
        other = "female" if gender == "male" else "male"
        assert gender is not None and HINDI_PROGRESSIVE[other] not in line


# --- publishing and moving ----------------------------------------------------------------------


async def test_a_published_agent_reads_back_as_published_and_a_changed_voice_as_drift(
    carrier: FakeCarrier, switched_on: None
) -> None:
    engine = PipecatEngine()
    place = await make_place(engine_voice_id=MAN)
    cfg = config(place.tenant, place.agent, engine_voice_id=MAN)
    await engine.update_agent(place.ref, cfg)
    assert (await engine.get_agent(place.ref)).greeting_readable
    assert await engine.settings_drift(place.ref, cfg) == []
    sarvam = cfg.model_copy(update={"engine_voice_id": "sarvam-v3-priya"})
    assert await engine.settings_drift(place.ref, sarvam) == ["voice"]
    await engine.repair_settings(place.ref, sarvam, ["voice"])
    assert await engine.settings_drift(place.ref, sarvam) == [], "moved off a Koyal voice"
    await engine.update_agent(place.ref, cfg)
    assert await engine.settings_drift(place.ref, cfg) == [], "and back on it"
    with pytest.raises(ProblemError) as refused:
        await engine.update_agent(
            place.ref, cfg.model_copy(update={"engine_voice_id": "koyal-te-x-1"})
        )
    assert refused.value.code == "engine_voice_not_in_catalogue"


async def test_the_backup_engine_speaks_it_with_a_sarvam_voice_and_gives_it_back(
    rows: CatalogueRows, monkeypatch: pytest.MonkeyPatch, switched_on: None
) -> None:
    async def every_price(*_a: Any, **_kw: Any) -> frozenset[str]:
        return EVERY_PRICE

    monkeypatch.setattr(engine_voices, "attested_rate_keys", every_price)
    man = await koyal_row(rows, MAN)
    for vendor, gender in (("sarvam-v3-ef", "female"), ("sarvam-v3-gh", "male")):
        made = await rows.add("engine", vendor_id=f"{vendor}{uuid.uuid4().hex[:6]}", accent=None)
        async with admin_session() as session:
            await session.execute(
                text("UPDATE platform_voice_catalog SET gender = :g WHERE voice_id = :v"),
                {"g": gender, "v": made},
            )
    tenant_id, agent_id, _ = await _tenant()

    async def settle(engine: str) -> str | None:
        with on_engine(engine):  # type: ignore[arg-type]
            async with tenant_session(tenant_id) as session:
                return await engine_voices.settle_voice(
                    session,
                    tenant_id=tenant_id,
                    agent_id=agent_id,
                    voice_id=man,
                    language="te-IN",
                )

    moved = await settle("bolna")
    assert moved is not None and moved.startswith("engine:sarvam-")
    assert (await _held())[moved].gender == "male"
    assert await settle("pipecat") == man


def test_it_fails_apart_from_the_other_companies() -> None:
    man = hosted_voice_id("engine", MAN)
    domain = healer_voice.failure_domain(man)
    assert domain == healer_voice.failure_domain(hosted_voice_id("engine", WOMAN))
    others = ("engine:gnani-v3-lakshmi", "engine:sarvam-v3-priya", "byok:meera")
    assert domain not in {healer_voice.failure_domain(voice) for voice in others}
    assert healer_voice.rung_of(man) == "clear" and not healer_voice.hears_callers(man)


# --- calls ---------------------------------------------------------------------------------


async def test_a_call_gets_the_voice_the_speech_account_and_a_mans_stand_in(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None
) -> None:
    place = await make_place(engine_voice_id=MAN, engine_speaking_speed=Decimal("1.1"))
    session = await _open(loop, place, voices=EVERY_VOICE)
    speaking = session["speaking"]
    assert (speaking["provider"], speaking["model"]) == ("plivo", "koyal-v1")
    assert (speaking["voice"], speaking["voice_language"]) == ("cXEjTest", "te")
    model, speaker = voice_lines.stand_in_voice("male")
    assert speaking["stand_in"] == {"model": model, "voice": speaker, "gain_db": None}
    keys = session["keys"]
    assert (keys["plivo_id"], keys["plivo_token"]) == (ACCOUNT, TOKEN)
    assert keys["gnani"] is None and keys["cartesia"] is None
    assert await voice_places.live(KOYAL) == 1


@pytest.mark.parametrize("why", ["switched off", "no account", "an older loop", "its language"])
async def test_a_call_that_cannot_have_it_speaks_in_the_stand_in_from_its_first_word(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    switched_on: None,
    monkeypatch: pytest.MonkeyPatch,
    why: str,
) -> None:
    place = await make_place(engine_voice_id=WOMAN if why == "its language" else MAN)
    if why == "switched off":
        monkeypatch.setattr(get_settings(), "koyal_voices_enabled", False)
    elif why == "no account":
        monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", "")
    voices = ["sarvam", "cartesia", "gnani"] if why == "an older loop" else EVERY_VOICE
    session = await _open(loop, place, voices=voices)
    gender = "female" if why == "its language" else "male"
    assert session["speaking"]["provider"] == "sarvam"
    assert session["speaking"]["voice"] == voice_lines.stand_in_voice(gender)[1]
    assert session["keys"]["plivo_token"] is None, "and the loop is not sent our account"
    assert await voice_places.live(KOYAL) == 0


async def test_the_call_past_plivos_limit_is_given_the_stand_in_and_an_operator_is_told(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    switched_on: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "koyal_connection_limit", 2)
    monkeypatch.setattr(get_settings(), "koyal_connections_spare", 1)
    place = await make_place(engine_voice_id=MAN)
    with alert_scope() as raised:
        first = await _open(loop, place, voices=EVERY_VOICE)
        second = await _open(loop, place, voices=EVERY_VOICE)
    assert [s["speaking"]["provider"] for s in (first, second)] == ["plivo", "sarvam"]
    assert raised == ["koyal_places_short", "koyal_places_short"], "nearly full, then full"
    await _told(loop, first["engine_call_id"])
    assert await voice_places.live(KOYAL) == 0


@pytest.mark.parametrize(
    ("why", "said"), [("key", "refused our key"), ("credit", "out of money"), ("busy", "limit")]
)
async def test_an_operator_is_told_once_why_callers_hear_the_stand_in(why: str, said: str) -> None:
    from apps.api.core import alerting

    told: list[str] = []
    real = voice_places.alert

    def listen(stage: Any, code: str, **more: Any) -> None:
        told.append(str(more["detail"]))
        real(stage, code, **more)

    voice_places.alert, kept = listen, voice_places.alert
    try:
        with alerting.alert_scope() as raised:
            for _ in range(2):
                await voice_places.note_stand_in(KOYAL, _a_report(stand_in_why=why))
            # A caller who changed language is nobody's fault.
            await voice_places.note_stand_in(KOYAL, _a_report(stand_in_why="language"))
    finally:
        voice_places.alert = kept
    assert raised == ["koyal_voice_stood_in"]
    assert said in told[0] and "Koyal" in told[0]


def test_what_callers_hear_while_the_account_may_not_use_it(account: None) -> None:
    stand_in = heard_voice_id(MAN, uuid.uuid4())
    model, speaker = voice_lines.stand_in_voice("male")
    assert stand_in.endswith(speaker) and model


async def test_a_voice_of_another_language_is_healed_as_the_stand_in_its_callers_heard(
    account: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)
    monkeypatch.setattr(get_settings(), "sarvam_voice_api_key", None)
    client, voice = uuid.uuid4(), f"engine:{MAN}"
    assert healer_voice.heard_voice(voice, client, "te-IN") == voice
    heard = healer_voice.heard_voice(voice, client, "hi-IN")
    assert heard == f"engine:{heard_voice_id(MAN, uuid.uuid4(), 'hi-IN')}" != voice
    assert healer_voice.failure_domain(heard) == healer_voice.OWN_CLEAR_DOMAIN
    agent = healer_voice.AgentVoice(client, voice, "hi-IN", "inbound", "Shop", True)
    # Sarvam's key is the missing one, so it is Sarvam that is asked and never Plivo.
    with on_engine("pipecat"):
        probe = await healer_voice.probe_voice(voice, agent)
    assert (probe.why, probe.account_refused) == ("our_voice_key_not_installed", True)


async def test_an_outage_names_the_company_callers_heard(
    carrier: FakeCarrier, account: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.workers.engine_signals import record_call_problem
    from apps.workers.healer_watch import failing_agents

    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)
    place = await make_place()
    handle = f"pipecat:{place.tenant}:{uuid.uuid4()}"
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "voice_settings, created_at, updated_at) VALUES (:i, :t, :a, :e, 'inbound', "
                "'completed', jsonb_build_object('engine_voice', CAST(:v AS text)), now(), now())"
            ),
            {
                "i": uuid.uuid4(),
                "t": place.tenant,
                "a": place.agent,
                "e": handle,
                "v": f"engine:{MAN}",
            },
        )
    await record_call_problem(
        place.tenant, place.agent, engine_call_id=handle, kind="voice_failed", at=None
    )

    async def blamed(language: str) -> str:
        async with tenant_session(place.tenant) as session:
            await session.execute(
                text("UPDATE agents SET language_primary = :l WHERE id = :a"),
                {"l": language, "a": place.agent},
            )
            return (await failing_agents(session, minutes=60))[place.agent]

    assert await blamed("te-IN") == healer_voice.OWN_KOYAL_DOMAIN
    assert await blamed("hi-IN") == healer_voice.OWN_CLEAR_DOMAIN
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", False)
    assert await blamed("te-IN") == healer_voice.OWN_CLEAR_DOMAIN


async def test_an_operator_is_shown_live_agents_whose_voice_has_another_language(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    account: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.agents.hosted_voices import agents_without_their_voice
    from apps.api.ops.hosted_voice_routes import AgentToChangeOut

    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)
    place = await make_place(engine_voice_id=MAN, language_primary="hi-IN")
    english = await make_place(engine_voice_id=MAN, language_primary="en-IN")
    for one, language in ((place, "hi-IN"), (english, "en-IN")):
        async with tenant_session(one.tenant) as session:
            await session.execute(
                text(
                    "UPDATE agents SET engine_voice_id = :v, language_primary = :l, "
                    "languages_extra = NULL WHERE id = :a"
                ),
                {"v": f"engine:{MAN}", "l": language, "a": one.agent},
            )

    async def why() -> dict[UUID, str | None]:
        found = await agents_without_their_voice(KOYAL, limit=100_000)
        ours = {place.agent, english.agent}
        return {
            a.agent_id: AgentToChangeOut.of(a).unspoken_language
            for a in found
            if a.agent_id in ours
        }

    # The list and the calls agree, on both agents.
    for one, speaks in ((place, "sarvam"), (english, "plivo")):
        assert (await _open(loop, one, voices=EVERY_VOICE))["speaking"]["provider"] == speaks
    assert await why() == {place.agent: "Hindi"}

    # An account that may not use the voices is the first reason, for every agent of it.
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", False)
    assert await why() == {place.agent: None, english.agent: None}
    monkeypatch.setattr(get_settings(), "koyal_voices_enabled", True)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE agents SET status = 'paused' WHERE id = :a"), {"a": place.agent}
        )
    assert await why() == {}, "its calls are nobody's yet"


# --- the opening made ahead -----------------------------------------------------------------------


def test_what_says_nothing_of_an_openings_sound_does_not_have_it_made_again() -> None:
    speaking = SpeakingConfig(
        provider="sarvam",
        model="bulbul:v3",
        voice="priya",
        language="te-IN",
        stand_in=StandInVoice(model="bulbul:v3", voice="amit"),
    )
    none = {"voice_language", "dictionary_version", "gain_db"}
    before = speaking.model_dump(mode="json", exclude=none)
    before["stand_in"].pop("gain_db")
    told = {
        "made_as": opening_sound._MADE_AS,
        "text": "Hello",
        "speaking": before,
        "level": [-18, 24],
    }
    key = hashlib.sha256(json.dumps(told, sort_keys=True).encode()).hexdigest()
    assert opening_sound.key_of("Hello", speaking) == key
    # A whole clip is levelled by itself, so what a call would add to the voice changes nothing.
    measured = speaking.model_copy(
        update={
            "gain_db": 15.0,
            "stand_in": StandInVoice(model="bulbul:v3", voice="amit", gain_db=3.0),
        }
    )
    assert opening_sound.key_of("Hello", measured) == key
    koyal = speaking.model_copy(update={"provider": "plivo"})
    telugu, hindi = (koyal.model_copy(update={"voice_language": v}) for v in ("te", "hi"))
    assert opening_sound.key_of("Hello", telugu) != opening_sound.key_of("Hello", hindi)


def _wav(samples: bytes, stated: int) -> bytes:
    """A WAV file as Plivo streams one: 44 bytes of header with its sizes not filled in."""
    head = b"RIFF" + stated.to_bytes(4, "little") + b"WAVEfmt " + (16).to_bytes(4, "little")
    return head + bytes(16) + b"data" + stated.to_bytes(4, "little") + samples


@pytest.mark.parametrize("stated", [0, 0xFFFFFFFF])
async def test_the_opening_is_made_ahead_in_its_voice_and_the_header_is_not_heard(
    carrier: FakeCarrier, switched_on: None, plivo: FakePlivo, stated: int
) -> None:
    place = await make_place(engine_voice_id=MAN, opening_line="Hello, how can I help?")
    agent = await _held_agent(place)
    want = opening_sound.wanted(agent)
    assert want is not None and want.speaking.provider == "plivo"
    # A quiet voice: every byte is one of the smallest samples mu-law has a step for.
    samples = bytes([0x5A, 0xDA]) * 5120
    plivo.sound, plivo.kind = _wav(samples, stated), "audio/wav"
    made = await opening_sound._spoken(want)
    assert len(made) == len(samples)
    heard = loudness.speech_level([loudness._HEARD_AS[b] for b in made], 8000)
    came = loudness.speech_level([loudness._HEARD_AS[b] for b in samples], 8000)
    assert heard is not None and came is not None
    assert heard == pytest.approx(loudness.gain_for(came, target=-18, most=24) + came, abs=0.5)
    assert plivo.sent["output_format"] == {
        "container": "wav",
        "encoding": "pcm_mulaw",
        "sample_rate": 8000,
    }
    assert plivo.sent["text"] == want.text and plivo.sent["voice_id"] == "cXEjTest"


async def test_the_opening_of_an_account_that_may_not_use_it_is_never_sent_to_plivo(
    carrier: FakeCarrier, account: None
) -> None:
    agent = await _held_agent(await make_place(engine_voice_id=MAN))
    want = opening_sound.wanted(agent)
    assert want is not None and want.speaking.provider == "sarvam"
    spoken = voice_sessions.build_session(
        agent,
        voice_sessions.SessionCall(
            ref="", direction="inbound", time_limit_s=60, values={}, own_voice=False
        ),
    )
    assert spoken.speaking == want.speaking, "so a call in the stand-in finds it"


async def _held_agent(place: Place) -> Any:
    from apps.api.db.session import joined_tenant_session
    from apps.api.engine.voice_records import read_agent

    async with joined_tenant_session(place.tenant) as session:
        agent = await read_agent(place.ref, session)
    assert agent is not None
    return replace(agent, override=None)


# --- money ----------------------------------------------------------------------------------------


@pytest.fixture
async def koyal_price() -> AsyncIterator[Decimal]:
    price = Decimal("0.767")
    async with untenanted_session() as session:
        await attest_cost(
            session,
            subject=KOYAL_VOICE_SUBJECT,
            value=price,
            effective_from=datetime.now(UTC) - timedelta(hours=1),
            source_note=_NOTE,
            actor_id=await operator(),
        )
    yield price
    owner_url = Settings().alembic_database_url
    assert owner_url, "ALEMBIC_DATABASE_URL required: the table is append-only"
    owner = create_async_engine(owner_url)
    try:
        async with owner.begin() as conn:
            await _purge_table(conn, "platform_cost_attestations", "source_note", [_NOTE])
    finally:
        await owner.dispose()


async def test_a_call_costs_the_bare_minute_and_every_character_plivo_took(
    clean_prices: None, koyal_price: Decimal
) -> None:
    """The report counts the text that was sent, cut off or not, which is what Plivo charges."""
    await _attest("pipecat", "studio", "3.90")
    await _attest("pipecat", "byok_llm_voice", "2.90")
    tenant_id, call_id, ref = await _call_on("pipecat", "studio")
    report = _a_report(spend=CallSpend(spoken_characters=600, stand_in_characters=100))
    apart = _voices_apart({"spokenBy": "plivo", "spokenModel": "koyal-v1"}, report)
    snapshot = _snapshot("pipecat", ref, call_id, 65).model_copy(
        update={"billing": ran_on("plivo"), "tts_characters": 600, "backup_usage": apart}
    )
    assert await pipeline._meter(tenant_id, call_id, snapshot) > 0
    metered = await _usage(tenant_id, call_id)
    qty, unit, meta = metered["platform_min"]
    assert unit is not None and (qty * unit).quantize(Decimal("0.01")) == Decimal("4.35")
    assert meta["voice_tier"] == "clear" and "tts_kchars" not in metered
    by_company = {row[0]: row[1:] for row in await _apart(tenant_id, call_id)}
    assert by_company["plivo"] == ("kchars", Decimal("0.6"), koyal_price)
    assert by_company["sarvam"][1] == Decimal("0.1")
    async with tenant_session(tenant_id) as session:
        month = await period_attribution(session, tenant_id=tenant_id)
    units = {unit.unit_type: unit.qty for unit in month.by_unit}
    assert units["plivo_voice_kchars"] == Decimal("0.6"), "its own line on the spend pages"
    other, call, ref = await _call_on("pipecat", "studio")
    await pipeline._meter(other, call, _snapshot("pipecat", ref, call, 65))
    assert await _debits(other) == await _debits(tenant_id), "Clear's price does not change"


async def test_the_price_says_gst_is_in_it_beside_what_plivo_publishes(
    koyal_price: Decimal,
) -> None:
    row = _cost_row(KOYAL_VOICE_SUBJECT, None)
    assert row.value is None and row.published == "0.65" and "GST included" in row.label
    async with untenanted_session() as session:
        keys = await attested_rate_keys(session, engine="pipecat", at=datetime.now(UTC))
    assert KOYAL_VOICE_SUBJECT in keys


def test_an_id_says_all_a_call_must_know_of_the_voice() -> None:
    ours = koyal_voice_id("cXEjTest", language="te", gender="male")
    assert ours == MAN and koyal_parts(ours) is not None
    assert koyal_voice_id("c d", language="te", gender="male") is None
    assert koyal_voice_id("cXEjTest", language="te", gender="other") is None
    assert koyal_voice_of("gnani-v3-lakshmi") is None and koyal_voice_of(None) is None
