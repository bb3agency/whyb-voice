"""Read a raw list of people a client gave a campaign (D-1313).

`campaigns/list_routes` stores the file and queues `read_contact_list`; this finds the people in it,
hands them to `campaigns/lists.store_table`, and deletes the file. The rows are what the owner
checks, so the file is not kept: it is somebody's whole customer list, and it would be a second copy
of every number, held for nobody.

HOW EACH KIND IS READ. Excel, CSV, Word and a PDF with words in it are read by our own code, in a
process apart (`read_apart`), at no cost. A photo, and a page of a PDF that is only a picture, goes
to the reader the knowledge photos use (`document_ocr`) with a prompt of its own, one page at a
time, metered to the client's AI usage as a knowledge photo is. The reader marks a digit it cannot
make out with "?", so that number comes back as one to put right and nobody is rung on a guess.

Never logged: a name, a number, a cell or a file name (hard rule 6).
"""

from __future__ import annotations

import io
import time
from collections.abc import Sequence
from typing import Any, Final
from uuid import UUID

from arq import Retry
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.document_ingest import (
    MAX_OCR_IMAGES,
    DocumentRefusedError,
    OcrUnansweredError,
    OcrUnavailableError,
)

from apps.api.campaigns import lists
from apps.api.campaigns.list_table import (
    MOST_ROWS_READ,
    PeopleTable,
    from_grid,
    from_lines,
    from_text,
)
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.db.session import tenant_session
from apps.workers.read_apart import ReadStoppedError, read_apart
from apps.workers.storage import delete_objects, read_kb_object

log = get_logger(__name__)

IMAGE_TYPES: Final[dict[str, str]] = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "heic": "image/heic",
    "heif": "image/heif",
}
#: Pages of one PDF read for its words. Past it a file is a book.
MAX_PDF_PAGES: Final = 200
READ_S: Final = 60.0
#: The wall-clock seconds one list's pictures may take together, inside `job_timeout` with the
#: reading and the writing of the rows beside them.
PICTURES_S: Final = 200.0
_RETRY_AFTER_S: Final = (20.0, 60.0)

NOT_NOW: Final = (
    "We can't read photos right now. Remove it and add it again later, or type the list."
)
NOT_READ: Final = "We could not read this file. Save a fresh copy and add it again."
GONE: Final = "We can no longer find this file. Add it again."
TOO_HEAVY: Final = (
    "This file takes too long to read. Copy the names and numbers into a new sheet and add that."
)
LOCKED: Final = "This PDF is locked with a password. Save a copy without it and add that."

Scan = tuple[bytes, str]


def read_people(data: bytes, extension: str) -> tuple[PeopleTable, list[Scan], str | None]:
    """The people in one file, the pages of it that are only pictures, and a sentence about what
    was not read. Run in a process apart: the file decides how much work it is."""
    # A workbook saved with another ending is common, and its first bytes say what it is.
    if extension in ("csv", "tsv", "txt") and data.startswith(b"PK\x03\x04"):
        extension = "xlsx"
    if extension == "xlsx":
        return _workbook(data), [], None
    if extension == "docx":
        return _word(data), [], None
    if extension == "pdf":
        return _pdf(data)
    from apps.workers.document_text import decode_text

    return from_text(decode_text(data)), [], None


def _workbook(data: bytes) -> PeopleTable:
    from apps.workers.document_text import workbook_grids

    book = PeopleTable()
    for grid in workbook_grids(data, max_rows=MOST_ROWS_READ):
        book.add(from_grid(grid))
    return book


def _word(data: bytes) -> PeopleTable:
    from apps.workers.document_text import docx_grids_and_lines

    book, lines = PeopleTable(), list[str]()
    for block in docx_grids_and_lines(data):
        if isinstance(block, str):
            lines.extend(block.splitlines())
        else:
            book.add(from_grid(block))
    book.add(from_lines(lines))
    return book


def _pdf(data: bytes) -> tuple[PeopleTable, list[Scan], str | None]:
    from pypdf import PdfReader

    from apps.workers.kb_read import is_text_layer, largest_image, page_images

    try:
        reader = PdfReader(io.BytesIO(data))
        locked = reader.is_encrypted and not reader.decrypt("")
        pages = [] if locked else list(reader.pages)
    except Exception:  # pypdf raises many shapes on a damaged file
        return PeopleTable(), [], NOT_READ
    if locked:
        return PeopleTable(), [], LOCKED
    lines: list[str] = []
    scans: list[Scan] = []
    read = 0
    for page in pages[:MAX_PDF_PAGES]:
        words = _page_words(page)
        picture = None if is_text_layer(words) else largest_image(page_images(page))
        if picture is not None:
            scans.append(picture)
        elif words:
            lines.extend(words.splitlines())
            read += 1
    table = from_lines(lines)
    table.parts = read if table.rows else 0
    note = (
        f"We read the first {MAX_PDF_PAGES} pages of {len(pages)}."
        if len(pages) > MAX_PDF_PAGES
        else None
    )
    return table, scans, note


def _page_words(page: Any) -> str:
    """A page with the gaps between its columns kept, which is how a printed row says where one
    value ends; without them where that layout cannot be worked out."""
    for how in ("layout", "plain"):
        try:
            words = str(page.extract_text(extraction_mode=how) or "")
        except Exception as exc:
            log.info("contact_list_page_failed", extra={"how": how, "error": type(exc).__name__})
            continue
        if words.strip():
            return words
    return ""


