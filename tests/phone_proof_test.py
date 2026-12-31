"""A phone shows it is the caller's own before our agent rings it for a test (D-1304)."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

import pytest
from apps.api.agents import phone_proof
from apps.api.agents.trial_calls import own_number_ref
from apps.api.compliance import autodialer
from apps.api.db.session import tenant_session
from apps.api.ops import admin_warnings
from apps.workers.whatsapp import SendResult, SendStatus
from sqlalchemy import text
from tests.lead_dial_routes_test import _client, _dialable_tenant
from tests.outbound_consent_policy_test import _fresh_phone

pytestmark = [pytest.mark.rls]

OWN = "/v1/trial/own-number"


class _WhatsApp:
    """Our WhatsApp as the code sees it: whether the message is approved, and what went."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.approved = True
        self.takes = True
        self.sent: list[tuple[str, str]] = []

        async def can_go() -> bool:
            return self.approved

        async def send(destination: Any, key: str, variables: tuple[str, ...]) -> SendResult:
            assert key == "admin_code"
            if not self.takes:
                return SendResult(SendStatus.REJECTED, reason="not_on_whatsapp")
            self.sent.append((destination.to_e164, variables[0]))
            return SendResult(SendStatus.DELIVERED)

        monkeypatch.setattr(phone_proof, "codes_can_go", can_go)
        monkeypatch.setattr(admin_warnings, "send_whatsapp", send)


@pytest.fixture
def whatsapp(monkeypatch: pytest.MonkeyPatch) -> _WhatsApp:
    return _WhatsApp(monkeypatch)


async def _asks(headers: dict[str, str], path: str, **body: Any) -> Any:
    async with _client() as client:
        return await client.post(f"{OWN}{path}", headers=headers, json=body)


async def _rings(headers: dict[str, str], agent: Any, phone: str, *, ticked: bool = True) -> Any:
    async with _client() as client:
        return await client.post(
            "/v1/trial/calls",
            headers={**headers, "Idempotency-Key": uuid.uuid4().hex},
            json={"agent_id": str(agent), "number": phone, "number_is_mine": ticked},
        )


def _code(answer: Any) -> str:
    return str(answer.json()["type"]).rsplit("/", 1)[-1]


async def _no_wait(tenant_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE phone_proofs SET code_sent_at = now() - interval '2 minutes'")
        )


async def test_the_first_test_call_waits_for_a_code_and_the_next_does_not(
    whatsapp: _WhatsApp,
) -> None:
    tenant_id, agent, _slug, headers = await _dialable_tenant()
    phone = _fresh_phone()
    assert (await _asks(headers, "", number=phone)).json() == {
        "attested": False,
        "needs_code": True,
    }
    refused = await _rings(headers, agent, phone)
    assert refused.status_code == 422 and _code(refused) == phone_proof.NOT_PROVED_CODE

    assert (await _asks(headers, "/code", number=phone)).status_code == 204
    ((to, code),) = whatsapp.sent
    assert to == phone
    wrong = "000000" if code != "000000" else "111111"
    assert _code(await _asks(headers, "/confirm", number=phone, code=wrong)) == "phone_code_wrong"
    assert (await _asks(headers, "/confirm", number=phone, code=code)).status_code == 204
    # The same code again, from a second tab: it is proved, and that is all it asks.
    assert (await _asks(headers, "/confirm", number=phone, code=code)).status_code == 204
    assert (await _asks(headers, "", number=phone)).json()["needs_code"] is False
    assert _code_or_none(await _rings(headers, agent, phone)) != phone_proof.NOT_PROVED_CODE

    # Another account has shown nothing of this phone, and no number is kept.
    _other, _agent, _slug2, theirs = await _dialable_tenant()
    assert (await _asks(theirs, "", number=phone)).json()["needs_code"] is True
    async with tenant_session(tenant_id) as session:
        kept = await session.scalar(text("SELECT row_to_json(p)::text FROM phone_proofs p"))
    assert phone[3:] not in str(kept) and own_number_ref(tenant_id, phone) in str(kept)


def _code_or_none(answer: Any) -> str | None:
    return None if answer.status_code < 400 else _code(answer)


