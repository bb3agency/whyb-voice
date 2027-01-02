"""Extraction runners: the model calls, the offline one that keeps us honest, and the
ONE place that decides what happens when a provider cannot serve.

Post-call only, never in-call (TRD §7). Three implementations behind two selectors, and
the split between the selectors is the whole of D-127's G-2/G-7:

- **`SarvamExtractor`** — Sarvam 105B, run on an INDIAN VENDOR. It is what
  `get_extractor()` returns, and after D-127 it is the ONLY thing `get_extractor()` can
  return besides the offline baseline.

  ⚠ THIS LINE SAID "free per token and sovereign" AND BOTH HALVES WERE WRONG. The chat
  LLM is priced — ₹29.28/₹10.98/₹73.20 per million input/cached-input/output tokens
  (`billing/rates.SARVAM_LLM_INR_PER_MTOK`, from the founder's dashboard reading of
  27 Aug 2026) — so a Sarvam-served pass costs money and D-36's ₹0.00 premise is
  withdrawn. And "sovereign" was a fact about the COMPANY: Sarvam's own privacy policy
  permits it to process personal data outside India (D-476). What keeps this pass on
  Sarvam is D-127 G-7 — it reads the RAW transcript, and G-2 forbids that reaching the
  assist leg — not residency and not price.
- **`GoogleCompatExtractor`** — our Gemini (D-899, D-1411). It serves the USER-TRIGGERED work
  — re-summarise, reshape, ask-about — over the REDACTED copy of a call, and it is
  reached only through `run_assist()`.
- **`OfflineExtractor`** — deterministic, no network. Used when no provider key is
  configured, which makes `ENGINE=fake` + no keys a fully working local pipeline, and
  gives the regression harness a stable baseline to diff model output against.

All three return the same `ExtractionOutput`, validated against the schema, so a
provider swap is a config change (D-04's rationale) and not a code change.

--------------------------------------------------------------------------------------
WHY THE ASSIST PROVIDER IS NOT REACHABLE FROM `get_extractor()` (D-127 G-2 + G-7)
--------------------------------------------------------------------------------------
A ladder of "Sarvam if its key is configured, else the other provider" does not survive the
rule about WHOSE DATA each provider sees.

`workers/pipeline.py` computes `redacted = redact(turn.text)` and then appends
`turn.text` — the RAW turn, one line later, deliberately — to the string it hands
`extract_call`, because a CRM "callback number" field needs the actual digits and an
extractor reading `[REDACTED]` returns nothing worth storing. So the first post-call
extraction is THE raw-PII pass, and G-2 says the ASSIST leg never sees raw PII. A
config-reachable branch in which it does is not a fallback, it is a residency inversion
one absent environment variable away — the exact shape `check_model_residency` exists to
make impossible in URLs, applied to the selector instead.

**`GEMINI_EXTRACTION_DEFAULT is False`**, permanently, and the constant below is the
greppable form of that sentence so `check_docs_drift` §5 can catch the next document
that says otherwise. G-7 is not a compromise reached on cost or quality: it is the only
split under which both halves of D-127 are true at once.

This pass is the only one in the system that reads `turn.text`: every other surface sees
redacted or tenant-authored text. Moving it is a decision about WHOSE DATA a second processor
sees, not about which model is better or cheaper.

--------------------------------------------------------------------------------------
AVAILABILITY IS DECIDED ONCE (D-127 G-6, PLAN Part 15)
--------------------------------------------------------------------------------------
`assist_capability()` is the only place that answers "what happens when the assist
provider is unconfigured, over quota, or down", and it gives one of two answers: fall back to Sarvam
and SAY SO, or refuse with a message and a remediation. A silent fallback quietly
changes output quality with nobody told, which is the one outcome G-6 rules out — so the
disclosure travels on the capability object rather than being left to each surface to
remember. The shape is `billing/payments.PaymentCapability`'s, deliberately: one lookup,
one object, authored reason codes that name OUR configuration state and never a vendor's
error string.

**Scoring the model path.** The regression harness already runs against whatever
`get_extractor()` returns and keys its baseline by `model_name`, so scoring Sarvam
against the golden transcripts needs no flag and no new mode — it is

    SARVAM_API_KEY=... uv run python -m scripts.eval --client=<slug> --update-baseline

on a machine that holds a key, and the per-model baseline is the reviewable diff. A
credentialed mode was deliberately NOT added to CI: CI has no key, and giving it one
would ship committed transcripts to a provider on every push for a non-deterministic,
rate-limited, chargeable result that could not gate a merge anyway. What CI can gate
without credentials is the two ARTEFACTS this path is made of — the prompt's rules and
the validator's rejections — and that is `tests/extraction_prompt_test.py`.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final, Protocol, TypeGuard, cast

import httpx
from whyb_shared.business_outcomes import BusinessOutcome, match_outcome
from whyb_shared.call_answer import ANSWER_KEY, AnswerBrief, read_answer, with_answer
from whyb_shared.call_words import Live as _Live
from whyb_shared.call_words import LivePattern as _LivePattern
from whyb_shared.call_words import extend as _extend
from whyb_shared.call_words import say as _say
from whyb_shared.call_words import words as _words
from whyb_shared.dated_words import dated
from whyb_shared.engine import (
    SARVAM_DEFAULT_LLM,
    google_openai_compat_base_url,
    keeps_default_temperature,
)
from whyb_shared.extraction import (
    GOAL_REASON_MAX,
    GOAL_VERDICTS,
    MODEL_MOMENT_KINDS,
    NEXT_STEP_BY,
    NEXT_STEP_WHY,
    OUTCOME_HINTS,
    PHONE_UNHEARD_REVIEW,
    REFUSAL_REASONS,
    ExtractionField,
    ExtractionOutput,
    ExtractionSchemaSpec,
    MomentsBrief,
    ValidationOutcome,
    answered_lines,
    build_extraction_prompt,
    callback_clock,
    callback_day,
    clean_in_english,
    clean_moment_candidates,
    clean_unlisted,
    clip_headline,
    consistent_goal,
    goal_verdict,
    grounded,
    line_speakers,
    next_step_owner,
    noted_keys,
    numbered_lines,
    refusal_reason_of,
    settled_next_step,
    several_numbers,
    validate_extraction,
)
from whyb_shared.lead_fields import business_only, core_meaning
from whyb_shared.said_choice import catch_all, named_choices
from whyb_shared.told_details import (
    answers_another,
    details_prompt,
    details_schema,
    once_each,
    told,
)

from apps.api.core import provider_health
from apps.api.core.alerting import record_extraction_failure
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.core.storable import storable
from apps.api.crm.outcomes import hint_of
from apps.workers import chat
from apps.workers.caller_evidence import unheard_numbers
from apps.workers.chat import TokenUsage, usage_from_body
from apps.workers.redaction import redact

if TYPE_CHECKING:
    # TYPE-ONLY, AND THE GUARD IS LOAD-BEARING RATHER THAN STYLISTIC. `agents/llm_models`
    # imports `TenantModelLeg` from THIS module at runtime, so a runtime import back
    # would be a cycle. The audience vocabulary is a `Literal` of two strings — it has no
    # runtime behaviour to import — and reusing it is what keeps one audience split in this
    # repository instead of two spelled differently (CLAUDE.md: one way per problem).
    from apps.api.agents.llm_models import LlmReasonAudience

log = get_logger(__name__)

#: The endpoint that receives the RAW, un-redacted transcript.
#:
#: `Final`, so a rebind is a mypy error and a thing a reviewer sees: the first post-call pass
#: reads `turn.text` (`GEMINI_EXTRACTION_DEFAULT is False`), so a re-pointed host here would
#: send a stranger callers' own words rather than redacted prose.
SARVAM_CHAT_URL: Final = "https://api.sarvam.ai/v1/chat/completions"

#: The per-leg provider budget for the POST-CALL pipeline, where nobody is waiting.
#:
#: An ARQ job holds no HTTP connection and no pooled Postgres connection across the call,
#: so the only cost of waiting is the job's own wall clock. 60s, not 30s: Sarvam counts its
#: reasoning in `max_tokens` (4096 here and in `call_language.MAX_TOKENS`) and produced
#: about 100 tokens a second from production (82 in 0.84 s, 21 Oct 2026), so a full answer
#: takes about 41 s; at 30s every long call's reading timed out. A reading, its repair and
#: two translation batches at 60s each stay inside `WorkerSettings.job_timeout` (300s).
#: `pipeline.py` names this number in its retry arithmetic.
EXTRACTION_TIMEOUT_S: Final = 60.0

#: The ceiling on ONE extraction answer, in tokens. It is a safety valve, not a target: an
#: extraction reply is a JSON object of short field values plus a two-sentence summary, well
#: under this even for a 40-field schema, so a well-formed answer never approaches it. Its
#: job is the failure the value below fixes — before this was set, `max_tokens` was unbounded
#: and a pathological schema/transcript could truncate the JSON, which `_first_json_object`
#: then returned as `{}`, INDISTINGUISHABLE from a genuine wrong-number call that extracts to
#: nothing. With the cap set, a truncation surfaces as `finish_reason == "length"`, which the
#: runners below turn into a visible `_model` error rather than a silent all-null lead.
#:
#: 4096, not 2048: on Sarvam "reasoning tokens count toward completion tokens", and its docs
#: warn that a low `max_tokens` lets reasoning use the whole budget (docs.sarvam.ai/
#: api-reference-docs/api-guides-tutorials/chat-completion/overview, read 21 Oct 2026). A
#: production call (20 Oct 2026) truncated at 2048 on both its first pass and its re-read.
#: 4096 is the ceiling Sarvam's lowest tier allows, so it is valid on every plan. Because the
#: cap cannot rise further, a Sarvam answer truncated with reasoning on is asked once more with
#: reasoning off (`SarvamExtractor.run`), and a re-read of a truncated call starts there.
EXTRACTION_MAX_TOKENS: Final = 4096


#: The `errors` key `extract_call` files a provider failure under: the model gave no answer
#: at all, as opposed to an answer whose fields failed the schema.
MODEL_FAILURE: Final = "_model"


def model_answered(output: ExtractionOutput) -> bool:
    """Did a model actually read this call? False for `extract_call`'s failure ladder, whose
    `outcome_tag`/`sentiment` are the type's defaults rather than a reading of anything."""
    return MODEL_FAILURE not in output.errors


#: The `_model` value of a reading whose provider refused our key. No call is at fault and no try
#: is spent on one: it is read once the key works (`workers/extraction_reread`).
KEY_REFUSED: Final = "KeyRefused"
#: The same for a provider that is failing whoever asks: down, too busy, or out of our credit.
SERVICE_AWAY: Final = "ServiceAway"


async def _why_unread(exc: Exception, provider: str | None) -> str:
    """The `_model` value of a reading that failed with `exc`."""
    if provider_health.key_refused(exc):
        return KEY_REFUSED
    if (
        provider is not None
        and isinstance(exc, httpx.HTTPError)
        and not chat.refused_this_input(exc)
        and await provider_health.is_failing("extraction", provider)
    ):
        return SERVICE_AWAY
    return type(exc).__name__


class ExtractionTruncatedError(ValueError):
    """The model hit `EXTRACTION_MAX_TOKENS` before finishing its JSON.

    A `ValueError` on purpose: `extract_call`'s ladder already catches `ValueError` and
    turns it into `errors["_model"]`, so a truncated answer becomes a visible model failure
    (the call, lead and metering all survive) instead of a silently empty extraction — the
    exact confusion `EXTRACTION_MAX_TOKENS` exists to end.
    """


class ExtractionUnusableError(ValueError):
    """The model answered, but not with an extraction: no JSON object, or one carrying none
    of the keys every answer has (`_FIXED_PROPERTIES`).

    A `ValueError` for `ExtractionTruncatedError`'s reason. Without it such an answer was
    validated as `{}`: a call that booked a site visit was filed as one where the caller
    gave nothing, with no outcome, and — carrying no `_model` error — was never read again.
    """


#: The per-leg provider budget for the USER-TRIGGERED assist, where somebody is.
#:
#: WHY A SECOND NUMBER AT ALL. `run_assist` runs two legs IN SERIES — Gemini, then the
#: disclosed Sarvam fallback — so its worst case is TWICE the per-leg budget, plus the
#: route's own work (idempotency claim, quota gate, transcript load, `meter_assist`,
#: `write_audit`). At 30s a leg that is ~60s of provider wait behind `location /` on the
#: `api.` vhost, whose `proxy_read_timeout` is 60s: the edge gives up first and the client
#: gets a 504 INSTEAD OF THE FALLBACK'S ANSWER — the single outcome the fallback exists to
#: prevent. It also holds one pooled Postgres connection for the whole duration, because
#: `Depends(db)`'s transaction is open across it (see `crm/assist.py`).
#:
#: WHY THE FIX IS HERE AND NOT IN NGINX. Raising `proxy_read_timeout` was available and is
#: rejected: that directive sits on `location /`, a catch-all over every API route, so
#: buying headroom for one path lengthens how long EVERY slow upstream holds an edge
#: connection on the box that also runs Postgres. A client-side budget costs one route.
#:
#: WHY PER-LEG AND NOT ONE `asyncio.timeout` AROUND BOTH. A single whole-request deadline
#: is the tidier shape and is wrong here: firing mid-Gemini it would abandon the request
#: outright and skip the fallback, handing the user a refusal on the one path that still
#: had a second model available. Two bounded legs are slower in the worst case and are the
#: only arrangement under which the fallback can actually answer.
#:
#: THE NUMBER IS PINNED TO NGINX BY A TEST, NOT BY THIS COMMENT.
#: `tests/assist_deadline_test.py` reads `proxy_read_timeout` out of
#: `infra/nginx/snippets/whyb-proxy.conf` and asserts
#: `2 * ASSIST_TIMEOUT_S + ASSIST_ROUTE_RESERVE_S < proxy` — two numbers in two languages
#: in two files, which a comment cannot keep honest.
ASSIST_TIMEOUT_S: Final = 15.0

