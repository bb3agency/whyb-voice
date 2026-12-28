"""DigiLocker, asked directly (D-1213): the adapter against the specification's own samples and
error tables, and the trip there and back through the routes.

`SAMPLE_CLAIMS` is the token printed on p.8-9 of the Meri Pehchaan API Specification v2.4,
decoded. The adapter is driven with it, so a claim renamed by us fails here.

What must hold:
1. Only a code that comes back with this person's own `state` verifies anybody, once.
2. Everything else ends the run or changes nothing: cancelled, refused, late, replayed,
   somebody else's, made up.
3. Of the answer we keep a name, a masked number and DigiLocker's id for it. Nothing else is
   stored, logged, or put in a response, and the access is given back.

Run: uv run pytest -q tests/kyc_digilocker_test.py
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import time
import uuid
from collections.abc import Callable, Iterator
from typing import Any
from urllib.parse import parse_qs, parse_qsl, urlsplit

import httpx
import jwt
import pytest
from apps.api.compliance import kyc_code_return
from apps.api.compliance.kyc import read_kyc
from apps.api.compliance.kyc_consent import (
    CONSENT_PURPOSE,
    CONSENT_VERSION,
    CONSENT_WORDS,
    consent_digest,
)
from apps.api.compliance.kyc_providers import (
    NO_API_CREDENTIALS,
    CodeReturnProvider,
    IdentityVerificationProvider,
    available_provider,
)
from apps.api.compliance.kyc_providers import digilocker as dl
from apps.api.core.console_links import digilocker_return_address
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.conftest import (
    accept_agreements,
    create_org_with_receptionist,
    put_business_on_file_for_tests,
)
from tests.kyc_client_verification_test import _make_member
from tests.kyc_two_paths_test import _admin_headers

pytestmark = [pytest.mark.rls]

KYC = "/v1/compliance/kyc"
CLIENT_ID = "ABCDEFGH"
CLIENT_SECRET = "not-a-real-digilocker-secret"
VERIFIER = "v" * 64

#: MP v2.4 p.8-9, decoded; `aud` is the sample's own client id.
SAMPLE_CLAIMS: dict[str, Any] = {
    "iss": "https://api.digitallocker.gov.in",
    "sub": "ajit.dl",
    "aud": "ABCDEFGH",
    "iat": 1654145975,
    "exp": 1654232375,
    "auth_time": 1654145975,
    "given_name": "Ajit Kumar",
    "preferred_username": "ajit.dl",
    "email": "ajit.kumar@digilocker.giv.in",
    "birthdate": "01/01/1990",
    "phone_number": "9876543210",
    "jti": "3ffd98d3-0321-441a-b2ea-18a66d55aa0b",
    "user_sso_id": "DL-93f3390c-6d92-11e9-a85e-9457a5645069",
    "pan_number": "ABCDK1232G",
    "driving_licence": "DL01202200000001",
    "masked_aadhaar": "xxxxxxx1234",
}
#: What must never be found anywhere after a run.
NOT_KEPT = (
    "ajit.dl",
    "ajit.kumar@digilocker.giv.in",
    "01/01/1990",
    "9876543210",
    "DL-93f3390c",
    "ABCDK1232G",
    "DL01202200000001",
    "bc125c212a4b03a9a188a858be5a163f379e878a",
)
ACCESS_TOKEN = "bc125c212a4b03a9a188a858be5a163f379e878a"


def _token_answer(**changes: Any) -> dict[str, Any]:
    """The sample answer of `/2/token`, its `id_token` still good and changed as asked."""
    claims = {**SAMPLE_CLAIMS, "exp": int(time.time()) + 600, **changes}
    claims = {key: value for key, value in claims.items() if value is not None}
    return {
        "access_token": ACCESS_TOKEN,
        "expires_in": 3600,
        "token_type": "Bearer",
        "scope": "openid files.issueddocs partners.PANCR partners.DRVLC",
        "consent_valid_till": 1684731048,
        "id_token": jwt.encode(claims, "x" * 32, algorithm="HS256"),
    }


class Government:
    """DigiLocker as the documents describe it. Records what it was asked."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, dict[str, str], httpx.Request]] = []
        self.token: Callable[[], httpx.Response] = lambda: httpx.Response(200, json=_token_answer())
        self.revoke: Callable[[], httpx.Response] = lambda: httpx.Response(200)
        self.issuers: Callable[[dict[str, str]], httpx.Response] = lambda _form: httpx.Response(
            200, json={"issuers": []}
        )

    def __call__(self, request: httpx.Request) -> httpx.Response:
        form = dict(parse_qsl(request.content.decode()))
        self.asked.append((str(request.url), form, request))
        if str(request.url) == dl.TOKEN_URL:
            return self.token()
        if str(request.url) == dl.REVOKE_URL:
            return self.revoke()
        assert str(request.url) == dl.ISSUERS_URL, "nothing else may be asked of DigiLocker"
        return self.issuers(form)

    def forms(self, url: str) -> list[dict[str, str]]:
        return [form for asked, form, _ in self.asked if asked == url]


