"""The Gemini assist extractor and the ONE availability policy (D-127 G-6, D-478, D-1411).

Every assertion about the client is about what we ASKED, not about what we stored: nothing in
this environment can talk to Google, and a test that only checked the rows written afterwards
would pass against a client pointed anywhere at all. So the double RECORDS the request.

The policy half is tested as a pure function of its inputs: `assist_capability()` takes the
facts nobody can read from configuration as arguments, so every one of its states is reachable
without a database, a clock or a network.

Hard rule 6 throughout: no assertion here prints a transcript or the key.
"""

from __future__ import annotations

import json
import logging
from typing import Any

import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.workers import extraction as extraction_module
from apps.workers.extraction import (
    EXTRACTION_MAX_TOKENS,
    GOOGLE_PROVIDER,
    NO_CREDENTIAL_REASON,
    PROVIDER_UNAVAILABLE_REASON,
    QUOTA_EXHAUSTED_REASON,
    RESPONSE_SCHEMA_NAME,
    SARVAM_PROVIDER,
    AssistCapability,
    ExtractionTruncatedError,
    GoogleCompatExtractor,
    OfflineExtractor,
    SarvamExtractor,
    assist_capability,
    assist_unavailable,
    build_response_schema,
    extract_call,
    get_extractor,
    run_assist,
)
from tests.gemini_serving import GEMINI_LEG
from whyb_shared.engine import COPILOT_FAST_MODEL_DEFAULT, google_openai_compat_base_url
from whyb_shared.extraction import ExtractionField, ExtractionSchemaSpec

API_KEY = "gemini-key-value-under-test"
#: A model that takes a temperature; every Gemini 3 one keeps its default (D-786).
MODEL = "gemini-2.5-flash-lite"

SPEC = ExtractionSchemaSpec(
    version=3,
    fields=[
        ExtractionField(key="caller_name", label="Caller name", type="text"),
        ExtractionField(
            key="intent",
            label="Intent",
            type="enum",
            enum_values=["book", "cancel", "enquiry"],
            reason="What the caller rang about",
        ),
        ExtractionField(key="party_size", label="Party size", type="number"),
        ExtractionField(key="site_visit_interest", label="Site visit interest", type="bool"),
        ExtractionField(key="visit_on", label="Visit on", type="date"),
    ],
)

# Already through `redact()`: a phone number is `[REDACTED]`, which is what `run_assist`
# requires and what `transcript_turns.text_redacted` holds.
REDACTED_TRANSCRIPT = "caller: naa peru Ravi, 3BHK kavali\nagent: sari andi"

#: What a vendor's error body says, in this file. Real ones echo the request.
VENDOR_BODY_MARKER = "vendor-error-body-must-never-be-logged"


