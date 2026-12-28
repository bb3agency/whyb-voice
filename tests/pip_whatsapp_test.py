"""Pip on WHYB Voice's own WhatsApp number (D-1320), from Meta's signed delivery to the answer.

Everything between is ours and runs as in production: the route, the sealed queue, the worker, the
loop, the approvals and the database. Meta and the model are the two fakes.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import time
import uuid
from collections.abc import AsyncIterator, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.billing import ai_quota
from apps.api.compliance.whatsapp_optin import read_alert_optin, record_alert_optin
from apps.api.copilot import service, whatsapp_links
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session, whatsapp_person_session
from apps.api.main import app
from apps.api.tenancy.members import remove_member
from apps.api.whatsapp import graph, own_inbox
from apps.api.whatsapp.webhooks import person_ref
from apps.workers import chat, pip_whatsapp
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.admin_security_test import _make_admin
from tests.conftest import make_tenant_with_pip, turn_pip_on_for_tests
from whyb_shared.engine import AZURE_OPENAI_DEFAULT_MODEL

SECRET = "app-secret-for-tests"
OUR_WABA, OUR_NUMBER_ID, OUR_NUMBER = "900000000000001", "900000000000002", "+919000000001"


class Meta:
    """Meta as our Graph client sees it: what we sent, in order."""

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []
        self.read: list[str] = []
        self.jobs: list[str] = []
        self.media: bytes | None = b""
        self.refuse: graph.GraphError | None = None

    @property
    def texts(self) -> list[str]:
        return [
            body["text"]["body"] if body["type"] == "text" else body["interactive"]["body"]["text"]
            for body in self.sent
        ]

    def buttons(self) -> dict[str, str]:
        """Title to id, of the last message that had any."""
        for body in reversed(self.sent):
            action = body.get("interactive", {}).get("action", {})
            if "buttons" in action:
                return {b["reply"]["title"]: b["reply"]["id"] for b in action["buttons"]}
            if "sections" in action:
                return {r["title"]: r["id"] for r in action["sections"][0]["rows"]}
        return {}


@pytest.fixture
def meta(monkeypatch: pytest.MonkeyPatch) -> Meta:
    fake = Meta()

    async def send(*, phone_number_id: str, token: str, message: dict[str, Any]) -> str:
        assert (phone_number_id, token) == (OUR_NUMBER_ID, "token")
        if fake.refuse is not None:
            raise fake.refuse
        fake.sent.append(message)
        return f"wamid.{len(fake.sent)}"

    async def read(*, phone_number_id: str, token: str, message_id: str) -> None:
        fake.read.append(message_id)

    async def download(**_kw: Any) -> bytes | None:
        return fake.media

    async def queued(job: str, payload: dict[str, Any], **_kw: Any) -> str:
        fake.jobs.append(payload["queue"])
        return "queued"

    async def never(*_a: Any, **_k: Any) -> bool:
        return False

    monkeypatch.setattr(graph, "send_message", send)
    monkeypatch.setattr(graph, "mark_read", read)
    monkeypatch.setattr(graph, "download_media", download)
    monkeypatch.setattr(own_inbox, "enqueue", queued)
    monkeypatch.setattr(pip_whatsapp, "enqueue", queued)
    monkeypatch.setattr(ai_quota, "platform_brake_tripped", never)
    for key, value in {
        "pip_whatsapp_enabled": True,
        "pip_whatsapp_number": OUR_NUMBER,
        "pip_whatsapp_voice_notes": False,
        "meta_app_secret": SECRET,
        "whatsapp_cloud_access_token": "token",
        "whatsapp_cloud_phone_number_id": OUR_NUMBER_ID,
        "whatsapp_cloud_account_id": OUR_WABA,
        "azure_openai_resource": "whyb-test",
        "azure_openai_api_key": "k",
        "azure_openai_deployment": "dep",
        "sarvam_api_key": None,
        "platform_llm_model": AZURE_OPENAI_DEFAULT_MODEL,
        "copilot_azure_fallback": True,
    }.items():
        monkeypatch.setattr(get_settings(), key, value, raising=False)
    return fake


def _phone() -> str:
    return f"+9198{uuid.uuid4().int % 10**8:08d}"


def _message(
    phone: str | None, *, user: str | None = None, at: int | None = None, **part: Any
) -> Any:
    said: dict[str, Any] = {
        "id": f"wamid.{uuid.uuid4().hex}",
        "timestamp": str(at or int(time.time())),
        **part,
    }
    if phone:
        said["from"] = phone.lstrip("+")
    if user:
        said["from_user_id"] = user
    return said


def _text(phone: str | None, words: str, **about: Any) -> Any:
    return _message(phone, type="text", text={"body": words}, **about)


def _tap(phone: str, tapped: str, title: str = "x") -> Any:
    reply = {"type": "button_reply", "button_reply": {"id": tapped, "title": title}}
    return _message(phone, type="interactive", interactive=reply)


async def _deliver(*messages: Any, waba: str = OUR_WABA, number: str = OUR_NUMBER_ID) -> Any:
    value = {"metadata": {"phone_number_id": number}, "messages": list(messages)}
    body = json.dumps(
        {
            "object": "whatsapp_business_account",
            "entry": [{"id": waba, "changes": [{"field": "messages", "value": value}]}],
        }
    ).encode()
    signed = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        response = await http.post(
            "/hooks/v1/meta/whatsapp",
            content=body,
            headers={"X-Hub-Signature-256": f"sha256={signed}", "Content-Type": "application/json"},
        )
    assert response.status_code == 200, response.text
    return response.json()


async def _write(meta: Meta, *messages: Any) -> None:
    """The person writes, Meta delivers, and the worker answers."""
    meta.sent.clear()
    meta.jobs.clear()
    await _deliver(*messages)
    for queue in dict.fromkeys(meta.jobs):
        await pip_whatsapp.answer_pip_whatsapp({}, {"queue": queue})


class Person:
    def __init__(self, made: tuple[UUID, str, str], phone: str) -> None:
        self.tenant_id, self.slug, self.token = made
        self.user_id = UUID(self.token.rsplit(":", 1)[1])
        self.phone = phone
        self.headers = {"Authorization": f"Bearer {self.token}", "X-Org-Slug": self.slug}

    async def call(self, method: str, path: str, **kw: Any) -> httpx.Response:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
            return await http.request(method, path, headers=self.headers, **kw)

    async def scalar(self, sql: str, **values: Any) -> Any:
        async with tenant_session(self.tenant_id) as session:
            return (await session.execute(text(sql), values)).scalar()


async def _linked(meta: Meta, *, role: str = "owner", phone: str | None = None) -> Person:
    made = await (make_tenant_with_pip(role) if role == "owner" else _staff())
    person = Person(made, phone or _phone())
    await _link(meta, person)
    return person


async def _staff() -> tuple[UUID, str, str]:
    """A staff member of an account whose owner turned Pip on."""
    tenant_id, slug, _ = await make_tenant_with_pip()
    return tenant_id, slug, await _colleague(tenant_id)


async def _colleague(tenant_id: UUID) -> str:
    """One more person on this account's team, as their sign-in token."""
    user_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email) VALUES (:id, :e)"),
            {"id": user_id, "e": f"{user_id}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (:i, :t, :u, 'staff')"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "u": user_id},
        )
    return f"dev:client:{user_id}"


