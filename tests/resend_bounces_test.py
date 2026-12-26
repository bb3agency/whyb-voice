"""Resend's bounce webhook end to end (D-1130): signed receipt, dedupe, the per-address state,
the send-time skip, the owner's line and its retry, and that one account cannot reach another's
addresses.

CONCURRENCY: every test uses its own addresses and tenants.
"""

from __future__ import annotations

import json
import time
import uuid
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.core.email_suppression import blocked_state
from apps.api.core.settings import get_settings
from apps.api.core.transport import ResendTransport, get_transport
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.api.notifications import resend_hook_routes, svix
from apps.workers import email_events as email_job
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from whyb_shared.config import EmailPurpose

SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://api")


def _address() -> str:
    return f"owner-{uuid.uuid4().hex[:10]}@bounce.example"


def _payload(kind: str, address: str, **data: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"email_id": str(uuid.uuid4()), "to": [address], "subject": "Hot lead"}
    if kind.startswith("suppression."):
        body = {"id": str(uuid.uuid4()), "email": address, "origin": "bounce"}
    body.update(data)
    return {"type": kind, "created_at": "2026-12-18T10:00:00.000Z", "data": body}


def _signed(body: bytes, *, msg_id: str | None = None, secret: str = SECRET) -> dict[str, str]:
    stamp = int(time.time())
    msg = msg_id or f"msg_{uuid.uuid4().hex}"
    return {
        "svix-id": msg,
        "svix-timestamp": str(stamp),
        "svix-signature": svix.sign(secret=secret, msg_id=msg, timestamp=stamp, body=body),
        "content-type": "application/json",
    }


@pytest.fixture
def resend_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "resend_webhook_secret", SECRET)


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []

    async def capture(job: str, payload: dict[str, Any], **kw: Any) -> str:
        assert job == resend_hook_routes.EVENT_JOB
        jobs.append(payload)
        return "job"

    monkeypatch.setattr(resend_hook_routes, "enqueue", capture)
    return jobs


@pytest.fixture
def alarms(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    raised: list[tuple[str, dict[str, Any]]] = []

    def capture(stage: str, code: str, **kw: Any) -> None:
        raised.append((code, kw))

    monkeypatch.setattr(email_job, "alert", capture)
    return raised


async def _state(address: str) -> str | None:
    async with untenanted_session() as session:
        value = (
            await session.execute(
                text("SELECT state FROM email_suppressions WHERE address = :a"), {"a": address}
            )
        ).scalar()
    return None if value is None else str(value)


async def _deliver(payload: dict[str, Any], **headers: str) -> httpx.Response:
    body = json.dumps(payload).encode()
    async with _client() as http:
        return await http.post(
            resend_hook_routes.PATH, content=body, headers=_signed(body) | headers
        )


async def _run_job(payload: dict[str, Any]) -> str:
    return await email_job.record_email_event({"job_try": 1}, payload)


# --- the receiver --------------------------------------------------------------------------


async def test_a_signed_bounce_is_claimed_once_and_queued_without_its_subject(
    resend_secret: None, queued: list[dict[str, Any]]
) -> None:
    address = _address()
    payload = _payload("email.bounced", address, bounce={"type": "Permanent", "subType": "General"})
    body = json.dumps(payload).encode()
    headers = _signed(body)
    async with _client() as http:
        first = await http.post(resend_hook_routes.PATH, content=body, headers=headers)
        again = await http.post(resend_hook_routes.PATH, content=body, headers=headers)
    assert first.status_code == 200, first.text
    assert first.json() == {"accepted": True, "duplicate": False}
    assert again.json() == {"accepted": True, "duplicate": True}
    assert len(queued) == 1
    assert "subject" not in queued[0]["event"]["data"]
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT count(*) FROM webhook_inbox_events WHERE provider = 'resend' "
                    "AND event_key = :k"
                ),
                {"k": headers["svix-id"]},
            )
        ).scalar_one()
    assert rows == 1


