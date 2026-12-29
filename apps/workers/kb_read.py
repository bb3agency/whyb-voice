"""A client's PDF or linked page, read into a copy of its words that we keep (D-893 L8, D-868).

A PDF's words are read HERE and are what its agents are given. Both copies are stored where
every other upload's text is — `kb_documents`, through `kb.service.store_read_copy` — so the
client's reader, Pip's find, open and search, and the retrieval projection see a PDF as they see a
Word file.

═══ HOW A PDF IS READ ═══

pypdf, page by page: `PdfReader(stream)`, `reader.pages`, `page.extract_text()`;
`reader.is_encrypted` and `reader.decrypt("")` for a PDF locked with an empty owner password
(pypdf docs "Extract Text", "Encryption and Decryption" and `PageObject`, pypdf.readthedocs.io
stable, read 26 Oct 2026; the installed version is the one in `uv.lock`). pypdf "will never be
able to extract text from images", so a page with no text layer, or one too thin or garbled to
be the page's words (`is_text_layer`), is a scan when it carries an image: its largest image
(`page.images`, each an `ImageFile` with `.name` and `.data`) is read by our Gemini reader
through `document_ocr.ocr_images`, one page per call, and each call is metered to the
client's AI usage in this transaction exactly as a photograph is (`kb_ingest.meter_ocr`), once
the last of them has answered.
At most `MAX_OCR_PAGES` scanned pages are read per document, the bound `MAX_OCR_IMAGES` puts
on a photograph upload, so one large scan cannot spend without limit.

The other pictures on a page — a price list pasted as an image beside ordinary text, a chart,
a menu photo — are read too (D-956, `document_pictures`), within what the scans left of that
bound, and their words follow the page's own in the same section.

═══ HOW A LINK IS READ ═══

That one page only (founder, 24 Oct 2026), through `kb_ingest.fetch_page` — the same SSRF
gate, byte ceiling and deadline the change sweep uses — and its visible text kept: scripts,
styles and markup dropped, block elements turned into paragraph breaks.

═══ WHAT IS NEVER DONE ═══

No document text reaches a log (hard rule 6): ids, counts and codes only. A failure lands on
the row as `read_state = 'failed'` with a sentence the client can act on. It never blocks a
publish; a PDF with no words gives the agents nothing until "Read it again" finds some.
"""

from __future__ import annotations

import io
import time
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import TYPE_CHECKING, Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.document_ingest import (
    MAX_IMAGE_BYTES,
    MAX_OCR_IMAGES,
    MAX_ROWS_PER_TABLE,
    OCR_IMAGE_MIME_TYPES,
    DocumentRefusedError,
    ExtractedText,
    OcrUnansweredError,
    OcrUnavailableError,
)

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.kb import service as kb_service
from apps.api.kb.models import READ_COPY_KINDS, READ_FAILED, READ_READY
from apps.api.kb.reading import READ_KB_UPLOAD_JOB
from apps.workers.document_pictures import (
    NOT_READ_NOT_NOW,
    PictureCollector,
    read_pictures,
    reading_paused,
)
from apps.workers.read_apart import ReadStoppedError, read_apart

if TYPE_CHECKING:
    from apps.workers.document_ocr import PaidOcrUnusableError

log = get_logger(__name__)

