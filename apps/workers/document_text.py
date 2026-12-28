"""DOCX / TXT / CSV / XLSX → the text a client's agent will learn from.

Pure and synchronous: bytes and a declared kind go in, `ExtractedText` or a
`DocumentRefusedError` comes out. No storage, no database, no network, no clock. The upload
lane owns the object-storage read either side of it; `whyb_shared.document_ingest`
carries the seam and the ceilings, and its module docstring carries the one thing worth
reading before this file — **the conversion is to TEXT**, which a person approves before
any agent says it.

WHY NO NEW SERVICE. The obvious way to convert Office documents is LibreOffice headless,
and it is refused before it is argued: it is a new deployable, a new image, a new restore
drill and a ~400 MB runtime in a worker whose slot budget is measured (CLAUDE.md's "Do
NOT"). Nothing here needs it — DOCX and XLSX are ZIP archives of XML, and the text is
already text inside them. What we would be renting LibreOffice for is LAYOUT, which is
the one thing a retrieval pipeline actively does not want (see `serialise_row`).

THE PARSERS, AND THE ONE DEPENDENCY

* **DOCX is read directly** — `zipfile` + `xml.etree`, about eighty lines. The rejected
  alternative is `python-docx`, which is the standard library for this and is the right
  default answer; it is refused here for a specific reason and not on principle. It
  requires `lxml`, a compiled C extension with a vendored libxml2, and the whole of what
  we need from it is "walk the paragraphs of `word/document.xml`". Buying a C parser and
  its supply-chain surface (hard rule 9) for an eight-element XML walk is the wrong trade
  — and, decisively, python-docx does its own `ZipFile.read()` with no bomb ceiling, so
  we would have to wrap it in exactly the pre-flight below anyway and would then own the
  safety property without owning the parse.
* **XLSX uses `openpyxl`** — and the asymmetry is deliberate. A spreadsheet cell is not
  text: its value is a number plus a FORMAT, and "is 45994 a quantity or is it 3 October
  2025" is decided by a number-format code and the 1900/1904 epoch flag. Getting that
  wrong turns a client's "offer valid until" column into a five-digit number, silently.
  openpyxl is pure Python, streams in `read_only` mode, and its only dependency is
  `et-xmlfile` — both wheels, neither with a build hook (lockfile diff read before
  adding, hard rule 9).

UNTRUSTED INPUT, WHICH IS THE POSTURE THROUGHOUT. These are files from the internet.
Three defences, none of them optional:

1. **Zip bombs.** Both OOXML formats are ZIP. `open_ooxml` sums the DECLARED
   uncompressed sizes and the entry count before reading a byte, and refuses over
   `MAX_OOXML_EXPANDED_BYTES` / `MAX_OOXML_ENTRIES`, and any XML part parsed whole over
   `MAX_OOXML_PART_BYTES` (a tree costs many times its XML). A header can lie about its size,
   and `zipfile` unpacks a whole part before it cuts it to the size declared, so what holds
   against a lie is the memory limit of the process this runs in (`read_apart`).
2. **XML entity expansion** ("billion laughs"). `xml.etree.ElementTree` is documented as
   vulnerable to it, and the usual answer is `defusedxml` — a dependency for one check.
   Quadratic and exponential entity blowups both require entity DEFINITIONS, which
   require an internal DTD subset, and no word processor on earth emits a `<!DOCTYPE` in
   `word/document.xml`. `_parse_part` refuses the declaration outright, found by expat
   in a prolog-only pass (`_declares_doctype`) before the tree parser sees the part,
   which closes the class rather than one instance.
3. **Time.** There is no I/O here to hang on, but a small file can still ask for minutes of
   parsing. The callers run everything but plain text in `read_apart`, which stops it.

PICTURES (D-956). A DOCX's inline pictures and an XLSX's sheet pictures are found here too,
through the same pre-flighted archive and the same DOCTYPE-guarded parse, and handed to a
`document_pictures.PictureCollector` with the block they follow. `read_document` stops there,
still with no network: the worker reads the pictures (`document_pictures.read_pictures`) and
`assemble` puts their words after their paragraph or sheet. A picture is extra to the text,
so a damaged picture part costs that picture and never the document.

NOTHING IN THIS MODULE LOGS. It is handed a client's business document, routinely
carrying their customers' personal data (hard rule 6). It has no ids to log and its
refusals carry counts and codes, never content — so the caller, which does have ids,
does the logging.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import math
import posixpath
import re
import zipfile
import zlib
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Final
from xml.etree import ElementTree
from xml.parsers import expat

import openpyxl
from whyb_shared.document_ingest import (
    MAX_EXTRACTED_CHARS,
    MAX_OOXML_ENTRIES,
    MAX_OOXML_EXPANDED_BYTES,
    MAX_OOXML_PART_BYTES,
    MAX_ROWS_PER_TABLE,
    MAX_SOURCE_BYTES,
    DocumentBombError,
    DocumentEmptyError,
    DocumentRefusedError,
    DocumentTooLargeError,
    DocumentUnreadableError,
    ExtractedText,
    IngestKind,
    UnsupportedKindError,
    serialise_row,
)

from apps.workers.document_pictures import PictureCollector

#: WordprocessingML's main namespace, the one the body text needs.
_W: Final = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
#: The namespaces a picture is reached through: a DrawingML `a:blip r:embed` (or a legacy
#: VML `v:imagedata r:id`) names a relationship, and the part's `.rels` names the media file.
_R: Final = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_A: Final = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_V: Final = "{urn:schemas-microsoft-com:vml}"
#: What Word writes a drawing with a newer way (`Choice`) and an older one (`Fallback`) under.
_MC: Final = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
_S: Final = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_PACKAGE_REL: Final = "{http://schemas.openxmlformats.org/package/2006/relationships}"

#: The one part of a .docx that holds the body text. Headers, footers and footnotes live
#: in sibling parts and are DELIBERATELY not read: a page header repeated on forty pages
#: becomes forty copies of the client's address in a retrieval corpus, which is noise the
#: chunker then has to be defended from.
_DOCX_BODY_PART: Final = "word/document.xml"


class _DoctypeDeclaredError(Exception):
    """Raised from inside expat the moment the part opens a DOCTYPE."""


class _PrologEndedError(Exception):
    """Raised at the root element: no DOCTYPE can follow it, so the scan stops there."""


def _declares_doctype(raw: bytes) -> bool:
    """True if this XML part declares a DOCTYPE, decided by expat itself.

    A byte search for `<!DOCTYPE` was the earlier check, over the first 8 kB, and it
    missed two spellings expat accepts: a prolog padded past the window with a comment or
    a processing instruction, and a part encoded as UTF-16, where the declaration is not
    those bytes at all. Asking the parser that will read the part closes both, because
    it is the parser's own reading of the encoding and the prolog. The scan stops at the
    root element, so it costs a prolog, not a second parse of the document.
    """
    parser = expat.ParserCreate()

    def on_doctype(*_: object) -> None:
        raise _DoctypeDeclaredError

    def on_element(*_: object) -> None:
        raise _PrologEndedError

    parser.StartDoctypeDeclHandler = on_doctype
    parser.StartElementHandler = on_element
    try:
        parser.Parse(raw, True)
    except _DoctypeDeclaredError:
        return True
    except (_PrologEndedError, expat.ExpatError):
        # A malformed part is refused by the real parse below as `malformed_xml`.
        return False
    return False


#: Characters a word processor emits as LAYOUT that the knowledge gate then refuses as
#: invisible controls (`kb/service._FORBIDDEN_CODEPOINTS` bans C0 except tab/LF/CR). They
#: are line and page breaks by definition, so they become newlines here rather than an
#: unexplainable refusal three steps later on a perfectly ordinary Word file.
_LAYOUT_CONTROLS: Final = str.maketrans({"\x0b": "\n", "\x0c": "\n", "\xa0": " "})


@dataclass(slots=True)
class DocumentParts:
    """A document read as far as no network is needed: its blocks of text in order, and
    the pictures that sit among them, each anchored to the block it follows."""

    kind: IngestKind
    blocks: list[str]
    unit_count: int
    unit_name: str
    pictures: PictureCollector = field(default_factory=PictureCollector)
    #: For a block with no text of its own (a sheet holding only pictures): the line its
    #: pictures' words are put under, so a sheet name still leads them.
    headings: dict[int, str] = field(default_factory=dict)


def extract_document(data: bytes, kind: IngestKind) -> ExtractedText:
    """One uploaded object → its text, pictures left unread. Raises `DocumentRefusedError`
    and nothing else."""
    return assemble(read_document(data, kind), {})


def read_document(data: bytes, kind: IngestKind) -> DocumentParts:
    """One uploaded object → its blocks and pictures. Raises `DocumentRefusedError`.

    The size gate is FIRST, before any parser sees the bytes, because every ceiling below
    it assumes an input of bounded size.
    """
    if len(data) > MAX_SOURCE_BYTES:
        raise DocumentTooLargeError(size=len(data), limit=MAX_SOURCE_BYTES)

    if kind == "txt":
        return DocumentParts(kind, [_clean(decode_text(data))], 1, "document")
    if kind == "csv":
        return _extract_csv(data)
    if kind == "docx":
        try:
            return _extract_docx(data)
        except RecursionError as failure:
            raise DocumentUnreadableError(
                reason="nested_too_deep",
                detail="The inside of that Word file is not laid out the way Word writes it.",
                remediation="Open it, save a fresh copy, and upload that one.",
            ) from failure
    if kind == "xlsx":
        return _extract_xlsx(data)
    # `image` is the OCR lane's (`document_ocr.py`); anything else never had a reader.
    raise UnsupportedKindError(kind)


def assemble(parts: DocumentParts, pictures: Mapping[int, Sequence[str]]) -> ExtractedText:
    """The document's text with each picture's words (`document_pictures.picture_block`)
    after the block it follows; anchor -1 is before the first block."""
    out = list(pictures.get(-1, ()))
    for index, block in enumerate(parts.blocks):
        read = pictures.get(index, ())
        if block:
            out.append(block)
        elif read and index in parts.headings:
            out.append(parts.headings[index])
        out.extend(read)
    return _finish(
        _clean("\n\n".join(out)),
        kind=parts.kind,
        unit_count=parts.unit_count,
        unit_name=parts.unit_name,
        has_pictures=any(pictures.values()),
    )


# --- SHARED PLUMBING -----------------------------------------------------------------


def _finish(
    text: str, *, kind: IngestKind, unit_count: int, unit_name: str, has_pictures: bool = False
) -> ExtractedText:
    """The two checks every parser owes, in one place so none of them can skip one."""
    if not text:
        raise DocumentEmptyError(kind=kind)
    if len(text) > MAX_EXTRACTED_CHARS:
        raise DocumentTooLargeError(size=len(text), limit=MAX_EXTRACTED_CHARS, unit="characters")
    return ExtractedText(
        text=text,
        kind=kind,
        provenance="parsed",
        unit_count=unit_count,
        unit_name=unit_name,
        # A deterministic reader took text that was already text out of a container. There
        # is nothing for a human to CONFIRM that the approval gate does not already ask —
        # unlike OCR, where the question is "did the machine read this correctly at all".
        # Words read off a picture inside it are a model's reading, and say so.
        needs_confirmation=has_pictures,
    )


#: What reading a member of an archive raises when it is damaged, locked or packed in a way
#: `zipfile` does not open.
_DAMAGED_MEMBER: Final = (
    zipfile.BadZipFile,
    zlib.error,
    EOFError,
    RuntimeError,
    NotImplementedError,
    OSError,
)


def _relationships(archive: zipfile.ZipFile, part: str) -> dict[str, tuple[str, str]]:
    """A part's relationships: id → (type, path in the archive). External targets (a linked
    picture on somebody's server) are left out: we read what is inside the file only."""
    folder, name = posixpath.split(part)
    rels = posixpath.join(folder, "_rels", f"{name}.rels")
    if rels not in archive.namelist():
        return {}
    try:
        root = _parse_part(archive, rels, what="document")
    except DocumentRefusedError:
        return {}
    found: dict[str, tuple[str, str]] = {}
    for rel in root.iter(f"{_PACKAGE_REL}Relationship"):
        target = rel.get("Target") or ""
        if rel.get("TargetMode") == "External" or not target:
            continue
        path = (
            target.lstrip("/")
            if target.startswith("/")
            else posixpath.normpath(posixpath.join(folder, target))
        )
        found[rel.get("Id") or ""] = (rel.get("Type") or "", path)
    return found


