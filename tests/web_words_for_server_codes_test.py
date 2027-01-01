"""Every short code a client's screen turns into words has its words there.

A Follow-up's run ends with a code, each thing that happens in it is a code, and so is each step of
a booking. The screens hold the words, and a code they do not know is drawn as the code itself,
spelled out. The codes are read from the server's own source, and the words from the TypeScript the
screens read, so a code added on the server fails here until it has its words.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator
from functools import cache
from pathlib import Path
from typing import get_args

import pytest
from apps.api.compliance.service import PERSON_LEVEL_REFUSALS
from apps.api.compliance.trial_access import TRIAL_DIAL_REFUSALS
from apps.api.crm.attention import BLOCK_REMEDIES
from apps.api.follow_ups.definition import SettableStatus
from apps.api.follow_ups.standing import HoldReason, LeaveReason
from apps.workers.callbacks import _SETUP_REFUSALS

ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "apps/web/src/app/c/[slug]"
FOLLOW_UP_WORDS = CLIENT / "follow-ups/followUpCopy.ts"
BOOKING_WORDS = CLIENT / "appointments/appointmentWords.ts"


def _source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _keys(path: Path, table: str) -> set[str]:
    """The keys of one table of words in a TypeScript file."""
    body = re.search(rf"^const {table}\b[^\n]*= \{{\n(.*?)^\}};", _source(path), re.M | re.S)
    assert body, f"{table} is not in {path.name}"
    return {
        quoted or bare
        for quoted, bare in re.findall(r'^  (?:"([^"]+)"|(\w+)):', body.group(1), re.M)
    }


# --- the codes ------------------------------------------------------------------------------------

#: The functions that end a run or write down what happened in one, and where each takes its code.
_BY_NAME = {"reason", "result", "runs_end_as"}
_BY_PLACE = {"go": 1, "finish": 0}
_WRITERS = {
    "record",
    "_finish",
    "end_run",
    "stop_runs",
    "stop_everywhere",
    "stop_for_phones",
    "stop_for_reply",
    "go",
    "finish",
    "cls",
}


@cache
def _trees() -> tuple[tuple[Path, ast.Module], ...]:
    return tuple(
        (path, ast.parse(_source(path)))
        for folder in ("apps/api", "apps/workers")
        for path in sorted((ROOT / folder).rglob("*.py"))
        if not path.name.endswith("_test.py")
        and ("follow_up" in (source := _source(path)) or "stop_everywhere" in source)
    )


Named = dict[str, list[ast.expr]]


def _texts(node: ast.expr, named: Named) -> Iterator[str]:
    """What `node` can come to, with `{}` for a part only known when it runs."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        yield node.value
    elif isinstance(node, ast.IfExp):
        yield from _texts(node.body, named)
        yield from _texts(node.orelse, named)
    elif isinstance(node, ast.JoinedStr):
        yield "".join(
            str(part.value) if isinstance(part, ast.Constant) else "{}" for part in node.values
        )
    elif isinstance(node, ast.Subscript):
        yield from _texts(node.value, named)
    elif isinstance(node, ast.Name):
        # Without `named` in hand again: a name that stands for itself would never end.
        for value in named.get(node.id, ()):
            yield from _texts(value, {k: v for k, v in named.items() if k != node.id})


def _named(tree: ast.Module) -> Named:
    """Every value the module gives a name, its parameters' defaults too."""
    found: Named = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.AnnAssign | ast.Assign) and node.value is not None:
            for target in node.targets if isinstance(node, ast.Assign) else [node.target]:
                if isinstance(target, ast.Name):
                    found.setdefault(target.id, []).append(node.value)
        elif isinstance(node, ast.AsyncFunctionDef | ast.FunctionDef):
            for given, default in zip(node.args.kwonlyargs, node.args.kw_defaults, strict=True):
                if default is not None:
                    found.setdefault(given.arg, []).append(default)
    return found


def _run_codes() -> set[str]:
    found: set[str] = set()
    for _path, tree in _trees():
        named = _named(tree)
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "end_reason_for_refusal":
                found |= {
                    code
                    for back in ast.walk(node)
                    if isinstance(back, ast.Return) and back.value is not None
                    for code in _texts(back.value, named)
                }
            if not isinstance(node, ast.Call):
                continue
            called = ast.unparse(node.func).rpartition(".")[2]
            if called in _BY_PLACE and "StepResult" in ast.unparse(node.func):
                found.update(_texts(node.args[_BY_PLACE[called]], named))
            for given in node.keywords:
                if given.arg == "runs_end_as" or (given.arg in _BY_NAME and called in _WRITERS):
                    found.update(_texts(given.value, named))
                if given.arg == "trigger_ref":
                    # A run's first line is what started it, without its id.
                    found.update(
                        ref.partition(":")[0]
                        for ref in _texts(given.value, named)
                        if not ref.startswith("{}")
                    )
    return found - {""}


