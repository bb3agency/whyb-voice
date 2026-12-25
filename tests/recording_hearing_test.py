"""One recorded call heard again by Plivo and read beside its transcript (D-1175): who may, what is
sent, both ways the words come back, the callback's address, the money, and how it is forgotten.

No request leaves: Plivo is a mock transport that answers as its pages say."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import httpx
import pytest
from apps.api.agents.languages import BUILT_LANGUAGES
from apps.api.compliance.tenant_erasure import request_tenant_erasure
from apps.api.core.errors import ProblemError
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.core.settings import get_settings
from apps.api.crm import call_hearing, hearing_hook_routes
from apps.api.crm.hearing_compare import Line, compare
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import mayna_recordings as mayna
from apps.api.engine.clear_companies import KOYAL
from apps.api.main import app
from apps.api.reliability import heard_address as addresses
from apps.workers import recording_hearings as jobs
from apps.workers.retention import (
    execute_deletion_request,
    execute_tenant_erasure,
    sweep_tenants,
)
from apps.workers.storage import StorageUnavailableError, recording_size
from arq import Retry
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.conftest import FakeS3
from tests.erasure_fixtures import _request, _tenant_with_a_call
from tests.first_run_test import _owner
from tests.impersonation_grant_test import _make_admin, view_as_headers
from whyb_shared import mayna_hearing

pytestmark = pytest.mark.rls

ACCOUNT, TOKEN = "SAtestspeech", "speech-token"
PRICE = Decimal("0.177")
KEY = "recordings/heard-again.wav"
STORED_AT = "https://store.example.com/get_object?signed=1"
WORDS = [(0, 0.4, 2.0, "నా పేరు రవి."), (1, 2.5, 4.0, "నమస్కారం రవి గారు")]
Reply = httpx.Response | Exception


def transcription(ref: str, words: list[tuple[int, float, float, str]] = WORDS) -> dict[str, Any]:
    """An answer as `api/batch` documents it, for a stereo file."""
    return {
        "api_id": f"{ref}.{uuid.uuid4().hex[:16]}",
        "request_id": "r",
        "duration": 60.2,
        "language": "te",
        "channels": [
            {"transcript": " ".join(w[3] for w in words if w[0] == side)} for side in (0, 1)
        ],
        "utterances": [
            {"channel": c, "start": s, "end": e, "transcript": t, "confidence": 0.9}
            for c, s, e, t in words
        ],
        "message": "transcribed",
    }


def refused(code: str, status: int, **headers: str) -> httpx.Response:
    return httpx.Response(status, json={"error": "no", "code": code, "number": 1}, headers=headers)


class FakePlivo:
    """Plivo's batch hearing over HTTP. `replies` are used in turn before the usual answer."""

    def __init__(self) -> None:
        self.asked: list[httpx.Request] = []
        self.replies: list[Reply] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request)
        if self.replies:
            reply = self.replies.pop(0)
            if isinstance(reply, Exception):
                raise reply
            return reply
        ref = request.headers["client-ref"]
        if "callback" in request.url.params:
            queued = {"api_id": f"{ref}.{'0' * 16}", "message": "transcription queued"}
            return httpx.Response(200, json=queued)
        return httpx.Response(200, json=transcription(ref))


@pytest.fixture
def plivo() -> Iterator[FakePlivo]:
    fake = FakePlivo()
    mayna.set_recordings_client(
        httpx.AsyncClient(transport=httpx.MockTransport(fake), base_url="https://vendor.test")
    )
    yield fake
    mayna.set_recordings_client(None)


