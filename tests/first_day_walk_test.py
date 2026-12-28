"""One shop owner's road from the sign-up page to an agent that answers a real call, through
the routes the screens call and the jobs they wait for, asserting after each step what the
person sees next.

The road is walked as people walk it: a second try, the same address twice, a screen left and
come back to, papers turned down and sent again. Vendors are the test deployment's fakes; the
payment itself is `money_walk_test`'s and is only credited here.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.admin.routes import CREATE_TENANT_CONFIRMATION, readdress_invitation_confirmation
from apps.api.admin.service import create_invitation
from apps.api.agents import trial_calls
from apps.api.billing.first_payment import on_payment_credited
from apps.api.billing.service import record_entry
from apps.api.compliance import service as compliance_service
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.workers import kyc_notices, trial_notices
from apps.workers.trials import _close_if_expired, close_if_minutes_used
from apps.workers.whatsapp import SendResult, SendStatus
from sqlalchemy import text
from tests.conftest import PDF_BYTES, FakeS3, mark_paid_for_tests
from tests.kyc_two_paths_test import PNG_BYTES, _admin_headers, confirmed
from tests.signup_support import signup_terms_body

PASSWORD = "four unrelated words here"
KYC = "/v1/compliance/kyc"


@pytest.fixture(autouse=True)
def _a_deployment_that_is_open(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "self_serve_signup_enabled", True)
    monkeypatch.setattr(settings, "trial_caller_number", "+918045678901")
    monkeypatch.setattr(trial_calls, "TRIAL_CALL_ENGINES", frozenset({"fake"}))
    monkeypatch.setattr(compliance_service, "within_calling_hours", lambda *a, **k: True)


class Post:
    """The mail an owner gets from the jobs, by address."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        self.sent.append((to, subject, body))
        return True


@pytest.fixture
def post(monkeypatch: pytest.MonkeyPatch) -> Post:
    box = Post()
    for module in (kyc_notices, trial_notices):
        monkeypatch.setattr(module, "get_transport", lambda _purpose: box)
    return box


@pytest.fixture
async def made() -> AsyncIterator[list[UUID]]:
    """The accounts a walk made; their test calls are ended after it, because the shared trial
    line is one for the whole platform."""
    tenants: list[UUID] = []
    yield tenants
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            await session.execute(text("UPDATE calls SET status = 'completed'"))


def _browser(slug: str | None = None) -> httpx.AsyncClient:
    """A browser of its own: it keeps the session cookie it is given."""
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("203.0.113.9", 1)),
        base_url="https://app.whyb-test.example",
        headers={"X-Org-Slug": slug} if slug else {},
    )


async def _mailed(to: str) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = 'deliver_auth_email' "
                "AND lower(payload->>'to') = lower(:to) ORDER BY created_at, id"
            ),
            {"to": to},
        )
        return [dict(row[0]) for row in rows]


async def _promised(job: str, tenant_id: UUID) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :tid ORDER BY created_at, id"
            ),
            {"job": job, "tid": str(tenant_id)},
        )
        return [dict(row[0]) for row in rows]


def _ok(response: httpx.Response, status: int = 200) -> Any:
    assert response.status_code == status, response.text
    return response.json() if response.content else None


def _refused(response: httpx.Response, code: str) -> dict[str, Any]:
    body: dict[str, Any] = response.json()
    assert body["type"].endswith(f"/{code}"), body
    return body


@dataclass
class Owner:
    email: str
    slug: str
    tenant_id: UUID


async def _signs_up(browser: httpx.AsyncClient, email: str) -> None:
    _ok(await browser.post("/v1/auth/client/signup/start", json={"email": email}), 202)
    code = (await _mailed(email))[-1]
    assert code["kind"] == "otp_signup"
    _ok(
        await browser.post(
            "/v1/auth/client/signup/complete",
            json={"email": email, "code": code["secret"], "password": PASSWORD, "name": "Asha"},
        ),
        201,
    )


async def _sets_up_a_business(
    browser: httpx.AsyncClient, email: str, made: list[UUID], **more: Any
) -> Owner:
    name = f"Asha Flowers {uuid.uuid4().hex[:6]}"
    body = {"business_name": name, "vertical_template": "clinic", **signup_terms_body(), **more}
    created = _ok(await browser.post("/v1/auth/signup", json=body), 201)
    browser.headers["X-Org-Slug"] = created["slug"]
    owner = Owner(email, created["slug"], UUID(created["tenant_id"]))
    made.append(owner.tenant_id)
    return owner