class FakeGemini:
    """Gemini, as far as httpx is concerned. RECORDS what we actually sent.

    Deliberately not a model: it answers with the response SHAPE the OpenAI-compatible
    surface answers with and keeps the request objects, because the request is the
    artefact under test. Anything more would be testing the fake.
    """

    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.status = 200
        #: Refuse `response_format: json_schema` with a 400, the way a model whose
        #: model predates Structured Outputs would. `json_object` still answers, which is
        #: what makes the degrade observable rather than merely survivable.
        self.refuse_json_schema = False
        self.answer: dict[str, Any] = {
            "caller_name": "Ravi",
            "intent": "enquiry",
            "party_size": None,
            "site_visit_interest": None,
            "visit_on": None,
            "summary": "Caller asked about a 3BHK.",
            "sentiment": "neutral",
            "outcome_tag": "answered",
            "out_of_scope": False,
            "callback_requested": False,
        }
        #: Set for a content-filter refusal — `choices: []`, an ordinary 200.
        self.blocked = False
        #: Set to answer with `finish_reason: "length"` — the model hit `max_tokens` and the
        #: JSON is truncated. The content is still shaped, so the ONLY signal is the reason.
        self.truncated = False
        #: The provider's own token count. `None` returns a body WITHOUT the block, which is how
        #: "we do not know what this cost" is spelled — distinct from zero.
        #:
        #: `completion_tokens_details` is a BREAKDOWN of `completion_tokens`, never an
        #: addition to it. It is here so the regression has something to double-count.
        self.usage: dict[str, Any] | None = {
            "prompt_tokens": 1_200,
            "completion_tokens": 800,
            "total_tokens": 2_000,
            "completion_tokens_details": {"reasoning_tokens": 500},
        }

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        asked = dict(json.loads(request.content)).get("response_format", {})
        if self.refuse_json_schema and asked.get("type") == "json_schema":
            return httpx.Response(400, json={"error": {"message": VENDOR_BODY_MARKER}})
        if self.status != 200:
            # A distinctive marker, because real error bodies QUOTE the request — and the
            # request on this path is a call transcript. The only way to prove none of it
            # reaches a log line is to make the body findable.
            return httpx.Response(self.status, json={"error": {"message": VENDOR_BODY_MARKER}})
        choices: list[dict[str, Any]] = (
            []
            if self.blocked
            else [
                {
                    "finish_reason": "length" if self.truncated else "stop",
                    "message": {"role": "assistant", "content": json.dumps(self.answer)},
                }
            ]
        )
        body: dict[str, Any] = {"choices": choices}
        if self.usage is not None:
            body["usage"] = self.usage
        return httpx.Response(200, json=body)

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handler))

    def extractor(self, model: str = MODEL) -> GoogleCompatExtractor:
        return GoogleCompatExtractor(API_KEY, model, client=self.client())

    @property
    def sent(self) -> httpx.Request:
        assert len(self.requests) == 1, self.requests
        return self.requests[0]

    @property
    def body(self) -> dict[str, Any]:
        return dict(json.loads(self.sent.content))

    def body_of(self, index: int) -> dict[str, Any]:
        return dict(json.loads(self.requests[index].content))


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch) -> Any:
    """A deployment that holds a Gemini key and no Sarvam key."""
    settings = get_settings()
    monkeypatch.setattr(settings, "gemini_api_key", API_KEY, raising=False)
    monkeypatch.setattr(settings, "sarvam_api_key", None, raising=False)
    return settings


@pytest.fixture
def unconfigured(monkeypatch: pytest.MonkeyPatch) -> Any:
    """A deployment that holds neither key."""
    settings = get_settings()
    monkeypatch.setattr(settings, "gemini_api_key", None, raising=False)
    monkeypatch.setattr(settings, "sarvam_api_key", None, raising=False)
    return settings


def _patch_client(monkeypatch: pytest.MonkeyPatch, gemini: FakeGemini) -> None:
    """Point `google_extractor()`'s constructor at the recording transport.

    Patched on the MODULE rather than injected, because the thing under test is that
    `run_assist` builds its adapter through the one constructor.
    """

    def _stand_in(
        api_key: str, model: str, timeout_s: float = extraction_module.ASSIST_TIMEOUT_S
    ) -> GoogleCompatExtractor:
        return GoogleCompatExtractor(api_key, model, client=gemini.client(), timeout_s=timeout_s)

    monkeypatch.setattr(extraction_module, "GoogleCompatExtractor", _stand_in)


# --- 1. the request. host, path, query, auth, body --------------------------------


async def test_the_request_goes_to_the_one_endpoint_with_a_bearer_key() -> None:
    """Host, path, query and credential in one place: none of them is visible in the rows we
    write afterwards."""
    gemini = FakeGemini()

    await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

    sent = gemini.sent
    assert sent.method == "POST"
    assert str(sent.url) == f"{google_openai_compat_base_url()}/chat/completions"
    # A query string is where a credential ends up in an access log.
    assert not sent.url.params, "a credential in the query string"
    assert sent.headers.get("Authorization") == f"Bearer {API_KEY}"

    body = gemini.body
    assert body["model"] == MODEL
    assert body["temperature"] == 0

    # STRUCTURED OUTPUTS, NOT JSON MODE. `json_object` promises only that the bytes parse;
    # `json_schema` + `strict` promises the document matches the agent's extraction
    # schema, which IS the client's CRM columns. Dropping to the weaker form is a
    # product-visible regression and is exactly the edit this assertion exists to catch.
    schema_request = body["response_format"]
    assert schema_request["type"] == "json_schema", (
        "the assist asked for plain JSON mode — a client's CRM columns are back to being "
        "a parser's best effort"
    )
    assert schema_request["json_schema"]["strict"] is True, (
        "`strict: false` makes the schema a HINT; the model may deviate from it"
    )
    assert schema_request["json_schema"]["name"] == RESPONSE_SCHEMA_NAME
    assert schema_request["json_schema"]["schema"] == build_response_schema(SPEC)


