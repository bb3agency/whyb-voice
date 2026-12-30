"""An email to a client outlives the mail service being away, and is sent once (`mail_again`)."""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Any

import httpx
import pytest
from apps.api.compliance.deletion import ANONYMIZED_PREFIX
from apps.api.core import alerting
from apps.api.core.settings import get_settings
from apps.api.core.transport import mail_round
from apps.api.db.session import tenant_session
from apps.workers import account_closure, mail_again, razorpay_jobs, settings
from arq import Retry
from sqlalchemy import text
from tests.hot_lead_channels_test import _hot_lead
from tests.payment_messages_test import _business


class _Resend:
    """The mail service: `answer` is a status, or None while nobody is there."""

    def __init__(self) -> None:
        self.answer: int | None = None
        self.taken: list[tuple[str, str, str]] = []

    def __call__(self, **_: Any) -> _Resend:
        return self

    def __enter__(self) -> _Resend:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def post(self, url: str, *, json: Any, headers: dict[str, str]) -> httpx.Response:
        if self.answer is None:
            raise httpx.ConnectError("nobody there")
        if self.answer == 200:
            self.taken.append((json["to"][0], json["subject"], headers["Idempotency-Key"]))
        return httpx.Response(self.answer, json={"id": "x"})


class _Queue:
    """What the jobs put on the queue, and a worker that runs one of them the way arq does."""

    def __init__(self) -> None:
        self.waiting: list[tuple[str, tuple[Any, ...], str, timedelta]] = []
        self.broken = False

    async def enqueue(
        self, name: str, *args: Any, job_id: str, _defer_by: timedelta, **_: Any
    ) -> str:
        if self.broken:
            raise ConnectionError("no Redis")
        self.waiting.append((name, args, job_id, _defer_by))
        return job_id

    async def run(self, name: str, *args: Any, job_id: str) -> Any:
        """Every try of one job, to its result; `Retry` when the last try asked for one more."""
        job = next(fn for fn in settings.FUNCTIONS if fn.__name__ == name)
        for attempt in (1, 2, 3):
            ctx: dict[str, Any] = {"job_id": job_id, "job_try": attempt}
            await settings.on_job_start(ctx)
            try:
                return await getattr(job, "coroutine", job)(ctx, *args)
            except Retry:
                if attempt == 3:
                    raise
            finally:
                await settings.on_job_end(ctx)
        raise AssertionError

    async def run_next(self) -> Any:
        name, args, job_id, _ = self.waiting.pop(0)
        return await self.run(name, *args, job_id=job_id)


@pytest.fixture
def resend(monkeypatch: pytest.MonkeyPatch) -> _Resend:
    service = _Resend()
    monkeypatch.setattr(httpx, "Client", service)
    for name, value in {
        "email_provider": "resend",
        "resend_api_key": "re_test_not_a_key",
        "notifications_from": "support@example.test",
    }.items():
        monkeypatch.setattr(get_settings(), name, value)
    return service


@pytest.fixture
def queue(monkeypatch: pytest.MonkeyPatch) -> _Queue:
    held = _Queue()
    monkeypatch.setattr(mail_again, "enqueue", held.enqueue)
    return held