async def _notice_address(tenant_id: UUID) -> str | None:
    async with tenant_session(tenant_id) as session:
        found = await session.scalar(text("SELECT billing_email FROM organizations"))
        return None if found is None else str(found)


async def test_a_sign_up_sent_again_answers_with_the_business_it_made(made: list[UUID]) -> None:
    """The reply was lost after the business was made. The same press again, the free address the
    form then offers, and two tabs at once all lead to the one business and its one trial."""
    async with _browser() as browser:
        email = _address("owner")
        await _signs_up(browser, email)
        owner = await _sets_up_a_business(browser, email, made)
        name = _ok(await browser.get("/v1/me"))["organization"]["name"]
        body = {"business_name": name, "vertical_template": "clinic", **signup_terms_body()}
        for again in (body, {**body, "slug": f"{owner.slug}-2"}):
            answer = _ok(await browser.post("/v1/auth/signup", json=again), 201)
            assert (answer["slug"], answer["tenant_id"]) == (owner.slug, str(owner.tenant_id))
        # Another business, or an address of its own, is one more business.
        second = _ok(
            await browser.post("/v1/auth/signup", json={**body, "slug": f"second-{owner.slug}"}),
            201,
        )
        made.append(UUID(second["tenant_id"]))
        assert second["tenant_id"] != str(owner.tenant_id)

    async with _browser() as tabs:
        email = _address("owner")
        await _signs_up(tabs, email)
        body["business_name"] = f"Asha Flowers {uuid.uuid4().hex[:6]}"
        both = await asyncio.gather(*(tabs.post("/v1/auth/signup", json=body) for _ in range(2)))
        assert len({_ok(one, 201)["tenant_id"] for one in both}) == 1
        made.append(UUID(both[0].json()["tenant_id"]))


async def test_a_notice_address_the_owner_typed_is_kept(made: list[UUID]) -> None:
    async with _browser() as browser:
        email = _address("owner")
        await _signs_up(browser, email)
        books = _address("books")
        owner = await _sets_up_a_business(browser, email, made, billing_email=books)
    assert await _notice_address(owner.tenant_id) == books


def _address(who: str) -> str:
    return f"{who}-{uuid.uuid4().hex[:8]}@whyb-test.example"


