"""What the caller told the agent, asked for on its own.

The after-call reading asks for a summary, the outcome, the goal, the moments and every detail in
one request. On three calls of 2 Jan 2027 it wrote a right summary and no detail at all, and asked
the same way again it answered the same. This asks for the details alone, as a list holding only
what was said, each with the line it was said on: a list has nothing to leave empty, and a value
cannot come without its line. `extraction.grounded` holds both readings to the same proof.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from whyb_shared.calling_window import ist_wall_clock
from whyb_shared.extraction import (
    CALLER_LANGUAGE_KEY,
    NEED_KEY,
    OUTBOUND_NEED_REASON,
    ExtractionField,
    ExtractionSchemaSpec,
    caller_language_reason,
    language_context,
    numbered_transcript,
)

_KINDS: Final = {
    "number": "the figure as they said it, with its unit; a range as the range",
    "bool": "true or false",
    "date": "the date as YYYY-MM-DD",
}


@dataclass(frozen=True, slots=True)
class ToldDetails:
    """A reading in the shape the checks take: values by key, the lines each rests on, and the
    English of each."""

    values: dict[str, Any]
    evidence: dict[str, list[int]]
    in_english: dict[str, str]


def _asked(field: ExtractionField, languages: Sequence[str], outbound: bool) -> str:
    reason = field.reason.strip()
    if field.key == CALLER_LANGUAGE_KEY:
        reason = caller_language_reason(languages)
    elif field.key == NEED_KEY and outbound:
        reason = OUTBOUND_NEED_REASON
    kind = (
        f"write the one of these that means what they said: {', '.join(field.enum_values)}"
        if field.type == "enum" and field.enum_values
        else _KINDS.get(field.type, "")
    )
    about = "; ".join(part for part in (reason, kind) if part)
    return f"- {field.key}: {field.label}" + (f" ({about})" if about else "")


def details_prompt(
    spec: ExtractionSchemaSpec,
    transcript: str,
    *,
    languages: Sequence[str] = (),
    called_at: datetime | None = None,
    outbound: bool = False,
    in_english: bool = False,
) -> str:
    day = (
        f" The call was on {ist_wall_clock(called_at):%A %d %B %Y}."
        if called_at is not None
        else ""
    )
    english = (
        '  "english": the same in short plain English, every figure, day and time kept.\n'
        if in_english
        else ""
    )
    return (
        "List what the caller told the agent on this phone call.\n"
        f"{language_context(languages)}{day}\n\n"
        "The details to look for:\n"
        + "\n".join(_asked(field, languages, outbound) for field in spec.fields)
        + '\n\nReturn ONLY JSON: {"details": [...]}, one entry for each detail the caller gave:\n'
        '  "key": its key from the list above.\n'
        '  "line": the [number] of the caller\'s line that says it.\n'
        '  "value": what they said, in a few of their own words, or the choice that means it.\n'
        f"{english}"
        "Go through the caller's lines one by one. A short answer answers the question the agent "
        "asked just before it. When they changed their mind, give the last answer.\n"
        "Each thing they said goes under the one detail it answers, and a time belongs to what it "
        "was said of: when they plan to buy is not when they can come or be called. Saying yes to "
        "why the agent rang gives no detail.\n"
        "Leave out a detail they did not give. What only the agent said is not a detail, and a no "
        "to something is not a yes. Never guess.\n\n"
        f"{numbered_transcript(transcript)}\n\n"
        "End of the call. Return only the JSON."
    )


def details_schema(spec: ExtractionSchemaSpec, *, in_english: bool = False) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "key": {"type": "string", "enum": [field.key for field in spec.fields]},
        "line": {"type": "integer"},
        "value": {"type": "string"},
    }
    if in_english:
        entry["english"] = {"type": "string"}
    return {
        "type": "object",
        "properties": {
            "details": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": entry,
                    "required": list(entry),
                    "additionalProperties": False,
                },
            }
        },
        "required": ["details"],
        "additionalProperties": False,
    }


def once_each(found: ToldDetails, own: Collection[str]) -> ToldDetails:
    """`found` without what stands under one of the business's own details (`own`) and again, from
    the same line in the same words, under one every call may carry: "in three or four months" was
    filed as when they will buy and as when to ring them (2 Jan 2027)."""
    held = {
        (str(found.evidence[key]), str(found.values[key])) for key in own if key in found.values
    }
    twice = {
        key
        for key in found.values
        if key not in own and (str(found.evidence[key]), str(found.values[key])) in held
    }
    return ToldDetails(
        {k: v for k, v in found.values.items() if k not in twice},
        {k: v for k, v in found.evidence.items() if k not in twice},
        {k: v for k, v in found.in_english.items() if k not in twice},
    )


def told(raw: Any) -> ToldDetails:
    """The entries that name a detail, a line and a value; the last of a key stands."""
    out = ToldDetails({}, {}, {})
    entries = raw.get("details") if isinstance(raw, dict) else None
    for entry in entries if isinstance(entries, list) else ():
        if not isinstance(entry, dict) or not isinstance(entry.get("key"), str):
            continue
        key, value = entry["key"], entry.get("value")
        if value is None or isinstance(value, (dict, list)) or not str(value).strip():
            continue
        out.values[key] = value
        out.evidence[key] = [entry.get("line")]  # type: ignore[list-item]
        out.in_english.pop(key, None)
        if isinstance(entry.get("english"), str):
            out.in_english[key] = entry["english"]
    return out


__all__ = ["ToldDetails", "details_prompt", "details_schema", "once_each", "told"]