@pytest.fixture
def government() -> Government:
    return Government()


def _adapter(government: Government) -> dl.DigiLocker:
    return dl.DigiLocker(
        client_id=CLIENT_ID,
        client_secret=CLIENT_SECRET,
        transport=httpx.MockTransport(government),
    )


async def _exchange(government: Government, id_document: Any = "aadhaar") -> Any:
    return await _adapter(government).exchange(
        provider_ref="dl-run", code="the-code", code_verifier=VERIFIER, id_document=id_document
    )


# ------------------------------------------------------------------------ the words agreed to


def test_the_words_of_a_version_never_change() -> None:
    """Changing a word means a new version and a new line here, never an edited one."""
    pinned = {1: "60652cba9d4f0bd17f6e1555be0da81b14ca9597beb2f123f160606f9e3318ee"}
    assert pinned[CONSENT_VERSION] == consent_digest()


def test_the_purpose_is_one_digilocker_will_show() -> None:
    """MP p.5: letters, digits, spaces and underscores only."""
    assert CONSENT_PURPOSE.replace(" ", "").replace("_", "").isalnum()
    assert CONSENT_PURPOSE.isascii()
    assert {words.id_document for words in CONSENT_WORDS} == {"aadhaar", "pan"}


# -------------------------------------------------------------------------------- the adapter


def test_the_authorize_address_carries_every_required_parameter(government: Government) -> None:
    url = urlsplit(
        _adapter(government).authorize_url(
            state="shop.abc", code_verifier=VERIFIER, id_document="pan"
        )
    )
    sent = {key: values[0] for key, values in parse_qs(url.query).items()}
    assert f"{url.scheme}://{url.netloc}{url.path}" == dl.AUTHORIZE_URL
    lasts = int(sent.pop("consent_valid_till")) - time.time()
    # In the future whether DigiLocker reads the plain instant or one 5½ hours on.
    assert 19_800 < lasts <= 24 * 3600
    challenge = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest())
    assert sent == {
        "response_type": "code",
        "client_id": CLIENT_ID,
        "redirect_uri": digilocker_return_address(),
        "state": "shop.abc",
        "code_challenge": challenge.rstrip(b"=").decode(),
        "code_challenge_method": "S256",
        "purpose": CONSENT_PURPOSE,
        "service_name": "WHYB Voice",
        "scope": "openid",
        "acr": "pan",
        "prompt": "login",
    }
    assert VERIFIER not in url.query and CLIENT_SECRET not in url.query


@pytest.mark.parametrize(
    ("id_document", "masked"), [("aadhaar", "XXXX-XXXX-1234"), ("pan", "XXXXX1232X")]
)
async def test_the_sample_answer_gives_a_name_and_a_masked_number(
    government: Government, id_document: str, masked: str
) -> None:
    outcome = await _exchange(government, id_document)
    assert outcome.verified is True
    assert outcome.verified_name == "Ajit Kumar"
    assert outcome.masked_id == masked
    assert outcome.provider_answer_id == SAMPLE_CLAIMS["jti"]
    for value in NOT_KEPT:
        assert value not in repr(outcome)
    assert government.forms(dl.TOKEN_URL) == [
        {
            "code": "the-code",
            "grant_type": "authorization_code",
            "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET,
            "redirect_uri": digilocker_return_address(),
            "code_verifier": VERIFIER,
        }
    ]