def _pictures_in(
    element: ElementTree.Element, rels: Mapping[str, tuple[str, str]]
) -> Iterator[str]:
    """The media parts `element` shows, in document order."""
    for node in element.iter():
        if node.tag == f"{_A}blip":
            rel_id = node.get(f"{_R}embed")
        elif node.tag == f"{_V}imagedata":
            rel_id = node.get(f"{_R}id")
        else:
            continue
        kind, path = rels.get(rel_id or "", ("", ""))
        if kind.endswith("/image"):
            yield path


def _offer_media(
    archive: zipfile.ZipFile,
    paths: Iterator[str] | Sequence[str],
    parts: DocumentParts,
    *,
    seen: set[str],
    where: str,
) -> None:
    """Each media part, read once per document however many places show it — a logo on
    every page is one part referenced many times, so this read is what the bomb pre-flight's
    declared total bounds — and offered to the collector with the block it follows."""
    for path in paths:
        if path in seen:
            continue
        seen.add(path)
        try:
            data = archive.read(path)
        except (KeyError, *_DAMAGED_MEMBER):
            continue
        parts.pictures.offer(data, anchor=len(parts.blocks) - 1, where=where)


def decode_text(data: bytes) -> str:
    """Bytes → str, or a refusal that names the fix.

    UTF-8 AND UTF-16-WITH-A-BOM, AND THEN WE STOP. The tempting third arm is a cp1252
    fallback, because Excel's plain "CSV" export on a Windows machine still writes it —
    and it is refused, because a silent fallback mojibakes rather than fails. Telugu
    cannot survive cp1252 at all, so the fallback would produce a knowledge base full of
    question marks that uploaded cleanly, passed review by a reviewer who assumed we knew
    what we were doing, and was read out on a phone call. The remediation names the exact
    menu item ("CSV UTF-8"), which is one dropdown for the client and no ambiguity for us.
    """
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError as failure:
            raise _encoding_refusal() from failure
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as failure:
        raise _encoding_refusal() from failure
    # A NUL SURVIVING UTF-8 DECODING MEANS THE DECODE WAS WRONG, and this arm exists
    # because it silently was: UTF-16 WITHOUT a byte-order mark is what a lot of Windows
    # tooling writes, every second byte of it is 0x00, and 0x00 is a perfectly legal
    # UTF-8 codepoint — so `decode("utf-8")` SUCCEEDS and hands back "I\x00t\x00e\x00m".
    # Nothing downstream would have said so usefully either: `kb/service` refuses C0
    # controls, so the client would have got "your wording contains an invisible
    # character" for a file whose only problem is how it was saved.
    if "\x00" in text:
        raise _encoding_refusal()
    return text