async def test_a_gemini_3_model_is_sent_no_temperature() -> None:
    """Google advises against lowering it there (`engine.TEMPERATURE_KEEP_DEFAULT`)."""
    gemini = FakeGemini()

    await gemini.extractor(COPILOT_FAST_MODEL_DEFAULT).run(SPEC, REDACTED_TRANSCRIPT)

    assert "temperature" not in gemini.body


async def test_a_content_filter_refusal_is_an_ordinary_response_and_not_a_crash() -> None:
    """A content filter answers 200 with no usable choice — documented behaviour,
    not an exception. Indexing it blindly is the IndexError that once failed a whole
    post-call job, losing the call to keep the fields."""
    gemini = FakeGemini()
    gemini.blocked = True

    assert await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT) == {}


async def test_a_null_content_is_not_a_string_called_none() -> None:
    """`content` is nullable on this wire format. `str(None)` is `"None"`, which the
    fence-stripper would happily scan and return `{}` from — the right answer for the
    wrong reason, and one refactor away from being wrong."""
    gemini = FakeGemini()
    gemini.answer = {}
    handler_body = {"choices": [{"message": {"role": "assistant", "content": None}}]}
    gemini.handler = lambda request: httpx.Response(200, json=handler_body)  # type: ignore[method-assign]

    assert await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT) == {}


async def test_a_truncated_answer_is_a_visible_model_error_not_a_silent_empty_extraction() -> None:
    """P5. Before the `max_tokens` cap, a long transcript could truncate the JSON and the
    fence-stripper returned `{}` — indistinguishable from a genuine wrong-number call that
    extracts to nothing, so an all-null lead read as "we looked, there was nothing". A
    truncation now raises `ExtractionTruncatedError`, which `extract_call` turns into a visible
    `_model` error while the call, the lead and the metering all survive."""
    gemini = FakeGemini()
    gemini.truncated = True

    with pytest.raises(ExtractionTruncatedError):
        await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

    out = await extract_call(SPEC, REDACTED_TRANSCRIPT, extractor=gemini.extractor())
    assert not out.valid
    assert out.errors == {"_model": "ExtractionTruncatedError"}


async def test_the_extraction_request_carries_a_max_tokens_ceiling() -> None:
    """P5, the wire half: the cap has to actually be sent or a truncation can still happen
    unbounded. `max_tokens` is a VERIFIED-VENDOR-SDK key on this dialect."""
    gemini = FakeGemini()
    await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

    assert gemini.body["max_tokens"] == EXTRACTION_MAX_TOKENS


# --- 2. G-7: the first post-call extraction never reaches the assist provider ------


def test_get_extractor_cannot_return_the_assist_provider_even_with_a_credential(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """THE G-2 REGRESSION. `pipeline.py` hands `get_extractor()` the RAW transcript.

    One absent environment variable must not send raw caller PII to a second processor.
    """
    assert isinstance(get_extractor(), OfflineExtractor)

    monkeypatch.setattr(get_settings(), "sarvam_api_key", "sk-test", raising=False)
    assert isinstance(get_extractor(), SarvamExtractor)


async def test_run_assist_refuses_text_that_has_not_been_redacted(configured: Any) -> None:
    """G-2, enforced structurally rather than promised in a parameter name.

    A parameter called `redacted_transcript` is exactly the guarantee `pipeline.py:750`
    broke by accident, with `turn.text` and `redacted.text` one line apart.
    """
    with pytest.raises(ProblemError) as caught:
        await run_assist(SPEC, "caller: naa number 9876543210, malli call cheyandi")

    assert caught.value.code == "assist_input_not_redacted"
    assert "text_redacted" in (caught.value.remediation or "")


# --- 3. G-6: one place decides, and a fallback is always disclosed ----------------


def test_a_configured_deployment_answers_with_gemini_and_discloses_nothing(
    configured: Any,
) -> None:
    """Nothing was substituted, so there is nothing to disclose. A capability that carried
    a disclosure on the happy path would train every surface to ignore the field."""
    capability = assist_capability(tenant_leg=GEMINI_LEG)
    assert capability.available is True
    assert capability.provider == GOOGLE_PROVIDER
    assert capability.reason is None
    assert capability.fallback_reason is None
    assert capability.disclosure is None


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        ({"quota_exhausted": True}, QUOTA_EXHAUSTED_REASON),
        ({"provider_unavailable": True}, PROVIDER_UNAVAILABLE_REASON),
    ],
)
def test_every_fallback_names_its_own_reason_and_says_so_in_words(
    configured: Any, monkeypatch: pytest.MonkeyPatch, kwargs: dict[str, bool], expected: str
) -> None:
    """The reasons are not decoration: a client at their ceiling and a client hitting a
    vendor outage need different sentences, and a surface that saw only `available=False`
    would show them the same one."""
    monkeypatch.setattr(get_settings(), "sarvam_api_key", "sk-test", raising=False)

    capability = assist_capability(tenant_leg=GEMINI_LEG, **kwargs)

    assert capability.available is True
    assert capability.provider == SARVAM_PROVIDER
    assert capability.fallback_reason == expected
    assert capability.disclosure is not None
    assert "our standby model" in capability.disclosure


