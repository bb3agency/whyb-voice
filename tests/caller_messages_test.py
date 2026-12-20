"""What carries the two WhatsApps to a client's callers, and what the client is told (D-1152):
readiness, the switches, a pasted AiSensy, Interakt or Meta key, what each refusal means, Meta's
later word, the history, and the ready-made messages reaching accounts connected before them."""

from __future__ import annotations

import time
import uuid
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import credentials, setups
from apps.api.copilot.actions import ToolActor
from apps.api.copilot.coverage_actions import CONNECTION_DISCONNECT
from apps.api.core.errors import ProblemError
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.db.session import tenant_session
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp import graph, history, templates
from apps.api.whatsapp.webhooks import WabaEvent, message_ref
from apps.workers import whatsapp_meta
from arq import Retry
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
        ({"en": "deleted", "hi": "deleted"}, "removed"),
        ({"en": "disabled", "hi": "rejected"}, "removed"),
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


async def test_a_key_that_carries_a_message_says_so_before_it_is_disconnected() -> None:
    """No agent uses the key, and the message it sends still stops with it."""
    tenant_id = await _tenant()
    route = await _through(tenant_id, "interakt")
    async with tenant_session(tenant_id) as session:
        await cm.write_switch(session, "save_number", tenant_id=tenant_id, enabled=False)
        assert await setups.credential_usage(session) == []
        await cm.write_switch(session, "save_number", tenant_id=tenant_id, enabled=True)
        (usage,) = await setups.credential_usage(session)
    assert usage.credential_id == route.credential_id
    assert usage.caller_messages == ("save_number",)
    assert usage.agents == ()


async def test_pip_names_the_messages_that_stop_before_it_disconnects_a_key() -> None:
    tenant_id = await _tenant()
    route = await _through(tenant_id, "interakt")
    asked = {"connection_id": str(route.credential_id)}
    actor = ToolActor(tenant_id=tenant_id, user_id=uuid.uuid4(), role="owner", impersonating=False)
    async with tenant_session(tenant_id) as session:
        await cm.write_switch(session, "save_number", tenant_id=tenant_id, enabled=False)
        unused = await CONNECTION_DISCONNECT.plan(session, actor, asked)
        assert unused.summary.endswith("No agent uses it.")
        await cm.write_switch(session, "save_number", tenant_id=tenant_id, enabled=True)
        one = await CONNECTION_DISCONNECT.plan(session, actor, asked)
    assert one.summary.endswith("“Save our number” stops going to your callers.")
    assert "No agent uses it" not in one.summary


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


# --- the review of 20 Dec 2026 ---------------------------------------------------------------


async def _account(tenant_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (await cm.accounts.list_accounts(session))[0]


async def _change(tenant_id: UUID, change: str, **values: Any) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(text(f"UPDATE whatsapp_accounts SET {change}"), values)


async def test_a_number_meta_says_cannot_send_is_not_sent_from() -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id)
    for code, state, refusal in (
        ("131031", "account_problem", "whatsapp_account_not_ready"),
        ("131042", "payment", "whatsapp_payment_problem"),
    ):
        await _change(tenant_id, "send_block_code = :c, send_block_at = now()", c=code)
        async with tenant_session(tenant_id) as session:
            ready = await cm.readiness(session, "missed_call")
        assert (ready.state, ready.routes, ready.refusal) == (state, (), refusal)


@pytest.mark.parametrize(("after", "cleared"), [(60, True), (-60, False)])
async def test_a_message_delivered_later_clears_the_block(after: int, cleared: bool) -> None:
    tenant_id = await _tenant()
    account_id = await connect_whatsapp(tenant_id)
    await _change(tenant_id, "send_block_code = '131031', send_block_at = now()")
    account = await _account(tenant_id)
    event = WabaEvent(
        account.waba_id, "delivered", "messages", "delivered", {}, str(int(time.time()) + after)
    )
    await whatsapp_meta._apply(account_id, tenant_id, event)
    assert (await _account(tenant_id)).send_block_code == (None if cleared else "131031")


async def test_the_hourly_walk_reads_a_blocked_number_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id)
    await _change(tenant_id, "send_block_code = '131031', send_block_at = now()")

    async def fine(**_: Any) -> graph.PhoneInfo:
        return graph.PhoneInfo(None, None, None, None, None, health_read=True, block_code=None)

    monkeypatch.setattr(graph, "phone_info", fine)
    await whatsapp_meta._queue_missing(tenant_id)
    assert await _state(tenant_id) == "ready"


@pytest.mark.parametrize(
    ("english", "reason"),
    [
        ("pending", "whatsapp_template_waiting"),
        ("rejected", "whatsapp_template_refused"),
        ("submit_failed", "whatsapp_template_unsent"),
        ("deleted", "whatsapp_template_removed"),
    ],
)
async def test_a_caller_left_out_because_of_english_is_told_about_english(
    english: str, reason: str
) -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id, templates={"en": english, "hi": "approved"})
    async with tenant_session(tenant_id) as session:
        ready = await cm.readiness(session, "save_number")
    assert ready.state == "ready" and ready.english is not None
    assert cm.choose(ready, call_language="hi-IN", agent_language=None) is not None
    assert cm.choose(ready, call_language="en-IN", agent_language=None) is None
    assert ready.refusal == reason