#: The most pages of one PDF we read. A price list or a menu is a few pages; past this a
#: document is a book, and the copy would be a cost nobody asked for.
MAX_PDF_PAGES: Final = 500
#: The most characters kept from one page. pypdf parses a page's whole content stream to
#: extract it, and a page built to be huge would otherwise set our memory.
MAX_PAGE_CHARS: Final = 20_000
#: Scanned pages read by the Gemini reader per document: the photograph upload's own bound.
#: Pictures on the other pages share it (`document_pictures`).
MAX_OCR_PAGES: Final = MAX_OCR_IMAGES
#: The wall-clock seconds one PDF's pages may take, checked before each page: past it, the
#: pages read so far are what we have.
MAX_PDF_READ_S: Final = 60.0
#: The seconds the page being read then may still take before the whole reading is stopped
#: (`read_apart`). One page can be made to take minutes, and no check runs inside it.
LAST_PAGE_S: Final = 15.0
#: The client's sentence for a PDF whose reading was stopped.
STOPPED_DETAIL: Final = (
    "This PDF takes too long to read. Save it again from your computer, or split it into "
    "smaller files, and send that."
)
#: The wall-clock seconds one reading's model calls (scanned pages, then pictures) may take
#: together. Each scanned page is its own request of up to `OCR_TIMEOUT_S`, so twenty of them
#: alone could run 900 s; past `job_timeout` arq cancels the job with no retry, the
#: `reading` the request committed is never settled, and Read it again stays hidden. A page
#: or a picture batch is started only when a whole request still fits, so with
#: `MAX_PDF_READ_S` and the store this stays inside 300 s; pages left over are reported as
#: not read, the way a refused page is.
READ_MODEL_BUDGET_S: Final = 180.0
#: Read through the module so a test can move time instead of waiting for it.
_clock = time.monotonic

_IMAGE_TYPES: Final[dict[str, str]] = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}


class UnreadablePdfError(Exception):
    """The PDF could not be opened at all. `detail` is the client's sentence."""

    def __init__(self, detail: str) -> None:
        self.detail = detail
        super().__init__(detail)


@dataclass(slots=True)
class PdfReading:
    """What pypdf found: the pages with words, and the scans that need the reader."""

    page_count: int
    #: `(page number, text)`, 1-based, for every page with a text layer.
    pages: list[tuple[int, str]] = field(default_factory=list)
    #: `(page number, image bytes, mime type)` for a page with no words and one image.
    scans: list[tuple[int, bytes, str]] = field(default_factory=list)
    #: Pages with neither words nor an image we can hand the reader.
    blank: int = 0
    #: Pages looked at before `MAX_PDF_PAGES` or `MAX_PDF_READ_S` stopped the reading.
    examined: int = 0
    #: Every other picture worth reading, anchored to its page (D-956): a price list pasted
    #: as an image on a page of ordinary text is read beside that page's words.
    pictures: PictureCollector = field(default_factory=PictureCollector)


def read_pdf(data: bytes) -> PdfReading:
    """The words of every page of a PDF, and the scanned pages to read. CPU-bound: the
    caller runs it in a thread. Raises `UnreadablePdfError` with the client's sentence."""
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            raise UnreadablePdfError(
                "This PDF is locked with a password. Save a copy without the password and "
                "send that."
            )
        pages = list(reader.pages)
    except UnreadablePdfError:
        raise
    except Exception as exc:  # pypdf raises many shapes on a damaged file
        log.info("kb_read_pdf_unopenable", extra={"error": type(exc).__name__})
        raise UnreadablePdfError(
            "We could not open this PDF. It may be damaged: save it again and send it."
        ) from None
    reading = PdfReading(page_count=len(pages))
    deadline = _clock() + MAX_PDF_READ_S
    for number, page in enumerate(pages[:MAX_PDF_PAGES], start=1):
        if _clock() >= deadline:
            log.info("kb_read_pdf_out_of_time", extra={"pages": reading.examined})
            break
        reading.examined = number
        try:
            words = (page.extract_text() or "").strip()[:MAX_PAGE_CHARS]
        except Exception as exc:
            log.info("kb_read_page_failed", extra={"page": number, "error": type(exc).__name__})
            words = ""
        images = page_images(page)
        scan = None if words and is_text_layer(words) else largest_image(images)
        if scan is not None:
            reading.scans.append((number, *scan))
            # Read whole as the page; the reader is not asked about it twice.
            reading.pictures.exclude(scan[0])
        elif words:
            # A text layer, or thin or garbled with nothing better: keep what pypdf found.
            reading.pages.append((number, words))
        else:
            reading.blank += 1
        for data, _mime in images:
            reading.pictures.offer(data, anchor=number, where=f"page {number}")
    return reading


#: A page whose text layer is shorter than this (non-whitespace characters) is read as a
#: scan when it carries an image: a phone scanner's "Scanned by …" footer or a page number
#: is a text layer, and treating it as the page's words left the scan itself unread.
MIN_TEXT_LAYER_CHARS: Final = 40
#: The share of replacement or private-use characters past which a text layer is a font
#: pypdf could not map (common with legacy Indic fonts) rather than words.
MAX_UNMAPPED_SHARE: Final = 0.05


