"""Every Plivo request to voice-runtime carries Plivo's own signature as well as our key
(`carrier_routes._signed_by_plivo`), checked with the token the workers keep for it
(`reliability/carrier_signing`). Exotel signs nothing and is checked by its key alone."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

import carrier_routes
import httpx
import pytest
import webhook_routes
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.reliability import carrier_signing
from apps.api.reliability.call_claims import CARRIER_PATH
from apps.api.reliability.engine_intake_keys import engine_callback_secret
from apps.workers import carrier_signing as signing_job
from apps.workers.carrier_signing import keep_carrier_signing
from main import app as voice_app
from sqlalchemy import text
from tests.own_loop_fakes import LOOP_SETTINGS, plivo_headers
from whyb_shared.plivo_signature import (
    MAIN_SIGNATURE_HEADER,
    NONCE_HEADER,
    SIGNATURE_HEADER,
    signature,
)

TOKEN = LOOP_SETTINGS["plivo_auth_token"]
NEW_TOKEN = "n" * 40
FORM = {"CallUUID": "c-signed", "CallStatus": "completed", "DialStatus": "completed"}

PLIVO_ROUTES = [
    "plivo/answer",
    "plivo/stream-over",
    "plivo/hand-over",
    "plivo/forward",
    "plivo/hand-over-after",
    "plivo/hangup",
    "plivo/hand-over-result",
    "plivo/phone-result",
]


@pytest.fixture(autouse=True)
async def _deployment(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    for name, value in LOOP_SETTINGS.items():
        monkeypatch.setattr(get_settings(), name, value)
    await get_redis().delete(carrier_signing.KEY)
    carrier_signing.forget()
    yield
    await get_redis().delete(carrier_signing.KEY)
    carrier_signing.forget()


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []

    async def enqueue(job: str, payload: dict[str, Any], *args: Any, **kwargs: Any) -> str:
        jobs.append({"job": job, **payload})
        return str(kwargs.get("job_id"))

    monkeypatch.setattr(webhook_routes, "enqueue", enqueue)
    return jobs


@pytest.fixture
async def hooks() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=voice_app), base_url="http://hooks"
    ) as client:
        yield client


def _at(path: str, **query: str) -> str:
    key = {"callback_key": engine_callback_secret("pipecat"), **query}
    return f"{CARRIER_PATH}/{path}?{httpx.QueryParams(key)}"


def _as_written(path: str) -> str:
    """The address Plivo was given and signs: ours, not the test client's."""
    return get_settings().webhook_base_url + path


async def _post(
    hooks: httpx.AsyncClient, path: str, headers: dict[str, str], form: dict[str, str] = FORM
) -> tuple[httpx.Response, list[str]]:
    with alert_scope() as raised:
        answered = await hooks.post(path, data=form, headers=headers)
    return answered, raised


async def _keep(token: str | None = TOKEN) -> None:
    await carrier_signing.keep_plivo_token(token)
    carrier_signing.forget()


# --- what passes ---------------------------------------------------------------------------------


@pytest.mark.parametrize("route", PLIVO_ROUTES)
async def test_a_request_plivo_signed_is_admitted_on_every_route(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]], route: str
) -> None:
    await _keep()
    path = _at(route)
    signed = plivo_headers(_as_written(path), params=FORM)
    answered, raised = await _post(hooks, path, signed)
    assert answered.status_code < 400, answered.text
    assert "webhook_source_rejected" not in raised


async def test_the_record_of_a_delivery_says_that_plivo_signed_it_and_exotel_did_not(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]]
) -> None:
    await _keep()
    told = {**FORM, "CallUUID": f"c-{uuid.uuid4()}", "CallStatus": f"said-{uuid.uuid4().hex[:12]}"}
    path = _at("plivo/hangup")
    signed = plivo_headers(_as_written(path), params=told)
    assert (await _post(hooks, path, signed, told))[0].status_code == 202
    other = {"CallSid": f"ex-{uuid.uuid4()}", "Status": f"said-{uuid.uuid4().hex[:12]}"}
    assert (await hooks.post(_at("exotel/status"), data=other)).status_code == 200
    async with untenanted_session() as session:
        for said, was_signed in ((told["CallStatus"], True), (other["Status"], False)):
            kept = await session.scalar(
                text("SELECT signature_valid FROM webhook_deliveries WHERE event_type = :t"),
                {"t": f"over:{said}"},
            )
            assert kept is was_signed


