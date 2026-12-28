"""The side channel from a read tool to the browser: the charts one turn's tools built (D-934).

A tool answers the model in text; what the person sees goes through here. `service._run_read_tools`
opens one batch with `collecting`, and a tool run outside a batch (a job, a test) builds its text
and drops the chart."""

from __future__ import annotations

import contextlib
from collections.abc import Iterator
from contextvars import ContextVar

from apps.api.copilot.chart_spec import ChartSpec

_COLLECTED: ContextVar[list[ChartSpec] | None] = ContextVar("copilot_charts", default=None)


@contextlib.contextmanager
def collecting() -> Iterator[list[ChartSpec]]:
    """The specs the tools run inside this block built, in the order they finished."""
    found: list[ChartSpec] = []
    token = _COLLECTED.set(found)
    try:
        yield found
    finally:
        _COLLECTED.reset(token)


def show(spec: ChartSpec) -> None:
    collected = _COLLECTED.get()
    if collected is not None:
        collected.append(spec)


__all__ = ["collecting", "show"]