def _encoding_refusal() -> DocumentUnreadableError:
    return DocumentUnreadableError(
        reason="not_utf8",
        detail=(
            "The characters in that file are not in a format we can read, so we would "
            "have shown your agent the wrong words."
        ),
        remediation=(
            "Save it again choosing 'CSV UTF-8' in Excel, or 'Unicode (UTF-8)' in "
            "Notepad or Google Sheets, and upload it once more."
        ),
    )


def _clean(text: str) -> str:
    """Whitespace a document format brings in, normalised away.

    Nothing here changes a word. Line endings become `\\n`, a word processor's break
    characters and non-breaking spaces become the ordinary ones (see `_LAYOUT_CONTROLS`),
    trailing spaces go, and runs of blank lines collapse to one — which matters more than
    it looks, because `kb.service.chunk_text` splits on the blank line, so a document
    with a blank line between every row would chunk into one fact per chunk and lose the
    paragraph structure the client wrote.
    """
    text = text.replace("\r\n", "\n").replace("\r", "\n").translate(_LAYOUT_CONTROLS)
    # Begun only where a run of spaces begins: from inside one, each space would look for the
    # line's end again, and a file of spaces would take hours.
    text = re.sub(r"(?<![ \t])[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def open_ooxml(data: bytes, *, what: str) -> zipfile.ZipFile:
    """A .docx/.xlsx opened only after its own headers say it is not a bomb.

    The declared uncompressed total and the entry count are read from the central
    directory, which costs no decompression at all. See the module docstring, defence 1.
    """
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        entries = archive.infolist()
    except (zipfile.BadZipFile, OSError) as failure:
        raise DocumentUnreadableError(
            reason="not_a_zip_container",
            detail=(
                f"That does not open as a {what} file. It may be damaged, or it may be "
                "password-protected."
            ),
            remediation=(
                "Open it on your computer, remove any password, save a fresh copy and "
                "upload that one."
            ),
        ) from failure

    declared = sum(entry.file_size for entry in entries)
    largest_whole_part = max((e.file_size for e in entries if _parsed_whole(e.filename)), default=0)
    if (
        len(entries) > MAX_OOXML_ENTRIES
        or declared > MAX_OOXML_EXPANDED_BYTES
        or largest_whole_part > MAX_OOXML_PART_BYTES
    ):
        archive.close()
        raise DocumentBombError(declared=declared, entries=len(entries))
    return archive


def _parsed_whole(name: str) -> bool:
    """An XML part some reader here loads in one piece. `zipfile` stops a member at its
    declared size (a longer stream fails its CRC), so the declared size bounds the parse.
    Worksheets are the exception: openpyxl's `read_only` mode streams them row by row."""
    lowered = name.lower()
    if lowered.startswith("xl/worksheets/") and lowered.endswith(".xml"):
        return False
    return lowered.endswith((".xml", ".rels"))


def _parse_part(archive: zipfile.ZipFile, name: str, *, what: str) -> ElementTree.Element:
    """One XML part of an OOXML container, with the DOCTYPE class closed first."""
    try:
        raw = archive.read(name)
    except KeyError as failure:
        raise DocumentUnreadableError(
            reason="part_missing",
            detail=f"That {what} file is missing the part that holds its text.",
            remediation="Open it, save a fresh copy, and upload that one.",
        ) from failure
    except (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError, NotImplementedError) as failure:
        # The central directory opened, but the member itself does not decompress: a bad
        # CRC or a broken deflate stream (`BadZipFile`, `zlib.error`, `EOFError`), an
        # encrypted member (`RuntimeError`) or a compression method `zipfile` lacks
        # (`NotImplementedError`). Escaping as a raw exception left the upload at
        # "received" while arq retried it and every sweep re-drove it for ever.
        raise DocumentUnreadableError(
            reason="damaged_part",
            detail=f"That {what} file is damaged or password-protected, so we could not read it.",
            remediation=(
                "Open it on your computer, remove any password, save a fresh copy and "
                "upload that one."
            ),
        ) from failure

    if _declares_doctype(raw):
        raise DocumentUnreadableError(
            reason="doctype_declared",
            detail="That file contains an instruction we do not process, so we stopped.",
            remediation="Open it, save a fresh copy from your word processor, and upload that.",
        )

    try:
        return ElementTree.fromstring(raw)
    except ElementTree.ParseError as failure:
        raise DocumentUnreadableError(
            reason="malformed_xml",
            detail=f"The inside of that {what} file is damaged, so we could not read it.",
            remediation="Open it, save a fresh copy, and upload that one.",
        ) from failure


# --- CSV -----------------------------------------------------------------------------

#: Delimiters worth guessing between. `csv.Sniffer` is the standard answer and is not
#: used: it decides from a sample and raises on files it cannot call, which turns a
#: readable price list into a refusal — counting candidates on the header line is both
#: more predictable and explainable to a client if it ever goes wrong.
_CSV_DELIMITERS: Final = (",", ";", "\t", "|")


def _extract_csv(data: bytes) -> DocumentParts:
    text = decode_text(data)
    lines = text.splitlines()
    if not lines:
        raise DocumentEmptyError(kind="csv")
    delimiter = max(_CSV_DELIMITERS, key=lines[0].count)
    if lines[0].count(delimiter) == 0:
        # One column, or prose someone saved with a .csv extension. Either way there are
        # no headers to bind values to, so it is text and is treated as text.
        return DocumentParts("csv", [_clean(text)], len(lines), "lines")

    try:
        # The text itself, not `lines`: a quoted cell may hold a line break, and a reader fed
        # lines without their ends joins the two halves ("40" over "50" became "4050").
        rows = list(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter))
    except csv.Error as failure:
        raise DocumentUnreadableError(
            reason="malformed_csv",
            detail="We could not line up the columns in that file.",
            remediation=(
                "Open it in Excel or Google Sheets, save it again as 'CSV UTF-8', and "
                "upload the new copy."
            ),
        ) from failure

    rendered, kept = render_table(rows)
    return DocumentParts("csv", [rendered], kept, "rows")