async def test_plivos_get_is_signed_over_the_address_with_its_fields_in_it(
    hooks: httpx.AsyncClient,
) -> None:
    await _keep()
    path = _at("plivo/answer", CallUUID="c-get", From="919876500011")
    signed = plivo_headers(_as_written(path), method="GET")
    with alert_scope() as raised:
        answered = await hooks.get(path, headers=signed)
    assert answered.status_code == 200 and "webhook_source_rejected" not in raised


async def test_the_main_accounts_signature_is_enough(hooks: httpx.AsyncClient) -> None:
    """A client's number is on its own sub-account (D-1126): V3 is made with that sub-account's
    token, which we never hold, and Ma-V3 always with the main account's, which is ours."""
    await _keep()
    path = _at("plivo/answer")
    signed = plivo_headers(_as_written(path), params=FORM)
    signed[SIGNATURE_HEADER] = signature("a-subaccount-token", "POST", _as_written(path), "x")
    answered, raised = await _post(hooks, path, signed)
    assert answered.status_code == 200 and raised == []


async def test_while_a_token_is_rotated_either_signature_of_the_pair_will_do(
    hooks: httpx.AsyncClient,
) -> None:
    """Plivo signs with every active token, comma separated; we may hold either of the two."""
    path = _at("plivo/answer")
    url, nonce = _as_written(path), uuid.uuid4().hex
    pair = ",".join(signature(t, "POST", url, nonce, FORM) for t in (TOKEN, NEW_TOKEN))
    headers = {SIGNATURE_HEADER: pair, MAIN_SIGNATURE_HEADER: pair, NONCE_HEADER: nonce}
    for held in (TOKEN, NEW_TOKEN):
        await get_redis().delete(carrier_signing.KEY)
        await _keep(held)
        answered, raised = await _post(hooks, path, headers)
        assert answered.status_code == 200 and raised == [], held


async def test_a_replaced_token_is_still_accepted_for_a_while_and_then_not(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _keep(TOKEN)
    assert await carrier_signing.keep_plivo_token(NEW_TOKEN) == "rotated"
    carrier_signing.forget()
    assert await carrier_signing.plivo_tokens() == (NEW_TOKEN, TOKEN)
    assert await carrier_signing.keep_plivo_token(NEW_TOKEN) == "kept"
    carrier_signing.forget()
    assert await carrier_signing.plivo_tokens() == (NEW_TOKEN, TOKEN)

    later = time.time() + carrier_signing.RETIRED_S + 1
    monkeypatch.setattr(carrier_signing.time, "time", lambda: later)
    carrier_signing.forget()
    assert await carrier_signing.plivo_tokens() == (NEW_TOKEN,)


# --- what is refused -----------------------------------------------------------------------------


def _wrong(path: str) -> dict[str, dict[str, str]]:
    url = _as_written(path)
    forged = plivo_headers(url, params=FORM)
    forged[SIGNATURE_HEADER] = forged[MAIN_SIGNATURE_HEADER] = "Zm9yZ2Vk"
    return {
        "unsigned": {},
        "forged": forged,
        "wrong token": plivo_headers(url, params=FORM, token="not-our-token"),
        "another address": plivo_headers(url.replace("plivo/", "plivo/x"), params=FORM),
        "another host": plivo_headers(url.replace("hooks.", "elsewhere."), params=FORM),
        "other fields": plivo_headers(url, params={**FORM, "CallUUID": "someone-else"}),
        "no nonce": {k: v for k, v in plivo_headers(url, params=FORM).items() if k != NONCE_HEADER},
    }


@pytest.mark.parametrize("route", PLIVO_ROUTES)
async def test_a_request_plivo_did_not_sign_is_refused_on_every_route(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]], route: str
) -> None:
    await _keep()
    path = _at(route)
    for why, headers in _wrong(path).items():
        answered, raised = await _post(hooks, path, headers)
        assert answered.status_code == 401, (why, answered.text)
        assert raised == ["webhook_source_rejected"], why
    assert queued == []


