"""Negative controls for `scripts/check_model_lifecycle`.

The guard is green against the repo as it stands, which proves nothing on its own —
`return []` is green too. Every test here hands it a DOCTORED table or a DOCTORED clock
and asserts the specific refusal or failure by name, in both directions.

THE TWO CLASSES ARE KEPT APART ON PURPOSE, because conflating them is how a guard learns
to lie: exit 2 means it could not MEASURE (empty allow-list, table that does not cover
it, malformed evidence) and exit 1 means it measured and the
answer is bad (a date has passed, nothing survives the lead time). A test that only asserted
"non-zero" would pass on a guard that had collapsed the two, which is the failure CLAUDE.md's
coverage-ratchet rule describes.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from scripts import check_model_lifecycle as guard
from whyb_shared.engine import (
    COPILOT_FAST_MODEL_DEFAULT,
    COPILOT_PLANNING_MODEL_DEFAULT,
    IN_CALL_MODEL_DEFAULT,
    Evidence,
)
from whyb_shared.model_lifecycle import (
    MODEL_LIFECYCLE,
    TTS_MODEL_LIFECYCLE,
    WARN_LEAD,
    ModelLifecycle,
    TtsModelLifecycle,
)

TODAY = date(2026, 8, 22)


def _entry(name: str, retires_on: date | None, **kwargs: object) -> ModelLifecycle:
    evidence = Evidence(source="fixture", read_on=TODAY, verified=True)
    base = {
        "model": name,
        "provider": "google",
        "version": "2024-07-18",
        "retires_on": retires_on,
        # DERIVED FROM THE DATE, so a fixture cannot express the incoherent pair
        # `ModelLifecycle.__post_init__` refuses — and so the several dozen call sites below
        # that only care about a date do not each have to restate the stance. A test that
        # wants the third stance ("nobody read the page") passes it explicitly, which is
        # exactly the one case worth spelling out at a call site.
        "retirement_stance": "dated" if retires_on is not None else "none-announced",
        "stage": "GA",
        "replacement": None,
        "retirement": evidence,
        "availability": evidence,
    }
    base.update(kwargs)
    return ModelLifecycle(**base)  # type: ignore[arg-type]


def _all_selectable(table: dict[str, ModelLifecycle]) -> frozenset[str]:
    """Every model in a DOCTORED table, handed to the guard as the selectable set.

    THE SEAM EXISTS BECAUSE THE SPLIT DOES. `failures()` scores only models somebody can
    choose — a retired model nobody may run is a dated record, not a build failure — so a
    doctored table whose names are in no real catalogue would otherwise be scored against an
    EMPTY selectable set and every failure case below would pass for the wrong reason.
    """
    return frozenset(table)


# --------------------------------------------------------------------------- refusals


def test_empty_allow_list_refuses() -> None:
    """The trap CLAUDE.md names: a guard whose subject vanished must not report OK."""
    problems = guard.refusals(frozenset(), {})
    assert problems
    assert any("GOOGLE_DIRECT_MODELS is empty" in p for p in problems)


def test_model_without_a_lifecycle_entry_refuses() -> None:
    problems = guard.refusals(
        frozenset({"gemini-3.1-flash-lite", "gemini-9-turbo"}), dict(MODEL_LIFECYCLE)
    )
    assert any("gemini-9-turbo" in p and "no MODEL_LIFECYCLE entry" in p for p in problems)


def test_entry_for_a_model_nobody_can_select_refuses() -> None:
    table = dict(MODEL_LIFECYCLE) | {"gemini-gone": _entry("gemini-gone", date(2030, 1, 1))}
    problems = guard.refusals(frozenset({"gemini-3.1-flash-lite", "gemini-2.5-flash-lite"}), table)
    assert any("gemini-gone" in p and "not in GOOGLE_DIRECT_MODELS" in p for p in problems)


def test_evidence_read_in_the_future_refuses() -> None:
    doctored = replace(
        MODEL_LIFECYCLE["gemini-3.1-flash-lite"],
        retirement=Evidence(
            source="s", read_on=guard.ist_today() + timedelta(days=1), verified=True
        ),
    )
    problems = guard.refusals(
        frozenset({"gemini-3.1-flash-lite"}), {"gemini-3.1-flash-lite": doctored}
    )
    assert any("in the future" in p for p in problems)


def test_sourceless_evidence_refuses() -> None:
    doctored = replace(
        MODEL_LIFECYCLE["gemini-3.1-flash-lite"],
        availability=Evidence(source="", read_on=TODAY, verified=False),
    )
    problems = guard.refusals(
        frozenset({"gemini-3.1-flash-lite"}), {"gemini-3.1-flash-lite": doctored}
    )
    assert any("no source" in p for p in problems)


# --------------------------------------------------------------------------- failures


def test_a_date_that_has_passed_is_a_build_failure() -> None:
    table = {
        "gemini-3.1-flash-lite": _entry("gemini-3.1-flash-lite", TODAY - timedelta(days=1)),
        "gemini-2.5-flash-lite": _entry("gemini-2.5-flash-lite", TODAY + timedelta(days=900)),
    }
    problems = guard.failures(table, TODAY, _all_selectable(table))
    assert any("gemini-3.1-flash-lite retired on" in p and "1 days ago" in p for p in problems)


def test_retirement_today_counts_as_passed() -> None:
    """`<= 0`, not `< 0`: a model retires ON its date, and a guard that let the last day
    through would be green on the one day it mattered."""
    table = {"gemini-3.1-flash-lite": _entry("gemini-3.1-flash-lite", TODAY)}
    assert guard.failures(table, TODAY, _all_selectable(table))


def test_nothing_outlives_the_lead_time_is_a_build_failure() -> None:
    """'Past its date with no replacement configured' — the replacement half."""
    inside = TODAY + timedelta(days=WARN_LEAD.days - 1)
    table = {"a": _entry("a", inside), "b": _entry("b", inside)}
    problems = guard.failures(table, TODAY, _all_selectable(table))
    assert any("NO REPLACEMENT IS CONFIGURED" in p for p in problems)


def test_one_survivor_is_enough() -> None:
    table = {
        "a": _entry("a", TODAY + timedelta(days=WARN_LEAD.days - 1)),
        "b": _entry("b", TODAY + timedelta(days=WARN_LEAD.days + 1)),
    }
    assert guard.failures(table, TODAY, _all_selectable(table)) == []


# --------------------------------------------------------------------------- warnings


def test_inside_the_lead_time_warns_without_failing() -> None:
    table = {
        "a": _entry("a", TODAY + timedelta(days=30)),
        "b": _entry("b", TODAY + timedelta(days=900)),
    }
    selectable = _all_selectable(table)
    assert guard.failures(table, TODAY, selectable) == []
    assert any("retires in 30 days" in n for n in guard.warnings(table, TODAY, selectable))


def test_an_unverified_entry_is_visibly_unverified() -> None:
    """'Silently trusted' is the thing the evidence class exists to prevent."""
    unchecked = Evidence(source="a tracker", read_on=TODAY, verified=False)
    table = {"a": _entry("a", TODAY + timedelta(days=900), availability=unchecked)}
    notes = guard.warnings(table, TODAY)
    assert any("[UNVERIFIED]" in n for n in notes)


def test_a_stale_reading_warns() -> None:
    stale = TODAY - timedelta(days=guard.STALE_AFTER_DAYS + 1)
    old = Evidence(source="s", read_on=stale, verified=True)
    table = {"a": _entry("a", TODAY + timedelta(days=900), retirement=old)}
    assert any("last read" in n for n in guard.warnings(table, TODAY))


def test_the_shipped_table_covers_the_shipped_catalogue() -> None:
    """Every model in the catalogue, the withdrawn ones too: those are the kind that sit undated
    for a year."""
    from whyb_shared.engine import GOOGLE_DIRECT_MODELS

    assert guard.refusals(GOOGLE_DIRECT_MODELS, dict(MODEL_LIFECYCLE)) == []


# --------------------------------------------------- a missing date, and what it means


def test_an_undated_model_nobody_can_select_is_fine() -> None:
    """`retires_on=None` is a READING, not a blank, and this is the arm that makes it usable.

    Inventing a far-off date to satisfy a `date` annotation would be a
    guess wearing the shape of a fact — so the registry records the absence and the guard
    tolerates it on a model nobody may run.
    """
    table = {"gemini-9.9-imaginary": _entry("gemini-9.9-imaginary", None)}
    assert guard.refusals(frozenset(table), table, frozenset(), {}) == []
    assert guard.failures(table, TODAY, frozenset()) == []


def test_an_unread_model_somebody_can_select_refuses_to_score() -> None:
    """The other arm, and the whole reason `retires_on` is allowed to be `None` at all.

    An unread date is honest. An unread date under a model an operator or a client can flip a
    live picker onto is the exact state this guard exists to end — so it REFUSES rather than
    warns: the answer is not "act sooner", it is "you cannot measure this and you are running
    it anyway".
    """
    table = {
        "gemini-9.9-imaginary": _entry(
            "gemini-9.9-imaginary",
            None,
            retirement_stance="unread",
        )
    }
    problems = guard.refusals(frozenset(table), table, frozenset(table), {})
    assert len(problems) == 1, problems
    assert "NOBODY HAS READ" in problems[0] and "withdrawn_reason" in problems[0]


def test_a_read_page_announcing_nothing_is_selectable_where_an_unread_one_is_not() -> None:
    """**THE DISTINCTION HARD RULE 11 WAS WRITTEN ABOUT, asserted rather than described.**

    Both entries carry `retires_on=None` and they are opposite facts: one says the vendor's
    own deprecation page lists the identifier with no shutdown date, the other says nobody
    opened it. Collapsing them is what forced a choice between refusing a durable GA model
    and inventing a date for it — and inventing one is what happened: a REPORTED 2026-10-16
    belonging to a preview snapshot sat under two GA Gemini rows and was restated downstream
    as fact.

    FAILS IF: `refusals()` goes back to testing `retires_on is None`, which would make the
    two rows below indistinguishable again.
    """
    read = _entry("gemini-x-flash", None)
    unread = _entry(
        "gemini-y-flash",
        None,
        retirement_stance="unread",
    )
    assert read.retirement_stance == "none-announced"
    table = {read.model: read, unread.model: unread}
    problems = guard.refusals(frozenset(table), table, frozenset(table), {})
    assert len(problems) == 1, problems
    assert unread.model in problems[0] and read.model not in problems[0]


def test_a_none_announced_entry_needs_a_page_somebody_actually_read() -> None:
    """ "The vendor announced nothing" is a claim about the outside world, so it needs a
    reading — an unverifiable one is a guess wearing the shape of a fact (hard rule 11).

    Enforced on the RECORD rather than in the guard, so a hand-built entry in a unit test
    cannot express the state either. FAILS IF that invariant moves into a check somebody can
    run selectively.
    """
    with pytest.raises(ValueError, match="announced no retirement"):
        _entry(
            "gemini-z-flash",
            None,
            retirement=Evidence(source="a tracker", read_on=TODAY, verified=False),
        )


def test_a_stance_that_disagrees_with_its_own_date_is_refused() -> None:
    """Both directions of the coherence invariant, on the record itself."""
    for stance, retires_on in (("dated", None), ("none-announced", date(2027, 1, 1))):
        with pytest.raises(ValueError, match="retirement_stance"):
            _entry(
                "gemini-incoherent",
                retires_on,
                retirement_stance=stance,
            )


def test_two_registries_disagreeing_about_a_models_leg_refuses() -> None:
    """Two registries name the provider, written by hand in different files on purpose: a model one
    of them places elsewhere is one the other is describing wrongly."""
    table = {"gemini-3.1-flash-lite": _entry("gemini-3.1-flash-lite", TODAY + timedelta(days=900))}
    catalogue = {"gemini-3.1-flash-lite": SimpleNamespace(provider="somebody-else")}
    problems = guard.refusals(frozenset(table), table, frozenset(), catalogue)
    assert any("two answers is none" in p for p in problems), problems


def test_the_model_our_calls_and_the_assistant_run_on_is_never_scored_as_withdrawn() -> None:
    """`gemini-3.1-flash-lite` is on no picker of the hosted engine, so this guard read it as
    withdrawn and would have stayed green on the day Google turns it off under every call."""
    retires = MODEL_LIFECYCLE[IN_CALL_MODEL_DEFAULT].retires_on
    assert retires is not None, "Google dates this model; read its page again before undating it"
    for model in (
        IN_CALL_MODEL_DEFAULT,
        COPILOT_FAST_MODEL_DEFAULT,
        COPILOT_PLANNING_MODEL_DEFAULT,
    ):
        assert model in guard.IN_USE_LLM_MODELS
    problems = guard.failures(dict(MODEL_LIFECYCLE), retires)
    assert any(p.startswith(f"{IN_CALL_MODEL_DEFAULT} retired on") for p in problems), problems
    near = retires - timedelta(days=WARN_LEAD.days)
    notes = guard.warnings(dict(MODEL_LIFECYCLE), near)
    assert any(
        n.startswith(f"{IN_CALL_MODEL_DEFAULT} (google, IN USE) retires in {WARN_LEAD.days} days")
        for n in notes
    ), notes


def test_a_retired_model_nobody_can_select_warns_instead_of_failing() -> None:
    """THE SPLIT THIS GUARD LEARNED WHEN THE CATALOGUE OPENED, and it is the one that keeps
    both halves honest.

    A retired model an operator can flip a live switch onto is a 410 Gone on the next call
    and must turn the build red. A retired model nobody may choose is the dated record of WHY
    it is withdrawn — `gemini-2.5-flash` is in the table precisely because Google turns it
    off on 16 Oct 2026 — and failing the build on the day its own refusal comes true is a
    countdown to a day nobody can act on, which is what D-410 deleted and what teaches a
    reader to ignore a red build.

    FAILS IF: `failures()` goes back to scoring the whole table, which would turn this
    repository red on 16 Oct 2026 over a model no client can reach.
    """
    table = {
        "gemini-old": _entry(
            "gemini-old",
            TODAY - timedelta(days=1),
        )
    }
    assert guard.failures(table, TODAY, frozenset()) == []
    notes = guard.warnings(table, TODAY, frozenset())
    assert any("retired 1 days ago" in n and "withdrawn" in n for n in notes), notes
    assert any("dated record of why it is not on offer" in n for n in notes), notes

    # …and the same entry, selectable, is a build failure.
    assert guard.failures(table, TODAY, frozenset(table))


def test_both_kinds_of_missing_date_are_reported_on_every_run_and_read_differently() -> None:
    """`none-announced` is a reading and is reported as PERISHABLE: true on the day the page was
    opened. `unread` is reported as the block it is. One sentence covering both is what let the
    wrong one be believed."""
    table = {
        "read": _entry("read", None),
        "unread": _entry("unread", None, retirement_stance="unread"),
    }
    notes = guard.warnings(table, TODAY, frozenset({"read"}))
    announced = [n for n in notes if "NO SHUTDOWN IS ANNOUNCED" in n]
    unread = [n for n in notes if "NOBODY HAS READ A RETIREMENT PAGE" in n]

    assert len(announced) == len(unread) == 1, notes
    assert announced[0].startswith("read (google, SELECTABLE)")
    assert "Re-read at the next rate-card review" in announced[0]
    assert unread[0].startswith("unread (google, withdrawn)")


def test_the_shipped_gemini_flash_lite_row_carries_no_shutdown_and_is_selectable() -> None:
    """A date a preview snapshot had was once read into this row as the GA model's, restated as fact
    in an evidence doc, and became the ground for withdrawing the whole Google leg, so the
    assertion is over the stance and the page it was read from.

    FAILS IF: the row grows a shutdown date without somebody reading the page again, drops back to
    `unread`, or leaves the selectable set."""
    from whyb_shared.engine import SELECTABLE_LLM_MODELS

    entry = MODEL_LIFECYCLE["gemini-2.5-flash-lite"]
    assert entry.provider == "google"
    assert entry.retirement_stance == "none-announced"
    assert entry.retires_on is None and entry.days_left(TODAY) is None
    assert entry.retirement.verified and "deprecations" in entry.retirement.source
    assert entry.replacement is None
    assert "gemini-2.5-flash-lite" in SELECTABLE_LLM_MODELS


# ------------------------------------------------------- the VOICE leg (D-547, plan C.6)
#
# A voice model has the same clock on it as a language model — a caller on the line, a
# vendor's 410 — and the same two ways of going undated, so it gets the same doctrine in a
# second table rather than a second script. What differs is that EVERY voice model is
# offerable by construction: there is no `selectable` flag on one, because offerability is
# decided per VOICE by `agents/voice_offer.py` on grounds (a key, a price, a cap) that have
# nothing to do with a model's date. So `unread` refuses unconditionally here.


def _tts(name: str, retires_on: date | None, **kwargs: object) -> TtsModelLifecycle:
    base: dict[str, object] = {
        "model": name,
        "provider": "cartesia",
        "retires_on": retires_on,
        "retirement_stance": "dated" if retires_on else "none-announced",
        "replacement": None,
        "retirement": Evidence(source="vendor/page", read_on=date(2026, 9, 1), verified=True),
        "availability": Evidence(source="vendor/page", read_on=date(2026, 9, 1), verified=True),
    }
    return TtsModelLifecycle(**{**base, **kwargs})  # type: ignore[arg-type]


def test_the_shipped_voice_table_covers_the_shipped_voice_catalogue() -> None:
    """The equality the checker enforces: `TTS_MODEL_LIFECYCLE`'s keys are exactly the
    members of `agents/voices.TtsModel`. A catalogue that gained a model without a dated
    row is a client on a model nobody is watching the clock for."""
    assert guard.tts_refusals(guard.TTS_MODEL_NAMES, dict(TTS_MODEL_LIFECYCLE)) == []
    assert set(TTS_MODEL_LIFECYCLE) == guard.TTS_MODEL_NAMES


def test_a_voice_model_with_no_lifecycle_row_refuses_to_score() -> None:
    problems = guard.tts_refusals(frozenset({"sonic-3.5", "sonic-9"}), dict(TTS_MODEL_LIFECYCLE))

    assert problems and "sonic-9" in problems[0]
    assert "TtsModel" in problems[0], "the reader is told which catalogue to look in"


def test_a_lifecycle_row_for_a_voice_model_nobody_offers_refuses() -> None:
    """An orphan is either a catalogue that lost a model and left its row behind, or a typo
    protecting nothing. Both are worth a refusal rather than a shrug."""
    table = {**TTS_MODEL_LIFECYCLE, "sonic-3": _tts("sonic-3", date(2026, 10, 20))}

    problems = guard.tts_refusals(guard.TTS_MODEL_NAMES, table)

    assert problems and "sonic-3" in problems[0]


def test_an_unread_voice_model_refuses_unconditionally() -> None:
    """No `selectable` escape hatch on this leg: a voice model in `TtsModel` is one a client
    can be put on today, so "nobody looked" is never an acceptable filed state."""
    table = {"sonic-3.5": _tts("sonic-3.5", None, retirement_stance="unread")}

    problems = guard.tts_refusals(frozenset({"sonic-3.5"}), table)

    assert problems and "NOBODY HAS READ" in problems[0].upper()


def test_a_voice_stance_that_disagrees_with_its_own_date_cannot_be_constructed() -> None:
    """Hard rule 11's field, enforced at construction as it is on the LLM record: a row
    claiming 'the vendor announced nothing' while carrying a date is the ambiguity the
    stance exists to end."""
    with pytest.raises(ValueError, match="stance that disagrees"):
        _tts("sonic-3.5", date(2026, 10, 20), retirement_stance="none-announced")
    with pytest.raises(ValueError, match="stance that disagrees"):
        _tts("sonic-3.5", None, retirement_stance="dated")


def test_none_announced_on_a_voice_model_needs_a_page_somebody_read() -> None:
    """The trap this whole registry exists for: a retirement date that came from nowhere,
    repeated downstream because it was in our own code. An UNVERIFIED source cannot support
    'the vendor announced nothing' — the honest stance there is `unread`."""
    with pytest.raises(ValueError, match="nobody verified"):
        _tts(
            "sonic-3.5",
            None,
            retirement=Evidence(source="a tracker", read_on=date(2026, 9, 1), verified=False),
        )


def test_a_retired_voice_model_still_in_the_catalogue_is_a_build_failure() -> None:
    """`sonic-3`'s own fate, if it had ever been offered: a dated model past its date is a
    410 mid-conversation, which on the voice leg is silence on a live call."""
    table = {"sonic-3": _tts("sonic-3", date(2026, 10, 20))}

    assert guard.tts_failures(table, date(2026, 10, 19)) == []
    problems = guard.tts_failures(table, date(2026, 10, 21))
    assert problems and "2026-10-20" in problems[0]


def test_the_shipped_voice_row_says_where_it_was_read() -> None:
    """`sonic-3.5` is `none-announced` on Cartesia's own API-changes page (relayed). The
    `sonic-3` sunset and the Sonic 3.6 disagreement are recorded in the note rather than
    resolved."""
    sonic = TTS_MODEL_LIFECYCLE["sonic-3.5"]

    assert sonic.retires_on is None and sonic.retirement_stance == "none-announced"
    assert "docs.cartesia.ai" in sonic.retirement.source
    assert "20 Oct 2026" in sonic.retirement.note, "sonic-3's dated sunset travels with it"
    assert "3.6" in sonic.retirement.note and "CONTRADICTION" in sonic.retirement.note