def test_with_nothing_configured_it_refuses_with_something_a_user_can_do(
    unconfigured: Any,
) -> None:
    """Refusal, not a silent empty state (§52). `OfflineExtractor` is deliberately NOT in
    the ladder: substituting a deterministic literal-text reader for "re-summarise this
    call" would be substituting a different KIND of thing while claiming to substitute a
    model."""
    capability = assist_capability(tenant_leg=GEMINI_LEG)
    assert capability.available is False
    assert capability.reason == NO_CREDENTIAL_REASON
    assert capability.provider is None

    problem = assist_unavailable(capability)
    assert problem.code == "assist_no_credential"
    # THE OPERATOR'S SENTENCE IS STILL THE OPERATOR'S SENTENCE. This assertion used to be
    # made against the DEFAULT audience, which is how the env-var text reached a client.
    operator = assist_unavailable(capability, audience="operator")
    assert "GEMINI_API_KEY" in (operator.remediation or "")

    quota = assist_unavailable(AssistCapability(available=False, reason=QUOTA_EXHAUSTED_REASON))
    assert "Open AI usage" in (quota.remediation or "")
    assert quota.remediation != problem.remediation, (
        "two different reasons produced one sentence — the reason codes buy nothing"
    )


async def test_a_gemini_failure_falls_back_to_sarvam_and_the_answer_says_so(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The whole of G-6 in one path: Gemini fails, Sarvam answers, and the RESULT carries
    the sentence. A silent fallback quietly changes output quality with nobody told."""
    monkeypatch.setattr(get_settings(), "sarvam_api_key", "sk-test", raising=False)

    sarvam_calls: list[str] = []

    async def _sarvam_run(
        self: SarvamExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        sarvam_calls.append(transcript)
        return {"summary": "from sarvam", "sentiment": "neutral", "outcome_tag": "answered"}

    async def _gemini_run(
        self: GoogleCompatExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        raise httpx.ConnectError("gemini is unreachable")

    monkeypatch.setattr(SarvamExtractor, "run", _sarvam_run)
    monkeypatch.setattr(GoogleCompatExtractor, "run", _gemini_run)

    result = await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert sarvam_calls == [REDACTED_TRANSCRIPT]
    assert result.capability.provider == SARVAM_PROVIDER
    assert result.capability.fallback_reason == PROVIDER_UNAVAILABLE_REASON
    assert result.capability.disclosure is not None
    assert result.output.summary == "from sarvam"


async def test_a_gemini_failure_with_no_sarvam_key_refuses_rather_than_returning_nothing(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The half a naive implementation gets wrong. `extract_call` swallows a provider
    failure into `errors["_model"]` so a post-call pipeline never loses a call over one —
    which is right there and wrong here, where a user is waiting and would be handed a
    blank answer that looks like a successful one."""

    async def _gemini_run(
        self: GoogleCompatExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        raise httpx.ConnectError("gemini is unreachable")

    monkeypatch.setattr(GoogleCompatExtractor, "run", _gemini_run)

    with pytest.raises(ProblemError) as caught:
        await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert caught.value.code == f"assist_{PROVIDER_UNAVAILABLE_REASON}"
    assert "did not answer" in (caught.value.remediation or "")


async def test_the_happy_path_runs_on_gemini_and_returns_validated_fields(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """End to end through the real client, so the URL under test is the one a user's
    assist would actually reach — and the schema-validated fields come back."""
    gemini = FakeGemini()
    _patch_client(monkeypatch, gemini)

    result = await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert result.capability.provider == GOOGLE_PROVIDER
    assert result.capability.disclosure is None
    assert result.output.data["caller_name"] == "Ravi"
    assert result.output.data["intent"] == "enquiry"
    assert result.output.valid is True
    assert str(gemini.sent.url).startswith(google_openai_compat_base_url())


# --- 4. the schema, and the promise it carries -----------------------------------


def test_the_schema_describes_the_agents_own_fields() -> None:
    """A model-side schema is a stronger guarantee than a parser, and it is only that if
    it is built from the SPEC rather than from a template."""
    schema = build_response_schema(SPEC)
    properties = schema["properties"]

    # NULLABILITY IS A TYPE UNION, not Vertex's `nullable` keyword — strict mode rejects
    # that dialect, and this is the JSON Schema spelling of the same fact.
    assert properties["caller_name"] == {"type": ["string", "null"]}
    assert properties["party_size"]["type"] == ["number", "null"]
    assert properties["site_visit_interest"]["type"] == ["boolean", "null"]
    # A date is a STRING, deliberately: `format: "date"` would make the model invent a
    # calendar date for "repu udayam" to satisfy the type — and strict mode rejects
    # `format` anyway, so the product argument and the vendor constraint agree.
    assert properties["visit_on"]["type"] == ["string", "null"]
    assert "format" not in properties["visit_on"]

    # An enum's members are constrained at the MODEL rather than rejected at the
    # validator. `None` rides in the list because a nullable enum whose enum omits null
    # is a schema no value can satisfy.
    assert properties["intent"]["enum"] == ["book", "cancel", "enquiry", None]
    assert properties["intent"]["description"] == "What the caller rang about"


def test_the_schema_satisfies_strict_modes_own_rules() -> None:
    """Strict mode REJECTS THE REQUEST if the schema breaks its rules, so a builder that
    got these wrong would 400 every assist for every tenant. That is a good failure — it
    lands at request time, loudly, and never silently on a caller's data — but it is
    still a failure, so the rules are asserted here rather than discovered in production.
    """
    for spec in (SPEC, ExtractionSchemaSpec(version=1, fields=[])):
        schema = build_response_schema(spec)
        assert schema["type"] == "object"
        assert schema["additionalProperties"] is False
        # EVERY property required — the rule that reads like a conflict with "absent
        # means null" and is not: optionality lives in the type union instead.
        assert set(schema["required"]) == set(schema["properties"])
        assert len(schema["required"]) == len(schema["properties"]), schema["required"]


def test_required_and_nullable_together_still_never_ask_the_model_to_invent() -> None:
    """THE PROPERTY THAT MATTERS, and the one strict mode looks like it takes away.

    Forcing a client's `callback_number` to carry a value pushes the model to fabricate
    one, and a phone number one digit wrong is the worst output this system can produce.
    Strict mode requires the KEY, never a value — so every tenant field can still be
    `null`, and only the five keys `ExtractionOutput` always carries may not be.
    """
    schema = build_response_schema(SPEC)
    for field in SPEC.fields:
        assert "null" in schema["properties"][field.key]["type"], field.key

    for fixed in ("summary", "sentiment", "outcome_tag", "out_of_scope", "callback_requested"):
        assert "null" not in schema["properties"][fixed]["type"], fixed


def test_a_present_null_is_the_same_answer_as_an_absent_key() -> None:
    """WHY REQUIRING EVERY KEY CHANGED NOTHING ABOUT HOW A SCHEMA IS EXPRESSED.

    Strict mode moves the wire spelling of "the caller never said" from an absent key to
    a present `null`. That is only free if the two are indistinguishable downstream, so
    this is the tie: `coerce_value` short-circuits on `raw is None` and
    `validate_extraction` skips a None, which makes them one case and not two.
    """
    from whyb_shared.extraction import validate_extraction

    absent = validate_extraction(SPEC, {"intent": "book"})
    explicit = validate_extraction(
        SPEC,
        {
            "intent": "book",
            "caller_name": None,
            "party_size": None,
            "site_visit_interest": None,
            "visit_on": None,
        },
    )

    assert absent.data == explicit.data == {"intent": "book"}
    assert absent.errors == explicit.errors == {}


def test_a_client_field_named_like_a_fixed_one_appears_once_and_stays_last() -> None:
    """`ExtractionField.key` permits every one of the five fixed keys, and "Summary of
    complaint" is an ordinary column for a client to author with `summary` as its key.

    Under Vertex this needed a separate `propertyOrdering` list, which named the colliding
    key TWICE — a malformed OpenAPI object — so one client's choice of field name turned
    every assist for that tenant into a 400 that `extract_call` could only report as the
    word `HTTPStatusError`. Order is property order here, so a dict cannot express the
    defect; what still has to be asserted is that the tenant's key is filtered out BEFORE
    the fixed five are appended rather than overwritten where it sits, which is what keeps
    the summary last.
    """
    colliding = ExtractionSchemaSpec(
        version=1,
        fields=[
            ExtractionField(key="summary", label="Summary of complaint", type="text"),
            ExtractionField(key="callback_requested", label="Callback requested", type="bool"),
            ExtractionField(key="ward", label="Ward", type="text"),
        ],
    )

    schema = build_response_schema(colliding)
    order = list(schema["properties"])

    assert len(order) == len(set(order)), order
    # The fixed definition wins, and it is not nullable — those five are what
    # `ExtractionOutput` always carries.
    assert schema["properties"]["summary"] == {"type": "string"}
    assert schema["properties"]["callback_requested"] == {"type": "boolean"}
    # The tenant's own field still leads, because generation is left-to-right and the
    # model must read for facts before it writes the summary that would anchor them.
    assert order.index("ward") < order.index("summary")


def test_every_extraction_field_type_has_a_schema_spelling() -> None:
    """A sixth member of `FieldType` would otherwise be a `KeyError` inside
    `_schema_property` — caught by `extract_call`'s ladder, reported as the word
    `KeyError`, and silently costing that tenant every assist. `validate_extraction`
    makes the same closure argument on its own match."""
    from typing import get_args

    from whyb_shared.extraction import FieldType

    assert set(get_args(FieldType)) == set(extraction_module._SCHEMA_TYPES), (
        "a field type exists with no schema spelling, or a spelling with no field type"
    )


def test_the_schema_name_is_one_strict_mode_will_accept() -> None:
    """Strict mode constrains the label to `^[a-zA-Z0-9_-]+$`. A name it refuses 400s every
    assist, and the failure would read as if the SCHEMA were wrong."""
    import re

    assert re.fullmatch(r"[a-zA-Z0-9_-]+", RESPONSE_SCHEMA_NAME), RESPONSE_SCHEMA_NAME
    assert len(RESPONSE_SCHEMA_NAME) <= 64


async def test_a_model_that_refuses_strict_mode_degrades_and_says_so(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A refusal of Structured Outputs must cost the guarantee and
    NOT the answer. The user gets their assist on the weaker promise and an operator gets
    a named line saying which promise was in force.
    """
    gemini = FakeGemini()
    gemini.refuse_json_schema = True

    with caplog.at_level(logging.DEBUG):
        parsed = await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

    assert parsed["caller_name"] == "Ravi", "the assist failed instead of degrading"
    assert len(gemini.requests) == 2, "the weaker form was never tried"
    assert gemini.body_of(0)["response_format"]["type"] == "json_schema"
    assert gemini.body_of(1)["response_format"] == {"type": "json_object"}, (
        "the retry asked for something other than plain JSON mode"
    )

    record = next(
        (r for r in caplog.records if r.getMessage() == "google_json_schema_unsupported"), None
    )
    assert record is not None, (
        "the guarantee silently dropped to best-effort JSON with nobody told — the one "
        f"outcome this degrade exists to rule out; got {[r.getMessage() for r in caplog.records]}"
    )
    assert record.levelno == logging.WARNING
    assert record.__dict__["model"] == MODEL
    blob = "\n".join(f"{r.__dict__}" for r in caplog.records)
    assert VENDOR_BODY_MARKER not in blob
    assert API_KEY not in blob


async def test_a_400_that_is_not_about_the_schema_reports_the_original_refusal(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The degrade triggers on ANY 400, deliberately: what the vendor says when it
    refuses `json_schema` is the very payload nobody has observed, so a discriminator
    keyed on the error body would be a guess about the thing in doubt.

    The cost of that choice is one cheap extra round trip when a 400 means something else
    — and the requirement is that it stays a cost and never a wrong diagnosis. A 400 the
    weaker form earns too is reported as the refusal it is, and nothing claims the schema
    was unsupported.
    """
    gemini = FakeGemini()
    gemini.status = 400

    with caplog.at_level(logging.DEBUG), pytest.raises(httpx.HTTPStatusError):
        await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

    assert len(gemini.requests) == 2
    assert [r.getMessage() for r in caplog.records if r.getMessage().startswith("google_")] == [
        "google_request_refused"
    ], "a non-schema 400 was reported as a Structured Outputs problem"


async def test_the_recovery_still_catches_a_fenced_answer_on_the_degraded_path() -> None:
    """`_first_json_object` is belt beside braces, not dead weight. Under strict mode it
    is a no-op; on the degraded path it is the only thing between a model that wrapped
    its answer in prose and an empty extraction — which is why "the schema guarantees
    JSON now, delete the parser" is the wrong edit."""
    gemini = FakeGemini()
    fenced = "Here you go:\n```json\n" + json.dumps(gemini.answer) + "\n```\nHope that helps."
    gemini.handler = lambda request: httpx.Response(  # type: ignore[method-assign]
        200, json={"choices": [{"message": {"content": fenced}}]}
    )

    parsed = await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

    assert parsed["caller_name"] == "Ravi"
    assert parsed["intent"] == "enquiry"


# --- 5. a refusal is a diagnosis, not the word HTTPStatusError --------------------


async def test_a_refusal_logs_the_status_rather_than_the_exception_name(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """401 is the key, 404 a model this project may not call, 429 quota, 503 Google. One word for
    all four is not a diagnosis, and the status is the whole of it."""
    for status in (401, 404, 429, 503):
        caplog.clear()
        gemini = FakeGemini()
        gemini.status = status

        with caplog.at_level(logging.DEBUG), pytest.raises(httpx.HTTPStatusError):
            await gemini.extractor().run(SPEC, REDACTED_TRANSCRIPT)

        record = next(r for r in caplog.records if r.getMessage() == "google_request_refused")
        assert record.__dict__["status"] == status
        assert record.__dict__["model"] == MODEL
        blob = "\n".join(f"{r.__dict__}" for r in caplog.records)
        assert VENDOR_BODY_MARKER not in blob, f"the vendor's error body reached the log: {blob}"
        assert API_KEY not in blob, "the key reached the log"


# --- 6. what the assist cost, in the provider's own count -------------------------------


async def test_the_assist_carries_the_providers_token_count_without_double_counting_details(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """`record_ai_assist_usage` (D-137) needs `tokens_in`/`tokens_out` and the client is
    the only thing that can see them.

    On this wire format `completion_tokens_details` is a BREAKDOWN of `completion_tokens`, so
    adding it would bill a tenant twice for the same tokens. The fake sends a
    `reasoning_tokens` block so this fails if anybody does.
    """
    gemini = FakeGemini()
    _patch_client(monkeypatch, gemini)

    result = await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert result.usage == extraction_module.TokenUsage(prompt_tokens=1_200, output_tokens=800)


async def test_a_body_with_no_usage_block_meters_nothing_rather_than_zero(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """ "We do not know what this cost" and "it was free" must not meter the same. Zero
    would give one tenant a silent free assist and move the platform brake by nothing."""
    gemini = FakeGemini()
    gemini.usage = None
    _patch_client(monkeypatch, gemini)

    result = await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert result.capability.provider == GOOGLE_PROVIDER
    assert result.usage is None


async def test_a_disclosed_sarvam_fallback_reports_no_usage(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The units are `ai_assist_ktok_*` and they price the ASSIST leg, the one that spends
    WHYB Voice's rupees. D-36 prices the Sarvam leg at zero, so metering a fallback would
    charge a tenant for the substitution they were told about."""
    monkeypatch.setattr(get_settings(), "sarvam_api_key", "sk-test", raising=False)

    async def _sarvam_run(
        self: SarvamExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        return {"summary": "from sarvam", "sentiment": "neutral", "outcome_tag": "answered"}

    async def _gemini_run(
        self: GoogleCompatExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        raise httpx.ConnectError("gemini is unreachable")

    monkeypatch.setattr(SarvamExtractor, "run", _sarvam_run)
    monkeypatch.setattr(GoogleCompatExtractor, "run", _gemini_run)

    result = await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert result.capability.provider == SARVAM_PROVIDER
    assert result.usage is None


async def test_a_truncated_gemini_answer_is_still_metered_when_sarvam_writes_the_reply(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A truncated answer is refused as an answer and still paid for as a request: the Gemini
    turn rides the Sarvam reply as a `PaidTurn` in `earlier`, metered at the Gemini model
    (`crm/assist.meter_earlier`), never folded into the standby's own usage."""
    gemini = FakeGemini()
    gemini.truncated = True
    _patch_client(monkeypatch, gemini)
    monkeypatch.setattr(get_settings(), "sarvam_api_key", "sk-test", raising=False)

    async def _sarvam_run(
        self: SarvamExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        return {"summary": "from sarvam", "sentiment": "neutral", "outcome_tag": "answered"}

    monkeypatch.setattr(SarvamExtractor, "run", _sarvam_run)

    result = await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG)

    assert result.capability.provider == SARVAM_PROVIDER
    assert result.output.summary == "from sarvam"
    assert [turn.usage for turn in result.earlier] == [
        extraction_module.TokenUsage(prompt_tokens=1_200, output_tokens=800)
    ]
    assert result.earlier[0].capability.provider == GOOGLE_PROVIDER
    assert result.earlier[0].model == GEMINI_LEG.model


# --- 7. the ceiling reaches the runner -------------------------------------------


async def test_the_quota_verdict_reaches_the_runner_and_discloses_the_substitution(
    configured: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """D-137 built the ceiling (`require_ai_assist`) and D-134 built the runner, and
    nothing joined them: `run_assist` called `assist_capability()` with no arguments, so a
    caller holding the verdict had no way to state it and the ceiling could not reach the
    one function that runs an assist. A gate with no door.

    The verdict is an ARGUMENT and not a read, because answering it needs a session and a
    tenant and this module has neither — the same split `assist_capability` already made.
    """
    monkeypatch.setattr(get_settings(), "sarvam_api_key", "sk-test", raising=False)

    reached: list[str] = []

    async def _sarvam_run(
        self: SarvamExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:
        reached.append("sarvam")
        return {"summary": "from sarvam", "sentiment": "neutral", "outcome_tag": "answered"}

    async def _gemini_run(
        self: GoogleCompatExtractor, spec: ExtractionSchemaSpec, transcript: str
    ) -> dict[str, Any]:  # pragma: no cover - reaching this IS the failure
        reached.append("gemini")
        return {}

    monkeypatch.setattr(SarvamExtractor, "run", _sarvam_run)
    monkeypatch.setattr(GoogleCompatExtractor, "run", _gemini_run)

    result = await run_assist(
        SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG, quota_exhausted=True
    )

    assert reached == ["sarvam"], "a tenant at its ceiling still spent WHYB Voice's key"
    assert result.capability.fallback_reason == QUOTA_EXHAUSTED_REASON
    assert "used up" in (result.capability.disclosure or "")
    assert result.usage is None


async def test_a_tenant_at_its_ceiling_with_no_sarvam_key_is_refused_not_served(
    configured: Any,
) -> None:
    """The other end of the same ladder, and the one G-5's modal hangs off."""
    with pytest.raises(ProblemError) as caught:
        await run_assist(SPEC, REDACTED_TRANSCRIPT, tenant_leg=GEMINI_LEG, quota_exhausted=True)

    assert caught.value.code == f"assist_{QUOTA_EXHAUSTED_REASON}"


# --- 8. nothing on this path is console-editable except the non-secrets -----------


def test_the_key_is_read_in_one_place_and_is_never_console_editable() -> None:
    """The half a reviewer waves through, proved by enumeration rather than by reading.

    `platform_config.managed_fields()` DERIVES the console's editable set from
    `Settings.model_fields`, so "is this credential safe from the console" is not a
    question about the constant — it is a question about whether a `Settings` field could
    stand in for it. So nothing on this path reads a setting except the two keys, read out of
    the AST: a new `settings.something` fails here on the commit that adds it.
    """
    import ast
    from pathlib import Path

    from apps.api.core.platform_config import managed_fields
    from whyb_shared.config import Settings

    source = Path(str(extraction_module.__file__)).read_text(encoding="utf-8")
    tree = ast.parse(source)

    read: set[str] = set()
    for node in ast.walk(tree):
        # `settings.<attr>` / `cfg.<attr>` / `get_settings().<attr>` — every shape this
        # repo spells a config read in.
        if not isinstance(node, ast.Attribute):
            continue
        base = node.value
        named = isinstance(base, ast.Name) and base.id in {"settings", "cfg"}
        called = isinstance(base, ast.Call) and getattr(base.func, "id", "") == "get_settings"
        if (named or called) and node.attr in Settings.model_fields:
            read.add(node.attr)

    assert read == {"sarvam_api_key", "gemini_api_key"}, read
    assert not read & set(managed_fields())