def _one_line(cell: object) -> str:
    """A cell on one line: a break inside it (Alt+Enter in Excel) would end the row's line
    early, and a row is retrieved as one line."""
    return "" if cell is None else " ".join(str(cell).split())


#: A cell that is a price, a count or a share and nothing else: what tells a list's rows from the
#: row that names its columns.
_AMOUNT: Final = re.compile(r"(?:₹|rs\.?|inr)?\s*[\d,]*\d(?:\.\d+)?\s*(?:/-|%)?", re.IGNORECASE)

#: Rows looked at below a possible header row.
_ROWS_JUDGED: Final = 50


def _header_row(rows: Sequence[Sequence[str]]) -> int:
    """Which of `rows` (the first is not blank) names the columns.

    A price list often opens with its title, alone in its row. Read as the header it names only
    the first column, and "120; 200" no longer says which is the half plate. So under rows of one
    cell, the first fuller row is the header when it holds no amount and a column below it does.
    Where nothing shows that, the first row stays the header: a wrong one binds every value under
    it to a word that is not its name."""
    at = next((n for n, row in enumerate(rows) if sum(map(bool, row)) > 1), 0)
    if any(_AMOUNT.fullmatch(cell) for cell in rows[at]):
        return 0
    below = rows[at + 1 : at + 1 + _ROWS_JUDGED]
    for column, name in enumerate(rows[at]):
        values = [row[column] for row in below if column < len(row) and row[column]]
        if name and values and 2 * sum(map(bool, map(_AMOUNT.fullmatch, values))) >= len(values):
            return at
    return 0