async def test_a_bad_or_stale_signature_is_refused(
    resend_secret: None, queued: list[dict[str, Any]]
) -> None:
    payload = _payload("email.bounced", _address())
    body = json.dumps(payload).encode()
    forged = _signed(body, secret="whsec_plJ3nmyCDGBKInavdOK15jsl")
    stale = _signed(body)
    old = int(stale["svix-timestamp"]) - svix.TOLERANCE_S - 60
    stale["svix-timestamp"] = str(old)
    stale["svix-signature"] = svix.sign(
        secret=SECRET, msg_id=stale["svix-id"], timestamp=old, body=body
    )
    async with _client() as http:
        for headers in (forged, stale, {"content-type": "application/json"}):
            response = await http.post(resend_hook_routes.PATH, content=body, headers=headers)
            assert response.status_code == 401, response.text
    assert queued == []


async def test_no_secret_installed_refuses_with_a_503_that_says_what_to_do(
    monkeypatch: pytest.MonkeyPatch, queued: list[dict[str, Any]]
) -> None:
    monkeypatch.setattr(get_settings(), "resend_webhook_secret", None)
    response = await _deliver(_payload("email.bounced", _address()))
    assert response.status_code == 503
    assert response.json()["type"].endswith("/resend_webhook_not_configured")
    assert "Platform configuration, Keys" in response.json()["remediation"]
    assert queued == []


async def test_an_event_we_do_not_act_on_is_answered_and_not_queued(
    resend_secret: None, queued: list[dict[str, Any]]
) -> None:
    response = await _deliver(_payload("email.opened", _address()))
    assert response.status_code == 200
    assert response.json() == {"accepted": False, "duplicate": False}
    assert queued == []


# --- the job ------------------------------------------------------------------------------


async def _through(payload: dict[str, Any], queued: list[dict[str, Any]]) -> str:
    response = await _deliver(payload)
    assert response.status_code == 200, response.text
    return await _run_job(queued.pop())


async def test_a_hard_bounce_blocks_and_alarms_once_and_a_soft_one_does_not_undo_it(
    resend_secret: None,
    queued: list[dict[str, Any]],
    alarms: list[tuple[str, dict[str, Any]]],
) -> None:
    address = _address()
    hard = _payload("email.bounced", address, bounce={"type": "Permanent", "subType": "General"})
    await _through(hard, queued)
    assert await _state(address) == "hard_bounce"
    assert [code for code, _ in alarms] == ["email_address_bouncing"]
    assert address not in json.dumps(alarms)

    soft = _payload("email.bounced", address, bounce={"type": "Temporary", "subType": "General"})
    soft["created_at"] = "2026-12-18T11:00:00.000Z"
    await _through(soft, queued)
    assert await _state(address) == "hard_bounce"
    assert len(alarms) == 1


async def test_an_older_event_arriving_late_changes_nothing(
    resend_secret: None, queued: list[dict[str, Any]], alarms: list[Any]
) -> None:
    address = _address()
    removed = _payload("suppression.removed", address)
    removed["created_at"] = "2026-12-18T12:00:00.000Z"
    await _through(_payload("email.complained", address), queued)
    await _through(removed, queued)
    assert await _state(address) == "cleared"
    late = _payload("email.suppressed", address)
    late["created_at"] = "2026-12-18T09:00:00.000Z"
    await _through(late, queued)
    assert await _state(address) == "cleared"


@pytest.mark.parametrize(
    ("kind", "extra", "state"),
    [
        ("email.complained", {}, "complaint"),
        ("email.suppressed", {"suppressed": {"type": "OnAccountSuppressionList"}}, "suppressed"),
        ("email.delivery_delayed", {}, "delayed"),
        ("suppression.added", {"origin": "complaint"}, "complaint"),
    ],
)
async def test_each_event_type_lands_as_its_state(
    resend_secret: None,
    queued: list[dict[str, Any]],
    alarms: list[Any],
    kind: str,
    extra: dict[str, Any],
    state: str,
) -> None:
    address = _address()
    await _through(_payload(kind, address, **extra), queued)
    assert await _state(address) == state


