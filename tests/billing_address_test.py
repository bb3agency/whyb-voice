"""An owner changes where their account's billing goes (D-1232), through the real routes: the code
to their own login, the code to the new address, and what is told and recorded."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing.invoice import build_invoice
from apps.api.compliance.audit import write_audit
from apps.api.core.ratelimit import resolve_rule
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.notifications import email_events
from apps.api.tenancy import billing_address
from apps.workers import account_closure, billing_address_code
from arq import Retry
from redis.exceptions import ConnectionError as RedisDown
from sqlalchemy import text
from tests.account_closed_by_its_owner_2026_12_26_test import Owner, _person
from tests.account_ending_walk_2026_12_25_test import Mailbox
from tests.impersonation_grant_test import view_as_headers
from tests.number_holds_test import _tenant
from tests.tenant_closure_test import _admin, _audit_actions, _client, _code

pytestmark = [pytest.mark.rls]

PATH = "/v1/billing-address"
OLD = "old-books@example.in"


@pytest.fixture
def box(monkeypatch: pytest.MonkeyPatch) -> Mailbox:
    sent = Mailbox()
    monkeypatch.setattr(billing_address_code, "get_transport", lambda _purpose: sent)
    return sent


def _new() -> str:
    return f"accounts-{uuid.uuid4().hex[:10]}@example.in"


async def _owner(*, old: str | None = OLD) -> Owner:
    tenant_id, _ = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = :e WHERE id = :t"),
            {"e": old, "t": tenant_id},
        )
    return await _person(tenant_id)


async def _get(owner: Owner) -> Any:
    async with _client() as http:
        answer = await http.get(PATH, headers=owner.headers, cookies=owner.cookies)
    assert answer.status_code == 200, answer.text
    return answer.json()


async def _ask(owner: Owner, address: str, *, prove: bool = True) -> Any:
    action = f"change_billing_address:{owner.slug}"
    if prove:
        await owner.enter_code(action)
    async with _client() as http:
        return await http.post(
            PATH,
            json={"address": address},
            headers={**owner.headers, "X-Confirm-Action": action},
            cookies=owner.cookies,
        )


async def _post(owner: Owner, tail: str, body: dict[str, str] | None = None) -> Any:
    async with _client() as http:
        return await http.post(
            f"{PATH}/{tail}", json=body, headers=owner.headers, cookies=owner.cookies
        )


async def _promises(tenant_id: UUID, job: str) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :t ORDER BY created_at, id"
            ),
            {"job": job, "t": str(tenant_id)},
        )
        return [dict(row) for row in rows.scalars()]


async def _code_sent(tenant_id: UUID) -> str:
    return str((await _promises(tenant_id, billing_address.CODE_JOB))[-1]["code"])


async def _another_minute(tenant_id: UUID) -> None:
    from apps.api.core.redis import get_redis

    await get_redis().delete(f"whyb:billing-address:just-sent:{tenant_id}")


async def _block(address: str, state: str) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO email_suppressions (id, address, state, last_event, last_event_at, "
                "blocked_at, created_at, updated_at) VALUES (gen_random_uuid(), :a, :s, 'x', "
                "now(), now(), now(), now())"
            ),
            {"a": address, "s": state},
        )


async def _blocked(address: str) -> bool:
    async with untenanted_session() as session:
        return bool(await email_events.blocked_among(session, [address]))


async def test_the_new_address_is_used_only_once_its_code_is_entered(box: Mailbox) -> None:
    owner, new = await _owner(), _new()
    assert await _get(owner) == {
        "address": OLD,
        "problem": None,
        "left_the_team": False,
        "pending": None,
    }

    asked = await _ask(owner, new)
    assert asked.status_code == 200, asked.text
    assert asked.json()["address"] == OLD, "nothing changes before the code"
    assert asked.json()["pending"]["address"] == new
    payload = (await _promises(owner.tenant_id, billing_address.CODE_JOB))[-1]
    assert new not in str(payload), "the queue does not hold the address"
    assert await billing_address_code.send_billing_address_code({"job_try": 1}, payload) == "sent"
    assert [mail["to"] for mail in box.sent] == [new]
    assert payload["code"] in box.sent[0]["body"]

    used = await _post(owner, "confirm", {"code": payload["code"]})
    assert used.status_code == 200, used.text
    assert (used.json()["address"], used.json()["pending"]) == (new, None)

    # The replaced address is told, as when an operator changes it, and both facts are recorded.
    told = await _promises(owner.tenant_id, account_closure.NOTICE_JOB)
    assert [(p["event"], p["to"]) for p in told] == [("notice_address_changed", OLD)]
    actions = await _audit_actions(owner.tenant_id)
    assert {"organization.billing_email_changed", "organization.billing_email_proved"} <= set(
        actions
    )
    # The invoice made from now on carries it.
    async with tenant_session(owner.tenant_id) as session:
        invoice = await build_invoice(
            session, tenant_id=owner.tenant_id, month=datetime.now(UTC).strftime("%Y-%m")
        )
    assert new in str(invoice)
    # The same code opens nothing a second time.
    again = await _post(owner, "confirm", {"code": payload["code"]})
    assert _code(again) == "billing_code_expired"
    assert await billing_address_code.send_billing_address_code({"job_try": 1}, payload) == (
        "not_needed"
    )


async def test_asking_needs_a_code_typed_for_it_and_an_owner_of_this_account() -> None:
    owner = await _owner()
    refused = await _ask(owner, _new(), prove=False)
    assert refused.status_code == 403
    assert _code(refused) == "reauthentication_required"

    staff = await _person(owner.tenant_id, role="staff")
    async with _client() as http:
        read = await http.get(PATH, headers=staff.headers, cookies=staff.cookies)
        ours = await http.get(PATH, headers=await view_as_headers(http, await _admin(), owner.slug))
    assert read.status_code == 403
    assert ours.status_code in (401, 403)
    assert await _promises(owner.tenant_id, billing_address.CODE_JOB) == []


async def test_wrong_codes_are_counted_and_end_the_change() -> None:
    owner, new = await _owner(), _new()
    await _ask(owner, new)
    right = await _code_sent(owner.tenant_id)
    wrong = "000000"
    for _ in range(billing_address.CODE_MAX_ATTEMPTS):
        assert _code(await _post(owner, "confirm", {"code": wrong})) == "billing_code_wrong"
    assert _code(await _post(owner, "confirm", {"code": right})) == "billing_code_used_up"
    assert _code(await _post(owner, "confirm", {"code": right})) == "billing_code_expired"
    assert (await _get(owner))["address"] == OLD


async def test_a_code_proves_only_the_address_it_was_sent_to() -> None:
    owner, first, second = await _owner(), _new(), _new()
    await _ask(owner, first)
    stale = await _code_sent(owner.tenant_id)
    await _another_minute(owner.tenant_id)
    # Past the route, whose own code may be asked for once a minute.
    async with tenant_session(owner.tenant_id) as session:
        await billing_address.ask(session, tenant_id=owner.tenant_id, address=second)
    assert _code(await _post(owner, "confirm", {"code": stale})) == "billing_code_wrong"
    fresh = await _code_sent(owner.tenant_id)
    assert (await _post(owner, "confirm", {"code": fresh})).json()["address"] == second


async def test_another_code_waits_a_minute_and_an_hour_has_a_limit() -> None:
    owner = await _owner()
    assert _code(await _post(owner, "resend")) == "billing_code_expired", "nothing is waiting"
    await _ask(owner, _new())
    assert _code(await _post(owner, "resend")) == "billing_code_just_sent"
    for _ in range(billing_address.MAX_CODES_PER_HOUR - 1):
        await _another_minute(owner.tenant_id)
        assert (await _post(owner, "resend")).status_code == 200
    await _another_minute(owner.tenant_id)
    assert _code(await _post(owner, "resend")) == "billing_codes_too_many"
    for path in (PATH, f"{PATH}/resend"):
        assert resolve_rule(path, "POST").profile == "costly"


async def test_the_address_in_use_already_is_not_sent_a_code() -> None:
    owner = await _owner()
    assert _code(await _ask(owner, OLD.upper())) == "billing_address_same"


async def test_an_account_with_no_address_gets_one_and_tells_nobody_else() -> None:
    owner, new = await _owner(old=None), _new()
    await _ask(owner, new)
    used = await _post(owner, "confirm", {"code": await _code_sent(owner.tenant_id)})
    assert used.json()["address"] == new
    assert await _promises(owner.tenant_id, account_closure.NOTICE_JOB) == []


@pytest.mark.parametrize("state", ["complaint", "suppressed"])
async def test_an_address_that_asked_for_no_email_is_not_opened_by_typing_it(state: str) -> None:
    owner, new = await _owner(), _new()
    await _block(new, state)
    assert _code(await _ask(owner, new)) == "email_address_not_confirmed"
    assert await _blocked(new)


async def test_a_bounce_is_tried_again_and_a_proved_address_can_be_opened_later() -> None:
    owner, new = await _owner(), _new()
    await _block(new, "hard_bounce")
    assert (await _ask(owner, new)).status_code == 200
    assert not await _blocked(new), "the code could not have left"
    await _post(owner, "confirm", {"code": await _code_sent(owner.tenant_id)})

    # Its reader showed it is theirs, so an owner may ask us to try again after a complaint.
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE email_suppressions SET state = 'complaint', blocked_at = now() "
                "WHERE address = :a"
            ),
            {"a": new},
        )
    assert (await _get(owner))["problem"] == "spam"
    async with _client() as http:
        retried = await http.post(
            "/v1/notifications/email-health/retry",
            json={"address": new},
            headers=owner.headers,
            cookies=owner.cookies,
        )
    assert retried.status_code == 200, retried.text
    assert not await _blocked(new)


async def test_an_address_our_people_typed_is_not_a_proved_one() -> None:
    """The proof goes with the change it stood beside."""
    owner, new = await _owner(), _new()
    await _ask(owner, new)
    await _post(owner, "confirm", {"code": await _code_sent(owner.tenant_id)})
    async with tenant_session(owner.tenant_id) as session:
        assert new in await email_events.confirmed_addresses(session, owner.tenant_id)
        # An operator's change, or an invitation readdressed (`admin/routes`).
        await write_audit(
            session,
            action="organization.billing_email_changed",
            actor_type="system",
            tenant_id=owner.tenant_id,
        )
        assert new not in await email_events.confirmed_addresses(session, owner.tenant_id)


async def test_a_mail_server_that_refuses_is_tried_again_then_reported(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Refuses:
        def send(self, **_: Any) -> bool:
            return False

    monkeypatch.setattr(billing_address_code, "get_transport", lambda _purpose: Refuses())
    alarms: list[str] = []
    monkeypatch.setattr(
        billing_address_code, "alert", lambda _stage, code, **_: alarms.append(code)
    )
    owner = await _owner()
    await _ask(owner, _new())
    payload = (await _promises(owner.tenant_id, billing_address.CODE_JOB))[-1]
    with pytest.raises(Retry):
        await billing_address_code.send_billing_address_code({"job_try": 1}, payload)
    assert alarms == []
    last = await billing_address_code.send_billing_address_code({"job_try": 99}, payload)
    assert last.startswith("exhausted")
    assert alarms == ["billing_address_code_exhausted"]


async def test_a_store_that_does_not_answer_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner = await _owner()

    class Down:
        def __getattr__(self, _name: str) -> Any:
            async def call(*_: Any, **__: Any) -> Any:
                raise RedisDown("no route")

            return call

    monkeypatch.setattr(billing_address, "get_redis", lambda: Down())
    answer = await _post(owner, "confirm", {"code": "123456"})
    assert answer.status_code == 503
    assert _code(answer) == "billing_address_unavailable"
    async with tenant_session(owner.tenant_id) as session:
        kept = await session.scalar(text("SELECT billing_email FROM organizations"))
    assert kept == OLD
