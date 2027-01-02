"""A campaign that plays a message instead of its agent talking (D-1335).

FAILS IF: a played call reaches our loop or an agent's prompt; it is charged by the minute, twice,
more than its message needs, or for a silence of ours; a switch loses the script or changes a call
already placed; a message that is not ready, is an offer, or lacks a notice the account owes is
played; or one business sees another's.
"""

from __future__ import annotations

import asyncio
import math
import uuid
from array import array
from collections.abc import AsyncIterator, Iterator
from decimal import Decimal
from typing import Any
from uuid import UUID

import carrier_routes
import httpx
import pytest
from apps.api.billing.service import margin_for_tenant, usage_summary
from apps.api.campaigns import message_routes, played_message
from apps.api.campaigns import service as campaigns
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine import pipecat, reset_engine_cache
from apps.api.engine import voice_records as records
from apps.api.engine.catalogue import PreviewAudio
from apps.api.engine.fake import FakeEngine
from apps.api.engine.pipecat import PipecatEngine
from apps.api.engine.played import PlayedMessage
from apps.api.reliability.call_claims import played_message_key
from apps.workers import campaign_dispatch, campaign_messages, pipeline, storage
from arq import Retry
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.campaign_controls_test import Account, _account, _campaign
from tests.conftest import FakeS3
from tests.dispatch_budget_test import (
    _daytime,  # noqa: F401  (autouse: the dial runs inside calling hours)
    _dlt_rows,
    _launched_campaign,
    _settle_what_this_module_started,  # noqa: F401  (autouse: leaves no running campaign)
    _tenant,
)
from tests.own_call_loop_test import (
    CALLER,
    Place,
    _asks,
    _file,
    callback,
    carrier,
    hooks,
    ingests,
    place,
)
from tests.own_key_engine_money_test import _attest, clean_prices
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.engine import CallContext
from whyb_shared.loudness import bytes_of, wav_file, wav_parts

__all__ = ["carrier", "clean_prices", "hooks", "place"]

LINE_COST = Decimal("0.38")
SOUND = "https://store.example.test/message.wav?X-Sig=a&b=c"
WORDS = "We are closed on 1 January. We open again on 2 January."
STEP = Decimal("0.75")


def _speech(seconds: float, rate: int = 16_000) -> bytes:
    """A tone that comes and goes, which is what the level of a voice is read from."""
    return wav_file(
        rate,
        bytes_of(
            array(
                "h",
                (
                    int(9000 * math.sin(2 * math.pi * 300 * n / rate))
                    if n % rate < rate * 0.8
                    else 0
                    for n in range(int(rate * seconds))
                ),
            )
        ),
    )


async def _message(
    tenant: UUID,
    campaign: UUID,
    *,
    seconds: str = "24.0",
    body: str = WORDS,
    begins_with: str | None = "This is an AI assistant.",
    source: str = "typed",
) -> UUID:
    """A finished message, playing on `campaign`."""
    message_id = uuid.uuid4()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO campaign_messages (id, tenant_id, campaign_id, source, state, body, "
                "begins_with, audio_key, seconds) VALUES (:id, :t, :c, :source, 'ready', :body, "
                ":begins, :key, :seconds)"
            ),
            {
                "id": message_id,
                "t": tenant,
                "c": campaign,
                "source": source,
                "body": body,
                "begins": begins_with,
                "key": f"campaign-messages/{tenant}/{message_id}/message.wav",
                "seconds": Decimal(seconds),
            },
        )
        await session.execute(
            text("UPDATE campaigns SET plays_message = true, message_id = :m WHERE id = :c"),
            {"m": message_id, "c": campaign},
        )
    return message_id


async def _all(tenant: UUID, statement: str, **binds: Any) -> list[Any]:
    async with tenant_session(tenant) as session:
        return list((await session.execute(text(statement), binds)).all())


# --- one call on our own loop's phone company -------------------------------------------------