def _booking_codes() -> set[str]:
    """What `service.note` writes on a booking, and `_changed` through it."""
    found: set[str] = set()
    for path in sorted((ROOT / "apps/api/appointments").glob("*.py")):
        for node in ast.walk(ast.parse(_source(path))):
            if not isinstance(node, ast.Call):
                continue
            called = ast.unparse(node.func).rpartition(".")[2]
            if called == "note" and len(node.args) > 2:
                found.update(_texts(node.args[2], {}))
            if called == "_changed":
                found.update(
                    code
                    for given in node.keywords
                    if given.arg == "kind"
                    for code in _texts(given.value, {})
                )
    return found


#: A code whose end is only known when it runs, and the ends it can have. None: the screen says
#: what the family means, and the end is a provider's answer or a name of the business's own.
_FAMILIES: dict[str, frozenset[str] | None] = {
    "lead_{}": frozenset({"won", "lost"}),
    "blocked:{}": None,
    "branch:{}": None,
    "failed:{}": None,
    "not_sent:{}": None,
    "refused:{}": None,
    "skipped:{}": None,
    "status:{}": None,
}
#: Rules that keep somebody out of a Follow-up before it begins, so none of them ends one.
_BEFORE_IT_BEGINS = {
    "follow_up_already_in",
    "follow_up_not_again",
    "follow_up_not_live",
    "follow_up_not_matched",
    "follow_up_off",
}


def test_the_codes_of_a_run_are_found() -> None:
    """The reading itself: these are written in four different ways in the source."""
    assert {"finished", "stopped_by_client", "with_colleague", "called_off_by_caller"} <= (
        _run_codes()
    )
    assert {"not_sent:called_instead", "asked_for_call", "max_days", "answered"} <= _run_codes()
    assert {"our_fault", "permission_over", "replied", "form_back"} <= _run_codes()


def test_everything_that_happens_in_a_run_has_its_words() -> None:
    words = (
        _keys(FOLLOW_UP_WORDS, "RESULT_WORDS")
        | _keys(FOLLOW_UP_WORDS, "END_WORDS")
        | _keys(FOLLOW_UP_WORDS, "START_WORDS")
        | {f"branch:{way}" for way in _keys(FOLLOW_UP_WORDS, "EXIT_WORDS")}
    )
    refused = _keys(FOLLOW_UP_WORDS, "CALL_REFUSED")
    codes = {*_run_codes(), *get_args(LeaveReason), *get_args(HoldReason)}
    unsaid = set()
    for code in codes:
        rule = re.fullmatch(r"(?:blocked|refused):(\w+)", code)
        if "{}" in code:
            ends = _FAMILIES.get(code, frozenset({"?"}))
            unsaid |= {code.replace("{}", end) for end in ends or ()} - words
        elif (rule.group(1) not in refused) if rule else (code not in words):
            unsaid.add(code)
    assert sorted(unsaid) == []


def test_every_rule_that_can_refuse_a_call_has_its_words() -> None:
    rules = {*BLOCK_REMEDIES, *PERSON_LEVEL_REFUSALS, *TRIAL_DIAL_REFUSALS, *_SETUP_REFUSALS}
    unsaid = rules - _BEFORE_IT_BEGINS - _keys(FOLLOW_UP_WORDS, "CALL_REFUSED")
    assert sorted(unsaid) == []


def test_a_stage_is_said_by_the_name_every_screen_uses() -> None:
    assert "stageLabel(" in _source(FOLLOW_UP_WORDS)
    assert get_args(SettableStatus)


@pytest.mark.parametrize("code", sorted(_booking_codes()))
def test_every_step_of_a_booking_has_its_words(code: str) -> None:
    source = _source(BOOKING_WORDS)
    about_a_call = re.fullmatch(r"\{\}_(\w+|\{\})", code)
    if about_a_call is None:
        assert f'case "{code}":' in source
    elif about_a_call.group(1) != "{}":
        assert re.search(rf"_\([\w|]*\b{about_a_call.group(1)}\b[\w|]*\)\$/", source)