def is_text_layer(words: str) -> bool:
    """Whether pypdf's text is the page's words, rather than a footer or unmapped glyphs."""
    dense = "".join(words.split())
    if len(dense) < MIN_TEXT_LAYER_CHARS:
        return False
    unmapped = sum(1 for ch in dense if ch == "�" or 0xE000 <= ord(ch) <= 0xF8FF)
    return unmapped <= len(dense) * MAX_UNMAPPED_SHARE


def page_images(page: Any) -> list[tuple[bytes, str | None]]:
    """Every image on a page as `(bytes, mime)`, the mime None when the reader does not take
    the type as it is. One at a time by key, as pypdf advises: iterating `page.images`
    "will raise an exception on the first issue" (pypdf docs, "Extract Images", stable), so
    one damaged image would have cost the page's others."""
    found: list[tuple[bytes, str | None]] = []
    try:
        keys = list(page.images.keys())
    except Exception as exc:
        log.info("kb_read_images_failed", extra={"error": type(exc).__name__})
        return found
    for key in keys:
        try:
            image = page.images[key]
            data = bytes(image.data)
        except Exception as exc:
            log.info("kb_read_image_failed", extra={"error": type(exc).__name__})
            continue
        mime = _IMAGE_TYPES.get(str(image.name).rsplit(".", 1)[-1].lower())
        found.append((data, mime if mime in OCR_IMAGE_MIME_TYPES else None))
    return found


def largest_image(images: list[tuple[bytes, str | None]]) -> tuple[bytes, str] | None:
    """The biggest image on a page with no words, as `(bytes, mime)`, when the reader takes
    its type. A scanned page is one image the size of the page; the largest is that one."""
    best: tuple[bytes, str] | None = None
    for data, mime in images:
        if mime is None or len(data) > MAX_IMAGE_BYTES:
            continue
        if best is None or len(data) > len(best[0]):
            best = (data, mime)
    return best


#: Elements whose text is never shown on a page.
_HIDDEN_TAGS: Final = frozenset({"script", "style", "noscript", "template", "svg", "title"})
#: Elements that start a new block, so their text is a paragraph of its own.
_BLOCK_TAGS: Final = frozenset(
    {
        "p", "div", "section", "article", "li", "ul", "ol", "table", "tr", "br", "hr",
        "h1", "h2", "h3", "h4", "h5", "h6", "header", "footer", "main", "nav", "aside",
        "blockquote", "pre", "dd", "dt", "figcaption", "address", "caption", "option", "button",
        "td", "th",
    }
)  # fmt: skip


#: A cell past this many characters is a part of the page's layout, not a value in a list.
_CELL_CHARS: Final = 200
#: The columns kept of one row: no price list has more, and cells that say they cover many rows
#: and columns would otherwise make a small page a very large table.
_ROW_CELLS: Final = 60


@dataclass(slots=True)
class _HtmlTable:
    """A table being read. `began` is where its text starts among the page's blocks."""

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


def _span(attrs: list[tuple[str, str | None]], name: str) -> int:
    stated = dict(attrs).get(name) or ""
    return max(1, min(int(stated), _ROW_CELLS)) if stated.isdecimal() else 1


