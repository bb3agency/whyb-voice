"""What all clients share (the worker's places, our emails, our keys, the AI brake, the store) has a
bound of each account's own, one nobody meets in ordinary use."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest
from apps.api.billing import ai_quota
from apps.api.campaigns import service as campaigns
from apps.api.copilot import run_control
from apps.api.copilot.fair_use import require_copilot_fair_use
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import pipecat, sarvam_voices
from apps.api.integrations import service as integrations
from apps.api.kb import uploads
from apps.api.team_alerts import service as team_alerts
from apps.api.tenancy import signup
from apps.workers import outbound_webhooks
from apps.workers.outbound_webhooks import deliver_outbound_webhook
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.team_alerts_test import _call, _verified_contact
from tests.team_alerts_test import _tenant as _team
from tests.webhook_retry_schedule_test import _endpoint, _queued, _row

pytestmark = [pytest.mark.rls]


class _Receiver:
    """A client's CRM on a clock of our own: nothing here waits."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.asked, self.now, self.takes_s, self.answers = 0, 0.0, 10.0, False
        monkeypatch.setattr(integrations, "deliver", self.deliver)
        monkeypatch.setattr(outbound_webhooks.time, "monotonic", lambda: self.now)
        monkeypatch.setattr(outbound_webhooks, "alert", lambda *a, **k: None)

    async def deliver(self, **_: Any) -> integrations.DeliveryResult:
        self.asked += 1
        self.now += self.takes_s
        return integrations.DeliveryResult(
            delivered=self.answers,
            status_code=200 if self.answers else None,
            error=None if self.answers else "ReadTimeout",
        )


