"""Guardrail: no allow-listed model may outlive its vendor's retirement date unnoticed.

**THE FAILURE THIS EXISTS TO PREVENT** is not a wrong number in a doc. It is a phone
call, in progress, with a caller on the line, where the language model answers `410 Gone`
because a vendor turned it off on a date nobody in this repository had written down.
There is no retry that helps and nobody is watching.

**THREE OUTCOMES, AND THE MIDDLE ONE IS THE POINT OF THE DESIGN.**

    exit 2  REFUSED   It could not measure. The allow-list is empty, or the lifecycle
                      table does not cover exactly the allow-list, or an entry is
                      malformed. A guard that
                      cannot see its own subject must REFUSE, never print OK — this is
                      the shape CLAUDE.md's coverage-ratchet rule spells out at length
                      and `check_metadata_columns` already implements.
    exit 1  FAIL      It measured, and the answer is bad: a selectable model is past its
                      retirement date, or every selectable model is inside the warning
                      lead with nothing to migrate TO.
    exit 0  OK/WARN   Warnings print and do not fail. What warns is stated below.

**THE TTS LEG IS A SECOND TABLE IN THE SAME SCRIPT (D-547, plan §4.C.6).** A voice model
has the same clock on it as a language model — a caller on the line, a vendor's 410 — and
the same two ways of going undated. `tts_refusals` holds `TTS_MODEL_LIFECYCLE` to
`agents/voices.TtsModel` exactly as `refusals` holds `MODEL_LIFECYCLE` to `GOOGLE_DIRECT_MODELS`:
every catalogue model dated-or-explicitly-unread, no orphan entry, no `none-announced` on
unverified evidence, and no `unread` on a model a client can be put on. A second script
would have been a second place for the doctrine to drift.

`tts_refusals` derives "choosable" rather than assuming it (`tts_choosable` carries the
predicate), which is the SAME distinction the LLM half makes with `selectable`: a catalogue
model nobody can be charged for cannot be offered, and is allowed to stay `unread`.

Run: `uv run python -m scripts.check_model_lifecycle`   (also in `make guardrails`)
"""

from __future__ import annotations

import sys
from datetime import date, datetime
from typing import get_args

from apps.api.agents.voices import TtsModel, provider_of_tts_model
from apps.api.billing.plans import IST
from apps.api.ops.model_pricing import reference_tts_price
from whyb_shared.engine import (
    GOOGLE_DIRECT_MODELS,
    LLM_MODELS,
    OFF_CALL_LLM_MODELS,
    SELECTABLE_LLM_MODELS,
)
from whyb_shared.model_lifecycle import (
    MODEL_LIFECYCLE,
    TTS_MODEL_LIFECYCLE,
    WARN_LEAD,
    ModelLifecycle,
    TtsModelLifecycle,
)

#: THE TTS CATALOGUE, derived from the type the catalogue is written in — never retyped
#: here, for `SPEAKERS`' reason in `agents/voices.py`.
TTS_MODEL_NAMES: frozenset[str] = frozenset(get_args(TtsModel))


def ist_today() -> date:
    """Today in India (D-709). A `read_on` is the day somebody in India read the page, so
    the host's own `date.today()` (UTC on a CI runner) would call a reading made between
    00:00 and 05:30 IST a day in the future."""
    return datetime.now(IST).date()


#: Every model something of ours can run on. Wider than `SELECTABLE_LLM_MODELS`, which is the
#: hosted engine's picker: `gemini-3.1-flash-lite` is not on it, and is what our own call loop and
#: the assistant answer with unless told otherwise (`IN_CALL_MODEL_DEFAULT`).
IN_USE_LLM_MODELS: frozenset[str] = SELECTABLE_LLM_MODELS | OFF_CALL_LLM_MODELS

#: The oldest a reading may be before it stops counting as current: two years.
#:
#: A retirement date is not a fact, it is a fact AS OF a date: vendors move them. A `read_on`
#: older than this means nobody has re-read the vendor since, and the entry is reported as stale
#: rather than trusted. Two years rather than one because these are 18-month lifecycles: a shorter
#: window would fire on entries nobody could act on and train the reader to skip the output, which
#: is the failure mode WARN_LEAD is chosen against too.
STALE_AFTER_DAYS = 730