@pytest.fixture
def account(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_id", ACCOUNT)
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", TOKEN)
    monkeypatch.setattr(get_settings(), "engine_actions_base_url", "https://api.example.com")


@pytest.fixture
def held(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """The switches and the price, which live hearing keeps."""
    now = SimpleNamespace(tests=frozenset[UUID](), told=False, price=PRICE)

    async def price(_session: Any) -> Decimal | None:
        return now.price

    monkeypatch.setattr(
        call_hearing, "switches", lambda: call_hearing.Switches(now.tests, now.told)
    )
    monkeypatch.setattr(call_hearing, "price_per_minute", price)
    return now


@pytest.fixture
def looked(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The services the balance watch was sent to look at."""
    seen: list[str] = []

    async def doubt(name: str) -> None:
        seen.append(name)

    async def refused_us(name: str, why: str) -> None:
        seen.append(f"{name} {why}")

    async def serves(name: str) -> None:
        seen.append(f"{name} serves")

    monkeypatch.setattr(jobs, "doubt", doubt)
    monkeypatch.setattr(jobs, "note_refusal", refused_us)
    monkeypatch.setattr(jobs, "note_serving", serves)
    return seen


@pytest.fixture
async def call(
    account: None,
    held: SimpleNamespace,
    s3: FakeS3,
    plivo: FakePlivo,
    looked: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[SimpleNamespace]:
    """A finished call of our own loop, on the test list, with its recording in the store."""
    tenant, call_id, phone, _ = await _tenant_with_a_call()
    held.tests = frozenset({tenant})
    s3.objects[KEY] = b"RIFFsmall"
    monkeypatch.setattr(s3, "generate_presigned_url", lambda *_a, **_k: STORED_AT)
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE calls SET engine_call_id = :e, recording_url = :k WHERE id = :id"),
            {"e": f"pipecat:{tenant}:{call_id}", "k": KEY, "id": call_id},
        )
        await session.execute(
            text("UPDATE transcript_turns SET text = 'నా పేరు రాజు' WHERE call_id = :id"),
            {"id": call_id},
        )
    yield SimpleNamespace(tenant=tenant, id=call_id, phone=phone)


async def _ask(call: SimpleNamespace) -> UUID:
    async with tenant_session(call.tenant) as session:
        assert await call_hearing.ask(
            session, tenant_id=call.tenant, call_id=call.id, asked_by=uuid.uuid4()
        )
        found = await session.scalar(
            text("SELECT id FROM recording_hearings WHERE call_id = :id AND status = 'queued'"),
            {"id": call.id},
        )
    return UUID(str(found))


async def _send(call: SimpleNamespace, hearing: UUID, attempt: int = 1) -> str:
    return await jobs.send_recording_hearing(
        {"job_try": attempt}, {"tenant_id": str(call.tenant), "hearing_id": str(hearing)}
    )


async def _row(call: SimpleNamespace, hearing: UUID) -> Any:
    async with tenant_session(call.tenant) as session:
        return (
            await session.execute(
                text("SELECT * FROM recording_hearings WHERE id = :id"), {"id": hearing}
            )
        ).first()


async def _spent(call: SimpleNamespace) -> list[Any]:
    async with tenant_session(call.tenant) as session:
        return list(
            (
                await session.execute(
                    text(
                        "SELECT qty, unit_cost_paid, call_id FROM usage_events "
                        "WHERE unit_type = 'recording_hearing_min'"
                    )
                )
            ).all()
        )


async def _state(call: SimpleNamespace) -> call_hearing.HearingState:
    async with tenant_session(call.tenant) as session:
        return await call_hearing.read_state(session, tenant_id=call.tenant, call_id=call.id)


# --- who may -------------------------------------------------------------------------------------


async def test_nothing_is_offered_or_sent_until_an_operator_switches_it_on(
    call: SimpleNamespace, held: SimpleNamespace, plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    held.tests = frozenset()
    assert (await _state(call)).why_not == "account_not_allowed"
    with pytest.raises(ProblemError):
        await _ask(call)
    held.told = True
    assert (await _state(call)).state == "ready"
    held.price = None
    closed = await _state(call)
    assert (closed.why_not, closed.cost_inr) == ("no_price", None)
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", None)
    assert (await _state(call)).why_not == "account_not_saved"
    assert plivo.asked == []


def test_the_shipped_settings_allow_nobody(account: None, monkeypatch: pytest.MonkeyPatch) -> None:
    assert call_hearing.switches() == call_hearing.Switches(frozenset(), disclosed=False)
    assert call_hearing.account_refused(uuid.uuid4()) == "account_not_allowed"
    tenant = uuid.uuid4()
    settings = SimpleNamespace(
        mayna_hearing_test_tenant_ids=str(tenant), mayna_hearing_disclosed=False
    )
    monkeypatch.setattr(call_hearing, "get_settings", lambda: settings)
    assert call_hearing.switches().test_accounts == {tenant}


@pytest.mark.parametrize(
    ("change", "why"),
    [
        ("UPDATE calls SET recording_url = NULL WHERE id = :id", "no_recording"),
        ("UPDATE calls SET engine_call_id = 'bolna:x' || id WHERE id = :id", "other_engine"),
    ],
)
async def test_a_call_it_cannot_hear_says_why(call: SimpleNamespace, change: str, why: str) -> None:
    async with tenant_session(call.tenant) as session:
        await session.execute(text(change), {"id": call.id})
    assert (await _state(call)).why_not == why


@pytest.mark.parametrize("language", BUILT_LANGUAGES)
def test_every_language_an_agent_speaks_can_be_heard(language: str) -> None:
    others = [other for other in BUILT_LANGUAGES if other != language][:3]
    assert mayna_hearing.asked_languages([language, *others]) is not None


async def test_no_price_attested_reads_as_none() -> None:
    async with untenanted_session() as session:
        assert await call_hearing.price_per_minute(session) is None


@pytest.mark.parametrize(
    ("ending", "names"),
    [
        (None, ()),
        ({"how": "caller_hung_up"}, ()),
        ({"heard_by": ""}, ()),
        ({"heard_by": "sarvam"}, ("Sarvam",)),
        ({"heard_by": "plivo"}, ("Mayna",)),
        ({"heard_by": "plivo", "heard_instead": "credit"}, ("Mayna", "Sarvam")),
        ({"heard_by": "somebody_new"}, ("somebody_new",)),
    ],
)
async def test_each_side_is_named_for_who_really_heard_it(
    call: SimpleNamespace, ending: dict[str, str] | None, names: tuple[str, ...]
) -> None:
    async with tenant_session(call.tenant) as session:
        await session.execute(
            text("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE id = :id"),
            {"e": None if ending is None else json.dumps(ending), "id": call.id},
        )
    assert (await _state(call)).transcript_by == names


# --- in the request ------------------------------------------------------------------------------


async def test_a_short_recording_is_heard_in_the_request_and_metered_as_ours(
    call: SimpleNamespace, plivo: FakePlivo
) -> None:
    ready = await _state(call)
    assert (ready.state, ready.cost_inr) == ("ready", Decimal("0.18"))
    hearing = await _ask(call)
    assert (await _state(call)).state == "waiting"
    assert await _send(call, hearing) == "heard"

    [asked] = plivo.asked
    assert asked.url.path == f"/v1/Account/{ACCOUNT}/STT/"
    assert asked.headers["authorization"] == httpx.BasicAuth(ACCOUNT, TOKEN)._auth_header
    assert asked.headers["client-ref"] == hearing.hex
    assert (asked.headers["content-type"], asked.content) == ("audio/wav", b"RIFFsmall")
    assert dict(asked.url.params) == {
        "model": "mayna-v1",
        "utterances": "true",
        "language": "multi",
        "mayna_languages": "te,en",
    }
    row = await _row(call, hearing)
    assert (row.status, row.heard_s, row.api_id[:33]) == ("heard", 61, f"{hearing.hex}.")
    assert [(w["side"], w["start_ms"]) for w in row.words] == [("caller", 400), ("agent", 2500)]
    assert await _spent(call) == [(Decimal("1.0167"), PRICE, None)]
    async with tenant_session(call.tenant) as session:
        assert not await call_hearing.ask(
            session, tenant_id=call.tenant, call_id=call.id, asked_by=uuid.uuid4()
        )
    assert await _send(call, hearing) == "gone"
    assert len(plivo.asked) == 1


@pytest.mark.parametrize(
    ("code", "status", "why"),
    [
        ("invalid_request", 400, "request_refused"),
        ("payload_too_large", 413, "request_refused"),
        ("unauthorized", 401, "account_refused"),
        ("forbidden", 403, "account_refused"),
        ("not_found", 404, "provider_failed"),
        ("method_not_allowed", 405, "provider_failed"),
        ("internal_error", 500, "provider_failed"),
        ("usage_limit_exceeded", 403, "no_credit"),
        ("insufficient_balance", 400, "no_credit"),
    ],
)
async def test_a_refusal_that_will_not_change_ends_it_and_costs_nothing(
    call: SimpleNamespace, plivo: FakePlivo, looked: list[str], code: str, status: int, why: str
) -> None:
    plivo.replies = [refused(code, status)]
    hearing = await _ask(call)
    assert await _send(call, hearing) == why
    assert (await _state(call)).failure == why
    assert await _spent(call) == []
    # The balances page shows the speech account on a line of its own.
    assert looked == (["plivo", "plivo_speech credit"] if why == "no_credit" else [])
    # A failed one may be asked for again.
    again = await _ask(call)
    assert again != hearing and await _send(call, again) == "heard"
    assert looked[-1] == "plivo_speech serves"


@pytest.mark.parametrize(
    "reply",
    [
        refused("concurrency_limit", 429, **{"Retry-After": "100"}),
        refused("at_capacity", 503),
        refused("auth_unavailable", 503),
        httpx.ConnectError("no route"),
    ],
)
async def test_a_busy_service_is_asked_again_and_then_given_up_on(
    call: SimpleNamespace, plivo: FakePlivo, reply: Reply
) -> None:
    hearing = await _ask(call)
    plivo.replies = [reply, reply]
    with pytest.raises(Retry) as again:
        await _send(call, hearing)
    assert (again.value.defer_score or 0) >= 45_000
    assert (await _row(call, hearing)).status == "queued"
    assert await _send(call, hearing, WORKER_MAX_TRIES) in ("busy", "not_reached")
    assert (await _row(call, hearing)).status == "failed"


@pytest.mark.parametrize("reply", [httpx.ReadTimeout("slow"), httpx.Response(200, text="?")])
async def test_an_answer_lost_on_the_way_is_never_asked_for_twice(
    call: SimpleNamespace, plivo: FakePlivo, reply: Reply
) -> None:
    hearing = await _ask(call)
    plivo.replies = [reply]
    assert await _send(call, hearing) == "unknown"
    assert (await _row(call, hearing)).status == "sent"
    assert await _send(call, hearing) == "gone"
    assert len(plivo.asked) == 1


async def test_words_it_cannot_read_end_it(call: SimpleNamespace, plivo: FakePlivo) -> None:
    hearing = await _ask(call)
    mono = transcription(hearing.hex) | {"channels": [{"transcript": "both of them"}]}
    plivo.replies = [httpx.Response(200, json=mono)]
    assert await _send(call, hearing) == "unreadable"


async def test_what_changed_since_it_was_asked_is_looked_at_again(
    call: SimpleNamespace, held: SimpleNamespace, s3: FakeS3, plivo: FakePlivo
) -> None:
    allowed, held.tests = held.tests, frozenset()
    held.told = True
    hearing = await _ask(call)
    held.told = False
    assert await _send(call, hearing) == "switched_off"
    held.tests = allowed
    hearing = await _ask(call)
    s3.fail = True
    with pytest.raises(StorageUnavailableError):
        await _send(call, hearing)
    assert (await _row(call, hearing)).status == "queued"
    s3.fail = False
    s3.objects.clear()
    assert await _send(call, hearing) == "recording_gone"
    assert await recording_size("nothing") is None
    assert plivo.asked == []


async def test_two_workers_send_it_once(
    call: SimpleNamespace, plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    hearing = await _ask(call)
    first = jobs.read_recording

    async def meanwhile(key: str) -> bytes | None:
        monkeypatch.setattr(jobs, "read_recording", first)
        assert await _send(call, hearing) == "heard"
        return await first(key)

    monkeypatch.setattr(jobs, "read_recording", meanwhile)
    assert await _send(call, hearing) == "taken"
    assert len(plivo.asked) == 1


# --- by address, and the callback ----------------------------------------------------------------


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    waiting: list[dict[str, Any]] = []

    async def enqueue(job: str, payload: dict[str, Any], **_: Any) -> str:
        assert job == "take_recording_hearing"
        waiting.append(payload)
        return "id"

    monkeypatch.setattr(hearing_hook_routes, "enqueue", enqueue)
    return waiting


async def _post(address: str, payload: Any) -> httpx.Response:
    body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        return await http.post(address, content=body)


async def _sent_by_address(call: SimpleNamespace, plivo: FakePlivo) -> tuple[UUID, str]:
    """A recording Plivo could not finish within the request, and the address its words go to."""
    plivo.replies = [refused("backend_error", 503)]
    hearing = await _ask(call)
    assert await _send(call, hearing) == "sent"
    return hearing, plivo.asked[-1].url.params["callback"]


async def test_a_long_recording_goes_by_address_and_its_words_come_back(
    call: SimpleNamespace,
    plivo: FakePlivo,
    s3: FakeS3,
    queued: list[dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(mayna, "INLINE_MAX_BYTES", 4)
    hearing = await _ask(call)
    assert await _send(call, hearing) == "sent"
    [asked] = plivo.asked
    assert json.loads(asked.content) == {"url": STORED_AT}
    assert asked.url.params["callback_method"] == "post"
    callback = asked.url.params["callback"]
    assert callback.startswith(
        f"https://api.example.com/hooks/v1/plivo/heard/{call.tenant}/{hearing}?"
    )
    assert (await _row(call, hearing)).api_id == f"{hearing.hex}.{'0' * 16}"

    answer = transcription(hearing.hex)
    first, again = await _post(callback, answer), await _post(callback, answer)
    assert (first.status_code, first.json()) == (200, {"accepted": True, "duplicate": False})
    assert again.json() == {"accepted": True, "duplicate": True}
    [payload] = queued
    assert "రవి" not in json.dumps(payload, ensure_ascii=False), "the words are sealed in the queue"
    for _ in range(2):
        await jobs.take_recording_hearing({}, payload)
    assert (await _row(call, hearing)).status == "heard"
    assert len(await _spent(call)) == 1
    async with untenanted_session() as session:
        assert await session.scalar(
            text("SELECT processed_at IS NOT NULL FROM webhook_inbox_events WHERE id = :id"),
            {"id": payload["inbox_id"]},
        )


async def test_a_word_holding_half_an_emoji_or_a_nul_is_heard_all_the_same(
    call: SimpleNamespace, plivo: FakePlivo, queued: list[dict[str, Any]]
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    words = [(c, s, e, f"{t}\x00 \ud83d") for c, s, e, t in WORDS]
    assert (await _post(callback, transcription(hearing.hex, words))).status_code == 200
    [payload] = queued
    await jobs.take_recording_hearing({}, payload)
    assert (await _row(call, hearing)).status == "heard"


async def test_a_job_plivo_failed_is_closed_and_costs_nothing(
    call: SimpleNamespace, plivo: FakePlivo, looked: list[str], queued: list[dict[str, Any]]
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    failed = {
        "api_id": f"{hearing.hex}.{'1' * 16}",
        "request_id": "r",
        "error": "no",
        "code": "insufficient_balance",
        "number": 1,
    }
    assert (await _post(callback, failed)).status_code == 200
    assert await jobs.take_recording_hearing({}, queued[0]) == "failed"
    assert (await _state(call)).failure == "no_credit"
    assert (looked, await _spent(call)) == (["plivo", "plivo_speech credit"], [])


async def test_only_an_address_we_made_is_taken(
    call: SimpleNamespace,
    plivo: FakePlivo,
    queued: list[dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    answer = transcription(hearing.hex)
    other = callback.replace(str(hearing), str(uuid.uuid4()))
    until = parse_qs(urlsplit(callback).query)["until"][0]
    longer = callback.replace(f"until={until}", f"until={int(until) + 60}")
    for address in (other, longer, callback[:-1] + "é", callback.split("&")[0]):
        assert (await _post(address, answer)).status_code in (401, 422), address
    with monkeypatch.context() as later:
        late = time.time() + addresses.VALID_FOR_S + 5
        later.setattr(addresses, "time", SimpleNamespace(time=lambda: late))
        assert (await _post(callback, answer)).status_code == 401
    assert queued == []


@pytest.mark.parametrize(
    "body",
    [b"not json", b"[]", {"api_id": "x"}, transcription("0" * 32), b"[" * 100_000],
)
async def test_an_answer_that_is_not_ours_is_refused(
    call: SimpleNamespace, plivo: FakePlivo, queued: list[dict[str, Any]], body: Any
) -> None:
    _, callback = await _sent_by_address(call, plivo)
    assert (await _post(callback, body)).status_code == 422
    assert queued == []


async def test_a_body_past_the_limit_is_refused(
    call: SimpleNamespace, plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    monkeypatch.setattr(hearing_hook_routes, "MAX_HEARD_BYTES", 10)
    assert (await _post(callback, transcription(hearing.hex))).status_code == 413


async def test_a_queue_that_is_down_has_plivo_try_again(
    call: SimpleNamespace,
    plivo: FakePlivo,
    queued: list[dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def down(*_a: Any, **_k: Any) -> str:
        raise ConnectionError

    hearing, callback = await _sent_by_address(call, plivo)
    answer = transcription(hearing.hex)
    with monkeypatch.context() as patch:
        patch.setattr(hearing_hook_routes, "enqueue", down)
        assert (await _post(callback, answer)).status_code == 503
        patch.setattr(hearing_hook_routes, "mark_inbox_failed", down)
        assert (await _post(callback, answer)).status_code == 503
    assert queued == []


async def test_a_store_plivo_cannot_reach_is_not_sent_an_address(
    call: SimpleNamespace, plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "engine_actions_base_url", "http://localhost:8000")
    monkeypatch.setattr(mayna, "INLINE_MAX_BYTES", 4)
    assert await _send(call, await _ask(call)) == "no_public_address"
    assert plivo.asked == []


def test_the_addresses_plivo_would_fetch() -> None:
    fine = ("https://api.example.com/x?y=1", "https://8.8.8.8/x")
    refused_ones = (
        None,
        "http://api.example.com",
        "https://api.example.com:8443",
        "https://me@api.example.com",
        "https://minio",
        "https://10.0.0.1/x",
        "https://store.internal/x",
    )
    assert all(map(mayna.fetchable, fine))
    assert not any(map(mayna.fetchable, refused_ones))


# --- no answer, and late ones --------------------------------------------------------------------


async def test_an_asking_with_no_answer_is_closed_and_late_words_are_still_kept(
    call: SimpleNamespace, plivo: FakePlivo, queued: list[dict[str, Any]]
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    await jobs.close_unanswered_hearings({})
    assert (await _row(call, hearing)).status == "sent", "it has only just gone"
    async with tenant_session(call.tenant) as session:
        await session.execute(
            text("UPDATE recording_hearings SET asked_at = :at, sent_at = :at WHERE id = :id"),
            {"at": datetime.now(UTC) - jobs.ANSWER_WAIT - timedelta(minutes=1), "id": hearing},
        )
    await jobs.close_unanswered_hearings({})
    assert (await _state(call)).failure == "no_answer"
    await _post(callback, transcription(hearing.hex))
    assert await jobs.take_recording_hearing({}, queued[0]) == "heard"
    assert (await _state(call)).state == "heard"


async def test_one_that_never_left_the_queue_is_closed_as_not_sent(call: SimpleNamespace) -> None:
    hearing = await _ask(call)
    async with tenant_session(call.tenant) as session:
        await session.execute(
            text(
                "UPDATE recording_hearings SET asked_at = now() - interval '1 day' WHERE id = :id"
            ),
            {"id": hearing},
        )
    await jobs.close_unanswered_hearings({})
    assert (await _state(call)).failure == "not_sent"


async def test_late_words_do_not_replace_a_newer_asking(
    call: SimpleNamespace, plivo: FakePlivo, queued: list[dict[str, Any]]
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    async with tenant_session(call.tenant) as session:
        await call_hearing.fail(session, hearing_id=hearing, failure="no_answer")
    await _ask(call)
    await _post(callback, transcription(hearing.hex))
    assert await jobs.take_recording_hearing({}, queued[0]) == "dropped"
    assert len(await _spent(call)) == 1, "it was still charged"


# --- how it is forgotten, and whose it is --------------------------------------------------------


async def _heard(call: SimpleNamespace) -> UUID:
    hearing = await _ask(call)
    assert await _send(call, hearing) == "heard"
    return hearing


async def test_no_other_client_can_see_or_write_one(call: SimpleNamespace) -> None:
    hearing = await _heard(call)
    other, *_ = await _tenant_with_a_call()
    async with tenant_session(other) as session:
        assert await session.scalar(text("SELECT count(*) FROM recording_hearings")) == 0
        for change in (
            "UPDATE recording_hearings SET api_id = 'x'",
            "DELETE FROM recording_hearings",
        ):
            assert (await session.execute(text(change))).rowcount == 0  # type: ignore[attr-defined]
    async with untenanted_session() as session:
        assert await session.scalar(text("SELECT count(*) FROM recording_hearings")) == 0
    assert (await _row(call, hearing)).status == "heard"


async def test_it_goes_with_the_transcript(call: SimpleNamespace) -> None:
    hearing = await _heard(call)
    await sweep_tenants([call.tenant])
    assert await _row(call, hearing) is not None
    async with tenant_session(call.tenant) as session:
        await session.execute(
            text(
                "UPDATE calls SET started_at = now() - interval '9 years', "
                "ended_at = now() - interval '9 years', created_at = now() - interval '9 years'"
            )
        )
    await sweep_tenants([call.tenant])
    assert await _row(call, hearing) is None


async def test_a_persons_erasure_takes_it_and_drops_words_on_their_way(
    call: SimpleNamespace, plivo: FakePlivo, queued: list[dict[str, Any]]
) -> None:
    hearing, callback = await _sent_by_address(call, plivo)
    request = await _request(call.tenant, call.phone)
    await execute_deletion_request({}, {"tenant_id": str(call.tenant), "request_id": str(request)})
    assert await _row(call, hearing) is None
    await _post(callback, transcription(hearing.hex))
    assert await jobs.take_recording_hearing({}, queued[0]) == "dropped"
    assert await _row(call, hearing) is None and len(await _spent(call)) == 1


async def test_a_closed_accounts_erasure_takes_it(call: SimpleNamespace) -> None:
    hearing = await _heard(call)
    async with tenant_session(call.tenant) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned' WHERE id = :t"), {"t": call.tenant}
        )
    async with tenant_session(call.tenant) as session:
        record = await request_tenant_erasure(session, tenant_id=call.tenant, reason="offboarding")
    await execute_tenant_erasure({}, {"tenant_id": str(call.tenant), "request_id": str(record.id)})
    assert await _row(call, hearing) is None


# --- the routes ----------------------------------------------------------------------------------


async def _operator(http: AsyncClient, tenant: UUID) -> dict[str, str]:
    async with tenant_session(tenant) as session:
        slug = await session.scalar(
            text("SELECT slug FROM organizations WHERE id = :t"), {"t": tenant}
        )
    _admin, token = await _make_admin()
    return await view_as_headers(http, token, str(slug))


async def test_an_operator_asks_and_reads_both_hearings_and_a_client_never_does(
    call: SimpleNamespace, plivo: FakePlivo
) -> None:
    path = f"/v1/calls/{call.id}/hearing"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        owner = await _owner(call.tenant)
        for method, address in (("GET", path), ("POST", path), ("GET", f"{path}/words")):
            assert (await http.request(method, address, headers=owner)).status_code == 404
        operator = await _operator(http, call.tenant)
        absent = await http.get(f"/v1/calls/{uuid.uuid4()}/hearing", headers=operator)
        assert absent.status_code == 404
        assert (await http.get(f"{path}/words", headers=operator)).status_code == 404
        ready = await http.get(path, headers=operator)
        assert ready.json() == {
            "state": "ready",
            "why_not": None,
            "cost_inr": "0.18",
            "failure": None,
            "transcript_by": [],
            "second_by": "Mayna",
        }
        for _ in range(2):
            asked = await http.post(path, headers=operator)
            assert (asked.status_code, asked.json()["state"]) == (202, "waiting"), asked.text
        async with tenant_session(call.tenant) as session:
            [hearing] = (await session.execute(text("SELECT id FROM recording_hearings"))).scalars()
            queued = (
                await session.execute(
                    text("SELECT payload FROM outbox_messages WHERE job = 'send_recording_hearing'")
                )
            ).scalars()
            assert [p["hearing_id"] for p in queued if p["tenant_id"] == str(call.tenant)] == [
                str(hearing)
            ]
        assert await _send(call, hearing) == "heard"
        read = await http.get(f"{path}/words", headers=operator)
        assert read.status_code == 200, read.text
        caller = read.json()["caller"]
        assert (caller["words"], caller["same"]) == (3, 2)
        assert caller["rows"][0]["second"][-1] == {"text": "రవి.", "same": False}
        assert len(read.json()["agent"]["rows"]) == 1
    async with tenant_session(call.tenant) as session:
        actions = (
            await session.execute(
                text("SELECT action FROM audit_log WHERE object_id = :id ORDER BY at"),
                {"id": str(call.id)},
            )
        ).scalars()
        assert [a for a in actions if "hear" in a] == [
            "recording.heard_again",
            "transcript.read_hearings",
        ]


# --- what is read, and side by side --------------------------------------------------------------


def test_without_pieces_each_side_is_one() -> None:
    whole = transcription("r") | {"utterances": []}
    answer = mayna.read_answer(whole)
    assert answer is not None
    assert [(p.side, p.start_ms, p.end_ms) for p in answer.pieces] == [
        ("caller", 0, 60200),
        ("agent", 0, 60200),
    ]


async def test_it_will_not_ask_without_the_account_or_the_language(
    account: None, plivo: FakePlivo, monkeypatch: pytest.MonkeyPatch
) -> None:
    with pytest.raises(mayna.HearingRefusedError) as language:
        await mayna.hear_now(b"x", ref="r", languages=["ks-IN"])
    assert language.value.failure == "request_refused"
    monkeypatch.setattr(get_settings(), "plivo_speech_auth_token", None)
    assert not KOYAL.key_saved()
    with pytest.raises(mayna.HearingRefusedError) as key:
        await mayna.hear_now(b"x", ref="r", languages=["te-IN"])
    assert key.value.failure == "account_refused"
    assert plivo.asked == []


def _said(parts: list[Any]) -> list[tuple[str, bool]]:
    return [(p.text, p.same) for p in parts]


def test_words_that_differ_are_marked_and_punctuation_is_not_a_difference() -> None:
    both = compare(
        [Line("Price, entha andi?", 0, 2000), Line("సరే", 9000, 9500)],
        [Line("price enta", 100, 900), Line("andi", 1000, 1800), Line("hello", 30_000, 30_500)],
    )
    first, _second, alone = both.rows
    assert _said(first.first) == [("Price,", True), ("entha", False), ("andi?", True)]
    assert _said(first.second) == [("price", True), ("enta", False), ("andi", True)]
    assert (alone.first, _said(alone.second)) == ([], [("hello", False)])
    assert (both.words, both.same) == (4, 2)


def test_a_vowel_sign_makes_a_different_word() -> None:
    assert compare([Line("కల", 0, 1)], [Line("కాల", 0, 1)]).same == 0


def test_a_transcript_without_times_is_one_row() -> None:
    both = compare(
        [Line("naa peru", None, None), Line("Ravi", 5, 6)], [Line("naa peru ravi", 0, 9)]
    )
    assert (len(both.rows), both.rows[0].start_ms, both.same) == (1, None, 3)