@pytest.fixture
def our_engine(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(get_settings(), "engine", "pipecat")
    monkeypatch.setattr(storage, "presigned_url", lambda *_a, **_k: SOUND)
    reset_engine_cache()
    yield
    reset_engine_cache()


@pytest.fixture
async def line_priced(clean_prices: None) -> None:
    await _attest("pipecat", "carrier", str(LINE_COST))


async def _plays(place: Place, *, seconds: str = "24.0") -> str:
    return await PipecatEngine().start_played_call(
        place.ref,
        CALLER,
        CallContext(from_e164=place.e164),
        PlayedMessage(uuid.uuid4(), "campaign-messages/a", Decimal(seconds), 30, STEP),
    )


async def _over(handle: str, seconds: int, *, cause: str = "Normal Hangup") -> dict[str, Any]:
    """The phone company's one word of a played call's end, and what it leaves."""
    row = await records.read_call(handle)
    fields = {
        "CallUUID": row.carrier_call_id,
        "CallStatus": "completed",
        "Direction": "outbound",
        "Duration": str(seconds),
        "AnswerTime": "2026-12-29 10:00:00",
        "HangupCauseName": cause,
    }
    assert await callback(handle, fields) == "closed"
    assert await ingests(handle) == 1
    await _file(handle)
    await _file(handle)
    [call] = await _all(
        row.tenant_id,
        "SELECT id, status, duration_s, recording_url, outcome_tag, ended_before_agent, lead_id "
        "FROM calls WHERE engine_call_id = :h",
        h=handle,
    )
    usage = await _all(
        row.tenant_id,
        "SELECT unit_type, qty, unit_cost_paid, meta FROM usage_events WHERE call_id = :c",
        c=call.id,
    )
    debits = await _all(
        row.tenant_id,
        "SELECT delta, meta->>'kind' AS kind FROM credit_ledger WHERE reason = 'usage' "
        "AND ref = :r",
        r=str(call.id),
    )
    return {"call": call, "usage": usage, "debits": debits, "tenant": row.tenant_id}


async def test_a_played_call_is_dialled_played_and_charged_by_the_step_once(
    line_priced: None,
    our_engine: None,
    place: Place,
    carrier: FakeCarrier,
    hooks: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def never(*_a: Any, **_k: Any) -> None:
        raise AssertionError("our loop has nothing to do with a played call")

    monkeypatch.setattr(pipecat, "_refuse_without_a_loop", never)
    handle = await _plays(place)
    [rung] = carrier.dials
    assert rung["answer"] == "play" and 24 < rung["time_limit_s"] < 120

    answered = await hooks.post(_asks("plivo/play", ref=handle), data={"CallUUID": "c-1"})
    assert "<Play>https://store.example.test/message.wav?X-Sig=a&amp;b=c</Play>" in answered.text
    assert "Stream" not in answered.text and "Hangup" not in answered.text

    left = await _over(handle, 26, cause="End Of XML Instructions")
    call = left["call"]
    assert (call.status, call.duration_s, call.lead_id) == ("completed", 26, None)
    assert call.recording_url is None and call.outcome_tag is None
    assert not call.ended_before_agent
    [usage] = left["usage"]
    assert (usage.unit_type, usage.qty, usage.unit_cost_paid) == (
        "other",
        Decimal("0.5"),
        LINE_COST,
    )
    assert usage.meta["steps"] == 1
    assert [(d.delta, d.kind) for d in left["debits"]] == [(-STEP, "played_message")]


@pytest.mark.parametrize(
    ("message", "lasted", "steps"),
    [("24.0", 4, 1), ("45.0", 31, 2), ("45.0", 47, 2), ("29.8", 32, 1)],
)
async def test_the_client_pays_for_started_steps_and_never_past_the_message(
    line_priced: None,
    our_engine: None,
    place: Place,
    message: str,
    lasted: int,
    steps: int,
) -> None:
    left = await _over(await _plays(place, seconds=message), lasted)
    assert [d.delta for d in left["debits"]] == [-steps * STEP]


async def test_the_months_charges_name_what_message_calls_cost(
    line_priced: None, our_engine: None, place: Place
) -> None:
    left = await _over(await _plays(place, seconds="45.0"), 47)
    async with tenant_session(left["tenant"]) as session:
        usage = await usage_summary(session, tenant_id=left["tenant"])
    assert usage["month_charges_inr"] == usage["played_charges_inr"] == 2 * STEP
    assert (usage["calls"], usage["minutes_used"]) == (1, 0)


async def test_a_person_who_heard_nothing_is_a_failed_call_nobody_pays_for(
    line_priced: None, our_engine: None, place: Place
) -> None:
    left = await _over(await _plays(place), 1, cause="End Of XML Instructions")
    assert left["call"].status == "failed" and left["debits"] == []
    # Somebody who put the phone down themselves heard what they chose to.
    left = await _over(await _plays(place), 1)
    assert left["call"].status == "completed" and len(left["debits"]) == 1


@pytest.mark.parametrize("cause", ["Error Reaching Answer URL", "Invalid Answer XML"])
async def test_a_person_the_phone_company_had_nothing_to_play_to_is_not_charged_for(
    line_priced: None, our_engine: None, place: Place, cause: str
) -> None:
    # It asked three times or for a minute, longer than the message is.
    left = await _over(await _plays(place), 58, cause=cause)
    assert left["call"].status == "failed" and left["debits"] == []


async def test_a_message_of_three_seconds_is_not_heard_in_no_time(
    line_priced: None, our_engine: None, place: Place
) -> None:
    left = await _over(await _plays(place, seconds="2.6"), 1, cause="End Of XML Instructions")
    assert left["call"].status == "failed" and left["debits"] == []
    assert not played_message.heard_all(duration_s=1, played_s=Decimal("2.6"))
    assert played_message.heard_all(duration_s=2, played_s=Decimal("2.6"))
    left = await _over(await _plays(place, seconds="2.6"), 3, cause="End Of XML Instructions")
    assert left["call"].status == "completed" and len(left["debits"]) == 1


async def test_nobody_answering_costs_nothing(
    line_priced: None, our_engine: None, place: Place
) -> None:
    # Priced as well: an agent's minute, which nobody was given.
    await _attest("pipecat", "studio", "3.90")
    await _attest("pipecat", "byok_llm_voice", "2.10")
    handle = await _plays(place)
    row = await records.read_call(handle)
    await callback(
        handle, {"CallUUID": row.carrier_call_id, "CallStatus": "no-answer", "Duration": "0"}
    )
    await _file(handle)
    [call] = await _all(
        row.tenant_id,
        "SELECT id, status, outcome_tag FROM calls WHERE engine_call_id = :h",
        h=handle,
    )
    assert call.status == "no_answer" and call.outcome_tag
    assert not await _all(
        row.tenant_id, "SELECT 1 FROM usage_events WHERE call_id = :c AND qty > 0", c=call.id
    )
    assert not await _all(row.tenant_id, "SELECT 1 FROM credit_ledger WHERE reason = 'usage'")
    # A row with no quantity is read as its whole cost, so the price of a minute left on it was
    # added to our cost once for everybody who did not pick up.
    async with tenant_session(row.tenant_id) as session:
        month = await margin_for_tenant(session, tenant_id=row.tenant_id)
    assert (month["cost_inr"], month["legs_unpriced"]) == (Decimal("0.00"), 0)


async def test_with_no_sound_left_for_it_the_call_ends_by_itself(
    our_engine: None, place: Place, hooks: httpx.AsyncClient
) -> None:
    handle = await _plays(place)
    await get_redis().delete(played_message_key(handle))
    for ref in (handle, "somebody-elses"):
        said = await hooks.post(_asks("plivo/play", ref=ref), data={"CallUUID": "c-1"})
        assert said.text.endswith("<Response></Response>")


async def test_nobody_is_rung_when_the_sound_has_no_address(
    our_engine: None, place: Place, carrier: FakeCarrier, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(storage, "presigned_url", lambda *_a, **_k: None)
    with pytest.raises(ProblemError) as refused:
        await _plays(place)
    assert refused.value.code == "carrier_dial_precondition_failed" and carrier.dials == []


async def test_a_message_is_played_only_where_the_phone_company_can_ask_for_it(
    our_engine: None, place: Place, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert PipecatEngine().plays_messages()
    monkeypatch.setattr(get_settings(), "webhook_base_url", "")
    assert not PipecatEngine().plays_messages()


async def test_a_played_call_has_one_usage_row(place: Place) -> None:
    call = uuid.uuid4()
    insert = (
        "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, occurred_at, meta, "
        "created_at) VALUES (gen_random_uuid(), :t, :c, 'other', 1, now(), "
        '\'{"kind": "played_message"}\', now())'
    )
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "created_at, updated_at) SELECT :c, :t, a.id, :e, 'outbound', 'completed', now(), "
                "now() FROM agents a LIMIT 1"
            ),
            {"c": call, "t": place.tenant, "e": f"local:{call}"},
        )
        await session.execute(text(insert), {"t": place.tenant, "c": call})
        with pytest.raises(IntegrityError):
            async with session.begin_nested():
                await session.execute(text(insert), {"t": place.tenant, "c": call})


# --- the campaign ------------------------------------------------------------------------------


class _Remembers(FakeEngine):
    def __init__(self) -> None:
        super().__init__()
        self.talked = 0
        self.played: list[PlayedMessage] = []

    async def start_outbound_call(self, ref: Any, to: Any, ctx: CallContext) -> Any:
        self.talked += 1
        return await super().start_outbound_call(ref, to, ctx)

    async def start_played_call(self, ref: Any, to: Any, ctx: CallContext, message: Any) -> Any:
        assert ctx.system_prompt is None and ctx.opening is None
        self.played.append(message)
        return await super().start_played_call(ref, to, ctx, message)


@pytest.fixture
def engine(monkeypatch: pytest.MonkeyPatch) -> _Remembers:
    held = _Remembers()
    for module in ("apps.api.agents.service", "apps.workers.pipeline"):
        monkeypatch.setattr(f"{module}.get_engine", lambda: held)
    return held


async def _running(*phones: str) -> tuple[UUID, UUID]:
    tenant, agent = await _tenant()
    number, template = await _dlt_rows(tenant, agent)
    campaign = await _launched_campaign(
        tenant, agent, number, template, name="Holiday", phones=phones
    )
    return tenant, campaign


async def _tick(tenant: UUID, campaign: UUID) -> dict[str, Any]:
    return await campaign_dispatch._dispatch_for_campaign(
        tenant, campaign, 3, campaigns.DEFAULT_RETRY_POLICY
    )


async def test_a_switch_holds_from_the_next_call_and_loses_nothing(engine: _Remembers) -> None:
    tenant, campaign = await _running("9876690011")
    [before] = await _all(tenant, "SELECT script, goal, main_task FROM campaigns")
    message = await _message(tenant, campaign)
    assert (await _tick(tenant, campaign))["dialled"] == 1
    assert engine.talked == 0 and [m.message_id for m in engine.played] == [message]
    [call] = await _all(
        tenant,
        "SELECT id, engine_call_id, played_s, played_message_id FROM calls WHERE campaign_id = :c",
        c=campaign,
    )
    assert (call.played_s, call.played_message_id) == (Decimal("24.0"), message)

    # Switched back while that call is on: it is settled as the played one it was.
    async with tenant_session(tenant) as session:
        await played_message.set_plays(session, campaign_id=campaign, plays_message=False)
    await pipeline.run_post_call_pipeline(
        {},
        {
            "tenant_id": str(tenant),
            "call_id": str(call.id),
            "engine": "fake",
            "execution_id": call.engine_call_id,
        },
    )
    [contact] = await _all(
        tenant, "SELECT status FROM campaign_contacts WHERE campaign_id = :c", c=campaign
    )
    assert contact.status == "connected"
    async with tenant_session(tenant) as session:
        assert await played_message.results(session, campaign) == played_message.PlayedResults(
            0, 0, 0, None
        )
    [after] = await _all(tenant, "SELECT script, goal, main_task FROM campaigns")
    assert after == before
    assert not await _all(tenant, "SELECT 1 FROM leads")


async def test_a_message_taken_away_after_the_batch_was_claimed_rings_nobody(
    engine: _Remembers, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant, campaign = await _running("9876690012")
    await _message(tenant, campaign)

    async def gone(*_a: Any) -> tuple[bool, None]:
        return True, None

    monkeypatch.setattr(played_message, "to_play", gone)
    result = await _tick(tenant, campaign)
    assert (result["dialled"], result["blocked"]) == (0, 1)
    [contact] = await _all(tenant, "SELECT status, attempts, waiting_rule FROM campaign_contacts")
    assert tuple(contact) == ("pending", 0, "message_missing")


async def test_what_replaces_the_message_while_a_batch_is_dialled_is_checked_before_it_is_said(
    engine: _Remembers, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant, campaign = await _running("9876690013", "9876690014")
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE campaigns SET classification = 'service' WHERE id = :c"), {"c": campaign}
        )
    message = await _message(tenant, campaign)
    ring = campaign_dispatch.dispatch_call

    async def then_an_offer_is_ready(*args: Any, **kwargs: Any) -> Any:
        handle = await ring(*args, **kwargs)
        await _message(tenant, campaign, body="Flat 50% discount this week. Buy now.")
        return handle

    monkeypatch.setattr(campaign_dispatch, "dispatch_call", then_an_offer_is_ready)
    result = await _tick(tenant, campaign)
    assert (result["dialled"], result["blocked"]) == (1, 1)
    assert [played.message_id for played in engine.played] == [message]
    waiting = await _all(
        tenant, "SELECT attempts, waiting_rule FROM campaign_contacts WHERE status = 'pending'"
    )
    assert [tuple(row) for row in waiting] == [(0, "message_promotional")]


async def test_a_message_as_good_as_the_last_one_plays_from_the_next_dial(
    engine: _Remembers, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant, campaign = await _running("9876690015", "9876690016")
    made = [await _message(tenant, campaign)]
    ring = campaign_dispatch.dispatch_call

    async def then_another_is_ready(*args: Any, **kwargs: Any) -> Any:
        handle = await ring(*args, **kwargs)
        made.append(await _message(tenant, campaign))
        return handle

    monkeypatch.setattr(campaign_dispatch, "dispatch_call", then_another_is_ready)
    assert (await _tick(tenant, campaign))["dialled"] == 2
    assert [played.message_id for played in engine.played] == made[:2]


async def _says_it_is_ai(account: Account) -> None:
    async with tenant_session(account.tenant_id) as session:
        await session.execute(text("UPDATE organizations SET notice_ai_enabled = true"))


async def _blockers(tenant: UUID, campaign: UUID) -> list[str]:
    async with tenant_session(tenant) as session:
        found = await played_message.blockers(
            session, tenant_id=tenant, campaign_id=campaign, classification="service"
        )
    return [rule for rule, _ in found or ()]


async def test_the_campaigns_list_says_which_play_a_message() -> None:
    """FAILS IF: a screen that counts scripts cannot tell a campaign that says none of its own."""
    account = await _account()
    campaign = await _campaign(account)
    async with tenant_session(account.tenant_id) as session:
        assert [row["plays_message"] for row in await campaigns.list_campaigns(session)] == [False]
        await played_message.set_plays(session, campaign_id=campaign, plays_message=True)
        assert [row["plays_message"] for row in await campaigns.list_campaigns(session)] == [True]


async def test_what_holds_a_message_back() -> None:
    account = await _account()
    tenant, campaign = account.tenant_id, await _campaign(account)
    async with tenant_session(tenant) as session:
        assert (
            await played_message.blockers(
                session, tenant_id=tenant, campaign_id=campaign, classification="service"
            )
            is None
        )
        await played_message.set_plays(session, campaign_id=campaign, plays_message=True)
    assert await _blockers(tenant, campaign) == ["message_missing"]
    await _message(tenant, campaign)
    assert await _blockers(tenant, campaign) == []
    await _message(tenant, campaign, body="Flat 50% off! Buy now and get a special discount offer.")
    assert await _blockers(tenant, campaign) == ["message_promotional"]
    await _message(tenant, campaign, begins_with=None)
    assert await _blockers(tenant, campaign) == []
    await _says_it_is_ai(account)
    assert await _blockers(tenant, campaign) == ["message_needs_notice"]
    await _message(tenant, campaign, begins_with=None, source="recording")
    assert await _blockers(tenant, campaign) == [], "the owner's own voice is no AI's"
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE organizations SET plan_tier = 'managed'"))
    assert await _blockers(tenant, campaign) == ["message_needs_credit"]


async def test_a_copied_campaign_plays_the_same_message() -> None:
    from apps.api.campaigns.controls import duplicate_campaign

    account = await _account()
    for held in (False, True):
        source = await _campaign(account)
        message = await _message(account.tenant_id, source) if held else None
        async with tenant_session(account.tenant_id) as session:
            copy, _ = await duplicate_campaign(
                session,
                tenant_id=account.tenant_id,
                source_id=source,
                name=None,
                with_unreached=False,
            )
            plays, played = await played_message.to_play(session, copy)
        assert plays is held and (played is not None) is held
        assert played is None or played.message_id != message, "a row of its own"


async def test_an_engine_that_cannot_play_is_never_asked_to_talk_instead(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    await _message(account.tenant_id, campaign)
    monkeypatch.setattr(played_message, "get_engine", object)
    assert await _blockers(account.tenant_id, campaign) == ["message_cannot_play"]


async def test_the_estimate_is_everybody_hearing_it_once() -> None:
    from apps.api.campaigns.estimate import estimate_campaign_cost

    account = await _account()
    campaign = await _campaign(account, contacts=40)
    await _message(account.tenant_id, campaign, seconds="31.0")
    async with tenant_session(account.tenant_id) as session:
        found = await estimate_campaign_cost(session, campaign)
    assert (found.low_inr, found.high_inr, found.unknown) == (Decimal("60.00"),) * 2 + (None,)


# --- making one --------------------------------------------------------------------------------


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    from apps.api.core.errors import install_error_handlers

    application = FastAPI()
    install_error_handlers(application)
    application.include_router(message_routes.router)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://api"
    ) as held:
        yield held


@pytest.fixture
def store(s3: FakeS3, monkeypatch: pytest.MonkeyPatch) -> FakeS3:
    async def any_voice(*_a: Any, **_k: Any) -> str:
        return "studio"

    monkeypatch.setattr(played_message, "require_engine_choice", any_voice)
    monkeypatch.setattr(message_routes, "presigned_url", lambda key, **_: f"https://s3.test/{key}")
    return s3


class _Voice:
    """The engine's voices, each piece a second long."""

    def __init__(self) -> None:
        self.said: list[str] = []
        self.refuse: Exception | None = None

    async def preview_own_key_voice(self, *, voice_id: str, text: str, language: str) -> Any:
        if self.refuse is not None:
            raise self.refuse
        self.said.append(text)
        return PreviewAudio(data=_speech(1.0, 24_000), content_type="audio/wav")


@pytest.fixture
def voice(monkeypatch: pytest.MonkeyPatch) -> _Voice:
    held = _Voice()
    monkeypatch.setattr(campaign_messages, "HostsVoices", _Voice)
    monkeypatch.setattr(campaign_messages, "get_engine", lambda: held)
    return held


async def _work(account: Account, making: dict[str, Any], *, job_try: int = 1) -> str:
    return await campaign_messages.make_campaign_message(
        {"job_try": job_try}, {"tenant_id": str(account.tenant_id), "message_id": making["id"]}
    )


async def test_typed_words_are_said_and_played_from_then_on(
    client: httpx.AsyncClient, store: FakeS3, voice: _Voice
) -> None:
    account = await _account()
    await _says_it_is_ai(account)
    base = f"/v1/campaigns/{await _campaign(account)}"
    seen = (await client.get(f"{base}/message", headers=account.headers)).json()
    assert (seen["plays_message"], seen["message"], seen["making"]) == (False, None, None)
    assert seen["begins_with"] and seen["step_inr"] == "0.75"

    on = await client.put(f"{base}/plays", json={"plays_message": True}, headers=account.headers)
    assert on.json()["plays_message"] is True
    typed = {"words": f"  {WORDS}\n", "voice_id": "engine:sarvam-v3-pavan"}
    asked = await client.post(f"{base}/message", json=typed, headers=account.headers)
    assert asked.status_code == 202
    making = asked.json()["making"]
    assert (making["status"], making["words"], asked.json()["message"]) == ("making", WORDS, None)

    assert await _work(account, making) == "ready"
    assert await _work(account, making) == "not_waited_for"
    now = (await client.get(f"{base}/message", headers=account.headers)).json()
    assert now["making"] is None and now["message"]["status"] == "ready"
    assert now["message"]["seconds"] == pytest.approx(len(voice.said) + 0.6)
    assert len(now["message"]["bars"]) > 20 and now["message"]["audio_url"].startswith("https://")
    assert voice.said[0] in seen["begins_with"] or seen["begins_with"] in " ".join(voice.said)
    first = now["message"]["id"]

    # A second one that fails leaves the first playing.
    again = await client.post(f"{base}/message", json=typed, headers=account.headers)
    voice.refuse = ProblemError(kind="dependency", code="engine_rejected", title="No", detail="No")
    with pytest.raises(Retry):
        await _work(account, again.json()["making"])
    assert await _work(account, again.json()["making"], job_try=3) == "not_made"
    now = (await client.get(f"{base}/message", headers=account.headers)).json()
    assert now["message"]["id"] == first
    assert (now["making"]["status"], now["making"]["problem"]) == (
        "failed",
        "We could not make this message. Try again.",
    )


async def test_the_newest_message_wins_whichever_is_made_first(
    client: httpx.AsyncClient, store: FakeS3, voice: _Voice
) -> None:
    account = await _account()
    base = f"/v1/campaigns/{await _campaign(account)}"
    made = []
    for words in ("The older words.", "The newer words."):
        typed = {"words": words, "voice_id": "engine:sarvam-v3-pavan"}
        asked = await client.post(f"{base}/message", json=typed, headers=account.headers)
        made.append(asked.json()["making"])
    for making in reversed(made):
        assert await _work(account, making) == "ready"
    now = (await client.get(f"{base}/message", headers=account.headers)).json()
    assert now["message"]["words"] == "The newer words."


async def _upload(
    client: httpx.AsyncClient, account: Account, base: str, sound: bytes
) -> httpx.Response:
    return await client.post(
        f"{base}/message/recording",
        files={"file": ("sound.wav", sound, "audio/wav")},
        data={"file_name": "new year holiday.mp3"},
        headers=account.headers,
    )


async def test_a_recording_is_listened_to_before_it_is_used(
    client: httpx.AsyncClient, store: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    base = f"/v1/campaigns/{campaign}"
    parts: list[int] = []

    async def hears(sound: bytes, _type: str) -> str:
        parts.append(len(sound))
        return WORDS if len(parts) == 1 else "Thank you."

    monkeypatch.setattr(campaign_messages, "transcribe", hears)
    # One sample short of dividing evenly, and still two parts of one length.
    asked = await _upload(client, account, base, _speech(40 - 1 / 16_000))
    assert asked.status_code == 202, asked.text
    making = asked.json()["making"]
    assert (making["source"], making["file_name"]) == ("recording", "new year holiday.mp3")
    assert await _work(account, making) == "ready"
    now = (await client.get(f"{base}/message", headers=account.headers)).json()["message"]
    assert (
        len(parts) == 2 and abs(parts[0] - parts[1]) < 100 and now["words"] == f"{WORDS} Thank you."
    )
    assert now["seconds"] == pytest.approx(40.6)
    assert [key.rsplit("/", 1)[1] for key in store.objects] == ["message.wav"], "the upload is gone"
    [heard] = await _all(
        account.tenant_id,
        "SELECT count(*) AS n FROM usage_events WHERE meta->>'feature' = 'campaign_message'",
    )
    assert heard.n == 2


async def test_an_upload_left_by_a_stopped_run_is_deleted_by_the_next(
    client: httpx.AsyncClient, store: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def hears(*_a: Any) -> str:
        return WORDS

    async def stopped(*_a: Any) -> None:
        raise asyncio.CancelledError

    monkeypatch.setattr(campaign_messages, "transcribe", hears)
    account = await _account()
    making = (
        await _upload(client, account, f"/v1/campaigns/{await _campaign(account)}", _speech(3))
    ).json()["making"]
    with monkeypatch.context() as patched:
        patched.setattr(campaign_messages, "delete_objects", stopped)
        with pytest.raises(asyncio.CancelledError):
            await _work(account, making)
    assert len(store.objects) == 2
    assert await _work(account, making, job_try=2) == "not_waited_for"
    assert [key.rsplit("/", 1)[1] for key in store.objects] == ["message.wav"]


async def test_a_recording_with_no_words_is_not_used(
    client: httpx.AsyncClient, store: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def hears(*_a: Any) -> str:
        return ""

    monkeypatch.setattr(campaign_messages, "transcribe", hears)
    account = await _account()
    base = f"/v1/campaigns/{await _campaign(account)}"
    for sound in (_speech(3), wav_file(16_000, bytes(64_000))):
        making = (await _upload(client, account, base, sound)).json()["making"]
        assert await _work(account, making) == "no_words"
    now = (await client.get(f"{base}/message", headers=account.headers)).json()
    assert now["message"] is None and "could not hear any words" in now["making"]["problem"]


async def test_a_recording_with_a_part_nobody_could_make_out_is_not_used(
    client: httpx.AsyncClient, store: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    heard = iter([WORDS, "", WORDS])

    async def hears(*_a: Any) -> str:
        return next(heard)

    monkeypatch.setattr(campaign_messages, "transcribe", hears)
    account = await _account()
    base = f"/v1/campaigns/{await _campaign(account)}"
    making = (await _upload(client, account, base, _speech(40))).json()["making"]
    assert await _work(account, making) == "part_unheard"
    now = (await client.get(f"{base}/message", headers=account.headers)).json()
    assert now["message"] is None and "part of this recording" in now["making"]["problem"]

    # Silence at the end is not somebody saying what we could not hear.
    quiet = wav_file(16_000, wav_parts(_speech(5))[1] + bytes(2 * 16_000 * 30))
    heard = iter([WORDS, ""])
    making = (await _upload(client, account, base, quiet)).json()["making"]
    assert await _work(account, making) == "ready"


async def test_what_is_refused_at_once(client: httpx.AsyncClient, store: FakeS3) -> None:
    account, other = await _account(), await _account()
    campaign = await _campaign(account)
    base = f"/v1/campaigns/{campaign}"
    refused = [
        await _upload(client, account, base, b"an mp3"),
        await _upload(client, account, base, _speech(61, 8000)),
        await client.post(
            f"{base}/message", json={"words": " ", "voice_id": "engine:x"}, headers=account.headers
        ),
        await client.post(
            f"{base}/message",
            json={"words": "a" * 1001, "voice_id": "engine:x"},
            headers=account.headers,
        ),
    ]
    assert [r.json()["type"].rsplit("/", 1)[1] for r in refused] == [
        "message_not_sound",
        "message_too_long",
        "message_empty",
        "message_too_long",
    ]
    assert store.objects == {}
    # Another business's campaign is not there to change.
    for answer in (
        await client.get(f"{base}/message", headers=other.headers),
        await client.put(f"{base}/plays", json={"plays_message": True}, headers=other.headers),
        await _upload(client, other, base, _speech(2)),
    ):
        assert answer.status_code == 404
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaigns SET archived_at = now(), archived_by_realm = 'client' "
                "WHERE id = :c"
            ),
            {"c": campaign},
        )
    closed = await client.put(
        f"{base}/plays", json={"plays_message": True}, headers=account.headers
    )
    assert closed.json()["type"].endswith("/campaign_message_closed")
    assert (await client.get(f"{base}/message", headers=account.headers)).json()[
        "can_change"
    ] is False


async def test_one_business_never_sees_anothers_message() -> None:
    account, other = await _account(), await _account()
    await _message(account.tenant_id, await _campaign(account))
    assert await _all(account.tenant_id, "SELECT 1 FROM campaign_messages")
    assert not await _all(other.tenant_id, "SELECT 1 FROM campaign_messages")


def test_the_route_for_a_played_call_is_a_carriers() -> None:
    assert any(getattr(r, "path", "").endswith("/plivo/play") for r in carrier_routes.router.routes)


# --- what the rest of the console makes of one ---------------------------------------------------


async def _played(
    account: Account, campaign: UUID, lasted: int, *, status: str = "completed"
) -> UUID:
    """A call of `campaign` that played its 24 second message."""
    call, message = uuid.uuid4(), await _message(account.tenant_id, campaign)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, campaign_id, engine_call_id, "
                "direction, status, to_e164, duration_s, played_s, played_message_id, "
                "started_at, ended_at, created_at, updated_at) VALUES (:id, :t, :a, :c, :e, "
                "'outbound', :s, '+919876500011', :d, 24.0, :m, now(), now(), now(), now())"
            ),
            {
                "id": call,
                "t": account.tenant_id,
                "a": account.agent_id,
                "c": campaign,
                "e": f"local:{call}",
                "s": status,
                "d": lasted,
                "m": message,
            },
        )
    return call


async def test_the_calls_pages_say_how_much_was_heard(monkeypatch: pytest.MonkeyPatch) -> None:
    from apps.api.crm import service as crm

    monkeypatch.setattr(crm, "presigned_url", lambda key, **_: f"https://s3.test/{key}")
    account = await _account()
    campaign = await _campaign(account)
    calls = {
        await _played(account, campaign, 23): True,
        await _played(account, campaign, 5): False,
        await _played(account, campaign, 0, status="no_answer"): None,
    }
    async with tenant_session(account.tenant_id) as session:
        listed = {c.id: c.played for c in await crm.list_calls(session)}
        pages = {call: await crm.get_call(session, call) for call in calls}
        found = await played_message.results(session, campaign)
        band = await crm.dashboard(session)
    assert found == played_message.PlayedResults(2, 1, 1, 14)
    for call, heard in calls.items():
        row, page = listed[call], pages[call].played
        assert row is not None and page is not None
        assert (row.seconds, row.heard_all, row.audio_url) == (24.0, heard, None)
        assert page.heard_all is heard and (page.audio_url or "").endswith("/message.wav")
    assert band.avg_duration_s_7d is None, "a message is not how long an agent talks"


async def test_the_healer_never_takes_a_short_one_for_a_broken_agent() -> None:
    from datetime import UTC, datetime, timedelta

    from apps.api.healer.health import calls_since

    account = await _account()
    campaign = await _campaign(account)
    for _ in range(3):
        await _played(account, campaign, 2)
    async with tenant_session(account.tenant_id) as session:
        since = datetime.now(UTC) - timedelta(hours=1)
        assert await calls_since(session, agent_id=account.agent_id, since=since) == (0, 0)


async def test_pip_reads_what_a_campaign_plays() -> None:
    from apps.api.copilot.console_reads import _campaign_detail
    from apps.api.copilot.tools import ToolContext

    account = await _account()
    campaign = await _campaign(account)
    await _message(account.tenant_id, campaign)
    async with tenant_session(account.tenant_id) as session:
        said = await _campaign_detail(
            session,
            ToolContext(tenant_id=account.tenant_id, role="owner"),
            {"campaign_id": str(campaign)},
        )
    assert WORDS in said and "24 seconds" in said and "Why it calls" not in said


def test_the_emails_say_who_heard_it() -> None:
    from apps.api.notifications import campaign_finished, campaign_round
    from apps.api.tenancy.caller_words import CallerWords

    result = {
        "tried": 240,
        "calls": 260,
        "people_answered": 109,
        "played": {"answered": 109, "heard_all": 88, "hung_up_early": 21, "average_s": 21},
    }
    heard = campaign_finished.heard(result)
    assert heard is not None
    assert campaign_finished.heard_title("Holiday", heard) == (
        "Holiday finished: 240 people called, 109 answered, 88 heard the whole message."
    )
    said = campaign_round.figures(result, again=30, tries=3)
    words = CallerWords.__new__(CallerWords)
    assert campaign_round.title("Holiday", said, words).endswith("88 heard the whole message.")
    assert campaign_round.tiles(said)[-1] == ("88", "heard it all")
    assert [label for label, _ in campaign_round.facts(said, words)] == [
        "Calls made",
        "To call again",
    ]


def test_an_end_is_worked_out_from_the_messages_length() -> None:
    from apps.api.campaigns.finish_shapes import HOLD_EDGES, CallShape

    shape = CallShape()
    for bin_ in (3, 12, 17):
        shape.add(hour=11, answered=True, bin_=bin_, calls=10)
    shape.add(hour=11, answered=False, bin_=6, calls=5)
    shape.all_held_for(39.0)
    assert shape.held[1][HOLD_EDGES.index(40)] == 30 == sum(shape.held[1])
    assert shape.held[0][6] == 5 and shape.calls == 35
