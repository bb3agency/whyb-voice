"""WHEN EACH MODEL THIS PRODUCT MAY RUN STOPS ANSWERING.

A rented model has a retirement date whether or not this repository writes one down, and the
only difference is whether the build finds out or a caller does, mid-call, with a refused
request and nobody watching. That is why this is a build gate
(`scripts/check_model_lifecycle.py`) and not a dashboard tile.

**THE DATES ARE VENDOR CLAIMS AND THEY MOVE.** Every entry therefore carries its SOURCE and the
DATE IT WAS READ, and says whether it was read from the vendor's own publication or inferred.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Final, Literal

from whyb_shared.engine import BOLNA_DOCS_COPY, Evidence, LlmProvider

#: How long before a retirement date the build starts warning: **120 days**.
#:
#: Long enough to move: a new model needs an attested price, and the prompts and the calls it
#: answers need trying before it takes them.
WARN_LEAD: Final = timedelta(days=120)

#: The three things a `retires_on` can mean. Closed, so a fourth reading has to be added to
#: the type before it can be filed — the `EngineName`/`LlmProvider` doctrine (D-103), applied
#: to the field hard rule 11 was written about.
RetirementStance = Literal["dated", "none-announced", "unread"]

#: THE VOICE PROVIDERS THIS PRODUCT RUNS TTS ON. Defined HERE rather than in
#: `apps/api/agents/voices.py` because this registry must name a provider without importing
#: the app (the direction `LlmProvider` already takes for the LLM legs);
#: `voices.VoiceProvider` is this type, not a second spelling of it.
#:
#: ⚠ **A PROVIDER IS NOT A VOICE TIER.** A tier is a PRICE (`billing/rates.VoiceTier`, its
#: label, its cost floor and the two rates frozen on every credit lot); a provider is who
#: synthesises. `voices.voice_tier()` maps the first to the second, and the two sets share
#: no member (D-618).
#:
#: ⚠ **SARVAM'S ABSENCE FROM THIS LINE IS NOT SARVAM LEAVING THE PRODUCT.** This Literal
#: names TEXT-TO-SPEECH providers only. Sarvam is still the STT vendor on every call —
#: `whyb_shared.engine.SARVAM_STT_PROVIDER`, `saaras`, `SARVAM_API_KEY` and the `stt`
#: half of `languages.VERIFIED_VENDOR_LEGS` — and still a sub-processor. Reading this line
#: as "Sarvam is out" deletes the transcription vendor.
TtsProvider = Literal["cartesia"]


@dataclass(frozen=True, slots=True)
class ModelLifecycle:
    """One catalogue model's dated vendor facts."""

    model: str
    #: Which leg runs it — the same answer `whyb_shared.engine.LLM_MODELS` gives, held
    #: here as well because `check_model_lifecycle` compares the two and a registry that took
    #: the provider from the thing it is checking would be asking the code whether it agrees
    #: with itself.
    provider: LlmProvider
    version: str
    #: When the vendor turns it off — or `None` when NOBODY HERE HAS READ A DATE.
    #:
    #: An undated model may not be selectable (`check_model_lifecycle.refusals`) unless somebody
    #: read that none is announced, so the gap cannot reach a call.
    retires_on: date | None
    #: **WHICH OF THE THREE THINGS A MISSING DATE MEANS.** `retires_on: date | None` cannot
    #: say, and the day it could not say was expensive: hard rule 11 exists because a
    #: REPORTED `2026-10-16` sat in this file, was repeated downstream as fact into an
    #: evidence document and a lane brief, and was simply WRONG — Google announces no
    #: shutdown for the GA `gemini-2.5-flash` at all, and that date belonged to a dated
    #: PREVIEW snapshot nobody here ships. A `None` and a wrong date are both silent; a
    #: stance is not.
    #:
    #: * `"dated"` — the vendor publishes a shutdown date and it is in `retires_on`.
    #: * `"none-announced"` — somebody READ the vendor's own deprecation page and it lists
    #:   this identifier with no shutdown date. This is a READING, and the strongest state a
    #:   model can be in; it is NOT the absence of one.
    #: * `"unread"` — nobody here has opened that page for this identifier. The honest state
    #:   on a leg whose deprecation host every egress path refuses, and the ONE state that
    #:   forbids `selectable` (`check_model_lifecycle.refusals`).
    #:
    #: **`"none-announced"` IS THE FIELD'S WHOLE REASON TO EXIST AND IT IS THE ONE THAT CAN
    #: BE ABUSED**, so the check is stated against it in both directions: it may not carry a
    #: `retires_on` (one of the two is stale), and — since a claim that a vendor announced
    #: nothing is a claim about the outside world — its `retirement` Evidence must name the
    #: page and the date it was read. An unverifiable "none announced" is a guess wearing the
    #: shape of a reading, which is exactly what hard rule 11 forbids.
    retirement_stance: RetirementStance
    #: The vendor's own word: GA · Legacy · Deprecated · Retired · or "unread".
    stage: str
    #: What the vendor names as the migration target, or None when there is none published.
    replacement: str | None
    retirement: Evidence
    availability: Evidence
    #: A vendor limit on WHO may call a model that is not retired, in one sentence with its
    #: source, or None when none is published. Separate from the stance because Google's
    #: 2.5 limit (prior users only, D-786) is neither a shutdown nor its absence: an old
    #: project keeps working and a new one gets 404.
    access_restriction: str | None = None

    def __post_init__(self) -> None:
        """The stance and the date have to agree, and neither can be inferred from the other.

        Written as an invariant on the RECORD rather than as a rule in `check_model_lifecycle`
        because it is a property of the entry, not of a run: a row that says `"dated"` with no
        date is incoherent in a test fixture and in a REPL exactly as it is in CI, and a
        guard that owned this would let a hand-built entry into a unit test that could never
        exist in the tree.
        """
        if (self.retires_on is not None) != (self.retirement_stance == "dated"):
            raise ValueError(
                f"{self.model!r} files retirement_stance {self.retirement_stance!r} with "
                f"retires_on={self.retires_on!r}. 'dated' means the date is here and the "
                "other two stances mean it is not — a stance that disagrees with its own "
                "date is the ambiguity this field was added to end (hard rule 11)."
            )
        if self.retirement_stance == "none-announced" and not self.retirement.verified:
            raise ValueError(
                f"{self.model!r} claims the vendor announced no retirement, on evidence "
                f"nobody verified ({self.retirement.source}). 'no shutdown date is published'"
                " is a claim about the outside world and needs a page somebody opened; "
                "without one the honest stance is 'unread'."
            )

    def days_left(self, today: date) -> int | None:
        """Days until the vendor turns it off, or `None` when no date has been read.

        `None` RATHER THAN A SENTINEL INT, because every caller has to branch anyway and a
        large positive number would read as "safe for years" in exactly the reports this
        module exists to make honest.
        """
        return None if self.retires_on is None else (self.retires_on - today).days