async def test_a_delivery_clears_a_delay_and_a_failure_moves_nothing(
    resend_secret: None, queued: list[dict[str, Any]], alarms: list[Any]
) -> None:
    address = _address()
    await _through(_payload("email.delivery_delayed", address), queued)
    delivered = _payload("email.delivered", address)
    delivered["created_at"] = "2026-12-18T10:05:00.000Z"
    await _through(delivered, queued)
    assert await _state(address) == "cleared"
    other = _address()
    assert await _through(_payload("email.failed", other, failed={"reason": "quota"}), queued) == (
        "noted"
    )
    assert await _state(other) is None
    assert alarms == []


# --- the send-time skip -------------------------------------------------------------------


class _NoHttp:
    def __init__(self, *a: Any, **kw: Any) -> None:
        raise AssertionError("a suppressed address must not reach the provider")


async def _block(address: str, *, kind: str = "hard_bounce") -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO email_suppressions (id, address, state, last_event, last_event_at, "
                "blocked_at) VALUES (gen_random_uuid(), :a, :k, 'email.bounced', now(), now())"
            ),
            {"a": address, "k": kind},
        )


async def test_a_blocked_address_is_skipped_at_send_and_reported_not_delivered(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    address = _address()
    await _block(address)
    assert blocked_state(address.upper()) == "hard_bounce"
    monkeypatch.setattr(httpx, "Client", _NoHttp)
    guarded = ResendTransport("re_test", "alerts@whyb.test", honour_suppressions=True)
    assert guarded.send(to=address, subject="s", body="b") is False


async def test_get_transport_honours_suppressions_except_for_operator_alarms(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "email_provider", "resend")
    monkeypatch.setattr(settings, "resend_api_key", "re_test")
    monkeypatch.setattr(settings, "notifications_from", "support@whyb.test")
    alerts = get_transport(EmailPurpose.ALERTS)
    operator = get_transport(EmailPurpose.OPERATOR)
    assert isinstance(alerts, ResendTransport) and isinstance(operator, ResendTransport)
    assert alerts._honour_suppressions is True
    assert operator._honour_suppressions is False


def test_an_unreachable_database_sends_anyway(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        get_settings(), "database_url", "postgresql+psycopg://nobody:x@127.0.0.1:1/none"
    )
    assert blocked_state("someone@bounce.example") is None


# --- the owner's line and its retry -------------------------------------------------------


async def _owner_email(tenant_id: UUID) -> str:
    async with tenant_session(tenant_id) as session:
        value = (
            await session.execute(
                text(
                    "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id "
                    "WHERE m.role = 'owner'"
                )
            )
        ).scalar_one()
    return str(value).lower()


async def test_the_owner_sees_a_bouncing_address_and_can_try_it_again() -> None:
    tenant_id, _slug, token = await _make_tenant()
    address = await _owner_email(tenant_id)
    await _block(address)
    headers = {"Authorization": f"Bearer {token}"}
    async with _client() as http:
        shown = await http.get("/v1/notifications/email-health", headers=headers)
        assert shown.status_code == 200, shown.text
        assert shown.json()["bouncing"] == [
            {"address": address, "reason": "bounced", "since": shown.json()["bouncing"][0]["since"]}
        ]
        retried = await http.post(
            "/v1/notifications/email-health/retry", headers=headers, json={"address": address}
        )
        assert retried.status_code == 200, retried.text
        assert retried.json()["bouncing"] == []
    assert await _state(address) == "cleared"
    async with tenant_session(tenant_id) as session:
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE action = 'notification.email_retry' "
                    "AND tenant_id = :t"
                ),
                {"t": tenant_id},
            )
        ).scalar_one()
    assert audited == 1


