"""Plivo's count of the Koyal characters it billed beside ours, and a voice Plivo made for us."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from apps.api.agents.hosted_voices import (
    add_hosted_voice,
    hosted_voice_id,
    list_hosted_voices,
    offered_hosted_voices,
    read_hosted_voice,
    record_clone_consent,
    rung_of_source,
    set_display_label,
    set_hosted_curation,
    set_person_clone,
)
from apps.api.agents.voice_curation import VoiceUsage
from apps.api.billing import koyal_usage
from apps.api.billing.models import KoyalUsageReading
from apps.api.billing.plans import IST
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine import koyal_voices, on_engine
from apps.api.engine.koyal_voices import AccountUsage
from apps.api.ops.hosted_voice_routes import HostedVoiceOut
from apps.workers import koyal_upkeep, pipeline
from arq import Retry
from sqlalchemy import select, text
from tests.call_fixtures import operator
from tests.gnani_calls_test import _a_report
from tests.hosted_voice_fakes import CatalogueRows
from tests.koyal_voices_test import (
    ACCOUNT,
    FakePlivo,
    _sync,
    account,
    listed,
    plivo,
    rows,
    switched_on,
)
from tests.own_key_engine_money_test import _call_on, _snapshot
from tests.spend_attribution_test import _client, _make_admin
from whyb_shared.voice_session import CallSpend

#: Fixtures of another file, used here by name.
__all__ = ["account", "plivo", "rows", "switched_on"]

pytestmark = pytest.mark.rls


class Totals:
    """What `TTS/Usage/` answers, moved by hand."""

    def __init__(self) -> None:
        self.live = self.http = 0
        self.fails: ProblemError | None = None

    async def __call__(self) -> AccountUsage:
        if self.fails is not None:
            raise self.fails
        return AccountUsage(1, self.live, 1, self.http)


@pytest.fixture
async def totals(account: None, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Totals]:
    async def clear() -> None:
        async with untenanted_session() as session:
            await session.execute(text("DELETE FROM koyal_usage_readings"))
        await get_redis().delete(koyal_voices.SPOKEN_HERE_KEY)

    found = Totals()
    monkeypatch.setattr(koyal_voices, "usage", found)
    await clear()
    yield found
    await clear()


async def _morning(monkeypatch: pytest.MonkeyPatch, now: datetime) -> str:
    class Clock(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> Clock:
            return cls.fromtimestamp(now.timestamp(), tz)

    monkeypatch.setattr(koyal_upkeep, "datetime", Clock)
    return await koyal_upkeep.compare_koyal_usage({"job_try": 1})


async def _latest() -> KoyalUsageReading:
    async with untenanted_session() as session:
        row = await session.scalar(
            select(KoyalUsageReading).order_by(KoyalUsageReading.day.desc()).limit(1)
        )
    assert row is not None
    return row


async def _koyal_call(characters: int) -> tuple[uuid.UUID, uuid.UUID]:
    from apps.api.engine.own_stack import ran_on
    from apps.api.engine.pipecat import _voices_apart

    tenant_id, call_id, ref = await _call_on("pipecat", "studio")
    report = _a_report(spend=CallSpend(spoken_characters=characters, stand_in_characters=70))
    apart = _voices_apart({"spokenBy": "plivo", "spokenModel": "koyal-v1"}, report)
    snapshot = _snapshot("pipecat", ref, call_id, 65).model_copy(
        update={
            "billing": ran_on("plivo"),
            "tts_characters": characters,
            "backup_usage": apart,
        }
    )
    await pipeline._meter(tenant_id, call_id, snapshot)
    return tenant_id, call_id


async def test_a_day_is_the_difference_of_two_readings(
    totals: Totals, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime.now(UTC)
    yesterday = now - timedelta(days=1)
    totals.live, totals.http = 5_000, 1_000
    assert await _morning(monkeypatch, yesterday) == "first"
    assert await _morning(monkeypatch, yesterday) == "first", "once a day, asked again or not"

    tenant_id, call_id = await _koyal_call(6_000)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, meta, "
                "occurred_at, created_at) SELECT gen_random_uuid(), tenant_id, call_id, 'other', "
                '2, \'{"kind": "late_report", "unit": "kchars", '
                '"paid_for": "voice:plivo:koyal-v1"}\'::jsonb, occurred_at, now() '
                "FROM usage_events WHERE call_id = :c LIMIT 1"
            ),
            {"c": call_id},
        )
    await koyal_voices._count(500)
    later = now + timedelta(minutes=1)
    ours = await koyal_usage.recorded(yesterday, later) + 500
    assert await koyal_usage.recorded(now - timedelta(minutes=1), later) >= 8_000
    totals.live += ours - 400
    totals.http += 500
    assert await _morning(monkeypatch, later) == "within"
    row = await _latest()
    assert (row.outcome, row.billed, row.ours, row.apart) == ("compared", ours + 100, ours, False)
    assert row.account not in ACCOUNT and ACCOUNT not in row.account

    totals.live += 50_000
    with alert_scope() as raised:
        assert await _morning(monkeypatch, now + timedelta(days=1)) == "apart"
    assert raised == ["koyal_usage_variance"]
    totals.live = 10
    assert await _morning(monkeypatch, now + timedelta(days=2)) == "restarted"
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", "SAanother")
    totals.live = 90_000
    assert await _morning(monkeypatch, now + timedelta(days=3)) == "first"

    day = (now + timedelta(days=3)).astimezone(IST).date()
    async with untenanted_session() as session:
        found = await koyal_usage.readings_between(session, day - timedelta(days=2), day)
    assert [r.outcome for r in found] == ["restarted", "compared"]
    keep = timedelta(days=koyal_usage.KEPT_DAYS + 3)
    await _morning(monkeypatch, now + keep)
    async with untenanted_session() as session:
        left = await koyal_usage.readings_between(session, date(2000, 1, 1), date(2100, 1, 1))
    assert len(left) == 2, "what is older than it is kept is gone"


def test_a_small_gap_is_nobodys_and_a_large_one_is_a_share_of_the_larger() -> None:
    assert koyal_usage.gap_pct(0, 0) == 0 and koyal_usage.gap_pct(0, 9) == 100
    assert koyal_usage.gap_pct(75, 100) == Decimal("25.0") == koyal_usage.gap_pct(100, 75)
    assert not koyal_usage._too_far(koyal_usage.WORTH_TELLING - 1, 0)
    assert koyal_usage._too_far(koyal_usage.WORTH_TELLING, 0)
    assert not koyal_usage._too_far(100_000, 90_000) and koyal_usage._too_far(100_000, 89_000)


async def test_a_morning_plivo_does_not_answer_is_tried_again_and_then_is_a_failed_job(
    totals: Totals,
) -> None:
    totals.fails = ProblemError(kind="dependency", code="x", title="x", detail="x")
    with pytest.raises(Retry):
        await koyal_upkeep.compare_koyal_usage({"job_try": 1})
    with pytest.raises(ProblemError):
        await koyal_upkeep.compare_koyal_usage({"job_try": 99})


@pytest.mark.parametrize(
    "routes",
    [None, {"live": {}}, {"live": {"requests": True, "characters": 1}}, {"live": {"requests": -1}}],
)
async def test_a_count_without_its_figures_is_not_read_as_nothing(
    account: None, monkeypatch: pytest.MonkeyPatch, routes: Any
) -> None:
    async def ask(*_a: Any, **_kw: Any) -> dict[str, Any]:
        return {"routes": routes}

    monkeypatch.setattr(koyal_voices, "ask", ask)
    with pytest.raises(ProblemError):
        await koyal_voices.usage()


async def test_the_usage_page_as_plivo_gives_it(
    account: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    figures = {"requests": 3, "characters": 4, "tokens": 5, "audio_seconds": 1.5, "spoken_chars": 4}

    async def ask(method: str, route: str) -> dict[str, Any]:
        assert (method, route) == ("GET", "/v1/Account/{auth_id}/TTS/Usage/")
        return {"auth_id": ACCOUNT, "routes": {"live": figures, "http": figures}}

    monkeypatch.setattr(koyal_voices, "ask", ask)
    assert await koyal_voices.usage() == AccountUsage(3, 4, 3, 4)


async def test_the_spend_page_lists_the_months_readings(
    totals: Totals, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.api.billing import spend_routes

    monkeypatch.setattr(spend_routes, "FLEET_BUDGET_S", 0.0)
    monkeypatch.setattr(koyal_usage, "recorded", _nothing)
    first = datetime(2026, 9, 10, tzinfo=UTC)
    await _morning(monkeypatch, first)
    totals.live = 9_000
    await _morning(monkeypatch, first + timedelta(days=1))
    totals.live = 0
    await _morning(monkeypatch, first + timedelta(days=2))
    token = await _make_admin()
    async with _client() as http:
        headers = {"Authorization": f"Bearer {token}"}
        september = await http.get("/v1/admin/spend?month=2026-09", headers=headers)
        august = await http.get("/v1/admin/spend?month=2026-08", headers=headers)
    assert august.json()["koyal_usage"] == []
    empty = {"billed": None, "ours": None, "gap_pct": None, "apart": False}
    assert september.json()["koyal_usage"] == [
        {"day": "2026-09-12", **empty, "restarted": True},
        {
            "day": "2026-09-11",
            "billed": 9000,
            "ours": 0,
            "gap_pct": "100.0",
            "apart": True,
            "restarted": False,
        },
        {"day": "2026-09-10", **empty, "restarted": False},
    ]


async def _nothing(*_a: Any) -> int:
    return 0


# --- a voice made for us -----------------------------------------------------------------------


async def test_a_voice_made_for_us_appears_by_itself_and_waits_for_the_speakers_consent(
    plivo: FakePlivo, switched_on: None, rows: CatalogueRows
) -> None:
    """The whole way of a cloned Koyal voice, from Plivo listing it to a client choosing it."""
    made = f"own{uuid.uuid4().hex[:8]}"
    voice_id = hosted_voice_id("engine", f"koyal-te-m-{made}")
    await _sync(rows)
    plivo.voices = [*plivo.voices, listed(made, "Ravi Kumar", "male", "te", is_owner=True)]
    await _sync(rows)

    async def offered() -> bool:
        with on_engine("pipecat"):
            async with untenanted_session() as session:
                found = await offered_hosted_voices(session, tenant_id=None)
        return voice_id in {row.voice_id for row in found}

    async def refused(act: Any) -> str:
        with pytest.raises(ProblemError) as stopped:
            async with admin_session() as session:
                await act(session)
        return stopped.value.code

    def on(session: Any) -> Any:
        return set_hosted_curation(session, voice_id=voice_id, state="enabled")

    with on_engine("pipecat"):
        async with admin_session() as session:
            row = await read_hosted_voice(session, voice_id)
            assert row.person_clone and not row.added and row.state == "disabled"
            await add_hosted_voice(session, voice_id=voice_id)
        assert await refused(on) == "voice_clone_consent_missing" and not await offered()
        # Taking the mark off is no way round it.
        code = await refused(lambda s: set_person_clone(s, voice_id=voice_id, person_clone=False))
        assert code == "voice_clone_is_ours"

        async with admin_session() as session:
            await record_clone_consent(
                session,
                voice_id=voice_id,
                speaker_name="Ravi Kumar",
                statement="I agree.",
                given_on=date(2027, 1, 5),
                recorded_by=await operator(),
                document_key=None,
            )
        assert await refused(on) == "voice_clone_name_missing", "and never under the speaker's name"
        async with admin_session() as session:
            await set_display_label(session, voice_id=voice_id, display_label="Aditya")
            await on(session)
        assert await offered()
        async with untenanted_session() as session:
            [held] = [
                r for r in await list_hosted_voices(session, scope="all") if r.voice_id == voice_id
            ]
        assert held.label == "Aditya" and rung_of_source("pipecat", held.source) == "clear"

    # The hourly read keeps what was recorded.
    await _sync(rows)
    assert await offered()


async def test_only_a_voice_of_our_own_account_is_marked_by_itself(
    plivo: FakePlivo, switched_on: None, rows: CatalogueRows
) -> None:
    await _sync(rows)
    with on_engine("pipecat"):
        async with untenanted_session() as session:
            found = await list_hosted_voices(session, scope="all")
    koyal = [row for row in found if row.provider == "plivo" and row.withdrawn_at is None]
    assert koyal and all(row.person_clone == row.is_custom for row in koyal)
    shown = {}
    for row in koyal:
        out = HostedVoiceOut.of(row, engine="pipecat", used_by=VoiceUsage())
        shown[row.voice_id] = out.person_clone_fixed
    assert shown == {row.voice_id: row.is_custom for row in koyal}


async def test_a_voice_made_for_us_that_we_cannot_use_is_said_in_the_log(
    plivo: FakePlivo, account: None, caplog: pytest.LogCaptureFixture
) -> None:
    plivo.voices = [listed("ownBad", "Ours", "", "te", is_owner=True)]
    assert await koyal_voices.list_koyal_voices() == []
    assert "koyal_owned_voice_unusable" in [record.message for record in caplog.records]