async def test_without_our_whatsapp_the_tick_stands_as_before(whatsapp: _WhatsApp) -> None:
    _tenant, agent, _slug, headers = await _dialable_tenant()
    phone, later = _fresh_phone(), _fresh_phone()
    whatsapp.approved = False
    assert (await _asks(headers, "", number=phone)).json()["needs_code"] is False
    assert _code_or_none(await _rings(headers, agent, phone)) != phone_proof.NOT_PROVED_CODE
    assert _code(await _asks(headers, "/code", number=phone)) == "phone_code_not_needed"
    # A number ticked before the first code could be sent keeps its word.
    whatsapp.approved = True
    assert (await _asks(headers, "", number=phone)).json() == {
        "attested": True,
        "needs_code": False,
    }
    assert (await _asks(headers, "", number=later)).json()["needs_code"] is True


async def test_a_call_without_the_tick_waits_for_the_code_too(
    whatsapp: _WhatsApp, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Whatever date the calling-number declaration is enforced from, which is an operator's
    setting about something else."""
    monkeypatch.setattr(autodialer, "enforced_from", lambda: date(2099, 1, 1))
    _tenant, agent, _slug, headers = await _dialable_tenant()
    phone = _fresh_phone()
    refused = await _rings(headers, agent, phone, ticked=False)
    assert refused.status_code == 422 and _code(refused) == phone_proof.NOT_PROVED_CODE

    await _asks(headers, "/code", number=phone)
    await _asks(headers, "/confirm", number=phone, code=whatsapp.sent[-1][1])
    proved = await _rings(headers, agent, phone, ticked=False)
    assert _code_or_none(proved) != phone_proof.NOT_PROVED_CODE


async def test_a_code_is_guessed_five_times_at_most(whatsapp: _WhatsApp) -> None:
    _tenant, _agent, _slug, headers = await _dialable_tenant()
    phone = _fresh_phone()
    assert _code(await _asks(headers, "/confirm", number=phone, code="123456")) == "phone_code_over"
    await _asks(headers, "/code", number=phone)
    code = whatsapp.sent[-1][1]
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(phone_proof.CODE_MAX_ATTEMPTS):
        assert _code(await _asks(headers, "/confirm", number=phone, code=wrong)) == (
            "phone_code_wrong"
        )
    assert _code(await _asks(headers, "/confirm", number=phone, code=code)) == "phone_code_over"


async def test_a_phone_is_sent_few_codes_whoever_asks(whatsapp: _WhatsApp) -> None:
    phone = _fresh_phone()
    accounts = [await _dialable_tenant() for _ in range(phone_proof.CODES_PER_NUMBER_A_DAY)]
    for _tenant, _agent, _slug, headers in accounts:
        assert (await _asks(headers, "/code", number=phone)).status_code == 204
    tenant_id, _agent, _slug, headers = accounts[0]
    assert _code(await _asks(headers, "/code", number=phone)) == "phone_code_just_sent"
    await _no_wait(tenant_id)
    refused = await _asks(headers, "/code", number=phone)
    assert _code(refused) == "phone_code_limit"
    assert len(whatsapp.sent) == phone_proof.CODES_PER_NUMBER_A_DAY
    # The refusal says to use the code they have, so that one still works.
    held = whatsapp.sent[0][1]
    assert (await _asks(headers, "/confirm", number=phone, code=held)).status_code == 204


async def test_a_code_that_never_left_can_be_asked_for_again_at_once(whatsapp: _WhatsApp) -> None:
    _tenant, _agent, _slug, headers = await _dialable_tenant()
    phone = _fresh_phone()
    whatsapp.takes = False
    assert _code(await _asks(headers, "/code", number=phone)) == "phone_code_not_sent"
    whatsapp.takes = True
    assert (await _asks(headers, "/code", number=phone)).status_code == 204
    unreadable = await _asks(headers, "/code", number="12")
    assert unreadable.status_code == 422


async def test_an_account_sees_no_other_accounts_proofs(whatsapp: _WhatsApp) -> None:
    mine, _agent, _slug, headers = await _dialable_tenant()
    theirs, _agent2, _slug2, _headers = await _dialable_tenant()
    await _asks(headers, "/code", number=_fresh_phone())
    for tenant_id, seen in ((mine, 1), (theirs, 0)):
        async with tenant_session(tenant_id) as session:
            assert await session.scalar(text("SELECT count(*) FROM phone_proofs")) == seen
