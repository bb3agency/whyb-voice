"""What the caller told the agent, asked for on its own.

The after-call reading asks for a summary, the outcome, the goal, the moments and every detail in
one request. On three calls of 2 Jan 2027 it wrote a right summary and no detail at all, and asked
the same way again it answered the same. This asks for the details alone, as a list holding only
what was said, each with the line it was said on: a list has nothing to leave empty, and a value
cannot come without its line. `extraction.grounded` holds both readings to the same proof.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from itertools import combinations
from typing import Any, Final

from whyb_shared.calling_window import ist_wall_clock
from whyb_shared.extraction import (
    CALLER_LANGUAGE_KEY,
    NEED_KEY,
    OUTBOUND_NEED_REASON,
    ExtractionField,
    ExtractionSchemaSpec,
    caller_language_reason,
    cited_line,
    language_context,
    line_speakers,
    numbered_lines,
    numbered_transcript,
)
from whyb_shared.turn_checks import content_words, sound_key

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


def answers_another(
    spec: ExtractionSchemaSpec,
    values: Mapping[str, Any],
    evidence: Mapping[str, Any],
    transcript: str,
) -> set[str]:
    """The keys of `values` that hold what another detail was asked for: two of them rest on one
    line of the caller's in the same words, and what was being spoken of names the other. "Tomorrow
    at two", said of a visit, was filed as when they will buy as well (2 Jan 2027). Nothing where
    the talk names both or neither: which one they meant is then not known."""
    lines = numbered_lines(transcript)
    speakers = line_speakers(transcript)
    said: dict[int, list[tuple[str, set[str]]]] = {}
    for key, value in values.items():
        field = spec.field_by_key(key)
        cited = evidence.get(key)
        at = cited_line(cited[-1] if isinstance(cited, list) and cited else cited)
        if field is None or field.type in ("bool", "enum") or not isinstance(value, str):
            continue
        if at is not None and speakers.get(at) == "caller" and (words := content_words(value)):
            said.setdefault(at, []).append((key, words))
    wrong: set[str] = set()
    for at, held in said.items():
        before = [n for n in range(at - 1, 0, -1) if speakers[n] in ("caller", "agent")]
        talk = _sounds(" ".join(lines[n - 1].split(":", 1)[-1] for n in (at, *before[:2])))
        for (one, a), (other, b) in combinations(held, 2):
            if 2 * len(a & b) < min(len(a), len(b)):
                continue
            about_one, about_other = (len(_named(spec, key) & talk) for key in (one, other))
            if about_one != about_other:
                wrong.add(other if about_one > about_other else one)
    return wrong


def _named(spec: ExtractionSchemaSpec, key: str) -> set[str]:
    field = spec.field_by_key(key)
    return set() if field is None else _sounds(field.label)


def _sounds(text: str) -> set[str]:
    """How the words sound, so that "visit" in a detail's name is the one in a Telugu question. The
    s of "visit" is written as a z or a j in Indian letters, so the two are one here."""
    keys = (sound_key(word).replace("s", "g") for word in content_words(text))
    return {key for key in keys if len(key) > 2}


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


__all__ = [
    "ToldDetails",
    "answers_another",
    "details_prompt",
    "details_schema",
    "once_each",
    "told",
]