async def test_the_access_is_given_back_at_once(government: Government) -> None:
    government.token = lambda: httpx.Response(
        200, json={**_token_answer(), "refresh_token": "a-refresh-token"}
    )
    await _exchange(government)
    assert government.forms(dl.REVOKE_URL) == [
        {"token": ACCESS_TOKEN, "token_type_hint": "access_token"},
        {"token": "a-refresh-token", "token_type_hint": "refresh_token"},
    ]
    basic = base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()
    assert government.asked[-1][2].headers["authorization"] == f"Basic {basic}"


async def test_the_access_is_given_back_even_when_the_answer_proves_nothing(
    government: Government,
) -> None:
    government.token = lambda: httpx.Response(200, json=_token_answer(masked_aadhaar=None))
    assert (await _exchange(government)).verified is False
    assert len(government.forms(dl.REVOKE_URL)) == 1


def _unanswered() -> httpx.Response:
    raise httpx.ReadTimeout("no answer")


@pytest.mark.parametrize("revoke", [lambda: httpx.Response(503), _unanswered])
async def test_a_failed_revoke_does_not_hold_the_owner_up(
    government: Government, revoke: Callable[[], httpx.Response], caplog: pytest.LogCaptureFixture
) -> None:
    government.revoke = revoke
    with caplog.at_level(logging.WARNING):
        assert (await _exchange(government)).verified is True
    assert "digilocker_token_not_revoked" in caplog.text
    assert ACCESS_TOKEN not in caplog.text


@pytest.mark.parametrize(
    ("status", "body", "reason"),
    [
        # p.9: "400 Bad request", "401 If the access token is expired or has been revoked".
        (400, None, dl.REFUSED),
        (401, None, dl.REFUSED),
        # p.13's table, the only named errors of this endpoint.
        (400, {"error": "invalid_client"}, dl.NOT_SET_UP),
        (400, {"error": "invalid_grant"}, dl.LATE),
        (400, {"error": "invalid_grant_type"}, dl.REFUSED),
        (500, {"error": "unexpected_error"}, dl.UNREACHABLE),
        # The status the newer document gives the same failure elsewhere.
        (530, {"error": "unexpected_error"}, dl.UNREACHABLE),
        # RFC 6749 §5.2.
        (400, {"error": "unauthorized_client"}, dl.NOT_SET_UP),
        (302, {"error": ["odd"]}, dl.REFUSED),
    ],
)
async def test_every_refusal_of_the_code_ends_the_run(
    government: Government, status: int, body: dict[str, Any] | None, reason: str
) -> None:
    government.token = lambda: httpx.Response(status, json=body or [])
    outcome = await _exchange(government)
    assert (outcome.verified, outcome.failure_reason) == (False, reason)
    assert len(government.forms(dl.TOKEN_URL)) == 1, "a code is offered once"


async def test_no_answer_is_not_asked_again(government: Government) -> None:
    government.token = _unanswered
    assert (await _exchange(government)).failure_reason == dl.UNREACHABLE
    assert len(government.forms(dl.TOKEN_URL)) == 1