def refusals(
    models: frozenset[str],
    table: dict[str, ModelLifecycle],
    selectable: frozenset[str] | None = None,
    catalogue: dict[str, object] | None = None,
) -> list[str]:
    """Reasons this check cannot MEASURE — each one exits 2, never 1 and never 0.

    `models` IS THE WHOLE CATALOGUE, NOT THE SELECTABLE SET, and the widening is the point.
    A model nobody may choose today is one an operator may make choosable tomorrow, and a
    withdrawn model is exactly the kind that sits undated for a year. So every identifier in
    `GOOGLE_DIRECT_MODELS` must be dated-or-explicitly-unread here, and `selectable` is used only
    for the one rule that genuinely depends on it: an UNREAD retirement date may not sit
    under a model somebody can run.
    """
    problems: list[str] = []
    choosable = SELECTABLE_LLM_MODELS if selectable is None else selectable
    if not models:
        problems.append(
            "GOOGLE_DIRECT_MODELS is empty. There is no catalogue to score, and an empty "
            "catalogue is not a product with no risk — it is a check with no subject."
        )
    if not table:
        problems.append(
            "MODEL_LIFECYCLE is empty. Every model this deployment may run would be "
            "undated, which is the exact state this guard was written to end."
        )
    missing = sorted(models - table.keys())
    if missing:
        problems.append(
            f"{missing} are in the catalogue (GOOGLE_DIRECT_MODELS) but have no MODEL_LIFECYCLE "
            "entry. A model can be shipped without a date only by adding one here — "
            "including an UNREAD one, spelled as a real entry with `retires_on=None` and an "
            "Evidence naming the page nobody could open."
        )
    orphans = sorted(table.keys() - models)
    if orphans:
        problems.append(
            f"{orphans} have MODEL_LIFECYCLE entries but are not in GOOGLE_DIRECT_MODELS. "
            "Either the catalogue lost a model and the entry should go with it, or the "
            "entry is a typo protecting nothing."
        )
    known = LLM_MODELS if catalogue is None else catalogue
    for name, entry in sorted(table.items()):
        if entry.model != name:
            problems.append(f"MODEL_LIFECYCLE[{name!r}].model is {entry.model!r}.")
        if not entry.retirement.source or not entry.availability.source:
            problems.append(f"{name}: an Evidence carries no source. See D-31/D-32.")
        for label, evidence in (
            ("retirement", entry.retirement),
            ("availability", entry.availability),
        ):
            if evidence.read_on > ist_today():
                problems.append(
                    f"{name}: {label} evidence claims to have been read on "
                    f"{evidence.read_on.isoformat()}, which is in the future."
                )
        # Refused rather than warned because the answer is not "act sooner", it is "you cannot
        # measure this and you are running it anyway". Stated over the STANCE: a page somebody
        # opened that announces nothing is the strongest state, and nobody having looked is the
        # state this guard exists to end, and both leave `retires_on` empty.
        if entry.retirement_stance == "unread" and name in choosable:
            problems.append(
                f"{name} is selectable and NOBODY HAS READ a retirement page for it "
                f"({entry.retirement.source}). Either somebody opens the vendor's "
                "deprecation page and files what it says — a date, or `none-announced` if "
                "it lists the identifier with no shutdown — or the model comes off the "
                "selectable set in LLM_MODELS with a withdrawn_reason. An unread model is a "
                "410 Gone nobody has a clock for."
            )
        # THE LEG HAS TO AGREE WITH THE CATALOGUE. Two registries name the provider — this
        # one and `LLM_MODELS` — and they are written by hand in different files on purpose
        # (a registry that took the leg from the thing it is checking would be asking the
        # code whether it agrees with itself). Disagreement means one of them is describing
        # a model that does not exist, and every per-leg reading below would be aimed wrong.
        spec = known.get(name)
        catalogued = getattr(spec, "provider", None)
        if spec is not None and catalogued != entry.provider:
            problems.append(
                f"{name}: MODEL_LIFECYCLE says it runs on {entry.provider!r} and LLM_MODELS "
                f"says {catalogued!r}. Which leg a model is on decides its endpoint and "
                "its credential — two answers is none."
            )
    return problems


def _in_use(selectable: frozenset[str] | None, in_use: frozenset[str] | None) -> frozenset[str]:
    """What the scoring covers: what was named, else the selectable set handed in (a doctored
    table's names are in no real catalogue), else every model of ours."""
    if in_use is not None:
        return in_use
    return IN_USE_LLM_MODELS if selectable is None else selectable