def render_table(rows: Sequence[Sequence[object]], *, in_all: int = 0) -> tuple[str, int]:
    """Header row + body rows → one self-describing line per row. See `serialise_row`.

    Returns the text and the number of rows that produced one, which is not `len(rows)`:
    a wholly blank row (a spacer between two sections of a price list) contributes
    nothing and is not counted, so the number an operator sees is rows of CONTENT.

    `in_all`: the rows the whole sheet says it has, where only the first of them were read.
    """
    filled = [cells for row in rows if any(cells := [_one_line(cell) for cell in row])]
    if not filled:
        return "", 0
    if len(filled) > MAX_ROWS_PER_TABLE + 1:
        raise DocumentTooLargeError(
            size=max(len(filled), in_all) - 1, limit=MAX_ROWS_PER_TABLE, unit="rows"
        )
    if len(filled) == 1:
        # A box round one notice, not a header over nothing.
        return serialise_row([], filled[0]), 1

    at = _header_row(filled)
    lines = [serialise_row([], row) for row in filled[:at]]
    lines += [serialise_row(filled[at], row) for row in filled[at + 1 :]]
    # One row per LINE and a blank line between none of them: `kb.service.chunk_text`
    # splits on the blank line first and then packs to its 700-character cap, so
    # consecutive rows pack into one chunk and a chunk boundary still falls between two
    # whole rows. Blank-separating every row would force one row per chunk.
    return _clean("\n".join(lines)), len(lines)


# --- XLSX ----------------------------------------------------------------------------


#: Read across in one sheet. Far past any price list; without it one stray cell in the last
#: column makes openpyxl fill every row out to 16,384 cells.
MAX_COLUMNS_READ: Final = 1_024
#: The last row an .xlsx can hold.
EXCEL_LAST_ROW: Final = 1_048_576


def _extract_xlsx(data: bytes) -> DocumentParts:
    """Every visible sheet, each as a titled block of one line per row, and its pictures.

    HIDDEN SHEETS ARE SKIPPED, which is a content decision rather than a technical one: a
    hidden sheet is almost always the lookup table, the old prices or the working column
    somebody hid on purpose, and publishing it would put wording in front of callers that
    the client had deliberately taken out of view. Their pictures are skipped with them. A
    hidden column ("Our cost" beside "Price") is skipped for the same reason. A hidden row is
    read: a filter left on hides rows nobody meant to take away.
    """
    # Opened for the bomb pre-flight, then handed to openpyxl as bytes. openpyxl does its
    # own `ZipFile` open and offers no hook to inspect the central directory first, so the
    # choice is this one extra directory read (microseconds, no decompression) or trusting
    # a stranger's archive. The same pre-flighted archive is where the pictures are found:
    # openpyxl's `read_only` mode, which keeps a large workbook streaming, loads none.
    archive = open_ooxml(data, what="spreadsheet")
    try:
        return _read_xlsx(data, archive)
    finally:
        archive.close()