class _Meta:
    """Meta's template endpoint: `refuse` names are answered with that code."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, refuse: dict[str, int] | None = None):
        self.asked: list[tuple[str, str]] = []
        self.refuse = refuse or {}
        monkeypatch.setattr(graph, "create_template", self)

    async def __call__(self, **kw: Any) -> tuple[str, str]:
        self.asked.append((kw["name"], kw["language"]))
        if kw["name"] in self.refuse:
            raise graph.GraphError("create_template", status=400, meta_code=self.refuse[kw["name"]])
        return str(uuid.uuid4().int % 10**12), "PENDING"


async def _rows(tenant_id: UUID, message: str) -> set[tuple[str, str, str]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT name, language, status FROM whatsapp_templates WHERE purpose = :p"),
            {"p": message},
        )
        return {(str(r[0]), str(r[1]), str(r[2])) for r in rows}


async def test_a_message_deleted_at_meta_comes_back_only_when_the_owner_asks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Meta keeps a deleted template's name for 30 days, so it goes back under another."""
    tenant_id = await _tenant()
    account_id = await connect_whatsapp(tenant_id, templates={"en": "deleted", "hi": "approved"})
    meta = _Meta(monkeypatch)
    async with tenant_session(tenant_id) as session:
        await templates.seed_standard(
            session, tenant_id=tenant_id, account_id=account_id, waba_id="1", token="t"
        )
        assert not await templates.standard_missing(
            session, tenant_id=tenant_id, account_id=account_id
        )
    assert not [a for a in meta.asked if a[0].startswith(("whyb_missed_call", "whyb_save_our"))]

    async with tenant_session(tenant_id) as session:
        await cm.send_again(session, "missed_call", tenant_id=tenant_id)
        assert not await templates.standard_missing(
            session, tenant_id=tenant_id, account_id=account_id
        ), "the new name is the same message, not a missing one"
    assert meta.asked[-1] == ("whyb_missed_call_2", "en")
    assert await _rows(tenant_id, "missed_call") == {
        ("whyb_missed_call_2", "en", "pending"),
        ("whyb_missed_call", "hi", "approved"),
    }
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await cm.send_again(session, "missed_call", tenant_id=tenant_id)
    assert refused.value.code == "whatsapp_message_not_missing"


async def test_a_name_meta_still_refuses_is_tried_once_under_another(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    await connect_whatsapp(tenant_id, templates={"en": "submit_failed"})
    meta = _Meta(monkeypatch, {"whyb_missed_call": 100})
    async with tenant_session(tenant_id) as session:
        await cm.send_again(session, "missed_call", tenant_id=tenant_id)
    assert meta.asked == [("whyb_missed_call", "en"), ("whyb_missed_call_2", "en")]
    assert await _state(tenant_id) == "waiting"


async def test_a_client_may_write_a_deleted_message_again() -> None:
    tenant_id = await _tenant()
    account_id = await connect_whatsapp(tenant_id, templates={"en": "deleted"})

    async def insert(**more: Any) -> UUID | None:
        async with tenant_session(tenant_id) as session:
            return await templates.insert_template(
                session,
                tenant_id=tenant_id,
                account_id=account_id,
                name="whyb_missed_call",
                language="en",
                category="UTILITY",
                body="New words.",
                variables=[],
                origin="client",
                purpose=None,
                **more,
            )

    assert await insert(revive_deleted=False) is None
    assert await insert() is not None


async def test_a_failure_reported_before_the_send_was_recorded_is_looked_for_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    alarms: list[str] = []
    monkeypatch.setattr(whatsapp_meta, "alert", lambda _s, code, **_k: alarms.append(code))
    tenant_id = await _tenant()
    account_id = await connect_whatsapp(tenant_id)
    ref = message_ref("wamid.early")
    payload = {
        "event": {
            "waba_id": (await _account(tenant_id)).waba_id,
            "kind": "send_failed",
            "change": "messages",
            "code": "131026",
            "detail": {"message_ref": ref},
            "at": str(int(time.time())),
        }
    }
    with pytest.raises(Retry) as again:
        await whatsapp_meta.ingest_whatsapp_event({"job_try": 1}, payload)
    assert again.value.defer_score is not None and again.value.defer_score < 10_000
    assert alarms == [], "nothing is alarmed until it is settled"
    await _save_row(tenant_id, account_id, "sent", None, ref)
    assert (
        await whatsapp_meta.ingest_whatsapp_event({"job_try": 2}, payload)
        == "send_failure_recorded"
    )
    async with tenant_session(tenant_id) as session:
        status = (
            await session.execute(text("SELECT status FROM save_number_messages"))
        ).scalar_one()
    assert status == "not_delivered"
    payload["event"]["detail"] = {"message_ref": message_ref("wamid.nobody")}
    assert (
        await whatsapp_meta.ingest_whatsapp_event({"job_try": WORKER_MAX_TRIES}, payload)
        == "send_failure_recorded"
    ), "an unmatched report is closed, not retried for ever"


async def test_the_console_row_of_the_removed_price_is_skipped_without_an_alarm(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.core import platform_config

    alarms: list[Any] = []
    monkeypatch.setattr(platform_config, "alert", lambda *a, **_k: alarms.append(a))
    rows = {"whatsapp_message_inr": "0.12", "whatsapp_enabled": True}
    assert platform_config._resolve(rows, {}) == {"whatsapp_enabled": True}
    assert alarms == []
