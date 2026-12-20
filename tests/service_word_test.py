"""What each outside service tells us or lets us read (`ops/service_told`, `ops/balance_reading`,
D-1168), against answers built from the companies' own pages. Nothing here reaches a company."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import AsyncIterator, Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from apps.api.core import provider_health
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.main import app
from apps.api.notifications import svix
from apps.api.ops import balance_reading, balance_watch, service_changes, service_hook_routes
from apps.api.ops.balance_models import OutsideServiceEntry, OutsideServiceState
from apps.api.ops.balance_reading import Left, Spent
from apps.api.ops.balance_registry import services
from apps.api.ops.balance_watch import is_due, work_out
from apps.api.ops.service_told import Told, from_cloudflare, from_pipecat, still_holds
from apps.api.reliability import service_refusals
from apps.api.whatsapp import graph
from apps.workers import balances
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

NOW = datetime(2026, 12, 20, 11, 0, tzinfo=UTC)
WEBHOOK_SECRET = "whsec_" + "c2VjcmV0LWZvci10ZXN0cy1vbmx5"
CLOUDFLARE_SECRET = "a-secret-of-our-own"


@pytest.fixture(autouse=True)
async def _clean(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    async def clean() -> None:
        async with untenanted_session() as session:
            for table in ("warnings", "states", "entries"):
                await session.execute(text(f"DELETE FROM outside_service_{table}"))
        await get_redis().delete(
            service_refusals.REFUSING_KEY,
            service_refusals.ANSWERED_KEY,
            service_refusals.SILENT_KEY,
            service_refusals.DOUBTED_KEY,
        )

    await clean()
    monkeypatch.setattr(service_changes, "alert", lambda *_a, **_k: None)
    monkeypatch.setattr(get_settings(), "pipecat_cloud_webhook_secret", WEBHOOK_SECRET)
    monkeypatch.setattr(get_settings(), "cloudflare_webhook_secret", CLOUDFLARE_SECRET)
    yield
    await clean()


@pytest.fixture
def cloud(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """Pipecat Cloud as it answers about our agent: running, unless the test says otherwise."""
    says = SimpleNamespace(left=Left("read", says="Running", as_of=datetime.now(UTC)))

    async def read(_now: datetime) -> Left:
        if isinstance(says.left, Exception):
            raise says.left
        return says.left

    monkeypatch.setitem(balance_reading._READ, "pipecat_cloud", read)
    monkeypatch.setattr(get_settings(), "pipecat_cloud_private_key", "pk_test")
    return says


async def _told() -> list[tuple[str, str]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT from_state, to_state FROM outside_service_warnings ORDER BY created_at, id"
            )
        )
        return [(row[0], row[1]) for row in rows.all()]


async def _state(key: str) -> OutsideServiceState:
    async with untenanted_session() as session:
        row = await session.get(OutsideServiceState, key)
        assert row is not None
        session.expunge(row)
        return row


# --- what a message means -----------------------------------------------------------------------


def _event(kind: str, at: datetime | str = NOW, **data: Any) -> dict[str, Any]:
    stamp = at if isinstance(at, str) else at.isoformat().replace("+00:00", "Z")
    return {"event_type": kind, "org": "whyb", "created_at": stamp, "data": data}


@pytest.mark.parametrize(
    ("event", "state"),
    [
        (_event("spend.threshold_reached", percent=80, limit_cents=10000), "low"),
        (_event("spend.threshold_reached", percent=90, limit_cents=10000), "very_low"),
        (_event("spend.limit_reached", current_spend_cents=10000), "out"),
        (_event("service.suspended", reason="trial_exhausted"), "out"),
        (_event("service.resumed"), "better"),
        (_event("spend.limit_cleared", previous_limit_cents=10000), "better"),
        (_event("spend.threshold_reached"), None),
        (_event("spend.limit_reached", at="yesterday"), None),
        (_event("build.succeeded"), None),
        ({"event_type": "spend.limit_reached"}, None),
        ({}, None),
    ],
)
def test_pipecats_events(event: dict[str, Any], state: str | None) -> None:
    told = from_pipecat(event)
    assert (told and told.state) == state


def test_cloudflares_messages() -> None:
    usage = {"alert_type": "billing_usage_alert", "ts": 1797678000, "text": "R2 storage"}
    told = from_cloudflare(usage)
    assert told is not None and (told.service, told.state) == ("cloudflare", "low")
    over = from_cloudflare({**usage, "alert_event": "ALERT_STATE_EVENT_END"})
    assert over is not None and over.state == "better"
    assert from_cloudflare({"text": "Hello World!"}) is None, "its own test message"
    assert from_cloudflare({"alert_type": "http_alert_origin_error", "ts": 1797678000}) is None


def test_how_long_word_of_trouble_lasts() -> None:
    out = Told("pipecat_cloud", "out", NOW.isoformat(), "")
    low = Told("pipecat_cloud", "low", NOW.isoformat(), "")

    def holds(told: Told, after: timedelta, **seen: datetime | None) -> bool:
        return still_holds(
            told, now=NOW + after, worked=seen.get("worked"), typed=seen.get("typed")
        )

    hour, month = timedelta(hours=1), timedelta(days=13)
    assert holds(out, hour) and holds(out, hour, worked=NOW - hour)
    assert not holds(out, hour, worked=NOW + hour / 2), "it ran a call since"
    assert holds(low, hour, worked=NOW + hour / 2), "which says nothing of how much is left"
    assert not holds(low, hour, typed=NOW + hour / 2)
    assert not holds(out, month), "the limit starts again each month"


# --- from a message to one warning ---------------------------------------------------------------


async def _send(kind: str, at: datetime, **data: Any) -> str:
    told = from_pipecat(_event(kind, at, **data))
    assert told is not None
    return await balances.take_service_word({}, {"told": told.kept()})


async def test_the_same_word_twice_is_one_warning(cloud: SimpleNamespace) -> None:
    at = datetime.now(UTC)
    for _ in range(2):
        assert await _send("spend.threshold_reached", at, percent=80) == "low"
    assert await _told() == [("not_known", "low")]
    held = await _state("pipecat_cloud")
    assert held.left_text == "80% of its spend limit is used"
    assert (held.known or {})["known_by"] == "told"


async def test_late_word_of_less_trouble_undoes_nothing(cloud: SimpleNamespace) -> None:
    at = datetime.now(UTC)
    assert await _send("spend.limit_reached", at) == "out"
    assert await _send("spend.threshold_reached", at - timedelta(hours=1), percent=80) == "out"
    assert await _send("service.resumed", at - timedelta(minutes=5)) == "out"
    assert await _told() == [("not_known", "out")]


async def test_word_that_it_is_over_counts_once_a_reading_bears_it_out(
    cloud: SimpleNamespace,
) -> None:
    at = datetime.now(UTC)
    await _send("service.suspended", at, reason="account_suspended")
    cloud.left = Left(as_of=at)
    assert await _send("service.resumed", at + timedelta(seconds=1)) == "not_known"
    cloud.left = Left("read", says="Running", as_of=at)
    assert await work_out(services()["pipecat_cloud"]) == "fine"


async def test_a_call_that_ran_there_afterwards_ends_the_warning(cloud: SimpleNamespace) -> None:
    await _send("spend.limit_reached", datetime.now(UTC) - timedelta(minutes=5))
    await service_refusals.note_worked("pipecat_cloud")
    assert await work_out(services()["pipecat_cloud"]) == "fine"
    assert await _told() == [("not_known", "out"), ("out", "fine")]


# --- the receivers ------------------------------------------------------------------------------


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any]]:
    held: list[tuple[str, Any]] = []

    async def enqueue(job: str, *args: Any, **_kw: Any) -> str:
        held.append((job, args[0]))
        return "id"

    monkeypatch.setattr(service_hook_routes, "enqueue", enqueue)
    monkeypatch.setattr(service_hook_routes, "alert", lambda *_a, **_k: None)
    return held


async def _post(path: str, body: bytes, headers: dict[str, str]) -> httpx.Response:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        return await client.post(f"/hooks/v1/{path}", content=body, headers=headers)


def _signed(body: bytes, *, event_id: str | None = None, at: int | None = None) -> dict[str, str]:
    event_id, at = event_id or f"msg_{uuid.uuid4().hex}", at or int(time.time())
    return {
        "svix-id": event_id,
        "svix-timestamp": str(at),
        "svix-signature": svix.sign(
            secret=WEBHOOK_SECRET, msg_id=event_id, timestamp=at, body=body
        ),
    }


async def test_pipecats_word_is_proved_queued_once_and_answered(
    queued: list[tuple[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    body = json.dumps(_event("spend.limit_reached", datetime.now(UTC))).encode()
    headers = _signed(body)
    first = await _post("pipecat-cloud", body, headers)
    again = await _post("pipecat-cloud", body, headers)
    assert first.json() == {"accepted": True, "duplicate": False}, first.text
    assert again.json() == {"accepted": True, "duplicate": True}
    assert [job for job, _ in queued] == ["take_service_word"]
    assert queued[0][1]["told"]["state"] == "out"

    assert (await _post("pipecat-cloud", body + b" ", headers)).status_code == 401
    old = _signed(body, at=int(time.time()) - 3600)
    assert (await _post("pipecat-cloud", body, old)).status_code == 401
    assert (await _post("pipecat-cloud", body, {})).status_code in (401, 403)
    monkeypatch.setattr(get_settings(), "pipecat_cloud_webhook_secret", None)
    assert (await _post("pipecat-cloud", body, _signed(body))).status_code == 503
    assert len(queued) == 1


async def test_cloudflares_word_is_proved_by_our_secret(queued: list[tuple[str, Any]]) -> None:
    usage = {"alert_type": "billing_usage_alert", "ts": int(time.time()), "n": uuid.uuid4().hex}
    body = json.dumps(usage).encode()
    right = {"cf-webhook-auth": CLOUDFLARE_SECRET}
    assert (await _post("cloudflare", body, {"cf-webhook-auth": "wrong"})).status_code == 401
    assert (await _post("cloudflare", body, right)).json()["accepted"] is True
    assert (await _post("cloudflare", body, right)).json()["duplicate"] is True
    hello = await _post("cloudflare", b'{"text": "Hello World!"}', right)
    assert hello.status_code == 200 and hello.json()["accepted"] is False
    assert (await _post("cloudflare", b"not json", right)).status_code == 422
    assert len(queued) == 1


async def test_a_queue_that_is_down_has_the_sender_try_again(
    queued: list[tuple[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def down(*_a: Any, **_k: Any) -> str:
        raise ConnectionError

    body = json.dumps(_event("spend.limit_reached", datetime.now(UTC))).encode()
    headers = _signed(body)
    with monkeypatch.context() as patch:
        patch.setattr(service_hook_routes, "enqueue", down)
        assert (await _post("pipecat-cloud", body, headers)).status_code == 503
    assert (await _post("pipecat-cloud", body, headers)).json()["duplicate"] is False
    assert len(queued) == 1


# --- what we read -------------------------------------------------------------------------------

type Answer = Callable[[str], httpx.Response]


@pytest.fixture
def web(monkeypatch: pytest.MonkeyPatch) -> Callable[[Answer], list[str]]:
    """Every reading goes to this stand-in."""

    def install(answer: Answer) -> list[str]:
        asked: list[str] = []

        async def get(url: str, headers: dict[str, str] | None = None) -> httpx.Response:
            asked.append(url)
            found = answer(url)
            found.request = httpx.Request("GET", url)
            return found

        monkeypatch.setattr(balance_reading, "_get", get)
        return asked

    return install


def _subscription(name: str, **more: Any) -> dict[str, Any]:
    return {
        "id": "Azz36nUfKX1S1MSF",
        "name": name,
        "status": "active",
        "is_auto_renewed": True,
        "next_billing_at": "2027-01-03T11:54:22Z",
        "expires_at": None,
        **more,
    }


@pytest.mark.parametrize(
    ("rows", "state", "said"),
    [
        ([_subscription("KVM 2")], "fine", "KVM 2 renews by itself on 3 Jan 2027"),
        (
            [
                _subscription("KVM 2"),
                _subscription("Mail", is_auto_renewed=False, expires_at="2026-12-24T00:00:00Z"),
            ],
            "low",
            "Mail ends on 24 Dec 2026",
        ),
        (
            [_subscription("KVM 2", next_billing_at="2026-12-18T00:00:00Z")],
            "out",
            "KVM 2 was to renew on 18 Dec 2026 and has not",
        ),
        ([_subscription("Old", status="cancelled", expires_at="2026-01-01")], "not_known", None),
        ([_subscription("KVM 2", next_billing_at="soon")], "not_known", None),
        ([], "not_known", None),
    ],
)
async def test_the_servers_subscription(
    web: Callable[[Answer], list[str]],
    monkeypatch: pytest.MonkeyPatch,
    rows: list[Any],
    state: str,
    said: str | None,
) -> None:
    monkeypatch.setattr(get_settings(), "hostinger_api_token", "token")
    web(lambda _url: httpx.Response(200, json=rows))
    server = services()["server"]
    left = await balance_reading.what_is_left(server, [], now=NOW)
    judged = balance_reading.judge(
        server, left, balance_reading.levels_for(server, None), before="not_known", now=NOW
    )
    assert (judged.state, judged.left_text) == (state, said)


@pytest.mark.parametrize("status", [401, 429, 500])
async def test_a_reading_that_is_refused_is_a_reading_that_failed(
    web: Callable[[Answer], list[str]], monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    monkeypatch.setattr(get_settings(), "hostinger_api_token", "token")
    web(lambda _url: httpx.Response(status, json={"message": "no"}))
    left = await balance_reading.what_is_left(services()["server"], [], now=NOW)
    assert left.failed and left.known_by == "nothing"


async def test_figures_that_cannot_be_read_again_are_kept_for_a_day_with_their_age(
    web: Callable[[Answer], list[str]], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "hostinger_api_token", "token")
    server, hour = services()["server"], timedelta(hours=1)
    web(lambda _url: httpx.Response(200, json=[_subscription("KVM 2")]))
    assert await work_out(server, now=NOW) == "fine"

    def slow(_url: str) -> httpx.Response:
        raise httpx.ReadTimeout("slow")

    web(slow)
    assert await work_out(server, now=NOW + 3 * hour) == "fine"
    assert await work_out(server, now=NOW + 5 * hour) == "fine"
    held = await _state("server")
    assert held.as_of == NOW
    assert (held.known or {})["read_failed_at"] == (NOW + 3 * hour).isoformat(), "since the first"
    assert await work_out(server, now=NOW + 25 * hour) == "not_known", "never fine on old word"
    web(lambda _url: httpx.Response(200, json=[_subscription("KVM 2")]))
    assert await work_out(server, now=NOW + 26 * hour) == "fine"
    assert (await _state("server")).known["read_failed_at"] is None  # type: ignore[index]


def _plan(limit: str) -> OutsideServiceEntry:
    return OutsideServiceEntry(
        service_key="cartesia",
        kind="allowance",
        allowed=Decimal(limit),
        used=Decimal(0),
        on_date=date(2027, 1, 5),
        at=NOW - timedelta(days=3),
        created_at=NOW - timedelta(days=3),
    )


async def test_cartesias_own_count_stands_before_ours(
    web: Callable[[Answer], list[str]], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def spent(_since: datetime, _until: datetime) -> Spent:
        return Spent(cartesia_chars=Decimal(700))

    monkeypatch.setattr(balance_reading, "spent", spent)
    cartesia = services()["cartesia"]
    ours = await balance_reading.what_is_left(cartesia, [_plan("100000")], now=NOW)
    assert ours.known_by == "estimate" and ours.allowance is not None
    assert ours.allowance.used == 700

    monkeypatch.setattr(get_settings(), "cartesia_admin_api_key", "sk_car_admin_test")
    buckets = [{"credits": 1200}, {"credits": 980}]
    asked = web(lambda _url: httpx.Response(200, json={"data": buckets}))
    theirs = await balance_reading.what_is_left(cartesia, [_plan("100000")], now=NOW)
    assert theirs.known_by == "read" and theirs.allowance is not None
    assert theirs.allowance.used == 2180
    assert "start_ts=2026-12-05T00:00:00Z" in asked[0], "since the plan was last filled"

    for odd in (
        httpx.Response(401, json={"error_code": "unauthorized"}),
        httpx.Response(200, json={"data": [{"credits": None}]}),
        httpx.Response(200, json=[]),
    ):
        web(lambda _url, odd=odd: odd)  # type: ignore[misc]
        back = await balance_reading.what_is_left(cartesia, [_plan("100000")], now=NOW)
        assert back.known_by == "estimate", "our own count stands in"


@pytest.mark.parametrize(
    ("health", "ends", "state", "said"),
    [
        ("AVAILABLE", None, "fine", "Able to send"),
        ("LIMITED", None, "fine", "Able to send"),
        ("BLOCKED", None, "out", "Meta does not let it send"),
        ("AVAILABLE", NOW + timedelta(days=5), "low", "Its token stops on 25 Dec 2026"),
        ("", None, "not_known", None),
    ],
)
async def test_whether_meta_lets_our_number_send(
    monkeypatch: pytest.MonkeyPatch,
    health: str,
    ends: datetime | None,
    state: str,
    said: str | None,
) -> None:
    for name in (
        "whatsapp_cloud_access_token",
        "whatsapp_cloud_phone_number_id",
        "meta_app_id",
        "meta_app_secret",
    ):
        monkeypatch.setattr(get_settings(), name, "1234567")

    async def call(step: str, *_a: Any, **_k: Any) -> Any:
        if step == "health_read":
            return {"health_status": {"can_send_message": health}} if health else {"id": "1"}
        stamp = int(ends.timestamp()) if ends else 0
        return {"data": {"is_valid": True, "expires_at": stamp}}

    monkeypatch.setattr(graph, "_call", call)
    whatsapp = services()["whatsapp"]
    left = await balance_reading.what_is_left(whatsapp, [], now=NOW)
    judged = balance_reading.judge(
        whatsapp, left, balance_reading.levels_for(whatsapp, None), before="not_known", now=NOW
    )
    assert (judged.state, judged.left_text) == (state, said)


# --- how often, and when nobody answers ----------------------------------------------------------


def test_one_in_trouble_is_looked_at_closely_and_the_rest_rarely() -> None:
    def due(key: str, state: str, minutes: int, **known: Any) -> bool:
        held = OutsideServiceState(
            service_key=key, state=state, known=known, updated_at=NOW - timedelta(minutes=minutes)
        )
        return is_due(services()[key], held, NOW)

    assert is_due(services()["gemini"], None, NOW)
    assert not due("gemini", "fine", 30) and due("gemini", "fine", 60)
    assert due("gemini", "low", 10) and due("gemini", "out", 10)
    assert not due("server", "fine", 120) and due("server", "fine", 360)
    assert due("server", "fine", 10, read_failed_at=NOW.isoformat())


async def test_a_day_without_an_answer_from_one_calls_need_is_an_alarm(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    raised: list[str] = []
    monkeypatch.setattr(balances, "alert", lambda _s, code, **kw: raised.append(kw["service"]))
    monkeypatch.setattr(balances, "resolve_alert", lambda *_a, **_k: None)
    monkeypatch.setattr(balances, "needed_now", lambda: frozenset({"gemini", "sarvam"}))
    now = datetime.now(UTC)
    await service_refusals.note_silent("gemini")
    await balances._alarm_on_silence(now + timedelta(hours=23))
    assert raised == []
    await service_refusals.note_silent("gemini")
    await balances._alarm_on_silence(now + timedelta(hours=25))
    assert raised == ["gemini"]
    await service_refusals.note_worked("gemini")
    await balances._alarm_on_silence(now + timedelta(hours=25))
    assert raised == ["gemini"]


# --- refusals anywhere --------------------------------------------------------------------------


async def test_a_refusal_over_credit_in_any_leg_has_the_account_looked_at(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    doubted: list[str] = []

    async def doubt(service: str) -> None:
        doubted.append(service)

    monkeypatch.setattr(service_refusals, "doubt", doubt)

    def refusal(status: int, said: str) -> httpx.HTTPStatusError:
        request = httpx.Request("POST", "https://provider.test")
        response = httpx.Response(status, text=said, request=request)
        return httpx.HTTPStatusError("no", request=request, response=response)

    await provider_health.note_failure("copilot", "google", refusal(402, ""))
    await provider_health.note_failure(
        "script", "google", refusal(429, "Quota exceeded per minute")
    )
    await provider_health.note_failure("extraction", "sarvam", refusal(402, "{}"))
    await provider_health.note_failure("standby", "azure", refusal(402, "{}"))
    assert doubted == ["gemini", "sarvam"]


async def test_an_email_refused_on_a_thread_is_looked_at_within_the_minute(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    looked: list[str] = []

    async def work(service: Any, **_kw: Any) -> str:
        looked.append(service.key)
        return "low"

    monkeypatch.setattr(balances, "work_out", work)
    service_refusals.doubt_from_a_thread("resend")
    await balances.watch_refusals({})
    await balances.watch_refusals({})
    assert looked == ["resend"]
    assert timedelta(days=1) == balance_watch.FIGURE_LASTS