def _read_xlsx(data: bytes, archive: zipfile.ZipFile) -> DocumentParts:
    sheet_parts = _sheet_parts(archive)
    try:
        workbook = openpyxl.load_workbook(
            io.BytesIO(data),
            read_only=True,
            data_only=True,
        )
    except MemoryError:
        raise
    except Exception as failure:
        raise _malformed_xlsx() from failure

    parts = DocumentParts("xlsx", [], 0, "rows")
    seen: set[str] = set()
    try:
        sheets = 0
        for sheet in workbook.worksheets:
            if sheet.sheet_state != "visible":
                continue
            title = str(sheet.title).strip()
            part = sheet_parts.get(str(sheet.title))
            rows = _sheet_rows(sheet, _hidden_columns(archive, part) if part else frozenset())
            rendered, kept = render_table(rows, in_all=sheet.max_row or 0)
            pictures = _sheet_pictures(archive, part) if part else []
            if not rendered and not pictures:
                continue
            if rendered:
                sheets += 1
                parts.unit_count += kept
                # The sheet name leads its block: a workbook's tabs are how the client
                # organised the knowledge ("Tiffins", "Biryani", "Delivery"), and the name
                # is the only thing that tells a retrieved row which section it came from.
                parts.blocks.append(f"{title}\n{rendered}")
            else:
                parts.blocks.append("")
                parts.headings[len(parts.blocks) - 1] = title
            _offer_media(archive, pictures, parts, seen=seen, where=title)
    finally:
        # `read_only` holds the archive open until this is called.
        workbook.close()

    if not parts.blocks:
        raise DocumentEmptyError(kind="xlsx")
    parts.unit_name = "rows" if sheets <= 1 else f"rows across {sheets} sheets"
    return parts


def _malformed_xlsx() -> DocumentUnreadableError:
    return DocumentUnreadableError(
        reason="malformed_xlsx",
        detail="We could not open that spreadsheet.",
        remediation=(
            "Open it in Excel or Google Sheets, save it again as .xlsx, and upload "
            "the new copy. Older .xls files need saving as .xlsx first."
        ),
    )


def _sheet_rows(sheet: Any, hidden: frozenset[int]) -> list[list[str]]:
    """One sheet's shown cells. A damaged workbook often opens and fails here, as its rows are
    read, with whatever openpyxl meets first: uncaught, the file is tried again for ever and its
    owner is never told."""
    try:
        return [
            [
                cell_text(cell.value, cell.number_format, is_error=cell.data_type == "e")
                for column, cell in enumerate(row, 1)
                if column not in hidden
            ]
            # One past the most a table may have, so that a longer one is refused.
            for row in sheet.iter_rows(max_row=MAX_ROWS_PER_TABLE + 2, max_col=MAX_COLUMNS_READ)
        ]
    except MemoryError:
        raise
    except Exception as failure:
        raise _malformed_xlsx() from failure


def _sheet_parts(archive: zipfile.ZipFile) -> dict[str, str]:
    """Each sheet's part in the archive, by the sheet's name."""
    try:
        workbook = _parse_part(archive, "xl/workbook.xml", what="spreadsheet")
    except DocumentRefusedError:
        return {}
    sheets = _relationships(archive, "xl/workbook.xml")
    found: dict[str, str] = {}
    for sheet in workbook.iter(f"{_S}sheet"):
        name = sheet.get("name")
        _kind, part = sheets.get(sheet.get(f"{_R}id") or "", ("", ""))
        if name and part:
            found[name] = part
    return found


def _sheet_pictures(archive: zipfile.ZipFile, part: str) -> list[str]:
    """The media parts one sheet shows: sheet → drawing → media."""
    found: list[str] = []
    for kind, drawing in _relationships(archive, part).values():
        if not kind.endswith("/drawing"):
            continue
        try:
            root = _parse_part(archive, drawing, what="spreadsheet")
        except DocumentRefusedError:
            continue
        found.extend(_pictures_in(root, _relationships(archive, drawing)))
    return found


class _ColumnsReadError(Exception):
    """Raised inside expat where the columns of a sheet have all been described."""


def _hidden_columns(archive: zipfile.ZipFile, part: str) -> frozenset[int]:
    """The columns hidden in one sheet, counted from 1. openpyxl's `read_only` mode does not say.
    They are described before the first row (ECMA-376 part 1, 18.3.1.99), so no row is read."""
    hidden: set[int] = set()

    def on_element(name: str, attributes: dict[str, str]) -> None:
        local = name.rpartition(":")[2]
        if local == "sheetData":
            raise _ColumnsReadError
        if local == "col" and attributes.get("hidden") in ("1", "true"):
            first, last = int(attributes["min"]), int(attributes["max"])
            hidden.update(range(first, min(last, MAX_COLUMNS_READ) + 1))

    def on_doctype(*_: object) -> None:
        raise _ColumnsReadError

    parser = expat.ParserCreate()
    parser.StartElementHandler = on_element
    parser.StartDoctypeDeclHandler = on_doctype
    try:
        with archive.open(part) as sheet:
            while chunk := sheet.read(65_536):
                parser.Parse(chunk, False)
    except _ColumnsReadError:
        pass
    except (*_DAMAGED_MEMBER, expat.ExpatError, KeyError, ValueError):
        # The sheet itself is refused or read by openpyxl, which is asked next.
        return frozenset()
    return frozenset(hidden)


#: The parts of a number format that print no digit of the number: quoted words, an escaped or
#: padding character, a colour or condition in brackets.
_FORMAT_WORDS: Final = re.compile(r'"[^"]*"|\\.|\[[^\]]*\]|_.|\*.')

#: A format that prints the number itself, with or without decimals. One that ends in a comma
#: prints thousands of it, and one with a slash or an E something else again.
_PLAIN_FORMAT: Final = re.compile(r"[^0#?.,/E]*[0#?,]*[0#?](?:\.([0#?]*))?[^0#?.,/E]*")