async def test_a_shop_owner_gets_from_the_sign_up_page_to_an_agent_that_answers(
    made: list[UUID], post: Post, s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    codes: list[str] = []

    async def whatsapp(_to: object, _key: str, variables: tuple[str, ...]) -> SendResult:
        codes.append(variables[0])
        return SendResult(SendStatus.DELIVERED)

    monkeypatch.setattr("apps.api.ops.admin_warnings.send_whatsapp", whatsapp)
    email = _address("owner")
    async with _browser() as gave_up:
        await _signs_up(gave_up, email)
        assert _ok(await gave_up.get("/v1/auth/client/session/status")) == {
            "signed_in": True,
            "has_business": False,
        }
        # She closes the tab here.

    # The next day, on another device, she starts again with the same address: no second
    # account, and the mail takes her back into the first.
    async with _browser() as browser:
        _ok(await browser.post("/v1/auth/client/signup/start", json={"email": email}), 202)
        way_in = (await _mailed(email))[-1]
        assert way_in["kind"] == "signup_existing_account"
        again = await browser.post(
            "/v1/auth/client/password/reset/confirm",
            json={"token": way_in["secret"], "password": f"{PASSWORD} again"},
        )
        assert again.status_code == 204, again.text
        _ok(
            await browser.post(
                "/v1/auth/client/login", json={"email": email, "password": f"{PASSWORD} again"}
            )
        )
        assert _ok(await browser.get("/v1/auth/client/accounts"))["accounts"] == []

        owner = await _sets_up_a_business(browser, email, made)
        tenant_id = owner.tenant_id
        assert await _notice_address(tenant_id) == email, "the account's mail has somewhere to go"
        panel = _ok(await browser.get("/v1/trial"))
        assert (panel["on_trial"], panel["can_call"], panel["minutes_left"]) == (True, True, 15)
        assert _ok(await browser.get("/v1/go-live"))["due"] is False

        # The first agent. A name of spaces is no name.
        assert _ok(await browser.get("/v1/first-run"))["due"] is True
        _ok(
            await browser.put(
                "/v1/first-run/brief",
                json={"brief": "We sell fresh flowers in Kakinada.", "job": "answer_calls"},
            )
        )
        blank = {"name": "   ", "language_primary": "te-IN"}
        assert (await browser.put("/v1/first-run/agent", json=blank)).status_code == 422
        assert _ok(await browser.get("/v1/first-run"))["agent_id"] is None
        _ok(await browser.put("/v1/first-run/agent", json={**blank, "name": " Anjali "}))
        work = _ok(await browser.post("/v1/first-run/work", json={"job": "answer_calls"}))
        agent_id, line_id = work["agent_id"], work["line_id"]
        line = f"/v1/inbound-lines/{line_id}"
        assert _ok(await browser.get(line))["agent_name"] == "Anjali"

        # She types the script herself while Pip is still writing: hers is kept, and rings.
        script = {"opening_line": "Namaste, Asha Flowers. How can I help you today?"}
        saved = _ok(
            await browser.put(f"{line}/script", json={"script": script, "expected_version": 0})
        )
        assert saved["script"]["opening_line"] == script["opening_line"]
        # Her phone shows it is hers, once, before the agent rings it.
        phone = {"number": "98765 43210"}
        assert _ok(await browser.post("/v1/trial/own-number", json=phone))["needs_code"] is True
        sent = await browser.post("/v1/trial/own-number/code", json=phone)
        assert sent.status_code == 204, sent.text
        shown = await browser.post(
            "/v1/trial/own-number/confirm", json={**phone, "code": codes[-1]}
        )
        assert shown.status_code == 204, shown.text
        rung = _ok(
            await browser.post(
                f"{line}/test-call",
                headers={"Idempotency-Key": str(uuid.uuid4())},
                json={"number": "98765 43210", "number_is_mine": True},
            )
        )
        assert (rung["status"], rung["blocked_reason"]) == ("queued", None)
        assert _ok(await browser.get("/v1/trial"))["calls_today"] == 1

        # Taking calls is locked on the trial, and says what opens it.
        locked = _refused(
            await browser.post(f"/v1/agents/{agent_id}/activate"), "trial_inbound_unavailable"
        )
        assert "credit" in locked["remediation"]

        # The minutes run out: every screen says so, and the mail reaches her.
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET status = 'completed', duration_s = 15 * 60")
            )
            trial_id = await session.scalar(text("SELECT id FROM tenant_trials"))
        assert await close_if_minutes_used(tenant_id, now=datetime.now(UTC)) is True
        spent = _ok(await browser.get("/v1/trial"))
        assert (spent["can_call"], spent["blocked_rule"]) == (False, "trial_minutes_used")
        told = await trial_notices.notify_trial_minutes_used(
            {}, {"tenant_id": str(tenant_id), "trial_id": str(trial_id)}
        )
        assert told == "sent" and post.sent[-1][0] == email

        # She pays. The guide is owed and starts with who she is.
        async with tenant_session(tenant_id) as session:
            await record_entry(
                session,
                tenant_id=tenant_id,
                delta=Decimal("5000.00"),
                reason="topup",
                ref=f"walk-{uuid.uuid4().hex}",
            )
            assert await on_payment_credited(
                session, tenant_id=tenant_id, amount_inr=Decimal("5000.00"), via="wallet_topup"
            )
        guide = _ok(await browser.get("/v1/go-live"))
        assert (guide["due"], guide["current"], guide["verify"], guide["number"]) == (
            True,
            "verify",
            "todo",
            "locked",
        )

        # Her papers: sent, turned down with a reason she is mailed, sent again, accepted.
        operator = await _admin_headers()
        review = f"/v1/admin/tenants/{tenant_id}/kyc/review"
        await _sends_papers(browser)
        assert _ok(await browser.get("/v1/go-live"))["verify"] == "in_review"
        async with _browser() as desk:
            _ok(
                await desk.post(
                    review,
                    headers=confirmed(operator, f"kyc_review:{tenant_id}:reject"),
                    json={"decision": "reject", "reason": "The PAN card is too blurred to read."},
                )
            )
        notice = (await _promised(kyc_notices.JOB_NAME, tenant_id))[-1]
        assert await kyc_notices.notify_kyc_decision({}, notice) == "sent"
        assert post.sent[-1][0] == email and "too blurred" in post.sent[-1][2]
        assert _ok(await browser.get("/v1/go-live"))["verify"] == "needs_attention"
        early = await browser.post(
            f"{KYC}/submit", json={"owner_id_type": "pan", "owner_id_number": "ABCDE1234F"}
        )
        assert "PAN card" in _refused(early, "kyc_owner_id_missing")["detail"]
        await _sends_papers(browser)
        async with _browser() as desk:
            _ok(
                await desk.post(
                    review,
                    headers=confirmed(operator, f"kyc_review:{tenant_id}:approve"),
                    json={
                        "decision": "approve",
                        "pan_checked": True,
                        "document_ref": "UDYAM-AP-02-0012345",
                    },
                )
            )
        notice = (await _promised(kyc_notices.JOB_NAME, tenant_id))[-1]
        assert await kyc_notices.notify_kyc_decision({}, notice) == "sent"
        assert "is verified" in post.sent[-1][1]
        guide = _ok(await browser.get("/v1/go-live"))
        assert (guide["current"], guide["verify"]) == ("number", "done")

        # Her number comes and goes on her first line. The agent still has to be told what the
        # business is: the refusal names each thing, and answering them opens the door.
        await _number_arrives(tenant_id)
        guide = _ok(await browser.get("/v1/go-live"))
        assert (guide["current"], guide["number"], guide["switch_on"]) == (
            "switch_on",
            "done",
            "todo",
        )
        unready = _refused(
            await browser.post(f"/v1/agents/{agent_id}/activate"), "business_profile_incomplete"
        )
        sections = {field["field"] for field in unready["fields"]}
        profile = _ok(await browser.get("/v1/business-profile"))
        assert sections == {f"setup.{step}" for step in profile["required_steps"]}
        for blank_answer in (
            {"branches": [{"label": "Main", "address": "   "}]},
            {"services": [{"name": "  "}]},
        ):
            unsaid = await browser.patch("/v1/business-profile", json=blank_answer)
            assert unsaid.status_code == 422, "spaces are not an answer"
        _ok(
            await browser.patch(
                "/v1/business-profile",
                json={
                    "hours": [{"day": "mon", "opens": "09:00", "closes": "18:00"}],
                    "branches": [{"label": "Main", "address": "Temple Street, Kakinada"}],
                    "services": [{"name": "Garlands", "price_inr": "150"}],
                    "contacts": [{"label": "Asha", "phone_e164": "+919876501234"}],
                },
            )
        )
        assert _ok(await browser.get("/v1/me"))["organization"]["status"] == "active"
        _ok(await browser.post(f"/v1/agents/{agent_id}/activate"))
        assert _ok(await browser.get(line))["live"] is True
        guide = _ok(await browser.get("/v1/go-live"))
        assert (guide["current"], guide["live_lines"]) == ("done", 1)


