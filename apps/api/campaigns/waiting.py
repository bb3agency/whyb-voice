"""Why a campaign put a person back to wait without ringing them, in the business's words.

The sentences live in `waiting_words.json` beside this module, so the wording changes without
a code change. A gate refusal carries its own sentence (`DispatchDecision.reason`), written for
the business already; it is used first, and the data file names the dispatcher's own rules.
"""

from __future__ import annotations

import json
from functools import cache
from importlib import resources
from typing import Any

from apps.api.compliance.pacing import PERSON_ON_A_CALL_RULE


@cache
def _words() -> dict[str, Any]:
    raw = resources.files(__package__).joinpath("waiting_words.json").read_text(encoding="utf-8")
    loaded: dict[str, Any] = json.loads(raw)
    return loaded


def waiting_reason(rule: str, given: str | None = None) -> str:
    """The sentence the people list shows for a person waiting under `rule`. The gate's own for
    somebody on a call says that they are on one now; it is read for half an hour after."""
    if given and rule != PERSON_ON_A_CALL_RULE:
        return given
    words = _words()
    return str(words["rules"].get(rule) or words["default"])


def named_reason(rule: str) -> str | None:
    """The sentence of a rule the data file names; None for any other."""
    said = _words()["rules"].get(rule)
    return None if said is None else str(said)


__all__ = ["named_reason", "waiting_reason"]
