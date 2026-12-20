"""Shared by the tests of the two WhatsApps to a client's callers (D-1152): a client's connected
WhatsApp with its ready-made templates, and the wire the messages leave by."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import credentials
from apps.api.actions.schema import PreparedRequest
from apps.api.db.session import tenant_session
from apps.api.whatsapp import caller_messages as cm
from sqlalchemy import text

BOTH = ("missed_call", "save_number")


def number_id(tenant_id: UUID) -> str:
    """One client's WhatsApp number at Meta: different for every client."""
    return str(tenant_id.int % 10**15)


class Wire:
    """Stands where a request would leave the platform. `answers` are given in order and the last
    one is repeated; an exception is raised as the network would."""

    def __init__(self) -> None:
        self.sent: list[PreparedRequest] = []
        self.answers: list[Any] = [self.taken()]

    @staticmethod
    def taken(message_id: str = "wamid.walk") -> httpx.Response:
        return httpx.Response(200, json={"messages": [{"id": message_id}]})

    @staticmethod
    def refused(status: int, code: int | None = None) -> httpx.Response:
        return httpx.Response(status, json={"error": {"code": code}} if code else None)

    async def __call__(self, request: PreparedRequest, *, client: Any) -> httpx.Response:
        self.sent.append(request)
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        assert isinstance(answer, httpx.Response)
        return answer

    def template(self, at: int = -1) -> tuple[str, str, list[str]]:
        """Name, language and values of one Meta request."""
        body: Any = self.sent[at].json_body
        template = body["template"]
        values = [p["text"] for c in template.get("components", []) for p in c["parameters"]]
        return template["name"], template["language"]["code"], values


@pytest.fixture
def wire(monkeypatch: pytest.MonkeyPatch) -> Wire:
    made = Wire()
    monkeypatch.setattr(cm, "send_prepared", made)
    return made


async def connect_whatsapp(
    tenant_id: UUID,
    *,
    templates: dict[str, str] | None = None,
    messages: tuple[str, ...] = BOTH,
    status: str = "connected",
) -> UUID:
    """The client's own WhatsApp, connected through Meta. `templates` is the state of the
    ready-made messages by language; every language written is approved by default."""
    account_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        key = await credentials.create_credential(
            session,
            tenant_id=tenant_id,
            kind="meta_cloud",
            label="WhatsApp",
            secret=f"EAA-{tenant_id}",
            non_secret={"phone_number_id": number_id(tenant_id)},
        )
        await session.execute(
            text(
                "INSERT INTO whatsapp_accounts (id, tenant_id, credential_id, waba_id, "
                "phone_number_id, display_phone_number, onboarding, status, registered, "
                "webhooks_subscribed, templates_seeded_at) VALUES (:i, :t, :c, :w, :n, "
                "'+91 98480 12345', 'new', :s, true, true, now())"
            ),
            {
                "i": account_id,
                "t": tenant_id,
                "c": key.id,
                "w": str(uuid.uuid4().int % 10**15),
                "n": number_id(tenant_id),
                "s": status,
            },
        )
        for message in messages:
            written = cm.standard(message)  # type: ignore[arg-type]
            for language, state in (templates or dict.fromkeys(written.bodies, "approved")).items():
                await session.execute(
                    text(
                        "INSERT INTO whatsapp_templates (id, tenant_id, account_id, name, "
                        "language, category, body, origin, purpose, status) VALUES (:i, :t, :a, "
                        ":n, :l, 'UTILITY', :b, 'whyb', :p, :s)"
                    ),
                    {
                        "i": uuid.uuid4(),
                        "t": tenant_id,
                        "a": account_id,
                        "n": written.name,
                        "l": language,
                        "b": written.bodies.get(language, written.bodies["en"]),
                        "p": message,
                        "s": state,
                    },
                )
    return account_id


async def switch(tenant_id: UUID, message: cm.CallerMessage, *, on: bool = True) -> None:
    """The switch as it stands in the database, whatever could carry the message."""
    column = {
        "missed_call": "missed_call_message_enabled",
        "save_number": "save_number_message_enabled",
    }[message]
    async with tenant_session(tenant_id) as session:
        await session.execute(text(f"UPDATE organizations SET {column} = :on"), {"on": on})
