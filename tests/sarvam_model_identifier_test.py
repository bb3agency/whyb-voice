"""No shipped code sends Sarvam a model identifier Sarvam has retired (D-105).

THE DEFECT. Two call sites carried `"sarvam-m"` as a literal default:
`apps/workers/extraction.py::SarvamExtractor.__init__` and
`scripts/pilot/gates_api.py`'s pilot `ModelConfig`. Sarvam has since retired that
identifier — their changelog reports that a Chat Completions request naming it FAILS. So
post-call extraction was aimed at a model that no longer answers, and pilot gate 1 would
have configured a live agent, on a real telephone number, with a dead LLM.

Neither literal was wrong when it was written. What was wrong is that there was nowhere
for the correction to land ONCE — the same shape as D-103's engine set and D-104's
credential names, and the third time this repo has paid for a constant it did not have.

WHY THE COST MODEL MAKES THIS WORSE THAN A 400. TRD §10 prices the LLM leg at ₹0.00 on
"Sarvam 105B — free per token", and has since D-36. The code was sending the 24B. The
margin was therefore computed for a model the pipeline was not running, on the one leg
whose whole contribution to the unit economics is that it costs nothing.

WHAT THIS FILE CAN AND CANNOT PROVE. It cannot ask Sarvam anything: `docs.sarvam.ai` and
`api.sarvam.ai` are both refused by this environment's egress proxy, and no request has
ever been made from this repository. So `SARVAM_RETIRED_LLMS` is REPORTED, NOT READ — two
independent search summaries of the vendor changelog agreeing. What this file proves is
narrower and still worth having: that the tree names the identifier in ONE place, and that
no retired name has crept back into a shipped path.

WHY A SCAN AND NOT A PIN ON THE TWO SITES WE FIXED. Pinning them would be satisfied by
this commit and silent on the next one, and the site that hurt most — the pilot gate — is
precisely the one nobody thought to grep, because it is under `scripts/` and reads like a
fixture rather than like production. The same argument `engine_name_drift_test` makes.

IT COVERS EVERY VENDOR THIS PRODUCT NAMES A MODEL TO, and the file keeps its name on
purpose: `whyb_shared/engine.py`, `scripts/check_model_residency.py` (three times) and
`tests/money_rounding_mode_test.py` all cite `sarvam_model_identifier_test` by name, and
renaming a file to widen a docstring would break four citations to fix a label. The
question is the same question — does shipped code name a model identifier the vendor will
refuse, and does it name it twice — and one home for it beats three files that drift.

`GEMINI_RETIRED_LLMS` is the Gemini family MINUS the identifiers our catalogue carries
(`GOOGLE_DIRECT_MODELS`): a set that both banned a name and shipped it would be incoherent. The
catalogue's own names may be spelled in the two registries alone, so a call site reads one back
rather than writing a copy that cannot be corrected in one place.
"""

from __future__ import annotations

import ast
from pathlib import Path
from typing import Final

import pytest
from apps.api.core.errors import ProblemError
from apps.api.ops.config_service import validated_value
from whyb_shared.engine import (
    GEMINI_RETIRED_LLMS,
    GOOGLE_DIRECT_MODELS,
    LLM_MODEL_NAMES,
    SARVAM_DEFAULT_LLM,
    SARVAM_DEFAULT_STT,
    SARVAM_RETIRED_LLMS,
    SARVAM_TRANSLATING_STT,
)

REPO_ROOT = Path(__file__).resolve().parents[1]

#: Where a model identifier can reach the vendor. `scripts/` is IN, and it is the reason
#: this test exists in this shape: the defect it was written for sat in a script that
#: placed real calls, where a dead model burns a telephone minute.
#: `tests/` is out — a test naming a retired identifier is usually asserting about it.
SCANNED_TREES: tuple[str, ...] = ("apps", "packages/shared/src", "scripts")

#: The module that owns the answer, and the only file allowed to spell these names.
CANONICAL_HOME = "packages/shared/src/whyb_shared/engine.py"


