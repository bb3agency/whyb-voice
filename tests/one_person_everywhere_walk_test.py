"""One person, known everywhere the product keeps people, and then erased.

She rings, is written up, sent to the business's own CRM, asked about in the assistant, noted,
listed for a campaign, promised a call back and allowed on WhatsApp. The owner reads her data out
to her and erases her, and then every text of every table, the file store and Redis are searched
for her number and her name. What may still answer is named here: it is what the certificate
names.
"""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import uuid4

import httpx
import psycopg
import pytest
from apps.api.compliance.export import subject_ref
from apps.api.copilot.transcript import CLIENT
from apps.api.core.redis import get_redis
from apps.api.db.session import tenant_session
from apps.api.engine import voice_records as records
from apps.workers import retention, storage
from psycopg import sql
from sqlalchemy import text
from tests.conftest import FakeS3, store_pip_exchange
from tests.delivery_body_retention_test import ENDPOINT_URL, SECRET, _receiver, _run_delivery
from tests.one_caller_walk_2026_12_25_test import (
    _asks,
    _our_loop_selected,
    _read,
    _reads,
    _said,
    _workers,
    carrier,
    loop,
    owner,
    place,
)
from tests.own_call_loop_test import Place, report, rings
from whyb_shared.extraction import MomentCandidate

__all__ = ["_our_loop_selected", "carrier", "loop", "owner", "place"]

pytestmark = pytest.mark.rls

#: A name and a number nobody else in the test database has, an earlier run of this walk included.
NAME: Final = "Zebunnisa " + "".join(chr(ord("a") + int(n, 16)) for n in uuid4().hex[:8]).title()
NUMBER: Final = f"+9197{uuid4().int % 10**8:08d}"
NATIONAL: Final = NUMBER[-10:]

#: Where the number stays, as the certificate says: proof that a call was allowed, and the list
#: that keeps her from being rung.
KEPT: Final = {("consent_ledger", "phone_e164"), ("dnc_list", "phone_e164")}


def _everywhere(*needles: str) -> set[tuple[str, str]]:
    """Each column of the database that still says one of `needles`, read as its owner. Digits are
    looked for with everything between them taken out."""
    url = os.environ["ALEMBIC_DATABASE_URL"].replace("+psycopg", "")
    found: set[tuple[str, str]] = set()
    with psycopg.connect(url) as db:
        columns = db.execute(
            "SELECT c.table_name, c.column_name FROM information_schema.columns c "
            "JOIN information_schema.tables t USING (table_schema, table_name) "
            "WHERE table_schema = 'public' AND table_type = 'BASE TABLE' "
            "AND data_type IN ('text', 'character varying', 'jsonb', 'json', 'ARRAY')"
        ).fetchall()
        assert len(columns) > 500, "the search looked at too little to prove anything"
        for table, column in columns:
            for needle in needles:
                value: sql.Composable = sql.SQL("{}::text").format(sql.Identifier(column))
                if needle.isdigit():
                    value = sql.SQL("regexp_replace({}, '[^0-9]', '', 'g')").format(value)
                hit = db.execute(
                    sql.SQL("SELECT 1 FROM {} WHERE strpos({}, %s) > 0 LIMIT 1").format(
                        sql.Identifier(table), value
                    ),
                    (needle,),
                ).fetchone()
                if hit is not None:
                    found.add((table, column))
    return found


async def _in_redis(*needles: str) -> list[str]:
    redis = get_redis()
    found = []
    async for key in redis.scan_iter(count=500):
        try:
            held = str(await redis.get(key))
        except Exception:
            held = ""  # not a plain value; its key is still read
        if any(needle in f"{key} {held}" for needle in needles):
            found.append(str(key))
    return found


async def _post(owner: httpx.AsyncClient, path: str, body: Any, **headers: str) -> Any:
    answer = await owner.post(path, json=body, headers=headers)
    assert answer.is_success, f"{path}: {answer.status_code} {answer.text}"
    return answer.json() if answer.content else None