async def test_one_account_neither_sees_nor_clears_another_accounts_address() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    _other_id, _other_slug, other_token = await _make_tenant()
    address = await _owner_email(tenant_id)
    await _block(address)
    headers = {"Authorization": f"Bearer {other_token}"}
    async with _client() as http:
        shown = await http.get("/v1/notifications/email-health", headers=headers)
        assert shown.json()["bouncing"] == []
        refused = await http.post(
            "/v1/notifications/email-health/retry", headers=headers, json={"address": address}
        )
    assert refused.status_code == 404
    assert refused.json()["type"].endswith("/email_address_unknown")
    assert await _state(address) == "hard_bounce"


async def test_the_owner_can_clear_everyone_the_account_is_waiting_for() -> None:
    """A colleague whose code never came, an invited person and a member of staff had no way out:
    none of them can press the button for themselves."""
    tenant_id, _slug, token = await _make_tenant()
    waiting, invited, staff = (_address() for _ in range(3))
    user = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email) VALUES (:id, :e)"), {"id": user, "e": staff}
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (gen_random_uuid(), :t, :u, 'staff')"
            ),
            {"t": tenant_id, "u": user},
        )
        await session.execute(
            text(
                "INSERT INTO team_alert_contacts (id, tenant_id, channel, address) "
                "VALUES (gen_random_uuid(), :t, 'email', :a)"
            ),
            {"t": tenant_id, "a": waiting},
        )
        await session.execute(
            text(
                "INSERT INTO invitations (id, tenant_id, email, role, token_hash) "
                "VALUES (gen_random_uuid(), :t, :a, 'staff', :h)"
            ),
            {"t": tenant_id, "a": invited.upper(), "h": uuid.uuid4().hex},
        )
    for address in (waiting, invited, staff):
        await _block(address)
    owner = {"Authorization": f"Bearer {token}"}
    url = "/v1/notifications/email-health"
    async with _client() as http:
        shown = await http.get(url, headers=owner)
        assert {b["address"] for b in shown.json()["bouncing"]} == {waiting, invited, staff}
        # Staff still see what is theirs, and not who the owner is adding.
        seen = await http.get(url, headers={"Authorization": f"Bearer dev:client:{user}"})
        for address in (waiting, invited, staff):
            answer = await http.post(f"{url}/retry", headers=owner, json={"address": address})
            assert answer.status_code == 200, answer.text
    assert answer.json()["bouncing"] == []
    assert [b["address"] for b in seen.json()["bouncing"]] == [staff], seen.text


@pytest.mark.parametrize("typed_as", ["invitation", "team_address"])
async def test_typing_an_address_does_not_undo_what_its_reader_told_our_email_service(
    typed_as: str,
) -> None:
    """A block is for every account, and any address can be typed as one of these two."""
    tenant_id, _slug, token = await _make_tenant()
    address = _address()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO invitations (id, tenant_id, email, role, token_hash) "
                "VALUES (gen_random_uuid(), :t, :a, 'staff', :h)"
                if typed_as == "invitation"
                else "INSERT INTO team_alert_contacts (id, tenant_id, channel, address) "
                "VALUES (gen_random_uuid(), :t, 'email', :a)"
            ),
            {"t": tenant_id, "a": address}
            | ({"h": uuid.uuid4().hex} if typed_as == "invitation" else {}),
        )
    await _block(address, kind="complaint")
    headers = {"Authorization": f"Bearer {token}"}
    async with _client() as http:
        shown = await http.get("/v1/notifications/email-health", headers=headers)
        refused = await http.post(
            "/v1/notifications/email-health/retry", headers=headers, json={"address": address}
        )
    assert [b["reason"] for b in shown.json()["bouncing"]] == ["blocked"]
    assert refused.json()["type"].endswith("/email_address_not_confirmed"), refused.text
    assert await _state(address) == "complaint"