async def test_an_account_made_by_an_operator_reaches_its_owner_and_the_owners_staff(
    made: list[UUID],
) -> None:
    """The operator mistypes the owner's address and corrects it; the owner joins, reads what
    is still theirs to accept before the first test call, and brings a colleague in."""
    operator = await _admin_headers()
    typed, email, colleague = _address("typo"), _address("owner"), _address("staff")
    async with _browser() as desk:
        account = _ok(
            await desk.post(
                "/v1/admin/tenants",
                headers=confirmed(operator, CREATE_TENANT_CONFIRMATION),
                json={
                    "name": f"Ravi Tyres {uuid.uuid4().hex[:6]}",
                    "vertical_template": "clinic",
                    "owner": {"email": typed, "name": "Ravi"},
                },
            ),
            201,
        )
        tenant_id, invitation = UUID(account["id"]), account["invitation_id"]
        made.append(tenant_id)
        assert await _notice_address(tenant_id) == typed
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE invitations SET last_sent_at = now() - interval '1 hour'")
            )
        corrected = await desk.post(
            f"/v1/admin/tenants/{tenant_id}/invitations/{invitation}/resend",
            headers=confirmed(
                operator, readdress_invitation_confirmation(tenant_id, UUID(invitation))
            ),
            json={"email": email, "attestation": "Ravi read it out on the phone."},
        )
        _ok(corrected)
    assert await _notice_address(tenant_id) == email, "no stranger is sent this account's mail"

    async with _browser(account["slug"]) as browser:
        stale = await browser.post(
            "/v1/auth/client/invitations/accept",
            json={"token": (await _mailed(typed))[-1]["secret"], "password": PASSWORD},
        )
        assert "invited you" in _refused(stale, "invitation_invalid")["remediation"]
        joined = {"token": (await _mailed(email))[-1]["secret"], "password": PASSWORD}
        _ok(await browser.post("/v1/auth/client/invitations/accept", json=joined))
        # The button pressed twice, or the link opened again from the mail a week later.
        twice = await browser.post("/v1/auth/client/invitations/accept", json=joined)
        assert "sign in" in _refused(twice, "invitation_invalid")["remediation"]

        # An operator's account starts with nothing accepted, and the panel names each in turn.
        terms = signup_terms_body()
        panel = _ok(await browser.get("/v1/trial"))
        assert (panel["can_call"], panel["blocked_rule"]) == (False, "outbound_pledge_missing")
        _ok(await browser.post("/v1/compliance/outbound-pledge", json=terms["pledge"]))
        panel = _ok(await browser.get("/v1/trial"))
        assert (panel["can_call"], panel["blocked_rule"]) == (False, "agreements_not_accepted")
        for document in terms["agreements"]["documents"]:
            _ok(
                await browser.post(
                    "/v1/legal/acceptances",
                    json={
                        **document,
                        "statement_version": terms["agreements"]["statement_version"],
                    },
                ),
                201,
            )
        assert _ok(await browser.get("/v1/trial"))["can_call"] is True

        _ok(await browser.post("/v1/invitations", json={"email": colleague, "role": "staff"}), 201)
    async with _browser(account["slug"]) as staff:
        token = (await _mailed(colleague))[-1]["secret"]
        _ok(
            await staff.post(
                "/v1/auth/client/invitations/accept", json={"token": token, "password": PASSWORD}
            )
        )
        for page in ("/v1/me", "/v1/trial", "/v1/go-live", "/v1/agents", "/v1/notifications"):
            _ok(await staff.get(page))
        _refused(await staff.get("/v1/first-run"), "forbidden")
        _refused(
            await staff.post("/v1/invitations", json={"email": typed, "role": "owner"}),
            "forbidden",
        )