def failures(
    table: dict[str, ModelLifecycle],
    today: date,
    selectable: frozenset[str] | None = None,
    in_use: frozenset[str] | None = None,
) -> list[str]:
    """Reasons the answer is BAD. Exit 1.

    Stated over the MODELS IN USE (`IN_USE_LLM_MODELS`). A retired model something of ours runs
    on is a 410 Gone on the next call and must turn the build red. A retired model nothing runs
    on is a dated record of WHY it was withdrawn, so it warns instead, by name.
    """
    problems: list[str] = []
    choosable = SELECTABLE_LLM_MODELS if selectable is None else selectable
    running = _in_use(selectable, in_use)
    scored = {name: e for name, e in table.items() if name in running}
    retired = sorted(
        name
        for name, e in table.items()
        if name in running and (left := e.days_left(today)) is not None and left <= 0
    )
    for name in retired:
        entry = table[name]
        assert entry.retires_on is not None  # `retired` selected on a non-None days_left
        replacement = entry.replacement or "none published"
        problems.append(
            f"{name} retired on {entry.retires_on.isoformat()} "
            f"({(today - entry.retires_on).days} days ago) and is still "
            f"{'SELECTABLE' if name in choosable else 'IN USE by our own calls and assistant'}. "
            "Vendor "
            f"replacement: {replacement}. Source: {entry.retirement.source}. "
            "Whatever asks for it gets a 410 Gone."
        )
    # WHAT COUNTS AS A SURVIVOR, and `none-announced` is one — which it could not be while a
    # missing date was ambiguous. A model whose vendor has announced no shutdown at all
    # outlives the lead time more convincingly than one dated eighteen months out, and
    # treating it as a non-survivor would fire "NO REPLACEMENT IS CONFIGURED" on a catalogue
    # of perfectly durable models. `unread` is still not a survivor, and cannot reach here
    # anyway: `refusals()` above stops the run before it is scored.
    survivors = {
        name
        for name, e in scored.items()
        if e.retirement_stance == "none-announced"
        or ((left := e.days_left(today)) is not None and left > WARN_LEAD.days)
    }
    if scored and not survivors:
        problems.append(
            "NO REPLACEMENT IS CONFIGURED: every model IN USE is retired, retires "
            f"within {WARN_LEAD.days} days, or has no date anybody has read. The catalogue "
            "must offer a model that outlives the lead time — and adding one is not a "
            "one-line diff, see LLM_MODELS for what an entry costs."
        )
    return problems


def warnings(
    table: dict[str, ModelLifecycle],
    today: date,
    selectable: frozenset[str] | None = None,
    in_use: frozenset[str] | None = None,
) -> list[str]:
    """Things a human must act on that this repository cannot settle by itself."""
    notes: list[str] = []
    choosable = SELECTABLE_LLM_MODELS if selectable is None else selectable
    running = _in_use(selectable, in_use)
    for name, entry in sorted(table.items()):
        standing = (
            "SELECTABLE" if name in choosable else "IN USE" if name in running else "withdrawn"
        )
        left = entry.days_left(today)
        if entry.retirement_stance == "none-announced":
            # THE VENDOR ANNOUNCED NOTHING, AND SOMEBODY CHECKED. Reported on every run and
            # NOT as a defect: it is the strongest state an identifier can be in, and it is
            # here because it is PERISHABLE in a way a date is not. A shutdown date stays
            # true until it arrives; "nothing is announced" is true only as of the day the
            # page was read, and it is egress-blocked from this container and from CI.
            # Google publishes its shutdown dates as the EARLIEST possible retirement, so
            # "none announced" bounds the notice period and never the lifetime.
            notes.append(
                f"{name} ({entry.provider}, {standing}): NO SHUTDOWN IS ANNOUNCED, read "
                f"{entry.retirement.read_on.isoformat()} at {entry.retirement.source}. That "
                "is a reading and not a blank — but it is only true as of that date, and "
                "this leg's deprecation page is egress-blocked here, so no run can re-check "
                "it. Re-read at the next rate-card review."
            )
        elif left is None:
            notes.append(
                f"{name} ({entry.provider}, {standing}): NOBODY HAS READ A RETIREMENT PAGE "
                f"FOR IT. {entry.retirement.source}. The model cannot be made selectable "
                "until somebody does."
            )
        elif left <= 0 and name not in running:
            # RETIRED AND WITHDRAWN: a warning rather than a failure, and the entry STAYS.
            # It is the dated record of why the model is not on offer, and deleting it the
            # day it expires would delete the evidence for the refusal.
            notes.append(
                f"{name} ({entry.provider}) retired {-left} days ago "
                f"({entry.retires_on.isoformat() if entry.retires_on else '?'}) and is "
                "withdrawn, so this is a note and not a build failure. The entry stays: it "
                "is the dated record of why it is not on offer."
            )
        elif 0 < left <= WARN_LEAD.days:
            notes.append(
                f"{name} ({entry.provider}, {standing}) retires in {left} days "
                f"({entry.retires_on.isoformat() if entry.retires_on else '?'}); vendor "
                f"replacement: {entry.replacement or 'none published yet'}."
            )
        if entry.access_restriction:
            notes.append(
                f"{name} ({entry.provider}, {standing}): ACCESS IS RESTRICTED — "
                f"{entry.access_restriction} Any setting naming it must be on a key that "
                "already has access."
            )
        age = (today - entry.retirement.read_on).days
        if age > STALE_AFTER_DAYS:
            notes.append(
                f"{name}: retirement date last read {age} days ago "
                f"({entry.retirement.read_on.isoformat()}). Vendor dates move, so "
                f"re-read it at {entry.retirement.source}."
            )
        if not entry.retirement.verified:
            notes.append(f"{name}: retirement date is [UNVERIFIED] — {entry.retirement.note}")
        if not entry.availability.verified:
            notes.append(f"{name}: availability is [UNVERIFIED] — {entry.availability.note}")
    return notes


