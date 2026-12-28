"""Speaking to Pip (D-1319): who may, what is kept, what it costs, and what a failure says.

The provider is a fake throughout: `speech_to_text.transcribe` is replaced, or the one HTTP
call under it is."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Any
from uuid import UUID

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.api_security_test import _make_tenant as _make_tenant_without_pip
from tests.conftest import make_tenant_with_pip as _make_tenant
from tests.conftest import seed_business_profile
from tests.members_test import _make_operator

from apps.api.billing.models import AI_STT_UNIT_TYPE
from apps.api.billing.rates import stt_rate_inr_per_minute
from apps.api.copilot import speech
from apps.api.core.middleware import body_limit_for
from apps.api.core.ratelimit import profile_for
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.workers import speech_to_text

pytestmark = [pytest.mark.rls]

SPEECH = "/v1/copilot/speech"
ADMIN_SPEECH = "/v1/admin/copilot/speech"
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 400
MP4 = b"\x00\x00\x00\x1cftypiso5" + b"\x00" * 400
WORDS = "ఈ వారం ఎన్ని calls వచ్చాయి"


class Ear:
    """The provider. Records what it was sent; answers words, or raises."""

    def __init__(self) -> None:
        self.asked: list[dict[str, Any]] = []
        self.answer: str | Exception = WORDS

    async def __call__(self, data: bytes, content_type: str, **options: Any) -> str:
        self.asked.append({"data": data, "type": content_type, **options})
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


@pytest.fixture
def ear(monkeypatch: pytest.MonkeyPatch) -> Iterator[Ear]:
    fake = Ear()
    settings = get_settings()
    monkeypatch.setattr(speech_to_text, "transcribe", fake)
    monkeypatch.setattr(settings, "sarvam_api_key", "k", raising=False)
    monkeypatch.setattr(settings, "copilot_voice_clients", True, raising=False)
    yield fake


def _refused(status: int) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", speech_to_text.SARVAM_STT_URL)
    return httpx.HTTPStatusError(
        "refused", request=request, response=httpx.Response(status, request=request, text="{}")
    )


def _http() -> AsyncClient:
    peer = f"2001:db8:{uuid.uuid4().hex[:4]}::1"
    return AsyncClient(transport=ASGITransport(app=app, client=(peer, 1)), base_url="http://api")


async def _say(
    token: str, slug: str | None = None, *, clip: bytes = WEBM, kind: str = "audio/webm"
) -> httpx.Response:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": kind}
    if slug is not None:
        headers["X-Org-Slug"] = slug
    async with _http() as http:
        return await http.post(SPEECH if slug else ADMIN_SPEECH, content=clip, headers=headers)


async def _rows(tenant_id: UUID) -> list[Any]:
    async with tenant_session(tenant_id) as session:
        return list(
            await session.execute(
                text(
                    "SELECT qty, unit_cost_paid, meta FROM usage_events "
                    "WHERE tenant_id = :t AND unit_type = :u"
                ),
                {"t": tenant_id, "u": AI_STT_UNIT_TYPE},
            )
        )


def _code(response: httpx.Response) -> str:
    return str(response.json()["type"]).rsplit("/", 1)[-1]


# --- who may speak ----------------------------------------------------------------------------


def test_a_clients_microphone_is_off_and_our_own_is_on_until_somebody_changes_it() -> None:
    fields = type(get_settings()).model_fields
    assert fields["copilot_voice_clients"].default is False
    assert fields["copilot_voice_admin"].default is True


@pytest.mark.parametrize("why", ["the switch", "no key"])
async def test_a_console_without_a_microphone_refuses_the_sound(
    ear: Ear, monkeypatch: pytest.MonkeyPatch, why: str
) -> None:
    if why == "the switch":
        monkeypatch.setattr(get_settings(), "copilot_voice_clients", False, raising=False)
    else:
        monkeypatch.setattr(get_settings(), "sarvam_api_key", None, raising=False)
    _, slug, token = await _make_tenant()
    response = await _say(token, slug)
    assert (response.status_code, _code(response)) == (503, "copilot_speech_off")
    assert ear.asked == []


@pytest.mark.parametrize("on", [True, False])
@pytest.mark.parametrize("realm", ["client", "admin"])
async def test_the_panel_is_told_what_the_route_will_do(
    ear: Ear, monkeypatch: pytest.MonkeyPatch, realm: str, on: bool
) -> None:
    switch = "copilot_voice_clients" if realm == "client" else "copilot_voice_admin"
    monkeypatch.setattr(get_settings(), switch, on, raising=False)
    slug: str | None = None
    if realm == "client":
        _, slug, token = await _make_tenant()
        path, headers = "/v1/copilot/conversation", {"X-Org-Slug": slug}
    else:
        token = await _make_operator()
        path, headers = "/v1/admin/copilot/conversation", {}
    async with _http() as http:
        read = await http.get(path, headers={**headers, "Authorization": f"Bearer {token}"})
    said = await _say(token, slug)
    assert read.json()["speech_available"] is on
    assert (said.status_code == 200) is on, said.text


async def test_an_account_whose_owner_has_not_turned_pip_on_sends_no_voice(ear: Ear) -> None:
    tenant_id, slug, token = await _make_tenant_without_pip("owner")
    response = await _say(token, slug)
    assert (response.status_code, _code(response)) == (403, "copilot_consent_required")
    assert ear.asked == []
    assert await _rows(tenant_id) == []


async def test_a_days_speech_has_a_limit_of_its_own(
    ear: Ear, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "copilot_voice_daily_clips", 2, raising=False)
    _, slug, token = await _make_tenant()
    assert [(await _say(token, slug)).status_code for _ in range(2)] == [200, 200]
    third = await _say(token, slug)
    assert (third.status_code, _code(third)) == (429, "copilot_speech_daily_limit")
    assert third.json()["remediation"] == "Type it instead. You can speak again tomorrow."
    # Another account's day is its own.
    _, other_slug, other_token = await _make_tenant()
    assert (await _say(other_token, other_slug)).status_code == 200
    assert len(ear.asked) == 3


async def test_an_operators_day_is_counted_too(ear: Ear, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "copilot_voice_daily_clips", 1, raising=False)
    token = await _make_operator()
    assert (await _say(token)).status_code == 200
    assert _code(await _say(token)) == "copilot_speech_daily_limit"


# --- what is heard, and what it costs ----------------------------------------------------------


@pytest.mark.parametrize(
    ("clip", "kind"),
    [(WEBM, "audio/webm;codecs=opus"), (MP4, "audio/mp4")],
    ids=["Chrome", "older iPhone"],
)
async def test_what_was_said_comes_back_as_words_at_our_cost(
    ear: Ear, caplog: pytest.LogCaptureFixture, clip: bytes, kind: str
) -> None:
    caplog.set_level("INFO")
    ear.answer = f"  {WORDS}\n  "
    tenant_id, slug, token = await _make_tenant()
    response = await _say(token, slug, clip=clip, kind=kind)
    assert response.status_code == 200, response.text
    assert response.json() == {"words": WORDS}
    assert (ear.asked[0]["data"], ear.asked[0]["type"]) == (clip, kind)
    assert ear.asked[0]["model"] == "saaras:v4"

    [(qty, cost, meta)] = await _rows(tenant_id)
    assert (float(qty), cost) == (0.5, stt_rate_inr_per_minute())
    assert (meta["feature"], meta["model"]) == ("copilot_voice", "saaras:v4")
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert "ai_stt_metered" in logged
    assert WORDS not in logged


async def test_a_silent_recording_is_no_words_and_no_error(ear: Ear) -> None:
    ear.answer = "  "
    _, slug, token = await _make_tenant()
    response = await _say(token, slug)
    assert (response.status_code, response.json()) == (200, {"words": ""})


@pytest.mark.parametrize("realm", ["client", "admin"])
async def test_words_we_paid_for_reach_the_person_when_the_ledger_does_not_answer(
    ear: Ear, monkeypatch: pytest.MonkeyPatch, realm: str
) -> None:
    async def broken(*_: object, **__: object) -> None:
        raise RuntimeError("the ledger is away")

    monkeypatch.setattr(speech, "meter_client", broken)
    monkeypatch.setattr(speech, "meter_operator", broken)
    slug: str | None = None
    if realm == "client":
        _, slug, token = await _make_tenant()
    else:
        token = await _make_operator()
    assert (await _say(token, slug)).json() == {"words": WORDS}


async def test_an_operators_speech_is_the_platforms_cost_and_on_the_record(ear: Ear) -> None:
    token = await _make_operator()
    operator = UUID(token.rsplit(":", 1)[-1])
    response = await _say(token)
    assert (response.status_code, response.json()) == (200, {"words": WORDS})
    async with untenanted_session() as session:
        ledger = (
            await session.execute(
                text(
                    "SELECT unit_type, qty, unit_cost_paid, meta->>'feature' "
                    "FROM platform_ai_usage WHERE admin_user_id = :who"
                ),
                {"who": operator},
            )
        ).all()
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE action = 'admin_copilot.speech_heard' "
                    "AND object_id = :who"
                ),
                {"who": str(operator)},
            )
        ).scalar_one()
    assert [(r[0], float(r[1]), r[2], r[3]) for r in ledger] == [
        (AI_STT_UNIT_TYPE, 0.5, stt_rate_inr_per_minute(), "copilot_voice")
    ]
    assert audited == 1


# --- what it listens for ------------------------------------------------------------------------


async def test_it_listens_for_the_businesss_own_names_and_nobody_elses(ear: Ear) -> None:
    tenant_id, slug, token = await _make_tenant()
    other_id, _, _ = await _make_tenant()
    await seed_business_profile(tenant_id, {"services": [{"name": "Root canal"}]})
    await seed_business_profile(other_id, {"services": [{"name": "Bridal makeup"}]})
    async with tenant_session(tenant_id) as session:
        agent = await session.scalar(
            text("SELECT name FROM agents WHERE tenant_id = :t LIMIT 1"), {"t": tenant_id}
        )
        business = await session.scalar(
            text("SELECT name FROM organizations WHERE id = :t"), {"t": tenant_id}
        )
        await session.execute(
            text(
                "INSERT INTO inbound_lines (id, tenant_id, name, agent_id) "
                "SELECT :i, :t, 'Ring 98480 12345 desk', id FROM agents WHERE tenant_id = :t "
                "LIMIT 1"
            ),
            {"i": uuid.uuid4(), "t": tenant_id},
        )
    await _say(token, slug)
    names = ear.asked[0]["keyterms"]
    assert {"Pip", "Root canal", business, agent} <= set(names)
    assert "Bridal makeup" not in names
    assert not any("98480" in name for name in names), "a number is never sent as a name"


async def test_an_operators_names_are_the_products_and_no_clients(ear: Ear) -> None:
    await _make_tenant()
    await _say(await _make_operator())
    assert ear.asked[0]["keyterms"] == speech.admin_names()


def test_names_are_sent_once_each_and_within_what_the_provider_takes() -> None:
    names = speech._as_terms(
        ["Root canal", "root  CANAL", "x", "y" * 65, *(f"Service {n}" for n in range(80))]
    )
    assert names[0] == "Root canal"
    assert len(names) == speech_to_text.KEYTERMS_MAX
    assert all(2 <= len(name) <= speech_to_text.KEYTERM_MAX_CHARS for name in names)


@pytest.mark.parametrize(
    ("model", "sent"), [("saaras:v4", '["Root canal", "నిమ్మకాయ"]'), ("saaras:v3", None)]
)
async def test_only_the_model_that_takes_names_is_sent_them(
    monkeypatch: pytest.MonkeyPatch, model: str, sent: str | None
) -> None:
    """The other one refuses the whole request: `'keyterms' is only supported by model
    'saaras:v4'` (docs.sarvam.ai, keyterms page)."""
    forms: list[dict[str, str]] = []

    async def post(self: httpx.AsyncClient, url: str, **kwargs: Any) -> httpx.Response:
        forms.append(kwargs["data"])
        return httpx.Response(200, json={"transcript": " hi "}, request=httpx.Request("POST", url))

    monkeypatch.setattr(get_settings(), "sarvam_api_key", "k", raising=False)
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    heard = await speech_to_text.transcribe(
        WEBM, "audio/webm", model=model, keyterms=["Root canal", "నిమ్మకాయ", "z" * 65]
    )
    assert heard == "hi"
    assert (forms[0]["model"], forms[0]["mode"]) == (model, "codemix")
    assert forms[0].get("keyterms") == sent


# --- what goes wrong ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("clip", "kind"),
    [
        (b"%PDF-1.7" + b"0" * 99, "audio/webm"),
        (WEBM, "audio/mp4"),
        (WEBM, "text/plain"),
        (b"", "audio/webm"),
    ],
    ids=["another file", "another container", "another type", "nothing"],
)
async def test_only_a_recording_is_heard(ear: Ear, clip: bytes, kind: str) -> None:
    tenant_id, slug, token = await _make_tenant()
    response = await _say(token, slug, clip=clip, kind=kind)
    assert _code(response) == "copilot_speech_unreadable"
    assert response.json()["retryable"] is False
    assert ear.asked == []
    assert await _rows(tenant_id) == []


async def test_a_recording_past_the_limit_is_refused_and_not_heard(ear: Ear) -> None:
    _, slug, token = await _make_tenant()
    response = await _say(token, slug, clip=WEBM + b"0" * speech.MAX_CLIP_BYTES)
    assert response.status_code == 413
    assert ear.asked == []


@pytest.mark.parametrize(
    ("failure", "code", "again"),
    [
        (_refused(503), "copilot_speech_busy", True),
        (_refused(429), "copilot_speech_busy", True),
        (_refused(402), "copilot_speech_busy", True),
        (httpx.ReadTimeout("slow"), "copilot_speech_busy", True),
        (_refused(400), "copilot_speech_unreadable", False),
        (_refused(422), "copilot_speech_unreadable", False),
    ],
    ids=["down", "too many", "no credit", "slow", "bad clip", "bad clip, newer code"],
)
async def test_a_failure_says_whether_the_same_recording_is_worth_sending_again(
    ear: Ear, failure: Exception, code: str, again: bool
) -> None:
    ear.answer = failure
    tenant_id, slug, token = await _make_tenant()
    response = await _say(token, slug)
    assert (_code(response), response.json()["retryable"]) == (code, again)
    assert await _rows(tenant_id) == [], "nothing was heard, so nothing is metered"


@pytest.mark.parametrize("path", [SPEECH, ADMIN_SPEECH])
def test_a_piece_of_speech_has_its_own_wall_and_rate(path: str) -> None:
    assert body_limit_for("POST", path) == speech.MAX_CLIP_BYTES
    assert profile_for(path, "POST").name == "costly"