async def read_contact_list(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Read one list's files. Whatever happens the list stops saying "Reading" and its files go."""
    tenant_id, list_id = UUID(str(payload["tenant_id"])), UUID(str(payload["list_id"]))
    files = [(str(key), str(extension)) for key, extension in payload["files"]]
    async with tenant_session(tenant_id) as session:
        waiting = await lists.still_reading(session, list_id=list_id)
    if not waiting:
        await delete_objects([key for key, _ in files])
        return "not_waiting"
    try:
        outcome = await _read(tenant_id=tenant_id, list_id=list_id, files=files)
    except Retry:
        # Storage did not answer (`storage.StorageUnavailableError`), with its own wait.
        if job_try(ctx) < WORKER_MAX_TRIES:
            raise
        outcome = await _failed(tenant_id, list_id, NOT_READ, "storage")
    except (OcrUnansweredError, OcrUnavailableError) as unread:
        if isinstance(unread, OcrUnansweredError) and job_try(ctx) < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, job_try(ctx))) from unread
        outcome = await _failed(tenant_id, list_id, NOT_NOW, "reader")
    except ReadStoppedError as stopped:
        outcome = await _failed(tenant_id, list_id, TOO_HEAVY, f"stopped_{stopped.why}")
    except DocumentRefusedError as refused:
        outcome = await _failed(
            tenant_id, list_id, f"{refused.detail} {refused.remediation}", refused.code
        )
    except ProblemError as refused:
        outcome = await _failed(tenant_id, list_id, refused.detail or NOT_READ, refused.code)
    except Exception as exc:
        if job_try(ctx) < WORKER_MAX_TRIES:
            log.warning(
                "contact_list_retrying",
                extra={"list_id": str(list_id), "error": type(exc).__name__},
            )
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, job_try(ctx))) from exc
        log.exception("contact_list_failed", extra={"list_id": str(list_id)})
        outcome = await _failed(tenant_id, list_id, NOT_READ, "error")
    await delete_objects([key for key, _ in files])
    return outcome


async def _failed(tenant_id: UUID, list_id: UUID, detail: str, why: str) -> str:
    async with tenant_session(tenant_id) as session:
        await lists.fail(session, list_id=list_id, detail=detail)
    log.info("contact_list_refused", extra={"list_id": str(list_id), "code": why})
    return f"failed:{why}"


async def _read(*, tenant_id: UUID, list_id: UUID, files: Sequence[tuple[str, str]]) -> str:
    table, scans, note = PeopleTable(), list[Scan](), None
    for key, extension in files:
        data = await read_kb_object(key)
        if not data:
            return await _failed(tenant_id, list_id, GONE, "missing")
        if (mime := IMAGE_TYPES.get(extension)) is not None:
            scans.append((data, mime))
            continue
        read, pictures, note = await read_apart("people_list", data, extension, seconds=READ_S)
        table.add(read)
        scans.extend(pictures)
    if scans:
        said = await _read_pictures(table, scans, tenant_id=tenant_id, list_id=list_id)
        note = said or note
    async with tenant_session(tenant_id) as session:
        await lists.store_table(
            session, tenant_id=tenant_id, list_id=list_id, table=table, note=note
        )
    return f"read:{len(table.rows)}"


async def _read_pictures(
    table: PeopleTable, scans: Sequence[Scan], *, tenant_id: UUID, list_id: UUID
) -> str | None:
    """Each page's people, joined to `table`, and the sentence about any page not read. Every
    page is metered in a transaction of its own, so what was paid for stays paid for if the next
    page fails."""
    from apps.workers.document_ocr import (
        OCR_TIMEOUT_S,
        PEOPLE_LIST_PROMPT,
        OcrImage,
        PaidOcrUnusableError,
        ocr_images,
    )
    from apps.workers.document_pictures import reading_paused
    from apps.workers.kb_ingest import meter_ocr

    pages = list(scans[:MAX_OCR_IMAGES])
    until = time.monotonic() + PICTURES_S
    missed = 0
    async with tenant_session(tenant_id) as session:
        if (paused := await reading_paused(session)) is not None:
            raise paused
        await lists.turn_page(session, list_id=list_id, pages=len(pages), read=0)
    for number, (data, mime) in enumerate(pages, start=1):
        if time.monotonic() + OCR_TIMEOUT_S > until:
            missed += len(pages) - number + 1
            break
        paid: Any = None
        words = ""
        try:
            read = await ocr_images(
                [OcrImage(data=data, mime_type=mime, position=number)], prompt=PEOPLE_LIST_PROMPT
            )
            paid, words = read, read.text
        except (OcrUnansweredError, OcrUnavailableError):
            if number == 1 and not table.rows:
                raise
            missed += 1
        except DocumentRefusedError as refused:
            missed += 1
            paid = refused if isinstance(refused, PaidOcrUnusableError) else None
        async with tenant_session(tenant_id) as session:
            if paid is not None and paid.model is not None:
                await meter_ocr(
                    session,
                    tenant_id=tenant_id,
                    model=paid.model,
                    prompt_tokens=paid.prompt_tokens,
                    output_tokens=paid.output_tokens,
                    cached_tokens_in=paid.cached_prompt_tokens,
                    usage_incomplete=paid.usage_incomplete,
                )
            await lists.turn_page(session, list_id=list_id, pages=len(pages), read=number)
        page = from_lines(words.splitlines())
        if words and not page.rows:
            missed += 1
        table.add(page)
    missed += len(scans) - len(pages)
    if not missed:
        return None
    if missed == len(scans):
        return (
            "We could not read any names and numbers in it. Take the photo closer, in good light."
        )
    return f"{missed} of {len(scans)} pages could not be read. Add those again as clearer photos."


__all__ = ["IMAGE_TYPES", "MAX_PDF_PAGES", "read_contact_list", "read_people"]