async def test_a_signature_is_no_use_without_our_key(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]]
) -> None:
    await _keep()
    path = f"{CARRIER_PATH}/plivo/hangup?callback_key=wrong"
    answered, raised = await _post(hooks, path, plivo_headers(_as_written(path), params=FORM))
    assert answered.status_code == 401 and raised == ["webhook_source_rejected"]
    assert queued == []


async def test_with_no_token_kept_every_plivo_request_is_refused_and_we_hear_about_it(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]]
) -> None:
    path = _at("plivo/hangup")
    answered, raised = await _post(hooks, path, plivo_headers(_as_written(path), params=FORM))
    assert answered.status_code == 503 and raised == ["carrier_signing_unavailable"]
    assert queued == []


async def test_a_token_store_that_cannot_be_read_refuses_and_we_hear_about_it(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def unreadable() -> tuple[str, ...]:
        raise ProblemError(
            kind="dependency",
            code="engine_intake_kek_unusable",
            title="Keys unavailable",
            detail="The intake key cannot be built.",
            status=503,
        )

    monkeypatch.setattr(carrier_routes, "plivo_tokens", unreadable)
    path = _at("plivo/hangup")
    answered, raised = await _post(hooks, path, plivo_headers(_as_written(path), params=FORM))
    assert answered.status_code == 503
    assert "webhook_intake_unavailable" in raised
    assert queued == []


async def test_a_kept_token_nobody_can_open_is_no_token(hooks: httpx.AsyncClient) -> None:
    await get_redis().set(carrier_signing.KEY, json.dumps({"ciphertext": "AA=="}))
    assert await carrier_signing.plivo_tokens() == ()


class _Clock:
    """`carrier_signing.time` with a monotonic clock the test moves."""

    def __init__(self) -> None:
        self.moved = 0.0

    def monotonic(self) -> float:
        return time.monotonic() + self.moved

    def time(self) -> float:
        return time.time()


async def test_a_store_that_came_back_empty_refuses_no_caller(
    hooks: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The workers keep the token once a minute, and start again first when Redis did."""
    clock = _Clock()
    monkeypatch.setattr(carrier_signing, "time", clock)
    await carrier_signing.keep_plivo_token(TOKEN)
    path = _at("plivo/answer")

    async def ring() -> int:
        signed = plivo_headers(_as_written(path), params=FORM)
        return (await _post(hooks, path, signed))[0].status_code

    assert await ring() == 200
    await get_redis().delete(carrier_signing.KEY)
    for _minute in range(4):
        clock.moved += 60
        assert await ring() == 200
    clock.moved += carrier_signing.LOST_S
    assert await ring() == 503, "a token that is not coming back is not believed for ever"
    await carrier_signing.keep_plivo_token(TOKEN)
    clock.moved += carrier_signing.HELD_S + 1
    assert await ring() == 200


async def test_a_silent_store_is_asked_by_one_caller_not_by_each(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clock, asked = _Clock(), 0
    monkeypatch.setattr(carrier_signing, "time", clock)
    await carrier_signing.keep_plivo_token(TOKEN)
    assert await carrier_signing.plivo_tokens() == (TOKEN,)

    class Silent:
        async def get(self, _key: str) -> str:
            nonlocal asked
            asked += 1
            raise TimeoutError

    monkeypatch.setattr(carrier_signing, "get_redis", Silent)
    clock.moved += carrier_signing.HELD_S + 1
    for _caller in range(5):
        assert await carrier_signing.plivo_tokens() == (TOKEN,)
    assert asked == 1


async def test_exotel_is_checked_by_our_key_alone(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]]
) -> None:
    """A deployment with no Plivo account keeps no token, and Exotel's calls still come in."""
    form = {"CallSid": f"ex-{uuid.uuid4()}", "Status": "completed"}
    with alert_scope() as raised:
        answered = await hooks.post(_at("exotel/status"), data=form)
    assert answered.status_code == 200 and raised == []
    assert [job["carrier"] for job in queued] == ["exotel"]


# --- the workers' half ---------------------------------------------------------------------------


async def test_the_workers_keep_the_deployments_token_sealed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert await keep_carrier_signing({}) == "kept"
    held = await get_redis().get(carrier_signing.KEY)
    assert held is not None and TOKEN not in str(held)
    assert await carrier_signing.plivo_tokens() == (TOKEN,)
    monkeypatch.setattr(get_settings(), "plivo_auth_token", None)
    assert await keep_carrier_signing({}) == "none"
    assert await get_redis().get(carrier_signing.KEY) is None


@pytest.mark.parametrize("why", ["saved", "database_away"])
async def test_a_worker_that_has_not_read_the_token_leaves_the_one_that_is_kept(
    hooks: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, why: str
) -> None:
    """One started while the database was away holds no credential of the console's. The token it
    cleared then was what every incoming call is checked with, so each caller was refused."""
    assert await keep_carrier_signing({}) == "kept"
    monkeypatch.setattr(get_settings(), "plivo_auth_token", None)
    if why == "saved":
        monkeypatch.setattr(signing_job, "_SAVED_SQL", text("SELECT true"))
    else:
        monkeypatch.setattr(signing_job, "_SAVED_SQL", text("SELECT nothing FROM nowhere"))
    assert await keep_carrier_signing({}) == "unread"
    carrier_signing.forget()
    assert await carrier_signing.plivo_tokens() == (TOKEN,)
    path = _at("plivo/answer")
    signed = plivo_headers(_as_written(path), params=FORM)
    answered, raised = await _post(hooks, path, signed)
    assert answered.status_code == 200 and raised == []


# --- only what was signed is believed ------------------------------------------------------------


async def test_a_name_of_ours_written_twice_in_the_address_is_refused(
    hooks: httpx.AsyncClient, queued: list[dict[str, Any]]
) -> None:
    await _keep()
    path = _at("plivo/hangup", ref="first")
    signed = plivo_headers(_as_written(path), params=FORM)
    answered, raised = await _post(hooks, f"{path}&ref=second", signed)
    assert answered.status_code == 401 and "webhook_source_rejected" in raised
    assert queued == []


async def test_a_field_added_to_a_signed_request_changes_nothing(
    monkeypatch: pytest.MonkeyPatch, hooks: httpx.AsyncClient
) -> None:
    await _keep()
    read: list[dict[str, Any]] = []
    fields_of = carrier_routes.carrier_fields

    async def kept(request: Any) -> dict[str, Any]:
        read.append(await fields_of(request))
        return read[-1]

    monkeypatch.setattr(carrier_routes, "carrier_fields", kept)
    form = {"CallUUID": "c-signed", "From": "919876500011"}
    path = _at("plivo/answer")
    form_type = {"Content-Type": "application/x-www-form-urlencoded"}
    posted = await hooks.post(
        path,
        content="CallUUID=c-signed&From=919876500011&From=919999900000",
        headers={**plivo_headers(_as_written(path), params=form), **form_type},
    )
    path = _at("plivo/answer", **form)
    asked = await hooks.request(
        "GET",
        path,
        content="From=919999900000",
        headers={**plivo_headers(_as_written(path), method="GET"), **form_type},
    )
    assert (posted.status_code, asked.status_code) == (200, 200)
    assert [fields["From"] for fields in read] == ["919876500011", "919876500011"]