_READ_ON: Final = date(2026, 8, 22)

#: When the founder opened the vendor pages this container cannot reach, in a browser, and
#: relayed what they said. A SEPARATE constant from `_READ_ON` because it is a different
#: ACT with a different evidence class: `_READ_ON` dates readings our own toolchain made
#: against a hash-pinned mirror or a pinned git commit and can make again; this dates
#: readings of a live page nothing here can re-fetch. Rows carrying it are the ones a
#: rate-card review has to re-ask a human about.
_FOUNDER_READ_ON: Final = date(2026, 8, 23)

#: Where the founder's readings are written up in full, cited by every row that carries one
#: so a reader meets the URLs, the page dates and the corrections in one place.
_FOUNDER: Final = (
    "docs/evidence/llm-multi-provider-2026-08.md ADDENDUM (VENDOR-PUBLISHED, founder-relayed)"
)

#: Google's models and deprecations pages, read 15 Oct 2026 (D-786).
_GOOGLE_READ_ON: Final = date(2026, 10, 15)
_GOOGLE_DEPRECATIONS: Final = (
    "ai.google.dev/gemini-api/docs/deprecations (page updated 2026-10-12 UTC)"
)

#: VENDOR-PUBLISHED, on both the models page (updated 2026-10-13) and the deprecations page
#: (updated 2026-10-12), read 15 Oct 2026.
_GOOGLE_25_PRIOR_USERS_ONLY: Final = (
    "Google is 'limiting access to the 2.5 models to users who have actively used them in "
    "the past' and tells new projects to use '3.5 Flash-Lite or 3.8 Flash' "
    "(ai.google.dev/gemini-api/docs/models, updated 2026-10-13, read 2026-10-15): a Google "
    "project that never called 2.5 gets 404 on it."
)