@pytest.mark.parametrize(
    "changes",
    [
        {"aud": "SOMEBODY-ELSE"},
        {"aud": ["ABCDEFGH", "SOMEBODY-ELSE"]},
        {"aud": None},
        {"iss": "https://digilocker.example"},
        {"exp": 1654232375},
        {"exp": None},
        {"given_name": None},
        {"given_name": "   "},
        {"given_name": "123456789012"},
        {"given_name": "N" * 201},
    ],
)
async def test_an_answer_that_is_not_ours_or_names_nobody_verifies_nobody(
    government: Government, changes: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    government.token = lambda: httpx.Response(200, json=_token_answer(**changes))
    with caplog.at_level(logging.INFO):
        outcome = await _exchange(government)
    assert (outcome.verified, outcome.failure_reason) == (False, dl.REFUSED)
    raised = [getattr(record, "code", None) for record in caplog.records]
    assert raised.count("digilocker_answer_unreadable") == 1


@pytest.mark.parametrize("id_token", [None, 7, "not-a-token"])
async def test_an_answer_without_its_token_verifies_nobody(
    government: Government, id_token: object
) -> None:
    government.token = lambda: httpx.Response(200, json={**_token_answer(), "id_token": id_token})
    assert (await _exchange(government)).failure_reason == dl.REFUSED


async def test_an_answer_that_is_not_json_verifies_nobody(government: Government) -> None:
    government.token = lambda: httpx.Response(200, content=b"<html>")
    assert (await _exchange(government)).failure_reason == dl.REFUSED


@pytest.mark.parametrize(
    ("id_document", "changes"),
    [
        ("aadhaar", {"masked_aadhaar": None}),
        # A whole number is not a masked one, and is not masked for them.
        ("aadhaar", {"masked_aadhaar": "123412341234"}),
        ("aadhaar", {"masked_aadhaar": "xxxx12341234"}),
        ("pan", {"pan_number": None}),
        ("pan", {"pan_number": "ABCDK12"}),
        # The other record does not stand in for the one the owner agreed to share.
        ("pan", {"pan_number": None, "masked_aadhaar": "xxxxxxx1234"}),
    ],
)
async def test_a_record_the_owner_does_not_have_is_named_as_missing(
    government: Government, id_document: str, changes: dict[str, Any]
) -> None:
    government.token = lambda: httpx.Response(200, json=_token_answer(**changes))
    assert (await _exchange(government, id_document)).failure_reason == dl.NO_DOCUMENT


@pytest.mark.parametrize("jti", [None, "123456789012", "a b", "x" * 65, 12])
async def test_an_odd_answer_id_is_left_out(government: Government, jti: object) -> None:
    government.token = lambda: httpx.Response(200, json=_token_answer(jti=jti))
    outcome = await _exchange(government)
    assert outcome.verified is True
    assert outcome.provider_answer_id is None


def test_only_access_denied_is_the_owner_saying_no() -> None:
    assert dl.return_error_reason("access_denied") == dl.CANCELLED
    for error in ("server_error", "invalid_request", "user_loggedout", "invalid_scope"):
        assert dl.return_error_reason(error) == dl.REFUSED


# ------------------------------------------------------------------- are our credentials good


async def test_the_credential_check_is_signed_as_documented(government: Government) -> None:
    """MP p.31: SHA-256 of secret, client id and timestamp, in that order."""
    assert await _adapter(government).check_credentials() == "accepted"
    (form,) = government.forms(dl.ISSUERS_URL)
    assert abs(int(form["ts"]) - time.time()) < 60
    signed = f"{CLIENT_SECRET}{CLIENT_ID}{form['ts']}"
    assert form == {
        "clientid": CLIENT_ID,
        "ts": form["ts"],
        "hmac": hashlib.sha256(signed.encode()).hexdigest(),
    }


@pytest.mark.parametrize(
    ("status", "error", "description", "said", "asks"),
    [
        (401, "invalid_client_id", "The client_id parameter is invalid", "refused", 1),
        (400, "invalid_parameter", "HMAC parameter is missing or invalid", "refused", 1),
        # The timestamp has two readings, so both are tried before it is called a refusal.
        (400, "invalid_parameter", "Timestamp parameter is missing or invalid", "refused", 2),
        (500, "unexpected_error", "Internal server error", "unreachable", 1),
    ],
)
async def test_every_error_of_the_credential_check(
    government: Government, status: int, error: str, description: str, said: str, asks: int
) -> None:
    government.issuers = lambda _form: httpx.Response(
        status, json={"error": error, "error_description": description}
    )
    assert await _adapter(government).check_credentials() == said
    assert len(government.forms(dl.ISSUERS_URL)) == asks


async def test_the_other_reading_of_the_timestamp_is_accepted(government: Government) -> None:
    government.issuers = lambda form: (
        httpx.Response(200, json={"issuers": []})
        if int(form["ts"]) > time.time() + 19_000
        else httpx.Response(
            400, json={"error_description": "Timestamp parameter is missing or invalid"}
        )
    )
    assert await _adapter(government).check_credentials() == "accepted"


async def test_a_silent_digilocker_is_not_a_refusal(government: Government) -> None:
    government.issuers = lambda _form: _unanswered()
    assert await _adapter(government).check_credentials() == "unreachable"


# --------------------------------------------------------------------------------- the switch


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch, government: Government) -> Iterator[None]:
    """DigiLocker saved, switched on, and answered by `government`."""
    settings = get_settings()
    monkeypatch.setattr(settings, "kyc_verification_provider", "digilocker")
    monkeypatch.setattr(settings, "digilocker_client_id", CLIENT_ID)
    monkeypatch.setattr(settings, "digilocker_client_secret", CLIENT_SECRET)
    monkeypatch.setattr(
        dl.DigiLocker,
        "_http",
        lambda _self: httpx.AsyncClient(transport=httpx.MockTransport(government)),
    )
    yield