def _string_literals(path: Path) -> set[str]:
    """Every string CONSTANT in the file, from the AST rather than a regex.

    Parsing matters here: a regex over source would also match the identifier inside a
    docstring or a comment explaining the retirement, and this file's whole subject is a
    correction that has to be EXPLAINED somewhere. An `ast.Constant` is a value the code
    can actually send.
    """
    tree = ast.parse(path.read_text(encoding="utf-8"))
    return {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    }


def _shipped_python() -> list[Path]:
    return [
        path
        for tree in SCANNED_TREES
        for path in sorted((REPO_ROOT / tree).rglob("*.py"))
        if "__pycache__" not in path.parts and ".venv" not in path.parts
    ]


def test_no_shipped_module_sends_a_retired_sarvam_model() -> None:
    """The scan. A retired identifier reaching the vendor is a 400 at post-call time —
    the point in the pipeline furthest from anyone watching — and the symptom an operator
    meets is "extraction is empty", which points at the schema, the prompt and the
    transcript before it points at the model name."""
    offenders: dict[str, set[str]] = {}
    for path in _shipped_python():
        relative = path.relative_to(REPO_ROOT).as_posix()
        if relative == CANONICAL_HOME:
            continue
        retired = _string_literals(path) & SARVAM_RETIRED_LLMS
        if retired:
            offenders[relative] = retired

    assert not offenders, (
        "these modules name a Sarvam model identifier the vendor has retired; a request "
        f"carrying one fails at the vendor: {ChainMapLike(offenders)}. Import "
        "`whyb_shared.engine.SARVAM_DEFAULT_LLM` instead."
    )


def test_no_shipped_module_configures_a_translating_sarvam_transcriber() -> None:
    """THE SAME SCAN, FOR A FAILURE WITH NO VENDOR-SIDE SYMPTOM AT ALL.

    Every other name this file bans produces a 4xx from somebody. `saaras:v2.5` does
    not: the engine supports it, the request succeeds, and a well-formed transcript comes
    back — in ENGLISH, because that model translates rather than transcribes
    (`SARVAM_TRANSLATING_STT` carries the vendor's own sentence). So the agent works, the
    pilot gate goes green, and the Telugu-shaped machinery downstream matches nothing:
    `workers/redaction.py` hunts transliterated Telugu digit words and
    `compliance/optout.py` hunts romanised Telugu opt-out phrases, and neither survives a
    translation. An unrecognised opt-out is a compliance failure rather than a quality
    one, which is why this is a scan and not a preference.

    THE DEFECT THAT PROMPTED IT WAS REAL AND HAD SURVIVED REVIEW: `scripts/pilot/
    gates_api.py` configured `saaras:v2.5` while `scripts/pilot/scorecard.py` priced
    "Sarvam Saaras V3 STT" and the conformance suite configured `saaras:v3` — three
    spellings of one leg, of which the one that dialled a real Indian telephone was the
    one that would have returned English.
    """
    offenders: dict[str, set[str]] = {}
    for path in _shipped_python():
        relative = path.relative_to(REPO_ROOT).as_posix()
        if relative == CANONICAL_HOME:
            continue
        translating = _string_literals(path) & SARVAM_TRANSLATING_STT
        if translating:
            offenders[relative] = translating

    assert not offenders, (
        "these modules configure a Sarvam transcriber that returns an ENGLISH "
        "TRANSLATION rather than the caller's own words, on a Telugu-first product: "
        f"{ChainMapLike(offenders)}. Nothing will fail loudly — the transcript arrives "
        "well-formed and the Telugu opt-out and redaction matchers silently match "
        "nothing. Use an original-language model (`saaras:v3`)."
    )


def test_the_default_is_not_itself_retired() -> None:
    """The blind spot that would make the scan above pointless. `SARVAM_DEFAULT_LLM` lives
    in the one file the scan skips, so nothing else would notice if the next retirement
    caught up with it — which is exactly what happened to `sarvam-30b`, the migration
    target `sarvam-m` was pointed at before it was retired in turn."""
    assert SARVAM_DEFAULT_LLM not in SARVAM_RETIRED_LLMS, (
        f"{SARVAM_DEFAULT_LLM} is in the retired set and is also the default this repo "
        "sends on every extraction"
    )