def tts_choosable(models: frozenset[str]) -> frozenset[str]:
    """The catalogue models a client can actually be put on — `selectable`'s TTS twin.

    There is still no `selectable` flag on a voice model, and per-voice offerability is
    still `agents/voice_offer.py`'s business on grounds that have nothing to do with a
    date. What a MODEL can be excluded by is the one ground that precedes all of them:
    hard rule 7. A model whose minutes nobody could be charged for cannot be offered to
    anybody, and reading that here is what keeps this gate and the offer seam from having
    two opinions about who can be put on what.

    The RIGHT question at runtime — `voice_offer.tts_price_is_billable` — cannot be asked
    here: this is a static checker with no database, so it would read the cold snapshot,
    get `False` for everything and pass trivially. A gate that answers "nothing is
    choosable" is not a gate.

    So it asks a STATIC stand-in instead: does this tree hold a reference per-character
    figure for the provider (`ops/model_pricing.reference_tts_price`, the same function
    that decides whether the attestation form has a pre-fill to render). It stays DERIVED
    and self-arming: the day a provider gains a reference figure, its models enter this set
    and this gate demands their lifecycle reading, with no edit here.

    It is deliberately WEAKER than the runtime gate and never stronger: every model it calls
    choosable must still clear `tts_price_is_billable` before a client sees it.
    """
    return frozenset(
        model
        for model in models
        if (provider := provider_of_tts_model(model)) is not None
        and reference_tts_price(provider) is not None
    )


def tts_refusals(models: frozenset[str], table: dict[str, TtsModelLifecycle]) -> list[str]:
    """Reasons the TTS half cannot MEASURE — exit 2, the same shape as `refusals`."""
    problems: list[str] = []
    if not models:
        problems.append("TtsModel is empty: there is no voice catalogue to score.")
    if not table:
        problems.append(
            "TTS_MODEL_LIFECYCLE is empty. Every voice model this product runs would be "
            "undated, which is the state this guard was extended to end."
        )
    missing = sorted(models - table.keys())
    if missing:
        problems.append(
            f"{missing} are in the voice catalogue (agents/voices.TtsModel) but have no "
            "TTS_MODEL_LIFECYCLE entry. Add one — including an UNREAD one, spelled as a real "
            "entry naming the page nobody could open — before the model ships."
        )
    orphans = sorted(table.keys() - models)
    if orphans:
        problems.append(
            f"{orphans} have TTS_MODEL_LIFECYCLE entries but are not in TtsModel. Either the "
            "catalogue lost a model and the entry should go with it, or the entry is a typo "
            "protecting nothing."
        )
    for name, entry in sorted(table.items()):
        if entry.model != name:
            problems.append(f"TTS_MODEL_LIFECYCLE[{name!r}].model is {entry.model!r}.")
        if not entry.retirement.source or not entry.availability.source:
            problems.append(f"{name}: an Evidence carries no source. See D-31/D-32.")
        for label, evidence in (
            ("retirement", entry.retirement),
            ("availability", entry.availability),
        ):
            if evidence.read_on > ist_today():
                problems.append(
                    f"{name}: {label} evidence claims to have been read on "
                    f"{evidence.read_on.isoformat()}, which is in the future."
                )
        if entry.retirement_stance == "unread" and name in tts_choosable(models):
            problems.append(
                f"{name} is a voice model a client can be put on and NOBODY HAS READ a "
                f"retirement page for it ({entry.retirement.source}). Open the vendor's page "
                "and file what it says — a date, or `none-announced` — or take the model out "
                "of TtsModel. (A model whose provider has no priced tier is exempt until "
                "somebody attests a price, which is what makes it choosable.)"
            )
    return problems