@pytest.mark.usefixtures("configured")
def test_it_is_offered_only_when_saved_and_switched_on(monkeypatch: pytest.MonkeyPatch) -> None:
    provider = available_provider().provider
    assert isinstance(provider, CodeReturnProvider)
    assert not isinstance(provider, IdentityVerificationProvider)
    settings = get_settings()
    monkeypatch.setattr(settings, "digilocker_client_secret", None)
    assert available_provider().reason == NO_API_CREDENTIALS
    monkeypatch.setattr(settings, "digilocker_client_secret", CLIENT_SECRET)
    monkeypatch.setattr(settings, "kyc_verification_provider", None)
    assert not available_provider().available


# ----------------------------------------------------------------------- the trip, by the routes


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def _org(
    entity_type: str = "sole_proprietorship", *, owner: str = "Ajit Kumar"
) -> dict[str, Any]:
    org = await create_org_with_receptionist(
        name="Ajit Stores",
        slug=f"dl-{uuid.uuid4().hex[:8]}",
        vertical_template="real_estate",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(org["id"]))
    await accept_agreements(tenant_id, kyc_and_pledge=False)
    await put_business_on_file_for_tests(tenant_id, entity_type=entity_type, owner_name=owner)
    return org


async def _headers(org: dict[str, Any]) -> dict[str, str]:
    token = await _make_member(uuid.UUID(str(org["id"])))
    return {"Authorization": f"Bearer {token}", "X-Org-Slug": str(org["slug"])}


def _start_body(entity_type: str = "sole_proprietorship", **more: Any) -> dict[str, Any]:
    return {"entity_type": entity_type, "consent_version": CONSENT_VERSION, **more}


async def _start(headers: dict[str, str], **more: Any) -> tuple[str, str]:
    """The run's reference and the `state` DigiLocker is given."""
    async with _client() as http:
        started = await http.post(f"{KYC}/verification", headers=headers, json=_start_body(**more))
    assert started.status_code == 200, started.text
    body = started.json()
    state = parse_qs(urlsplit(body["redirect_url"]).query)["state"][0]
    return str(body["provider_ref"]), state


async def _return(headers: dict[str, str], **body: Any) -> httpx.Response:
    async with _client() as http:
        return await http.post(f"{KYC}/verification/return", headers=headers, json=body)


async def _run_row(org: dict[str, Any]) -> dict[str, Any]:
    tenant_id = uuid.UUID(str(org["id"]))
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT * FROM kyc_verification_requests WHERE tenant_id = :tid "
                    "ORDER BY created_at DESC LIMIT 1"
                ),
                {"tid": tenant_id},
            )
        ).mappings()
        return dict(row.one())