@pytest.mark.parametrize("model", sorted(SARVAM_TRANSLATING_STT))
def test_no_setting_makes_calls_heard_in_translation(model: str) -> None:
    """FAILS IF the console, or the environment, can name a model that writes English: a
    caller's Telugu "do not call me" would then match nothing, and we would ring them again."""
    with pytest.raises(ProblemError) as refused:
        validated_value("own_stack_stt_model", model)
    assert refused.value.code == "config_value_invalid"
    assert validated_value("own_stack_stt_model", "saaras:v4") == "saaras:v4"


def test_the_platform_default_transcriber_does_not_translate() -> None:
    """THE BLIND SPOT THE SCAN ABOVE CANNOT SEE, and it opened the moment the STT leg got a
    default.

    `test_no_shipped_module_configures_a_translating_sarvam_transcriber` skips
    `CANONICAL_HOME` — it has to, because that file is where the banned names are DEFINED.
    `SARVAM_DEFAULT_STT` lives in that same file and is what a recorded clip is written down
    by, so a future edit swapping it to a translating identifier would be invisible to
    every other check in this repository: nothing 400s, the pilot goes green, and the
    symptom is a Telugu caller's opt-out that our matchers never see.

    The whole point of the ban is that this failure has no vendor-side signal. A default
    that carries it fails HERE, in CI, rather than on a phone call.
    """
    assert SARVAM_DEFAULT_STT not in SARVAM_TRANSLATING_STT, (
        f"{SARVAM_DEFAULT_STT} is the transcriber of every recorded clip AND is in "
        "the translating set — it returns an English translation rather than the caller's "
        "own words, on a Telugu-first product. Pick an original-language model."
    )


def test_the_extractor_agrees_with_the_constant() -> None:
    """The extractor resolves to the shared answer at RUNTIME, not merely by looking similar.

    The scan proves no retired literal is present; it cannot prove a site was rewired
    rather than just edited. A file that swapped `"sarvam-m"` for `"sarvam-105b"` in place
    passes the scan and reintroduces the defect the moment the vendor moves again.
    """
    from apps.workers.extraction import SarvamExtractor

    assert SarvamExtractor(api_key="k").model_name == SARVAM_DEFAULT_LLM


def test_no_shipped_module_names_a_gemini_model_we_have_no_entry_for() -> None:
    """Everything in the family outside the catalogue is priced by nothing and dated by nothing, and
    most of it is dead at the vendor: a 404 at the moment furthest from anyone watching. A tripwire
    for a name coming back from a search result or an old branch."""
    offenders: dict[str, set[str]] = {}
    for path in _shipped_python():
        relative = path.relative_to(REPO_ROOT).as_posix()
        if relative == CANONICAL_HOME:
            continue
        retired = _string_literals(path) & GEMINI_RETIRED_LLMS
        if retired:
            offenders[relative] = retired

    assert not offenders, (
        "these modules name a Gemini model identifier this product has no entry for: "
        f"{ChainMapLike(offenders)}. The catalogue is `GOOGLE_DIRECT_MODELS`; "
        "every other name in the family is priced by "
        "nothing, dated by nothing and assigned to no leg. The first post-call extraction "
        "pass reads the RAW transcript and stays on Sarvam permanently "
        "(`SARVAM_DEFAULT_LLM`, `GEMINI_EXTRACTION_DEFAULT is False`)."
    )


#: The lifecycle registry: a table keyed by the allow-list, not a call site. Its
#: exemption is earned by the test below, never by this line.
LIFECYCLE_REGISTRY: Final = "packages/shared/src/whyb_shared/model_lifecycle.py"