#: How many `ASSIST_TIMEOUT_S` budgets one assist may spend on providers IN ALL
#: (`ladder_deadlines`): every request is cut to what is left, so a strict-schema degrade,
#: a repair and the standby cannot add up past it. `tests/assist_deadline_test.py` pins
#: `ASSIST_LADDER_LEGS * ASSIST_TIMEOUT_S + ASSIST_ROUTE_RESERVE_S` under the edge deadline.
ASSIST_LADDER_LEGS: Final = 3

#: A request is not started with less than this left of the assist's budget: it could not
#: finish, and it would still be billed if it did.
MIN_REQUEST_S: Final = 1.0

#: What the route spends OUTSIDE the two provider legs, reserved rather than measured.
#:
#: Not a timeout anybody enforces — it is the headroom the arithmetic above subtracts for
#: the idempotency claim, the quota read, the transcript query, `meter_assist` and the
#: audit write, all of which are local Postgres round trips. Deliberately generous: the
#: cost of over-reserving is a slightly tighter provider budget, and the cost of
#: under-reserving is the 504 this whole seam exists to remove.
ASSIST_ROUTE_RESERVE_S: Final = 10.0

#: Does the FIRST post-call extraction run on the ASSIST provider, Gemini? No, and D-127 G-7
#: says never.
#:
#: A greppable boolean rather than a paragraph, which is this repo's honesty device
#: (`PROVIDER_CREATES_ORDERS`, `ENGINE_REPORTS_TTS_MODEL`, `PROVISIONING_IMPLEMENTED`).
#: It exists because twenty-four `file:line` locations across the doc set stated Gemini's
#: role in prose that bound nothing, so `check_docs_drift` §5 could not see them drift —
#: and they had all drifted. Prose that quotes this name by value is now machine-checked
#: against the tree.
#:
#: Flipping it to True would require raw caller PII to reach a second processor, so it is
#: not a knob: it is a fact about which pass reads `turn.text`.
GEMINI_EXTRACTION_DEFAULT: Final = False


class Extractor(Protocol):
    model_name: str

    async def run(self, spec: ExtractionSchemaSpec, transcript: str) -> dict[str, Any]: ...


def _first_json_object(text: str) -> dict[str, Any]:
    """Models wrap JSON in prose and fences no matter how firmly you ask. Take the
    answer object rather than failing the whole extraction on a stray ```.

    A RECOVERY, and a recovery is strictly weaker than a constraint — which is why both
    model legs carry a constraint TOO (`build_response_schema`) rather than instead.
    Under Structured Outputs the whole text is the object and the first `json.loads`
    returns it; the scan below serves the degrade to `json_object`
    (`_ask_strict_then_plain`).

    The whole text is parsed first because the brace scan cannot see strings: a summary
    holding a "}" closes its object early and the answer is lost. The scan then skips an
    empty or unreadable object and tries the next one, so a `{}` in prose before the answer
    is not taken for it. An inner object is never tried on its own: the scan steps over a
    whole balanced object, and an unbalanced (truncated) one ends it with `{}`."""
    whole = _object_or_empty(text)
    if whole:
        return whole
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if fenced:
        found = _object_or_empty(fenced.group(1))
        if found:
            return found
    start = text.find("{")
    while start != -1:
        end = _balanced_end(text, start)
        if end is None:
            return {}
        found = _object_or_empty(text[start : end + 1])
        if found:
            return found
        start = text.find("{", end + 1)
    return {}