async def _sends_papers(browser: httpx.AsyncClient) -> None:
    _ok(
        await browser.put(
            f"{KYC}/details",
            json={
                "entity_type": "sole_proprietorship",
                "legal_business_name": "Asha Flowers",
                "gst_registered": False,
                "owner_name": "Asha Rani",
            },
        )
    )
    for slot, kind, name, data in (
        ("business", "udyam", "udyam.pdf", PDF_BYTES),
        ("owner_id", "pan_card", "pan.png", PNG_BYTES),
    ):
        _ok(
            await browser.post(
                f"{KYC}/documents",
                data={"slot": slot, "kind": kind},
                files={"file": (name, data, "application/octet-stream")},
            ),
            201,
        )
    _ok(
        await browser.post(
            f"{KYC}/submit", json={"owner_id_type": "pan", "owner_id_number": "ABCDE1234F"}
        )
    )


async def _number_arrives(tenant_id: UUID) -> None:
    """The purchase's last act (`engine_number_purchase`): the number, then the first line."""
    from apps.api.inbound.publish import onto_first_line

    number_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, e164, series, direction, dlt_status, "
                "engine_number_ref, engine_owned, created_at, updated_at) VALUES (:id, :tid, :e, "
                "'standard', 'both', 'pending', :ref, true, now(), now())"
            ),
            {
                "id": number_id,
                "tid": tenant_id,
                "e": f"+9180{uuid.uuid4().int % 10**8:08d}",
                "ref": f"num_{uuid.uuid4().hex[:8]}",
            },
        )
    assert await onto_first_line(tenant_id=tenant_id, number_id=number_id) is not None