async def test_one_person_known_everywhere_is_gone_everywhere(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    s3: FakeS3,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant = place.tenant
    endpoint = uuid4()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO outbound_webhooks (id, tenant_id, kind, url, secret_ref, events, "
                "active, created_at, updated_at) VALUES (:id, :t, 'webhook', :url, :secret, "
                "ARRAY['call.completed', 'lead.created', 'lead.updated'], true, now(), now())"
            ),
            {"id": endpoint, "t": tenant, "url": ENDPOINT_URL, "secret": SECRET},
        )

    # --- she rings, agrees a call back, and the call is written up and sent to their own CRM
    first = (await rings(loop, place.e164, caller=NUMBER))["engine_call_id"]
    audio = storage.recording_key(tenant, records.parse_call_ref(first)[1])
    s3.objects[audio] = b"RIFF....WAVEfmt"
    day = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
    booked = await _asks(
        loop,
        place,
        first,
        "callback",
        callback_date=day,
        callback_time="4:00 PM",
        confirmed="yes",
        note=f"{NAME} wants the price of the corner flat",
    )
    assert booked["status"] == "booked"
    turns = _said(
        ("agent", "Hello, this is an AI assistant and the call is recorded."),
        (
            "caller",
            f"I am {NAME}, my number is {NATIONAL[:5]} {NATIONAL[5:]}. Do you have a corner flat?",
        ),
        ("agent", f"I do not know that, {NAME}. We will call you."),
        ("caller", "Okay, thank you."),
    )
    assert (await report(loop, first, turns=turns)).is_success
    _reads(
        monkeypatch,
        data={"name": NAME, "other_number": NATIONAL},
        summary=f"{NAME} asked for a corner flat; call {NUMBER}.",
        next_step=f"Call {NAME} with the price.",
        moments=[MomentCandidate(kind="strong_interest", label=f"{NAME} wants a flat", line=2)],
    )
    await _workers(monkeypatch, first)

    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["name"], lead["phone_e164"]) == (NAME, NUMBER)
    lead_id, call_id = lead["id"], lead["last_call_id"]
    _receiver(monkeypatch)
    sent = {"lead_id": lead_id, "name": NAME, "phone": NUMBER}
    assert (await _run_delivery(tenant, endpoint, data=sent))[1] == "delivered 200"
    assert any(NAME in str(body) for body in s3.objects.values()), "no copy of it was kept"

    # --- the team works with her
    await _post(owner, f"/v1/leads/{lead_id}/notes", {"body": f"{NAME} is on {NUMBER} after six"})
    await _post(
        owner,
        f"/v1/leads/{lead_id}/notes",
        {"body": f"Told {NAME} about parking", "call_id": call_id},
    )
    await _post(
        owner,
        "/v1/leads/views",
        {
            "name": f"Calls {NATIONAL}",
            "filters": {"captured": [{"key": "other_number", "op": "contains", "value": NATIONAL}]},
            "columns": None,
        },
    )
    campaign = uuid4()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, status, classification, "
                "created_at, updated_at) VALUES (:c, :t, :a, 'Open day', 'draft', 'service', "
                "now(), now())"
            ),
            {"c": campaign, "t": tenant, "a": place.agent},
        )
        await session.execute(
            text(
                "UPDATE organizations SET test_numbers = array_append(test_numbers, :p) "
                "WHERE id = :t"
            ),
            {"p": NUMBER, "t": tenant},
        )
        await session.execute(
            text(
                "INSERT INTO whatsapp_people (id, tenant_id, person_ref, phone_e164) "
                "VALUES (gen_random_uuid(), :t, 'IN.person.1', :p)"
            ),
            {"t": tenant, "p": NUMBER},
        )
    await _post(
        owner,
        f"/v1/campaigns/{campaign}/contacts",
        {"contacts": [{"phone": NATIONAL, "name": NAME, "custom": {"asked": f"for {NAME}"}}]},
    )
    consent = {
        "phone": NUMBER,
        "status": "granted",
        "source": "web_form_optin",
        "evidence": {"form": "open day"},
    }
    await _post(owner, "/v1/compliance/messaging-consent", consent)
    await _post(owner, "/v1/dnc", {"numbers": [NATIONAL], "source": "customer_request"})
    await _post(owner, "/v1/blocked-callers", {"phone": NATIONAL})
    async with tenant_session(tenant) as session:
        asker = await session.scalar(
            text("SELECT user_id FROM memberships WHERE tenant_id = :t LIMIT 1"), {"t": tenant}
        )
        await store_pip_exchange(
            session,
            realm=CLIENT,
            owner_id=asker,
            tenant_id=tenant,
            run_started_at=datetime.now(UTC),
            screen_route="/leads",
            question=f"when did {NAME} on {NATIONAL} last ring?",
            answer=f"{NAME} rang today from {NATIONAL}.",
        )

    known = _everywhere(NATIONAL, NAME)
    for column in (
        ("leads", "name"),
        ("leads", "phone_e164"),
        ("calls", "summary"),
        ("transcript_turns", "text"),
        ("call_extractions", "data"),
        ("lead_notes", "body"),
        ("scheduled_callbacks", "phone_e164"),
        ("campaign_contacts", "name"),
        ("integration_events", "data"),
        ("outbox_messages", "payload"),
        ("lead_saved_views", "name"),
        ("blocked_callers", "phone_e164"),
        *KEPT,
    ):
        assert column in known, f"the walk never put her in {column}, so it proves nothing there"

    # --- she asks what is held about her, and then to be forgotten
    held = await _post(owner, "/v1/compliance/subject-export", {"phone": NATIONAL})
    assert held["lead"]["name"] == NAME
    assert held["counts"]["notes"] == 2 and held["counts"]["callbacks"] == 1
    assert held["do_not_call"]["suppressed"] is True
    filed = await _post(owner, "/v1/compliance/deletion-requests", {"phone": NATIONAL})
    done = await retention.execute_deletion_request(
        {}, {"tenant_id": str(tenant), "request_id": filed["request_id"]}
    )
    assert done.startswith("erased calls=1 leads=1"), done

    async with tenant_session(tenant) as session:
        after_erasure_hold = await session.scalar(
            text("SELECT erase_after FROM recording_erasure_holds WHERE object_key = :k"),
            {"k": audio},
        )

    # --- and nobody can find her any more
    assert sorted(_everywhere(NATIONAL, NAME)) == sorted(KEPT)
    assert await _in_redis(NATIONAL, NAME) == []
    stored = [
        key
        for key, body in s3.objects.items()
        if NATIONAL in f"{key} {body!r}" or NAME in f"{key} {body!r}"
    ]
    assert stored == []
    assert list(s3.objects) == [audio], "the audio waits for its date, and nothing else is kept"
    assert after_erasure_hold is not None
    after = await _post(owner, "/v1/compliance/subject-export", {"phone": NATIONAL})
    assert after["lead"] is None and after["calls"] == [] and after["notes"] == []
    assert after["erasure"]["completed_at"]
    certificate = await _read(owner, f"/v1/compliance/deletion-requests/{filed['request_id']}")
    assert certificate["status"] == "completed"
    assert certificate["subject_ref"] == subject_ref(NUMBER)
    assert NATIONAL not in json.dumps(certificate) and NAME not in json.dumps(certificate)