#: THE CATALOGUE'S LIFECYCLE, keyed by the same identifiers as `LLM_MODELS`, selectable or not.
#:
#: `scripts/check_model_lifecycle.py` REFUSES rather than passes when a model in the `Literal`
#: has no entry here, in either direction.
#:
#: **IT COVERS THE MODELS NO CALL MAY RUN TOO**: a dated entry is what turns a refusal into a
#: CHECKED fact. `check_model_lifecycle` FAILS on a retired model in use and WARNS on a retired
#: withdrawn one.
MODEL_LIFECYCLE: Final[dict[str, ModelLifecycle]] = {
    # --- THE GOOGLE LEG: TWO DURABLE AND SAFE, TWO REFUSED ON A TRAP ------------------
    #
    # ⚠ **NEITHER GA ROW CARRIES 2026-10-16, AND NOTHING MAY PUT IT BACK.** That date is a
    # dated PREVIEW snapshot's (`gemini-2.5-flash-preview-09-25`), never the GA identifier's.
    # Flash was shut down on 2026-12-01; Flash-Lite has no date. The wrong date sat here once on
    # REPORTED evidence, was read back out of this file as if it were fact, and reached an
    # evidence doc and a lane brief as the premise for withdrawing the whole Google leg —
    # the laundering-by-repetition hard rule 11 forbids.
    "gemini-2.5-flash": ModelLifecycle(
        model="gemini-2.5-flash",
        provider="google",
        version="2.5 GA",
        retires_on=date(2026, 12, 1),
        retirement_stance="dated",
        stage="Shut down; requests are answered by gemini-3.5-flash-lite",
        access_restriction=_GOOGLE_25_PRIOR_USERS_ONLY,
        replacement="gemini-3.5-flash-lite",
        retirement=Evidence(
            source="aistudio.google.com/docs/deprecations (ai.google.dev redirects there)",
            read_on=date(2026, 12, 19),
            verified=True,
            note=(
                "VENDOR-PUBLISHED: released 2025-06-17, shutdown 2026-12-01, replacement "
                "gemini-3.5-flash-lite. 'Effective December 1, 2026, the endpoint automatically "
                "routes API requests to gemini-3.5-flash-lite', at that model's rates. The page "
                "had no date for it when read on 2026-10-15."
            ),
        ),
        availability=Evidence(
            source=f"{BOLNA_DOCS_COPY}/providers/llm-model/gemini.md:34-43",
            read_on=_READ_ON,
            verified=True,
            note=(
                "VERIFIED-VENDOR-DOCS: the engine lists it and marks it 'Recommended — "
                "proven, stable, fast', and its own latency page ties it with gpt-4.1-mini at "
                "~150ms TTFT (concepts/latency.md:69). The thinking trap that governs this "
                "leg is ELIMINATED on this model — the in-call worker sends "
                "reasoning_effort 'none', which Google's OpenAI-compat page says disables "
                "thinking on 2.5 models (ai.google.dev/gemini-api/docs/openai, updated "
                "2026-09-02, read 2026-09-27); its default is dynamic thinking "
                "(.../docs/generate-content/thinking) — which is why it is selectable "
                "where every 3.x successor is not. See "
                "whyb_shared.engine.THINKING_TOKENS_SHARE_THE_REPLY_BUDGET."
            ),
        ),
    ),
    "gemini-2.5-flash-lite": ModelLifecycle(
        model="gemini-2.5-flash-lite",
        provider="google",
        version="2.5 GA",
        retires_on=None,
        retirement_stance="none-announced",
        stage="GA, restricted to prior users",
        access_restriction=_GOOGLE_25_PRIOR_USERS_ONLY,
        replacement=None,
        retirement=Evidence(
            source="ai.google.dev/gemini-api/docs/deprecations (page updated 2026-10-12 UTC)",
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note=(
                "VENDOR-PUBLISHED: listed GA with no shutdown date, 'not deprecated' (read "
                "2026-10-15; first founder-relayed 2026-08-23). ⚠ THE ROW IT REPLACES WAS "
                "THE WEAKEST IN THE FILE AND SAID SO — its "
                "2026-10-16 was not even a reading of this identifier, it was an INFERENCE "
                "from the '2.5 wave'. Both the inference and the date it inferred from were "
                "wrong. That an entry which honestly labelled itself an inference still "
                "propagated downstream as fact is the strongest argument for hard rule 11 in "
                f"this tree. {_FOUNDER}."
            ),
        ),
        availability=Evidence(
            source=f"{BOLNA_DOCS_COPY}/providers/llm-model/gemini.md:34-43",
            read_on=_READ_ON,
            verified=True,
            note=(
                "VERIFIED-VENDOR-DOCS: listed by the engine, and named beside gpt-4.1-mini as "
                "a low-TTFT choice on the engine's own latency page (concepts/latency.md:127)."
                " Google's own thinking documentation states its DEFAULT is not to think "
                "(ai.google.dev/gemini-api/docs/generate-content/thinking, updated "
                "2026-09-25, read 2026-09-27), and the in-call worker also sends "
                "reasoning_effort 'none' — so this is the cheapest identifier "
                "in the catalogue ($0.10/$0.40) with the trap fully off."
            ),
        ),
    ),
    # The 3.x rows: refused on calls (thinking cannot be switched off), offered to the in-app
    # assistant (D-786). Dates and replacements are Google's deprecations page, read
    # 15 Oct 2026; Google publishes a shutdown date as the EARLIEST possible retirement.
    "gemini-3.1-flash-lite": ModelLifecycle(
        model="gemini-3.1-flash-lite",
        provider="google",
        version="3.1",
        retires_on=date(2027, 5, 7),
        retirement_stance="dated",
        stage="Stable",
        replacement="gemini-3.5-flash-lite",
        retirement=Evidence(
            source=_GOOGLE_DEPRECATIONS,
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note=(
                "VENDOR-PUBLISHED: released 2026-05-07, shutdown 2027-05-07, replacement "
                "gemini-3.5-flash-lite. Read again 27 Dec 2026 through a search of that page: the "
                "same. What calls on our own loop (`IN_CALL_MODEL_DEFAULT`) and the "
                "assistant's fast answers (D-786) run on, so both settings have to move by "
                "this date."
            ),
        ),
        availability=Evidence(
            source="ai.google.dev/gemini-api/docs/models (page updated 2026-10-13 UTC)",
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note="VENDOR-PUBLISHED: listed Stable.",
        ),
    ),
    "gemini-3.5-flash-lite": ModelLifecycle(
        model="gemini-3.5-flash-lite",
        provider="google",
        version="3.5",
        retires_on=None,
        retirement_stance="none-announced",
        stage="Stable",
        replacement=None,
        retirement=Evidence(
            source=_GOOGLE_DEPRECATIONS,
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note="VENDOR-PUBLISHED: released 2026-07-21, no shutdown date announced.",
        ),
        availability=Evidence(
            source="ai.google.dev/gemini-api/docs/models (page updated 2026-10-13 UTC)",
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note=(
                "VENDOR-PUBLISHED: listed Stable, and one of the two models Google names for "
                "new projects."
            ),
        ),
    ),
    "gemini-3.8-flash": ModelLifecycle(
        model="gemini-3.8-flash",
        provider="google",
        version="3.8",
        retires_on=None,
        retirement_stance="none-announced",
        stage="Stable",
        replacement=None,
        retirement=Evidence(
            source=_GOOGLE_DEPRECATIONS,
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note="VENDOR-PUBLISHED: released 2026-09-02, no shutdown date announced.",
        ),
        availability=Evidence(
            source="ai.google.dev/gemini-api/docs/models (page updated 2026-10-13 UTC)",
            read_on=_GOOGLE_READ_ON,
            verified=True,
            note=(
                "VENDOR-PUBLISHED: listed Stable, and one of the two models Google names for "
                "new projects."
            ),
        ),
    ),
}


