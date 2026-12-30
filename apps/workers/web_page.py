"""One web page as the words a caller could be told (D-1348): `read_page`.

A page is first read into a light tree, because what is furniture can only be said of a whole
part: a `<form>` is a contact form on one site and, on every ASP.NET site, the frame around the
entire page. What goes is the menus, the sign-in boxes, the forms, the pop-ups, the cookie notices
and the hidden parts. What stays although it looks like furniture:

* a part that holds the page itself (its `<main>`, or more than half of its words);
* a part a visitor opens with a tap (a question's answer, a tab of prices), hidden or not;
* the telephone, email, address and hours in the header, the footer and the menus, which the page
  says nowhere else. They are read first, with the page's schema.org data, and end the page as one
  "Contact" block.

When too little is left, the page is read whole (`_too_little`): furniture among the words is
better than a price nobody can be told. The words that name furniture are data
(`whyb_shared/page_words.json`).

A list of short values in a `<table>` keeps each value under its column's name, a line break stays
a line of its paragraph, a short list item is one line, and a sentence a designer cut into two
boxes is joined again (`_runs_on`).
"""

from __future__ import annotations

import json
import re
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass, field
from functools import lru_cache
from html.parser import HTMLParser
from typing import Any, Final
from urllib.parse import unquote

from whyb_shared import page_words
from whyb_shared.document_ingest import MAX_ROWS_PER_TABLE

#: Elements whose text is never shown on a page.
_NEVER_SHOWN: Final = frozenset(
    {
        "script", "style", "noscript", "template", "svg", "title", "iframe", "object", "canvas",
        "video", "audio", "math",
    }
)  # fmt: skip
_VOID: Final = frozenset(
    {
        "area", "base", "br", "col", "embed", "frame", "hr", "img", "input", "link", "meta",
        "param", "source", "track", "wbr",
    }
)  # fmt: skip
_HEADINGS: Final = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
_CELLS: Final = frozenset({"td", "th"})
_LISTS: Final = frozenset({"ul", "ol", "menu", "dl"})
#: Elements that start a paragraph of their own.
_BLOCKS: Final = _HEADINGS | _CELLS | _LISTS | frozenset(
    {
        "p", "div", "section", "article", "table", "tr", "hr", "header", "footer", "main", "nav",
        "aside", "blockquote", "pre", "dt", "figure", "figcaption", "address", "caption", "option",
        "button", "form", "fieldset", "legend", "details", "summary", "center", "body", "dialog",
        "thead", "tbody", "tfoot", "li", "dd",
    }
)  # fmt: skip
#: Elements that hold what a visitor types or picks, never what the page says.
_FIELDS: Final = frozenset({"select", "option", "optgroup", "textarea", "datalist", "input"})

#: What a new element closes, and where the looking stops (the HTML standard's optional end tags,
#: html.spec.whatwg.org, "Optional tags", and its rule for an open `a`). Without it a hidden `<li>`
#: with no end tag would hide every item after it.
_CLOSES: Final[dict[str, tuple[frozenset[str], frozenset[str]]]] = {
    "li": (frozenset({"li"}), frozenset({"ul", "ol", "menu"})),
    "dt": (frozenset({"dt", "dd"}), frozenset({"dl"})),
    "dd": (frozenset({"dt", "dd"}), frozenset({"dl"})),
    "td": (_CELLS, frozenset({"tr", "table"})),
    "th": (_CELLS, frozenset({"tr", "table"})),
    "tr": (frozenset({"tr"}), frozenset({"table"})),
    "tbody": (frozenset({"tbody", "thead", "tfoot"}), frozenset({"table"})),
    "tfoot": (frozenset({"tbody", "thead", "tfoot"}), frozenset({"table"})),
    "option": (frozenset({"option"}), frozenset({"select", "datalist"})),
    # No link holds a link: one left open would say the words of every link after it. Not reached
    # for through a box, which would end with it.
    "a": (frozenset({"a"}), _BLOCKS),
}
_ENDS_P: Final = (
    frozenset({"p"}),
    frozenset({"button", "table", "td", "th", "caption", "object", "li"}),
)
#: An end tag does not reach out of a cell or a table for its element.
_SCOPE: Final = frozenset({"td", "th", "caption", "table"})
#: How far up an element is looked for: more than any page is deep, and a bound on one built to be.
_LOOK_UP: Final = 256
#: Past this many elements the page is read as it comes, without the tree.
_MOST_ELEMENTS: Final = 150_000

_HOLDS_MAIN: Final = 1
_HOLDS_H1: Final = 2
_HOLDS_LIST: Final = 4
_HOLDS_FRAME: Final = 8


class _Node:
    __slots__ = ("attrs", "chars", "children", "drop", "edge", "holds", "parent", "tag")

    def __init__(self, tag: str, attrs: dict[str, str], parent: _Node | None) -> None:
        self.tag = tag
        self.attrs = attrs
        self.parent = parent
        self.children: list[_Node | str] = []
        #: The characters it shows, spaces and fields left out.
        self.chars = 0
        self.holds = 0
        self.drop = ""
        self.edge = False