async def test_somebody_who_signs_in_with_the_address_can_have_it_tried_again() -> None:
    tenant_id, _slug, token = await _make_tenant()
    address = await _owner_email(tenant_id)
    await _block(address, kind="complaint")
    headers = {"Authorization": f"Bearer {token}"}
    async with _client() as http:
        shown = await http.get("/v1/notifications/email-health", headers=headers)
        retried = await http.post(
            "/v1/notifications/email-health/retry", headers=headers, json={"address": address}
        )
    assert [b["reason"] for b in shown.json()["bouncing"]] == ["spam"]
    assert retried.status_code == 200, retried.text
    assert await _state(address) == "cleared"


async def _staff(tenant_id: uuid.UUID) -> uuid.UUID:
    user = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email) VALUES (:id, :e)"), {"id": user, "e": _address()}
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (gen_random_uuid(), :t, :u, 'staff')"
            ),
            {"t": tenant_id, "u": user},
        )
    return user


async def test_staff_are_not_shown_a_team_address_that_was_removed() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    kept, removed = _address(), _address()
    async with tenant_session(tenant_id) as session:
        for address, gone in ((kept, False), (removed, True)):
            await session.execute(
                text(
                    "INSERT INTO team_alert_contacts (id, tenant_id, channel, address, "
                    "verified_at, removed_at) VALUES (gen_random_uuid(), :t, 'email', :a, now(), "
                    "CASE WHEN :gone THEN now() END)"
                ),
                {"t": tenant_id, "a": address, "gone": gone},
            )
    user = await _staff(tenant_id)
    for address in (kept, removed):
        await _block(address)
    async with _client() as http:
        seen = await http.get(
            "/v1/notifications/email-health",
            headers={"Authorization": f"Bearer dev:client:{user}"},
        )
    assert [b["address"] for b in seen.json()["bouncing"]] == [kept], seen.text


async def test_an_address_goes_when_its_block_is_lifted_or_nobody_has_it_any_more() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    other_id, _other, _other_token = await _make_tenant()
    ours, shared = await _owner_email(tenant_id), _address()
    theirs, lifted, just_lifted, nobodys = (
        await _owner_email(other_id),
        _address(),
        _address(),
        _address(),
    )
    for each in (tenant_id, other_id):
        async with tenant_session(each) as session:
            await session.execute(
                text(
                    "INSERT INTO team_alert_contacts (id, tenant_id, channel, address) "
                    "VALUES (gen_random_uuid(), :t, 'email', :a)"
                ),
                {"t": each, "a": shared},
            )
    async with tenant_session(other_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = :a"), {"a": just_lifted}
        )
    for address in (ours, shared, theirs, lifted, just_lifted, nobodys):
        await _block(address)
    async with untenanted_session() as session:
        for address, ago in ((lifted, "29 hours"), (just_lifted, "1 hour")):
            await session.execute(
                text(
                    "UPDATE email_suppressions SET state = 'cleared', cleared_by = 'owner', "
                    "cleared_at = now() - CAST(:ago AS interval) WHERE address = :a"
                ),
                {"ago": ago, "a": address},
            )
    # The first account is erased: it is the only one that had `ours`.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned', deleted_at = now()")
        )

    await email_job.forget_email_blocks({})

    assert await _state(ours) is None
    assert await _state(nobodys) is None
    assert await _state(lifted) is None
    assert await _state(just_lifted) == "cleared", "an old bounce may still arrive late"
    assert await _state(theirs) == "hard_bounce"
    assert await _state(shared) == "hard_bounce", "another account still writes to it"


async def test_nothing_is_forgotten_while_an_account_is_unread(
    monkeypatch: pytest.MonkeyPatch, alarms: list[tuple[str, dict[str, Any]]]
) -> None:
    await _make_tenant()
    address = _address()
    await _block(address)

    class _Spent:
        def spent(self) -> bool:
            return True

    monkeypatch.setattr(email_job, "WalkBudget", _Spent)
    assert (await email_job.forget_email_blocks({})).endswith("unread")
    assert await _state(address) == "hard_bounce"
    assert [code for code, _ in alarms] == ["email_block_sweep_incomplete"]