# --- THE TTS LEG: a second table, the same doctrine ----------------------------------
#
# `ModelLifecycle` is LLM-shaped — its `provider` is an `LlmProvider` and half its fields are
# Azure deployment facts — so the TTS models get their own record rather than a stretched
# one. What they share is the part hard rule 11 was written about: `retirement_stance`, the
# same three readings, the same refusal to let "nobody looked" wear the shape of "the vendor
# announced nothing". `scripts/check_model_lifecycle` checks this table against
# `apps.api.agents.voices.TtsModel` exactly as it checks `MODEL_LIFECYCLE` against
# `LLM_MODEL_NAMES` — one script, second table (plan §4.C.6).


@dataclass(frozen=True, slots=True)
class TtsModelLifecycle:
    """One TTS model's dated vendor facts. No deployment types, no region matrix: neither
    voice vendor has an SKU, and the only availability question is whether the ENGINE
    accepts the identifier — which is what `availability` cites."""

    model: str
    provider: TtsProvider
    retires_on: date | None
    retirement_stance: RetirementStance
    replacement: str | None
    retirement: Evidence
    availability: Evidence

    def __post_init__(self) -> None:
        """The same two invariants `ModelLifecycle` enforces, for the same reason."""
        if (self.retires_on is not None) != (self.retirement_stance == "dated"):
            raise ValueError(
                f"{self.model!r} files retirement_stance {self.retirement_stance!r} with "
                f"retires_on={self.retires_on!r}; a stance that disagrees with its own date "
                "is the ambiguity this field exists to end (hard rule 11)."
            )
        if self.retirement_stance == "none-announced" and not self.retirement.verified:
            raise ValueError(
                f"{self.model!r} claims the vendor announced no retirement, on evidence "
                f"nobody verified ({self.retirement.source}); without a page somebody opened "
                "the honest stance is 'unread'."
            )

    def days_left(self, today: date) -> int | None:
        return None if self.retires_on is None else (self.retires_on - today).days