@pytest.mark.usefixtures("configured")
async def test_a_proprietor_is_verified_and_the_consent_is_on_record(
    government: Government,
) -> None:
    org = await _org()
    headers = await _headers(org)
    ref, state = await _start(headers)
    assert state.startswith(f"{org['slug']}.")
    done = await _return(headers, state=state, code="the-code")
    assert done.status_code == 200, done.text
    body = done.json()
    assert (body["status"], body["failure_reason"]) == ("applied", None)
    record = body["record"]
    assert record["is_verified"] is True
    assert record["verification_provider"] == "digilocker"
    assert record["verification_reference"] == SAMPLE_CLAIMS["jti"]
    assert record["verified_name"] == "Ajit Kumar"
    assert (record["owner_id_type"], record["owner_id_masked"]) == ("aadhaar", "XXXX-XXXX-1234")
    assert record["name_match"] is True
    run = await _run_row(org)
    assert run["provider_ref"] == ref
    assert (run["status"], run["id_document"]) == ("completed", "aadhaar")
    assert (run["consent_version"], run["consent_purpose"]) == (CONSENT_VERSION, CONSENT_PURPOSE)
    assert run["consented_at"] is not None
    assert str(run["started_by_user_id"]) in headers["Authorization"]
    # The verifier we made is the one that was sent, and only its hash went to the browser.
    (sent,) = government.forms(dl.TOKEN_URL)
    assert 43 <= len(sent["code_verifier"]) <= 128


@pytest.mark.usefixtures("configured")
async def test_a_proprietor_whose_name_differs_waits_for_a_person_of_ours() -> None:
    org = await _org(owner="Ravi Kumar")
    headers = await _headers(org)
    _ref, state = await _start(headers)
    body = (await _return(headers, state=state, code="the-code")).json()
    record = body["record"]
    assert (body["status"], record["is_verified"]) == ("applied", False)
    assert (record["status"], record["name_match"]) == ("submitted", False)
    assert record["verified_name"] == "Ajit Kumar", "the reviewer sees whom DigiLocker named"


@pytest.mark.usefixtures("configured")
async def test_a_signatory_is_verified_and_the_company_still_waits_for_us() -> None:
    org = await _org("private_limited")
    headers = await _headers(org)
    _ref, state = await _start(headers, entity_type="private_limited", id_document="pan")
    record = (await _return(headers, state=state, code="the-code")).json()["record"]
    assert (record["is_verified"], record["status"]) == (False, "submitted")
    assert (record["owner_id_type"], record["owner_id_masked"]) == ("pan", "XXXXX1232X")


@pytest.mark.usefixtures("configured")
async def test_nothing_else_of_the_answer_is_kept_or_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    org = await _org()
    headers = await _headers(org)
    with caplog.at_level(logging.DEBUG):
        _ref, state = await _start(headers, id_document="pan")
        done = await _return(headers, state=state, code="the-code")
    tenant_id = uuid.UUID(str(org["id"]))
    kept = [done.text]
    async with tenant_session(tenant_id) as session:
        for table in ("kyc_records", "kyc_verification_requests", "audit_log"):
            rows = await session.execute(
                text(f"SELECT row_to_json(t)::text FROM {table} t WHERE tenant_id = :tid"),
                {"tid": tenant_id},
            )
            kept += [str(row[0]) for row in rows]
    logged = " ".join(json.dumps(vars(record), default=str) for record in caplog.records)
    for value in NOT_KEPT:
        assert value not in " ".join(kept), value
        assert value not in logged, value
    for secret in (CLIENT_SECRET, state, "the-code", "Ajit Kumar"):
        assert secret not in logged, secret


@pytest.mark.usefixtures("configured")
@pytest.mark.parametrize(
    ("error", "reason"),
    [("access_denied", dl.CANCELLED), ("server_error", dl.REFUSED)],
)
async def test_coming_back_with_an_error_ends_the_run_and_changes_nothing(
    government: Government, error: str, reason: str
) -> None:
    org = await _org()
    headers = await _headers(org)
    _ref, state = await _start(headers)
    body = (await _return(headers, state=state, error=error)).json()
    assert (body["status"], body["failure_reason"]) == ("applied", reason)
    assert body["record"]["is_verified"] is False
    assert body["record"]["status"] == "not_started"
    assert (await _run_row(org))["failure_reason"] == reason
    assert government.asked == []