class _VisibleText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        #: Paragraphs of the page; a table is one, its lines already made.
        self.blocks: list[list[str] | str] = [[]]
        self._hidden = 0
        self._tables: list[_HtmlTable] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _HIDDEN_TAGS:
            self._hidden += 1
        elif tag in _BLOCK_TAGS:
            self._new_block()
        if tag == "table":
            if self._tables:
                self._tables[-1].holds_table = True
            self._tables.append(_HtmlTable(began=len(self.blocks) - 1))
        elif self._tables and tag == "tr":
            self._tables[-1].new_row()
        elif self._tables and tag in ("td", "th"):
            self._tables[-1].new_cell(_span(attrs, "colspan"), _span(attrs, "rowspan"))

    def handle_endtag(self, tag: str) -> None:
        if tag in _HIDDEN_TAGS:
            self._hidden = max(0, self._hidden - 1)
        elif tag in _BLOCK_TAGS:
            self._new_block()
        if tag == "table" and self._tables:
            self._table_read(self._tables.pop())

    def handle_data(self, data: str) -> None:
        if self._hidden:
            return
        block = self.blocks[-1]
        if isinstance(block, list):
            block.append(data)
        if self._tables:
            table = self._tables[-1]
            (table.outside if table.open is None else table.words).append(data)

    def _new_block(self) -> None:
        self.blocks.append([])
        if self._tables and self._tables[-1].open is not None:
            self._tables[-1].words.append(" ")

    def _table_read(self, table: _HtmlTable) -> None:
        """A list keeps each value under its column's name, a row to a line, as the same list in
        a spreadsheet does; what stood in no cell (a caption) stays before it."""
        from apps.workers.document_text import render_table

        table.close_cell()
        if not table.is_list():
            return
        self.blocks[table.began :] = [table.outside, render_table(table.rows)[0], []]


def _said(block: list[str] | str) -> str:
    return block if isinstance(block, str) else " ".join("".join(block).split())


#: Said when a link opens a PDF, a picture or another file: read as a page, its bytes would be
#: what the agents know.
LINK_TO_A_FILE_DETAIL: Final = (
    "That address opens a file, not a page. Save the file to your phone or computer and upload "
    "it here."
)

_FILE_STARTS: Final = (b"%PDF-", b"PK\x03\x04", b"\x89PNG", b"\xff\xd8\xff", b"GIF8", b"RIFF")


def _opens_a_file(body: bytes) -> bool:
    return body.startswith(_FILE_STARTS) or b"\x00" in body[:1024]


def _page_characters(body: bytes) -> str:
    """UTF-8, else Windows-1252, the fallback the HTML standard suggests: an older page's dash or
    apostrophe is one byte that UTF-8 does not know. A page with other UTF-8 letters in it is a
    UTF-8 page with a damaged byte, whose Telugu would be lost under the fallback."""
    text = body.decode("utf-8", errors="replace")
    if "\ufffd" not in text or any(ch > "\x7f" and ch != "\ufffd" for ch in text):
        return text
    return body.decode("cp1252", errors="replace")


def page_text(body: bytes) -> str:
    """The visible text of an HTML page, one paragraph per block element and per table."""
    parser = _VisibleText()
    parser.feed(_page_characters(body))
    parser.close()
    return "\n\n".join(line for block in parser.blocks if (line := _said(block)))


_ROW_SQL = """
SELECT u.id, u.source_kind, u.original_key, u.source_url, u.read_state, u.content_digest,
       s.is_active
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.source_id = :sid
"""

_MARK_SQL = """
UPDATE kb_uploads
   SET read_state = :state,
       read_detail = :detail,
       page_count = COALESCE(:pages, page_count),
       updated_at = now()
 WHERE id = :id
"""


#: A reading that broke off: an earlier reading's words are still what the agents have, so
#: the row says so; with none, it failed.
_SETTLE_FAILED_READ_SQL = """
UPDATE kb_uploads u
   SET read_state = CASE WHEN EXISTS (
           SELECT 1 FROM kb_documents d WHERE d.source_id = u.source_id
       ) THEN 'ready' ELSE 'failed' END,
       read_detail = CASE WHEN EXISTS (
           SELECT 1 FROM kb_documents d WHERE d.source_id = u.source_id
       ) THEN 'We could not read it again just now. Agents still use the earlier reading.'
       ELSE 'We could not read it just now. Tap Read it again in a few minutes.' END,
       updated_at = now()
 WHERE u.source_id = :sid AND u.read_state = 'reading'
"""

