"""How Pip's answer is laid out on WhatsApp (D-1320). The answer is the panel's; only this differs.

WhatsApp draws `*bold*`, `_italic_`, `~struck~`, monospace and "- " lists, and no table, heading
or link text (faq.whatsapp.com/539178204879377, read 28 Dec 2026). So bold is the only mark kept,
a table becomes one line a row, and a link is written out.

A long answer goes as several messages. A break is taken at the largest seam that fits: a blank
line, then a line, then a sentence, then a space, and never inside an amount, a phone number, a
time, an id or a web address, nor between a line that introduces a list and the list.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Final
from urllib.parse import urlencode

from apps.api.copilot.chart_spec import ChartSpec
from apps.api.copilot.whatsapp_words import say
from apps.api.core.console_links import CONSOLE_BASE
from apps.api.core.owner_text import group_indian, ist_day

#: Meta's ceilings (messages/text-messages, interactive-reply-buttons-messages,
#: interactive-cta-url-messages, interactive-list-messages, read 28 Dec 2026).
MAX_TEXT: Final = 4096
MAX_INTERACTIVE_BODY: Final = 1024
MAX_BUTTON: Final = 20
MAX_ROWS: Final = 10
MAX_ROW_TITLE: Final = 24
#: How much of an answer one message holds: a screenful or two on a phone, well under Meta's.
COMFORTABLE: Final = 1500
#: An answer longer than this many messages is finished in the dashboard.
MAX_MESSAGES: Final = 4
#: Rows of a chart or table written out; the link shows the rest.
CHART_LINES: Final = 6

_BOLD: Final = "\x01"
_MONEY_WORDS: Final = r"(?:\s?(?:lakhs?|crores?|rupees|paise))?"
#: What a break may not fall inside.
_WHOLE: Final = re.compile(
    r"https?://\S+"
    r"|(?:₹|\bRs\.?|\bINR)\s?\d[\d,]*(?:\.\d+)?" + _MONEY_WORDS + r"|\+?\d(?:[\d,.:/-]|\s(?=\d))*"
    r"(?:\s?(?:am|pm|AM|PM|IST|%|per cent|lakhs?|crores?|rupees|minutes?|days?|calls?|leads?))?"
    r"|\b[\w.-]*[A-Za-z][\w.-]*\d[\w-]*\b"
    r"|\*[^*\n]+\*"
)
_SENTENCE_END: Final = re.compile(r"(?<!\bRs)(?<!\bNo)(?<!\bMr)(?<!\bDr)(?<!\bMs)[.!?।]\s")
_TABLE_RULE: Final = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def _row(head: list[str], cells: list[str]) -> str:
    """One table row as a line: `- Monday: 42`, or `- Monday: Calls 42, Leads 7`."""
    first, rest = cells[0] if cells else "", cells[1:]
    if not rest:
        return f"- {first}"
    if len(rest) == 1:
        return f"- {first}: {rest[0]}"
    named = [
        f"{head[at + 1]} {cell}" if at + 1 < len(head) and head[at + 1] else cell
        for at, cell in enumerate(rest)
        if cell
    ]
    return f"- {first}: {', '.join(named)}"


def _untabled(lines: list[str]) -> Iterable[str]:
    at = 0
    while at < len(lines):
        if "|" in lines[at] and at + 1 < len(lines) and _TABLE_RULE.match(lines[at + 1]):
            head = _cells(lines[at])
            at += 2
            while at < len(lines) and "|" in lines[at]:
                yield _row(head, _cells(lines[at]))
                at += 1
            continue
        yield lines[at]
        at += 1


def to_whatsapp(answer: str) -> str:
    """Pip's answer with only the marks WhatsApp draws."""
    out: list[str] = []
    for line in _untabled(answer.replace("\r\n", "\n").split("\n")):
        text = line.rstrip()
        if text.strip().startswith("```"):
            continue
        heading = re.match(r"^\s{0,3}#{1,6}\s+(.*)$", text)
        if heading:
            bare = heading.group(1).replace("**", "").strip(" #")
            text = f"{_BOLD}{bare}{_BOLD}"
        text = re.sub(r"^(\s*)[*•+]\s+", r"\1- ", text)
        text = re.sub(r"!?\[([^\]]+)\]\((\S+?)\)", r"\1: \2", text)
        text = re.sub(r"\*\*\s*(.+?)\s*\*\*", rf"{_BOLD}\1{_BOLD}", text)
        text = re.sub(r"__\s*(.+?)\s*__", rf"{_BOLD}\1{_BOLD}", text)
        text = re.sub(r"(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])", r"\1", text)
        text = re.sub(r"(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)", r"\1", text)
        out.append(text.replace("`", ""))
    joined = "\n".join(out).replace(_BOLD, "*")
    return re.sub(r"\n{3,}", "\n\n", joined).strip()


def _introduces(text: str, at: int) -> bool:
    """Does the line that ends at `at` lead into what follows it?"""
    line = text[text.rfind("\n", 0, at) + 1 : at].strip()
    return line.endswith(":") or bool(re.fullmatch(r"\*[^*]+\*", line))