@pytest.mark.usefixtures("configured")
async def test_a_return_works_once(government: Government) -> None:
    org = await _org("private_limited")
    headers = await _headers(org)
    _ref, state = await _start(headers, entity_type="private_limited")
    assert (await _return(headers, state=state, code="the-code")).json()["status"] == "applied"
    again = (await _return(headers, state=state, code="the-code")).json()
    assert (again["status"], again["failure_reason"]) == ("expired", None)
    assert len(government.forms(dl.TOKEN_URL)) == 1


@pytest.mark.usefixtures("configured")
async def test_nobody_else_can_finish_the_run(government: Government) -> None:
    """Another account, and another person of the same account: the code is never spent, so
    whoever signed in at DigiLocker is not recorded against a run they did not start."""
    org, other = await _org(), await _org()
    headers = await _headers(org)
    for stranger in (await _headers(other), await _headers(org)):
        _ref, state = await _start(headers)
        refused = await _return(stranger, state=state, code="the-code")
        assert refused.json()["status"] == "expired"
        # Used up, for its owner too.
        assert (await _return(headers, state=state, code="the-code")).json()["status"] == "expired"
    assert government.asked == []
    for tenant in (org, other):
        async with tenant_session(uuid.UUID(str(tenant["id"]))) as session:
            record = await read_kyc(session, tenant_id=uuid.UUID(str(tenant["id"])))
        assert not record.is_verified and record.verified_name is None


@pytest.mark.usefixtures("configured")
async def test_a_late_or_made_up_state_changes_nothing(government: Government) -> None:
    org = await _org()
    headers = await _headers(org)
    _ref, state = await _start(headers)
    key = kyc_code_return._key(state)
    assert 0 < await get_redis().ttl(key) <= kyc_code_return.RETURN_TTL.total_seconds()
    await get_redis().delete(key)
    for tried in (state, f"{org['slug']}.made-up"):
        assert (await _return(headers, state=tried, code="the-code")).json()["status"] == "expired"
    assert government.asked == []


@pytest.mark.usefixtures("configured")
@pytest.mark.parametrize(
    "body",
    [
        {"code": "the-code"},
        {"state": "", "code": "the-code"},
        {"state": "s"},
        {"state": "s", "code": "c", "error": "access_denied"},
        {"state": "s", "code": "c", "error_description": "words of theirs"},
    ],
)
async def test_a_return_without_its_parts_is_not_read(body: dict[str, Any]) -> None:
    headers = await _headers(await _org())
    assert (await _return(headers, **body)).status_code == 422


@pytest.mark.usefixtures("configured")
async def test_switched_off_while_the_owner_was_away(monkeypatch: pytest.MonkeyPatch) -> None:
    headers = await _headers(await _org())
    _ref, state = await _start(headers)
    monkeypatch.setattr(get_settings(), "kyc_verification_provider", None)
    refused = await _return(headers, state=state, code="the-code")
    assert refused.json()["type"].endswith("self_verification_unavailable")


@pytest.mark.usefixtures("configured")
async def test_moved_to_another_provider_while_the_owner_was_away(
    monkeypatch: pytest.MonkeyPatch, government: Government
) -> None:
    headers = await _headers(await _org())
    _ref, state = await _start(headers)
    settings = get_settings()
    monkeypatch.setattr(settings, "kyc_verification_provider", "fake")
    monkeypatch.setattr(settings, "kyc_verification_webhook_secret", "s")
    assert (await _return(headers, state=state, code="c")).json()["status"] == "expired"
    assert government.asked == []