async def _link(meta: Meta, person: Person, **about: Any) -> None:
    code = await person.call("POST", "/v1/copilot/whatsapp/code")
    assert code.status_code == 201, code.text
    await _write(meta, _text(person.phone, code.json()["code"], **about))
    assert meta.texts and meta.texts[0].startswith("Linked."), meta.texts
    meta.sent.clear()


def _says(
    monkeypatch: pytest.MonkeyPatch, *turns: str | tuple[str, dict[str, Any]]
) -> list[list[dict[str, Any]]]:
    """The model answers these, one a turn: words, or a tool call."""
    left, seen = list(turns), []

    def _stream(_leg: Any, messages: Sequence[Any], **_kw: Any) -> AsyncIterator[chat.StreamEvent]:
        seen.append([dict(m) for m in messages])
        turn = left.pop(0)
        words = turn if isinstance(turn, str) else ""
        calls = (
            ()
            if isinstance(turn, str)
            else (chat.ToolCall(id="c1", name=turn[0], arguments=json.dumps(turn[1])),)
        )

        async def _go() -> AsyncIterator[chat.StreamEvent]:
            if words:
                yield chat.StreamEvent(text=words)
            yield chat.StreamEvent(
                outcome=chat.ChatOutcome(
                    content=words,
                    tool_calls=calls,
                    finish_reason="tool_calls" if calls else "stop",
                    usage=chat.TokenUsage(prompt_tokens=100, output_tokens=10),
                )
            )

        return _go()

    monkeypatch.setattr(chat, "stream", _stream)
    return seen


