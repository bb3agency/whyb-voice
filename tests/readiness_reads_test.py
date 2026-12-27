"""`GET /v1/legal/readiness` is asked on every opening of the console, so it is counted here.

Finding the numbers an account calls from asks the dial's own rule about each calling agent and
each campaign. That pass runs once, and not at all while nothing is declared.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date

import pytest
from apps.api.compliance.autodialer import (
    A2P_DECLARATION_MISSING_RULE,
    A2P_NUMBER_UNDECLARED_RULE,
)
from apps.api.db.session import get_engine, tenant_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, text
from tests.a2p_declaration_test import (
    ENFORCED,
    _agent_numbers,
    _declare,
    _org_headers,
    _second_number,
    _tenant,
    _today,
)

pytestmark = [pytest.mark.rls]

CAMPAIGNS = 4


@contextmanager
def _statements() -> Iterator[list[str]]:
    said: list[str] = []
    engine = get_engine().sync_engine

    def note(_conn: object, _cursor: object, statement: str, *_: object) -> None:
        said.append(statement)

    event.listen(engine, "before_cursor_execute", note)
    try:
        yield said
    finally:
        event.remove(engine, "before_cursor_execute", note)


@pytest.mark.parametrize(
    ("declared", "rule", "passes"),
    [
        ("nothing", A2P_DECLARATION_MISSING_RULE, 0),
        ("some", A2P_NUMBER_UNDECLARED_RULE, 1),
        ("all", None, 1),
    ],
)
async def test_the_numbers_are_looked_up_once_and_only_when_the_answer_needs_them(
    monkeypatch: pytest.MonkeyPatch, declared: str, rule: str | None, passes: int
) -> None:
    _today(monkeypatch, ENFORCED)
    tenant_id, agent_id = await _tenant(f"reads-{declared}")
    chosen_id, chosen = await _second_number(tenant_id)
    async with tenant_session(tenant_id) as session:
        for n in range(CAMPAIGNS):
            await session.execute(
                text(
                    "INSERT INTO campaigns (id, tenant_id, agent_id, name, number_id, status, "
                    "classification, created_at, updated_at) VALUES (:id, :t, :a, :name, :n, "
                    "'draft', 'service', now(), now())"
                ),
                {
                    "id": uuid.uuid4(),
                    "t": tenant_id,
                    "a": agent_id,
                    "n": chosen_id,
                    "name": f"Reminders {n}",
                },
            )
    own = await _agent_numbers(tenant_id, agent_id)
    if declared != "nothing":
        await _declare(
            tenant_id, own + ([chosen] if declared == "all" else []), notified_on=date(2026, 10, 1)
        )
    headers = await _org_headers(tenant_id)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        with _statements() as said:
            answer = await http.get("/v1/legal/readiness", headers=headers)
    assert answer.status_code == 200, answer.text
    body = answer.json()
    about_numbers = {A2P_DECLARATION_MISSING_RULE, A2P_NUMBER_UNDECLARED_RULE}
    assert {row["rule"] for row in body["blockers"]} & about_numbers == ({rule} if rule else set())
    assert body["upcoming"] == []
    dials = [s for s in said if "UNION ALL" in s and "FROM campaigns c JOIN agents a" in s]
    assert len(dials) == passes
    assert sum("FROM legal_acceptances" in s for s in said) == 1