async def _account_we_make(operator: dict[str, str], email: str) -> dict[str, Any]:
    async with _browser() as desk:
        made: dict[str, Any] = _ok(
            await desk.post(
                "/v1/admin/tenants",
                headers=confirmed(operator, CREATE_TENANT_CONFIRMATION),
                json={
                    "name": f"Late Owner {uuid.uuid4().hex[:6]}",
                    "vertical_template": "clinic",
                    "owner": {"email": email, "name": "Latha"},
                },
            ),
            201,
        )
    return made


async def _trials(tenant_id: UUID) -> list[Any]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT status, days, free_minutes, origin, now() - started_at < interval "
                "'5 minutes' FROM tenant_trials ORDER BY created_at, id"
            )
        )
        return [tuple(row) for row in rows]


async def _joins(slug: str, email: str, *, token: str | None = None) -> None:
    async with _browser(slug) as browser:
        sent = token or (await _mailed(email))[-1]["secret"]
        _ok(
            await browser.post(
                "/v1/auth/client/invitations/accept", json={"token": sent, "password": PASSWORD}
            )
        )


@pytest.mark.parametrize("over", [True, False])
async def test_an_owner_who_joins_late_gets_the_whole_trial(
    made: list[UUID], post: Post, over: bool
) -> None:
    """The seven days of an account we make start when its owner joins (D-1206)."""
    operator, email, second = await _admin_headers(), _address("late"), _address("second")
    account = await _account_we_make(operator, email)
    tenant_id = UUID(account["id"])
    made.append(tenant_id)
    days = 8 if over else 6
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE tenant_trials SET started_at = started_at - make_interval(days => :d), "
                "ends_at = ends_at - make_interval(days => :d) - interval '1 hour', "
                "erase_after = erase_after - make_interval(days => :d)"
            ),
            {"d": days},
        )
    if over:
        assert await _close_if_expired(tenant_id, now=datetime.now(UTC))
    else:
        warned = await trial_notices.notify_ending_if_due(tenant_id, now=datetime.now(UTC))
        assert (warned, post.sent) == ("nobody_joined", [])

    await _joins(account["slug"], email)
    before, fresh = await _trials(tenant_id)
    assert before[0] == ("expired" if over else "stopped")
    assert fresh[0] == "active" and fresh[4] and fresh[1:4] == before[1:4]

    # A second owner, however they come, starts nothing.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE tenant_trials SET started_at = started_at - interval '2 days'")
        )
        _invitation, token = await create_invitation(
            session, tenant_id=tenant_id, email=second, role="owner", created_by=None
        )
    await _joins(account["slug"], second, token=token)
    assert [row[4] for row in await _trials(tenant_id)] == [False, False]


async def test_an_account_that_has_an_owner_already_gets_no_second_trial(
    made: list[UUID], post: Post
) -> None:
    """Its owner came as staff and was made the owner. The first owner INVITED as one is then the
    second owner, and the trial the business has been using is not given again (D-1206)."""
    operator, email, second = await _admin_headers(), _address("first"), _address("second")
    account = await _account_we_make(operator, email)
    tenant_id = UUID(account["id"])
    made.append(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE invitations SET role = 'staff'"))
    await _joins(account["slug"], email)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE memberships SET role = 'owner'"))
        await session.execute(
            text("UPDATE tenant_trials SET started_at = started_at - interval '2 days'")
        )
        _invitation, token = await create_invitation(
            session, tenant_id=tenant_id, email=second, role="owner", created_by=None
        )
    await _joins(account["slug"], second, token=token)
    assert [row[4] for row in await _trials(tenant_id)] == [False]


async def test_the_gift_trial_of_a_paid_account_keeps_the_dates_we_chose(
    made: list[UUID], post: Post
) -> None:
    """Only a free trial waits for its owner (D-1206): the notice of a gift's end goes out with
    nobody in the account yet, and the owner joining gives no second gift."""
    operator, email = await _admin_headers(), _address("gift")
    account = await _account_we_make(operator, email)
    tenant_id = UUID(account["id"])
    made.append(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE tenant_trials SET started_at = started_at - interval '6 days', "
                "ends_at = ends_at - interval '6 days 1 hour'"
            )
        )
    await mark_paid_for_tests(tenant_id)
    told = await trial_notices.notify_ending_if_due(tenant_id, now=datetime.now(UTC))
    assert told != "nobody_joined"
    await _joins(account["slug"], email)
    assert [row[4] for row in await _trials(tenant_id)] == [False]