@pytest.fixture
def alarms(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    codes: list[str] = []
    monkeypatch.setattr(alerting, "_dispatch", lambda _stage, code, *_: codes.append(code))
    return codes


def _payment(tenant_id: uuid.UUID) -> dict[str, Any]:
    return {
        "tenant_id": str(tenant_id),
        "kind": "payment_received",
        "amount_inr": "5000.00",
        "reason": None,
    }


async def test_a_receipt_waits_for_the_mail_service_and_the_whatsapp_is_not_said_again(
    resend: _Resend, queue: _Queue, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    said: list[uuid.UUID] = []

    async def whatsapp(tenant_id: uuid.UUID, _payload: dict[str, Any]) -> None:
        said.append(tenant_id)

    monkeypatch.setattr(razorpay_jobs, "_whatsapp_the_owner", whatsapp)
    tenant_id = await _business()
    first = f"send_payment_notice:{uuid.uuid4()}"

    assert await queue.run("send_payment_notice", _payment(tenant_id), job_id=first) == (
        "mail_service_away"
    )
    for _ in range(3):
        [(_, _, job_id, wait)] = queue.waiting
        assert wait == mail_again.EVERY
        assert await queue.run_next() == "mail_service_away"
    assert mail_round(job_id) == 3
    assert set(alarms) == {"mail_service_away"}

    resend.answer = 200
    assert await queue.run_next() == "sent"
    assert [to for to, _, _ in resend.taken] == ["owner@example.test"]
    assert queue.waiting == []
    assert said == [tenant_id], "an owner reads once that a payment arrived"


async def test_a_closing_account_hears_it_on_whatsapp_once(
    resend: _Resend, queue: _Queue, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    said: list[str] = []

    async def whatsapp(_session: Any, *, event: str, **_: Any) -> str:
        said.append(event)
        return "sent"

    monkeypatch.setattr(account_closure, "_whatsapp_leg", whatsapp)
    notice = {"tenant_id": str(await _business()), "event": account_closure.NOTICE_RESTORED}
    await queue.run("notify_account_closed", notice, job_id=f"notify_account_closed:{uuid.uuid4()}")
    await queue.run_next()
    resend.answer = 200
    assert await queue.run_next() == "sent"
    assert said == [account_closure.NOTICE_RESTORED]
    assert set(alarms) == {"mail_service_away"}


@pytest.mark.parametrize(("kind", "kept"), [("invite_password", True), ("password_reset", False)])
async def test_an_invitation_waits_and_a_password_link_does_not(
    resend: _Resend, queue: _Queue, alarms: list[str], kind: str, kept: bool
) -> None:
    await queue.run(
        "deliver_auth_email",
        {"kind": kind, "to": "new@example.test", "secret": "s", "realm": "client"},
        job_id=f"deliver_auth_email:{uuid.uuid4()}",
    )
    assert bool(queue.waiting) is kept
    assert alarms == (["mail_service_away"] if kept else ["auth_email_exhausted"])


@pytest.mark.parametrize("why", ["the address was refused", "the queue is away", "the last round"])
async def test_an_email_that_will_not_be_sent_again_is_told_to_us_at_once(
    resend: _Resend, queue: _Queue, alarms: list[str], why: str
) -> None:
    job_id = f"notify_account_closed:{uuid.uuid4()}"
    if why == "the address was refused":
        resend.answer = 422
    elif why == "the queue is away":
        queue.broken = True
    else:
        job_id += f":mail{mail_again.ROUNDS}"
    notice = {"tenant_id": str(await _business()), "event": account_closure.NOTICE_RESTORED}
    await queue.run("notify_account_closed", notice, job_id=job_id)
    assert queue.waiting == [] and alarms == ["account_notice_exhausted"]


async def test_an_answer_that_was_lost_is_one_email_at_the_mail_service(
    resend: _Resend, queue: _Queue, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The service takes it and we never hear so: every later run asks under the same key."""
    monkeypatch.setattr(razorpay_jobs, "_whatsapp_the_owner", _nothing)
    resend.answer = 200
    notice = _payment(await _business())
    first = f"send_payment_notice:{uuid.uuid4()}"
    for job_id in (first, f"{first}:mail1", f"{first}:mail7"):
        await queue.run("send_payment_notice", notice, job_id=job_id)
    assert len({key for _, _, key in resend.taken}) == 1


async def test_a_kept_alert_about_somebody_erased_since_is_not_sent(
    resend: _Resend, queue: _Queue, alarms: list[str]
) -> None:
    payload = await _hot_lead("kept")
    lead_id, tenant_id = str(payload["lead_id"]), uuid.UUID(str(payload["tenant_id"]))
    job_id = f"notify_hot_lead:{uuid.uuid4()}"
    assert await queue.run("notify_hot_lead", payload, job_id=job_id) == "mail_service_away"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE leads SET phone_e164 = :p WHERE id = :id"),
            {"p": f"{ANONYMIZED_PREFIX}{lead_id}", "id": lead_id},
        )
    resend.answer = 200
    assert await queue.run_next() == "person_erased"
    assert resend.taken == []


async def _nothing(*_: Any) -> None:
    return None


def test_every_job_named_is_one_the_worker_runs() -> None:
    assert {fn.__name__ for fn in settings.FUNCTIONS} >= mail_again.JOBS
