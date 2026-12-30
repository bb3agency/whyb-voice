"""The WhatsApp message the people rung are sent, as the owner sees it before switching it on.

Made from the template itself (`owner_whatsapp_templates.json`), so the picture on the screen and
the message sent are one text. The caller is the template's own example, who is nobody."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Final

_TEMPLATES: Final = Path(__file__).with_name("owner_whatsapp_templates.json")


@lru_cache(maxsize=2)
def _template(key: str) -> dict[str, Any]:
    found: dict[str, Any] = json.loads(_TEMPLATES.read_text(encoding="utf-8"))["templates"][key]
    return found


def hand_over_preview(*, urgent: bool, business: str, reason: str | None) -> str:
    """`reason` is something that is urgent for this business. Without one an urgent message says
    what the sender says then (`workers/handoff_messages.whatsapp_variables`): the template's
    example is another trade's emergency."""
    template = _template("urgent_ringing" if urgent else "caller_ringing")
    _business, name, number, example = template["examples"]
    body = str(template["body"])
    why = (reason or "not given") if urgent else example
    # A real reason is a sentence of the agent's; a sign is a few words, often in lower case.
    why = why[:1].upper() + why[1:] if urgent and reason else why
    for at, value in enumerate((business, name, number, why), start=1):
        body = body.replace(f"{{{{{at}}}}}", str(value))
    return body


__all__ = ["hand_over_preview"]
