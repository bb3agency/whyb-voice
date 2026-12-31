"""An account's ending walked from the owner's side, through the real routes and jobs: a wallet
that ran dry, the closing, a change of mind, the second closing and the erasure. After each step,
what the owner is told and what is left."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from apps.api.admin.closure_routes import close_account_confirmation
from apps.api.billing.payments import CapturedPayment, credit_captured_payment
from apps.api.billing.service import record_entry
from apps.api.campaigns import number_holds as holds
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.team_alerts import departed
from apps.workers import account_closure, copilot_transcript, healer, kb_aggregation, maintenance
from apps.workers import number_holds as hold_jobs
from apps.workers.retention import execute_tenant_erasure
from apps.workers.trial_notices import notify_trial_minutes_used
from sqlalchemy import text
from tests.copilot_transcript_retention_test import _count, _live_session, _say
from tests.departed_alerts_test import _bill_to, _email_of, _removed_before_this_rule
from tests.lead_columns_test import _tenant as _lead_tenant
from tests.members_test import _colleague
from tests.number_holds_test import _no_trial, _outbox, _overdrawn, _rented, _tenant
from tests.tenant_closure_test import BASE, _admin, _client

pytestmark = [pytest.mark.rls]


class Mailbox:
    def __init__(self) -> None:
        self.sent: list[dict[str, str]] = []

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        self.sent.append({"to": to, "subject": subject, "body": " ".join(body.split())})
        return True


@pytest.fixture
def mailbox(monkeypatch: pytest.MonkeyPatch) -> Mailbox:
    box = Mailbox()
    monkeypatch.setattr(account_closure, "get_transport", lambda _purpose=None: box)
    monkeypatch.setattr(hold_jobs, "get_transport", lambda _purpose=None: box)
    return box


async def _close(token: str, tenant_id: UUID, *, grace_days: int = 30) -> None:
    async with _client() as http:
        answer = await http.post(
            BASE.format(tenant_id=tenant_id),
            json={"reason": "Closing the shop", "grace_days": grace_days},
            headers={
                "Authorization": f"Bearer {token}",
                "X-Confirm-Action": close_account_confirmation(tenant_id),
            },
        )
    assert answer.status_code == 200, answer.text


async def _reopen(token: str, tenant_id: UUID) -> None:
    async with _client() as http:
        answer = await http.delete(
            BASE.format(tenant_id=tenant_id), headers={"Authorization": f"Bearer {token}"}
        )
    assert answer.status_code == 200, answer.text


async def _read_mail(tenant_id: UUID, mailbox: Mailbox) -> list[dict[str, str]]:
    """Run every ending email queued since the last look, as the worker would."""
    mailbox.sent.clear()
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "UPDATE outbox_messages SET status = 'published' WHERE status = 'pending' "
                    "AND job = ANY(:jobs) AND payload->>'tenant_id' = :tid "
                    "RETURNING job, payload, created_at, id"
                ),
                {
                    "jobs": [account_closure.NOTICE_JOB, hold_jobs.NOTICE_JOB],
                    "tid": str(tenant_id),
                },
            )
        ).all()
    for job, payload, _at, _id in sorted(rows, key=lambda row: (row[2], row[3])):
        if job == hold_jobs.NOTICE_JOB:
            await hold_jobs.notify_number_hold({"job_try": 1}, dict(payload))
        else:
            await account_closure.notify_account_closed({"job_try": 1}, dict(payload))
    return list(mailbox.sent)


async def _run(tenant_id: UUID, sql: str, **params: Any) -> Any:
    async with tenant_session(tenant_id) as session:
        return await session.execute(text(sql), params)


async def test_an_owner_closes_changes_their_mind_and_closes_again(
    mailbox: Mailbox, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(holds, "trial_billing_active", _no_trial)
    token = await _admin()
    tenant_id, agent_id = await _tenant()
    number_id = await _rented(tenant_id, agent_id)
    owner, _ = await _colleague(tenant_id, role="owner")
    await _live_session(owner)
    await _say(tenant_id, owner)

    # The credit ran out and stayed out: the number is held, and credit is what keeps it.
    await _overdrawn(tenant_id, days=8)
    await hold_jobs.settle_tenant(tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    assert told and all("add credit" in mail["body"] for mail in told)

    # They close instead. Nobody can sign in to add credit now, so the way to keep the number
    # changed, and the owner hears that.
    await _close(token, tenant_id)
    await hold_jobs.settle_tenant(tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    assert {mail["subject"].split(" ", 1)[1] for mail in told} >= {"to your number have stopped"}
    kept = [mail for mail in told if mail["subject"] == "Calls to your number have stopped"]
    assert kept and all("we reopen your account" in mail["body"] for mail in kept)
    assert not any("add credit" in mail["body"] for mail in told)
    [closed, *_] = [mail for mail in told if "account is closed" in mail["subject"]]
    day = await _run(
        tenant_id,
        "SELECT to_char(erase_after AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY') "
        "FROM organizations",
    )
    assert f"erased on {day.scalar_one()} unless" in closed["body"]

    # What was typed to the assistant goes with the closing, though the owner is still signed in.
    assert await _count(tenant_id) == 2
    await copilot_transcript.sweep_ended_conversations({})
    assert await _count(tenant_id) == 0

    # A payment page left open is paid after the closing: a person is asked what to do with it.
    async with tenant_session(tenant_id) as session:
        await credit_captured_payment(
            session,
            payment=CapturedPayment(
                tenant_id=tenant_id,
                payment_id=f"pay_{uuid.uuid4().hex[:14]}",
                order_id=None,
                amount_inr=Decimal("2000.00"),
                currency="INR",
            ),
        )
    assert any(
        record.__dict__.get("code") == "payment_on_closed_account" for record in caplog.records
    )

    # The number is given up before its rent day, the top-up approval is withdrawn, and then the
    # owner comes back.
    await _run(
        tenant_id,
        "UPDATE phone_number_holds SET held_at = now() - interval '2 days', "
        "release_at = now() - interval '1 minute' WHERE ended_at IS NULL",
    )
    await _run(
        tenant_id,
        "INSERT INTO auto_recharge_settings (id, tenant_id, enabled, threshold_inr, amount_inr, "
        "monthly_cap_inr, mandate_status, created_at, updated_at) VALUES "
        "(:id, :tid, false, 100, 500, 5000, 'cancelled', now(), now())",
        id=uuid7(),
        tid=tenant_id,
    )
    await hold_jobs.settle_tenant(tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    assert {mail["subject"] for mail in told} == {"We released your phone number"}

    await _reopen(token, tenant_id)
    [first, *_rest] = await _read_mail(tenant_id, mailbox)
    assert "is open again" in first["subject"]
    assert "cannot be brought back" in first["body"]
    assert "Phone numbers page" in first["body"]
    assert "Your approval ended when the account closed" in first["body"]
    assert "answer your numbers again" not in first["body"]
    released = await _run(
        tenant_id, "SELECT released_at FROM phone_numbers WHERE id = :id", id=number_id
    )
    assert released.scalar_one() is not None

    # For good this time, with no wait: the sweep files it and the erasure runs.
    await _close(token, tenant_id, grace_days=0)
    [closed, *_] = await _read_mail(tenant_id, mailbox)
    assert "erased today" in closed["body"] and "cannot be undone" in closed["body"]
    assert "unless the account is reopened" not in closed["body"]
    assert "will email you the date" not in closed["body"]
    await account_closure.sweep_due_erasures({})
    [filed] = await _outbox("execute_tenant_erasure", tenant_id)
    assert (await execute_tenant_erasure({}, filed)).startswith("tenant erased")
    async with _client() as http:
        state = (
            await http.get(
                BASE.format(tenant_id=tenant_id), headers={"Authorization": f"Bearer {token}"}
            )
        ).json()
    assert state["erased_at"] is not None and state["restorable"] is False


async def test_a_reopened_account_whose_wallet_is_still_empty_is_told_to_add_credit(
    mailbox: Mailbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(holds, "trial_billing_active", _no_trial)
    token = await _admin()
    tenant_id, agent_id = await _tenant()
    await _rented(tenant_id, agent_id)
    await _overdrawn(tenant_id, days=8)
    await _run(
        tenant_id,
        "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status) "
        "VALUES (:id, :tid, :aid, 'Diwali', 'service', 'running')",
        id=uuid7(),
        tid=tenant_id,
        aid=agent_id,
    )
    await _close(token, tenant_id)
    await hold_jobs.settle_tenant(tenant_id)
    await _read_mail(tenant_id, mailbox)

    await _reopen(token, tenant_id)
    await hold_jobs.settle_tenant(tenant_id)

    told = await _read_mail(tenant_id, mailbox)
    about_the_number = [mail for mail in told if "number" in mail["subject"]]
    assert about_the_number and all("add credit" in mail["body"] for mail in about_the_number)
    # The campaign that was running waits for its owner, and the email says where to start it.
    [again, *_] = [mail for mail in told if "open again" in mail["subject"]]
    assert "One campaign is paused and will not call anyone" in again["body"]
    # Nothing was given up in the meantime, so nothing says so.
    assert not any("cannot be brought back" in mail["body"] for mail in told)


async def test_reopening_says_that_a_follow_up_is_paused(
    mailbox: Mailbox,
) -> None:
    from apps.api.follow_ups import runner
    from apps.api.follow_ups import service as follow_up_rows
    from tests.follow_ups_support import publish

    token = await _admin()
    tenant_id, _agent = await _tenant()
    follow_up_id = await publish(tenant_id, steps=[{"id": "s1", "kind": "end", "goal": False}])
    async with tenant_session(tenant_id) as session:
        row = await follow_up_rows.get(session, follow_up_id)
        assert row.live_version_id is not None
        await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=await runner.version(session, row.live_version_id),
            lead_id=None,
            phone_e164="+919000000089",
            trigger_ref="manual:ending",
        )
    await _close(token, tenant_id)
    await _read_mail(tenant_id, mailbox)
    await _reopen(token, tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    # This one, and "Call new leads", which every account is born with.
    assert told and all("2 Follow-ups are paused" in m["body"] for m in told)


async def test_a_suspended_account_reopened_is_told_it_still_cannot_call_out(
    mailbox: Mailbox,
) -> None:
    token = await _admin()
    tenant_id, _agent = await _tenant()
    async with _client() as http:
        stopped = await http.post(
            f"/v1/admin/tenants/{tenant_id}/status",
            json={"status": "suspended", "reason": "Complaints about its calls"},
            headers={"Authorization": f"Bearer {token}"},
        )
    assert stopped.status_code == 200, stopped.text
    await _close(token, tenant_id)
    await _read_mail(tenant_id, mailbox)
    await _reopen(token, tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    assert told and all("Outgoing calls are still paused" in mail["body"] for mail in told)


async def test_a_trial_used_up_on_a_closed_account_asks_nobody_for_credit() -> None:
    from apps.api.billing.trials import start_trial

    tenant_id, _agent = await _tenant()
    async with tenant_session(tenant_id) as session:
        trial = await start_trial(session, tenant_id=tenant_id, days=7, actor_user_id=None)
    await _close(await _admin(), tenant_id)
    payload = {"tenant_id": str(tenant_id), "trial_id": str(trial.id)}
    assert await notify_trial_minutes_used({"job_try": 1}, payload) == "account_closed"


async def test_an_owner_who_was_removed_hears_no_more_about_the_accounts_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The weekly digest of what callers asked, and the notices of a held line or planned work,
    leave the removed owner's address as every other notice about calls does."""
    t = await _lead_tenant()
    founder, _ = await _colleague(t.tenant_id, role="owner")
    theirs = await _email_of(founder)
    await _bill_to(t, theirs)
    await _removed_before_this_rule(t, founder)
    async with tenant_session(t.tenant_id) as session:
        staying = await departed.account_alert_address(session, tenant_id=t.tenant_id)
        await session.execute(
            text("UPDATE agents SET status = 'live' WHERE id = :a"), {"a": t.agent_id}
        )
    assert staying and staying != theirs

    sent: list[str] = []

    async def _insights(*_a: Any, **_kw: Any) -> Any:
        return type("I", (), {"patterns": (), "calls": 40})()

    async def _send(to: str, _email: Any) -> bool:
        sent.append(to)
        return True

    monkeypatch.setattr(kb_aggregation, "insights_for_agent", _insights)
    monkeypatch.setattr(kb_aggregation, "render_digest", lambda *_a, **_kw: "Prices: 12 calls")
    monkeypatch.setattr(kb_aggregation, "_send", _send)
    since, until = kb_aggregation.closed_week(datetime.now(UTC))
    target = kb_aggregation._Target(tenant_id=t.tenant_id, agent_id=t.agent_id)
    assert await kb_aggregation._digest_one(target, since=since, until=until) == "sent"
    assert sent == [staying]
    assert maintenance.account_recipients is account_closure.account_recipients
    assert not hasattr(healer, "_owner_emails")