def tts_failures(table: dict[str, TtsModelLifecycle], today: date) -> list[str]:
    """A dated voice model whose date has passed is a 410 on the next call. Exit 1."""
    problems: list[str] = []
    for name, entry in sorted(table.items()):
        left = entry.days_left(today)
        if left is not None and left <= 0:
            assert entry.retires_on is not None
            problems.append(
                f"{name} ({entry.provider}) retired on {entry.retires_on.isoformat()} "
                f"({-left} days ago) and is still in the voice catalogue. Vendor replacement: "
                f"{entry.replacement or 'none published'}. Source: {entry.retirement.source}."
            )
    return problems


def tts_warnings(table: dict[str, TtsModelLifecycle], today: date) -> list[str]:
    """The perishable readings, printed on every run for `warnings`' reason."""
    notes: list[str] = []
    for name, entry in sorted(table.items()):
        left = entry.days_left(today)
        if entry.retirement_stance == "none-announced":
            # DELIBERATELY DOES NOT SAY *WHICH KIND* OF PAGE WAS READ. Rows may rest on
            # different sources (an engine's hash-pinned page, or the model vendor's own
            # relayed page). The source string says which; the reader inherits the
            # citation rather than this function's assumption about it.
            notes.append(
                f"{name} ({entry.provider}, voice): NO SHUTDOWN IS ANNOUNCED, read "
                f"{entry.retirement.read_on.isoformat()} at {entry.retirement.source}. That "
                "is a reading and not a blank — but it is only true as of that date, and "
                "both voice vendors' own hosts are egress-blocked here, so no run can "
                "re-check it. Re-read at the next rate-card review."
            )
        elif left is not None and 0 < left <= WARN_LEAD.days:
            notes.append(
                f"{name} ({entry.provider}, voice) retires in {left} days "
                f"({entry.retires_on.isoformat() if entry.retires_on else '?'}); vendor "
                f"replacement: {entry.replacement or 'none published yet'}."
            )
        age = (today - entry.retirement.read_on).days
        if age > STALE_AFTER_DAYS:
            notes.append(
                f"{name}: voice-model retirement last read {age} days ago at "
                f"{entry.retirement.source}; re-read it."
            )
        if not entry.retirement.verified:
            notes.append(f"{name}: retirement reading is [UNVERIFIED] — {entry.retirement.note}")
    return notes


def main() -> int:
    today = ist_today()
    table = MODEL_LIFECYCLE
    refused = refusals(GOOGLE_DIRECT_MODELS, table) + tts_refusals(
        TTS_MODEL_NAMES, TTS_MODEL_LIFECYCLE
    )
    if refused:
        print("MODEL LIFECYCLE: REFUSED TO SCORE")
        for problem in refused:
            print(f"  - {problem}")
        return 2

    bad = failures(table, today) + tts_failures(TTS_MODEL_LIFECYCLE, today)
    notes = warnings(table, today) + tts_warnings(TTS_MODEL_LIFECYCLE, today)
    for note in notes:
        print(f"  ! {note}")
    if bad:
        print("MODEL LIFECYCLE: FAIL")
        for problem in bad:
            print(f"  - {problem}")
        return 1
    # THE HEADLINE IS THE SOONEST RETIREMENT OF A MODEL **IN USE**, and the distinction is the
    # same one `failures` makes: a withdrawn model's date is a record, not a deadline, and
    # putting its countdown in the green line would report an emergency about a model nothing
    # runs on. Undated entries are excluded because they have nothing to be soonest.
    dated = [
        entry
        for name, entry in table.items()
        if entry.retires_on is not None and name in IN_USE_LLM_MODELS
    ]
    soonest = min(dated, key=lambda e: e.retires_on or date.max) if dated else None
    headline = (
        f"soonest in use {soonest.model} retires "
        f"{soonest.retires_on.isoformat() if soonest.retires_on else '?'}, "
        f"{soonest.days_left(today)} days"
        if soonest is not None
        else "NO model in use carries a date"
    )
    print(
        f"MODEL LIFECYCLE: OK ({len(table)} LLM model(s) across "
        f"{len({e.provider for e in table.values()})} leg(s); {len(TTS_MODEL_LIFECYCLE)} "
        f"voice model(s) across {len({e.provider for e in TTS_MODEL_LIFECYCLE.values()})} "
        f"provider(s); {headline}; warn lead {WARN_LEAD.days}d; {len(notes)} warning(s))"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
