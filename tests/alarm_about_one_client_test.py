"""An alarm about one client says which, and the next client's alarm is a mail of its own.

A condition that goes on is one mail (D-591). Two disputes, or two refunds that failed, are not
one condition: each waits for its own answer, so the second may not be a count on the first.
"""

from __future__ import annotations

import ast
import uuid
from pathlib import Path
from typing import Any

import pytest
from apps.api.core import alerting
from apps.api.core import transport as transport_module
from apps.api.core.alarm_severity import ONE_MAIL_EACH, severity_of
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers.alerts import sweep_alert_clears
from sqlalchemy import text

REPO_ROOT = Path(__file__).resolve().parents[1]


class Inbox:
    name = "recording"

    def __init__(self) -> None:
        self.sent: list[dict[str, str]] = []

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        self.sent.append({"to": to, "subject": subject, "body": body, "html": html or ""})
        return True


@pytest.fixture
def inbox(monkeypatch: pytest.MonkeyPatch) -> Any:
    alerting.reset_alerts()
    box = Inbox()
    monkeypatch.setattr(transport_module, "get_transport", lambda _purpose=None: box)
    monkeypatch.setattr(get_settings(), "alerts_email", "sri@whybvoice.com")
    monkeypatch.setattr(alerting, "DELIVERY_RETRY_DELAY_S", 0.0)
    yield box
    alerting.reset_alerts()


async def _client(name: str) -> uuid.UUID:
    tenant_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("INSERT INTO organizations (id, name, slug) VALUES (:id, :name, :slug)"),
            {"id": tenant_id, "name": name, "slug": f"alarm-{tenant_id.hex[:10]}"},
        )
    return tenant_id


def _dispute(tenant_id: object, dispute_id: str) -> None:
    alerting.alert(
        "ROUTE_HANDLER",
        "payment_dispute_opened",
        detail="A client payment is disputed: /admin/payments.",
        tenant_id=str(tenant_id),
        dispute_id=dispute_id,
    )


async def test_a_second_clients_dispute_is_mailed_and_kept_beside_the_first(inbox: Inbox) -> None:
    first, second = await _client("Sri Lakshmi Clinic"), await _client("Ravi <Coaching>")
    _dispute(first, "disp_1")
    _dispute(second, "disp_2")
    _dispute(second, "disp_2")
    assert alerting.flush_alerts(timeout=5.0)

    assert ["disp_1" in m["body"] for m in inbox.sent] == [True, False]
    assert ["disp_2" in m["body"] for m in inbox.sent] == [False, True]
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text("SELECT ids FROM platform_alerts WHERE code = 'payment_dispute_opened'")
            )
        ).all()
    assert {row.ids["tenant_id"] for row in rows} == {str(first), str(second)}


async def test_the_mail_names_the_client_and_opens_its_page(inbox: Inbox) -> None:
    client = await _client("Ravi <Coaching>")
    _dispute(client, "disp_3")
    assert alerting.flush_alerts(timeout=5.0)

    (mail,) = inbox.sent
    page = f"https://admin.whybvoice.com/admin/tenants/{client}"
    assert "Ravi <Coaching>" in mail["body"]
    assert page in mail["body"]
    assert "Ravi &lt;Coaching&gt;" in mail["html"]
    assert f'href="{page}"' in mail["html"]


async def test_the_mail_that_ends_it_names_the_client_too(inbox: Inbox) -> None:
    """Two clients' disputes end in two mails with one heading: which one is over?"""
    quiet, repaired = await _client("Sri Lakshmi Clinic"), await _client("Ravi Coaching")
    _dispute(quiet, "disp_5")
    _dispute(repaired, "disp_6")
    assert alerting.flush_alerts(timeout=5.0)
    inbox.sent.clear()

    alerting.resolve_alert("ROUTE_HANDLER", "payment_dispute_opened", episode="disp_6")
    assert alerting.flush_alerts(timeout=5.0)
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE platform_alerts SET last_seen_at = now() - interval '2 hours'")
        )
    await sweep_alert_clears({})

    over, silent = inbox.sent
    assert "Cleared" in over["subject"] and "Client: Ravi Coaching" in over["body"]
    assert "Quiet" in silent["subject"] and "Client: Sri Lakshmi Clinic" in silent["body"]
    assert f"/admin/tenants/{quiet}" in silent["html"]


async def test_an_alarm_whose_client_cannot_be_named_still_goes(inbox: Inbox) -> None:
    for unknown in (str(uuid.uuid4()), "not-an-id", ""):
        _dispute(unknown, f"disp_{unknown[:4]}")
    assert alerting.flush_alerts(timeout=5.0)
    assert len(inbox.sent) == 3


def test_every_alarm_that_is_one_mail_each_passes_the_id_it_is_told_apart_by() -> None:
    """A code in the table whose call names no such id would fall back to one mail for all."""
    raised: dict[str, list[set[str]]] = {code: [] for code in ONE_MAIL_EACH}
    for path in (REPO_ROOT / "apps").rglob("*.py"):
        if path.name.endswith("_test.py") or "node_modules" in path.parts:
            continue
        source = path.read_text(encoding="utf-8")
        if "alert(" not in source:
            continue
        for node in ast.walk(ast.parse(source)):
            if not (isinstance(node, ast.Call) and getattr(node.func, "id", "") == "alert"):
                continue
            code = node.args[1].value if isinstance(node.args[1], ast.Constant) else None
            if code in raised:
                raised[code].append({kw.arg or "**" for kw in node.keywords})
    for code, key in ONE_MAIL_EACH.items():
        assert severity_of(code) == "page", f"{code} never mails"
        assert raised[code], f"{code} is raised nowhere by that name"
        for named in raised[code]:
            assert {key, "episode", "**"} & named, f"{code} is raised without {key}"