async def _lead(person: Person) -> tuple[UUID, str]:
    async with tenant_session(person.tenant_id) as session:
        row = (await session.execute(text("SELECT id, status FROM leads LIMIT 1"))).one()
    return UUID(str(row[0])), str(row[1])


def _set_status(lead: UUID) -> tuple[str, dict[str, Any]]:
    args = {"lead_id": str(lead), "status": "hot"}
    return "leads_do", {"action": "lead_set_status", "args": args}


def _add_dnc(lead: UUID) -> tuple[str, dict[str, Any]]:
    return "leads_do", {"action": "dnc_add", "args": {"lead_id": str(lead), "reason": "manual"}}


# --- receiving ------------------------------------------------------------------------


async def test_a_message_waits_sealed_and_is_taken_once(meta: Meta) -> None:
    """FAILS IF: the words or the number are readable anywhere while they wait, or Meta's repeat of
    a delivery is answered twice."""
    phone, message = _phone(), None
    message = _text(phone, "How many calls came today")
    await _deliver(message)
    await _deliver(message)
    assert len(meta.jobs) == 1
    redis = get_redis()
    held = [key async for key in redis.scan_iter("whyb:pip-wa:*")]
    kept = "".join(
        [*held]
        + [str(await redis.get(k)) for k in held if ":message:" in k]
        + [str(await redis.zrange(k, 0, -1)) for k in held if ":queue:" in k]
        + meta.jobs
    )
    assert "calls came" not in kept and phone[1:] not in kept and phone[3:] not in kept


