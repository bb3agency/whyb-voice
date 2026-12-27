"""What the client's WhatsApp screen stands on (D-1148): the business profile and its picture,
the live steps, the payment row, what was sent, and Meta's webhooks arriving late, twice, out of
order or about somebody else.

Graph is reached only through `httpx.MockTransport` or a per-test replacement of one `graph`
call. Each test mints its own tenant. `scripts/walk_whatsapp.py` drives the same path through the
running API, workers and browser.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.db.session import tenant_session
from apps.api.main import app as api_app
from apps.api.whatsapp import accounts, graph, profile, routes, sends, signup, templates
from apps.api.whatsapp.webhooks import extract_events
from apps.workers import whatsapp_meta
from arq import Retry
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.live_updates_test import captured as captured
from tests.whatsapp_meta_health_test import (
    _account,
    _client,
    _connect,
    _connected,
    _entry,
    _graph_answering,
    _waba,
)
from tests.whatsapp_meta_health_test import fake_graph as fake_graph
from tests.whatsapp_meta_health_test import meta_app as meta_app

pytestmark = [pytest.mark.rls]

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64
DETAILS = profile.ProfileDraft(
    business_name="Lakshmi Traders",
    category="RETAIL",
    description="Rice and pulses in Vijayawada.",
    email="shop@lakshmi.example",
    address="12 Main Road, Vijayawada",
    websites=["https://lakshmi.example"],
)


@pytest.fixture(autouse=True)
def quiet(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(whatsapp_meta, "alert", lambda *_a, **_k: None)
    monkeypatch.setattr("apps.api.whatsapp.token_health.alert", lambda *_a, **_k: None)


def _now() -> int:
    return int(datetime.now(UTC).timestamp())


# --- Graph, on the wire ---------------------------------------------------------------------


@pytest.mark.parametrize("nested", [False, True])
async def test_the_profile_is_read_in_both_shapes_metas_page_shows(
    monkeypatch: pytest.MonkeyPatch, nested: bool
) -> None:
    held = {"vertical": "RETAIL", "websites": ["https://a.example"], "about": "Open 9 to 9"}
    seen: list[httpx.Request] = []
    _graph_answering(
        monkeypatch, 200, {"data": [{"business_profile": held} if nested else held]}, seen
    )
    assert await graph.business_profile(phone_number_id="55", token="t") == held
    assert seen[0].url.path.endswith("/55/whatsapp_business_profile")
    assert seen[0].headers["authorization"] == "Bearer t"


async def test_a_picture_goes_up_in_two_steps_and_comes_back_as_a_handle(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path.endswith("/uploads"):
            return httpx.Response(200, json={"id": "upload:MTphdHQ=?sig=ARZ_x-1"})
        return httpx.Response(200, json={"h": "4::aW"})

    monkeypatch.setattr(
        graph,
        "egress_client",
        lambda **kw: httpx.AsyncClient(transport=httpx.MockTransport(handler), **kw),
    )
    handle = await graph.upload_picture(app_id="77", token="t", data=PNG, content_type="image/png")
    assert handle == "4::aW"
    start, body = seen
    assert dict(start.url.params) == {
        "file_name": "profile.png",
        "file_length": str(len(PNG)),
        "file_type": "image/png",
    }
    assert "upload:MTphdHQ=" in str(body.url) and "sig=ARZ_x-1" in str(body.url)
    assert body.headers["authorization"] == "OAuth t" and body.headers["file_offset"] == "0"
    assert body.content == PNG


async def test_an_upload_session_that_is_not_one_is_never_put_in_a_path(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[httpx.Request] = []
    _graph_answering(monkeypatch, 200, {"id": "upload:a/../../me?x=1 2"}, seen)
    with pytest.raises(graph.GraphError):
        await graph.upload_picture(app_id="77", token="t", data=PNG, content_type="image/png")
    assert len(seen) == 1


async def test_health_is_read_part_by_part_not_from_metas_overall_word(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Meta's own calling example says BLOCKED overall while every part can send."""

    async def read(entities: list[dict[str, Any]]) -> graph.PhoneInfo:
        health = {"can_send_message": "BLOCKED", "entities": entities}
        _graph_answering(monkeypatch, 200, {"status": "CONNECTED", "health_status": health}, [])
        return await graph.phone_info(phone_number_id="55", token="t")

    fine = await read([{"entity_type": "PHONE_NUMBER", "can_send_message": "AVAILABLE"}])
    assert (fine.status, fine.health_read, fine.block_code) == ("CONNECTED", True, None)
    stopped = {"can_send_message": "BLOCKED", "errors": [{"error_code": 131042}]}
    assert (await read([{"entity_type": "WABA", **stopped}])).block_code == "131042"
    assert (await read([{"entity_type": "APP", **stopped}])).block_code is None


# --- before and during the connection -------------------------------------------------------