def _cut(text: str, limit: int) -> int:
    held = [m.span() for m in _WHOLE.finditer(text[: limit + 200])]

    def free(at: int) -> bool:
        return not any(start < at < end for start, end in held)

    window = text[: limit + 1]
    seams: list[list[int]] = [
        [m.start() for m in re.finditer(r"\n\n", window)],
        [m.start() for m in re.finditer(r"\n", window)],
        [m.end() - 1 for m in _SENTENCE_END.finditer(window)],
        [m.start() for m in re.finditer(r"\s", window)],
    ]
    # A tidy seam that leaves a scrap of a message is passed over for a smaller one further on.
    for least in (limit // 4, 1):
        for level, found in enumerate(seams):
            fits = [
                at
                for at in found
                if least <= at <= limit and free(at) and not (level < 2 and _introduces(text, at))
            ]
            if fits:
                return fits[-1]
    return limit


def split(text: str, limit: int = COMFORTABLE) -> list[str]:
    """`text` as messages of at most `limit` characters."""
    parts: list[str] = []
    rest = text.strip()
    while len(rest) > limit:
        cut = _cut(rest, limit)
        parts.append(rest[:cut].rstrip())
        rest = rest[cut:].lstrip()
    if rest:
        parts.append(rest)
    return parts


def console_link(slug: str, path: str = "", query: dict[str, str] | None = None) -> str:
    """A page of this account's own dashboard. It opens only for somebody signed in there."""
    tail = f"?{urlencode(query)}" if query else ""
    return f"{CONSOLE_BASE}/c/{slug}{path}{tail}"


def approvals_link(slug: str) -> str:
    return console_link(slug, "/assistant", {"tab": "approvals"})


def answer_messages(answer: str, *, slug: str) -> list[str]:
    """The answer as the messages to send, the last of them saying so when there is more."""
    parts = split(to_whatsapp(answer))
    if len(parts) > MAX_MESSAGES:
        rest = say("rest_there", link=console_link(slug, "/assistant"))
        parts = [*parts[: MAX_MESSAGES - 1], f"{parts[MAX_MESSAGES - 1]}\n\n{rest}"]
    return parts


def _number(value: str) -> Decimal:
    try:
        return Decimal(value)
    except InvalidOperation:
        return Decimal(0)


def _figure(value: str, unit: str) -> str:
    """A figure of a chart as a person writes it: `1,284`, `₹4,250.50`, `62%`."""
    try:
        number = Decimal(value)
    except InvalidOperation:
        return value
    whole, _, part = f"{abs(number):f}".partition(".")
    part = part.rstrip("0")
    if unit == "inr" and part:
        part = part.ljust(2, "0")
    shown = ("-" if number < 0 else "") + group_indian(whole) + (f".{part}" if part else "")
    if unit == "inr":
        return f"₹{shown}"
    if unit in ("minutes", "seconds"):
        return f"{shown} {unit[:3]}"
    return f"{shown}%" if unit == "percent" else shown


def _label(label: str) -> str:
    try:
        return ist_day(date.fromisoformat(label))
    except ValueError:
        return label


def _chart_lines(spec: ChartSpec) -> list[str]:
    if spec.kind == "table":
        head = [column.label for column in spec.columns]
        return [_row(head, row) for row in spec.rows[:CHART_LINES]]
    if spec.x is None:
        return [f"- {s.label}: {_figure(s.values[0], spec.unit)}" for s in spec.series if s.values]
    labels = spec.x.labels
    # A place where no series has a figure has nothing to say in words.
    filled = [at for at in range(len(labels)) if any(s.values[at] for s in spec.series)]
    if spec.x.bucket == "category":
        return [_chart_line(spec, at) for at in filled[:CHART_LINES]]
    # Over time, two points say most of what the drawing does: the highest and the latest.
    # Highest by all the series together, which is the height of the drawn bar.
    if not filled:
        return []
    totals = {at: sum((_number(s.values[at]) for s in spec.series), Decimal(0)) for at in filled}
    top, last = max(filled, key=totals.__getitem__), filled[-1]
    lines = [f"- Highest, {_chart_line(spec, top)[2:]}"]
    return lines if top == last else [*lines, f"- Latest, {_chart_line(spec, last)[2:]}"]


def _chart_line(spec: ChartSpec, at: int) -> str:
    assert spec.x is not None
    name = _label(spec.x.labels[at])
    if len(spec.series) == 1:
        return f"- {name}: {_figure(spec.series[0].values[at], spec.unit)}"
    # "" is a rate with nothing to work it out from (`chart_spec.ChartSeries`).
    parts = ", ".join(
        f"{s.label} {_figure(s.values[at], spec.unit)}" for s in spec.series if s.values[at]
    )
    return f"- {name}: {parts}"


def chart_message(spec: ChartSpec, *, slug: str) -> str:
    """A chart in words: its headline figure first, a few lines, how it was counted, the link."""
    figure = "" if spec.total is None else f": {_figure(spec.total, spec.unit)}"
    lines = [f"*{spec.title}{figure}*"]
    lines += _chart_lines(spec)
    lines += ["", spec.counted]
    link = (
        console_link(slug, spec.open.path, spec.open.query)
        if spec.open is not None
        else console_link(slug, "/assistant")
    )
    lines.append(say("see_chart", link=link))
    return "\n".join(lines).strip()


def clipped(text: str, limit: int) -> str:
    """`text` within `limit`, cut at a seam and marked, for the bodies Meta bounds tightly."""
    return text if len(text) <= limit else split(text, limit - 1)[0] + "…"


__all__ = [
    "COMFORTABLE",
    "MAX_BUTTON",
    "MAX_INTERACTIVE_BODY",
    "MAX_MESSAGES",
    "MAX_ROWS",
    "MAX_ROW_TITLE",
    "MAX_TEXT",
    "answer_messages",
    "approvals_link",
    "chart_message",
    "clipped",
    "console_link",
    "split",
    "to_whatsapp",
]