async def test_warnings_that_calls_will_stop_reach_an_owner_who_is_still_there(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The owner who set the account up is removed; the billing address is still theirs. The
    credit running out, and top-ups ending because they left, are for whoever stayed."""
    from apps.workers import razorpay_jobs, wallet_alerts

    t = await _lead_tenant()
    founder, _ = await _colleague(t.tenant_id, role="owner")
    theirs = await _email_of(founder)
    await _bill_to(t, theirs)
    await _removed_before_this_rule(t, founder)
    async with tenant_session(t.tenant_id) as session:
        staying = await departed.account_alert_address(session, tenant_id=t.tenant_id)
        await session.execute(text("UPDATE organizations SET plan_tier = 'self_serve'"))

    box = Mailbox()
    monkeypatch.setattr(wallet_alerts, "get_transport", lambda _purpose=None: box)
    monkeypatch.setattr(razorpay_jobs, "get_transport", lambda _purpose=None: box)
    low = {"tenant_id": str(t.tenant_id), "level": "empty", "balance_inr": "0.00"}
    assert await wallet_alerts.notify_low_balance({"job_try": 1}, low) == "sent"
    ended = {"tenant_id": str(t.tenant_id), "kind": "mandate_ended", "reason": "They left."}
    assert await razorpay_jobs.send_payment_notice({"job_try": 1}, ended) == "sent"
    assert [mail["to"] for mail in box.sent] == [staying, staying] != [theirs, theirs]


async def test_reopening_switches_the_calls_about_bookings_off(mailbox: Mailbox) -> None:
    """FAILS IF: an account closed for weeks rings people about bookings the moment it is open
    again, before anybody looked at them and before its calendar is read."""
    from apps.workers.appointments import appointment_tick
    from tests.appointments_support import book, clinic, due_now, held, soon

    token = await _admin()
    tenant_id, _agent, _ = await clinic()
    await _colleague(tenant_id, role="owner")
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await _close(token, tenant_id)
    await _read_mail(tenant_id, mailbox)
    await _reopen(token, tenant_id)
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.call_booked_at, after.next_call_at, after.no_call_reason) == (None, None, "off")
    told = await _read_mail(tenant_id, mailbox)
    assert told and all("Calls about bookings are switched off" in m["body"] for m in told)

    # Nothing is said of bookings to an account that keeps none.
    other, _ = await _tenant()
    await _close(token, other)
    await _read_mail(other, mailbox)
    await _reopen(token, other)
    assert not any("bookings" in m["body"] for m in await _read_mail(other, mailbox))


async def test_a_booking_call_that_waited_at_the_closing_is_not_told_as_a_call_back(
    mailbox: Mailbox,
) -> None:
    """FAILS IF: the owner is sent to Call-backs for a call about a booking, which is not on that
    page, or the booking goes on promising the call."""
    from apps.workers.appointments import appointment_tick
    from tests.appointments_support import book, clinic, due_now, held, soon

    token = await _admin()
    tenant_id, _agent, _ = await clinic()
    await _colleague(tenant_id, role="owner")
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    assert (await held(tenant_id, row.id)).call_booked_at is not None
    await _close(token, tenant_id)
    await _read_mail(tenant_id, mailbox)
    await _reopen(token, tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    assert told and not any("Call-backs page" in m["body"] for m in told)
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.call_booked_at, after.next_call_at, after.no_call_reason) == (None, None, "off")


async def test_reopening_rings_nobody_promised_a_call_back_before_the_closing(
    mailbox: Mailbox,
) -> None:
    """FAILS IF: a call back booked before the account closed still rings after it reopens, or its
    owner is not told that somebody waits for a call they now make themselves."""
    from datetime import timedelta

    from apps.api.callbacks import service as callbacks
    from tests.callback_on_call_test import AT, _booked_call, _says

    token = await _admin()
    tenant_id, _, call_id, ahead = await _booked_call("cb_reopen")
    await _colleague(tenant_id, role="owner")
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(
            text("SELECT agent_id FROM calls WHERE id = :c"), {"c": call_id}
        )
        for key, at in (("lead-ingest:one", now), ("client-schedule:two", now + timedelta(days=9))):
            assert await callbacks.book(
                session,
                callback_id=uuid.uuid4(),
                tenant_id=tenant_id,
                agent_id=UUID(str(agent_id)),
                source_call_id=None,
                source_execution_id=key,
                lead_id=None,
                phone_e164="+919800000002",
                requested_at=at,
                booked_at=now,
                note=None,
                language=None,
            )
    await _close(token, tenant_id)
    await _read_mail(tenant_id, mailbox)
    await _reopen(token, tenant_id)

    async with tenant_session(tenant_id) as session:
        assert await callbacks.claim_due(session, now=AT + timedelta(days=1), limit=9) == []
        rows = await callbacks.list_callbacks(session, limit=9)
    assert {row["status"] for row in rows} == {"missed"}
    assert {row["last_refusal_reason"] for row in rows} == {callbacks.ACCOUNT_REOPENED_REASON}
    # The call that promised one says that the business owes it, and not that its day has gone by.
    assert ahead in {row["id"] for row in rows}
    assert await _says(tenant_id, call_id) == (
        "needs_you",
        "Call them back (due Fri 5 Dec 2031, 1:33 pm).",
        "business",
    )
    told = await _read_mail(tenant_id, mailbox)
    assert told and all("3 calls that were waiting were not made" in m["body"] for m in told)


@pytest.mark.parametrize("grace_days", [30, 0])
@pytest.mark.parametrize(
    ("credit", "said"),
    [("1234.50", "Unused credit: ₹1,234.50. You lose it. It is not paid back."), (None, None)],
)
async def test_the_closing_email_says_that_unused_credit_is_not_paid_back(
    credit: str | None, said: str | None, grace_days: int, mailbox: Mailbox
) -> None:
    """In the words of the screen that closes it (D-1375); nothing is said of credit there is
    none of."""
    tenant_id, _agent = await _tenant()
    if credit is not None:
        async with tenant_session(tenant_id) as session:
            await record_entry(
                session, tenant_id=tenant_id, delta=Decimal(credit), reason="grant", ref="gift"
            )
    await _close(await _admin(), tenant_id, grace_days=grace_days)
    (mail,) = [m for m in await _read_mail(tenant_id, mailbox) if "is closed" in m["subject"]]
    assert (said in mail["body"]) if said else ("credit" not in mail["body"])


def test_the_close_screen_says_the_same_words() -> None:
    screen = Path(
        "apps/web/src/app/c/[slug]/settings/close-account/CloseAccountScreen.tsx"
    ).read_text(encoding="utf-8")
    assert "You lose it. It is not paid back." in screen
