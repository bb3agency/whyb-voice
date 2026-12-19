"""What carries the two WhatsApps to a client's callers, and what the client is told (D-1152):
readiness, the switches, a pasted AiSensy, Interakt or Meta key, what each refusal means, Meta's
later word, the history, and the ready-made messages reaching accounts connected before them."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import credentials
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp import history, templates
from apps.api.whatsapp.webhooks import message_ref
from apps.workers import whatsapp_meta
from sqlalchemy import text
from tests.api_security_test import _client as _http
from tests.api_security_test import _make_tenant
from tests.caller_message_support import Wire, connect_whatsapp, number_id, switch
from tests.caller_message_support import wire as wire

pytestmark = [pytest.mark.rls]

CALLER = "+919811100002"


async def _tenant() -> UUID:
    tenant_id, _slug, _token = await _make_tenant()
    return tenant_id


def _headers(slug: str, token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}


async def _state(tenant_id: UUID, message: cm.CallerMessage = "missed_call") -> str:
    async with tenant_session(tenant_id) as session:
        return (await cm.readiness(session, message)).state


async def _key(tenant_id: UUID, kind: str) -> UUID:
    async with tenant_session(tenant_id) as session:
        made = await credentials.create_credential(
            session, tenant_id=tenant_id, kind=kind, label=f"My {kind}", secret=f"key-{kind}"
        )
    return made.id


# --- readiness ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("held", "state"),
    [
        ({"en": "approved", "hi": "pending"}, "ready"),
        ({"en": "pending", "hi": "rejected"}, "waiting"),
        ({"en": "submit_failed", "hi": "rejected"}, "unsent"),
        ({"en": "rejected", "hi": "paused"}, "refused"),
    ],
)
async def test_the_state_follows_metas_word_on_the_message(
    held: dict[str, str], state: str
) -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id, templates=held)
    assert await _state(tenant_id) == state


async def test_the_state_of_the_account_comes_before_the_message() -> None:
    tenant_id = await _tenant()
    assert await _state(tenant_id) == "not_connected"
    account_id = await connect_whatsapp(tenant_id)
    for change, state in (
        ("payment_error_at = now()", "payment"),
        ("payment_error_at = NULL, send_block_code = '131031'", "account_problem"),
        ("send_block_code = NULL, status = 'needs_attention'", "account_problem"),
        ("token_invalid_at = now()", "reconnect"),
        ("status = 'disconnected', disconnected_at = now()", "not_connected"),
    ):
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(f"UPDATE whatsapp_accounts SET {change} WHERE id = :a"), {"a": account_id}
            )
            if state == "not_connected":
                await session.execute(text("DELETE FROM integration_credentials"))
        assert await _state(tenant_id) == state


async def test_an_account_that_lacks_the_message_is_waiting_not_ready() -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id, messages=())
    assert await _state(tenant_id, "save_number") == "waiting"


# --- the switch --------------------------------------------------------------------------


async def test_it_cannot_be_switched_on_while_nothing_could_carry_it() -> None:
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await cm.write_switch(session, "missed_call", tenant_id=tenant_id, enabled=True)
    assert refused.value.code == "whatsapp_not_connected"
    await _key(tenant_id, "aisensy")
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError):
            await cm.write_switch(session, "missed_call", tenant_id=tenant_id, enabled=True)
        assert await cm.read_switch(session, "missed_call") is False


async def test_switching_on_asks_for_the_messages_an_older_account_lacks() -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id, messages=())
    async with tenant_session(tenant_id) as session:
        assert await cm.write_switch(session, "missed_call", tenant_id=tenant_id, enabled=True)
        queued = (
            await session.execute(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = 'seed_whatsapp_templates' "
                    "AND payload->>'tenant_id' = :t"
                ),
                {"t": str(tenant_id)},
            )
        ).scalar_one()
        assert await cm.read_switch(session, "missed_call") is True
        assert await cm.read_switch(session, "save_number") is False
    assert queued == 1


async def test_the_screen_reads_both_messages_and_the_switch_wants_its_code() -> None:
    tenant_id, slug, token = await _make_tenant()
    await connect_whatsapp(tenant_id, templates={"en": "approved", "hi": "pending"})
    async with _http() as http:
        read = await http.get("/v1/whatsapp/caller-messages", headers=_headers(slug, token))
        flip = await http.put(
            "/v1/whatsapp/caller-messages/missed_call",
            headers=_headers(slug, token),
            json={"enabled": True},
        )
    missed, save = read.json()["messages"]
    assert (missed["message"], missed["state"], missed["enabled"]) == (
        "missed_call",
        "ready",
        False,
    )
    assert missed["languages"] == ["en"] and save["message"] == "save_number"
    assert {w["language"] for w in missed["words"]} == {"en", "hi"}
    assert flip.status_code == 403, "a code typed for this act is asked for first"


# --- AiSensy, Interakt and the client's own Meta app ---------------------------------------


async def _through(tenant_id: UUID, kind: str, **more: Any) -> cm.Route:
    key = await _key(tenant_id, kind)
    async with tenant_session(tenant_id) as session:
        await cm.set_provider(
            session,
            "save_number",
            tenant_id=tenant_id,
            credential_id=key,
            template="save_us",
            language="hi",
            phone_number_id=more.get("phone_number_id"),
        )
        ready = await cm.readiness(session, "save_number")
    assert ready.state == "ready"
    # The one language its owner gave, whatever the caller speaks.
    route = cm.choose(ready, call_language="en-IN", agent_language="te-IN")
    assert route is not None and route.language == "hi"
    return route


async def _put(tenant_id: UUID, route: cm.Route) -> cm.Answer:
    async with tenant_session(tenant_id) as session:
        request = await cm.prepare(
            session, tenant_id=tenant_id, route=route, to_e164=CALLER, values=["Shop", "+9180"]
        )
    return await cm.put(route, request)


async def test_each_provider_gets_its_own_request(wire: Wire) -> None:
    tenant_id = await _tenant()
    wire.answers = [httpx.Response(200, json={"result": True, "id": "x"})]
    assert (await _put(tenant_id, await _through(tenant_id, "aisensy"))).outcome == "sent"
    assert (await _put(tenant_id, await _through(tenant_id, "interakt"))).outcome == "sent"
    meta = await _through(tenant_id, "meta_cloud", phone_number_id="5550001")
    assert (await _put(tenant_id, meta)).outcome == "sent"
    aisensy, interakt, cloud = [r.json_body for r in wire.sent]
    assert aisensy is not None and interakt is not None and cloud is not None
    assert (aisensy["campaignName"], aisensy["templateParams"]) == ("save_us", ["Shop", "+9180"])
    assert interakt["template"] == {
        "name": "save_us",
        "languageCode": "hi",
        "bodyValues": ["Shop", "+9180"],
    }
    assert wire.sent[2].url.endswith("/5550001/messages")


async def test_a_pasted_meta_key_needs_its_number_and_a_language_we_wrote() -> None:
    tenant_id = await _tenant()
    key = await _key(tenant_id, "meta_cloud")
    for language, code in (
        ("en", "meta_cloud_needs_phone_number_id"),
        ("ta", "whatsapp_template_language"),
    ):
        async with tenant_session(tenant_id) as session:
            with pytest.raises(ProblemError) as refused:
                await cm.set_provider(
                    session,
                    "missed_call",
                    tenant_id=tenant_id,
                    credential_id=key,
                    template="x",
                    language=language,
                    phone_number_id=None,
                )
        assert refused.value.code == code


async def test_another_clients_key_cannot_be_chosen_and_its_choice_is_not_seen() -> None:
    mine, theirs = await _tenant(), await _tenant()
    await _through(theirs, "aisensy")
    async with tenant_session(theirs) as session:
        their_key = (await cm.keys(session))[0].id
    async with tenant_session(mine) as session:
        assert (
            await session.execute(text("SELECT count(*) FROM caller_message_providers"))
        ).scalar_one() == 0
        with pytest.raises(ProblemError):
            await cm.set_provider(
                session,
                "missed_call",
                tenant_id=mine,
                credential_id=their_key,
                template="x",
                language="en",
                phone_number_id=None,
            )


async def test_deleting_the_key_takes_the_choice_with_it() -> None:
    tenant_id = await _tenant()
    route = await _through(tenant_id, "interakt")
    async with tenant_session(tenant_id) as session:
        await credentials.delete_credential(session, credential_id=route.credential_id)
        assert (await cm.readiness(session, "save_number")).state == "not_connected"


# --- what each answer means ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "code", "outcome", "reason"),
    [
        (400, 131042, "refused", "whatsapp_payment_problem"),
        (400, 132001, "refused", "whatsapp_template_refused"),
        (400, 133010, "refused", "whatsapp_account_not_ready"),
        (401, 190, "refused", "whatsapp_reconnect_needed"),
        (400, 132000, "refused", "whatsapp_http_400"),
        (400, 130429, "retry", "whatsapp_not_reached"),
        (500, 131000, "retry", "whatsapp_not_reached"),
        (502, None, "unanswered", "whatsapp_unanswered"),
    ],
)
async def test_what_metas_refusals_mean(
    wire: Wire, status: int, code: int | None, outcome: str, reason: str
) -> None:
    tenant_id = await _tenant()
    account_id = await connect_whatsapp(tenant_id)
    wire.answers = [Wire.refused(status, code)]
    async with tenant_session(tenant_id) as session:
        ready = await cm.readiness(session, "save_number")
    answer = await _put(tenant_id, ready.routes[0])
    assert (answer.outcome, answer.reason) == (outcome, reason)
    async with tenant_session(tenant_id) as session:
        await cm.note(session, route=ready.routes[0], answer=answer)
        paid, token = (
            await session.execute(
                text(
                    "SELECT payment_error_at IS NULL, token_invalid_at IS NULL "
                    "FROM whatsapp_accounts WHERE id = :a"
                ),
                {"a": account_id},
            )
        ).one()
    assert paid is (code != 131042) and token is (code != 190)


async def test_one_clients_message_never_leaves_on_anothers_number(wire: Wire) -> None:
    tenants = [await _tenant(), await _tenant()]
    for tenant_id in tenants:
        await connect_whatsapp(tenant_id)
    for tenant_id in reversed(tenants):
        async with tenant_session(tenant_id) as session:
            ready = await cm.readiness(session, "save_number")
        await _put(tenant_id, ready.routes[0])
    for tenant_id, request in zip(reversed(tenants), wire.sent, strict=True):
        assert request.url.endswith(f"/{number_id(tenant_id)}/messages")
        assert request.headers["Authorization"] == f"Bearer EAA-{tenant_id}"


# --- afterwards ---------------------------------------------------------------------------


async def _save_row(
    tenant_id: UUID, account_id: UUID | None, status: str, code: str | None, ref: str | None
) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO save_number_messages (id, tenant_id, caller_ref, status, "
                "refusal_code, account_id, message_ref) VALUES (:i, :t, :c, :s, :r, :a, :m)"
            ),
            {
                "i": uuid.uuid4(),
                "t": tenant_id,
                "c": uuid.uuid4().hex,
                "s": status,
                "r": code,
                "a": account_id,
                "m": ref,
            },
        )


async def test_metas_later_failure_reaches_the_history_of_its_own_client_once() -> None:
    mine, theirs = await _tenant(), await _tenant()
    account_id = await connect_whatsapp(mine)
    ref = message_ref("wamid.later")
    await _save_row(mine, account_id, "sent", None, ref)
    await _save_row(mine, account_id, "refused", "whatsapp_payment_problem", None)
    await _save_row(mine, account_id, "failed", "whatsapp_unanswered", None)
    await _save_row(mine, None, "refused", "blocked_dnc", None)
    async with tenant_session(theirs) as session:
        assert not await cm.record_not_delivered(session, ref=ref, meta_code="131026")
    async with tenant_session(mine) as session:
        assert await cm.record_not_delivered(session, ref=ref, meta_code="131026")
        assert not await cm.record_not_delivered(session, ref=ref, meta_code="131026")
        shown = await history.recent(session, account_id=account_id, credential_id=uuid.uuid4())
    assert {(m.source, m.what, m.outcome, m.reason) for m in shown} == {
        ("caller", "save_number", "not_delivered", "whatsapp_not_delivered"),
        ("caller", "save_number", "not_sent", "whatsapp_payment_problem"),
        ("caller", "save_number", "unconfirmed", "whatsapp_unanswered"),
    }


async def test_accounts_connected_before_a_message_was_added_get_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lacking, complete, unconnected = await _tenant(), await _tenant(), await _tenant()
    await connect_whatsapp(lacking, messages=("save_number",))
    await connect_whatsapp(complete)
    async with tenant_session(complete) as session:
        for standard in templates.STANDARD:
            for language in templates.languages_for(standard, complete):
                await session.execute(
                    text(
                        "INSERT INTO whatsapp_templates (id, tenant_id, account_id, name, "
                        "language, category, body, origin) SELECT :i, tenant_id, id, :n, :l, "
                        "'UTILITY', 'x', 'whyb' FROM whatsapp_accounts ON CONFLICT DO NOTHING"
                    ),
                    {"i": uuid.uuid4(), "n": standard.name, "l": language},
                )

    async def _tenants() -> list[UUID]:
        return [lacking, complete, unconnected]

    monkeypatch.setattr(whatsapp_meta, "live_tenants", _tenants)
    done = await whatsapp_meta.queue_missing_whatsapp_templates({})
    assert done == "queued:1 failed:0 unreached:0"


def test_a_message_without_telugu_does_not_take_telugu_from_the_others() -> None:
    offered = {t.purpose: templates.languages_for(t) for t in templates.STANDARD}
    assert "te" in offered["callback_time"]
    assert set(offered["missed_call"]) == set(offered["save_number"]) == {"en", "hi"}


async def test_the_switch_column_of_one_message_is_not_the_others() -> None:
    tenant_id = await _tenant()
    await switch(tenant_id, "save_number")
    async with tenant_session(tenant_id) as session:
        assert await cm.read_switch(session, "save_number") is True
        assert await cm.read_switch(session, "missed_call") is False