#: The same settlement for every reading of one account left `reading` since before
#: `:cutoff` (`interrupted_work`): a job killed outright (a worker lost mid-read, or its
#: tries spent on deploys) never reaches the handler above, and the request's committed
#: `reading` would hide Read it again for good.
#:
#: A reading whose message has not run yet is not abandoned, and is left alone. The request
#: commits `reading` before the job starts (`kb.reading.queue_read`), and `read_kb_upload`
#: is a bulk job: behind a `scripts/read_saved_files.py` backfill on two slots, or held in
#: the outbox while no bulk worker runs it, it starts well past `:cutoff`. Settling it to
#: `failed` there made the run that followed answer `already_failed` (it is not `force`d)
#: and read nothing. An undelivered message (`pending`, or `published` with no successful
#: run) is the outbox still owing the read; a dead-lettered one is settled like any other.
SETTLE_STALE_READS_SQL: Final = f"""
UPDATE kb_uploads u
   SET read_state = CASE WHEN EXISTS (
           SELECT 1 FROM kb_documents d WHERE d.source_id = u.source_id
       ) THEN 'ready' ELSE 'failed' END,
       read_detail = CASE WHEN EXISTS (
           SELECT 1 FROM kb_documents d WHERE d.source_id = u.source_id
       ) THEN 'We could not read it again just now. Agents still use the earlier reading.'
       ELSE 'We could not read it just now. Tap Read it again in a few minutes.' END,
       updated_at = now()
 WHERE u.read_state = 'reading' AND u.updated_at < :cutoff
   AND NOT EXISTS (
       SELECT 1 FROM outbox_messages m
        WHERE m.job = '{READ_KB_UPLOAD_JOB}' AND m.consumed_at IS NULL
          AND m.status IN ('pending', 'published')
          AND m.payload ->> 'source_id' = u.source_id::text
   )
"""


_ONE_READER: Final = "SELECT pg_try_advisory_xact_lock(hashtextextended(:key, 0))"
_HELD_SQL: Final = (
    "SELECT s.is_active FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id "
    "WHERE u.id = :id FOR UPDATE OF u"
)


async def one_reader(session: AsyncSession, source_id: UUID) -> bool:
    """Whether this transaction is the one that reads the file: a reading is paid for. The upload's
    own row is not held for it, because a scan takes minutes and Remove waits for that row."""
    key = f"kb_read:{source_id}"
    return bool((await session.execute(text(_ONE_READER), {"key": key})).scalar())


async def still_there(session: AsyncSession, upload_id: UUID) -> bool | None:
    """Whether the upload is live now that it has been read, held to the commit so that it cannot
    be removed while its words are stored; None when it was removed meanwhile."""
    return (await session.execute(text(_HELD_SQL), {"id": upload_id})).scalar_one_or_none()


async def _mark(
    session: AsyncSession,
    upload_id: UUID,
    state: str,
    *,
    detail: str | None = None,
    pages: int | None = None,
) -> None:
    await session.execute(
        text(_MARK_SQL), {"id": upload_id, "state": state, "detail": detail, "pages": pages}
    )


@dataclass(slots=True)
class ScanReading:
    """What the Gemini reader made of a PDF's scanned pages."""

    pages: list[tuple[int, str]] = field(default_factory=list)
    #: Scanned pages not read: unreadable, refused, past `MAX_OCR_PAGES`, or no reader.
    missed: int = 0
    #: Those of `missed` never handed to the reader: past `MAX_OCR_PAGES`, or out of time.
    not_tried: int = 0
    #: The reader is switched off on this deployment (no key, or its price not attested),
    #: so no scanned page was read at all. The client is told, and "Read it again" retries.
    unavailable: bool = False
    #: What the reader was paid for, for `kb_ingest.meter_ocr`.
    paid: list[dict[str, Any]] = field(default_factory=list)


def _paid_for(answer: ExtractedText | PaidOcrUnusableError) -> dict[str, Any]:
    return {
        "model": answer.model,
        "prompt_tokens": answer.prompt_tokens,
        "output_tokens": answer.output_tokens,
        "cached_tokens_in": answer.cached_prompt_tokens,
        "usage_incomplete": answer.usage_incomplete,
    }


#: Said when a PDF has scanned pages and the reader is off: the truth, no vendor named.
OCR_OFF_DETAIL: Final = (
    "Some pages are pictures of text, and we cannot read pictures right now. Try "
    '"Read it again" later, or send those pages typed.'
)


