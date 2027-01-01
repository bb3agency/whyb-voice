"""Every paid answer names the model that gave it (D-1411).

The ledger is append-only, so an answer metered under a fallback name, or not at all because the
fallback vanished, stays wrong. No writer has a default model, no carrier of a paid answer has one,
and every call site in the apps passes it. mypy proves the types; this proves nobody gave one a
default to satisfy mypy.
"""

from __future__ import annotations

import ast
import dataclasses
import inspect
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from apps.api.billing.ai_quota import AiQuota, record_ai_assist_usage
from apps.api.billing.platform_ai import record_platform_ai_usage
from apps.api.copilot.service import ActiveLeg, CopilotSpend
from apps.api.crm.assist import meter_assist, meter_platform_assist
from apps.workers.extraction import AssistResult, PaidTurn, TenantModelLeg
from apps.workers.script_assist import JsonAnswer

ROOT = Path(__file__).resolve().parents[1]

WRITERS: tuple[Callable[..., Any], ...] = (
    record_ai_assist_usage,
    record_platform_ai_usage,
    meter_assist,
    meter_platform_assist,
)
CARRIERS = (PaidTurn, AssistResult, JsonAnswer, CopilotSpend, ActiveLeg, TenantModelLeg)


@pytest.mark.parametrize("writer", WRITERS, ids=lambda fn: fn.__name__)
def test_no_writer_falls_back_to_a_model(writer: Callable[..., Any]) -> None:
    parameter = inspect.signature(writer).parameters["model"]
    assert parameter.default is inspect.Parameter.empty
    assert "None" not in str(parameter.annotation)


@pytest.mark.parametrize("carrier", CARRIERS, ids=lambda cls: cls.__name__)
def test_no_carrier_of_a_paid_answer_falls_back_to_a_model(carrier: type[Any]) -> None:
    named = [
        field
        for field in dataclasses.fields(carrier)
        if field.name in {"model", "meter_model", "wire_model"}
    ]
    assert named, f"{carrier.__name__} no longer says which model answered"
    for field in named:
        assert field.default is dataclasses.MISSING and field.default_factory is dataclasses.MISSING
        assert "None" not in str(field.type)


def test_the_published_estimate_names_its_model() -> None:
    model = next(field for field in dataclasses.fields(AiQuota) if field.name == "assist_model")
    assert model.default is dataclasses.MISSING


def _calls() -> Iterator[tuple[str, str, ast.Call]]:
    names = {writer.__name__ for writer in WRITERS}
    for path in sorted((ROOT / "apps").rglob("*.py")):
        if path.name.endswith("_test.py") or "_tests" in str(path.parent):
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.Call):
                continue
            called = node.func.attr if isinstance(node.func, ast.Attribute) else None
            called = node.func.id if isinstance(node.func, ast.Name) else called
            if called in names:
                yield f"{path.relative_to(ROOT)}:{node.lineno}", called, node


def test_every_metering_call_passes_the_model() -> None:
    sites = list(_calls())
    silent = [
        f"{where} {called}"
        for where, called, node in sites
        if not any(keyword.arg == "model" for keyword in node.keywords)
    ]
    assert len(sites) >= 30, f"only {len(sites)} metering calls seen, so this scan is blind"
    assert silent == []