def test_metas_window_is_filled_in_only_for_a_new_number() -> None:
    setup = routes.extras_for("new", DETAILS)["setup"]
    assert setup["business"]["name"] == "Lakshmi Traders"
    assert setup["business"]["website"] == "https://lakshmi.example"
    assert setup["phone"] == {
        "displayName": "Lakshmi Traders",
        "category": "RETAIL",
        "description": "Rice and pulses in Vijayawada.",
    }
    for choice in ("grant_access", "reconnect"):
        assert routes.extras_for(choice, DETAILS) == {"setup": {}}
    # Meta marks all three of `phone`'s fields Required: one missing sends none.
    part = profile.ProfileDraft(business_name="Lakshmi Traders", category="RETAIL")
    assert "phone" not in routes.extras_for("new", part)["setup"]


async def _sign_up(tenant_id: UUID, waba: str) -> signup.ConnectOutcome:
    user_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        _setup, state = await signup.start(session, tenant_id=tenant_id, user_id=user_id)
        return await signup.connect(
            session,
            tenant_id=tenant_id,
            user_id=user_id,
            payload=signup.ConnectIn(state, "abc", "FINISH", waba, "555000111", "777", DETAILS),
        )


async def test_the_typed_details_reach_the_profile_and_are_then_forgotten(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    saved: list[dict[str, Any]] = []

    async def save(**kw: Any) -> None:
        saved.append(kw["fields"])

    monkeypatch.setattr(graph, "update_business_profile", save)
    tenant_id = await _client()
    outcome = await _sign_up(tenant_id, _waba())
    assert saved == [
        {
            "vertical": "RETAIL",
            "description": "Rice and pulses in Vijayawada.",
            "email": "shop@lakshmi.example",
            "address": "12 Main Road, Vijayawada",
            "websites": ["https://lakshmi.example"],
        }
    ]
    account = await _account(tenant_id, outcome.account_id)
    assert (account.profile_waiting, account.profile_error) == (False, None)


async def test_a_refused_profile_leaves_the_number_connected_and_finish_tries_again(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    answers: list[Exception | None] = [
        graph.GraphError("profile_save", status=400, meta_code=100, user_message="Bad email"),
        None,
    ]

    async def save(**_kw: Any) -> None:
        answer = answers.pop(0)
        if answer is not None:
            raise answer

    monkeypatch.setattr(graph, "update_business_profile", save)
    tenant_id = await _client()
    outcome = await _sign_up(tenant_id, _waba())
    account = await _account(tenant_id, outcome.account_id)
    assert outcome.status == account.status == "connected"
    assert (account.profile_waiting, account.profile_error) == (True, profile.PROFILE_REFUSED)
    async with tenant_session(tenant_id) as session:
        kept = await profile.pending(session, account_id=account.id)
        assert kept is not None and kept.email == "shop@lakshmi.example"
        await accounts.finish_setup(session, tenant_id=tenant_id, account_id=account.id)
    account = await _account(tenant_id, outcome.account_id)
    assert (account.profile_waiting, account.profile_error) == (False, None)


async def test_a_number_meta_already_has_connected_is_not_registered_again(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def info(**_kw: Any) -> graph.PhoneInfo:
        return graph.PhoneInfo(
            "+91 98765 43210", "Lakshmi Traders", "GREEN", "APPROVED", "TIER_250", "CONNECTED"
        )

    monkeypatch.setattr(graph, "phone_info", info)
    tenant_id = await _client()
    outcome = await _connect(tenant_id, _waba())
    assert outcome.status == "connected" and outcome.pin is None
    assert fake_graph["register"] == []
    assert (await _account(tenant_id, outcome.account_id)).registered is True


async def test_a_number_with_an_old_pin_is_given_the_new_one(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Connected, disconnected and connected again: Meta keeps the PIN nobody here kept."""
    held = {"pin": "111222"}

    async def register(*, phone_number_id: str, token: str, pin: str) -> None:
        if pin != held["pin"]:
            raise graph.GraphError("register", status=400, meta_code=graph.PIN_MISMATCH_CODE)

    async def set_pin(*, phone_number_id: str, token: str, pin: str) -> None:
        held["pin"] = pin

    monkeypatch.setattr(graph, "register_number", register)
    monkeypatch.setattr(graph, "set_pin", set_pin)
    outcome = await _connect(await _client(), _waba())
    assert outcome.status == "connected" and outcome.pin == held["pin"]


async def test_a_template_meta_still_holds_is_taken_up_not_failed(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    held = {
        "now": graph.HeldTemplate(
            "99", "APPROVED", graph.MessageParts("Order {{1}} is ready. Thank you.")
        )
    }

    async def exists(**_kw: Any) -> Any:
        raise graph.GraphError(
            "template_create",
            status=400,
            meta_code=100,
            meta_subcode=graph.TEMPLATE_EXISTS_SUBCODE,
        )

    async def find(**_kw: Any) -> graph.HeldTemplate:
        return held["now"]

    monkeypatch.setattr(graph, "create_template", exists)
    monkeypatch.setattr(graph, "find_template", find)

    async def submit(name: str) -> tuple[str, str]:
        async with tenant_session(tenant_id) as session:
            made = await templates.insert_template(
                session,
                tenant_id=tenant_id,
                account_id=account_id,
                name=name,
                language="en",
                category="UTILITY",
                body="Your order {{1}} is ready. Thank you.",
                variables=[{"label": "Order", "example": "12"}],
                origin="client",
                purpose=None,
            )
            assert made is not None
            status = await templates.submit(session, template_id=made, waba_id=waba, token="t")
            body = (
                await session.execute(
                    text("SELECT body FROM whatsapp_templates WHERE id = :id"), {"id": made}
                )
            ).scalar_one()
        return status, str(body)

    # Meta's own words are the ones that will be sent, so they are the ones shown.
    assert await submit("order_ready") == ("approved", "Order {{1}} is ready. Thank you.")
    held["now"] = graph.HeldTemplate(
        "98", "APPROVED", graph.MessageParts("Order {{1}} for {{2}} is ready. Thanks.")
    )
    assert (await submit("order_two"))[0] == "submit_failed"


@pytest.mark.parametrize(("status", "code"), [(0, None), (401, 190), (400, 100)])
def test_metas_answer_is_never_our_own_status(status: int, code: int | None) -> None:
    """Meta's 401 sent on as ours would sign the owner out, and 0 is no answer at all."""
    assert graph.GraphError("code_exchange", status=status, meta_code=code).status == 503


# --- the profile routes ---------------------------------------------------------------------


async def _owner(role: str = "owner") -> tuple[UUID, dict[str, str]]:
    tenant_id, slug, token = await _make_tenant(role)
    return tenant_id, {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}


def _http() -> httpx.AsyncClient:
    peer = f"2001:db8:{uuid.uuid4().hex[:4]}::1"
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=api_app, client=(peer, 1)), base_url="http://api"
    )


@pytest.fixture
def meta_profile(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """Meta's copy of the profile; `refuse` is raised by the next save."""
    held: dict[str, Any] = {"vertical": "RETAIL", "about": "Open 9 to 9", "refuse": None}

    async def read(**_kw: Any) -> dict[str, Any]:
        return {k: v for k, v in held.items() if k != "refuse"}

    async def save(*, phone_number_id: str, token: str, fields: dict[str, Any]) -> None:
        if held["refuse"] is not None:
            raise held["refuse"]
        held.update(fields)

    async def upload(**_kw: Any) -> str:
        return "4::aW"

    monkeypatch.setattr(graph, "business_profile", read)
    monkeypatch.setattr(graph, "update_business_profile", save)
    monkeypatch.setattr(graph, "upload_picture", upload)
    return held


async def test_the_owner_changes_the_profile_and_reads_back_what_meta_holds(
    meta_app: None, fake_graph: dict[str, Any], meta_profile: dict[str, Any]
) -> None:
    tenant_id, headers = await _owner()
    account_id, _waba_id = await _connected(tenant_id)
    url = f"/v1/whatsapp/accounts/{account_id}"

    async def send(http: httpx.AsyncClient, name: str, data: bytes, kind: str) -> httpx.Response:
        files = {"file": (name, data, kind)}
        return await http.post(f"{url}/picture", headers=headers, files=files)

    async with _http() as http:
        saved = await http.patch(
            f"{url}/profile", headers=headers, json={"description": " Rice and pulses. "}
        )
        picture = await send(http, "x.gif", PNG, "image/gif")
        not_picture = await send(http, "x.png", b"GIF89a", "image/png")
        too_big = await send(http, "x.png", PNG + b"0" * profile.PICTURE_MAX_BYTES, "image/png")
        blank = await http.patch(f"{url}/profile", headers=headers, json={"about": " "})
        unknown = await http.patch(f"{url}/profile", headers=headers, json={"category": "SHOP"})
        form = await http.get("/v1/whatsapp/profile-form", headers=headers)
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert (body["state"], body["category"]) == ("ok", "RETAIL")
    assert (body["description"], body["about"]) == ("Rice and pulses.", "Open 9 to 9")
    # The file's own bytes decide what it is, not its name or what the browser called it.
    assert picture.status_code == 200 and meta_profile["profile_picture_handle"] == "4::aW"
    assert not_picture.status_code == 422 and too_big.status_code == 413
    assert blank.status_code == unknown.status_code == 422
    assert form.json()["limits"]["about"] == 139
    assert {"id": "RETAIL", "label": "Shopping and Retail"} in form.json()["categories"]
    async with tenant_session(tenant_id) as session:
        actions = (
            await session.execute(
                text(
                    "SELECT action, row_to_json(a)::text FROM audit_log a WHERE object_id = :o "
                    "AND action LIKE 'whatsapp.p%' ORDER BY at"
                ),
                {"o": str(account_id)},
            )
        ).all()
    assert [a[0] for a in actions] == ["whatsapp.profile_updated", "whatsapp.picture_updated"]
    assert "Rice" not in str(actions), "the audit names the fields, never what was typed"


async def test_metas_refusal_is_shown_in_metas_words_and_a_busy_meta_is_not_the_owners_fault(
    meta_app: None, fake_graph: dict[str, Any], meta_profile: dict[str, Any]
) -> None:
    tenant_id, headers = await _owner()
    account_id, _ = await _connected(tenant_id)
    url = f"/v1/whatsapp/accounts/{account_id}/profile"
    async with _http() as http:
        meta_profile["refuse"] = graph.GraphError(
            "profile_save", status=400, meta_code=100, user_message="Use a real web address."
        )
        refused = await http.patch(url, headers=headers, json={"websites": ["https://x.example"]})
        meta_profile["refuse"] = graph.GraphError("profile_save", status=0, meta_code=None)
        busy = await http.patch(url, headers=headers, json={"address": "1 Road"})
    assert refused.status_code == 422
    assert "Use a real web address." in refused.json()["detail"]
    assert busy.status_code >= 500 and busy.json()["type"].endswith(profile.PROFILE_UNREACHABLE)
    assert (await _account(tenant_id, account_id)).status == "connected"


async def test_staff_may_look_but_not_change_and_are_not_shown_the_billing_address(
    meta_app: None, fake_graph: dict[str, Any], meta_profile: dict[str, Any]
) -> None:
    tenant_id, headers = await _owner("staff")
    account_id, _ = await _connected(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = 'owner@x.example' WHERE id = :t"),
            {"t": tenant_id},
        )
    url = f"/v1/whatsapp/accounts/{account_id}/profile"
    async with _http() as http:
        read = await http.get(url, headers=headers)
        write = await http.patch(url, headers=headers, json={"about": "Hi"})
        form = await http.get("/v1/whatsapp/profile-form", headers=headers)
    assert read.status_code == 200 and write.status_code == 403
    assert form.json()["suggested"]["email"] is None


async def test_an_unread_profile_is_unknown_not_empty(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, headers = await _owner()
    account_id, _ = await _connected(tenant_id)
    failure: dict[str, Any] = {"status": 0, "meta_code": None}

    async def fails(**_kw: Any) -> Any:
        raise graph.GraphError("profile_read", **failure)

    monkeypatch.setattr(graph, "business_profile", fails)
    url = f"/v1/whatsapp/accounts/{account_id}/profile"
    async with _http() as http:
        assert (await http.get(url, headers=headers)).json()["state"] == "unavailable"
        failure.update(status=401, meta_code=190)
        assert (await http.get(url, headers=headers)).json()["state"] == "reconnect"
    assert (await _account(tenant_id, account_id)).token_state() == "invalid"


# --- Meta's webhooks ------------------------------------------------------------------------


def _removal(event: str, waba: str, *, at: int, app: str | None = None) -> dict[str, Any]:
    """Meta's documented shape: the entry is OUR portfolio, the account is in `waba_info`."""
    info = {"waba_id": waba, "owner_business_id": "1284923862322270"}
    if app is not None:
        info["partner_app_id"] = app
    value = {"event": event, "waba_info": info}
    return _entry("account_update", value, waba="2949482758682047", at=at)


async def _ingest(payload: dict[str, Any], attempt: int = 1) -> list[str]:
    return [
        await whatsapp_meta.ingest_whatsapp_event({"job_try": attempt}, {"event": e.payload()})
        for e in extract_events(payload)
    ]


@pytest.mark.parametrize("event", ["PARTNER_APP_UNINSTALLED", "PARTNER_REMOVED"])
async def test_a_client_removing_us_in_meta_reaches_the_screen_by_itself(
    meta_app: None, fake_graph: dict[str, Any], captured: list[Any], event: str
) -> None:
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    captured.clear()
    # Another provider's app removed from the same account is not ours.
    assert await _ingest(_removal(event, waba, at=_now() + 1, app="42")) == ["another_app"]
    assert (await _account(tenant_id, account_id)).removed_in_meta is False
    assert await _ingest(_removal(event, waba, at=_now() + 1)) == ["account_recorded"]
    account = await _account(tenant_id, account_id)
    assert account.removed_in_meta and account.status == "needs_attention"
    assert (tenant_id, frozenset({"integrations"})) in captured


async def test_a_late_report_of_the_last_removal_does_not_end_the_new_connection(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    subscribed: list[str] = []

    async def subscribe(*, waba_id: str, token: str) -> None:
        subscribed.append(waba_id)

    monkeypatch.setattr(graph, "subscribe_app", subscribe)
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    await _ingest(_removal("PARTNER_APP_UNINSTALLED", waba, at=_now() + 1))
    await _connect(tenant_id, waba, reconnect=True)
    account = await _account(tenant_id, account_id)
    assert (account.status, account.removed_in_meta) == ("connected", False)
    assert subscribed == [waba, waba], "the removal took the subscription with it"
    late = _removal("PARTNER_REMOVED", waba, at=_now() - 3600)
    assert await _ingest(late) == ["before_connection"]
    assert (await _account(tenant_id, account_id)).token_state() == "ok"


async def test_an_event_reaches_only_the_client_who_has_the_account_now(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    stopped: list[str] = []

    async def unsubscribe(*, waba_id: str, token: str) -> None:
        stopped.append(waba_id)

    monkeypatch.setattr(graph, "unsubscribe_app", unsubscribe)
    first, second = await _client(), await _client()
    waba = _waba()
    old = (await _connect(first, waba)).account_id
    with pytest.raises(ProblemError):
        await _connect(second, waba)
    async with tenant_session(first) as session:
        await accounts.disconnect(session, tenant_id=first, account_id=old)
    assert stopped == [waba]
    broke = _entry("account_update", {"event": "ACCOUNT_VIOLATION"}, waba=waba, at=_now() + 1)
    assert await _ingest(broke) == ["unclaimed"]
    new = (await _connect(second, waba)).account_id
    assert await _ingest(broke) == ["account_recorded"]
    assert (await _account(second, new)).account_alert == "ACCOUNT_VIOLATION"
    assert (await _account(first, old)).account_alert is None


async def test_the_name_verdict_is_told_in_the_numbers_own_words(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    named = {"status": "PENDING_REVIEW", "name": "Lakshmi Traders"}

    async def info(**_kw: Any) -> graph.PhoneInfo:
        return graph.PhoneInfo(
            "+91 98765 43210", named["name"], "GREEN", named["status"], "TIER_250"
        )

    monkeypatch.setattr(graph, "phone_info", info)
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)

    def verdict(decision: str, reason: str | None, at: int, number: str = "919876543210") -> Any:
        value = {
            "display_phone_number": number,
            "decision": decision,
            "requested_verified_name": "Lakshmi",
            "rejection_reason": reason,
        }
        return _entry("phone_number_name_update", value, waba=waba, at=at)

    other = verdict("REJECTED", "NAME_FORMAT_UNACCEPTABLE", _now() + 1, "15550783881")
    assert await _ingest(other) == ["another_number"]
    named["status"] = "DECLINED"
    at = _now() + 10
    await _ingest(verdict("REJECTED", "NAME_FORMAT_UNACCEPTABLE", at))
    account = await _account(tenant_id, account_id)
    assert (account.name_status, account.name_rejection) == ("DECLINED", "NAME_FORMAT_UNACCEPTABLE")
    assert account.name_decided_at == datetime.fromtimestamp(at, UTC)
    named.update(status="APPROVED", name="Lakshmi Traders Vijayawada")
    await _ingest(verdict("APPROVED", None, at + 60))
    # The rejection again, redelivered late.
    await _ingest(verdict("REJECTED", "NAME_FORMAT_UNACCEPTABLE", at))
    account = await _account(tenant_id, account_id)
    assert (account.name_status, account.name_rejection) == ("APPROVED", None)
    assert account.verified_name == "Lakshmi Traders Vijayawada"


def _status(word: str, at: int, *, number: str = "555000111", **more: Any) -> dict[str, Any]:
    said = {"id": "wamid.x", "status": word, "timestamp": str(at), "recipient_id": "91", **more}
    return {"metadata": {"phone_number_id": number}, "statuses": [said]}


async def test_the_payment_row_follows_the_later_of_metas_two_signs(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    start = _now() + 1

    async def after(value: dict[str, Any]) -> str:
        # The last try: a failure that names no message we keep is looked for first.
        await _ingest(_entry("messages", value, waba=waba, at=start), attempt=WORKER_MAX_TRIES)
        return (await _account(tenant_id, account_id)).payment

    unpaid = {"errors": [{"code": 131042, "title": "Business eligibility payment issue"}]}
    regular, free = {"pricing": {"type": "regular"}}, {"pricing": {"type": "free_customer_service"}}
    assert (await _account(tenant_id, account_id)).payment == "unconfirmed"
    assert await after(_status("delivered", start, **free)) == "unconfirmed"
    assert await after(_status("failed", start, number="999", **unpaid)) == "unconfirmed"
    assert await after(_status("delivered", start + 10, **regular)) == "working"
    assert await after(_status("failed", start + 20, **unpaid)) == "problem"
    assert await after(_status("read", start + 15, **regular)) == "problem", "older"
    assert await after(_status("delivered", start + 30, **regular)) == "working"
    account = await _account(tenant_id, account_id)
    assert account.last_send_error == "131042"
    assert account.last_delivered_at == datetime.fromtimestamp(start + 30, UTC)


async def test_a_send_meta_refuses_on_the_spot_says_so_about_the_account(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    tenant_id = await _client()
    account_id, _ = await _connected(tenant_id)
    credential = (await _account(tenant_id, account_id)).credential_id
    assert credential is not None

    async def refused(code: int) -> accounts.Account:
        async with tenant_session(tenant_id) as session:
            await sends.note_refusal(
                session, credential_id=credential, status=400, body={"error": {"code": code}}
            )
            return await accounts.get_account(session, account_id)

    assert (await refused(131042)).payment == "problem"
    unregistered = await refused(133010)
    assert (unregistered.status, unregistered.registered) == ("needs_attention", False)
    async with tenant_session(tenant_id) as session:
        await accounts.finish_setup(session, tenant_id=tenant_id, account_id=account_id)
    assert fake_graph["register"] == ["555000111", "555000111"]
    assert (await _account(tenant_id, account_id)).status == "connected"


async def test_checking_again_does_not_call_a_stopped_account_connected(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    at = _now() + 1
    ban = {"event": "DISABLED_UPDATE", "ban_info": {"waba_ban_state": "DISABLE"}}
    back = {"event": "DISABLED_UPDATE", "ban_info": {"waba_ban_state": "REINSTATE"}}
    await _ingest(_entry("account_update", back, waba=waba, at=at + 60))
    # The ban itself, delivered after its own lifting.
    await _ingest(_entry("account_update", ban, waba=waba, at=at))
    assert (await _account(tenant_id, account_id)).status == "connected"
    await _ingest(_entry("account_update", ban, waba=waba, at=at + 120))
    async with tenant_session(tenant_id) as session:
        await accounts.finish_setup(session, tenant_id=tenant_id, account_id=account_id)
    assert (await _account(tenant_id, account_id)).status == "needs_attention"


async def test_a_verdict_that_outruns_our_own_record_is_tried_again(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    tenant_id = await _client()
    account_id, waba = await _connected(tenant_id)
    at = _now() + 100

    def verdict(event: str, when: int) -> dict[str, Any]:
        value = {
            "event": event,
            "message_template_id": 4242,
            "message_template_name": "order_ready",
            "message_template_language": "en",
        }
        return _entry("message_template_status_update", value, waba=waba, at=when)

    with pytest.raises(Retry):
        await _ingest(verdict("APPROVED", at))
    assert await _ingest(verdict("APPROVED", at), attempt=3) == ["template_unknown"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO whatsapp_templates (id, tenant_id, account_id, name, language, "
                "category, body, origin, status, created_at, updated_at) VALUES (:i, :t, :a, "
                "'order_ready', 'en', 'UTILITY', 'Ready.', 'client', 'pending', now(), now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "a": account_id},
        )
    assert await _ingest(verdict("PAUSED", at + 60)) == ["paused"]
    assert await _ingest(verdict("APPROVED", at)) == ["paused"], "older than the pause"


async def test_the_screen_counts_the_ready_made_messages(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    tenant_id, headers = await _owner()
    account_id, waba = await _connected(tenant_id)
    await whatsapp_meta.seed_whatsapp_templates(
        {}, {"tenant_id": str(tenant_id), "account_id": str(account_id)}
    )
    async with tenant_session(tenant_id) as session:
        first = (
            await session.execute(
                text("SELECT meta_template_id FROM whatsapp_templates ORDER BY id LIMIT 1")
            )
        ).scalar_one()
        # An account connected before this screen existed holds no sign-in time.
        await session.execute(text("UPDATE whatsapp_accounts SET signed_in_at = NULL"))
    value = {"event": "APPROVED", "message_template_id": int(first)}
    await _ingest(_entry("message_template_status_update", value, waba=waba, at=_now() + 5))
    async with _http() as http:
        (shown,) = (await http.get("/v1/whatsapp", headers=headers)).json()["accounts"]
    messages = shown["messages"]
    assert messages["approved"] == 1 and messages["total"] > 1
    assert messages["waiting"] == messages["total"] - 1 and messages["last_decided_at"]
    assert (shown["payment"], shown["removed_in_meta"]) == ("unconfirmed", False)
    assert shown["signed_in_at"] is not None


# --- what was sent --------------------------------------------------------------------------


async def _lead_event(tenant_id: UUID, lead: UUID, status: str, ref: str | None, rule: str) -> None:
    payload = {
        "channel": "whatsapp",
        "kind": "client_follow_up",
        "template": "order_ready",
        "status": status,
        "message_ref": ref,
        "rule": rule or None,
    }
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, "
                "created_at, updated_at) VALUES (:i, :t, :l, 'notification', "
                "jsonb_strip_nulls(CAST(:p AS jsonb)), 'system', now(), now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "l": lead, "p": json.dumps(payload)},
        )


async def test_history_shows_every_kind_of_message_masked_and_to_its_own_client_only(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    tenant_id, headers = await _owner()
    account_id, _ = await _connected(tenant_id)
    credential = (await _account(tenant_id, account_id)).credential_id
    lead, tool, call = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        agent = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        known = {"t": tenant_id, "a": agent}
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "data, created_at, updated_at) VALUES (:i, :t, :a, '+919848012345', 'Ravi', "
                "'inbound_call', 'new', '{}'::jsonb, now(), now())"
            ),
            {"i": lead, **known},
        )
        await session.execute(
            text(
                "INSERT INTO action_tools (id, tenant_id, agent_id, kind, provider, name, "
                "description, credential_id, config, params, created_at, updated_at) VALUES "
                "(:i, :t, :a, 'whatsapp', 'meta_cloud', 'send_details', 'Sends details', :c, "
                "'{}'::jsonb, '[]'::jsonb, now(), now())"
            ),
            {"i": tool, "c": credential, **known},
        )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                "status, from_e164, created_at, updated_at) VALUES (:i, :t, :a, :e, "
                "'inbound', 'completed', '+919848067890', now(), now())"
            ),
            {"i": call, "e": f"e-{call}", **known},
        )
        for outcome in ("delivered", "consent_not_asked"):
            await session.execute(
                text(
                    "INSERT INTO action_invocations (id, tenant_id, agent_id, tool_id, source, "
                    "status, call_ref, created_at, updated_at) VALUES (:i, :t, :a, :tool, "
                    "'in_call', :s, :e, now(), now())"
                ),
                {"i": uuid.uuid4(), "tool": tool, "s": outcome, "e": f"e-{call}", **known},
            )
    await _lead_event(tenant_id, lead, "sent", "r1", "")
    await _lead_event(tenant_id, lead, "sent", "r2", "")
    await _lead_event(tenant_id, lead, "failed", "r2", "whatsapp_not_delivered")
    await _lead_event(tenant_id, lead, "failed", None, "whatsapp_http_400")
    await _lead_event(tenant_id, lead, "blocked", None, "dnc")
    _other, stranger = await _owner()
    url = f"/v1/whatsapp/accounts/{account_id}/history"
    async with _http() as http:
        mine = await http.get(url, headers=headers)
        theirs = await http.get(url, headers=stranger)
    assert theirs.status_code == 404
    assert sorted((r["source"], r["outcome"], r["phone_last4"]) for r in mine.json()) == [
        ("call", "sent", "7890"),
        ("lead", "not_delivered", "2345"),
        ("lead", "not_sent", "2345"),
        ("lead", "sent", "2345"),
    ]
    assert "98480" not in mine.text


def test_a_payment_tie_is_read_as_the_problem() -> None:
    at = datetime.now(UTC)
    assert sends.payment_state(charged_at=at, error_at=at) == "problem"
    assert sends.payment_state(charged_at=at, error_at=at - timedelta(seconds=1)) == "working"


# --- the number's PIN -----------------------------------------------------------------------


async def test_the_owner_sets_a_new_pin_and_it_is_only_in_the_answer(
    meta_app: None,
    fake_graph: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    tenant_id, headers = await _owner()
    account_id, waba = await _connected(tenant_id)
    set_at_meta: list[str] = []

    async def _set(*, phone_number_id: str, token: str, pin: str) -> None:
        set_at_meta.append(pin)

    monkeypatch.setattr(graph, "set_pin", _set)
    alarms: list[str] = []
    monkeypatch.setattr(whatsapp_meta, "alert", lambda _s, code, **_k: alarms.append(code))
    url = f"/v1/whatsapp/accounts/{account_id}/pin"
    with caplog.at_level("DEBUG"):
        async with _http() as http:
            answer = await http.post(url, headers=headers)
    pin = answer.json()["pin"]
    assert set_at_meta == [pin] and len(pin) == 6
    assert pin not in caplog.text
    async with tenant_session(tenant_id) as session:
        audit = (
            await session.execute(
                text(
                    "SELECT to_jsonb(a)::text FROM audit_log a "
                    "WHERE action = 'whatsapp.pin_set' AND object_id = :a"
                ),
                {"a": str(account_id)},
            )
        ).scalars()
        kept = (
            await session.execute(text("SELECT to_jsonb(a)::text FROM whatsapp_accounts a"))
        ).scalar_one()
    (entry,) = list(audit)
    assert f'"{pin}"' not in entry + kept

    # Meta reports the change to us as well: ours is no alarm, the next one is.
    changed = {"event": "PIN_CHANGED", "display_phone_number": "919876543210"}
    for shift, expected in ((0, []), (3600, ["whatsapp_number_pin_changed"])):
        (event,) = extract_events(_entry("security", changed, waba, _now() + shift))
        await whatsapp_meta._apply(account_id, tenant_id, event)
        assert alarms == expected


async def test_a_pin_meta_did_not_confirm_and_a_number_whose_pin_is_the_owners(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, headers = await _owner()
    account_id, _ = await _connected(tenant_id)

    async def _silent(**_: Any) -> None:
        raise graph.GraphError("set_pin", status=0, meta_code=None)

    monkeypatch.setattr(graph, "set_pin", _silent)
    url = f"/v1/whatsapp/accounts/{account_id}/pin"
    async with _http() as http:
        unsure = await http.post(url, headers=headers)
        async with tenant_session(tenant_id) as session:
            await session.execute(text("UPDATE whatsapp_accounts SET onboarding = 'business_app'"))
        theirs = await http.post(url, headers=headers)
    assert unsure.json()["type"].endswith("/whatsapp_pin_not_confirmed")
    assert theirs.json()["type"].endswith("/whatsapp_pin_not_ours")
    async with tenant_session(tenant_id) as session:
        kept = await session.execute(
            text(
                "SELECT action FROM audit_log WHERE object_id = :a AND action LIKE 'whatsapp.pin%'"
            ),
            {"a": str(account_id)},
        )
    # Who asked is kept though the request failed, and it does not claim the PIN changed.
    assert list(kept.scalars()) == ["whatsapp.pin_set_unconfirmed"]


async def test_an_operator_viewing_the_account_sets_no_pin_and_sends_no_message() -> None:
    from apps.api.core.context import Principal
    from apps.api.whatsapp.caller_message_routes import send_caller_message_again

    viewer = Principal(
        realm="admin",
        user_id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        role="superadmin",
        impersonating=True,
    )
    nothing: Any = None
    with pytest.raises(ProblemError) as pin:
        await routes.new_pin(uuid.uuid4(), nothing, nothing, viewer)
    with pytest.raises(ProblemError) as message:
        await send_caller_message_again("missed_call", nothing, viewer, nothing)
    assert pin.value.kind == message.value.kind == "permission"


async def test_a_deleted_message_does_not_use_up_the_limit(
    meta_app: None, fake_graph: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: a business that removed old messages at Meta, which its list no longer shows,
    is told it has too many and cannot write a new one."""
    tenant_id, headers = await _owner()
    account_id, _waba = await _connected(tenant_id)
    monkeypatch.setattr(templates, "MAX_TEMPLATES_PER_ACCOUNT", 1)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM whatsapp_templates"))
        await session.execute(
            text(
                "INSERT INTO whatsapp_templates (id, tenant_id, account_id, name, language, "
                "category, body, origin, status, created_at, updated_at) VALUES (:i, :t, :a, "
                "'old_offer', 'en', 'UTILITY', 'Gone.', 'client', 'deleted', now(), now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "a": account_id},
        )

    def message(name: str, body: str) -> dict[str, Any]:
        return {
            "account_id": str(account_id),
            "name": name,
            "language": "en",
            "category": "UTILITY",
            "body": body,
            "variables": [],
        }

    async with _http() as http:
        path = "/v1/whatsapp/templates"
        made = await http.post(path, headers=headers, json=message("ready", "It is ready."))
        assert made.status_code == 201, made.text
        full = await http.post(path, headers=headers, json=message("late", "It is late."))
    assert full.status_code == 422
    assert full.json()["type"].endswith("/whatsapp_template_limit")


async def test_sending_one_of_our_messages_again_keeps_it_ours(
    meta_app: None, fake_graph: dict[str, Any]
) -> None:
    """The message a switch sends to callers is found by `origin` and `purpose`.

    FAILS IF: Send again, which goes through the edit, leaves the switch without its message."""
    tenant_id, headers = await _owner()
    account_id, _waba = await _connected(tenant_id)
    await whatsapp_meta.seed_whatsapp_templates(
        {}, {"tenant_id": str(tenant_id), "account_id": str(account_id)}
    )
    async with tenant_session(tenant_id) as session:
        held = (
            await session.execute(
                text(
                    "UPDATE whatsapp_templates SET status = 'submit_failed', "
                    "rejection_code = 'meta_2' WHERE purpose = 'save_number' AND language = 'en' "
                    "RETURNING id, body, header, footer, button, variables"
                )
            )
        ).one()
    async with _http() as http:
        sent = await http.patch(
            f"/v1/whatsapp/templates/{held.id}",
            headers=headers,
            json={
                "header": held.header,
                "body": held.body,
                "footer": held.footer,
                "button": held.button,
                "details": held.variables,
            },
        )
    assert sent.status_code == 200, sent.text
    assert sent.json()["status"] in ("pending", "approved")
    assert (sent.json()["origin"], sent.json()["purpose"]) == ("whyb", "save_number")
