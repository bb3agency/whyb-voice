"""A day and time as a message writes them: "Today, 4:30 pm", "Saturday 2 January, 4:30 pm", with
the day in the message's language (`written_days.json`). Figures and month names stay as people read
them on a phone; how an agent SAYS a day is `spoken_numbers`.

Hindi has no `tomorrow`: its word for it also means yesterday, so the date is given."""

from __future__ import annotations

import json
from datetime import datetime
from functools import cache
from importlib import resources
from typing import Any, Final

import whyb_shared
from whyb_shared.calling_window import clock_words, ist_wall_clock

FALLBACK: Final = "en"


@cache
def _days() -> dict[str, dict[str, Any]]:
    held: dict[str, dict[str, Any]] = json.loads(
        resources.files(whyb_shared).joinpath("written_days.json").read_text(encoding="utf-8")
    )
    return held


def written_when(at: datetime, language: str, *, now: datetime) -> str:
    words = _days().get(language.split("-")[0].split("_")[0].lower()) or _days()[FALLBACK]
    local = ist_wall_clock(at)
    away = (local.date() - ist_wall_clock(now).date()).days
    near = {0: words["today"], 1: words["tomorrow"]}.get(away)
    day = near or f"{words['weekdays'][local.weekday()]} {local.day} {local:%B}"
    return f"{day}, {clock_words(local).lower()}"


__all__ = ["written_when"]