def _number_shown(value: float, number_format: str) -> str:
    """A number as the sheet shows it. A share is stored as 0.18 and shown as 18%, and a price
    worked out as 55 with 18% tax is stored as 64.89999999999999: the agent would say either as
    it is stored."""
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    # Excel keeps 15 significant digits; what a float holds past them is not the client's.
    exact = Decimal(value) if isinstance(value, int) else Decimal(f"{value:.15g}")
    form = _FORMAT_WORDS.sub("", number_format.partition(";")[0])
    percent = "%" in form
    if percent:
        exact *= 100
    plain = _PLAIN_FORMAT.fullmatch(form)
    if plain is not None and abs(exact) < Decimal(10) ** 15:
        places = min(len(plain.group(1) or ""), 10)
        exact = exact.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    shown = f"{exact:f}"
    if "." in shown:
        shown = shown.rstrip("0").rstrip(".")
    return f"{'0' if shown == '-0' else shown}{'%' if percent else ''}"


def cell_text(value: object, number_format: str | None, *, is_error: bool) -> str:
    """One cell as the words an agent would say.

    A date cell arrives as a `datetime` only because openpyxl resolved a number-format code and
    the workbook's epoch; a hand-rolled reader gets the integer 45994 and publishes it. A cell
    whose formula failed ("#N/A") says nothing.
    """
    if value is None or is_error:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, dt.datetime):
        return value.date().isoformat() if value.time() == dt.time.min else value.isoformat(" ")
    if isinstance(value, (dt.date, dt.time)):
        return value.isoformat()
    if isinstance(value, (int, float)):
        return _number_shown(value, number_format or "")
    return str(value).strip()


# --- DOCX ----------------------------------------------------------------------------


def _extract_docx(data: bytes) -> DocumentParts:
    """The body of a Word document, in document order, tables and pictures included."""
    archive = open_ooxml(data, what="Word")
    try:
        return _read_docx(archive)
    finally:
        archive.close()


def _read_docx(archive: zipfile.ZipFile) -> DocumentParts:
    root = _parse_part(archive, _DOCX_BODY_PART, what="Word")
    body = root.find(f"{_W}body")
    if body is None:
        raise DocumentEmptyError(kind="docx")

    # A blank line between blocks (`assemble`): in a Word document the paragraph IS the
    # semantic unit the author chose, and `kb.service.chunk_text` splits on the blank line
    # first — so this is what makes a chunk boundary land where the client put a break.
    parts = DocumentParts("docx", [], 0, "paragraphs")
    rels = _relationships(archive, _DOCX_BODY_PART)
    seen: set[str] = set()
    for element in _unwrapped(body):
        if element.tag == f"{_W}p":
            line = _paragraph_text(element)
            if line:
                parts.blocks.append(line)
                parts.unit_count += 1
        elif element.tag == f"{_W}tbl":
            rendered, kept = render_table(list(_table_rows(element)))
            if rendered:
                parts.blocks.append(rendered)
                parts.unit_count += kept
        else:
            continue
        # A picture's words follow the paragraph or table that holds it.
        _offer_media(archive, _pictures_in(element, rels), parts, seen=seen, where="")
    return parts


def docx_grids_and_lines(data: bytes) -> Iterator[list[list[str]] | str]:
    """A Word document's tables as cells and its paragraphs as lines, in order, for a reader that
    wants the columns themselves and not `render_table`'s words (`workers/contact_lists`)."""
    archive = open_ooxml(data, what="Word")
    try:
        root = _parse_part(archive, _DOCX_BODY_PART, what="Word")
    finally:
        archive.close()
    body = root.find(f"{_W}body")
    for element in () if body is None else _unwrapped(body):
        if element.tag == f"{_W}p":
            yield _paragraph_text(element)
        elif element.tag == f"{_W}tbl":
            yield list(_table_rows(element))


def workbook_grids(data: bytes, *, max_rows: int) -> Iterator[list[list[str]]]:
    """Each sheet of an Excel file that its owner sees, as the cells they see: hidden sheets and
    hidden columns left out, an amount or a date as the sheet shows it."""
    archive = open_ooxml(data, what="spreadsheet")
    try:
        parts = _sheet_parts(archive)
        workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        try:
            for sheet in workbook.worksheets:
                if sheet.sheet_state != "visible":
                    continue
                part = parts.get(str(sheet.title))
                hidden = _hidden_columns(archive, part) if part else frozenset()
                # The size a sheet declares is a note its exporter wrote, sometimes only "A1".
                sheet.reset_dimensions()
                yield _shown_rows(sheet, hidden, max_rows)
        finally:
            workbook.close()
    finally:
        archive.close()


def _shown_rows(sheet: Any, hidden: frozenset[int], max_rows: int) -> list[list[str]]:
    rows: list[list[str]] = []
    try:
        for row in sheet.iter_rows(max_row=EXCEL_LAST_ROW, max_col=MAX_COLUMNS_READ):
            if all(cell.value is None for cell in row):
                continue
            rows.append(
                [
                    cell_text(cell.value, cell.number_format, is_error=cell.data_type == "e")
                    for column, cell in enumerate(row, 1)
                    if column not in hidden
                ]
            )
            if len(rows) > max_rows:
                break
    except MemoryError:
        raise
    except Exception as failure:
        raise _malformed_xlsx() from failure
    return rows


#: Elements that only wrap others of the same level: a content control (Word's form fields and
#: cover pages, and what a Google Docs export puts round what somebody suggested or commented
#: on), a custom XML part, and a tracked insertion.
_WRAPPERS: Final = frozenset({f"{_W}sdt", f"{_W}sdtContent", f"{_W}customXml", f"{_W}ins"})