async def test_nothing_is_kept_while_the_switch_is_off_or_for_a_clients_number(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _deliver(_text(_phone(), "hello"), waba="811111111111111")
    await _deliver(_text(_phone(), "hello"), number="811111111111112")
    monkeypatch.setattr(get_settings(), "pip_whatsapp_enabled", False)
    await _deliver(_text(_phone(), "hello"))
    assert meta.jobs == []


async def test_messages_are_answered_in_metas_order_whatever_order_they_came_in(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    seen = _says(monkeypatch, "First answer.", "Second answer.")
    now = int(time.time())
    await _write(
        meta, _text(person.phone, "second", at=now), _text(person.phone, "first", at=now - 5)
    )
    assert meta.texts == ["First answer.", "Second answer."]
    # The second question was asked with the first exchange behind it.
    assert "first" in json.dumps(seen[1]) and "First answer." in json.dumps(seen[1])


async def test_a_queue_somebody_is_working_is_left_to_them(meta: Meta) -> None:
    phone = _phone()
    await _deliver(_text(phone, "hello"))
    queue = meta.jobs.pop()
    await get_redis().set(f"whyb:pip-wa:lease:{queue}", "other", ex=30)
    assert await pip_whatsapp.answer_pip_whatsapp({}, {"queue": queue}) == "busy"
    assert meta.jobs == [queue] and meta.sent == []


# --- who is writing --------------------------------------------------------------------


async def test_a_stranger_gets_one_sentence_a_day_that_names_no_account(meta: Meta) -> None:
    """Their number is on a profile AND opted in to alerts, both typed: neither proves it."""
    made = await make_tenant_with_pip()
    person = Person(made, _phone())
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE users SET phone = :p WHERE id = :u"),
            {"p": person.phone, "u": person.user_id},
        )
    async with tenant_session(person.tenant_id) as session:
        await record_alert_optin(
            session,
            tenant_id=person.tenant_id,
            user_id=person.user_id,
            phone_e164=person.phone,
            status="granted",
            channel="self_serve_console",
            recorded_by_user_id=person.user_id,
        )
    await _write(meta, _text(person.phone, "How many calls came today?"))
    assert len(meta.texts) == 1 and "linked this WhatsApp number" in meta.texts[0]
    assert "Clinic" not in meta.texts[0]
    await _write(meta, _text(person.phone, "Hello?"))
    assert meta.texts == []


async def test_a_code_links_once_and_never_again(meta: Meta) -> None:
    person = await _linked(meta)
    code = (await person.call("POST", "/v1/copilot/whatsapp/code")).json()
    assert code["open_url"].startswith(f"https://wa.me/{OUR_NUMBER[1:]}?text=PIP-")
    newer = (await person.call("POST", "/v1/copilot/whatsapp/code")).json()
    other = _phone()
    await _write(meta, _text(other, code["code"]))
    assert "did not work" in meta.texts[0], "a newer code must end the one before it"
    await _write(meta, _text(other, f"My code is {newer['code'].lower().replace('-', ' ')}"))
    assert meta.texts[0].startswith("Linked.")
    await _write(meta, _text(_phone(), newer["code"]))
    assert "did not work" in meta.texts[0]
    assert await person.scalar("SELECT phone_e164 FROM copilot_whatsapp_links") == other
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 1


async def test_guessing_codes_stops_being_answered(meta: Meta) -> None:
    phone = _phone()
    for _ in range(pip_whatsapp.CODE_TRIES_AN_HOUR):
        await _write(meta, _text(phone, "PIP-AAAA-AAAA"))
        assert "did not work" in meta.texts[0]
    await _write(meta, _text(phone, "PIP-AAAA-AAAA"))
    assert meta.texts == []


async def test_a_number_given_to_somebody_new_loses_the_old_link(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    made = await make_tenant_with_pip()
    person, first = Person(made, _phone()), f"IN.{uuid.uuid4().hex}"
    await _link(meta, person, user=first)
    _says(monkeypatch, "Twelve calls.")
    await _write(meta, _text(person.phone, "calls today?", user=first))
    assert meta.texts == ["Twelve calls."]
    await _write(meta, _text(person.phone, "calls today?", user="IN.second"))
    assert "link to Pip has ended" in meta.texts[0]
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 0


async def test_a_person_who_hides_their_number_is_known_by_whatsapps_id(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person, hidden = Person(await make_tenant_with_pip(), _phone()), f"IN.{uuid.uuid4().hex}"
    await _link(meta, person, user=hidden)
    _says(monkeypatch, "Twelve calls.")
    await _write(meta, _text(None, "calls today?", user=hidden))
    assert meta.texts == ["Twelve calls."] and meta.sent[0]["to"] == person.phone[1:]
    nobody = f"IN.{uuid.uuid4().hex}"
    await _write(meta, _text(None, "PIP-AAAA-AAAA", user=nobody))
    assert "did not show me your number" in meta.texts[0]
    assert meta.sent[0]["recipient"] == nobody


async def test_whatsapp_saying_the_number_changed_ends_the_link(meta: Meta) -> None:
    person = await _linked(meta)
    system = {"type": "user_changed_number", "user_id": "IN.new", "previous_user_id": "IN.old"}
    await _write(meta, _message(person.phone, type="system", system=system))
    assert meta.texts == []
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 0


async def test_the_link_ends_on_time_and_when_the_person_leaves(meta: Meta) -> None:
    late = await _linked(meta)
    await late.scalar(
        "UPDATE copilot_whatsapp_links SET expires_at = now() - interval '1 minute' RETURNING 1"
    )
    assert (await late.call("GET", "/v1/copilot/whatsapp")).json()["status"] == "not_linked"
    await _write(meta, _text(late.phone, "calls today?"))
    assert "link to Pip has ended" in meta.texts[0]

    gone = await _linked(meta, role="staff")
    async with tenant_session(gone.tenant_id) as session:
        await remove_member(session, actor_user_id=None, target_user_id=gone.user_id)
        left = await session.scalar(text("SELECT count(*) FROM copilot_whatsapp_links"))
    assert left == 0

    closed = await _linked(meta)
    await closed.scalar("UPDATE organizations SET status = 'churned' RETURNING 1")
    await _write(meta, _text(closed.phone, "calls today?"))
    assert "link to Pip has ended" in meta.texts[0]


async def test_stop_ends_the_link_and_our_alerts_to_that_number(meta: Meta) -> None:
    person = await _linked(meta)
    async with tenant_session(person.tenant_id) as session:
        about = {
            "tenant_id": person.tenant_id,
            "user_id": person.user_id,
            "phone_e164": person.phone,
        }
        await record_alert_optin(
            session,
            **about,
            status="granted",
            channel="self_serve_console",
            recorded_by_user_id=person.user_id,
        )
    await _write(meta, _text(person.phone, "STOP"))
    assert len(meta.texts) == 1 and meta.texts[0].startswith("Stopped.")
    async with tenant_session(person.tenant_id) as session:
        assert (await read_alert_optin(session, **about)).status == "withdrawn"
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 0


async def test_a_person_in_two_accounts_picks_and_switches(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = await _linked(meta)
    tenant_id, slug, _ = await make_tenant_with_pip()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (:i, :t, :u, 'owner')"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "u": first.user_id},
        )
        await session.execute(text("UPDATE organizations SET name = 'Second Shop'"))
    second = Person((tenant_id, slug, first.token), first.phone)
    await _link(meta, second)
    _says(monkeypatch, "One.", "Two.")
    await _write(meta, _text(first.phone, "how many?"))
    assert meta.texts == ["*Second Shop*\nOne."]
    await _write(meta, _text(first.phone, "switch"))
    rows = meta.buttons()
    assert set(rows) == {"Clinic", "Second Shop"}
    await _write(meta, _tap(first.phone, rows["Clinic"]))
    assert "*Clinic*" in meta.texts[0]
    await _write(meta, _text(first.phone, "how many?"))
    assert meta.texts == ["*Clinic*\nTwo."]


# --- answering ------------------------------------------------------------------------


async def test_an_answer_is_metered_remembered_and_audited_like_the_panels(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    seen = _says(monkeypatch, "**12 calls** today.")
    await _write(meta, _text(person.phone, "How many calls came today?"))
    assert meta.texts == ["*12 calls* today."]
    assert len(meta.read) == 1
    prompt = json.dumps(seen[0])
    assert "WhatsApp, on a phone" in prompt
    metered = "SELECT count(*) FROM usage_events WHERE meta->>'feature' = 'copilot'"
    assert await person.scalar(metered) > 0
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_turns") == 2
    assert await person.scalar("SELECT count(*) FROM copilot_memories") == 1
    asked = "SELECT object_id FROM audit_log WHERE action = 'copilot.ask' AND tenant_id = :t"
    assert await person.scalar(asked, t=person.tenant_id) == "/whatsapp"


async def test_a_read_runs_with_the_persons_own_permissions(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta, role="staff")
    seen = _says(
        monkeypatch, ("billing_find", {"action": "wallet_balance", "args": {}}), "Ask your owner."
    )
    await _write(meta, _text(person.phone, "What did we spend?"))
    assert meta.texts == ["Ask your owner."]
    assert len(seen) == 2


async def test_pip_off_is_said_and_nothing_is_asked_of_a_model(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    withdrawn = await person.call("POST", "/v1/copilot/consent/withdraw")
    assert withdrawn.status_code == 201
    seen = _says(monkeypatch)
    await _write(meta, _text(person.phone, "calls today?"))
    assert "Pip is off for *Clinic*" in meta.texts[0] and seen == []
    await turn_pip_on_for_tests(person.tenant_id)


async def test_the_days_limit_is_told_once(meta: Meta, monkeypatch: pytest.MonkeyPatch) -> None:
    person = await _linked(meta)
    monkeypatch.setattr(get_settings(), "copilot_daily_message_cap", 0)
    await _write(meta, _text(person.phone, "one"), _text(person.phone, "two"))
    assert len(meta.texts) == 1 and "today's limit" in meta.texts[0]


async def test_an_hours_messages_are_bounded_per_person(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    monkeypatch.setattr(get_settings(), "pip_whatsapp_hourly_cap", 1)
    _says(monkeypatch, "One.")
    now = int(time.time())
    await _write(meta, *[_text(person.phone, f"q{n}", at=now + n) for n in range(4)])
    assert meta.texts[0] == "One." and len(meta.texts) == 2
    assert "a lot of messages" in meta.texts[1]


async def test_a_message_older_than_a_day_is_never_answered(meta: Meta) -> None:
    person = await _linked(meta)
    await _write(meta, _text(person.phone, "hello", at=int(time.time()) - 86_401))
    assert meta.sent == []


async def test_nothing_from_whatsapp_reaches_the_standby(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the usual model failing hands a WhatsApp message to the provider whose terms let
    it train on what it is sent."""
    person = await _linked(meta)
    monkeypatch.setattr(get_settings(), "sarvam_api_key", "s", raising=False)

    def _dead(*_a: Any, **_k: Any) -> AsyncIterator[chat.StreamEvent]:
        raise httpx.ConnectError("down")

    asked: list[int] = []

    async def _standby(*_a: Any, **_k: Any) -> AsyncIterator[service.CopilotEvent]:
        asked.append(1)
        yield service.CopilotEvent(text="From the standby.")

    monkeypatch.setattr(chat, "stream", _dead)
    monkeypatch.setattr(service, "_answer_via_sarvam", _standby)
    await _write(meta, _text(person.phone, "calls today?"))
    assert asked == [] and len(meta.texts) == 1


async def test_a_fault_of_ours_is_told_once_and_the_next_message_is_answered(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    real, alarms = pip_whatsapp._handle, []

    async def _breaks(message: own_inbox.OwnMessage, queue: str) -> str:
        if "break" in message.text:
            raise KeyError(message.text)
        return await real(message, queue)

    monkeypatch.setattr(pip_whatsapp, "_handle", _breaks)
    monkeypatch.setattr(pip_whatsapp, "alert", lambda *a, **k: alarms.append((a, k)))
    _says(monkeypatch, "Fine.")
    now = int(time.time())
    await _write(
        meta,
        *[
            _text(person.phone, w, at=now + n)
            for n, w in enumerate(["break 1", "break 2", "ok go"])
        ],
    )
    assert len(meta.texts) == 2 and "Nothing was changed" in meta.texts[0]
    assert meta.texts[1] == "Fine."
    assert "break" not in json.dumps([str(a) for a in alarms])


async def test_meta_refusing_a_send_alarms_and_loses_nothing_else(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    alarms: list[Any] = []
    monkeypatch.setattr(pip_whatsapp, "alert", lambda _s, code, **k: alarms.append((code, k)))
    meta.refuse = graph.GraphError("send", status=401, meta_code=190)
    _says(monkeypatch, "Twelve.")
    await _write(meta, _text(person.phone, "calls today?"))
    assert alarms[0][0] == "pip_whatsapp_cannot_send" and alarms[0][1]["meta_code"] == "190"
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_turns") == 2


# --- changes ---------------------------------------------------------------------------


async def test_a_change_the_dashboard_makes_at_once_waits_here_for_a_yes_and_can_be_undone(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    lead, before = await _lead(person)
    _says(monkeypatch, _set_status(lead), "It waits for your yes.")
    await _write(meta, _text(person.phone, "mark this lead hot"))
    assert (await _lead(person))[1] == before, "nothing may change before the yes"
    buttons = meta.buttons()
    assert list(buttons) == ["Yes, do it", "No"]
    shown = meta.texts[-1]
    assert "Shall I do it?" in shown and shown.startswith("*Change this lead's status*\nLead: ")

    await _write(meta, _tap(person.phone, buttons["Yes, do it"]))
    assert (await _lead(person))[1] == "hot"
    undo = meta.buttons()
    assert list(undo) == ["Undo"]
    await _write(meta, _tap(person.phone, buttons["Yes, do it"]))
    assert "already decided" in meta.texts[0]
    await _write(meta, _tap(person.phone, undo["Undo"]))
    assert (await _lead(person))[1] == before


async def test_a_typed_yes_or_no_answers_the_one_change_that_waits(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    lead, before = await _lead(person)
    _says(monkeypatch, _set_status(lead), "Waiting.", _set_status(lead), "Waiting.")
    await _write(meta, _text(person.phone, "mark this lead hot"))
    await _write(meta, _text(person.phone, "No"))
    assert meta.texts == ["All right, I left it as it was."]
    assert (await _lead(person))[1] == before
    await _write(meta, _text(person.phone, "mark this lead hot"))
    await _write(meta, _text(person.phone, "అవును"))
    assert (await _lead(person))[1] == "hot"


async def test_what_needs_a_confirm_card_is_never_done_from_whatsapp(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: a tap or a word on WhatsApp alone, forged or not, runs a confirm-tier change."""
    person = await _linked(meta)
    lead, _ = await _lead(person)
    _says(monkeypatch, _add_dnc(lead), "It needs your approval.")
    await _write(meta, _text(person.phone, "never call this lead again"))
    last = meta.sent[-1]["interactive"]
    assert last["type"] == "cta_url"
    there = f"https://app.whybvoice.com/c/{person.slug}/assistant?tab=approvals"
    assert last["action"]["parameters"]["url"] == there
    waiting = await person.scalar("SELECT id FROM copilot_actions WHERE status='pending_approval'")
    for said in (_tap(person.phone, f"yes:{waiting}"), _text(person.phone, "yes")):
        await _write(meta, said)
        assert there in meta.texts[0]
        assert await person.scalar("SELECT count(*) FROM dnc_list WHERE tenant_id IS NOT NULL") == 0

    approved = await person.call("POST", f"/v1/copilot/approvals/{waiting}/approve")
    assert approved.status_code == 200, approved.text
    assert await person.scalar("SELECT count(*) FROM dnc_list WHERE tenant_id IS NOT NULL") == 1
    async with untenanted_session() as session:
        told = await session.scalar(
            text("SELECT payload FROM outbox_messages WHERE payload->>'action_id' = :a"),
            {"a": str(waiting)},
        )
    meta.sent.clear()
    assert await pip_whatsapp.tell_pip_whatsapp_outcome({}, told) == "told"
    assert meta.texts[0].startswith("Approved and done:")


async def test_an_outcome_is_not_sent_once_the_24_hours_are_over(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    lead, _ = await _lead(person)
    _says(monkeypatch, _add_dnc(lead), "It needs your approval.")
    await _write(meta, _text(person.phone, "never call this lead again"))
    waiting = await person.scalar("SELECT id FROM copilot_actions WHERE status='pending_approval'")
    await person.call("POST", f"/v1/copilot/approvals/{waiting}/approve")
    await person.scalar(
        "UPDATE copilot_whatsapp_links SET last_message_at = now() - interval '25 hours' "
        "RETURNING 1"
    )
    meta.sent.clear()
    told = {"tenant_id": str(person.tenant_id), "action_id": str(waiting)}
    assert await pip_whatsapp.tell_pip_whatsapp_outcome({}, told) == "not_told"
    assert meta.sent == []


async def test_a_colleagues_change_cannot_be_decided_by_its_id(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner = await _linked(meta)
    lead, before = await _lead(owner)
    _says(monkeypatch, _set_status(lead), "Waiting.")
    await _write(meta, _text(owner.phone, "mark this lead hot"))
    yes = meta.buttons()["Yes, do it"]
    colleague = Person((owner.tenant_id, owner.slug, await _colleague(owner.tenant_id)), _phone())
    await _link(meta, colleague)
    for other in (colleague, await _linked(meta)):
        await _write(meta, _tap(other.phone, yes))
        assert "already decided" in meta.texts[0]
    assert (await _lead(owner))[1] == before


async def test_a_screen_is_a_link_and_a_form_cannot_be_filled(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    _says(monkeypatch, ("open_screen", {"screen": "Leads"}), "Here are your leads.")
    await _write(meta, _text(person.phone, "open my leads"))
    assert meta.texts[0] == "Here are your leads."
    assert meta.texts[1] == f"Leads: https://app.whybvoice.com/c/{person.slug}/leads"


# --- voice -----------------------------------------------------------------------------


def _ogg(seconds: float) -> bytes:
    head = (
        b"OggS" + bytes(24) + b"OpusHead" + bytes([1, 1]) + (312).to_bytes(2, "little") + bytes(8)
    )
    last = b"OggS" + bytes(2) + int(seconds * 48_000 + 312).to_bytes(8, "little") + bytes(20)
    return head + bytes(50) + last


def test_a_voice_notes_length_is_read_from_its_last_page() -> None:
    assert pip_whatsapp.voice_seconds(_ogg(12.5)) == pytest.approx(12.5)
    assert pip_whatsapp.voice_seconds(b"ID3 not ogg") is None


async def test_a_voice_note_is_heard_only_when_allowed_and_short(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    note = {"id": "77", "mime_type": "audio/ogg; codecs=opus", "voice": True}

    async def _words(data: bytes, kind: str, **_kw: Any) -> str:
        assert kind == note["mime_type"] and data.startswith(b"OggS")
        return "How many calls came today"

    monkeypatch.setattr(pip_whatsapp, "transcribe", _words)
    seen = _says(monkeypatch, "Twelve.")

    def speak() -> Any:
        return _message(person.phone, type="audio", audio=note)

    await _write(meta, speak())
    assert "only text" in meta.texts[0]
    monkeypatch.setattr(get_settings(), "pip_whatsapp_voice_notes", True)
    for heavy in (_ogg(31), None):
        meta.media = heavy
        await _write(meta, speak())
        assert "longer than 30 seconds" in meta.texts[0]
    meta.media = b"not a recording"
    await _write(meta, speak())
    assert "could not make out" in meta.texts[0]
    assert seen == []
    meta.media = _ogg(4)
    await _write(meta, speak())
    assert meta.texts == ["Twelve."] and "How many calls came today" in json.dumps(seen[0])


# --- keeping and forgetting ---------------------------------------------------------------


async def test_another_account_and_another_number_see_no_rows(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person, other = await _linked(meta), await _linked(meta)
    _says(monkeypatch, "One.")
    await _write(meta, _text(person.phone, "hello there"))
    async with tenant_session(other.tenant_id) as session:
        for table in ("copilot_whatsapp_links", "copilot_whatsapp_turns"):
            seen = await session.scalar(
                text(f"SELECT count(*) FROM {table} WHERE tenant_id = :t"), {"t": person.tenant_id}
            )
            assert seen == 0, table
    async with whatsapp_person_session(person.phone) as session:
        rows = (await session.execute(text("SELECT tenant_id FROM copilot_whatsapp_links"))).all()
        assert [UUID(str(r[0])) for r in rows] == [person.tenant_id]
        assert (await session.scalar(text("SELECT count(*) FROM copilot_whatsapp_turns"))) == 0
        gone = await session.execute(text("DELETE FROM copilot_whatsapp_links"))
        assert gone.rowcount == 0  # type: ignore[attr-defined]
    async with untenanted_session() as session:
        assert (await session.scalar(text("SELECT count(*) FROM copilot_whatsapp_links"))) == 0


async def test_the_sweep_forgets_a_day_old_chat_and_ends_what_is_over(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person, over = await _linked(meta), await _linked(meta)
    _says(monkeypatch, "One.")
    await _write(meta, _text(person.phone, "hello there"))
    await person.scalar(
        "UPDATE copilot_whatsapp_turns SET created_at = now() - interval '25 hours' RETURNING 1"
    )
    await over.scalar(
        "UPDATE copilot_whatsapp_links SET expires_at = now() - interval '1 minute' RETURNING 1"
    )
    await pip_whatsapp.sweep_pip_whatsapp({})
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_turns") == 0
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 1
    assert await over.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 0
    ended = (
        "SELECT count(*) FROM audit_log WHERE action = 'copilot.whatsapp_unlinked' "
        "AND tenant_id = :t"
    )
    assert await over.scalar(ended, t=over.tenant_id) == 1


async def test_a_callers_erasure_finds_their_number_in_the_chat(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.workers.retention import _erase_copilot_turns

    person = await _linked(meta)
    _says(monkeypatch, "Yes, he called.")
    await _write(meta, _text(person.phone, "Did +91 98480 01210 call?"))
    async with tenant_session(person.tenant_id) as session:
        assert await _erase_copilot_turns(session, phone="+919848001210") == 1
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_turns") == 1


# --- the screens ------------------------------------------------------------------------


async def test_the_settings_read_tells_each_state_and_only_ones_own(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    mine = (await person.call("GET", "/v1/copilot/whatsapp")).json()
    assert mine["status"] == "linked" and mine["our_number"] == OUR_NUMBER
    assert mine["number"].endswith(person.phone[-3:]) and person.phone not in json.dumps(mine)
    days = datetime.fromisoformat(mine["ends_at"]) - datetime.now(UTC)
    assert timedelta(days=89) < days < timedelta(days=91)

    colleague = await _colleague(person.tenant_id)
    other = Person((person.tenant_id, person.slug, colleague), _phone())
    assert (await other.call("GET", "/v1/copilot/whatsapp")).json()["status"] == "not_linked"

    unlinked = await person.call("DELETE", "/v1/copilot/whatsapp")
    assert unlinked.json()["status"] == "not_linked"
    assert await person.scalar("SELECT count(*) FROM copilot_whatsapp_links") == 0

    monkeypatch.setattr(get_settings(), "pip_whatsapp_enabled", False)
    assert (await person.call("GET", "/v1/copilot/whatsapp")).json()["status"] == "not_available"
    refused = await person.call("POST", "/v1/copilot/whatsapp/code")
    assert refused.json()["type"].endswith("/pip_whatsapp_not_available")


async def test_codes_are_bounded_and_need_pip_on(meta: Meta) -> None:
    person = Person(await make_tenant_with_pip(), _phone())
    made = [
        (await person.call("POST", "/v1/copilot/whatsapp/code")).status_code
        for _ in range(whatsapp_links.CODES_AN_HOUR + 1)
    ]
    assert made == [201] * whatsapp_links.CODES_AN_HOUR + [429]


async def test_the_admin_sees_counts_and_what_is_missing(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await _linked(meta)
    admin = await _make_admin()
    monkeypatch.setattr(get_settings(), "whatsapp_cloud_access_token", None)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        read = await http.get("/v1/ops/pip-whatsapp", headers={"Authorization": f"Bearer {admin}"})
    body = read.json()
    assert read.status_code == 200, read.text
    assert body["switched_on"] is True and body["missing"] == ["whatsapp_cloud_access_token"]
    assert body["people"] >= 1 and body["accounts"] >= 1 and body["messages"] >= 1
    assert person.phone[-6:] not in read.text


def test_the_two_handles_are_the_ones_links_store() -> None:
    message = own_inbox.OwnMessage(message_id="w", kind="text", at=1, user_id="IN.1")
    assert message.person == person_ref("IN.1")
    assert own_inbox.unseal(own_inbox.seal(message), message.ref) == message
    assert asyncio.iscoroutinefunction(pip_whatsapp.answer_pip_whatsapp)
