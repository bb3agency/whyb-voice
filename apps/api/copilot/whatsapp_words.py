"""Pip's own words on WhatsApp, and the short answers it understands there without a model.

Both are read from `whyb_shared/pip_whatsapp.json` (founder rule: words live in data files). A
reply with a blank nobody filled raises where it is composed, so a test finds it, not a person.
"""

from __future__ import annotations

import json
import re
import unicodedata
from functools import cache
from importlib import resources
from typing import Any, Literal

from apps.api.core.console_links import CONSOLE_BASE

Answer = Literal["yes", "no", "switch"]


@cache
def _file() -> dict[str, Any]:
    raw = resources.files("whyb_shared").joinpath("pip_whatsapp.json").read_text(encoding="utf-8")
    loaded: dict[str, Any] = json.loads(raw)
    return loaded


def _plain(text: str) -> str:
    """Letters and single spaces, so "Yes!" and "yes" are one answer in any script."""
    kept = "".join(
        ch if unicodedata.category(ch)[0] in "LM" or ch == "'" else " " for ch in text.casefold()
    )
    return re.sub(r"\s+", " ", kept).strip()


@cache
def _answers() -> dict[str, Answer]:
    kinds: tuple[Answer, ...] = ("yes", "no", "switch")
    return {_plain(word): kind for kind in kinds for word in _file()[kind]}


def short_answer(text: str) -> Answer | None:
    """What a message says when it is nothing but one of the listed answers."""
    return _answers().get(_plain(text)) if len(text) <= 40 else None


def say(key: str, **blanks: object) -> str:
    """One of Pip's own sentences there."""
    template: str = _file()["replies"][key]
    return template.format(**{"console": CONSOLE_BASE.removeprefix("https://"), **blanks})


__all__ = ["Answer", "say", "short_answer"]