def _unwrapped(parent: ElementTree.Element) -> Iterator[ElementTree.Element]:
    """The children of `parent` as the reader of the document sees them: what a wrapper holds
    stands in its place. A table of contents is left out: it repeats every heading beside a
    page number."""
    for child in parent:
        if child.tag not in _WRAPPERS:
            yield child
        elif not _is_table_of_contents(child):
            yield from _unwrapped(child)


def _is_table_of_contents(control: ElementTree.Element) -> bool:
    gallery = control.find(f"{_W}sdtPr/{_W}docPartObj/{_W}docPartGallery")
    return gallery is not None and gallery.get(f"{_W}val") == "Table of Contents"


#: Not on the page: what a tracked change deleted or moved away (its old place), and the
#: settings of a paragraph or a run.
_NOT_SHOWN: Final = frozenset(f"{_W}{name}" for name in ("del", "moveFrom", "pPr", "rPr"))

_MARKS: Final[dict[str, str]] = {
    f"{_W}tab": "\t",
    f"{_W}ptab": "\t",
    f"{_W}br": "\n",
    f"{_W}cr": "\n",
    # Without it "10" and "12" of an opening time are read as 1012.
    f"{_W}noBreakHyphen": "-",
}


def _paragraph_text(paragraph: ElementTree.Element) -> str:
    """One `w:p` as a string, breaks and tabs preserved.

    What the reader of the document does not see is not read: text a tracked change took out or
    moved elsewhere, and text hidden in its run. Nor are `w:instrText` field instructions
    (`PAGE`, `HYPERLINK ...`), which are code; the field's rendered RESULT is a normal `w:t`.
    """
    return "".join(_shown_text(paragraph)).strip()


def _shown_text(node: ElementTree.Element) -> Iterator[str]:
    for child in node:
        if child.tag == f"{_W}t":
            yield child.text or ""
        elif child.tag in _MARKS:
            yield _MARKS[child.tag]
        elif child.tag in _NOT_SHOWN or (child.tag == f"{_W}r" and _is_hidden(child)):
            continue
        elif child.tag == f"{_MC}Fallback" and node.find(f"{_MC}Choice") is not None:
            # The same text box again, for a Word older than 2010.
            continue
        elif child.tag in (f"{_W}p", f"{_W}tbl"):
            # A text box: its paragraphs are lines of their own.
            yield f"\n{_block_text(child)}\n"
        else:
            yield from _shown_text(child)


def _is_hidden(run: ElementTree.Element) -> bool:
    mark = run.find(f"{_W}rPr/{_W}vanish")
    return mark is not None and mark.get(f"{_W}val") not in ("0", "false", "off")


def _block_text(block: ElementTree.Element) -> str:
    if block.tag == f"{_W}p":
        return _paragraph_text(block)
    return render_table(list(_table_rows(block)))[0]


def _table_rows(table: ElementTree.Element) -> Iterator[list[str]]:
    """A `w:tbl` as rows of cell strings, ready for `render_table`.

    A cell holds paragraphs, not text; they are joined with a space rather than a newline
    because a cell that wrapped onto two lines is still one value, and a newline inside a
    serialised row would break the one-row-per-line shape `serialise_row` promises. A table
    inside a cell is read into it.

    A cell stretched over columns keeps the cells after it under their own headers, and one
    stretched over rows holds for each of them.
    """
    above: dict[int, str] = {}
    for row in _tagged(table, f"{_W}tr"):
        cells = [""] * _count(row.find(f"{_W}trPr/{_W}gridBefore"), missing=0)
        for cell in _tagged(row, f"{_W}tc"):
            merged = cell.find(f"{_W}tcPr/{_W}vMerge")
            if merged is not None and merged.get(f"{_W}val") != "restart":
                words = above.get(len(cells), "")
            else:
                words = " ".join(filter(None, _cell_blocks(cell)))
            above[len(cells)] = words
            span = _count(cell.find(f"{_W}tcPr/{_W}gridSpan"), missing=1)
            cells += [words, *[""] * (span - 1)]
        yield cells


def _cell_blocks(cell: ElementTree.Element) -> Iterator[str]:
    for block in _unwrapped(cell):
        if block.tag == f"{_W}p":
            yield _paragraph_text(block)
        elif block.tag == f"{_W}tbl":
            yield _block_text(block).replace("\n", "; ")


def _count(mark: ElementTree.Element | None, *, missing: int) -> int:
    """The number a table mark holds. A table has at most 63 columns in Word."""
    stated = "" if mark is None else mark.get(f"{_W}val") or ""
    return max(missing, min(int(stated), 63)) if stated.isdecimal() else missing


def _tagged(parent: ElementTree.Element, tag: str) -> list[ElementTree.Element]:
    return [child for child in _unwrapped(parent) if child.tag == tag]


# Re-exported so a caller catching refusals imports the base class from the module it
# called, rather than reaching past it into the shared package for one name.
__all__ = [
    "DocumentParts",
    "DocumentRefusedError",
    "assemble",
    "cell_text",
    "decode_text",
    "docx_grids_and_lines",
    "extract_document",
    "open_ooxml",
    "read_document",
    "render_table",
    "workbook_grids",
]