#: When Bolna's page on Cartesia's models was read for the row below.
_TTS_READ_ON: Final = date(2026, 9, 7)

#: THIS TABLE HOLDS EXACTLY `agents/voices.TtsModel`'s MEMBERS — `scripts/
#: check_model_lifecycle.py` enforces the equality — so a model outside the TTS catalogue
#: has no row here. That is why `sonic-3` is absent (its dated sunset is recorded in
#: `sonic-3.5`'s note, and the decision not to offer it lives in `apps/api/agents/
#: voices.py`), and why Sarvam has none: `saaras` is a TRANSCRIBER, and Sarvam's presence on
#: the STT leg is untouched by anything here.
#:
#: `sonic-3.5` rests on the MODEL VENDOR's own page: Cartesia's API-changes page dates four
#: retirements — `sonic-3`, `sonic-2` and `sonic-turbo` all sunset 20 Oct 2026 — and leaves
#: `sonic-3.5` undated, which is the strongest "none-announced" in this file.
TTS_MODEL_LIFECYCLE: Final[dict[str, TtsModelLifecycle]] = {
    "sonic-3.5": TtsModelLifecycle(
        model="sonic-3.5",
        provider="cartesia",
        retires_on=None,
        retirement_stance="none-announced",
        replacement=None,
        retirement=Evidence(
            source="docs.cartesia.ai/build-with-cartesia/tts-models/api-changes",
            read_on=_TTS_READ_ON,
            verified=True,
            note=(
                "VENDOR-PUBLISHED (Cartesia's own API-changes page, read 7 Sep 2026 at the "
                "URL in `source` and relayed via docs/PLAN-CREDIT-LOTS-AND-VOICE-TIERS.md "
                "ADDENDUM 1; the host is egress-blocked from this container and was not "
                "opened here). Snapshot `sonic-3.5-2026-05-04`, stable, NO announced "
                "retirement — on a page that DOES date four others: `sonic-3` (snapshot "
                "`sonic-3-2025-10-27`), `sonic-2` and `sonic-turbo` all sunset 20 Oct 2026, "
                "and `sonic`/`sonic-english`/`sonic-multilingual` sunset 1 Jun 2026. "
                "⚠ CONTRADICTION, RECORDED AND NOT RESOLVED: Cartesia calls `sonic-3.6` "
                "stable with no retirement, while Bolna's docs call `sonic-preview` "
                "'Sonic 3.6 (Beta)' whose output may change and says to use `sonic-3.5` in "
                "production (`providers/voice/cartesia.md:57-67`). The "
                "catalogue stays on `sonic-3.5`. Re-read at the next rate-card review."
            ),
        ),
        availability=Evidence(
            source=f"{BOLNA_DOCS_COPY}/providers/voice/cartesia.md:57-67",
            read_on=_TTS_READ_ON,
            verified=True,
            note=(
                "Bolna's page lists the identifier beside Cartesia's other models. Calls send "
                "Cartesia the console's `own_stack_studio_tts_model`."
            ),
        ),
    ),
}


# `Evidence` IS DELIBERATELY ABSENT FROM `__all__` even though this module names it in every
# entry below: it is `whyb_shared.engine`'s record now, and re-exporting it here would
# give one type two import paths — the drift this repository calls a defect even when both
# work. Importers take it from the contract.
def is_shut_down(model: str) -> bool:
    """The vendor has turned `model` off, so whatever answers a request for it is another model at
    another price. False for a name that is no language model of ours."""
    entry = MODEL_LIFECYCLE.get(model)
    left = None if entry is None else entry.days_left(datetime.now(UTC).date())
    return left is not None and left <= 0


__all__ = [
    "MODEL_LIFECYCLE",
    "TTS_MODEL_LIFECYCLE",
    "WARN_LEAD",
    "ModelLifecycle",
    "TtsModelLifecycle",
    "TtsProvider",
    "is_shut_down",
]