async def test_a_crm_that_never_answers_does_not_keep_the_workers_places(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    crm = _Receiver(monkeypatch)
    tenant_id, _, _ = await _make_tenant("owner")
    dead, other = await _endpoint(tenant_id), await _endpoint(tenant_id)
    events = [await _queued(tenant_id, dead) for _ in range(20)]
    for message_id, payload in events:
        await deliver_outbound_webhook(
            {"job_id": f"deliver_outbound_webhook:{message_id}", "job_try": 1}, payload
        )
    assert crm.asked == outbound_webhooks.UNANSWERED_MOST, "each holds a place for ten seconds"
    # The rest are kept, with every attempt they were promised.
    row = await _row(events[-1][1]["delivery_id"])
    assert (row.status, row.attempts, row.reason) == ("retrying", 0, "ReadTimeout")
    waits = (row.next_attempt_at - datetime.now(UTC)).total_seconds()
    assert outbound_webhooks.LEFT_ALONE_S - 60 < waits < 2 * outbound_webhooks.LEFT_ALONE_S
    # Another destination of the same client is tried as ever.
    _, elsewhere = await _queued(tenant_id, other)
    await deliver_outbound_webhook({"job_try": 1}, elsewhere)
    assert crm.asked == outbound_webhooks.UNANSWERED_MOST + 1
    # Its time over, it answers, and everything goes.
    await get_redis().delete(outbound_webhooks._unanswered_key(dead))
    crm.answers = True
    for _, payload in events[-5:]:
        await deliver_outbound_webhook({"job_try": 1}, {**payload, "attempt": 1})
    assert (await _row(events[-1][1]["delivery_id"])).status == "delivered"


async def test_a_refusal_at_once_or_one_slow_answer_is_no_reason_to_wait(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    crm = _Receiver(monkeypatch)
    crm.takes_s = 0.1
    tenant_id, _, _ = await _make_tenant("owner")
    endpoint = await _endpoint(tenant_id)
    for _ in range(8):
        await deliver_outbound_webhook({"job_try": 1}, (await _queued(tenant_id, endpoint))[1])
    assert crm.asked == 8
    crm.takes_s, crm.answers = 9.0, True
    for _ in range(8):
        await deliver_outbound_webhook({"job_try": 1}, (await _queued(tenant_id, endpoint))[1])
    assert crm.asked == 16


async def test_a_teams_caller_alerts_do_not_use_up_everybodys_emails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    told: list[str] = []
    monkeypatch.setattr(team_alerts, "alert", lambda _stage, code, **_: told.append(code))
    monkeypatch.setattr(team_alerts, "TEAM_EMAILS_A_DAY", 3)
    team = await _team()
    contact_id = await _verified_contact(team)
    queued = []
    for _ in range(5):
        call_id = await _call(team)
        async with tenant_session(team.tenant_id) as session:
            queued.append(
                await team_alerts._queue(
                    session,
                    tenant_id=team.tenant_id,
                    agent_id=team.agent_id,
                    call_id=call_id,
                    contact_id=contact_id,
                    trigger="after_call",
                    reasons=[],
                )
            )
    assert queued == [True, True, True, False, False]
    assert set(told) == {"team_alert_emails_day_used"}


async def test_the_trials_share_of_the_ai_brake_stops_trials_and_nobody_who_pays(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    told: list[str] = []
    monkeypatch.setattr(ai_quota, "alert", lambda _stage, code, **_: told.append(code))
    monkeypatch.setattr(
        ai_quota, "_trials_share_key", lambda month: f"whyb:test:trials:{run}:{month}"
    )
    run = uuid.uuid4().hex
    trial, _, _ = await _make_tenant("owner")
    paying, _, _ = await _make_tenant("owner")

    async def on_trial(_session: Any, *, tenant_id: uuid.UUID) -> bool:
        return tenant_id == trial

    monkeypatch.setattr("apps.api.billing.trials.trial_billing_active", on_trial)
    month = ai_quota.current_billing_month()

    async def count(tenant_id: uuid.UUID, inr: Decimal) -> None:
        async with tenant_session(tenant_id) as session:
            await ai_quota._count_trials_share(
                session, tenant_id=tenant_id, month=month, amount=inr
            )

    async def refused(tenant_id: uuid.UUID) -> set[str]:
        said = set()
        for gate in (ai_quota.require_ai_assist, require_copilot_fair_use):
            async with tenant_session(tenant_id) as session:
                try:
                    await gate(session, tenant_id=tenant_id)
                except ProblemError as exc:
                    said.add(exc.code)
        return said

    await count(paying, ai_quota.TRIALS_AI_SHARE_INR * 2)
    await count(trial, ai_quota.TRIALS_AI_SHARE_INR - 1)
    assert await refused(trial) == set() and told == []
    await count(trial, Decimal(2))
    await count(trial, Decimal(2))
    assert told == ["ai_trials_share_used"], "said once, on the crossing"
    assert await refused(trial) == {"ai_help_trials_paused"}
    assert await refused(paying) == set()
    assert ai_quota.TRIALS_AI_SHARE_INR < ai_quota.PLATFORM_AI_BRAKE_INR / 2


async def test_a_count_of_the_trials_share_that_cannot_be_kept_or_read_stops_nobody(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def away() -> Any:
        raise RedisConnectionError

    async def on_trial(_session: Any, *, tenant_id: uuid.UUID) -> bool:
        return True

    trial, _, _ = await _make_tenant("owner")
    monkeypatch.setattr("apps.api.billing.trials.trial_billing_active", on_trial)
    monkeypatch.setattr(ai_quota, "get_redis", away)
    async with tenant_session(trial) as session:
        await ai_quota._count_trials_share(
            session,
            tenant_id=trial,
            month=ai_quota.current_billing_month(),
            amount=ai_quota.TRIALS_AI_SHARE_INR,
        )
        assert await ai_quota.trials_share_used(session, tenant_id=trial) is False
    said = {record.message for record in caplog.records}
    assert {"ai_trials_share_uncounted", "ai_trials_share_unread"} <= said


async def test_pip_writes_so_many_answers_at_once_for_one_account() -> None:
    account, other = uuid.uuid4(), uuid.uuid4()
    runs = []
    for _ in range(run_control.ANSWERS_AT_ONCE):
        run_control.admit_answer(account)
        runs.append(run_control.RunControl(owner="x", run_id=uuid.uuid4(), tenant_id=account))
    # Asked together, none begun: counted all the same.
    with pytest.raises(ProblemError) as many:
        run_control.admit_answer(account)
    assert many.value.code == "copilot_answers_under_way"
    run_control.admit_answer(other)
    for run in runs:
        await run.open()
    with pytest.raises(ProblemError):
        run_control.admit_answer(account)
    await runs.pop().close()
    run_control.admit_answer(account)
    for run in runs:
        await run.close()
    run_control._ADMITTED.clear()


async def test_samples_are_spoken_a_few_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    now = most = 0

    async def speak(**_: Any) -> Any:
        nonlocal now, most
        now, most = now + 1, max(most, now + 1)
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        now -= 1
        return object()

    monkeypatch.setattr(sarvam_voices, "speak", speak)
    monkeypatch.setattr(pipecat, "clear_voice_of", lambda _voice: "anushka")
    monkeypatch.setattr("apps.api.engine.voice_levels.levelled", lambda audio, **_: audio)
    engine = pipecat.PipecatEngine()
    await asyncio.gather(
        *(engine.preview_own_key_voice(voice_id="v", text="x", language="te-IN") for _ in range(12))
    )
    assert most == pipecat.SAMPLES_AT_ONCE


async def test_an_accounts_files_have_a_days_count_and_a_size(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant("owner")

    async def code(byte_size: int = 1) -> str | None:
        async with tenant_session(tenant_id) as session:
            try:
                await uploads.assert_account_has_room(
                    session, tenant_id=tenant_id, byte_size=byte_size
                )
            except ProblemError as exc:
                return exc.code
        return None

    source_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO kb_sources (id, tenant_id, kind, name, uri, version, status, "
                "created_at, updated_at) VALUES (:s, :t, 'file', 'Prices', 'p.pdf', 1, 'approved', "
                "now(), now())"
            ),
            {"s": source_id, "t": tenant_id},
        )
        await session.execute(
            text(
                "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, original_key, "
                "original_filename, original_bytes, original_sha256, content_type, ingest_status, "
                "created_at, updated_at) VALUES (:i, :t, :s, 'pdf', 'k', 'p.pdf', 700, 'x', "
                "'application/pdf', 'received', now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id, "s": source_id},
        )
    monkeypatch.setattr(uploads, "MAX_KEPT_BYTES", 1000)
    assert await code(300) is None
    assert await code(301) == "kb_storage_full"
    monkeypatch.setattr(uploads, "MAX_UPLOADS_A_DAY", 1)
    assert await code() == "kb_uploads_day_used"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE kb_uploads SET created_at = created_at - interval '25 hours'")
        )
    assert await code() is None


async def test_one_login_opens_ten_businesses_in_a_month(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(signup, "SIGNUPS_PER_USER_PER_HOUR", 1_000)
    monkeypatch.setattr(signup, "SIGNUPS_PER_IP_PER_HOUR", 1_000)
    login, ip = uuid.uuid4(), f"2001:db8:{uuid.uuid4().hex[:4]}::1"
    for _ in range(signup.SIGNUPS_PER_USER_PER_MONTH):
        await signup.assert_signup_quota(user_id=login, ip=ip)
    with pytest.raises(ProblemError) as refused:
        await signup.assert_signup_quota(user_id=login, ip=ip)
    assert refused.value.code == "rate_limited"
    await signup.assert_signup_quota(user_id=uuid.uuid4(), ip=ip)


async def test_an_accounts_lists_have_a_size_all_campaigns_together(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    team = await _team()
    monkeypatch.setattr(campaigns, "MAX_PEOPLE_IN_LISTS", 3)

    async def add(campaign_id: uuid.UUID, *last: int) -> int:
        async with tenant_session(team.tenant_id) as session:
            added = await campaigns.add_contacts(
                session,
                tenant_id=team.tenant_id,
                campaign_id=campaign_id,
                contacts=[{"phone": f"+91900000000{n}"} for n in last],
            )
        return int(added["added"])

    made = []
    for name in ("One", "Two"):
        async with tenant_session(team.tenant_id) as session:
            made.append(uuid7())
            await session.execute(
                text(
                    "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification) "
                    "VALUES (:i, :t, :a, :n, 'service')"
                ),
                {"i": made[-1], "t": team.tenant_id, "a": team.agent_id, "n": name},
            )
    assert await add(made[0], 1, 2) == 2
    with pytest.raises(ProblemError) as full:
        await add(made[1], 3, 4)
    assert full.value.code == "campaign_lists_full"
    assert await add(made[1], 3) == 1