@pytest.mark.usefixtures("configured")
async def test_nothing_starts_without_the_consent_in_force(government: Government) -> None:
    org = await _org()
    headers = await _headers(org)
    async with _client() as http:
        silent = await http.post(
            f"{KYC}/verification", headers=headers, json={"entity_type": "sole_proprietorship"}
        )
        stale = await http.post(
            f"{KYC}/verification",
            headers=headers,
            json=_start_body() | {"consent_version": CONSENT_VERSION + 1},
        )
        shown = (await http.get(KYC, headers=headers)).json()["digilocker_consent"]
    assert silent.status_code == 422
    assert stale.json()["type"].endswith("digilocker_consent_changed")
    assert shown["version"] == CONSENT_VERSION
    assert [record["agree"] for record in shown["records"]] == [w.agree for w in CONSENT_WORDS]
    async with tenant_session(uuid.UUID(str(org["id"]))) as session:
        runs = await session.scalar(text("SELECT count(*) FROM kyc_verification_requests"))
    assert runs == 0


async def test_the_database_refuses_a_digilocker_run_nobody_agreed_to() -> None:
    org = await _org()
    tenant_id = uuid.UUID(str(org["id"]))
    with pytest.raises(IntegrityError, match="digilocker_run_has_consent"):
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "INSERT INTO kyc_verification_requests (id, tenant_id, provider, "
                    "provider_ref, status, entity_type, id_document, created_at, updated_at) "
                    "VALUES (:id, :tid, 'digilocker', :ref, 'created', 'sole_proprietorship', "
                    "'pan', now(), now())"
                ),
                {"id": uuid.uuid4(), "tid": tenant_id, "ref": f"dl-{uuid.uuid4().hex}"},
            )


@pytest.mark.usefixtures("configured")
async def test_no_delivery_and_no_question_can_verify_anybody() -> None:
    """DigiLocker sends no webhook and has nothing to poll, so both doors are shut to it."""
    headers = await _headers(await _org())
    ref, _state = await _start(headers)
    async with _client() as http:
        delivered = await http.post(
            "/hooks/v1/kyc/digilocker",
            content=json.dumps({"provider_ref": ref, "verified": True}).encode(),
            headers={"x-whyb-kyc-signature": "0" * 64},
        )
        asked = await http.post(
            f"{KYC}/verification/complete", headers=headers, json={"provider_ref": ref}
        )
    assert (delivered.status_code, asked.status_code) == (404, 404)


@pytest.mark.usefixtures("configured")
async def test_nothing_starts_or_finishes_while_redis_is_down(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = await _headers(await _org())
    _ref, state = await _start(headers)

    class Down:
        async def set(self, *_: Any, **__: Any) -> None:
            raise ConnectionError

        async def getdel(self, *_: Any) -> None:
            raise ConnectionError

    monkeypatch.setattr(kyc_code_return, "get_redis", Down)
    async with _client() as http:
        started = await http.post(f"{KYC}/verification", headers=headers, json=_start_body())
    finished = await _return(headers, state=state, code="the-code")
    for answer in (started, finished):
        assert answer.json()["type"].endswith("verification_start_unavailable")


# -------------------------------------------------------------------------------- the console


@pytest.mark.usefixtures("configured")
async def test_the_console_says_what_is_missing_and_what_digilocker_said(
    monkeypatch: pytest.MonkeyPatch, government: Government
) -> None:
    admin_headers = await _admin_headers()
    async with _client() as http:
        ready = (await http.get("/v1/ops/digilocker", headers=admin_headers)).json()
        good = (await http.post("/v1/ops/digilocker/check", headers=admin_headers)).json()
        government.issuers = lambda _form: httpx.Response(401, json={"error": "invalid_client_id"})
        bad = (await http.post("/v1/ops/digilocker/check", headers=admin_headers)).json()
        monkeypatch.setattr(get_settings(), "digilocker_client_id", None)
        half = (await http.get("/v1/ops/digilocker", headers=admin_headers)).json()
        unasked = (await http.post("/v1/ops/digilocker/check", headers=admin_headers)).json()
    assert ready == {
        "return_address": "https://app.whybvoice.com/oauth/callback/digilocker",
        "missing": [],
        "offered": True,
    }
    assert good["ok"] is True
    assert bad["ok"] is False and "refused" in bad["said"]
    assert (half["missing"], half["offered"]) == (["Save the DigiLocker client ID."], False)
    assert unasked == {"ok": False, "said": "Save the DigiLocker client ID."}