def _balanced_end(text: str, start: int) -> int | None:
    """The index of the brace closing the one at `start`, or None if it never closes."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return i
    return None


#: What `core/storable` takes out, as JSON writes it: an answer without one is stored as parsed.
_UNSTORABLE_ESCAPE: Final = re.compile(r"\\u(?:0000|[dD][89a-fA-F])")


def _object_or_empty(candidate: str) -> dict[str, Any]:
    """`candidate` as an object we can store, or empty. A whole surrogate pair is one ordinary
    character by the time JSON is parsed, so an emoji is kept. `NaN` and `Infinity`, which Python
    reads and jsonb refuses, become null."""
    try:
        parsed = json.loads(candidate, parse_constant=lambda _constant: None)
    except json.JSONDecodeError:
        return {}
    if not isinstance(parsed, dict):
        return {}
    clean = storable(parsed) if _UNSTORABLE_ESCAPE.search(candidate) else parsed
    return cast(dict[str, Any], clean)


#: Which `reasoning_effort` the Sarvam extraction pass sends. Sarvam thinks by default at
#: `low`, bills the thinking as completion tokens, and is switched off with `null`
#: (`off` here); docs.sarvam.ai/api-reference-docs/api-guides-tutorials/chat-completion/
#: overview, read 14 Oct 2026. `low` is the value every pass has run on so far, so it is
#: the explicit default: a change of the vendor's default can no longer move our cost.
#:
#: Whether `off` extracts as well for less money is UNMEASURED. Settle it on the golden
#: set with a Sarvam key, never by guessing:
#:
#:     uv run python -m scripts.eval --client=ci --provider sarvam \
#:         --provider sarvam_reasoning_off --evidence <path>.md
#:
#: and compare `restraint` and `capture_wrong` (both unwaivable), field accuracy and the
#: output tokens per case. Change this value only on that evidence. It is the FIRST ask only:
#: an answer truncated at `EXTRACTION_MAX_TOKENS` is retried with `off` in the same run.
SARVAM_EXTRACTION_REASONING_EFFORT: Final[chat.ReasoningEffort] = "low"


class SarvamExtractor:
    """D-36 default. Sarvam's chat API is OpenAI-compatible.

    It sends the same strict JSON schema as the Gemini leg (`build_response_schema`).
    Sarvam documents `response_format: {"type": "json_schema", ...}` on `/v1` for
    `sarvam-105b` and calls it the recommended mode (docs.sarvam.ai/api-reference-docs/
    api-guides-tutorials/chat-completion/overview, read 14 Oct 2026, VERIFIED-VENDOR-DOCS).
    It is not yet observed on our key, so a 400 degrades to `json_object` exactly as on
    Gemini (`_ask_strict_then_plain`), and the log line says so.
    """

    def __init__(
        self,
        api_key: str,
        model: str = SARVAM_DEFAULT_LLM,
        *,
        timeout_s: float = EXTRACTION_TIMEOUT_S,
        reasoning_effort: chat.ReasoningEffort = SARVAM_EXTRACTION_REASONING_EFFORT,
    ) -> None:
        self._api_key = api_key
        self.model_name = model
        self._reasoning_effort = reasoning_effort
        # INJECTED RATHER THAN READ, and defaulted to the post-call number so every
        # existing caller keeps the behaviour it had. The user-triggered path passes
        # `ASSIST_TIMEOUT_S` because it is one of TWO legs behind an edge deadline; the
        # ARQ path has nobody waiting on an HTTP connection and keeps 30s. A module-level
        # switch read here instead would make the budget depend on who happened to import
        # first, which is the shape of bug that only shows up under load.
        self._timeout_s = timeout_s
        #: What the last `run` cost, in Sarvam's own count, or None if it sent no `usage`
        #: block. Read by the post-call pipeline to record the pass at our cost.
        self.last_usage: TokenUsage | None = None
        #: The `reasoning_effort` of the request whose answer the last `run` used, or None
        #: before one answered. `off` after a truncation retry; metered beside the tokens.
        self.last_reasoning_effort: chat.ReasoningEffort | None = None
        #: When the assist this pass serves must be done by (`ladder_deadlines`); None in
        #: the post-call pipeline, where each request keeps its whole `timeout_s`.
        self.deadline: float | None = None

    def without_reasoning(self) -> SarvamExtractor:
        """This runner asking with reasoning off from the first request: the re-read of a
        call whose stored failure is a truncation, which the default would only repeat."""
        return SarvamExtractor(
            self._api_key, self.model_name, timeout_s=self._timeout_s, reasoning_effort="off"
        )

    @property
    def _leg(self) -> chat.ChatLeg:
        """Sarvam addressed for `workers/chat.py`."""
        return chat.ChatLeg(
            url=SARVAM_CHAT_URL,
            api_key=self._api_key,
            wire_model=self.model_name,
            dialect="sarvam",
        )

    #: This runner can be asked for key moments in the same request (`extract_call`).
    reads_moments: Final = True
    #: This runner can be told the agent's language(s) (`extract_call`).
    reads_languages: Final = True
    #: This runner can be offered the agent's business outcomes (`extract_call`, D-836).
    reads_outcomes: Final = True
    #: This runner can be asked without the `unlisted` object (`extract_call`, D-889).
    reads_unlisted: Final = True
    #: This runner can judge the call against its campaign's goal (`extract_call`).
    reads_goal: Final = True
    #: This runner can be told the business's name and the call's date (`extract_call`).
    reads_setting: Final = True
    #: This runner can also give the text details in English (`extract_call`, D-1221).
    reads_in_english: Final = True

    async def run(
        self,
        spec: ExtractionSchemaSpec,
        transcript: str,
        *,
        moments: MomentsBrief | None = None,
        languages: Sequence[str] = (),
        outcomes: Sequence[BusinessOutcome] = (),
        unlisted: bool = True,
        goal: str | None = None,
        setting: CallSetting | None = None,
        in_english: bool = False,
    ) -> dict[str, Any]:
        # ONE chat client for the whole repository (`workers/chat.py`). The empty-`choices`
        # arm that used to live here — the provider declining to answer, which indexed
        # blindly turns "the model said nothing" into an IndexError that escapes
        # `extract_call`'s ladder and fails the whole post-call job — is now that module's
        # `_message_of`, so both legs and every future one inherit it.
        self.last_usage = None
        self.last_reasoning_effort = None
        prompt = build_extraction_prompt(
            spec,
            transcript,
            moments=moments,
            languages=languages,
            outcomes=outcomes,
            unlisted=unlisted,
            goal=goal,
            business_name=setting.business_name if setting else None,
            called_at=setting.called_at if setting else None,
            agent_name=setting.agent_name if setting else None,
            direction=setting.direction if setting else None,
            steps=setting.steps if setting else None,
            caller_will_call=setting.caller_will_call if setting else False,
            parts_of_day=get_settings().parts_of_day,
            in_english=in_english,
            answer=setting.answer if setting and unlisted else None,
        )
        schema = build_response_schema(
            spec,
            moments=moments is not None,
            outcomes=outcomes,
            unlisted=unlisted,
            goal=goal,
            in_english=in_english,
        )
        schema = with_answer(schema, setting.answer if setting and unlisted else None)

        return await self.answer(prompt, schema)

    async def answer(self, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
        """One request answered as an object, with its usage kept on the runner."""
        outcome = await self._ask(prompt, schema, self._reasoning_effort)
        # Before the truncation check: a truncated answer was still paid for.
        self.last_usage = outcome.usage
        self.last_reasoning_effort = self._reasoning_effort
        if outcome.finish_reason == "length" and self._reasoning_effort != "off":
            # Sarvam bills its reasoning inside `EXTRACTION_MAX_TOKENS`, so a truncation at
            # `low` is usually the reasoning eating the budget, and asking again with the
            # same settings truncates again (23 Oct 2026, three identical re-reads). One
            # immediate retry with reasoning off gives the whole budget to the JSON.
            record_extraction_failure(reason="truncated_reasoning_retry")
            log.warning(
                "extraction_truncated_retry",
                extra={
                    "model": self.model_name,
                    "reasoning_effort": self._reasoning_effort,
                    "retry_reasoning_effort": "off",
                },
            )
            first_usage = outcome.usage
            outcome = await self._ask(prompt, schema, "off")
            self.last_usage = chat.sum_usage((first_usage, outcome.usage))
            self.last_reasoning_effort = "off"
        if outcome.finish_reason == "length":
            raise ExtractionTruncatedError(self.model_name)
        return _first_json_object(outcome.content)

    async def _ask(
        self, prompt: str, schema: dict[str, Any], reasoning_effort: chat.ReasoningEffort
    ) -> chat.ChatOutcome:
        """One answer under Structured Outputs, degrading to `json_object` on a 400."""

        async def ask(response_format: Mapping[str, Any]) -> chat.ChatOutcome:
            return await chat.complete(
                self._leg,
                [{"role": "user", "content": prompt}],
                timeout_s=request_timeout(self._timeout_s, self.deadline),
                temperature=0,
                response_format=response_format,
                max_tokens=EXTRACTION_MAX_TOKENS,
                reasoning_effort=reasoning_effort,
            )

        outcome, degraded = await _ask_strict_then_plain(ask, schema)
        if degraded:
            log.warning(
                "sarvam_json_schema_unsupported",
                extra={
                    "model": self.model_name,
                    "consequence": (
                        "Sarvam refused Structured Outputs, so the extraction ran on "
                        "json_object: valid JSON, but no model-side guarantee that it "
                        "matches the agent's extraction schema."
                    ),
                },
            )
        return outcome


#: How each schema field type is spelled in a strict-mode JSON Schema. A SMALLER set than
#: JSON Schema publishes: strict mode rejects the request outright if the schema uses a keyword it
#: does not support, which is why nothing here reaches for `format`, `minLength` or `pattern`.
#:
#: `date` is `string` and not `format: "date"`. A date field resolves a day the caller named
#: from today only when the prompt carries the call's date, and is null otherwise
#: (`whyb_shared.extraction._date_field_rule`); `coerce_value` turns anything that is not
#: ISO into null. A schema-level date format would force a calendar date out of the model
#: where null is the right answer. Strict mode does not support `format` anyway (Microsoft
#: Learn, "How to use structured outputs", unsupported string keywords, read 29 Nov 2026).
_SCHEMA_TYPES: Final[dict[str, str]] = {
    "text": "string",
    "number": "number",
    "bool": "boolean",
    "enum": "string",
    "date": "string",
}

#: The keys every extraction returns regardless of schema (TRD §7). NOT nullable:
#: these are what `ExtractionOutput` always carries, and a model omitting one is a
#: malformed answer rather than an empty field.
_FIXED_PROPERTIES: Final[dict[str, dict[str, Any]]] = {
    "summary": {"type": "string"},
    "headline": {"type": "string"},
    "next_step_why": {"type": "string", "enum": list(NEXT_STEP_WHY)},
    "next_step": {"type": "string"},
    "next_step_by": {"type": "string", "enum": list(NEXT_STEP_BY)},
    "sentiment": {"type": "string", "enum": ["positive", "neutral", "negative"]},
    "outcome_tag": {"type": "string", "enum": list(OUTCOME_HINTS)},
    # A nullable enum, so a call with no refusal says so and no free text can take its place.
    "refusal_reason": {"type": ["string", "null"], "enum": [*REFUSAL_REASONS, None]},
    "out_of_scope": {"type": "boolean"},
    "callback_requested": {"type": "boolean"},
    # Nullable: a caller who asked for a call later without naming when gave neither, and
    # the platform's default slot then decides (`workers/after_call_callbacks`).
    "requested_callback_date": {"type": ["string", "null"]},
    "requested_callback_time": {"type": ["string", "null"]},
}

#: The label the schema travels under. Strict mode constrains it to `^[a-zA-Z0-9_-]+$`, so it is
#: spelled here rather than derived from a tenant's anything — and it is a LABEL, not an
#: identity: the schema itself differs per agent, so a name that tried to identify one
#: would be a second, wronger version of `extraction_schemas.version`.
RESPONSE_SCHEMA_NAME: Final = "whyb_call_extraction"


def _schema_property(field: ExtractionField) -> dict[str, Any]:
    """One schema field as a strict-mode property. Nullable, always.

    NULLABILITY IS A TYPE UNION HERE, not a `nullable` keyword — that is Vertex's OpenAPI
    dialect and strict mode rejects it. `["string", "null"]` is the JSON Schema spelling
    and it is what makes "the caller never said" expressible at all under a mode that
    requires every property to be present.

    A NULLABLE ENUM CARRIES `null` IN ITS OWN LIST. Omitting it leaves a schema no value
    can satisfy — `enum` restricts to the listed members, so a `null` permitted by the
    type union would be forbidden by the enum one line below it.
    """
    prop: dict[str, Any] = {"type": [_SCHEMA_TYPES[field.type], "null"]}
    if field.type == "enum" and field.enum_values:
        prop["enum"] = [*field.enum_values, None]
    # `description` here is JSON Schema's own property key; the
    # VALUE is our field's optional `reason`. When there is no reason, the property carries
    # no description and the model works from the key/label alone.
    if field.reason:
        prop["description"] = field.reason
    return prop


#: The `moments` list, as `whyb_shared.extraction._moments_section` asks for it. Only
#: in the schema when the request asks for moments; `clean_moment_candidates` still
#: validates each entry, because the schema has no bounds (strict mode keywords, below).
_MOMENTS_PROPERTY: Final[dict[str, Any]] = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "line": {"type": "integer"},
            "kind": {"type": "string", "enum": sorted(MODEL_MOMENT_KINDS)},
            "field": {"type": ["string", "null"]},
            "label": {"type": "string"},
            "importance": {"type": "integer"},
        },
        "required": ["line", "kind", "field", "label", "importance"],
        "additionalProperties": False,
    },
}


def build_response_schema(
    spec: ExtractionSchemaSpec,
    *,
    moments: bool = False,
    outcomes: Sequence[BusinessOutcome] = (),
    unlisted: bool = True,
    goal: str | None = None,
    in_english: bool = False,
) -> dict[str, Any]:
    """The strict JSON Schema that makes valid, schema-shaped JSON a MODEL-SIDE guarantee.

    Both model legs send it: Gemini (`GoogleCompatExtractor`) and Sarvam (`SarvamExtractor`).
    `moments` adds the key-moments list and the `evidence` object (the numbered lines each value
    rests on, `whyb_shared.extraction.grounded`) for a request that numbers the transcript's
    lines; `unlisted=False` leaves out the D-889 `unlisted` object, matching
    `build_extraction_prompt(unlisted=False)`; `in_english` adds the D-1221 object of the text
    details in English, last, after the values it repeats.

    `_first_json_object` stays a belt beside braces: a leg that refuses the strict form is asked
    again for plain `json_object` (`_ask_strict_then_plain`), which promises nothing about the
    shape.

    STRICT MODE'S THREE CONSTRAINTS, AND WHY NONE OF THEM COST US ANYTHING:

    1. **Every property must appear in `required`.** Under Vertex only the five fixed keys
       were required and a client's own field could be ABSENT. That reads like a conflict
       with "ABSENT MEANS NULL" and is not one: strict mode's answer to an optional field
       is a nullable type, so the field is always PRESENT and its value is `null` when the
       caller never said it. Downstream this is not a distinction at all —
       `coerce_value` short-circuits on `raw is None` and `validate_extraction` skips a
       None — so **an extraction schema is expressed exactly as it was before**; only the
       wire spelling of "nothing captured" changed. Crucially it still does NOT force the
       model to produce a value: forcing a client's `callback_number` to be non-null would
       push the model to invent one, and a phone number one digit wrong is the worst
       output this system can produce.
    2. **`additionalProperties: false`.** A chatty model cannot bolt an extra key on. This
       is strictly better than the old behaviour, where `validate_extraction` dropped
       unknown keys AFTER paying for them.
    3. **A reduced keyword set.** No `format`, no `pattern`, no bounds — see `_SCHEMA_TYPES`
       for why that costs this path nothing.

    ORDER IS PROPERTY ORDER, and it is load-bearing rather than cosmetic. Generation is
    left-to-right, so the model must read the transcript for facts before it writes the
    summary that would otherwise anchor them. Vertex needed a separate `propertyOrdering`
    list to say that; here the insertion order of `properties` IS the statement, which
    also DELETES a defect by construction: that parallel list named a colliding key twice
    and a `propertyOrdering` with a duplicate is a malformed object, so one client
    authoring a field called `summary` turned every assist for that tenant into a 400. A
    dict cannot hold a key twice, so the collision now resolves once — the fixed
    definition wins, in the fixed position, because the tenant's key is filtered out
    BEFORE the fixed five are appended rather than overwritten in place.

    ⚠ THE SCHEMA IS INPUT. It is serialised into the request and counted against the input
    token budget — a 30-field schema with descriptions is not free, which is why
    `GoogleCompatExtractor` reads the provider's own `usage` block back rather than counting the
    prompt: `ai_assist_ktok_in` (D-137) has to be what the vendor charged for, and the
    schema is the part of that number nobody would have thought to add up.
    """
    fixed = {**_FIXED_PROPERTIES, **({"moments": _MOMENTS_PROPERTY} if moments else {})}
    if goal:
        # The reason first, then the verdict, then the business outcome that must agree with
        # it: generation follows property order, so each is written after what decides it.
        fixed["goal_reason"] = {"type": "string"}
        # Required and never null: `unclear` is how the model says it cannot tell.
        fixed["goal_reached"] = {"type": "string", "enum": list(GOAL_VERDICTS)}
    if outcomes:
        # A nullable enum of the agent's own keys: "none of these fits" must stay sayable.
        fixed["business_outcome"] = {
            "type": ["string", "null"],
            "enum": [*(o.key for o in outcomes), None],
        }
    choice_keys = [f.key for f in spec.fields if f.type == "enum" and f.key not in fixed]
    if choice_keys and unlisted:
        # One nullable string per choice field: the caller's words when no choice fits
        # (D-889). Strict mode needs every key present, so "nothing unlisted" is all nulls.
        fixed["unlisted"] = {
            "type": "object",
            "properties": {key: {"type": ["string", "null"]} for key in choice_keys},
            "required": choice_keys,
            "additionalProperties": False,
        }
    note_keys = [key for key in noted_keys(spec) if key not in fixed] if in_english else []
    if note_keys:
        fixed["in_english"] = {
            "type": "object",
            "properties": {key: {"type": ["string", "null"]} for key in note_keys},
            "required": note_keys,
            "additionalProperties": False,
        }
    cited = [f.key for f in spec.fields if f.key not in fixed and f.key != "evidence"]
    # The evidence comes FIRST in the answer, before the values it cites: generation follows
    # property order, so the model names the lines and then fills only the keys they state,
    # rather than writing a value and finding lines for it afterwards. The same reasoning
    # puts `goal_reason` before `goal_reached`; Anthropic's hallucination guidance makes the
    # same point for grounding ("extract word-for-word quotes first", platform.claude.com
    # .../reduce-hallucinations, read 29 Nov 2026). Line numbers rather than quotes: a quote
    # per field would spend the `EXTRACTION_MAX_TOKENS` budget Sarvam's reasoning already
    # shares, and `grounded` checks a number exactly where a quote would need fuzzy matching.
    evidence: dict[str, Any] = (
        {
            "evidence": {
                "type": "object",
                "properties": {k: {"type": "array", "items": {"type": "integer"}} for k in cited},
                "required": cited,
                "additionalProperties": False,
            }
        }
        if moments and cited
        else {}
    )
    properties: dict[str, Any] = {
        **evidence,
        **{
            field.key: _schema_property(field)
            for field in spec.fields
            if field.key not in fixed and field.key not in evidence
        },
    }
    properties.update(fixed)
    return {
        "type": "object",
        "properties": properties,
        # Every key, because strict mode demands it — optionality lives in the type.
        "required": list(properties),
        "additionalProperties": False,
    }


async def _ask_strict_then_plain(
    ask: Callable[[Mapping[str, Any]], Awaitable[chat.ChatOutcome]], schema: dict[str, Any]
) -> tuple[chat.ChatOutcome, bool]:
    """Ask under Structured Outputs; on a 400, ask once more for plain `json_object`.

    Returns the outcome and whether it came from the degraded ask. Any other status, and
    a 400 on the retry, raise the ORIGINAL refusal: if the 400 was really something else
    (a content filter, a malformed body) the retry earns the same refusal, and the first
    one is the right diagnosis.

    THE TRIGGER IS ANY 400 rather than a reading of the error body. What a vendor says
    when it refuses `json_schema` is exactly what we have not observed, so a
    discriminator keyed on `error.code` would be a guess about the payload in doubt. A
    400 is refused at request validation: no model time, no tokens, a few milliseconds.

    NOT MEMOISED. A flag remembering "this leg refuses strict" would save one cheap round
    trip and would be process-global state that goes stale the moment the vendor starts
    accepting it, locking the leg into the weaker promise with nothing to notice.
    """
    try:
        return (
            await ask(
                {
                    "type": "json_schema",
                    "json_schema": {"name": RESPONSE_SCHEMA_NAME, "strict": True, "schema": schema},
                }
            ),
            False,
        )
    except httpx.HTTPStatusError as refusal:
        if refusal.response.status_code != 400:
            raise
        try:
            return await ask({"type": "json_object"}), True
        except httpx.HTTPStatusError as retry_refusal:
            raise refusal from retry_refusal


#: `TokenUsage` AND `usage_from_body` NOW LIVE IN `workers/chat.py`, and are re-exported
#: here rather than re-declared. They describe the OpenAI wire format, which three
#: surfaces now read (this one, the script assist, the in-app copilot); a second
#: definition beside this one would be a second answer to "did the provider tell us what
#: this cost", on a question hard rule 7 does not allow two answers to. Existing importers
#: — `crm/assist.py`, `tests/gemini_extraction_test.py` — reach them through this module
#: exactly as before.


class GoogleCompatExtractor:
    """The assist extraction on our Gemini, over its OpenAI-compatible endpoint (D-478).

    It asks under Structured Outputs with a schema built from the agent's own extraction spec
    (`build_response_schema`): that schema IS a client's CRM columns. A 400 on the strict form
    is retried once with plain `json_object` and logged, so a model that refuses it still
    answers, with the weaker promise said out loud.

    WHAT IT IS ALLOWED TO SEE: redacted call data and tenant-authored config (D-127 G-2), never
    the post-call pass's raw transcript (G-7). `run_assist()` is the only caller and enforces
    that; a second check here would be one whose two halves eventually disagree.

    `model` is both the wire model and the ledger name. No temperature is sent on a Gemini 3
    model (`engine.keeps_default_temperature`, D-786)."""

    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        client: httpx.AsyncClient | None = None,
        timeout_s: float = ASSIST_TIMEOUT_S,
    ) -> None:
        # Through the one builder: `check_model_residency` refuses a host spelled anywhere else.
        self._url = f"{google_openai_compat_base_url()}/chat/completions"
        self._api_key = api_key
        self.model_name = model
        # A caller-supplied client is the caller's to close and arrives with its own timeout.
        # It lets a test drive this adapter through httpx's real request plumbing.
        self._client = client
        self._timeout_s = timeout_s
        #: What the LAST `run()` cost, as the provider counted it, never as we counted it.
        #: Mutable state on an adapter is safe here because `run_assist()` builds one per
        #: assist and reads this in the next statement.
        self.last_usage: TokenUsage | None = None
        #: When the assist this pass serves must be done by (`ladder_deadlines`).
        self.deadline: float | None = None

    def _chat_leg(self) -> chat.ChatLeg:
        return chat.ChatLeg(
            url=self._url, api_key=self._api_key, wire_model=self.model_name, dialect="google"
        )

    def _temperature(self) -> float | None:
        return None if keeps_default_temperature(self.model_name) else 0

    def _log_degraded(self) -> None:
        log.warning("google_json_schema_unsupported", extra={"model": self.model_name})

    def _log_refusal(self, status: int) -> None:
        """The status of a refused request, which `extract_call`'s ladder would otherwise
        reduce to the word `HTTPStatusError`. The body is never logged: it can quote the
        request, which is call text (hard rule 6)."""
        log.warning("google_request_refused", extra={"status": status, "model": self.model_name})

    async def _ask(self, prompt: str, response_format: Mapping[str, Any]) -> chat.ChatOutcome:
        """One chat completion. The strict ask and its degraded retry differ only in
        `response_format`."""
        return await chat.complete(
            self._chat_leg(),
            [{"role": "user", "content": prompt}],
            timeout_s=request_timeout(self._timeout_s, self.deadline),
            temperature=self._temperature(),
            response_format=response_format,
            max_tokens=EXTRACTION_MAX_TOKENS,
            client=self._client,
        )

    #: This runner can be told the agent's language(s) (`extract_call`).
    reads_languages: Final = True
    #: This runner can be asked without the `unlisted` object (`extract_call`, D-889).
    reads_unlisted: Final = True

    async def run(
        self,
        spec: ExtractionSchemaSpec,
        transcript: str,
        *,
        languages: Sequence[str] = (),
        unlisted: bool = True,
    ) -> dict[str, Any]:
        prompt = build_extraction_prompt(spec, transcript, languages=languages, unlisted=unlisted)
        try:
            outcome, degraded = await _ask_strict_then_plain(
                lambda response_format: self._ask(prompt, response_format),
                build_response_schema(spec, unlisted=unlisted),
            )
        except httpx.HTTPStatusError as refusal:
            self._log_refusal(refusal.response.status_code)
            raise
        if degraded:
            self._log_degraded()
        self.last_usage = outcome.usage
        if outcome.finish_reason == "length":
            # Truncated at the cap: the JSON is unreliable, so refuse it rather than let
            # `_first_json_object` return a short/empty object that reads as "nothing to
            # extract". Raised AFTER `last_usage` is set so the truncated turn is still
            # metered — we paid for it (hard rule 7).
            raise ExtractionTruncatedError(self.model_name)
        # STILL THE FENCE-STRIPPER AND NOT A BARE `json.loads`. Under strict mode the
        # content is a schema-shaped document and this is a no-op; on the degraded path it
        # is the only thing standing between a fenced answer and an empty extraction. One
        # parse path, correct under both promises.
        return _first_json_object(outcome.content)


def google_extractor(
    model: str, *, timeout_s: float = ASSIST_TIMEOUT_S
) -> GoogleCompatExtractor | None:
    """The Google assist extractor on `model`, or None without the Gemini key."""
    api_key = get_settings().gemini_api_key
    if not api_key:
        return None
    return GoogleCompatExtractor(api_key, model, timeout_s=timeout_s)


@dataclass(frozen=True)
class _Mention:
    """One place the caller names a candidate value, and whether they stood by it.

    `order` is (turn, clause, offset within the clause) — the position of the words in
    the call. It is what turns "the caller's LAST word on it" into a comparison rather
    than a guess, and it is why a mention is a record and not a boolean.
    """

    order: tuple[int, int, int]
    value: str
    asserted: bool


#: Words in a field LABEL that describe the column rather than the thing the caller
#: talks about. "Callback requested" is a column; what a caller says is "callback".
#: Stripping them is what lets the probe be the WHOLE subject ("site visit") instead of
#: its first word ("site") — see `_subject_pattern`.
_LABEL_STATE_WORDS = _Live(lambda: frozenset(_words("offline_extractor._LABEL_STATE_WORDS")))


def _always(value: str) -> Callable[[re.Match[str]], str]:
    """A `value_of` for the fields whose candidate value is fixed by the pattern that
    found it — an enum member, or the single subject of a bool."""
    return lambda _match: value


@lru_cache(maxsize=512)
def _word_pattern(phrase: str) -> re.Pattern[str]:
    """`phrase` as whole words, whitespace-flexible.

    Word boundaries, not substrings: substring matching made the enum value `other`
    match inside "brother" and `caller` match the speaker prefix on every line. `\\b`
    is avoided because enum values legitimately end in punctuation ("5BHK+"), where it
    would flip meaning; the explicit lookarounds do not.
    """
    words = phrase.split()
    joined = r"\s+".join(re.escape(word) for word in words)
    return re.compile(rf"(?<!\w){joined}(?!\w)", re.IGNORECASE)


@lru_cache(maxsize=512)
def _subject_pattern(label: str) -> re.Pattern[str] | None:
    """What a caller has to say for this bool field's SUBJECT to have been mentioned.

    The label is a column name of the shape "<subject> <state>": strip the state words
    and the whole remainder must be spoken. "Site visit" keeps both words, so "mee site
    address cheppandi" — a caller asking where the site is — no longer sets
    `site_visit_interest`; "Callback requested" keeps "callback", so the caller saying
    "callback kavali" still does.

    LIMIT, stated rather than hidden: a client whose label carries subject words the
    caller never speaks ("Site visit kavala") now captures nothing where the old
    first-word probe captured something. That direction is deliberate — a miss is
    `capture_miss` (waivable, a weaker reader), a wrong `true` is `restraint`/
    `capture_wrong` (never waivable, and it sends a sales team to meet nobody).
    """
    words = [w for w in re.findall(r"[\w']+", label.lower()) if w not in _LABEL_STATE_WORDS()]
    if not words:
        # A label that is nothing but state words ("Interested?"). Fall back to its
        # first word rather than probing on the empty string, which would match every
        # turn ever spoken.
        words = re.findall(r"[\w']+", label.lower())[:1]
    if not words:
        return None
    return _word_pattern(" ".join(words))


class OfflineExtractor:
    """Deterministic, no network. Reads what the transcript literally says.

    It is not a stub: it implements the one rule the prompt insists on — never invent
    a value that was not said — so a schema field with no evidence comes back null and
    the pipeline's null-handling is exercised for real in local runs and CI.

    **Every field is decided by one scan** (`_mentions` + `_settled`), whatever its
    type: find each place the caller names a candidate value, drop the ones a negation
    or an enquiry in the same clause disqualifies, and let the caller's LAST word on
    each value decide whether it stands. Four separate defects — a denied enum filed
    anyway, a superseded requirement beating the one the caller settled on, a
    self-corrected name kept in its first version, a topic word read as a consent —
    were four faces of "the first thing that matched wins, and nothing later can
    revoke it". They are fixed once, here, so a fifth field type cannot reintroduce it
    by taking its own shortcut.

    **What this cannot see**, stated because an honest limit beats a claim of
    comprehension, and because the next reader will otherwise assume the scan
    understands more than it does:

    - a negation more than one clause away from what it negates ("3BHK kavali. Antha
      budget ledu andi." does not retract the size, and a bare "kaadu kaadu" clause
      retracts nothing by itself — `_settled`'s last-word rule covers the common
      correction shape instead);
    - irony, sarcasm, and a hypothetical ("2BHK aithe baagundedi");
    - a correction the caller makes in a LATER CALL — every scan here is one
      transcript, and reconciling a lead across calls is the CRM's job, not this one's;
    - a value the caller never speaks in the words the schema uses (Telugu numerals, a
      budget said as "yabhai lakshalu"), which stays a miss, as it was before;
    - the pronoun a correction hangs on: "adi kaadu, rendodi" ("not that one, the
      second") names no value this scan can match.
    """

    model_name = "offline-heuristic"

    # `naa peru` / `my name is` only. The bare `peru` alternative this used to carry
    # matched the AGENT asking "Mee peru cheppandi?" and filed "Cheppandi" as the
    # caller's name — a fabricated CRM row from a question nobody answered.
    _NAME_RE = _LivePattern(
        lambda: (
            r"(?:" + _extend("my name is", "offline_extractor.name_intro") + r")"
            r"\s+([A-Za-z][A-Za-z\s]{1,30}?)"
            r"(?:\s+(?:" + _say("offline_extractor.name_honorifics") + r")\b|[,.]|$)"
        ),
        re.IGNORECASE,
    )

    # "Call me back" as callers say it here, in Latin letters and in Telugu and Devanagari
    # script: the STT writes whichever script it heard, so the Telugu-script request and
    # "call back" are the same request (first-call review F-4: the Telugu one was missed
    # and the call read "resolved"). A STOPGAP list, not comprehension; the model reads
    # meaning.
    @classmethod
    def _callback_words(cls) -> tuple[str, ...]:
        return (
            *_words("offline_extractor.callback.english"),
            *_words("offline_extractor.callback"),
        )

    # Negation triggers, Telugu · Hindi · English, word-bounded. A candidate value named
    # inside a clause that carries one of these is a caller REFUSING or RETRACTING the
    # thing, which is the opposite of the fact we would otherwise record.
    #
    # Word boundaries, not the substring test this list used to carry (which is why it
    # needed the trailing spaces in "no " and "not "): `no` sits inside half the English
    # lexicon and `not` inside "note", and a false negation DISCARDS a fact the caller
    # really stated.
    #
    # The cost of that choice, stated: Telugu also fuses negation into the verb
    # ("konaledu" = did not buy, "raledu" = did not come), and only the standalone forms
    # below are caught. A fused negation reads as an assertion of whatever else is in
    # the clause — which is why the list carries the standalone words a caller uses to
    # REFUSE or RETRACT, the two cases that put a wrong value in a client's CRM.
    _NEGATION_RE = _LivePattern(
        lambda: (
            rf"(?<!\w)(?:{_say('offline_extractor.negation')}|"
            rf"{_say('offline_extractor.negation.english')})(?!\w)"
            # The Telugu PROHIBITIVE is a suffix, not a word: "cheyakandi" (do not do it),
            # "ravaddu" (do not come), "cheyyoddu". Without this, "appointment cancel
            # cheyakandi" reads as a cancellation — the most expensive false positive in
            # the clinic vertical.
            r"|(?<!\w)\w+(?:" + _say("offline_extractor.prohibitive_endings") + r")(?!\w)"
        ),
        re.IGNORECASE,
    )
    # Clause boundaries — NegEx's "termination terms", as punctuation plus the two
    # contrastive conjunctions this product's transcripts actually use.
    # (dashes as escapes: a literal em/en dash in source is a lint-flagged homoglyph)
    _CLAUSE_SPLIT_RE = _LivePattern(
        lambda: (
            "[,;.!?\u2026\u2014\u2013]+|\\s+(?:--|"
            + _say("offline_extractor.but")
            + "|but|however)\\s+"
        ),
        re.IGNORECASE,
    )
    # "Did my booking get cancelled?" is not a cancellation. A caller who rings to ASK
    # about something says its name just as plainly as one who did it, so the word alone
    # cannot separate them — but the ASKING can be recognised, and that is a different
    # question with a real answer. The Telugu verb "to ask" is the `adag-`/`adug-` stem
    # (`adagataniki` = "in order to ask"), `telusuko-` is "to find out", and the English
    # equivalents follow.
    #
    # Deliberately verbs and not question marks: a transcript comes from an STT engine
    # that does not punctuate reliably, so a rule resting on "?" would work on the
    # fixtures and fail on production audio. Deliberately narrow, too — bare "check" is
    # left out because "I want to check in" is not an enquiry, and a false enquiry
    # DISCARDS a fact the caller really did state.
    _ASKING_RE = _LivePattern(
        lambda: (
            r"(?<!\w)(?:"
            + _say("offline_extractor.asking")
            + r"|ask\w*|enquir\w*|inquir\w*|wanted to know)(?!\w)"
        ),
        re.IGNORECASE,
    )
    # Speaker prefixes as the transcript writes them. Anything unprefixed is treated as
    # the caller only when there is no prefixed line at all (a transcript we cannot
    # attribute is not evidence about anybody).
    _CALLER_PREFIXES = ("caller:", "customer:", "user:")
    _AGENT_PREFIXES = ("agent:", "assistant:", "bot:")

    @classmethod
    def _caller_turns(cls, transcript: str) -> list[str]:
        """Only what the CALLER said, with the prefix stripped.

        Every field below describes the caller, and reading the agent's lines as
        evidence about them is how this extractor invented three different kinds of
        fact: a name out of the agent's question, a `true` out of a question the caller
        answered "ledu" to, and an enum out of the word `caller:` itself.
        """
        turns: list[str] = []
        saw_prefix = False
        for line in transcript.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            lowered = stripped.lower()
            if lowered.startswith(cls._AGENT_PREFIXES):
                saw_prefix = True
                continue
            for prefix in cls._CALLER_PREFIXES:
                if lowered.startswith(prefix):
                    saw_prefix = True
                    turns.append(stripped[len(prefix) :].strip())
                    break
            else:
                if not lowered.startswith(cls._AGENT_PREFIXES):
                    turns.append(stripped)
        if saw_prefix:
            return [turn for turn in turns if turn]
        # No speaker labels anywhere: fall back to the whole transcript rather than
        # returning nothing, but that is a transcript we cannot attribute.
        return [line.strip() for line in transcript.splitlines() if line.strip()]

    @classmethod
    def _clauses(cls, turn: str) -> list[str]:
        """One turn split into the units a negation can reach across.

        This is the scope rule, and it is the one place worth departing from the
        established approach. NegEx (Chapman et al. 2001, and ConText after it) scopes a
        trigger over a fixed window — the current version, to the end of the SENTENCE
        unless a termination term ("but", "however") cuts it short — and its documented
        weakness is exactly that: with several candidate values inside one window it
        negates them all. That failure is not hypothetical here. "Manaki 3BHK ne kavali,
        2BHK saripodu" is one sentence holding both the requirement and its rejected
        alternative, and a sentence-wide scope files neither.

        So the scope is the CLAUSE: punctuation and a contrastive conjunction terminate
        it, as in NegEx, but they also START the next scope rather than merely ending
        the trigger's reach. What the departure buys is the clause above — the shape
        Telugu callers state a correction in — and it costs the ability to see a
        negation that sits in a clause of its own ("Iddaru... kaadu kaadu, muggurum"),
        which the last-word-wins rule in `_settled` covers instead.
        """
        return [clause.strip() for clause in cls._CLAUSE_SPLIT_RE.split(turn) if clause.strip()]

    @classmethod
    def _negated(cls, clause: str) -> bool:
        """Does this clause carry a negation trigger?

        Direction-blind, unlike NegEx's pre/post-trigger split, because this product is
        code-mixed: Telugu and Hindi are verb-final and negate AFTER the thing ("site
        visit vaddu", "2BHK saripodu"), English negates before it ("don't send"), and
        one clause here routinely holds both languages. Within a clause this short the
        direction carries no information the clause boundary does not already carry.
        """
        return cls._NEGATION_RE.search(clause) is not None

    @classmethod
    def denies(cls, turn: str) -> bool:
        """Does any clause of this turn refuse or negate? The key-moments check that keeps
        a "yes" off a line that said no (`moments.model_moments(denies=)`)."""
        return any(cls._negated(clause) for clause in cls._clauses(turn))

    @staticmethod
    def _asked_about(clause: str) -> bool:
        """Is this clause the caller ENQUIRING rather than stating?

        Clause-level, like `_negated`: the evidence and its qualifier live in one
        breath. "Naa booking cancel aipoyinda ani adagataniki call chesanu" is one
        clause — the matrix verb "adagataniki chesanu" governs the embedded complement
        inside it — so the word `cancel` never stands alone as a fact.

        It was turn-level until the scan below became the one path every field takes,
        and a turn-wide enquiry frame then swallowed the name in "Naa peru Naresh,
        doctor timings adagataniki chesanu": the caller enquired about the timings and
        STATED their name in the same turn. Both readings cannot be right, and the
        clause is the unit the qualifier actually attaches to.

        LIMIT: an enquiry frame that reaches across a comma into a later clause is not
        seen.
        """
        return OfflineExtractor._ASKING_RE.search(clause) is not None

    @classmethod
    def _mentions(
        cls,
        caller_turns: list[str],
        pattern: re.Pattern[str],
        value_of: Callable[[re.Match[str]], str],
    ) -> list[_Mention]:
        """Every place the caller names a candidate value, in the order they said it.

        The one scan behind every field type. `pattern` says what a mention looks like
        and `value_of` says which value that mention is about — a name, an enum member,
        or the single subject of a bool. Whether the caller MEANT it is decided here and
        only here: an enquiry in the clause means nothing in it was asserted at all, a
        negation in the clause means the value was asserted and then refused.

        The difference matters for `_settled`: an enquiry is not evidence either way, so
        it is skipped rather than recorded as a retraction — asking about a site visit
        neither books one nor cancels the one you agreed to a moment ago.
        """
        found: list[_Mention] = []
        for turn_index, turn in enumerate(caller_turns):
            for clause_index, clause in enumerate(cls._clauses(turn)):
                if cls._asked_about(clause):
                    continue
                asserted = not cls._negated(clause)
                for match in pattern.finditer(clause):
                    found.append(
                        _Mention(
                            order=(turn_index, clause_index, match.start()),
                            value=value_of(match),
                            asserted=asserted,
                        )
                    )
        return found

    @staticmethod
    def _settled(mentions: list[_Mention]) -> str | None:
        """The value the caller left standing, or None if they left none.

        THE property this extractor was missing, in four lines: for each candidate
        value the caller's LAST word on it decides whether it stands, and the field
        takes the last value still standing. Per-VALUE, deliberately — a caller
        rejecting 2BHK has not withdrawn the 3BHK they asked for in the same breath,
        while a caller who says "vaddu" about the one subject a bool field has really
        has withdrawn it.

        Nothing here can invent: with no mentions, or none that survived, the field is
        absent exactly as before.
        """
        latest: dict[str, _Mention] = {}
        for mention in sorted(mentions, key=lambda m: m.order):
            latest[mention.value] = mention
        standing = [m for m in latest.values() if m.asserted]
        return max(standing, key=lambda m: m.order).value if standing else None

    async def run(self, spec: ExtractionSchemaSpec, transcript: str) -> dict[str, Any]:
        caller_turns = self._caller_turns(transcript)
        caller_text = "\n".join(caller_turns)
        lowered = caller_text.lower()
        data: dict[str, Any] = {}

        for field in spec.fields:
            if field.type == "bool":
                probe = _subject_pattern(field.label)
                if probe is None:
                    continue
                # A bool has ONE candidate value, so every mention is about the same
                # thing and the caller's last word on it decides. True only when they
                # said it and left it standing; silence and a refusal both stay null,
                # because this extractor never invents a value that was not said and
                # "false" is a value.
                if self._settled(self._mentions(caller_turns, probe, _always("affirmed"))):
                    data[field.key] = True
                continue
            if field.key == "name" or core_meaning(field.label) == "name":
                # A business field that only means the caller's name ("Caller name") reads
                # the same way as the core one; any other "<thing> name" is not theirs.
                # Each spoken name is its own candidate value, so a caller who corrects
                # themselves ("naa peru Ravi, kaadu kaadu — naa peru Raviteja") is filed
                # under the correction rather than against it.
                name = self._settled(
                    self._mentions(
                        caller_turns, self._NAME_RE.compiled, lambda m: m.group(1).strip().title()
                    )
                )
                if name:
                    data[field.key] = name
                continue
            if field.type == "enum" and field.enum_values:
                value = said_choice(field.enum_values, caller_turns)
                if value:
                    data[field.key] = value

        callback = any(w in lowered for w in self._callback_words())
        return {
            **data,
            # NO SUMMARY, NO HEADLINE. This runner cannot write prose about a call, and the
            # last transcript line it used to put here was read on the call list as the
            # summary (first-call review F-6). Empty is what the screen shows as "no
            # summary"; the engine's own summary, when there is one, takes the place.
            "summary": "",
            "headline": "",
            "next_step": "",
            "sentiment": "negative"
            if any(w in lowered for w in _words("offline_extractor._NEGATIVE"))
            else "neutral",
            # What the words show, read as shallowly as this runner reads everything: a
            # call-back request is `needs_you`, a caller who said nothing never got a
            # conversation, and a caller who spoke and asked for nothing reads as
            # `answered`. The facts outrank all three (`crm/outcomes.derive_outcome`):
            # a booked call back reads as one whatever this says.
            "outcome_tag": (
                "needs_you" if callback else ("answered" if caller_turns else "hung_up_early")
            ),
            "out_of_scope": False,
            "callback_requested": callback,
        }


def said_choice(
    choices: Sequence[str], caller_turns: list[str], *, catch_alls: bool = True
) -> str | None:
    """The listed choice the caller left standing, said in any script or spelling
    (`whyb_shared.said_choice`); None when they named none. `catch_alls=False` leaves
    the "something else" choices out, for asking whether a listed one was said at all."""
    named = [named_choices(turn, choices) for turn in caller_turns]
    return OfflineExtractor._settled(
        [
            mention
            for choice in choices
            if catch_alls or not catch_all(choice)
            for mention in OfflineExtractor._mentions(named, _word_pattern(choice), _always(choice))
        ]
    )


def heard_choices(
    data: dict[str, Any], spec: ExtractionSchemaSpec, raw_unlisted: object, transcript: str
) -> dict[str, str]:
    """The choice fields a reading filed under a catch-all ("Other"), or as an unlisted
    answer, while the caller named one of the listed choices, each with that choice.

    A reader comparing letters files a choice said in the caller's script as "Other" or as
    words no choice fits (1 Dec 2026 call: Android said in Telugu read "Other"). A real
    choice already filed and a field left empty with nothing unlisted are never touched: a
    reading that heard nothing is not overruled into a value. An unlisted answer is judged
    on its own words, since the model said those words were the answer."""
    unlisted = raw_unlisted if isinstance(raw_unlisted, dict) else {}
    # Labelled caller lines only: the agent's "Android or iPhone?" is nobody's answer.
    turns = _caller_lines(transcript)
    fixes: dict[str, str] = {}
    for field in spec.fields:
        if field.type != "enum" or not field.enum_values:
            continue
        value = data.get(field.key)
        words = unlisted.get(field.key)
        if value is None and isinstance(words, str) and words.strip():
            heard = said_choice(field.enum_values, [words], catch_alls=False)
        elif isinstance(value, str) and catch_all(value):
            heard = said_choice(field.enum_values, turns, catch_alls=False)
        else:
            continue
        if heard is not None and heard != value:
            fixes[field.key] = heard
    return fixes


def get_extractor() -> Extractor:
    """The FIRST post-call extraction's runner. Sarvam, or the offline baseline.

    There is no silent failover between providers, because they differ on data residency
    and that is not a runtime decision — the principle this docstring has always stated,
    now with the branch that contradicted it removed.

    THE ASSIST PROVIDER IS NOT REACHABLE FROM HERE (D-127 G-2/G-7). This function used to
    return the assist extractor when that provider's key was configured and a Sarvam key
    was not. The caller is `workers/pipeline.py`, which hands over the RAW transcript
    because a "callback number" field needs the actual digits — so that branch sent raw
    caller PII to a second processor whenever one environment variable was absent.
    `GEMINI_EXTRACTION_DEFAULT is False` is that decision as a fact the tree can be asked
    about; `run_assist()` is where the assist provider serves, over the redacted copy, at
    a user's request.

    THE CONSEQUENCE, STATED RATHER THAN DISCOVERED: a deployment holding only a Gemini
    key extracts with `OfflineExtractor`. That is the intended direction — a
    deterministic reader that files what the transcript literally says is a smaller loss
    than a residency inversion — and it is not a state any environment is in:
    `runtime_config_missing_keys` has required `SARVAM_API_KEY` outside `local` since
    before D-127, so `/healthz/ready` is already red there.
    """
    settings = get_settings()
    if settings.sarvam_api_key:
        return SarvamExtractor(settings.sarvam_api_key)
    return OfflineExtractor()


# --- G-6: one place decides what happens when the assist provider cannot serve ------
#
# PLAN Part 15. Every reason code below is AUTHORED — it names OUR configuration state,
# never a vendor's error string, because these reach an alert, a client's screen and a
# support conversation.

#: Gemini cannot serve on this deployment: no key, no attested price or no data-use record.
#:
#: **IT MEANS "THIS PLATFORM HAS NO ASSISTANT LEG", NEVER "THIS CLIENT HAS NO AI".**
NO_CREDENTIAL_REASON: Final = "no_credential"
#: The platform's Gemini model may not serve the DASHBOARD assist leg, so the standby answered.
#: Supplied BY THE CALLER as part of `TenantModelLeg`, because "may this model serve this leg"
#: is a compliance question owned by `agents/llm_models.client_content_data_use_reason` and this
#: module deliberately holds no provider policy of its own.
TENANT_PROVIDER_UNSUPPORTED_REASON: Final = "tenant_provider_unsupported"
#: The tenant is past its included monthly assist quota and has not accepted the charge
#: (G-5). Supplied BY THE CALLER — see `assist_capability`.
QUOTA_EXHAUSTED_REASON: Final = "quota_exhausted"
#: The provider answered badly, or did not answer. Discovered by trying, so also supplied
#: by the caller after a failed attempt.
PROVIDER_UNAVAILABLE_REASON: Final = "provider_unavailable"
#: Provider names as they appear in a disclosure and in a log line.
SARVAM_PROVIDER: Final = "sarvam"
GOOGLE_PROVIDER: Final = "google"

#: Is a per-tenant assist quota enforced on a path a client can reach? YES, since D-146.
#:
#: This constant spent its whole life False and the paragraph under it moved twice, which
#: is the argument for having minted it. D-137 built the ceiling (`require_ai_assist`),
#: the idempotent writer (`record_ai_assist_usage`), the brake on our own key
#: (`platform_ai_spend`) and the audited acceptance (`POST /v1/billing/ai-quota/extra`);
#: D-142 added this module's two ends of the wire, `run_assist(quota_exhausted=…)` and
#: `AssistResult.usage`. Every piece worked and nothing was enforced, because no route
#: joined them — the state a greppable boolean exists to stop a document describing as
#: "quota enforcement".
#:
#: `crm/resummarise.second_reading` (Pip's `call_summarise_again`, D-821) is the middle.
#: It calls `require_ai_assist` BEFORE the provider is paid, hands the verdict to
#: `run_assist`, and meters `AssistResult.usage` back through `crm/assist.py::meter_assist`
#: — the three lines this comment named as its own closing condition, in that order.
#:
#: What True does NOT claim, because the next reader will ask: an assist whose token count
#: the provider did not return is money spent that no ceiling can see. It is refused a ledger row
#: rather than given a fabricated one, and it fires `ai_assist_unmeterable` so an operator
#: learns the meter stopped. Enforcement is real; it is not omniscient.
ASSIST_QUOTA_ENFORCED: Final = True

#: What each substitution means, in the words the client reads — keyed by **(who answered,
#: why)** rather than by the reason alone.
#:
#: The company behind the standby is not named: D-127 G-6 requires the sentence to say that a
#: DIFFERENT model wrote the answer, and which company that is is D-679's named list, given on
#: request.
#:
#: NO SENTENCE NAMES A CREDENTIAL, A SETTING OR A DEPLOYMENT. These reach a client who has
#: no ops console; the operator's half of the same event goes to the log line in
#: `assist_unavailable` and to the ops console's own reason string. None says the client chose
#: the model either: nobody but us does (D-1411).
_FALLBACK_DISCLOSURE: Final[dict[tuple[str, str], str]] = {
    (SARVAM_PROVIDER, NO_CREDENTIAL_REASON): (
        "This was written by our standby model, not the assistant model, because the "
        "assistant model is not switched on for this account yet."
    ),
    (SARVAM_PROVIDER, QUOTA_EXHAUSTED_REASON): (
        "This was written by our standby model, not the assistant model, because this "
        "month's included assistant usage is used up."
    ),
    (SARVAM_PROVIDER, PROVIDER_UNAVAILABLE_REASON): (
        "This was written by our standby model, not the assistant model, because the "
        "assistant model did not answer."
    ),
    (SARVAM_PROVIDER, TENANT_PROVIDER_UNSUPPORTED_REASON): (
        "This was written by our standby model, not the AI model on your account: that "
        "model runs your phone agents, but it cannot be used for the in-app assistant."
    ),
}


@dataclass(frozen=True, slots=True)
class TenantModelLeg:
    """The Gemini model an assist would run on, and whether the dashboard may run on it.

    `assist_capability` is a pure function of its arguments and one settings read, which is
    what lets one test drive every state without a database. So the leg arrives as a VALUE the
    caller resolved (`agents/assist_leg.google_assist_leg`), never as something this module
    decides: it does not import `agents/llm_models.client_content_data_use_reason`, both because
    that would be a cycle and because a selector that decided provider policy would be a second
    place the policy is stated.

    `blocked_reason` is the OPERATOR's ground when `serves_dashboard` is False: a missing key,
    price or attestation. It reaches a log line and the ops console, never a client.
    """

    #: The model the request names and the ledger records.
    model: str
    #: OUR provider vocabulary for that model's leg (`whyb_shared.engine.LlmProvider`).
    provider: str
    #: May the DASHBOARD assist run on this leg here — the compliance question AND the
    #: engineering one, ANDed by `agents/llm_models.client_content_data_use_reason`.
    serves_dashboard: bool
    #: Why not, for an operator. `None` exactly when `serves_dashboard`.
    blocked_reason: str | None = None


@dataclass(frozen=True, slots=True)
class AssistCapability:
    """What this deployment can actually do about user-triggered AI, as one answer.

    `PaymentCapability`'s shape, for `PaymentCapability`'s reason: a caller must not be
    able to conclude "the assistant works" and then separately assume "so it is the
    preferred model answering". Both facts are one lookup and one object.

    `reason` is non-None exactly when `available` is False. `fallback_reason` is non-None
    exactly when the standby answers, and then `disclosure` is the sentence that MUST travel
    with the answer, in the response and on the screen (G-6): a fallback nobody is told about
    silently changes output quality.
    """

    available: bool
    provider: str | None = None
    reason: str | None = None
    fallback_reason: str | None = None
    #: The OPERATOR's ground for `reason`/`fallback_reason`, when there is one an operator
    #: could act on that a client could not — today, `TenantModelLeg.blocked_reason`.
    #:
    #: **IT IS CARRIED SO IT CAN BE RELOCATED, NOT SO IT CAN BE SHOWN.** The defect this
    #: field is part of fixing was a refusal written for an operator and rendered to a client;
    #: the opposite failure — a refusal made friendly and therefore untraceable — is worse,
    #: because nobody learns the assistant is off. `assist_unavailable` logs this (ids and
    #: authored codes only, hard rule 6) and never puts it in a `ProblemError` a client reads.
    operator_detail: str | None = None

    @property
    def disclosure(self) -> str | None:
        """The sentence to show beside a substituted answer, or None when nothing was
        substituted."""
        if self.fallback_reason is None or self.provider is None:
            return None
        return _FALLBACK_DISCLOSURE.get((self.provider, self.fallback_reason))


def assist_capability(
    *,
    tenant_leg: TenantModelLeg | None = None,
    quota_exhausted: bool = False,
    provider_unavailable: bool = False,
) -> AssistCapability:
    """THE selector (D-127 G-6). Every user-triggered AI surface asks this and nothing
    re-reads settings for itself.

    THE LADDER, and each rung is a decision rather than a check:

    1. **Our Gemini serves it** when `tenant_leg` may serve the dashboard (priced, attested)
       and this deployment holds the key. Nothing was substituted, so nothing is disclosed.
    2. **Sarvam serves it, disclosed**, when Gemini cannot. A fallback is honest here: both are
       instruction-following LLMs over the same redacted text, and the difference is quality,
       not correctness — so the answer stands and the client is told whose it is.
       `OfflineExtractor` is deliberately NOT in this ladder: it is a deterministic reader of
       literal transcript text, and offering its output as "your re-summarised call" would be
       substituting a different KIND of thing while claiming to substitute a model.
    3. **Refuse**, with the reason that stopped everything, when there is no Sarvam key either.
       `assist_unavailable()` turns that into a message with a remediation — one for a client,
       one for an operator, because the two can act on different things.

    There is no second paid provider and no switch that adds one: the legal pages say so
    (D-1410, D-1411), and a Gemini failure mid-question goes to the standby (D-819).

    `tenant_leg`, `quota_exhausted` and `provider_unavailable` are ARGUMENTS rather than
    reads: the first carries a POLICY this module does not own, the second is a per-tenant
    month-to-date sum that `usage_events` owns (`require_ai_assist`), and the third is only
    knowable by having just tried. `tenant_leg=None` means the caller names no Gemini model,
    so only the standby can answer.
    """
    settings = get_settings()

    blocked: str | None = None
    if quota_exhausted:
        # Checked FIRST, and before credentials, because it is the one a user can act on:
        # a client at their ceiling needs the modal (G-5), not "no credential configured".
        blocked = QUOTA_EXHAUSTED_REASON
    elif provider_unavailable:
        blocked = PROVIDER_UNAVAILABLE_REASON

    barred = tenant_leg is not None and not tenant_leg.serves_dashboard
    detail = tenant_leg.blocked_reason if tenant_leg is not None and barred else None

    if blocked is None:
        if (
            tenant_leg is not None
            and tenant_leg.serves_dashboard
            and tenant_leg.provider == GOOGLE_PROVIDER
            and settings.gemini_api_key
        ):
            return AssistCapability(available=True, provider=GOOGLE_PROVIDER)
        # "The model on your account cannot be used here" is only sayable when something else
        # answers. With no standby either, this platform has no assistant at all, and blaming a
        # model would report a platform fact as one about the account.
        blocked = (
            TENANT_PROVIDER_UNSUPPORTED_REASON
            if barred and settings.sarvam_api_key
            else NO_CREDENTIAL_REASON
        )

    if settings.sarvam_api_key:
        return AssistCapability(
            available=True,
            provider=SARVAM_PROVIDER,
            fallback_reason=blocked,
            operator_detail=detail,
        )
    return AssistCapability(available=False, reason=blocked, operator_detail=detail)


#: The refusal's REMEDIATION, keyed by (audience, reason). The client half and the operator
#: half of one event, side by side, so neither can be edited without its counterpart in view.
#:
#: **THE CLIENT HALF NAMES NO ENVIRONMENT VARIABLE, NO SETTING, NO DOCUMENT AND NO
#: DEPLOYMENT**, because a client console has none of those and telling somebody to install
#: `GEMINI_API_KEY` is instructing them to do something they have no power to do. It
#: says what happened in their terms, keeps the support reference visible, and where the
#: honest answer is "your WHYB Voice team has to finish this" it says exactly that.
#:
#: **THE OPERATOR HALF IS THE OLD TEXT, PRESERVED RATHER THAN DELETED.** A refusal that
#: became friendly and untraceable would be a worse defect than the one this table fixes, so
#: the env-var-level specificity still exists and still reaches somebody who can act on it —
#: here for the admin realm, and through `assist_unavailable`'s log line on every refusal.
_ASSIST_REMEDIATION: Final[dict[tuple[str, str], str]] = {
    ("client", QUOTA_EXHAUSTED_REASON): (
        "This month's included AI help is used up. Open AI usage to see if you can add more, "
        "or wait for next month."
    ),
    ("operator", QUOTA_EXHAUSTED_REASON): (
        "This tenant is past its included monthly assist quota and has not accepted the "
        "charge. billing/ai_quota.py owns the ceiling."
    ),
    ("client", PROVIDER_UNAVAILABLE_REASON): (
        "The assistant did not answer just now, and there is no second assistant set up "
        "for your account. Please try again in a few minutes; if it keeps happening, "
        "contact WHYB Voice support and mention the AI assistant."
    ),
    ("operator", PROVIDER_UNAVAILABLE_REASON): (
        "The assistant model did not answer and this deployment has no second model "
        "configured. Install a Sarvam API key to give it a fallback leg."
    ),
    ("client", NO_CREDENTIAL_REASON): (
        "The in-app assistant has not been switched on for your account yet. Your phone "
        "agents are not affected and are running normally. Contact us to switch it on; there "
        "is nothing to change on your side."
    ),
    ("operator", NO_CREDENTIAL_REASON): (
        "No assist model can serve on this deployment. Gemini is the main one: install "
        "GEMINI_API_KEY, attest its price, and record the Google data-use attestation in "
        "Admin > Ops > Dashboard data use. A Sarvam API key is the standby."
    ),
    ("client", TENANT_PROVIDER_UNSUPPORTED_REASON): (
        "The AI model on your account runs your phone agents, but it cannot be used for the "
        "in-app assistant, and no other assistant is set up for your account yet. Your "
        "agents are not affected. Contact us to switch the assistant on; there is nothing to "
        "change on your side."
    ),
    ("operator", TENANT_PROVIDER_UNSUPPORTED_REASON): (
        "Our Gemini model may not serve the dashboard assist leg "
        "(agents/llm_models.client_content_data_use_reason says which ground), and this "
        "deployment has nothing to substitute. Make Gemini serve (GEMINI_API_KEY, its "
        "attested price and the Google data-use attestation in Admin > Ops > Dashboard "
        "data use); a Sarvam API key is the standby."
    ),
}

#: What the person is told went wrong, before the remediation. Split for the same reason:
#: "this deployment" is a word a client has no referent for.
_ASSIST_DETAIL: Final[dict[str, str]] = {
    "client": "The AI assistant is not available right now.",
    "operator": "This deployment cannot run the AI assistant right now.",
}


def assist_unavailable(
    capability: AssistCapability, *, audience: LlmReasonAudience = "client"
) -> ProblemError:
    """The refusal a user meets when nothing can serve. Never a bare 500, never a spinner.

    `remediation` is what SEC-COMP calls the actionable half and what `ProblemNotice`
    renders verbatim on the screen, so it is written for the person who will read it — and
    "the person who will read it" is the whole of what `audience` decides. The vocabulary is
    `agents/llm_models.LlmReasonAudience`, reused rather than re-minted: that module already
    solved this exact problem for the model picker, and a second audience flag spelled
    differently here would be the two-ways-to-do-one-thing defect CLAUDE.md names.

    **THE DEFAULT IS `"client"`, WHICH IS A BEHAVIOUR CHANGE AND IS THE FIX.** Every caller
    of this function today is a client-console surface — the copilot, the re-summarise route,
    the script assist — and every one of them was rendering operator text. `llm_models`
    defaults the other way because ITS callers are mostly the admin realm; the defaults
    differ because the caller populations differ, which is the only honest reason to choose
    one.

    **THE OPERATOR DETAIL IS RELOCATED, NOT DELETED.** Every refusal logs the operator
    sentence and the ground behind it, whichever audience is being answered, so the specific
    remediation an operator needs still reaches somebody who can act on it. Ids and authored
    codes only — no phone number, no transcript text, no extraction payload (hard rule 6),
    and no credential.
    """
    reason = capability.reason or NO_CREDENTIAL_REASON
    operator_remediation = _ASSIST_REMEDIATION[("operator", reason)]
    remediation = _ASSIST_REMEDIATION[(audience, reason)]
    log.warning(
        "assist_unavailable",
        extra={
            "reason": reason,
            "audience": audience,
            # The ground an operator can act on, always, on both audiences. This is the line
            # that keeps a friendlier refusal from becoming an untraceable one.
            "operator_detail": capability.operator_detail,
            "operator_remediation": operator_remediation,
        },
    )
    return ProblemError(
        kind="dependency",
        code=f"assist_{reason}",
        title="AI help is not available",
        detail=_ASSIST_DETAIL[audience],
        remediation=remediation,
    )


@dataclass(frozen=True, slots=True)
class PaidTurn:
    """A paid leg that answered (and was billed) but did not produce what the user got.

    Metered at ITS model under the surface's feature, separately from the answer that
    followed: folding its tokens into a standby answer priced them as the standby's model on
    an append-only ledger. `usage is None` is a 2xx with no usage block, which `meter_assist`
    reports as unmeterable rather than as free.
    """

    usage: TokenUsage | None
    capability: AssistCapability
    model: str


class SpentRefusalError(ProblemError):
    """A refusal raised after a paid leg answered: the refusal the user reads, plus the
    turns that were paid for, so the caller can meter them before re-raising."""

    def __init__(self, refusal: ProblemError, earlier: Sequence[PaidTurn]) -> None:
        super().__init__(
            kind=refusal.kind,
            code=refusal.code,
            title=refusal.title,
            detail=refusal.detail,
            status=refusal.status,
            remediation=refusal.remediation,
            fields=refusal.fields,
            headers=refusal.headers,
            failure_stage=refusal.failure_stage,
        )
        self.earlier: tuple[PaidTurn, ...] = tuple(earlier)


def refused_after_spend(refusal: ProblemError, earlier: Sequence[PaidTurn]) -> ProblemError:
    """`refusal`, carrying `earlier` when anything was paid for."""
    return SpentRefusalError(refusal, earlier) if earlier else refusal


class AssistDeadlineError(ValueError):
    """The assist's time budget ran out before this request could start. A `ValueError` so
    `extract_call` files it as `_model` and `provider_health` does not count it as an
    outage: nothing was asked of the provider."""


#: The clock the assist budgets are measured on; a module attribute so a test can drive it.
_now: Callable[[], float] = time.monotonic


def ladder_deadlines(timeout_s: float) -> tuple[float, float]:
    """When the paid legs must stop and when the standby must stop, for one assist.

    `ASSIST_LADDER_LEGS` request budgets in all: the paid leg (with its schema degrade and
    any repair) gets all but the last, so the standby always has at least one whole budget
    and inherits whatever the paid leg did not use. A fixed per-request budget let a strict
    400, a degrade, a repair and the standby add up past the route's edge deadline, while a
    standby that needed more than its fixed 15 s timed out even when the paid leg had failed
    in a second."""
    start = _now()
    return (
        start + (ASSIST_LADDER_LEGS - 1) * timeout_s,
        start + ASSIST_LADDER_LEGS * timeout_s,
    )


def time_left(deadline: float) -> float:
    """Seconds left before `deadline` on the assist clock (never negative)."""
    return max(0.0, deadline - _now())


def request_timeout(timeout_s: float, deadline: float | None) -> float:
    """`timeout_s`, cut to what is left before `deadline`. Raises `AssistDeadlineError` when
    nothing useful is left."""
    if deadline is None:
        return timeout_s
    left = deadline - _now()
    if left < MIN_REQUEST_S:
        raise AssistDeadlineError("the assist time budget is spent")
    return min(timeout_s, left)


@dataclass(frozen=True, slots=True)
class AssistResult:
    """One user-triggered assist: what came back, who wrote it, and what it cost.

    `usage` is what the leg that WROTE the answer counted (`None` when it sent no usage
    block); `model` is that leg's model for the ledger. `earlier` is every paid leg that answered
    in front of it without producing the answer (a truncated reply), metered separately at its own
    model.
    """

    output: ExtractionOutput
    capability: AssistCapability
    model: str
    usage: TokenUsage | None = None
    earlier: tuple[PaidTurn, ...] = ()


async def run_assist(
    spec: ExtractionSchemaSpec,
    redacted_transcript: str,
    *,
    tenant_leg: TenantModelLeg | None = None,
    quota_exhausted: bool = False,
    languages: Sequence[str] = (),
) -> AssistResult:
    """Run ONE user-triggered assist over REDACTED call text (D-127 G-2, G-6, G-7).

    THE INPUT GUARD IS THE POINT, and it is structural rather than documentary. G-2 says
    this leg never sees raw PII; a parameter named `redacted_transcript` is a promise, and
    a promise is what `pipeline.py:750` broke by accident the last time two nearly
    identical strings sat one line apart. So the text is re-run through `redact()` and
    REFUSED if that pass still finds something — the caller must hand over
    `transcript_turns.text_redacted`, not `text`. This costs one regex sweep per assist
    and removes the whole class.

    IT RUNS ON OUR GEMINI WHERE IT CAN. `tenant_leg` is that model and whether it may serve,
    resolved by the caller (`agents/assist_leg.google_assist_leg`) and handed in.

    THE FALLBACK IS DISCLOSED, NEVER SILENT. Gemini failing mid-flight re-asks the ONE
    selector with `provider_unavailable=True` rather than deciding locally, so a surface
    can never grow its own idea of what a failure means; the answer that comes back
    carries `capability.disclosure`, which the response and the screen must show.

    IT STILL DOES NOT METER OR CHARGE — `billing/ai_quota.py` owns both (D-137) — but it
    is now WIRED to the half that decides. `quota_exhausted` is the verdict of
    `require_ai_assist`, passed IN rather than read here, because the answer needs a
    session and a tenant and this module has neither; without the parameter the ceiling
    D-137 built could not reach the one function that runs an assist, which is a gate
    with no door. What it returns is the other half: `AssistResult.usage` is what
    `record_ai_assist_usage` needs for `tokens_in`/`tokens_out`, in the provider's own count.
    Money stays outside a model adapter; the numbers money is computed from come from it,
    because nowhere else can see them.
    """
    if redact(redacted_transcript).changed:
        # An authored refusal, not an assertion: this is reachable by a caller mistake and
        # a caller mistake deserves a message. Nothing about the text is logged.
        raise ProblemError(
            kind="validation",
            code="assist_input_not_redacted",
            title="This text has not been redacted",
            detail="AI assistance runs on redacted call text only.",
            remediation=(
                "Pass `transcript_turns.text_redacted` (or `calls.summary` after "
                "`crm.service.redacted_summary`), never the raw turn text."
            ),
        )

    capability = assist_capability(tenant_leg=tenant_leg, quota_exhausted=quota_exhausted)
    if not capability.available:
        raise assist_unavailable(capability)

    # A paid turn that did not produce the answer (a truncated reply) was still billed, so it
    # is handed back beside the answer and metered at its own model (`PaidTurn`).
    earlier: list[PaidTurn] = []
    paid_until, standby_until = ladder_deadlines(ASSIST_TIMEOUT_S)
    if capability.provider == GOOGLE_PROVIDER and tenant_leg is not None:
        # `ASSIST_TIMEOUT_S`, NOT `EXTRACTION_TIMEOUT_S`: a browser is waiting behind the
        # edge deadline, and `ladder_deadlines` keeps the whole ladder inside it.
        extractor = google_extractor(tenant_leg.model, timeout_s=ASSIST_TIMEOUT_S)
        if extractor is not None:
            extractor.deadline = paid_until
            output = await extract_call(
                spec, redacted_transcript, extractor=extractor, languages=languages
            )
            failure = output.errors.get(MODEL_FAILURE)
            if failure is None:
                # A schema-invalid FIELD is still an answer (`valid=False`, per-field
                # errors) and belongs to the client to see. Only `_model` — the ladder's
                # code for "the provider did not give us anything" — is a provider event.
                return AssistResult(
                    output=output,
                    capability=capability,
                    usage=extractor.last_usage,
                    model=extractor.model_name,
                )
            # `extract_call` swallows a provider failure into `errors["_model"]` so a
            # post-call pipeline never loses a call over one. Here the user is waiting
            # and the answer is empty, so the same event means something different: ask
            # the ONE selector again, with the fact we now have, rather than deciding
            # locally what an outage means.
            log.warning(
                "assist_provider_failed",
                extra={"model": extractor.model_name, "error": failure},
            )
            if extractor.last_usage is not None:
                earlier.append(PaidTurn(extractor.last_usage, capability, extractor.model_name))
        # `tenant_leg` and `quota_exhausted` are re-stated: a re-ask that silently dropped an
        # input would stop disclosing the substitution the first ask disclosed.
        capability = assist_capability(
            tenant_leg=tenant_leg, quota_exhausted=quota_exhausted, provider_unavailable=True
        )
        if not capability.available:
            raise refused_after_spend(assist_unavailable(capability), earlier)

    settings = get_settings()
    # Reachable only with `sarvam_api_key` set — `assist_capability` returns
    # `provider="sarvam"` on no other condition — but mypy cannot see that through the
    # capability object, and an `assert` here would be a crash where a refusal belongs.
    if not settings.sarvam_api_key:  # pragma: no cover - unreachable via the selector
        raise assist_unavailable(AssistCapability(available=False, reason=NO_CREDENTIAL_REASON))
    # The standby inherits whatever time the paid leg left, and never less than one budget.
    standby = SarvamExtractor(settings.sarvam_api_key, timeout_s=time_left(standby_until))
    standby.deadline = standby_until
    output = await extract_call(spec, redacted_transcript, extractor=standby, languages=languages)
    return AssistResult(
        output=output,
        capability=capability,
        usage=standby.last_usage,
        model=SARVAM_DEFAULT_LLM,
        earlier=tuple(earlier),
    )


def _nothing_was_said(spec: ExtractionSchemaSpec) -> ExtractionOutput:
    """The extraction of a call in which nobody said anything, WITHOUT paying for it.

    A model cannot answer a question about words that do not exist, so the only honest
    answer is the schema's own verdict on an empty object — every required field missing,
    nothing captured, no summary. `validate_extraction(spec, {})` computes exactly that,
    so this row is byte-identical to the one a perfectly behaved model would have
    produced, minus the round trip.

    `outcome_tag` is `hung_up_early`: nobody said anything, so no conversation happened.
    `derive_outcome` still turns a call that never connected into `missed`. `sentiment`
    stays `neutral`, which is what "we cannot tell" has always meant here.

    NOT a `_model` error. `pipeline._settled_extraction` refuses to reuse a row carrying
    one, because that code means "the provider never answered and a retry is the repair" —
    and re-driving this call would ask the same unanswerable question again. There is
    nothing to retry: the transcript is empty and a second look will not fill it.
    """
    outcome = validate_extraction(spec, {})
    return ExtractionOutput(
        data=outcome.data,
        summary="",
        sentiment="neutral",
        outcome_tag="hung_up_early",
        valid=outcome.valid,
        errors=outcome.errors,
        needs_review=outcome.needs_review,
    )


#: A leading speaker label: "agent: ..." is a transcript line, not prose about the call.
_TRANSCRIPT_LINE_RE: Final = re.compile(
    r"^\s*(agent|caller|assistant|customer|user|bot)\s*:", re.IGNORECASE
)


def _prose(value: object, *, limit: int) -> str:
    """A model's free-text answer, trimmed and bounded; "" for anything that is not prose.

    A string opening with a speaker label is a transcript line copied back, the failure
    that put the agent's last words on the call list as a summary (F-6), so it is dropped
    rather than shown as one.
    """
    if not isinstance(value, str):
        return ""
    # A model can fall into writing nothing but spaces or new lines. They say nothing, and what
    # reads the clauses of this text takes 20 s over 2,000 of them.
    lines = (" ".join(line.split()) for line in value.splitlines())
    text = "\n".join(line for line in lines if line)
    if not text or _TRANSCRIPT_LINE_RE.match(text):
        return ""
    return text[:limit]


def _caller_lines(transcript: str) -> list[str]:
    """What the caller said, one entry per `caller:` line, label removed. A transcript with
    no speaker labels gives nothing: words nobody can be credited with are no evidence."""
    speakers = line_speakers(transcript)
    return [
        line.split(":", 1)[1]
        for n, line in enumerate(numbered_lines(transcript), 1)
        if speakers[n] == "caller"
    ]


def _named_moments(raw: object) -> list[Any]:
    """The moments whose kind is a word. A leg that fell back to plain `json_object` may answer
    a list or an object there, which `clean_moment_candidates` cannot look up: that raises, and
    outside the model-error guard, so one odd moment would cost the call its whole reading."""
    rows = raw if isinstance(raw, list) else []
    return [row for row in rows if isinstance(row, dict) and isinstance(row.get("kind"), str)]


def _said_yes(value: object) -> bool:
    """A yes-or-no answer. On the `json_object` fallback nothing holds the model to a JSON
    boolean, and `bool("false")` is a call back the caller never asked for."""
    return value is True or (isinstance(value, str) and value.strip().lower() in ("true", "yes"))


def _provider_of(runner: Extractor) -> str | None:
    """Which provider a runner calls, for `provider_health`; None for one that calls none.

    The module names are read at call time and may be a stand-in constructor rather than
    the class, so only a name that is still a class is asked; `isinstance` against a function
    raises."""
    for kind, provider in (
        (SarvamExtractor, SARVAM_PROVIDER),
        (GoogleCompatExtractor, GOOGLE_PROVIDER),
    ):
        if isinstance(kind, type) and isinstance(runner, kind):
            return provider
    return None


async def _run(
    runner: Extractor,
    spec: ExtractionSchemaSpec,
    transcript: str,
    moments: MomentsBrief | None,
    languages: Sequence[str],
    outcomes: Sequence[BusinessOutcome] = (),
    unlisted: bool = True,
    goal: str | None = None,
    setting: CallSetting | None = None,
    in_english: bool = False,
) -> dict[str, Any]:
    """One `run`, with the key-moments brief, the agent's languages, its business outcomes
    and the campaign's goal when the runner reads them, and without the `unlisted` ask when
    told so.

    Each is handed only to a runner that declares it (`reads_moments`, `reads_languages`,
    `reads_outcomes`, `reads_goal`): the offline baseline has no model to ask, and the `Extractor`
    protocol stays two arguments for every test double and harness that implements it.
    """
    context: dict[str, Any] = {}
    if moments is not None and getattr(runner, "reads_moments", False):
        context["moments"] = moments
    if languages and getattr(runner, "reads_languages", False):
        context["languages"] = tuple(languages)
    if outcomes and getattr(runner, "reads_outcomes", False):
        context["outcomes"] = tuple(outcomes)
    if goal and getattr(runner, "reads_goal", False):
        context["goal"] = goal
    if not unlisted and getattr(runner, "reads_unlisted", False):
        context["unlisted"] = False
    if setting is not None and getattr(runner, "reads_setting", False):
        context["setting"] = setting
    if in_english and getattr(runner, "reads_in_english", False):
        context["in_english"] = True
    if context:
        return await cast(_ReadsContext, runner).run(spec, transcript, **context)
    return await runner.run(spec, transcript)


class _ReadsContext(Protocol):
    async def run(
        self,
        spec: ExtractionSchemaSpec,
        transcript: str,
        *,
        moments: MomentsBrief | None = None,
        languages: Sequence[str] = (),
        outcomes: Sequence[BusinessOutcome] = (),
        unlisted: bool = True,
        goal: str | None = None,
        setting: CallSetting | None = None,
        in_english: bool = False,
    ) -> dict[str, Any]: ...


@dataclass(frozen=True, slots=True)
class CallSetting:
    """Facts about the call the reading needs and the transcript does not carry: the
    business's and its agent's own spellings of their names, when the call happened, and
    whether the business placed it (`outbound`) or the person rang in."""

    business_name: str | None = None
    called_at: datetime | None = None
    agent_name: str | None = None
    direction: str | None = None
    #: Where the call got to against its script's steps (`workers/step_truth.prompt_note`).
    steps: str | None = None
    #: The caller's own words say they will ring us (`after_call_callbacks.caller_will_call`).
    caller_will_call: bool = False
    #: The campaign whose person is asked for their answer (D-1413); an extra on the reading, as
    #: `unlisted` is, so a reading that fails with it is asked once more without it.
    answer: AnswerBrief | None = None


#: What `extract_call` files as a model failure rather than letting it fail the call.
_MODEL_ERRORS: Final = (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError)


def _is_answer(raw: dict[str, Any]) -> bool:
    """Does this object answer the extraction? Every answer carries the fixed keys; an object
    with none of them is a fragment of something else."""
    return any(key in raw for key in _FIXED_PROPERTIES)


def _asks_unlisted(spec: ExtractionSchemaSpec) -> bool:
    return any(field.type == "enum" for field in spec.fields)


class _Metered(Protocol):
    last_usage: TokenUsage | None


def _add_usage(runner: Extractor, earlier: TokenUsage | None) -> None:
    """Fold an earlier ask's usage into the runner's last one, so the pass is metered whole.
    A request that failed before answering left no usage and adds nothing."""
    if earlier is None or not hasattr(runner, "last_usage"):
        return
    metered = cast(_Metered, runner)
    later = metered.last_usage
    metered.last_usage = earlier if later is None else chat.sum_usage((earlier, later))


def _chosen_key(raw: object, outcomes: Sequence[BusinessOutcome]) -> str | None:
    """The key of the business outcome the model named, if it offered that one."""
    chosen = match_outcome(raw, outcomes)
    return chosen.key if chosen else None


#: A caller who answered this many of the agent's questions told it something.
ANSWERS_THAT_TELL: Final = 2


def _said_by_them(
    spec: ExtractionSchemaSpec,
    raw: dict[str, Any],
    transcript: str,
    model: str,
    moments: MomentsBrief | None,
) -> ValidationOutcome:
    """The details of a reading that fit their fields and rest on what the caller said."""
    outcome = validate_extraction(spec, raw)
    evidence = raw.get("evidence")
    if moments is None or not isinstance(evidence, dict):
        return outcome
    speakers = line_speakers(transcript)
    kept, gone = grounded(spec, outcome.data, evidence, speakers, answered_lines(transcript))
    if mixed := answers_another(spec, kept, evidence, transcript):
        log.info("extraction_detail_of_another", extra={"model": model, "dropped": len(mixed)})
        kept = {key: value for key, value in kept.items() if key not in mixed}
        outcome = outcome.model_copy(update={"data": kept})
    if not gone:
        return outcome
    log.info(
        "extraction_value_without_evidence",
        extra={
            "model": model,
            "dropped": len(gone),
            "kept": len(kept),
            # Which it was: no line named, or only lines that cannot hold it.
            "named_no_line": sum(not evidence.get(key) for key in gone),
        },
    )
    review = {k: v for k, v in outcome.needs_review.items() if k not in gone}
    return outcome.model_copy(update={"data": kept, "needs_review": review})


@dataclass(frozen=True, slots=True)
class _Told:
    data: dict[str, Any]
    unlisted: dict[str, str]
    in_english: dict[str, str]
    needs_review: dict[str, str]


class _DetailsReader(Extractor, Protocol):
    last_usage: TokenUsage | None

    async def answer(self, prompt: str, schema: dict[str, Any]) -> dict[str, Any]: ...


def reads_details(runner: Extractor) -> TypeGuard[_DetailsReader]:
    """Whether the runner can be asked one request of ours (`SarvamExtractor.answer`)."""
    return callable(getattr(runner, "answer", None))


def _own_details(spec: ExtractionSchemaSpec) -> set[str]:
    """The details this business asks its callers for, beside the ones every call may carry."""
    return {field.key for field in business_only(spec.fields)}


async def _told_alone(
    spec: ExtractionSchemaSpec,
    transcript: str,
    runner: _DetailsReader,
    setting: CallSetting | None,
    languages: Sequence[str],
    in_english: bool,
) -> _Told | None:
    """The details asked for on their own (`told_details`), held to the checks the first reading
    is; None when no answer came. Both readings are metered as the one pass."""
    first_usage = runner.last_usage
    prompt = details_prompt(
        spec,
        transcript,
        languages=languages,
        called_at=setting.called_at if setting is not None else None,
        outbound=setting is not None and setting.direction == "outbound",
        in_english=in_english,
    )
    try:
        raw = await runner.answer(prompt, details_schema(spec, in_english=in_english))
        found = once_each(told(raw), _own_details(spec))
    except _MODEL_ERRORS as exc:
        log.warning("extraction_details_not_read_again", extra={"error": type(exc).__name__})
        return None
    finally:
        _add_usage(runner, first_usage)
    outcome = _said_by_them(
        spec,
        {**found.values, "evidence": found.evidence},
        transcript,
        runner.model_name,
        MomentsBrief(),
    )
    choices = {f.key for f in spec.fields if f.type == "enum"} & outcome.errors.keys()
    words = {key: found.values[key] for key in choices}
    return _Told(
        data=outcome.data,
        unlisted=clean_unlisted(spec, words, outcome.data)
        | several_numbers(spec, found.values, outcome.errors),
        in_english=clean_in_english(spec, found.in_english),
        needs_review=outcome.needs_review,
    )


async def extract_call(
    spec: ExtractionSchemaSpec,
    transcript: str,
    *,
    extractor: Extractor | None = None,
    moments: MomentsBrief | None = None,
    languages: Sequence[str] = (),
    outcomes: Sequence[BusinessOutcome] = (),
    retry_without_unlisted: bool = False,
    goal: str | None = None,
    setting: CallSetting | None = None,
    in_english: bool = False,
) -> ExtractionOutput:
    """Run one extraction pass and validate it against the schema.

    `languages` is the agent's language(s), primary first, as `agents.language_primary`
    and `languages_extra` spell them; empty means the prompt's default. `outcomes` is the
    agent's business outcomes (D-836); the answer's `business_outcome` is one of their keys
    or None. `goal` is the campaign's goal for a call a campaign placed; the answer's
    `goal_reached` is a verdict only when the runner was asked it (`reads_goal`).

    `in_english` asks for the text details in English as well (D-1221): `data` stays in the
    caller's own words and `in_english` holds the other copy.

    `retry_without_unlisted` is the post-call pass's: a reading that fails with the D-889
    `unlisted` ask or the `in_english` one is asked once more without them. The dashboard
    assist leaves it off, because its ladder already falls to a standby inside an edge
    deadline.

    A model failure does NOT fail the call: an extraction row still lands with
    `valid=False` and the error, so the call, the lead and the metering all survive an
    LLM outage. Losing the structured fields is recoverable; losing the call is not.

    **A TRANSCRIPT WITH NO WORDS IN IT NEVER REACHES A PROVIDER.** Voicemail, an
    immediate hangup, a ring the vendor still reports `completed`, a caller who says
    nothing — all of them arrive here as an empty string, and every one of them used to
    buy a chargeable round trip (the Sarvam chat leg is priced per token,
    `billing/rates.SARVAM_LLM_INR_PER_MTOK`) to ask a model what was said in a silence.
    On an outbound campaign, answering machines are not the rare case. The guard is HERE
    rather than in the pipeline because `run_assist` reaches this same function and would
    otherwise keep its own copy of the rule — one door, per CLAUDE.md.

    Whitespace-only counts as empty: `pipeline._persist_transcript` builds this string
    from turns, so a reading in which every turn's `text` came back blank is a silence
    spelled with newlines.
    """
    if not transcript.strip():
        return _nothing_was_said(spec)
    runner = extractor or get_extractor()
    provider = _provider_of(runner)

    async def read(*, unlisted: bool) -> dict[str, Any]:
        both = in_english and unlisted
        if provider is None:
            return await _run(
                runner,
                spec,
                transcript,
                moments,
                languages,
                outcomes,
                unlisted,
                goal,
                setting,
                both,
            )
        # The provider-health hook sits HERE, around the whole `run`, and not around each
        # HTTP request: a strict-schema 400 → `json_object` degrade is two requests and one answer,
        # and only the answer says whether the leg works.
        async with provider_health.watch("extraction", provider, model=runner.model_name):
            raw = await _run(
                runner,
                spec,
                transcript,
                moments,
                languages,
                outcomes,
                unlisted,
                goal,
                setting,
                both,
            )
            if not _is_answer(raw):
                raise ExtractionUnusableError(runner.model_name)
            return raw

    try:
        try:
            raw = await read(unlisted=True)
        except _MODEL_ERRORS as exc:
            if not (
                retry_without_unlisted
                and (_asks_unlisted(spec) or in_english or (setting and setting.answer))
                and getattr(runner, "reads_unlisted", False)
            ):
                raise
            # The `unlisted` (D-889) and `in_english` (D-1221) asks are extras on the reading,
            # so a reading that fails with them is asked once more without them: the request
            # every call was read with before them. Both asks are metered as the one pass.
            log.warning(
                "extraction_retry_without_unlisted",
                extra={
                    "model": runner.model_name,
                    "provider": provider,
                    "error": type(exc).__name__,
                },
            )
            first_usage = getattr(runner, "last_usage", None)
            try:
                raw = await read(unlisted=False)
            finally:
                _add_usage(runner, first_usage)
    except _MODEL_ERRORS as exc:
        # IndexError/TypeError belong here with the rest: a provider response whose
        # shape we did not expect is a MODEL failure, and this ladder exists so a model
        # failure costs the structured fields and never the call, the lead or the
        # metering (which all happen after this returns).
        record_extraction_failure(reason=type(exc).__name__)
        log.warning(
            "extraction_failed",
            extra={
                "model": runner.model_name,
                "provider": provider,
                **provider_health.failure_fields(exc),
            },
        )
        why = await _why_unread(exc, provider)
        return ExtractionOutput(valid=False, errors={MODEL_FAILURE: why})

    outcome = _said_by_them(spec, raw, transcript, runner.model_name, moments)
    unlisted = clean_unlisted(spec, raw.get("unlisted"), outcome.data)
    unlisted |= several_numbers(spec, raw, outcome.errors)
    english = clean_in_english(spec, raw.get("in_english")) if in_english else {}
    if (
        moments is not None
        and reads_details(runner)
        and (unsaid := _own_details(spec) - outcome.data.keys() - unlisted.keys())
        and len(answered_lines(transcript)) >= ANSWERS_THAT_TELL
    ):
        again = await _told_alone(spec, transcript, runner, setting, languages, in_english)
        if again is not None:
            log.info(
                "extraction_details_read_again",
                extra={
                    "model": runner.model_name,
                    "missing": len(unsaid),
                    "found": len(again.data),
                    "found_as_words": len(again.unlisted),
                },
            )
            # What the first reading proved stands; the second only adds.
            english |= {k: v for k, v in again.in_english.items() if k not in outcome.data}
            unlisted = {k: v for k, v in again.unlisted.items() if k not in outcome.data} | unlisted
            data = {k: v for k, v in again.data.items() if k not in unlisted} | outcome.data
            outcome = outcome.model_copy(
                update={
                    "data": data,
                    "errors": {k: v for k, v in outcome.errors.items() if k not in data},
                    "needs_review": again.needs_review | outcome.needs_review,
                }
            )
    if outcome.errors:
        record_extraction_failure(reason="schema_validation")
    heard = heard_choices(outcome.data, spec, raw.get("unlisted"), transcript)
    if heard:
        log.info(
            "extraction_choice_heard",
            extra={"model": runner.model_name, "fields": sorted(heard)},
        )
        outcome = outcome.model_copy(update={"data": outcome.data | heard})
    unheard = unheard_numbers(outcome.data, spec, caller_lines=_caller_lines(transcript))
    if unheard:
        log.info(
            "extraction_number_not_heard",
            extra={"model": runner.model_name, "fields": sorted(unheard)},
        )
        flagged = dict.fromkeys(unheard, PHONE_UNHEARD_REVIEW)
        outcome = outcome.model_copy(update={"needs_review": outcome.needs_review | flagged})

    sentiment = raw.get("sentiment")
    out_of_scope = _said_yes(raw.get("out_of_scope"))
    callback_requested = _said_yes(raw.get("callback_requested"))
    outcome_tag = hint_of(raw.get("outcome_tag"))
    refusal_reason = refusal_reason_of(raw.get("refusal_reason"))
    asked_goal = bool(goal) and getattr(runner, "reads_goal", False)
    goal_reached, goal_reason = consistent_goal(
        goal_verdict(raw.get("goal_reached")) if asked_goal else None,
        _prose(raw.get("goal_reason"), limit=GOAL_REASON_MAX) if asked_goal else "",
        refusal=refusal_reason,
        outcome=outcome_tag,
    )
    called_at = setting.called_at if setting is not None else None

    def by_date(note: str) -> str:
        return dated(note, called_at=called_at) if called_at is not None else note

    next_step, next_step_by = settled_next_step(
        by_date(_prose(raw.get("next_step"), limit=300)),
        next_step_owner(raw.get("next_step_by")),
        raw.get("next_step_why"),
        callback_requested=callback_requested,
        out_of_scope=out_of_scope,
    )
    return ExtractionOutput(
        data=outcome.data,
        summary=by_date(_prose(raw.get("summary"), limit=2000)),
        headline=clip_headline(by_date(_prose(raw.get("headline"), limit=400))),
        next_step=next_step,
        next_step_by=next_step_by,
        sentiment=sentiment if sentiment in ("positive", "neutral", "negative") else "neutral",
        # Unknown is None, never a verdict (first-call review F-4).
        outcome_tag=outcome_tag,
        refusal_reason=refusal_reason,
        business_outcome=_chosen_key(raw.get("business_outcome"), outcomes),
        goal_reached=goal_reached,
        goal_reason=by_date(goal_reason),
        out_of_scope=out_of_scope,
        callback_requested=callback_requested,
        requested_callback_date=callback_day(
            raw.get("requested_callback_date"),
            called_at=setting.called_at if setting is not None else None,
        ),
        requested_callback_time=callback_clock(raw.get("requested_callback_time")),
        valid=outcome.valid,
        errors=outcome.errors,
        needs_review=outcome.needs_review,
        moments=(
            clean_moment_candidates(
                _named_moments(raw.get("moments")), spec, withheld=moments.withheld_kinds
            )
            if moments is not None
            else []
        ),
        unlisted=unlisted,
        in_english=english,
        campaign_answer=(
            read_answer(
                raw.get(ANSWER_KEY),
                setting.answer,
                speakers=line_speakers(transcript),
                called_at=setting.called_at,
            )
            if setting is not None and setting.answer is not None
            else None
        ),
    )


__all__ = [
    "ASSIST_LADDER_LEGS",
    "ASSIST_QUOTA_ENFORCED",
    "GEMINI_EXTRACTION_DEFAULT",
    "GOOGLE_PROVIDER",
    "KEY_REFUSED",
    "MODEL_FAILURE",
    "NO_CREDENTIAL_REASON",
    "PROVIDER_UNAVAILABLE_REASON",
    "QUOTA_EXHAUSTED_REASON",
    "RESPONSE_SCHEMA_NAME",
    "SARVAM_PROVIDER",
    "SERVICE_AWAY",
    "TENANT_PROVIDER_UNSUPPORTED_REASON",
    "AssistCapability",
    "AssistDeadlineError",
    "AssistResult",
    "CallSetting",
    "Extractor",
    "GoogleCompatExtractor",
    "OfflineExtractor",
    "PaidTurn",
    "SarvamExtractor",
    "SpentRefusalError",
    "TenantModelLeg",
    "TokenUsage",
    "assist_capability",
    "assist_unavailable",
    "build_response_schema",
    "extract_call",
    "get_extractor",
    "google_extractor",
    "heard_choices",
    "ladder_deadlines",
    "model_answered",
    "refused_after_spend",
    "request_timeout",
    "run_assist",
    "said_choice",
    "time_left",
    "usage_from_body",
]