async def _read_scans(
    session: AsyncSession,
    *,
    scans: list[tuple[int, bytes, str]],
    deadline: float,
) -> ScanReading:
    """Read scanned pages with the Gemini reader (whose price `billing/rates.llm_inr_per_ktok`
    refuses while unattested, so it is `unavailable` rather than unbilled). A page is
    started only while a whole request fits before `deadline` (`READ_MODEL_BUDGET_S`).

    What each call cost is left in `paid` for the caller to meter once no call is still to come:
    metering takes the platform's one row of AI spend to the commit, and every client's AI
    answers wait for that row."""
    from apps.workers.document_ocr import (
        OCR_TIMEOUT_S,
        OcrImage,
        ocr_images,
    )

    past_the_cap = max(0, len(scans) - MAX_OCR_PAGES)
    reading = ScanReading(missed=past_the_cap, not_tried=past_the_cap)
    read = reading.pages
    wanted = scans[:MAX_OCR_PAGES]
    if wanted and await reading_paused(session) is not None:
        reading.missed += len(wanted)
        reading.unavailable = True
        return reading
    for index, (number, data, mime) in enumerate(wanted):
        if _clock() + OCR_TIMEOUT_S > deadline:
            reading.missed += len(wanted) - index
            reading.not_tried += len(wanted) - index
            log.info("kb_read_scan_budget_spent", extra={"pages_left": len(wanted) - index})
            break
        try:
            extracted = await ocr_images([OcrImage(data=data, mime_type=mime, position=number)])
        except OcrUnansweredError:
            # Said as "we cannot read pictures right now", never as a page with no words. The
            # pages after it are still asked for, inside the same budget.
            reading.missed += 1
            reading.unavailable = True
            continue
        except OcrUnavailableError as unavailable:
            # No reader on this deployment: an operator's fix, so stop asking per page.
            log.error("kb_read_ocr_unavailable", extra={"reason": unavailable.reason})
            reading.missed += len(scans[:MAX_OCR_PAGES]) - len(read)
            reading.unavailable = True
            return reading
        except DocumentRefusedError as refused:
            if isinstance(refused, PaidOcrUnusableError):
                reading.paid.append(_paid_for(refused))
            log.info("kb_read_scan_refused", extra={"page": number, "code": refused.code})
            reading.missed += 1
            continue
        if extracted.model is not None:
            reading.paid.append(_paid_for(extracted))
        read.append((number, extracted.text))
    return reading


def _with_pictures(
    pages: list[tuple[int, str]], pictures: dict[int, list[str]]
) -> list[tuple[int | None, str]]:
    """Each page's words, then the words of the pictures on it, as one section per page:
    a section is chunked on its own and its chunks carry the page (`store_read_copy`)."""
    words = dict(pages)
    return [
        (
            number,
            "\n\n".join([*([words[number]] if number in words else []), *pictures.get(number, [])]),
        )
        for number in sorted({*words, *pictures})
    ]


def _partial_detail(*, read: int, total: int, not_tried: int = 0) -> str | None:
    if read >= total:
        return None
    if not_tried:
        return (
            f"We read {read} of {total} pages. This file holds more scanned pages than we read "
            "at once, so send the rest as another file."
        )
    missing = total - read
    return (
        f"We read {read} of {total} pages. {missing} "
        f"{'page has' if missing == 1 else 'pages have'} no words we could read."
    )


#: Said when an item read before could not be read this time. The same sentence as
#: `_SETTLE_FAILED_READ_SQL`'s, for the same state.
KEPT_DETAIL: Final = "We could not read it again just now. Agents still use the earlier reading."


async def _not_read(
    session: AsyncSession,
    *,
    upload_id: UUID,
    source_id: UUID,
    detail: str,
    pages: int | None = None,
) -> str:
    """Settle a reading that came to nothing. The words of an earlier one stay in use: the file
    is the same file, and storing less of it would take from the agents what they answer with."""
    if await _read_before(session, source_id):
        await _mark(session, upload_id, READ_READY, detail=KEPT_DETAIL, pages=pages)
        return "kept"
    await _mark(session, upload_id, READ_FAILED, detail=detail, pages=pages)
    return "failed"