class _TooManyElementsError(Exception):
    pass


class _Tree(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _Node("", {}, None)
        self.nodes: list[_Node] = [self.root]
        self._open: list[_Node] = [self.root]
        self._count: Counter[str] = Counter()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if len(self.nodes) >= _MOST_ELEMENTS:
            raise _TooManyElementsError
        if tag in _CLOSES:
            self._close(*_CLOSES[tag])
        if tag in _BLOCKS:
            self._close(*_ENDS_P)
        node = _Node(tag, {name: value or "" for name, value in attrs}, self._open[-1])
        self._open[-1].children.append(node)
        self.nodes.append(node)
        if tag not in _VOID:
            self._open.append(node)
            self._count[tag] += 1

    def handle_endtag(self, tag: str) -> None:
        if not self._count[tag]:
            return
        table_part = tag in _SCOPE or tag in ("tr", "tbody", "thead", "tfoot")
        for back in range(1, min(len(self._open), _LOOK_UP) + 1):
            above = self._open[-back].tag
            if above == tag:
                self._pop(back)
                return
            # `</b>` after a `<div>` opened inside it ends the bold, not the box.
            if (above in _SCOPE and not table_part) or (above in _BLOCKS and tag not in _BLOCKS):
                return

    def handle_data(self, data: str) -> None:
        self._open[-1].children.append(data)

    def _close(self, ends: frozenset[str], stops: frozenset[str]) -> None:
        if not any(self._count[tag] for tag in ends):
            return
        for back in range(1, min(len(self._open), _LOOK_UP) + 1):
            above = self._open[-back].tag
            if above in ends:
                self._pop(back)
                return
            if above in stops:
                return

    def _pop(self, how_many: int) -> None:
        for node in self._open[-how_many:]:
            self._count[node.tag] -= 1
        del self._open[-how_many:]


#: A cell past this many characters is a part of the page's layout, not a value in a list.
_CELL_CHARS: Final = 200
#: The columns kept of one row: no price list has more, and cells that say they cover many rows
#: and columns would otherwise make a small page a very large table.
_ROW_CELLS: Final = 60


@dataclass(slots=True)
class _HtmlTable:
    """A table being read. `began` is where its text starts among the page's paragraphs."""

    began: int
    rows: list[list[str]] = field(default_factory=list)
    #: A column whose cell above reaches down into the next rows: rows left, and its words.
    held: dict[int, tuple[int, str]] = field(default_factory=dict)
    #: (columns, rows) the open cell covers, None between cells.
    open: tuple[int, int] | None = None
    words: list[str] = field(default_factory=list)
    #: What stands in the table and in no cell: its caption.
    outside: list[str] = field(default_factory=list)
    holds_table: bool = False

    def new_row(self) -> None:
        self.close_cell()
        self.rows.append([])
        self._held_cells()

    def new_cell(self, columns: int, rows: int) -> None:
        self.close_cell()
        if not self.rows:
            self.new_row()
        self.open, self.words = (columns, rows), []

    def close_cell(self) -> None:
        if self.open is None:
            return
        (columns, rows), self.open = self.open, None
        row, words = self.rows[-1], " ".join("".join(self.words).split())
        for extra in range(min(columns, _ROW_CELLS - len(row))):
            shown = "" if extra else words
            if rows > 1:
                self.held[len(row)] = (rows - 1, shown)
            row.append(shown)
        self._held_cells()

    def _held_cells(self) -> None:
        row = self.rows[-1]
        while (held := self.held.get(len(row))) is not None:
            left, words = held
            if left > 1:
                self.held[len(row)] = (left - 1, words)
            else:
                del self.held[len(row)]
            row.append(words)

    def is_list(self) -> bool:
        """Rows of short values under each other, rather than a page laid out in a table."""
        return (
            not self.holds_table
            and len(self.rows) <= MAX_ROWS_PER_TABLE
            and any(sum(map(bool, row)) > 1 for row in self.rows)
            and all(len(cell) <= _CELL_CHARS for row in self.rows for cell in row)
        )


def _span(attrs: dict[str, str], name: str) -> int:
    stated = attrs.get(name) or ""
    return max(1, min(int(stated), _ROW_CELLS)) if stated.isdecimal() else 1


#: How the next words are apart from the last ones.
_JOINED, _SPACE, _LINE, _PARAGRAPH = 0, 1, 2, 3


@dataclass(slots=True)
class _Paragraph:
    #: The element whose break it began after.
    after: str
    #: Each line's words, and the element whose break it began after.
    lines: list[tuple[str, list[str]]] = field(default_factory=lambda: [("", [])])
    #: A table, its lines already made.
    table: str | None = None
    #: The characters of it that are the words of a link.
    linked: int = 0
    heading: bool = False
    main_heading: bool = False
    address: bool = False

    def said(self) -> str:
        if self.table is not None:
            return self.table
        joined: list[str] = []
        for cut_by, words in self.lines:
            if not (line := " ".join("".join(words).split())):
                continue
            if joined and _runs_on(joined[-1], line, cut_by=cut_by):
                joined[-1] = f"{joined[-1]} {line}"
            else:
                joined.append(line)
        return "\n".join(joined)


#: The most words of a piece cut off its sentence: a real paragraph is longer.
_CUT_PIECE_WORDS: Final = 12
#: Boxes that cut a sentence for its looks alone.
_CUTS: Final = frozenset({"div", "br", "section", "figure", "center"})
#: What is whole by itself, whatever word it ends or begins with.
_WHOLE: Final = frozenset({"li", "dd", "dt"}) | _CELLS


def _runs_on(before: str, after: str, *, cut_by: str) -> bool:
    """Is `after` the rest of what `before` began? A designer's "Ongoing and" above "Upcoming", or
    "₹2,500" above "per night"."""
    words = before.split()
    if cut_by in _WHOLE or "\n" in before or len(words) > _CUT_PIECE_WORDS:
        return False
    if before[-1] in ".!?:;\u0964":
        return False
    if words[-1].casefold() in page_words.items("runs_on") and len(words) > 1:
        return True
    return cut_by in _CUTS and after[0].isascii() and after[0].islower()


class _Words:
    """The paragraphs of a page, from its elements as they open and close."""

    def __init__(self) -> None:
        self.paragraphs: list[_Paragraph] = []
        self._gap = _PARAGRAPH
        self._after = ""
        #: Line breaks since the last words: two make a paragraph.
        self._breaks = 0
        #: The furthest apart words may be inside the elements now open.
        self._most: list[int] = [_PARAGRAPH]
        self._tables: list[_HtmlTable] = []
        self._links = self._heads = self._main_heads = self._addresses = 0

    def opens(self, node: _Node) -> None:
        tag = node.tag
        self._breaks_at(tag)
        if tag == "a":
            self._links += 1
        elif tag in _HEADINGS:
            self._heads += 1
            self._main_heads += tag == "h1"
        elif tag == "address":
            self._addresses += 1
        if (most := _most_apart(node)) is not None:
            self._most.append(min(most, self._most[-1]))
        if tag == "table":
            if self._tables:
                self._tables[-1].holds_table = True
            self._gap = _PARAGRAPH
            self._tables.append(_HtmlTable(began=len(self.paragraphs)))
        elif self._tables and tag == "tr":
            self._tables[-1].new_row()
        elif self._tables and tag in _CELLS:
            self._tables[-1].new_cell(_span(node.attrs, "colspan"), _span(node.attrs, "rowspan"))

    def closes(self, node: _Node) -> None:
        tag = node.tag
        if tag == "a":
            self._links -= 1
        elif tag in _HEADINGS:
            self._heads -= 1
            self._main_heads -= tag == "h1"
        elif tag == "address":
            self._addresses -= 1
        if _most_apart(node) is not None:
            self._most.pop()
        if tag not in _VOID:
            self._breaks_at(tag)
        if tag == "table":
            self._table_read(self._tables.pop())

    def says(self, data: str) -> None:
        if self._tables:
            table = self._tables[-1]
            (table.outside if table.open is None else table.words).append(data)
        if not data.strip():
            if self.paragraphs and data:
                self.paragraphs[-1].lines[-1][1].append(" ")
            return
        if self._gap == _PARAGRAPH or not self.paragraphs or self.paragraphs[-1].table is not None:
            self.paragraphs.append(_Paragraph(self._after))
        elif self._gap == _LINE:
            self.paragraphs[-1].lines.append((self._after, []))
        elif self._gap == _SPACE:
            self.paragraphs[-1].lines[-1][1].append(" ")
        paragraph = self.paragraphs[-1]
        paragraph.lines[-1][1].append(data)
        if self._links:
            paragraph.linked += len(data.strip())
        paragraph.heading = paragraph.heading or bool(self._heads)
        paragraph.main_heading = paragraph.main_heading or bool(self._main_heads)
        paragraph.address = paragraph.address or bool(self._addresses)
        self._gap, self._breaks = _JOINED, 0

    def takes(self, paragraphs: list[_Paragraph]) -> None:
        """Paragraphs already made, in the place of the element they were made from."""
        self.paragraphs += paragraphs
        self._gap = _PARAGRAPH

    def _breaks_at(self, tag: str) -> None:
        if tag == "br":
            self._breaks += 1
            wanted = _LINE if self._breaks == 1 else _PARAGRAPH
        elif tag in ("li", "dd"):
            wanted = _LINE
        elif tag in _BLOCKS:
            wanted = _PARAGRAPH
        else:
            return
        wanted = min(wanted, self._most[-1])
        if wanted >= self._gap:
            self._gap, self._after = wanted, tag
        if self._tables and self._tables[-1].open is not None:
            self._tables[-1].words.append(" ")

    def _table_read(self, table: _HtmlTable) -> None:
        """A list keeps each value under its column's name, a row to a line, as the same list in
        a spreadsheet does; what stood in no cell (a caption) stays before it."""
        from apps.workers.document_text import render_table

        table.close_cell()
        self._gap = _PARAGRAPH
        if not table.is_list():
            return
        del self.paragraphs[table.began :]
        if (caption := "".join(table.outside)).strip():
            self.paragraphs.append(_Paragraph("caption", [("", [caption])]))
        self.paragraphs.append(_Paragraph("table", table=render_table(table.rows)[0]))

    def said(self) -> list[str]:
        out: list[str] = []
        after_table = True
        for paragraph in self.paragraphs:
            if not (words := paragraph.said()):
                continue
            is_table = paragraph.table is not None
            if (
                out
                and not (is_table or after_table)
                and _runs_on(out[-1], words, cut_by=paragraph.after)
            ):
                out[-1] = f"{out[-1]} {words}"
            else:
                out.append(words)
            after_table = is_table
        return out


#: A list item, a link or a heading up to this long is one line, whatever boxes are inside it.
_ONE_LINE_CHARS: Final = 160
#: A list item up to this long is lines of the list's own paragraph.
_FEW_LINES_CHARS: Final = 400


def _most_apart(node: _Node) -> int | None:
    if node.tag in _HEADINGS or (node.tag == "a" and node.chars <= _ONE_LINE_CHARS // 2):
        return _SPACE
    if node.tag in ("li", "dd", "dt") and node.chars <= _FEW_LINES_CHARS:
        nested = node.holds & _HOLDS_LIST
        return _SPACE if node.chars <= _ONE_LINE_CHARS and not nested else _LINE
    return None


#: What a part of a page is, by its class and id names.
_FURNITURE, _TAP, _EDGE = 1, 2, 4


@lru_cache(maxsize=4096)
def _named(names: str) -> int:
    said = [page_words.spoken(name) for name in names.split()]
    together = "\n".join(said)
    found = 0
    if page_words.phrases("furniture").search(together):
        found |= _FURNITURE
    if page_words.phrases("opens_on_a_tap").search(together):
        found |= _TAP
    if any(name in page_words.spoken_items("page_edges") for name in said):
        found |= _EDGE
    return found


def _names(node: _Node) -> int:
    names = f"{node.attrs.get('class', '')} {node.attrs.get('id', '')}"
    return _named(names) if names.strip() else 0


_NOT_DISPLAYED: Final = re.compile(r"(?:display\s*:\s*none|visibility\s*:\s*hidden)", re.IGNORECASE)
_MENU_ROLES: Final = frozenset({"navigation", "menu", "menubar", "search"})
_POPUP_ROLES: Final = frozenset({"dialog", "alertdialog"})


def _hidden(node: _Node) -> bool:
    attrs = node.attrs
    return (
        ("hidden" in attrs and attrs["hidden"].lower() not in ("until-found", "false"))
        or attrs.get("aria-hidden", "").lower() == "true"
        or bool(_NOT_DISPLAYED.search(attrs.get("style", "")))
    )


def _drops(node: _Node, *, page_chars: int, tapped: set[str]) -> str:
    """Why this part of the page is not something it says, or ""."""
    tag, attrs, role = node.tag, node.attrs, node.attrs.get("role", "").lower()
    if tag in _NEVER_SHOWN or tag in _FIELDS:
        return "field"
    if tag in ("html", "body", "main", ""):
        return ""
    named = _names(node)
    if tag == "button":
        # The question of an accordion is a button; "Send" and "Book now" are only that.
        asks = "aria-controls" in attrs or "aria-expanded" in attrs or bool(named & _TAP)
        return "" if asks else "field"
    if node.holds & _HOLDS_MAIN:
        return ""
    if tag == "nav" or role in _MENU_ROLES:
        return "" if named & _TAP else "menu"
    if node.chars * 2 > page_chars:
        return ""
    if tag == "dialog" or role in _POPUP_ROLES or attrs.get("aria-modal", "").lower() == "true":
        return "popup"
    if tag == "form":
        # An ASP.NET page is one form from its header to its footer.
        return "" if node.holds & (_HOLDS_FRAME | _HOLDS_H1) else "form"
    if named & _TAP or role in ("tabpanel", "tablist"):
        return ""
    if named & _FURNITURE and not node.holds & _HOLDS_H1:
        return "furniture"
    if attrs.get("id", "") in tapped:
        return ""
    return "hidden" if _hidden(node) else ""


def _is_edge(node: _Node, *, page_chars: int, inside: set[str]) -> bool:
    """The page's own header or footer, rather than an article's."""
    if node.holds & _HOLDS_MAIN or node.chars * 2 > page_chars or inside & {"main", "article"}:
        return False
    role = node.attrs.get("role", "").lower()
    if node.tag == "footer" or role in ("banner", "contentinfo"):
        return True
    if "section" in inside:
        return False
    if node.tag == "header":
        return True
    return node.tag in ("div", "section", "table", "td") and bool(_names(node) & _EDGE)


def _walk(top: _Node) -> Iterator[tuple[bool, _Node | str]]:
    """`(it closes, what)` for everything in `top` in page order, without recursion: a page built
    to be deep would otherwise end the reading. `send(True)` passes over what an element holds."""
    stack: list[tuple[bool, _Node | str]] = [(False, top)]
    while stack:
        closes, at = stack.pop()
        over = yield closes, at
        if closes or isinstance(at, str):
            continue
        stack.append((True, at))
        if not over:
            stack.extend((False, child) for child in reversed(at.children))


def _read(
    top: _Node,
    *,
    whole: bool,
    edges: dict[int, list[_Paragraph]] | None = None,
    most: int | None = None,
) -> _Words:
    """The words of `top`. `whole`: with its furniture; what is never shown is left out always.
    `most`: stop after this many elements and pieces of text."""
    words = _Words()
    walk = _walk(top)
    over: bool | None = None
    seen = 0
    while True:
        seen += 1
        if most is not None and seen > most:
            return words
        try:
            closes, at = walk.send(over)  # type: ignore[attr-defined]
        except StopIteration:
            return words
        over = False
        if isinstance(at, str):
            words.says(at)
        elif at.tag in _NEVER_SHOWN or (not whole and at.drop and at is not top):
            over = True
        elif edges is not None and at.edge:
            over = True
            if not closes:
                words.takes(edges.get(id(at), []))
        elif closes:
            words.closes(at)
        else:
            words.opens(at)


# --- telephone, email, address and hours -------------------------------------------------

_PHONE: Final = re.compile(r"(?<![\w/])(?<!\d[.\-])(?:\+|\()?\d[\d\s().\-]{6,40}\d(?!\w)")
#: One mobile number of several written with nothing but a space between them.
_MOBILE: Final = re.compile(r"(?:\+?91[\s\-]?)?[6-9]\d{4}[\s\-]?\d{5}(?!\d)")
#: Looked for only where a word begins, and 64 characters are the most before the `@` (RFC 5321
#: 4.5.3.1.1): from every character of one endless word, a page would take hours to look through.
_EMAIL: Final = re.compile(r"(?<![\w.+\-])[\w.+\-]{1,64}@[\w\-]+(?:\.[\w\-]+)+")
#: An Indian postal code: six digits, often written three and three.
_PIN: Final = re.compile(r"(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)")
_CLOCK: Final = r"\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]\.?\s?m\.?)"
_HOURS: Final = re.compile(
    rf"(?:{_CLOCK}|\d{{1,2}}[:.]\d{{2}})\s*(?:-|\u2013|\u2014|to|till|until)\s*"
    rf"(?:{_CLOCK}|\d{{1,2}}[:.]\d{{2}})",
    re.IGNORECASE,
)
#: "2000-1999-1998" is as long as a telephone number.
_YEARS: Final = re.compile(r"(?:19|20)\d\d(?:\D+(?:19|20)\d\d)+")
#: "Phone:" with the number taken out from after it.
_BARE_LABEL: Final = re.compile(r"(?:^|(?<=[\s,|]))[^\s:,|]{1,12}\s?:\s*(?=$|[,|]|\S{1,12}\s?:)")
_MOST_OF: Final = {"phones": 10, "emails": 6, "addresses": 10, "hours": 14}
#: The different numbers, and addresses, taken out of one line: each is another pass over it.
_MOST_A_LINE: Final = 40
#: An address longer than this is a paragraph that names a place.
_ADDRESS_CHARS: Final = 300


def _digits(value: str) -> str:
    return "".join(ch for ch in value if ch.isdecimal())


def _is_phone(value: str) -> bool:
    return 10 <= len(_digits(value)) <= 13 and not _YEARS.fullmatch(value)


def _phones_in(line: str) -> list[str]:
    found: list[str] = []
    for match in _PHONE.finditer(line):
        value = match.group(0)
        found += [value] if len(_digits(value)) <= 13 else _MOBILE.findall(value)
    return [value for value in found if _is_phone(value)]


@dataclass(slots=True)
class _Contact:
    phones: dict[str, str] = field(default_factory=dict)
    emails: dict[str, str] = field(default_factory=dict)
    addresses: dict[str, str] = field(default_factory=dict)
    hours: dict[str, str] = field(default_factory=dict)

    def phone(self, value: str) -> None:
        value = " ".join(value.split()).strip(" -.")
        if _is_phone(value):
            self.phones.setdefault(_digits(value)[-10:], value)

    def email(self, value: str) -> None:
        if found := _EMAIL.search(value):
            self.emails.setdefault(found.group(0).casefold(), found.group(0))

    def address(self, value: str) -> None:
        value = " ".join(value.split()).strip(" ,|-")
        # A place's name alone ("Andhra Pradesh") is where, not an address.
        if len(value.split()) > 3 or any(ch.isdigit() for ch in value):
            self.addresses.setdefault(page_words.spoken(value), value[:_ADDRESS_CHARS])

    def hour(self, value: str) -> None:
        value = " ".join(value.split()).strip(" ,|")
        if value:
            self.hours.setdefault(page_words.spoken(value), value[:_ADDRESS_CHARS])

    def takes(self, paragraph: _Paragraph, words: str) -> list[str]:
        """Take what `words` says of reaching the business; the lines that are left."""
        left: list[str] = []
        for line in words.split("\n"):
            numbers = list(dict.fromkeys(_phones_in(line)))[:_MOST_A_LINE]
            emails = list(dict.fromkeys(_EMAIL.findall(line)))[:_MOST_A_LINE]
            for number in numbers:
                self.phone(number)
                line = line.replace(number, " ")
            for email in emails:
                self.email(email)
                line = line.replace(email, " ")
            line = " ".join(line.split())
            if numbers or emails:
                line = _BARE_LABEL.sub("", line).strip(" ,|-")
                if len(line.split()) < 3:
                    continue
            if _HOURS.search(line) and len(line) <= _ADDRESS_CHARS:
                self.hour(line)
            elif line:
                left.append(line)
        rest = ", ".join(line.rstrip(",") for line in left)
        placed = _PIN.search(rest) or (paragraph.address and any(ch.isdigit() for ch in rest))
        if placed and len(rest) <= _ADDRESS_CHARS and len(rest.split()) > 2:
            self.address(rest)
            return []
        return left

    def block(self, said: str) -> str:
        """What the page does not say already, as one block."""
        digits, spoken, folded = _digits(said), page_words.spoken(said), said.casefold()
        phones = [value for key, value in self.phones.items() if key not in digits]
        emails = [value for key, value in self.emails.items() if key not in folded]
        places = [value for key, value in self.addresses.items() if key not in spoken]
        hours = [value for key, value in self.hours.items() if key not in spoken]
        lines = [
            *([f"Telephone: {', '.join(phones[: _MOST_OF['phones']])}"] if phones else []),
            *([f"Email: {', '.join(emails[: _MOST_OF['emails']])}"] if emails else []),
            *(f"Address: {place}" for place in places[: _MOST_OF["addresses"]]),
            *([f"Opening hours: {'; '.join(hours[: _MOST_OF['hours']])}"] if hours else []),
        ]
        return "\n".join(["Contact", *lines]) if lines else ""


#: schema.org's two-letter days, as `openingHours` writes them ("Mo-Fr 09:00-20:00").
_DAYS: Final = {
    "Mo": "Monday", "Tu": "Tuesday", "We": "Wednesday", "Th": "Thursday", "Fr": "Friday",
    "Sa": "Saturday", "Su": "Sunday",
}  # fmt: skip
_DAY: Final = re.compile(rf"\b({'|'.join(_DAYS)})\b")
#: How much of a page's structured data is looked through.
_MOST_THINGS: Final = 2_000


def _text_of(value: Any) -> str:
    return " ".join(str(value).split()) if isinstance(value, str | int) else ""


def _all_of(value: Any) -> list[Any]:
    return value if isinstance(value, list) else [] if value is None else [value]


def _from_structured_data(contact: _Contact, sources: list[str]) -> None:
    """The business as its page's schema.org data gives it (JSON-LD). By what a thing holds rather
    than by its type: LocalBusiness has over a hundred sorts (Dentist, Bakery, a new one each
    year), and the few sorts of thing whose address is not the business's are data."""
    for source in sources:
        try:
            things: list[Any] = [json.loads(source)]
        except (ValueError, RecursionError):
            continue
        seen = 0
        while things and seen < _MOST_THINGS:
            seen += 1
            thing = things.pop()
            if isinstance(thing, list):
                things += thing
            if not isinstance(thing, dict):
                continue
            things += [held for held in thing.values() if isinstance(held, dict | list)]
            sorts = {
                _text_of(sort).rsplit("/", 1)[-1].casefold() for sort in _all_of(thing.get("@type"))
            }
            if not sorts or sorts & page_words.items("not_the_business"):
                continue
            for number in _all_of(thing.get("telephone")):
                contact.phone(_text_of(number))
            for email in _all_of(thing.get("email")):
                contact.email(_text_of(email))
            for place in _all_of(thing.get("address")):
                if isinstance(place, dict):
                    parts = ("streetAddress", "addressLocality", "addressRegion", "postalCode")
                    place = ", ".join(said for key in parts if (said := _text_of(place.get(key))))
                contact.address(_text_of(place))
            for hours in _all_of(thing.get("openingHours")):
                contact.hour(_DAY.sub(lambda m: _DAYS[m.group(1)], _text_of(hours)))
            for hours in _all_of(thing.get("openingHoursSpecification")):
                if isinstance(hours, dict):
                    contact.hour(_opening(hours))


def _opening(hours: dict[str, Any]) -> str:
    days = [_text_of(day).rsplit("/", 1)[-1] for day in _all_of(hours.get("dayOfWeek"))]
    opens, closes = _text_of(hours.get("opens"))[:5], _text_of(hours.get("closes"))[:5]
    if not days or not opens or not closes:
        return ""
    week = list(_DAYS.values())
    said = ", ".join(days)
    if len(days) > 2 and days[0] in week and days == week[week.index(days[0]) :][: len(days)]:
        said = f"{days[0]} to {days[-1]}"
    return f"{said} {'closed' if opens == closes else f'{opens} to {closes}'}"


def _is_rights_line(line: str) -> bool:
    return "\u00a9" in line or bool(
        page_words.phrases("rights_lines").search(page_words.spoken(line))
    )


def _kept_of_edge(paragraphs: list[_Paragraph], contact: _Contact) -> list[_Paragraph]:
    """What a header or a footer says besides its links, its rights line and how to reach the
    business. A heading stays with the words under it: "Quick links" has none left."""
    kept: list[_Paragraph] = []
    heading: _Paragraph | None = None
    for paragraph in paragraphs:
        words = paragraph.said()
        if paragraph.main_heading:
            kept.append(paragraph)
            continue
        if paragraph.table is None:
            left = [line for line in contact.takes(paragraph, words) if not _is_rights_line(line)]
        else:
            left = [words]
        said = "\n".join(left)
        if not said or paragraph.linked * 2 > len(words):
            continue
        if paragraph.heading:
            heading = paragraph
        elif len(said.split()) > 1 or any(ch.isdigit() for ch in said):
            kept += [heading] if heading is not None else []
            heading = None
            kept.append(_Paragraph(paragraph.after, [("br", [line]) for line in left]))
    return kept


def tells_how_to_reach(line: str) -> bool:
    """Is this only a telephone number, an email address or the hours?"""
    return bool(_phones_in(line) or _EMAIL.search(line) or _HOURS.search(line))


# --- the page ----------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Link:
    href: str
    words: str


@dataclass(frozen=True, slots=True)
class Page:
    """What a page says, and what a reading of its site needs of it."""

    #: Its paragraphs; how to reach the business is the last one where the page itself has none.
    blocks: tuple[str, ...]
    title: str = ""
    heading: str = ""
    #: The address the page says is its own (`<link rel="canonical">`).
    canonical: str = ""
    base: str = ""
    links: tuple[Link, ...] = ()
    has_contact: bool = False
    #: Almost no words, and a script that would draw them in a browser.
    drawn_by_script: bool = False

    @property
    def text(self) -> str:
        return "\n\n".join(self.blocks)

    @property
    def nothing_but_script(self) -> bool:
        """The few words that are there ("Loading") are not the business's."""
        return self.drawn_by_script and not self.has_contact and _count(self.blocks) < _NO_WORDS


#: A page with fewer words than this says nothing yet when a script draws it.
_NO_WORDS: Final = 8
_FEW_WORDS: Final = 25
#: The elements of a page whose script draws the rest: a frame and an empty box.
_FEW_ELEMENTS: Final = 20


def _count(blocks: tuple[str, ...]) -> int:
    return sum(len(block.split()) for block in blocks)


#: Below this share of what the page says without its menus, too much was taken for furniture.
_LEAST_SHARE: Final = 0.15
_LEAST_CHARS: Final = 200


def _too_little(kept: int, whole: int) -> bool:
    return kept < whole * _LEAST_SHARE or (kept < _LEAST_CHARS and whole > 3 * max(kept, 100))


def _page_characters(body: bytes) -> str:
    """UTF-8, else Windows-1252, the fallback the HTML standard suggests: an older page's dash or
    apostrophe is one byte that UTF-8 does not know. A page with other UTF-8 letters in it is a
    UTF-8 page with a damaged byte, whose Telugu would be lost under the fallback."""
    text = body.decode("utf-8", errors="replace")
    if "\ufffd" not in text or any(ch > "\x7f" and ch != "\ufffd" for ch in text):
        return text
    return body.decode("cp1252", errors="replace")


class _AsItComes(HTMLParser):
    """The page's words with no tree, for one with more elements than any page needs."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.paragraphs: list[list[str]] = [[]]
        self._never = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._never += tag in _NEVER_SHOWN
        if tag in _BLOCKS or tag == "br":
            self.paragraphs.append([])

    def handle_endtag(self, tag: str) -> None:
        if tag in _NEVER_SHOWN:
            self._never = max(0, self._never - 1)
        elif tag in _BLOCKS:
            self.paragraphs.append([])

    def handle_data(self, data: str) -> None:
        if not self._never:
            self.paragraphs[-1].append(data)


def read_page(body: bytes) -> Page:
    """What an HTML page says. CPU-bound, and slow on a page of many blocks: a caller on the event
    loop runs it in a thread."""
    characters = _page_characters(body)
    tree = _Tree()
    try:
        tree.feed(characters)
        tree.close()
    except _TooManyElementsError:
        plain = _AsItComes()
        plain.feed(characters)
        plain.close()
        said = (" ".join("".join(words).split()) for words in plain.paragraphs)
        return Page(blocks=tuple(words for words in said if words))

    # Children come after their parents, so one pass backwards adds a part up from what it holds.
    for node in reversed(tree.nodes):
        if node.tag in _NEVER_SHOWN or node.tag in _FIELDS:
            node.chars = 0
        else:
            node.chars += sum(len(c.strip()) for c in node.children if isinstance(c, str))
        if node.tag == "main" or node.attrs.get("role") == "main":
            node.holds |= _HOLDS_MAIN
        elif node.tag == "h1" and node.chars:
            node.holds |= _HOLDS_H1
        elif node.tag in _LISTS:
            node.holds |= _HOLDS_LIST
        elif node.tag in ("nav", "header", "footer"):
            node.holds |= _HOLDS_FRAME
        if node.parent is not None:
            node.parent.chars += node.chars
            node.parent.holds |= node.holds

    page_chars = tree.root.chars
    tapped = {
        name
        for node in tree.nodes
        if (named := node.attrs.get("aria-controls")) and node.tag != "nav"
        for name in named.split()
    }
    contact = _Contact()
    edges: dict[int, list[_Paragraph]] = {}
    inside: dict[int, set[str]] = {id(tree.root): set()}
    links: list[Link] = []
    data: list[str] = []
    title = heading = canonical = base = ""
    scripts = elements = 0
    for node in tree.nodes:
        up = node.parent
        if up is not None:
            around = inside[id(up)]
            inside[id(node)] = around | {up.tag} if up.tag in _AROUND else around
            node.drop = up.drop or _drops(node, page_chars=page_chars, tapped=tapped)
        attrs, tag = node.attrs, node.tag
        if tag == "script":
            scripts += 1
            if "ld+json" in attrs.get("type", "").lower():
                data.append("".join(c for c in node.children if isinstance(c, str)))
            continue
        elements += tag not in ("", "html", "head", "body", "meta", "link", "title", "style")
        if tag == "title" and not title and "svg" not in inside[id(node)]:
            title = " ".join("".join(c for c in node.children if isinstance(c, str)).split())
        elif tag == "link" and "canonical" in attrs.get("rel", "").lower().split():
            canonical = canonical or attrs.get("href", "").strip()
        elif tag == "base":
            base = base or attrs.get("href", "").strip()
        elif tag == "frame" and attrs.get("src"):
            links.append(Link(attrs["src"].strip(), attrs.get("name", "")))
        elif tag == "meta" and attrs.get("http-equiv", "").lower() == "refresh":
            if moved := re.search(r"url\s*=\s*['\"]?([^'\"]+)", attrs.get("content", ""), re.I):
                links.append(Link(moved.group(1).strip(), ""))
        elif tag in ("a", "area") and attrs.get("href"):
            href = attrs["href"].strip()
            if href.lower().startswith("tel:"):
                written = _phones_in(_own_words(node))
                contact.phone(written[0] if written else unquote(href[4:]))
            elif href.lower().startswith("mailto:"):
                contact.email(unquote(href[7:].split("?")[0]))
            else:
                links.append(Link(href, _link_words(node)))
        elif tag == "h1" and not heading and not node.drop:
            heading = _own_words(node)

    #: The menus' words, which say nothing of how much of the page itself was kept.
    menu_chars = 0
    for node in tree.nodes:
        in_edge = node.parent is not None and node.parent.edge
        node.edge = in_edge or _is_edge(node, page_chars=page_chars, inside=inside[id(node)])
        if in_edge:
            continue
        if node.edge:
            shown = _read(node, whole=False).paragraphs
            menu_chars += sum(paragraph.linked for paragraph in shown)
            edges[id(node)] = _kept_of_edge(shown, contact)
        if node.edge or (node.drop == "menu" and node.parent and not node.parent.drop):
            for paragraph in _read(node, whole=True).paragraphs:
                contact.takes(paragraph, paragraph.said())
        if node.drop == "menu":
            menu_chars += node.chars if node.parent and not node.parent.drop else 0
    _from_structured_data(contact, data)

    blocks = _read(tree.root, whole=False, edges=edges).said()
    if _too_little(sum(map(len, blocks)), page_chars - menu_chars):
        blocks = _read(tree.root, whole=True).said()
    reach = contact.block("\n".join(blocks))
    few = sum(len(block.split()) for block in blocks) < _FEW_WORDS
    return Page(
        blocks=tuple([*blocks, reach] if reach else blocks),
        title=title,
        heading=heading,
        canonical=canonical,
        base=base,
        links=tuple(links),
        has_contact=bool(reach),
        drawn_by_script=few and scripts > 0 and elements < _FEW_ELEMENTS,
    )


#: The elements `_is_edge` and a title ask about being inside of.
_AROUND: Final = frozenset({"main", "article", "section", "svg"})


#: What names a link or a heading is in its first elements. One left open holds the rest of the
#: page, and a thousand of them would be a thousand readings of it.
_NAME_ELEMENTS: Final = 200
_NAME_CHARS: Final = 300


def _own_words(node: _Node) -> str:
    if not node.chars:
        return ""
    words = _read(node, whole=True, most=_NAME_ELEMENTS)
    return " ".join(" ".join(words.said()).split())[:_NAME_CHARS]


def _link_words(node: _Node) -> str:
    """What a link says; one that is a picture says what the picture is of."""
    if words := _own_words(node):
        return words
    pictures = (c.attrs.get("alt", "") for c in node.children if isinstance(c, _Node))
    return node.attrs.get("aria-label") or node.attrs.get("title") or next(pictures, "")


def page_text(body: bytes) -> str:
    """The words of an HTML page, one paragraph per part of it and per table."""
    return read_page(body).text


__all__ = ["Link", "Page", "page_text", "read_page", "tells_how_to_reach"]