def test_no_shipped_module_names_an_adopted_google_model() -> None:
    """A model id lives in the two files that hold every one: the contract, which declares the
    `Literal` and prices it, and the lifecycle registry, which dates it. A call site, a worker or a
    shipped fixture reads it back (`apps/workers/chat_test.py::_GOOGLE_MODEL`), because a literal
    at a call site is a second answer to "which model is running" that no setting reaches.
    """
    allowed = {CANONICAL_HOME, LIFECYCLE_REGISTRY}
    offenders: dict[str, set[str]] = {}
    for path in _shipped_python():
        relative = path.relative_to(REPO_ROOT).as_posix()
        if relative in allowed:
            continue
        named = _string_literals(path) & GOOGLE_DIRECT_MODELS
        if named:
            offenders[relative] = named

    assert not offenders, (
        "these modules spell a Google model identifier: "
        f"{ChainMapLike(offenders)}. Both are selectable catalogue entries, and their id "
        "lives in exactly two files so a call site resolves the model through "
        "`SELECTABLE_LLM_MODELS` rather than duplicating a literal that drifts the day the "
        "catalogue id changes — import it back (see `chat_test.py::_GOOGLE_MODEL`). The only "
        f"files that may spell them are {sorted(allowed)}."
    )


def test_the_gemini_ban_and_the_catalogue_never_overlap() -> None:
    """The bound on the hole, so it cannot widen by an edit to one set.

    FAILS IF: an adopted identifier is put back into the ban while it is still in the catalogue.
    """
    assert GOOGLE_DIRECT_MODELS
    assert not (GEMINI_RETIRED_LLMS & GOOGLE_DIRECT_MODELS), (
        "a model this product carries in its catalogue is also on the ban list — the two "
        "statements cannot both be acted on, and the ban is the one that would be believed"
    )
    assert GOOGLE_DIRECT_MODELS <= LLM_MODEL_NAMES
    assert not (GEMINI_RETIRED_LLMS & LLM_MODEL_NAMES), (
        "a banned identifier is in the catalogue: every name in LLM_MODEL_NAMES is one the "
        "product can price, date and assign to a leg, and a banned one is by definition none "
        "of those"
    )


def test_the_lifecycle_registrys_exemption_is_earned_not_asserted() -> None:
    """`model_lifecycle.py` spells every allow-listed model, and that is not the defect
    the test above is about.

    THE RULE IS ABOUT A SECOND ANSWER TO "WHICH MODEL IS RUNNING". A call site that
    spells the default gives one, and it goes stale the moment an operator moves the live
    switch. A table KEYED BY every member of the allow-list gives none: it says something
    about all of them, and it stays correct under any value of the switch — which is the
    opposite property.

    So the exemption is conditioned on exactly that, rather than on the filename. If the
    registry ever spells an identifier that is not an allow-listed model — a call site
    smuggled into a table — it is no longer a statement about all of them and this fails.
    THE TWO DIRECTIONS HAVE TWO OWNERS, deliberately. This test owns "every allow-listed
    model is named", which is what makes the file a statement about all of them. The
    other direction — "and nothing else is" — belongs to
    `scripts/check_model_lifecycle.py`, which REFUSES (exit 2) when the table does not
    exactly cover the allow-list. It cannot live here: any string could be a model name,
    so a test in this file could only guess, while the guard compares the table against
    the allow-list itself and knows. An earlier draft of this assertion tried to own both
    and silently owned neither — it filtered the spelled names down to the allow-list
    first, so a smuggled non-allow-listed identifier could never appear in the result.
    """
    spelled = _string_literals(REPO_ROOT / LIFECYCLE_REGISTRY)
    missing = GOOGLE_DIRECT_MODELS - spelled
    assert not missing, (
        f"{LIFECYCLE_REGISTRY} is exempt from the rules above only while it names EVERY "
        f"model in the catalogue, and it does not name {sorted(missing)}. A registry "
        "covering the whole catalogue is a statement about all of them and survives the "
        "live switch moving; one covering part of it is exactly the stale second answer "
        "those rules exist to forbid."
    )


class ChainMapLike:
    """Readable failure text for `{file: {names}}` without a dict repr full of `set()`."""

    def __init__(self, offenders: dict[str, set[str]]) -> None:
        self._offenders = offenders

    def __str__(self) -> str:
        return "; ".join(
            f"{path} → {sorted(names)}" for path, names in sorted(self._offenders.items())
        )

    __repr__ = __str__