async def _read_before(session: AsyncSession, source_id: UUID) -> bool:
    found = await session.execute(
        text("SELECT EXISTS (SELECT 1 FROM kb_documents WHERE source_id = :s)"), {"s": source_id}
    )
    return bool(found.scalar())


async def read_saved_copy(
    session: AsyncSession, *, tenant_id: UUID, source_id: UUID, force: bool = False
) -> str:
    """Read one saved PDF or link into its copy, in the caller's transaction. Returns an
    outcome word. Idempotent: a copy already read (or a reading that failed) is left alone
    unless `force`, because a scanned PDF's reading is paid for. "being_read" when another job is
    reading it now, and "gone" when it was removed, before or while it was read."""
    if not await one_reader(session, source_id):
        return "being_read"
    row = (await session.execute(text(_ROW_SQL), {"sid": source_id})).first()
    if row is None:
        return "gone"
    upload_id, kind, key, url = UUID(str(row[0])), str(row[1]), row[2], row[3]
    state, known_digest = row[4], row[5]
    if kind not in READ_COPY_KINDS:
        return "not_a_copy"
    if state in (READ_READY, READ_FAILED) and not force:
        return f"already_{state}"

    detail: str | None = None
    pages: int | None = None
    if kind == "pdf":
        from apps.workers.document_ocr import OCR_TIMEOUT_S
        from apps.workers.kb_ingest import meter_ocr
        from apps.workers.storage import read_kb_object

        data = await read_kb_object(str(key)) if key else None
        if not data:
            return await _not_read(
                session,
                upload_id=upload_id,
                source_id=source_id,
                detail="We can no longer find that file. Send it again.",
            )
        try:
            reading: PdfReading = await read_apart(
                "pdf", data, seconds=MAX_PDF_READ_S + LAST_PAGE_S
            )
        except ReadStoppedError:
            return await _not_read(
                session, upload_id=upload_id, source_id=source_id, detail=STOPPED_DETAIL
            )
        except UnreadablePdfError as unreadable:
            return await _not_read(
                session, upload_id=upload_id, source_id=source_id, detail=unreadable.detail
            )
        deadline = _clock() + READ_MODEL_BUDGET_S
        scanned = await _read_scans(session, scans=reading.scans, deadline=deadline)
        # Scanned pages and pictures share one document's reads (`MAX_OCR_IMAGES`, the
        # bound the OCR cost assertion is stated over) and one model budget; the scans are
        # the pages' own words, so they come first.
        pictures = await read_pictures(
            session,
            tenant_id=tenant_id,
            collector=reading.pictures,
            budget=MAX_OCR_IMAGES - min(len(reading.scans), MAX_OCR_PAGES),
            # The reader starts no batch past its deadline, and one batch is one request.
            deadline_s=deadline - _clock() - OCR_TIMEOUT_S,
        )
        for page in scanned.paid:
            await meter_ocr(session, tenant_id=tenant_id, **page)
        if await still_there(session, upload_id) is None:
            return "gone"
        unanswered = (
            scanned.unavailable
            or pictures.unavailable is not None
            or any(reason == NOT_READ_NOT_NOW for _where, reason in pictures.not_read)
        )
        if unanswered and await _read_before(session, source_id):
            # Its scanned pages were read the last time; now only the typed ones would be left.
            await _mark(session, upload_id, READ_READY, detail=KEPT_DETAIL)
            return "kept"
        sections = _with_pictures([*reading.pages, *scanned.pages], pictures.blocks)
        pages = reading.page_count
        detail = _partial_detail(
            read=len({*(n for n, _ in reading.pages), *(n for n, _ in scanned.pages)}),
            total=reading.examined,
            not_tried=scanned.not_tried,
        )
        if reading.examined < pages:
            detail = f"We read the first {reading.examined} pages of {pages}."
        if scanned.unavailable:
            detail = OCR_OFF_DETAIL
        if (said := pictures.detail()) is not None and not scanned.unavailable:
            detail = f"{detail} {said}" if detail else said
        empty = (
            OCR_OFF_DETAIL
            if scanned.unavailable
            else "There are no words we could read in this PDF. If it is a scan, send the "
            "pages as photos."
        )
    else:
        from apps.workers.kb_ingest import fetch_page, page_digest

        body = await fetch_page(str(url))
        if body is None:
            return await _not_read(
                session,
                upload_id=upload_id,
                source_id=source_id,
                detail="We could not open that page. Check the address works in a browser.",
            )
        if _opens_a_file(body):
            return await _not_read(
                session, upload_id=upload_id, source_id=source_id, detail=LINK_TO_A_FILE_DETAIL
            )
        if known_digest is None:
            # The first reading is also the change sweep's baseline, so the next check
            # compares against what was read here rather than flagging a change.
            await session.execute(
                text("UPDATE kb_uploads SET content_digest = :d WHERE id = :id"),
                {"d": page_digest(body), "id": upload_id},
            )
        sections = [(None, page_text(body))]
        empty = "There are no words we could read on that page."

    if not any(kb_service.without_invisible_characters(body).strip() for _page, body in sections):
        return await _not_read(
            session, upload_id=upload_id, source_id=source_id, detail=empty, pages=pages
        )
    is_active = await still_there(session, upload_id)
    if is_active is None:
        return "gone"
    try:
        stored = await kb_service.store_read_copy(
            session, tenant_id=tenant_id, source_id=source_id, sections=sections
        )
    except ProblemError:
        stored = 0
    if not stored:
        await _mark(session, upload_id, READ_FAILED, detail=empty, pages=pages)
        return "failed"
    await _mark(session, upload_id, READ_READY, detail=detail, pages=pages)
    if is_active:
        # Live already (a re-read, or a version published before its words were read):
        # project now, as the publish would have, so it is searchable at once.
        await kb_service.project_chunks(session, tenant_id=tenant_id, source_id=source_id)
    log.info(
        "kb_read_copy",
        extra={"source_id": str(source_id), "kind": kind, "chunks": stored, "pages": pages},
    )
    return "read"


async def read_kb_upload(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Read one saved PDF or link into its copy, and re-send a live one to the agents.

    Enqueued by `kb.reading.queue_read`: "Read it again" on the reader, and
    `scripts/read_saved_files.py` for uploads saved before their words were read. A new
    upload is read inside `ingest_kb_source` instead, before its publish.
    """
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    source_id = UUID(str(payload["source_id"]))
    force = bool(payload.get("force"))
    try:
        async with tenant_session(tenant_id) as session:
            outcome = await read_saved_copy(
                session, tenant_id=tenant_id, source_id=source_id, force=force
            )
            live = (
                await session.execute(
                    text("SELECT is_active FROM kb_sources WHERE id = :sid"), {"sid": source_id}
                )
            ).scalar()
    except Exception:
        # The request that asked committed `reading` (`kb.reading.queue_read`) and this
        # rollback cannot undo it, so the row would say "Being read" for good, with Read it
        # again hidden. It is settled here instead, and the job is not retried: the owner's
        # Read it again is the retry, and a scanned PDF's reading is paid for.
        log.exception("kb_read_upload_failed", extra={"source_id": str(source_id)})
        async with tenant_session(tenant_id) as session:
            await session.execute(text(_SETTLE_FAILED_READ_SQL), {"sid": source_id})
        return "failed"
    if outcome == "read" and live:
        # A PDF's new words go to its agents; a link's publish identity is its address and
        # the page we first read, so the re-upload guard makes this a no-op for one. Its
        # own transaction: a publish takes the knowledge lock and makes vendor calls, and a
        # slow vendor must not roll back a paid reading.
        async with tenant_session(tenant_id) as session:
            held = text("SELECT 1 FROM kb_uploads WHERE source_id = :sid FOR UPDATE")
            if (await session.execute(held, {"sid": source_id})).first() is None:
                return "gone"
            await kb_service.publish_source(session, tenant_id=tenant_id, source_id=source_id)
        return "read:sent"
    return outcome


__all__ = [
    "MAX_OCR_PAGES",
    "MAX_PDF_PAGES",
    "SETTLE_STALE_READS_SQL",
    "PdfReading",
    "ScanReading",
    "UnreadablePdfError",
    "page_text",
    "read_kb_upload",
    "read_pdf",
    "read_saved_copy",
]
