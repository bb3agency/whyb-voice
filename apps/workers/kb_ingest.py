"""From an uploaded file or a link to knowledge an agent can answer from (D-534).

**THIS IS THE ONLY PLACE THE THREE LANES MEET.** The API stores the bytes and mints a
`kb_sources` version (`apps/api/kb/uploads.py`); the conversion lane turns a document into
TEXT (`whyb_shared.document_ingest`, `apps/workers/document_text.py`,
`apps/workers/document_ocr.py`); and `kb/service.publish_source` makes an approved version
live. This module is the sequence between them, and it runs in a worker because reading a
document (OCR, a fetched page) takes longer than a request handler should hold open, so
the client's screen polls `ingest_status` instead.

═══ THE SEQUENCE, AND WHY EACH STEP IS WHERE IT IS ═══

    read the row → extract text (unless PDF or link) → chunk it → approve, if an
    account member submitted it → read a PDF's or link's words into our copy → publish,
    if it is approved → record what happened

* **Extraction is skipped for a PDF and a link.** What a reviewer approves is the artefact
  itself. Their words are read into a copy that never gates the publish
  (`apps/workers/kb_read.py`, D-893 L8).
* **Approval comes after extraction, never before.** Nobody can approve text that does not
  exist yet. For an account member's upload the approval is automatic (D-658) — including
  text a model read off a photograph, which used to wait for the owner to confirm it
  (`ExtractedText.needs_confirmation` still says a model read it; it no longer holds the
  text back). Anything else waits for a person.
* **Publishing is last and is idempotent.** `publish_source` holds the tenant's knowledge
  lock and refuses a source that is not approved; the T0 recompile mints nothing when the
  block did not change. So a retry of this job costs a lock and a few reads.

═══ EVERY FAILURE LANDS ON THE ROW, IN A SENTENCE A SHOP OWNER CAN READ ═══

The conversion lane's refusals already carry `title` / `detail` / `remediation` written for
a client; this module copies the last two onto `kb_uploads.ingest_detail` and shows them.
An exception with no such sentence gets a generic one and an ERROR log — never a status
that says everything is fine, and never a client-facing string built from an exception.

═══ WHAT IS METERED ═══

OCR is a model call on our credential, so it writes a `usage_events` row in the same
transaction as the text it produced (hard rule 7, and `kb_gloss.py`'s argument verbatim).
A provider that returns no usage block is NOT estimated: it alerts.
"""

from __future__ import annotations

import asyncio
import hashlib
import re
import traceback
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Final, Literal
from uuid import UUID

import httpx
from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import page_words
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.document_ingest import (
    MAX_SOURCE_BYTES,
    DocumentEmptyError,
    DocumentRefusedError,
    DocumentUnreadableError,
    ExtractedText,
    OcrUnansweredError,
    OcrUnavailableError,
)

from apps.api.billing.ai_quota import new_assist_ref, record_ai_assist_usage
from apps.api.billing.plans import IST
from apps.api.core.alerting import alert
from apps.api.core.console_links import DOMAIN
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.core.redis import get_redis
from apps.api.crm.assist import ASSIST_FEATURE_KB_OCR
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.integrations.egress_guard import (
    EgressRefusedError,
    assert_public_http_url,
    egress_client,
)
from apps.api.kb import service as kb_service
from apps.api.kb.models import (
    READ_COPY_KINDS,
    UPLOAD_CONVERSION_FAILED,
    UPLOAD_CONVERSION_UNAVAILABLE,
    UPLOAD_CONVERTING,
    UPLOAD_ERROR,
    UPLOAD_PROCESSED,
    UPLOAD_PROCESSING,
    UPLOAD_RECEIVED,
    UPLOAD_RETRYABLE,
    text_is_read,
)
from apps.api.kb.structured_text import PARSER_VERSION, looks_like_markdown, read_markdown
from apps.api.kb.uploads import enqueue_ingest, or_no_file
from apps.api.retrieval.query_terms import WORD
from apps.workers.document_ocr import OcrImage, PaidOcrUnusableError, ocr_images
from apps.workers.document_pictures import read_pictures, reading_paused
from apps.workers.document_text import assemble, read_document
from apps.workers.fleet_walk import WalkBudget, WalkCursor, resumed_walk
from apps.workers.read_apart import ReadStoppedError, read_apart
from apps.workers.storage import delete_objects, kb_upload_prefix, keys_under, read_kb_object

log = get_logger(__name__)

#: How often the sweep runs. Both of its jobs are patient: a link that changed an hour ago
#: is not an incident, and an ingest that stalled is waiting on an operator or on a vendor.
SWEEP_MINUTES: Final = {7, 37}

#: How long a link may go unread before the sweep re-reads it. A day, because the pages
#: this feature is for — a menu, a price list, an opening-hours page — change on the scale
#: of weeks, and every read is a request to somebody else's server made on their behalf.
RESCRAPE_AFTER = timedelta(days=1)

#: The same for a page of a website that was read whole. A week, because fifty of them would be a
#: tick's whole share every day, for one client and from one server; "Read again" reads them at
#: once.
RESCRAPE_SITE_PAGE_AFTER = timedelta(days=7)

#: How many links one tick will read. The COST bound of the sweep, in somebody else's
#: bandwidth as much as in our worker slots (`kb_gloss.MAX_CHUNKS_PER_TICK`'s argument).
MAX_LINKS_PER_TICK: Final = 50

#: How long an unfinished ingest may sit before the sweep pushes it again. Longer than any
#: single publish can take (the adapter's own budget is three minutes plus its throttle
#: ladder), so the sweep cannot race a job that is still working.
RETRY_STALLED_AFTER = timedelta(minutes=30)

#: The most rows one tick will re-drive.
MAX_RETRIES_PER_TICK: Final = 25

#: The most agents one tick brings up to their tenant's knowledge. A settled agent costs a
#: few reads and no vendor call, so the bound is about a fleet-wide tick, not a vendor. The
#: tenant it is reached in is finished; the next tick starts after it.
MAX_CATCH_UP_AGENTS_PER_TICK: Final = 500

#: One page fetch: the deadline, the redirect budget and the byte ceiling.
#:
#: THE BYTES ARE THE ONE THAT MATTERS, and `storage.MAX_RECORDING_BYTES` is the precedent:
#: the address is a THIRD PARTY'S, so an unbounded body is a worker's memory chosen by
#: somebody else. 2 MB of HTML is a very large page; the digest only needs enough of it to
#: notice a change.
LINK_FETCH_TIMEOUT_S: Final = 15.0
LINK_REDIRECT_LIMIT: Final = 3
MAX_LINK_BYTES: Final = 2 * 1024 * 1024

#: ONE deadline over the WHOLE fetch — every hop, every lookup and every byte.
#:
#: `LINK_FETCH_TIMEOUT_S` above is httpx's, and httpx's timeout is PER OPERATION: a server
#: that sends one byte every fourteen seconds trips no read timeout and holds the worker
#: for as long as it likes, and a redirect chain multiplies that by the hop budget. Same
#: argument, same shape and the same precedent as `storage.RECORDING_FETCH_DEADLINE_S`;
#: the number is the hop budget times the per-operation timeout, so an honest slow page
#: still finishes and a drip does not.
LINK_FETCH_DEADLINE_S: Final = LINK_FETCH_TIMEOUT_S * (LINK_REDIRECT_LIMIT + 1)

#: Who we say we are to a client's website, always the same so that its owner can name us in a
#: robots.txt or a firewall.
LINK_READER_NAME: Final = "WhybBot"
LINK_READER: Final = f"{LINK_READER_NAME}/1.0 (+https://{DOMAIN})"

#: What we hash to decide "has this page materially changed". Tags, scripts and styles are
#: removed and whitespace collapsed, so a re-render, a rotated CSRF token in a form or a
#: changed asset hash does not read as new knowledge — those move on every request and
#: would make the sweep submit a new version daily for review, which trains a client to
#: approve without reading.
#:
#: **IT IS A CHANGE SIGNAL AND NOT THE KNOWLEDGE.** What the agent answers from is what the
#: ENGINE scrapes, on its own clock; this reading never reaches a vendor and is never shown
#: as the client's content. It exists to answer one question: is this page still the page
#: they approved?
_SCRIPT_STYLE_OPEN = re.compile(rb"<(script|style)\b", re.IGNORECASE)
_WHITESPACE = re.compile(rb"\s+")


def _without_scripts(body: bytes) -> bytes:
    """`body` with each `<script>` and `<style>` element, its contents included, as a space.

    Found piece by piece rather than by one pattern: a pattern looks for the end of the page
    again from every opening that is never closed, which on a 2 MB page is hours in which the
    worker does nothing else.
    """
    lowered = body.lower()
    out: list[bytes] = []
    kept = at = 0
    never_closed: set[bytes] = set()
    while opening := _SCRIPT_STYLE_OPEN.search(lowered, at):
        at = opening.end()
        name = opening.group(1)
        if name in never_closed:
            continue
        opened = lowered.find(b">", at)
        if opened < 0:
            break
        closing = b"</" + name + b">"
        closed = lowered.find(closing, opened + 1)
        if closed < 0:
            never_closed.add(name)
            if len(never_closed) == 2:
                break
            continue
        out += (body[kept : opening.start()], b" ")
        kept = at = closed + len(closing)
    return b"".join((*out, body[kept:]))


def _without_tags(body: bytes) -> bytes:
    """`body` with each tag as a space, for `_without_scripts`'s reason and in its way."""
    out: list[bytes] = []
    kept = at = 0
    while (start := body.find(b"<", at)) >= 0:
        end = body.find(b">", start + 2)
        if end < 0:
            break
        if body[start + 1 : start + 2] == b">":
            at = start + 1
            continue
        out += (body[kept:start], b" ")
        kept = at = end + 1
    return b"".join((*out, body[kept:]))


def page_digest(body: bytes) -> str:
    """A stable digest of a page's visible text: its scripts, styles and tags are left out."""
    stripped = _without_tags(_without_scripts(body))
    return hashlib.sha256(_WHITESPACE.sub(b" ", stripped).strip().lower()).hexdigest()


#: The row's sentence for a file whose every line tells the agent how to run the call.
ONLY_INSTRUCTIONS_DETAIL: Final = (
    "This file says how your agent should handle calls, not facts for callers. "
    "Use it in a call script."
)

_MARKDOWN_EXTENSIONS: Final = (".md", ".markdown")


def reads_as_markdown(kind: str, filename: str | None, body: str) -> bool:
    """A text upload is read as Markdown when it is named so, or when its text carries two
    kinds of Markdown markup (`structured_text.looks_like_markdown`) — a guide saved as
    `.txt` is the same guide."""
    if kind != "txt":
        return False
    if (filename or "").lower().endswith(_MARKDOWN_EXTENSIONS):
        return True
    return looks_like_markdown(body)


_ROW_SQL = """
SELECT u.id, u.source_kind, u.original_key, u.content_type, u.ingest_status,
       u.original_sha256, s.status, u.text_provenance, s.submitted_by, u.original_filename,
       u.calls_use
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.source_id = :sid
"""


#: The one statement that moves a row's status. LITERAL, with the two provenance columns
#: written through `COALESCE` so a caller that has nothing to say about them leaves them
#: alone — an f-string assembling a SET list from a caller's keys is what
#: `tests/raw_sql_guard_test.py` refuses, and correctly: SQL whose text no reader can trace
#: to a literal is SQL nobody can review.
_MARK_SQL = """
UPDATE kb_uploads
   SET ingest_status = :status,
       ingest_detail = :detail,
       text_provenance = COALESCE(:provenance, text_provenance),
       extractor = COALESCE(:extractor, extractor),
       updated_at = now()
 WHERE id = :id
"""


async def _mark(
    session: AsyncSession,
    upload_id: UUID,
    status: str,
    *,
    detail: str | None = None,
    provenance: str | None = None,
    extractor: str | None = None,
) -> None:
    """The one writer of `ingest_status`, and of the two columns that travel with it.

    A single statement rather than a read-modify-write: the sweep and the job can both
    reach one row, and neither needs to know what the other last wrote.
    """
    await session.execute(
        text(_MARK_SQL),
        {
            "id": upload_id,
            "status": status,
            "detail": detail,
            "provenance": provenance,
            "extractor": extractor,
        },
    )


async def _extract(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    upload_id: UUID,
    kind: str,
    key: str,
    content_type: str | None,
    expected_sha256: str | None,
) -> ExtractedText | None:
    """Read the client's document into text, or leave a refusal on the row and answer None.

    THE OBJECT IS READ ONCE AND NEVER LOGGED. A missing object is a refusal rather than a
    retry: the row names a key nothing answers for, and no amount of waiting produces one.
    """
    data = await read_kb_object(key)
    if not data:
        log.error("kb_ingest_object_missing", extra={"upload_id": str(upload_id)})
        await _mark(
            session,
            upload_id,
            UPLOAD_CONVERSION_FAILED,
            detail="We can no longer find that file. Upload it again.",
        )
        return None
    if expected_sha256 and hashlib.sha256(data).hexdigest() != expected_sha256:
        # The bytes in the store are not the bytes the client uploaded. It is not a
        # refusal — what we read is what a reviewer will read and what the agent will
        # answer from — but an object that moved under a row that recorded it is something
        # an operator must be able to see afterwards.
        log.warning("kb_ingest_digest_moved", extra={"upload_id": str(upload_id)})
    if len(data) > MAX_SOURCE_BYTES:
        # Belt and braces with the door's own ceiling: the two numbers are the same today
        # and the reader owns its own bound (`document_ingest.MAX_SOURCE_BYTES`).
        await _mark(
            session,
            upload_id,
            UPLOAD_CONVERSION_FAILED,
            detail="That file is larger than we can read. Split it into smaller documents.",
        )
        return None

    try:
        if kind == "image":
            if (paused := await reading_paused(session)) is not None:
                raise paused
            extracted = await ocr_images(
                [
                    OcrImage(
                        data=data,
                        mime_type=(content_type or "image/jpeg"),
                        position=1,
                    )
                ]
            )
        else:
            extracted = await _read_with_pictures(
                session, tenant_id=tenant_id, upload_id=upload_id, data=data, kind=kind
            )
    except OcrUnansweredError:
        raise
    except OcrUnavailableError as unavailable:
        # An OPERATOR fixes this, not a retry and not the client: no model leg is
        # configured for reading photographs on this deployment. The status says so, and
        # `UPLOAD_RETRYABLE` deliberately excludes it so the sweep does not ask for ever.
        log.error("kb_ingest_ocr_unavailable", extra={"reason": unavailable.reason})
        await _mark(
            session,
            upload_id,
            UPLOAD_CONVERSION_UNAVAILABLE,
            detail=f"{unavailable.detail} {unavailable.remediation}",
        )
        return None
    except DocumentRefusedError as refused:
        # The lane's own sentence, written for a shop owner, copied verbatim. Its `code`
        # goes to the log so an operator can count the shapes; the prose goes to the client.
        log.info("kb_ingest_refused", extra={"upload_id": str(upload_id), "code": refused.code})
        if isinstance(refused, PaidOcrUnusableError):
            # Refused to the client, still paid to the vendor: metered in this transaction
            # beside the refusal, exactly as a kept read is metered beside its text.
            await meter_ocr(
                session,
                tenant_id=tenant_id,
                model=refused.model,
                prompt_tokens=refused.prompt_tokens,
                output_tokens=refused.output_tokens,
                cached_tokens_in=refused.cached_prompt_tokens,
                usage_incomplete=refused.usage_incomplete,
            )
        await _mark(
            session,
            upload_id,
            UPLOAD_CONVERSION_FAILED,
            detail=f"{refused.detail} {refused.remediation}",
        )
        return None

    if extracted.model is not None:
        await meter_ocr(
            session,
            tenant_id=tenant_id,
            model=extracted.model,
            prompt_tokens=extracted.prompt_tokens,
            output_tokens=extracted.output_tokens,
            cached_tokens_in=extracted.cached_prompt_tokens,
            usage_incomplete=extracted.usage_incomplete,
        )
    return extracted


#: The seconds a Word, Excel or CSV file may take to read. The largest honest ones take a few.
MAX_DOCUMENT_READ_S: Final = 60.0


async def _read_with_pictures(
    session: AsyncSession, *, tenant_id: UUID, upload_id: UUID, data: bytes, kind: str
) -> ExtractedText:
    """A file's text with its pictures' words after the paragraph or sheet that holds them
    (D-956), and on the row the client's sentence about any picture not read.

    `read_detail` carries that sentence, as it carries a PDF's partial reading: it stays on
    the row through the publish, where `ingest_detail` is rewritten at every status. A
    file of pictures alone, on a deployment whose reader is off, is the reader's refusal
    (`conversion_unavailable`), not "no words": its words are there, unread."""
    if kind == "txt":
        parts = read_document(data, "txt")
    else:
        try:
            parts = await read_apart("document", data, kind, seconds=MAX_DOCUMENT_READ_S)
        except ReadStoppedError as stopped:
            raise DocumentUnreadableError(
                reason=f"read_stopped_{stopped.why}",
                detail="That file takes more work to open than a document should, so we stopped.",
                remediation=(
                    "Open it on your computer, remove the pages or sheets your agent does not "
                    "need, save a fresh copy and upload that one."
                ),
            ) from stopped
    pictures = await read_pictures(session, tenant_id=tenant_id, collector=parts.pictures)
    await session.execute(
        text("UPDATE kb_uploads SET read_detail = :detail WHERE id = :id"),
        {"detail": pictures.detail(), "id": upload_id},
    )
    try:
        return assemble(parts, pictures.blocks)
    except DocumentEmptyError:
        if (why := pictures.unavailable or pictures.unanswered) is not None:
            raise why from None
        raise


async def meter_ocr(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    model: str,
    prompt_tokens: int | None,
    output_tokens: int | None,
    cached_tokens_in: int | None = None,
    usage_incomplete: bool = False,
) -> None:
    """Hard rule 7, in the SAME transaction as the text the call produced.

    `kb_gloss._gloss_one`'s ending, verbatim in shape and for its reason: a model call that
    spent our credential is recorded, and a provider that declined to count tokens is the
    one state D-140 refuses to invent a number for — so it alerts instead of estimating
    from the length of the text.
    """
    if prompt_tokens is None or output_tokens is None:
        alert(
            "CORE_LOGIC",
            "kb_ocr_unmeterable",
            detail=(
                "A knowledge photograph was read by a model and the provider returned no "
                "usage block, so the spend could not be metered: it is invisible to the "
                "tenant's AI ceiling and to the platform brake. Nothing was estimated."
            ),
            tenant_id=str(tenant_id),
        )
        return
    await record_ai_assist_usage(
        session,
        tenant_id=tenant_id,
        ref=new_assist_ref(),
        tokens_in=prompt_tokens,
        tokens_out=output_tokens,
        cached_tokens_in=cached_tokens_in,
        usage_incomplete=usage_incomplete,
        model=model,
        feature=ASSIST_FEATURE_KB_OCR,
    )


async def ingest_kb_source(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Convert, approve and publish ONE knowledge source. Returns a short outcome string.

    Enqueued through the outbox by `kb/uploads.py` (so the job and the row share a
    transaction) and again by the sweep for a row that stalled. It is idempotent at every
    step: extraction is skipped when chunks already exist, approval is a CAS, and the
    publish's own re-upload guard makes a repeat a lock and a read.

    A job that may approve retries on arq's ladder rather than failing over to the sweep:
    the sweep's re-drive never approves (`may_self_approve` is False there), so an account
    member's file whose first reading raised (a dropped database connection, a reader
    fault) would otherwise be read later and left waiting for a review D-658 says it never
    needs.
    """
    try:
        return await _ingest_kb_source(payload)
    except OcrUnansweredError:
        return await _wait_for_the_reader(payload)
    except BeingReadError:
        return await _wait_for_a_turn(payload)
    except Retry:
        # Already arq's (`storage.StorageUnavailableError`), with its own wait.
        raise
    except Exception as exc:
        attempt = job_try(ctx)
        if payload.get("may_self_approve") and attempt < WORKER_MAX_TRIES:
            log.warning(
                "kb_ingest_retrying",
                extra={"source_id": str(payload.get("source_id")), "error": type(exc).__name__},
            )
            raise Retry(defer=ladder_delay_s(INGEST_RETRY_BACKOFF_S, attempt)) from exc
        raise


#: The waits for a reader that does not answer: the first ones for a moment's trouble, then this
#: often until `READER_WAITS_MAX` waits are over, about a day. Shorter than `RETRY_STALLED_AFTER`,
#: so the sweep, which never approves, does not take the upload from its own job.
READER_WAITS_S: Final = (60.0, 300.0)
READER_WAIT_S: Final = 1200.0
READER_WAITS_MAX: Final = 72
NOT_READ_NOW_DETAIL: Final = "We can't read photos right now. We will try again by ourselves."


async def _wait_for_the_reader(payload: dict[str, Any]) -> str:
    """The photo is good for all we know, so its own job is queued again, with the approval it
    carries, rather than the owner told to take the picture again."""
    tenant_id = UUID(str(payload["tenant_id"]))
    source_id = UUID(str(payload["source_id"]))
    waited = int(payload.get("waited") or 0)
    given_up = waited >= READER_WAITS_MAX
    last = OcrUnansweredError()
    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text(_ROW_SQL), {"sid": source_id})).first()
        if row is None:
            return "gone"
        await _mark(
            session,
            UUID(str(row[0])),
            UPLOAD_CONVERSION_FAILED if given_up else UPLOAD_CONVERTING,
            detail=f"{last.detail} {last.remediation}" if given_up else NOT_READ_NOW_DETAIL,
        )
    if given_up:
        alert(
            "WORKER_TERMINAL",
            "kb_ingest_stuck",
            detail=(
                "a photo in a client's knowledge waited a day for the reader, which never "
                "answered; the client is told to upload it again"
            ),
            episode=str(row[0]),
            tenant_id=str(tenant_id),
            upload_id=str(row[0]),
        )
        return "refused"
    wait_s = READER_WAITS_S[waited] if waited < len(READER_WAITS_S) else READER_WAIT_S
    await enqueue(
        "ingest_kb_source",
        {**payload, "waited": waited + 1},
        job_id=job_id_for("ingest_kb_source", "reader", str(source_id), str(waited + 1)),
        _defer_by=wait_s,
    )
    log.warning("kb_ingest_reader_not_answering", extra={"upload_id": str(row[0]), "n": waited + 1})
    return "reader_not_answering"


#: A new version of a page or a PDF with no words read, while an earlier one is answered from.
NOTHING_READ_DETAIL: Final[dict[str, str]] = {
    "url": "We could not open that page just now. Your agents still use what it said before, "
    "and we will try again by ourselves.",
    "pdf": "We could not read this file. Your agents still use the one before it. Save it again "
    "and upload it, or send its pages as photos.",
}

#: An item its owner keeps off calls (`n`), sent again: the version before it, off the calls too,
#: is replaced as a publish would replace it.
_REPLACES_KEPT_OFF_SQL = """
UPDATE kb_sources o SET status = 'archived', updated_at = now()
FROM kb_sources n
WHERE n.id = :sid AND o.tenant_id = n.tenant_id AND o.name = n.name AND o.version < n.version
  AND o.status = 'approved' AND NOT o.is_active
  AND EXISTS (SELECT 1 FROM kb_uploads u WHERE u.source_id = n.id AND u.calls_use = 'no')
"""

_EARLIER_WORDS_LIVE_SQL = """
SELECT EXISTS (
  SELECT 1 FROM kb_sources n
  JOIN kb_sources live ON live.tenant_id = n.tenant_id AND live.name = n.name
  JOIN kb_documents d ON d.source_id = live.id
  WHERE n.id = :sid AND live.id <> n.id AND live.is_active
)
"""


async def _has_words(session: AsyncSession, source_id: UUID) -> bool:
    return bool(
        await session.scalar(
            text("SELECT EXISTS (SELECT 1 FROM kb_documents WHERE source_id = :sid)"),
            {"sid": source_id},
        )
    )


#: The waits between attempts of an approving ingest, by attempt (`ladder_delay_s`).
INGEST_RETRY_BACKOFF_S: Final[tuple[float, ...]] = (30.0, 120.0)


class BeingReadError(Exception):
    """Another job is reading this file now."""


#: The wait for another job's reading, which may last as long as a job may (300 s), past every
#: retry of this one. Twice that and more, then the job fails as any other does.
TURN_WAIT_S: Final = 60.0
TURNS_MAX: Final = 12


async def _wait_for_a_turn(payload: dict[str, Any]) -> str:
    """The other reading may be the sweep's, which approves nothing, so this job comes back with
    the approval it carries rather than giving up while it lasts."""
    waited = int(payload.get("turns") or 0)
    if waited >= TURNS_MAX:
        raise BeingReadError
    source_id = str(payload["source_id"])
    await enqueue(
        "ingest_kb_source",
        {**payload, "turns": waited + 1},
        job_id=job_id_for("ingest_kb_source", "turn", source_id, str(uuid7())),
        _defer_by=TURN_WAIT_S,
    )
    log.info("kb_ingest_waits_its_turn", extra={"source_id": source_id, "n": waited + 1})
    return "being_read"


async def _say_converting(tenant_id: UUID, source_id: UUID) -> None:
    """The row says it is being read, in a transaction of its own: a reading takes up to minutes,
    and one that held the row for as long kept its owner from removing the file."""
    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text(_ROW_SQL), {"sid": source_id})).first()
        if row is None or str(row[1]) in READ_COPY_KINDS:
            return
        if not text_is_read(kind=str(row[1]), status=str(row[4]), provenance=row[7]):
            await _mark(session, UUID(str(row[0])), UPLOAD_CONVERTING)


async def _ingest_kb_source(payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    source_id = UUID(str(payload["source_id"]))
    may_self_approve = bool(payload.get("may_self_approve"))
    from apps.workers.kb_read import one_reader, read_saved_copy, still_there

    await _say_converting(tenant_id, source_id)
    async with tenant_session(tenant_id) as session:
        if not await one_reader(session, source_id):
            raise BeingReadError
        row = (await session.execute(text(_ROW_SQL), {"sid": source_id})).first()
        if row is None:
            # Deleted between the enqueue and now — a client can withdraw an upload. Not a
            # failure: there is nothing left to do and nothing to report.
            log.info("kb_ingest_source_gone", extra={"source_id": str(source_id)})
            return "gone"
        upload_id = UUID(str(row[0]))
        kind, key, content_type = str(row[1]), row[2], row[3]
        status, expected_sha256 = str(row[4]), row[5]
        review_state = str(row[6])

        # Read ONCE. A re-drive of a row whose text is already stored must not read it
        # again: for a photograph that is a second paid model call, and it would replace the
        # chunks a reviewer is reading (or has approved) with a different reading.
        # A PDF's and a link's words are read by `kb_read` below, not by the conversion lane.
        if kind not in READ_COPY_KINDS and not text_is_read(
            kind=kind, status=status, provenance=row[7]
        ):
            extracted = await _extract(
                session,
                tenant_id=tenant_id,
                upload_id=upload_id,
                kind=kind,
                key=str(key),
                content_type=content_type,
                expected_sha256=expected_sha256,
            )
            if extracted is None:
                return "refused"
            if await still_there(session, upload_id) is None:
                log.info("kb_ingest_source_gone", extra={"source_id": str(source_id)})
                return "gone"
            # A number copied from a phone's contacts carries marks nobody can see, and refusing
            # a whole price list for one gives its owner nothing to act on. Out they come, as
            # from a PDF or a page: what the owner is shown is what is stored.
            words = kb_service.without_invisible_characters(extracted.text)
            structured = reads_as_markdown(kind, row[9], words)
            try:
                stored = await kb_service.store_document_text(
                    session,
                    tenant_id=tenant_id,
                    source_id=source_id,
                    body=words,
                    structured=structured,
                )
            except ProblemError as refusal:
                # The knowledge gate's own refusal (invisible characters, empty text). Its
                # `detail` is already client-facing prose; its `remediation` names the fix.
                await _mark(
                    session,
                    upload_id,
                    UPLOAD_CONVERSION_FAILED,
                    detail=f"{refusal.detail} {refusal.remediation or ''}".strip(),
                )
                return "refused"
            if kind in REREAD_KINDS:
                await session.execute(
                    text("UPDATE kb_uploads SET text_parser = :v WHERE id = :id"),
                    {"id": upload_id, "v": PARSER_VERSION},
                )
            if stored.chunks == 0:
                # Every line of the file tells the agent how to run the call: nothing in it is
                # a fact to look up, so nothing goes live; its instructions wait on the row
                # for the owner to put into a call script.
                await _mark(
                    session,
                    upload_id,
                    UPLOAD_CONVERSION_FAILED,
                    detail=ONLY_INSTRUCTIONS_DETAIL,
                    provenance=extracted.provenance,
                    extractor=extracted.model or "parsed",
                )
                return "only_instructions"
            await _mark(
                session,
                upload_id,
                UPLOAD_RECEIVED,
                provenance=extracted.provenance,
                extractor=extracted.model or "parsed",
            )
            log.info(
                "kb_ingest_extracted",
                extra={
                    "upload_id": str(upload_id),
                    "kind": kind,
                    "provenance": extracted.provenance,
                    "chunks": stored.chunks,
                    "instructions": stored.instructions,
                    "structured": structured,
                    "discarded": len(extracted.discarded),
                },
            )

        # D-658: an account member's upload is approved once it has words, whatever read them, OCR
        # included, and whichever run did: the sweep reads one whose job is late and may not
        # approve it. The approver is the submitter, the shape every auto-approval records, so
        # "who cleared this" never answers NULL.
        if (
            may_self_approve
            and review_state == "pending_approval"
            and await _has_words(session, source_id)
        ):
            await kb_service.approve_source(session, source_id=source_id, approved_by=row[8])
            review_state = "approved"

        if kind in READ_COPY_KINDS:
            # A PDF's or a link's words, read into our copy BEFORE the publish, because a
            # PDF's words are what the publish below sends (D-868). A savepoint, because a
            # failed reading must not undo what this run already wrote; its row says why
            # (`read_detail`). A link's failed reading is tried again when its job is, since
            # opening a page costs nothing.
            copied = ""
            try:
                async with session.begin_nested():
                    copied = await read_saved_copy(
                        session,
                        tenant_id=tenant_id,
                        source_id=source_id,
                        force=kind == "url" and not await _has_words(session, source_id),
                    )
            except Exception:
                log.exception("kb_read_copy_failed", extra={"source_id": str(source_id)})
            if copied == "gone":
                log.info("kb_ingest_source_gone", extra={"source_id": str(source_id)})
                return "gone"

        if review_state not in ("approved", "archived"):
            # Waiting for a human (or rejected). Not an error and not a retry: the row sits
            # at `received`, the client's screen says what it is waiting for, and the
            # approval (the client's confirm or an admin's) enqueues this job again.
            # `updated_at` is stamped because it is the sweep's stalled-row order
            # (`_STALLED_SQL`): left as it was, the row heads every capped read and enough
            # of them hold back every genuinely stalled upload.
            # `publish_kb_source` moves a refused typed source back the same way.
            await session.execute(
                text("UPDATE kb_uploads SET updated_at = now() WHERE id = :id"),
                {"id": upload_id},
            )
            return "awaiting_review"

        if row[10] == "no":
            await session.execute(text(_REPLACES_KEPT_OFF_SQL), {"sid": source_id})
            await _mark(session, upload_id, UPLOAD_PROCESSED)
            return "kept_off_calls"

        keeps_earlier = (
            kind in READ_COPY_KINDS
            and not await _has_words(session, source_id)
            and bool(await session.scalar(text(_EARLIER_WORDS_LIVE_SQL), {"sid": source_id}))
        )
        await _mark(session, upload_id, UPLOAD_PROCESSING)

    if keeps_earlier:
        # Publishing it would take the version the agents answer from away and put nothing in
        # its place.
        await _fail(
            tenant_id,
            upload_id,
            code="kb_read_nothing",
            detail=NOTHING_READ_DETAIL[kind],
            retryable=kind == "url",
        )
        return "kept_earlier"

    # THE PUBLISH IS ITS OWN TRANSACTION AND ITS OWN SESSION, deliberately. It takes the
    # tenant's knowledge lock and makes vendor calls that can run for minutes; holding the
    # extraction's transaction open across them would pin a connection and a lock for the
    # whole of it, and a rollback would then also discard the extracted chunks — throwing
    # away a model call we have already paid for because the vendor was slow.
    async with tenant_session(tenant_id) as session:
        try:
            version = await kb_service.publish_unless_superseded(
                session, tenant_id=tenant_id, source_id=source_id
            )
        except ProblemError as failure:
            # Every publish refusal is already written for a person and carries a
            # remediation. A `dependency` refusal is the voice platform failing, not the
            # document, so it stays retryable and the sweep re-drives it; the others need a
            # person. (A client with no published agent is not a refusal since D-689: the
            # knowledge goes live and each agent receives it when it is published.)
            await _fail(
                tenant_id,
                upload_id,
                code=failure.code,
                detail=f"{failure.detail} {failure.remediation or ''}".strip(),
                retryable=failure.kind == "dependency",
            )
            return f"failed:{failure.code}"
        except Exception as failure:
            log.exception("kb_ingest_publish_failed", extra={"source_id": str(source_id)})
            await _fail(
                tenant_id,
                upload_id,
                code=type(failure).__name__,
                detail=("We could not send that to the voice platform. We will try again shortly."),
                retryable=True,
            )
            return "failed"

    await _clear_failures(upload_id)
    async with tenant_session(tenant_id) as session:
        # No script suggestion is queued from it (D-923 retired): an agent has no script of
        # its own, and a line or campaign reads the file when it is picked as a source.
        await _mark(session, upload_id, UPLOAD_PROCESSED)
        if version is None:
            await session.execute(text(_REPLACES_KEPT_OFF_SQL), {"sid": source_id})
    if version is None:
        # A later approved version of this name got there first (a re-read of a changed
        # page racing the client's own edit) and this one is archived, not published over it; or
        # its owner said meanwhile to keep it off calls.
        log.info("kb_ingest_superseded", extra={"source_id": str(source_id)})
        return "superseded"
    log.info("kb_ingest_published", extra={"source_id": str(source_id), "version": version})
    return f"published:v{version}"


async def delete_kb_upload_objects(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Delete every object of one removed upload, by its prefix (`uploads.remove_upload`).

    Enqueued through the outbox in the removal's transaction, so it runs only once the rows
    are gone. A storage fault raises for arq to retry; a repeat lists nothing and is a no-op.
    """
    tenant_id = UUID(str(payload["tenant_id"]))
    upload_id = UUID(str(payload["upload_id"]))
    removed = await delete_objects(
        await keys_under(kb_upload_prefix(tenant_id=tenant_id, upload_id=upload_id))
    )
    log.info("kb_upload_objects_deleted", extra={"upload_id": str(upload_id), "objects": removed})
    return f"deleted:{removed}"


async def publish_kb_source(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Publish ONE approved typed source. Returns a short outcome string.

    Enqueued through the outbox in the approving transaction — `kb/service.submit_source`
    for an auto-approval (D-658), `kb/uploads.approve_and_publish` for an admin's (D-951) —
    and re-driven by `sweep_kb_uploads` for one that has not gone live. An upload never
    comes here: `ingest_kb_source` publishes those, after reading them.

    A publish refusal is NOT raised for arq to retry, because none of them heals on a
    retry seconds later: the sweep tries again once it is stale, and the source reads
    "approved, not live" on the client's screen and "Going live" on the operator's —
    counted, so one that never goes live alarms.
    Anything that is not a `ProblemError` is raised: the job fails, and `sweep_kb_uploads`
    re-drives the source, which arq would not (it retries only on `Retry`).
    """
    tenant_id = UUID(str(payload["tenant_id"]))
    source_id = UUID(str(payload["source_id"]))
    try:
        async with tenant_session(tenant_id) as session:
            version = await kb_service.publish_unless_superseded(
                session, tenant_id=tenant_id, source_id=source_id
            )
    except ProblemError as refusal:
        log.warning(
            "kb_auto_publish_refused",
            extra={"source_id": str(source_id), "code": refusal.code},
        )
        # Moves the row to the back of the sweep's queue, so a source that keeps being
        # refused cannot take every slot of every tick.
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE kb_sources SET updated_at = now() WHERE id = :sid"),
                {"sid": source_id},
            )
        await _count_retryable_failure(
            tenant_id,
            source_id,
            code=refusal.code,
            stuck="an approved typed knowledge source has been refused at publish {n} times "
            "running (last {code}); it stays 'approved, not live' and the sweep keeps "
            "re-driving it",
        )
        return f"failed:{refusal.code}"
    await _clear_failures(source_id)
    if version is None:
        log.info("kb_auto_publish_superseded", extra={"source_id": str(source_id)})
        return "superseded"
    log.info("kb_auto_published", extra={"source_id": str(source_id), "version": version})
    return f"published:v{version}"


async def _fail(
    tenant_id: UUID, upload_id: UUID, *, code: str, detail: str, retryable: bool
) -> None:
    """Record a failure on the row in a session of its own.

    ITS OWN TRANSACTION, because the one it is reporting has just rolled back: writing the
    reason into the session that failed writes it into the rollback. `retryable` chooses
    between a status the sweep will pick up again (`processing`) and one it will not
    (`error`) — the difference between "the vendor was busy" and "this cannot work".
    """
    async with tenant_session(tenant_id) as session:
        await _mark(
            session,
            upload_id,
            UPLOAD_PROCESSING if retryable else UPLOAD_ERROR,
            detail=detail,
        )
    log.warning(
        "kb_ingest_failed",
        extra={"upload_id": str(upload_id), "code": code, "retryable": retryable},
    )
    if retryable:
        await _count_retryable_failure(tenant_id, upload_id, code=code)


#: Consecutive retryable publish failures (one per sweep re-drive, every
#: `RETRY_STALLED_AFTER`) before the row is alarmed: about six hours of the voice platform
#: refusing it. The row keeps being re-driven; the alarm is what stops it looping unseen.
STUCK_AFTER_FAILURES: Final = 12
#: Long enough to span `STUCK_AFTER_FAILURES` re-drives with room; a row that stops failing
#: has its count cleared on success.
_FAILURE_COUNT_TTL_S: Final = 3 * 86_400


def _failure_key(upload_id: UUID) -> str:
    return f"kb_ingest:failures:{upload_id}"


async def _count_retryable_failure(
    tenant_id: UUID,
    upload_id: UUID,
    *,
    code: str,
    stuck: str = "a knowledge upload has failed to publish {n} times running (last {code}); "
    "it stays 'processing' and the sweep keeps re-driving it",
) -> None:
    """Count a retryable failure in Redis (no column holds attempts), and alarm once the row
    has failed `STUCK_AFTER_FAILURES` times running. Best effort: an unreadable Redis is
    logged and the row is re-driven as before. `upload_id` is the row counted: an upload,
    or a typed source (which has none) with its own `stuck` sentence."""
    key = _failure_key(upload_id)
    try:
        redis = get_redis()
        failures = int(await redis.incr(key))
        await redis.expire(key, _FAILURE_COUNT_TTL_S)
    except Exception as exc:
        log.warning("kb_ingest_failure_uncounted", extra={"error": type(exc).__name__})
        return
    if failures >= STUCK_AFTER_FAILURES:
        alert(
            "WORKER_TERMINAL",
            "kb_ingest_stuck",
            detail=stuck.format(n=failures, code=code),
            episode=str(upload_id),
            tenant_id=str(tenant_id),
            upload_id=str(upload_id),
        )


async def _clear_failures(upload_id: UUID) -> None:
    try:
        await get_redis().delete(_failure_key(upload_id))
    except Exception as exc:
        log.warning("kb_ingest_failure_unclear", extra={"error": type(exc).__name__})


# --- The sweep: stalled ingests, and links whose page moved --------------------------


#: ⚠ **THIS QUERY USED TO JOIN `kb_sources`, AND THAT MADE THE WHOLE LINK ARM DEAD CODE**
#: (found 7 Sep 2026). The sweep runs on `untenanted_session()`, `kb_uploads` has an
#: ops-read policy and `kb_sources` deliberately has none — it holds client content, and
#: `db/registry.py`'s `retention_worklist` entry states that not giving it one is the
#: price the whole ops-read shape exists to avoid. So the inner join matched **zero rows,
#: always**: no URL knowledge source has ever been re-read and `change_detected_at` has
#: never been set. Nothing errored, nothing alarmed, and the tests missed it because they
#: drive `_recheck_link` directly rather than the sweep.
#:
#: So the source's `name` and `is_active` are read in a SECOND, TENANT-SCOPED pass
#: (`_due_link_sources`) rather than bought with a policy widening. Two round trips per
#: tick against a `LIMIT`-ed page is the cost, and it is the right one: a policy on
#: `kb_sources` would be permanent and platform-wide, to save one query on a cron.
_DUE_LINKS_SQL = """
SELECT u.id, u.tenant_id, u.source_id, u.source_url, u.content_digest
FROM kb_uploads u
WHERE u.source_kind = 'url'
  AND (u.last_checked_at IS NULL OR u.last_checked_at
       < CASE WHEN u.site_id IS NULL THEN CAST(:due AS timestamptz) ELSE :site_due END)
  AND u.tenant_id <> ALL(:closed)
-- Each client's oldest first, then each one's second: one client's site does not take the tick.
ORDER BY row_number() OVER (PARTITION BY u.tenant_id ORDER BY u.last_checked_at NULLS FIRST, u.id),
         u.last_checked_at NULLS FIRST
LIMIT :limit
"""

#: The half that needs the tenant's own seat: is this source still active, and what is it
#: called. Keyed by id and re-stating `tenant_id` because a scoped read that also names
#: its tenant is the shape the rest of this repo uses — RLS is the floor, not the plan.
_LINK_SOURCE_SQL = """
SELECT id, name FROM kb_sources
WHERE tenant_id = :tenant_id AND id = ANY(:source_ids) AND is_active = true
"""

#: A due link whose source is not active (an archived version, one waiting for approval) is
#: stamped as visited rather than left as it was: the due read is oldest-first and capped,
#: so unstamped rows would head every tick and, once there were enough of them, no active
#: link would be re-read. Re-visited a day later, so a version made live again is re-read.
_LINK_SKIPPED_SQL = """
UPDATE kb_uploads SET last_checked_at = now()
WHERE tenant_id = :tenant_id AND id = ANY(:upload_ids)
"""

_STALLED_SQL = """
SELECT u.tenant_id, u.source_id
FROM kb_uploads u
WHERE u.ingest_status = ANY(:statuses) AND u.updated_at < :stale
  AND u.tenant_id <> ALL(:closed)
ORDER BY u.updated_at
LIMIT :limit
"""


#: Typed sources approved and never live, whoever approved them: approved means live
#: (D-951), so an account member's auto-approval (D-658) and an admin's approval are the same
#: case here. Never published, no upload behind it, and no LATER version that has been
#: approved. An approved upload is not this arm's: it sits at `received` or `processing`
#: until it is live, and `_STALLED_SQL` re-drives those through `ingest_kb_source`, which
#: publishes an approved version whoever approved it. An upload at `error` stays out of
#: both, because its refusal needs a person (`UPLOAD_RETRYABLE`).
_UNPUBLISHED_TYPED_SQL = """
SELECT s.id
FROM kb_sources s
WHERE s.status = 'approved' AND s.published_at IS NULL AND NOT s.is_active
  AND s.updated_at < :stale
  AND NOT EXISTS (SELECT 1 FROM kb_uploads u WHERE u.source_id = s.id)
  AND NOT EXISTS (
    SELECT 1 FROM kb_sources n
    WHERE n.tenant_id = s.tenant_id AND n.name = s.name AND n.version > s.version
      AND n.approved_at IS NOT NULL
  )
ORDER BY s.updated_at
LIMIT :limit
"""


#: `assert_account_open`'s two conditions, read once for the fleet.
_CLOSED_TENANTS_SQL = (
    "SELECT id FROM organizations WHERE deleted_at IS NOT NULL OR status = 'churned'"
)


async def _closed_tenants() -> frozenset[UUID]:
    """Accounts the sweep leaves alone: every publish to one is refused (`account_closed`), so
    its rows would fail each tick and hold places in the capped reads. A reopened account is
    out of this set and catches up on the next tick.

    `admin_session`, because `organizations` answers an untenanted session with no rows."""
    async with admin_session() as session:
        rows = await session.execute(text(_CLOSED_TENANTS_SQL))
        return frozenset(UUID(str(row)) for row in rows.scalars())


async def _open_tenants_holding_knowledge(closed: frozenset[UUID]) -> list[UUID]:
    from apps.workers.kb_gloss import tenants_holding_knowledge

    return [tenant for tenant in await tenants_holding_knowledge() if tenant not in closed]


async def _unpublished_typed_sources(
    now: datetime, closed: frozenset[UUID]
) -> list[tuple[UUID, UUID]]:
    """`(tenant_id, source_id)` for every typed source `_UNPUBLISHED_TYPED_SQL` names.

    Per tenant, because `kb_sources` is FORCE-RLS'd and answers an untenanted session with
    nothing; the tenant list is `kb_gloss.tenants_holding_knowledge`, the index every
    knowledge sweep already walks. Walked from where the last tick's cap stopped
    (`fleet_walk.WalkCursor`), so a few tenants with many stuck sources cannot take every
    slot of every tick while the tenants after them wait.
    """
    found: list[tuple[UUID, UUID]] = []
    cursor = WalkCursor("kb_unpublished_typed")
    for tenant_id in await cursor.order(await _open_tenants_holding_knowledge(closed)):
        remaining = MAX_RETRIES_PER_TICK - len(found)
        if remaining <= 0:
            break
        await cursor.reached(tenant_id)
        async with tenant_session(tenant_id) as session:
            rows = (
                await session.execute(
                    text(_UNPUBLISHED_TYPED_SQL),
                    {"stale": now - RETRY_STALLED_AFTER, "limit": remaining},
                )
            ).scalars()
            found.extend((tenant_id, UUID(str(source_id))) for source_id in rows)
    return found


#: The files read by our own code, with no model, so that reading them again costs nothing.
REREAD_KINDS: Final = frozenset({"txt", "csv", "docx", "xlsx"})

#: Live files read by an older `PARSER_VERSION`, the oldest first.
_STALE_PARSE_SQL = """
SELECT u.id FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.source_kind = ANY(:kinds) AND s.is_active = true AND s.status <> 'archived'
  AND (u.text_parser IS NULL OR u.text_parser < :version)
ORDER BY u.created_at
LIMIT :limit
"""

_REPARSE_ROW_SQL = """
SELECT u.source_id, u.original_key, u.original_filename, u.original_sha256, s.name, s.uri,
       s.submitted_by, s.approved_by, s.status, u.call_instructions, u.text_parser,
       u.source_kind, u.content_type, u.calls_use
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.id = :id
"""

#: The most uploads one tick re-reads. Each that changed is a new version and a publish.
MAX_REPARSE_PER_TICK: Final = 10


async def _stale_parses(closed: frozenset[UUID]) -> list[tuple[UUID, UUID]]:
    """`(tenant_id, upload_id)` of live files read by an older reading, per tenant
    for `_unpublished_typed_sources`' reason (FORCEd RLS)."""
    found: list[tuple[UUID, UUID]] = []
    cursor = WalkCursor("kb_stale_parse")
    for tenant_id in await cursor.order(await _open_tenants_holding_knowledge(closed)):
        remaining = MAX_REPARSE_PER_TICK - len(found)
        if remaining <= 0:
            break
        await cursor.reached(tenant_id)
        async with tenant_session(tenant_id) as session:
            rows = (
                await session.execute(
                    text(_STALE_PARSE_SQL),
                    {
                        "version": PARSER_VERSION,
                        "limit": remaining,
                        "kinds": sorted(REREAD_KINDS),
                    },
                )
            ).scalars()
            found.extend((tenant_id, UUID(str(upload_id))) for upload_id in rows)
    return found


async def reparse_kb_upload(*, tenant_id: UUID, upload_id: UUID) -> str:
    """Read one live file again with the current reading, from the file we hold. One with
    pictures keeps its text: their words cost the client a reading, which nobody asked for.

    When the new reading differs from the stored one, it becomes a NEW VERSION of the same
    named source rather than a rewrite of the approved one (`store_document_text` never
    touches approved words). A version the client approved themselves is approved again in
    the same name, as their upload was (D-658); one an operator approved waits for review
    and the live version keeps answering meanwhile. Either way the upload is stamped first,
    so the sweep never offers it twice.
    """
    from apps.api.kb.uploads import file_extension, stored_content_type
    from apps.workers.storage import kb_object_key, store_kb_object

    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text(_REPARSE_ROW_SQL), {"id": upload_id})).first()
        if row is None:
            return "gone"
        if row[10] is not None and int(row[10]) >= PARSER_VERSION:
            return "current"
        await session.execute(
            text("UPDATE kb_uploads SET text_parser = :v WHERE id = :id"),
            {"id": upload_id, "v": PARSER_VERSION},
        )
        source_id, key, filename = UUID(str(row[0])), row[1], row[2]
        if row[8] == "archived" or not key:
            return "skipped"
        data = await read_kb_object(str(key))
        if not data:
            return "no_file"
        kind = str(row[11])
        try:
            if kind == "txt":
                parts = read_document(data, "txt")
            else:
                parts = await read_apart("document", data, kind, seconds=MAX_DOCUMENT_READ_S)
            if parts.pictures.kept or parts.pictures.not_read:
                return "has_pictures"
            body = kb_service.without_invisible_characters(assemble(parts, {}).text)
        except (DocumentRefusedError, ReadStoppedError):
            return "unreadable"
        if reads_as_markdown(kind, filename, body):
            reading = read_markdown(body)
            wanted = [chunk.content for chunk in kb_service.chunk_groups(reading.facts)]
            instructions = kb_service.instruction_rows(reading.instructions)
        elif kind == "txt":
            return "unchanged"
        else:
            wanted, instructions = kb_service.chunk_text(body), []
        held = [
            str(content)
            for content in (
                await session.execute(
                    text("SELECT content FROM kb_documents WHERE source_id = :sid ORDER BY idx"),
                    {"sid": source_id},
                )
            ).scalars()
        ]
        if held == wanted and (row[9] or []) == instructions:
            return "unchanged"

        self_approved = row[7] is not None and row[7] == row[6]
        new_source, version, _status = await kb_service.insert_source_version(
            session,
            tenant_id=tenant_id,
            name=str(row[4]),
            kind="file",
            uri=row[5],
            submitted_by=row[6],
        )
        new_upload = uuid7()
        new_key = kb_object_key(
            tenant_id=tenant_id,
            upload_id=new_upload,
            slot="original",
            suffix=file_extension(str(filename or "document.md")),
        )
        # A copy under the new upload's own prefix, so removing either version's object
        # never takes the other's file with it.
        content_type = str(row[12] or stored_content_type(str(filename or "document.md")))
        await store_kb_object(key=new_key, data=data, content_type=content_type)
        async with or_no_file(new_key):
            await session.execute(
                text(
                    "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, original_key, "
                    "original_filename, original_bytes, original_sha256, content_type, "
                    "ingest_status, calls_use, created_at, updated_at) VALUES (:id, :tid, :sid, "
                    ":kind, :key, :fname, :bytes, :sha, :content_type, :status, :use, now(), now())"
                ),
                {
                    "use": row[13],
                    "id": new_upload,
                    "tid": tenant_id,
                    "sid": new_source,
                    "kind": kind,
                    "content_type": content_type,
                    "key": new_key,
                    "fname": filename,
                    "bytes": len(data),
                    "sha": row[3],
                    "status": UPLOAD_RECEIVED,
                },
            )
            await enqueue_ingest(
                session, tenant_id=tenant_id, source_id=new_source, may_self_approve=self_approved
            )
    log.info(
        "kb_upload_reparsed",
        extra={"upload_id": str(upload_id), "source_id": str(new_source), "version": version},
    )
    return "new_version"


async def sweep_kb_uploads(ctx: dict[str, Any]) -> str:
    """Re-drive ingests that stalled, publish typed knowledge that never went live, and
    re-read links whose page may have moved.

    **ONE SWEEP FOR TWO JOBS, and they are the same job seen twice**: both walk
    `kb_uploads` on a timer asking "does this row still reflect reality". A second cron
    would be a second registration, a second alarm story and a second place to forget the
    tenant loop.

    ═══ WHY A SWEEP AND NOT ONLY AN ENQUEUE (`kb_gloss.py`'s argument) ═══

    A cron that selects the rows still owed work is SELF-HEALING in a way an enqueue is
    not: a lost job, a worker restart mid-publish, an agent that was not live when the
    upload landed and is live now, and a row written by a path nobody has invented yet all
    converge on the next tick with no reconciliation code.

    ═══ WHAT A CHANGED LINK DOES ═══

    It submits a NEW VERSION of the same named source. If a member of the account linked
    the page, that version is approved in the linker's name and queued for
    `ingest_kb_source`, which publishes it (D-658: "the client linked the page, so its
    updates are theirs"). If an operator linked it, the version is `pending_approval` and
    the agent keeps answering from the live one until somebody approves it. Either way the
    publish attaches the new copy BEFORE withdrawing the old one, so the rollover has no
    gap and the old copy is deleted at the vendor rather than orphaned.

    It is also reversible in the ordinary way: the superseded version is archived, not
    deleted, so FLOWS §7's rollback is a publish of the older row.

    ═══ AND EVERY AGENT CATCHES UP ON ITS TENANT'S KNOWLEDGE (D-689) ═══

    Knowledge belongs to the client, so an agent created after the last publish owes a T0
    block (`_catch_up_agents`).
    """
    now = datetime.now(UTC)
    redriven = 0
    closed = await _closed_tenants()
    async with untenanted_session() as session:
        stalled = (
            await session.execute(
                text(_STALLED_SQL),
                {
                    "statuses": list(UPLOAD_RETRYABLE),
                    "stale": now - RETRY_STALLED_AFTER,
                    "limit": MAX_RETRIES_PER_TICK,
                    "closed": list(closed),
                },
            )
        ).all()
        due = (
            await session.execute(
                text(_DUE_LINKS_SQL),
                {
                    "due": now - RESCRAPE_AFTER,
                    "site_due": now - RESCRAPE_SITE_PAGE_AFTER,
                    "limit": MAX_LINKS_PER_TICK,
                    "closed": list(closed),
                },
            )
        ).all()

    failures: list[str] = []
    # One clock for every arm below: a re-drive can read a document for minutes and a link can
    # hold its whole deadline, and past `job_timeout` arq kills the sweep wherever it is. What
    # is not started keeps its place for the next tick.
    budget = WalkBudget()
    for tenant_id, source_id in stalled:
        if budget.spent():
            break
        # Through the JOB, not by calling the body: one path into ingestion, so a retry
        # cannot take a shortcut the first attempt did not.
        try:
            await ingest_kb_source(
                ctx,
                {
                    "tenant_id": str(tenant_id),
                    "source_id": str(source_id),
                    # A re-drive NEVER approves anything. The approval decision belonged to
                    # the request that made the upload; a sweep has no submitter and no
                    # authority.
                    "may_self_approve": False,
                },
            )
        except Exception as exc:
            _sweep_item_failed(failures, "redrive", source_id, exc)
            await _to_the_back(tenant_id, source_id)
            continue
        redriven += 1

    # An approved typed source that is not live: its publish was refused or its job was
    # lost. Through the JOB, for the reason the re-drive above goes through
    # `ingest_kb_source`.
    published = 0
    for tenant_id, source_id in await _unpublished_typed_sources(now, closed):
        if budget.spent():
            break
        try:
            await publish_kb_source(ctx, {"tenant_id": str(tenant_id), "source_id": str(source_id)})
        except Exception as exc:
            _sweep_item_failed(failures, "typed", source_id, exc)
            await _to_the_back(tenant_id, source_id, table="kb_sources", key="id")
            continue
        published += 1

    # A file read before the current reading (`structured_text.PARSER_VERSION`): read
    # again from the file we hold, so a deploy that changes the reading reaches every live
    # file within a few ticks with nobody uploading anything.
    reparsed = 0
    for tenant_id, upload_id in await _stale_parses(closed):
        if budget.spent():
            break
        try:
            if await reparse_kb_upload(tenant_id=tenant_id, upload_id=upload_id) == "new_version":
                reparsed += 1
        except Exception as exc:
            _sweep_item_failed(failures, "reparse", upload_id, exc)

    caught_up = await _catch_up_agents(failures, closed, budget)

    names = await _due_link_sources(due)

    changed = 0
    checked = 0
    skipped: dict[UUID, list[UUID]] = {}
    for row in due:
        # A source that is inactive, or that the tenant's own seat cannot see, is not an
        # error and not an alarm — it is a link whose source was switched off between the
        # two reads. Skipping it is the whole reason the name lookup is a filter as well
        # as a lookup.
        name = names.get((UUID(str(row[1])), UUID(str(row[2]))))
        if name is None:
            skipped.setdefault(UUID(str(row[1])), []).append(UUID(str(row[0])))
            continue
        if budget.spent():
            continue
        checked += 1
        try:
            if await _recheck_link(
                upload_id=UUID(str(row[0])),
                tenant_id=UUID(str(row[1])),
                url=str(row[3]),
                known_digest=row[4],
                name=name,
            ):
                changed += 1
        except Exception as exc:
            _sweep_item_failed(failures, "link", UUID(str(row[2])), exc)
    for owner, upload_ids in skipped.items():
        async with tenant_session(owner) as session:
            await session.execute(
                text(_LINK_SKIPPED_SQL), {"tenant_id": owner, "upload_ids": upload_ids}
            )

    log.info(
        "kb_upload_sweep",
        extra={
            "redriven": redriven,
            "typed": published,
            "reparsed": reparsed,
            "caught_up": caught_up,
            "links": checked,
            "changed": changed,
        },
    )
    if failures:
        # Every other item has run; failing the tick now keeps the job's own retry, DLQ and
        # alarm on what did not heal, instead of a green return over it. The alarm is raised
        # here because the one `job_failure` raises for a job names only the exception class.
        named = f"{len(failures)} item(s) raised: {', '.join(failures[:_SWEEP_FAILURES_NAMED])}"
        alert(
            "WORKER_TERMINAL",
            "kb_sweep_incomplete",
            detail=f"The half-hourly knowledge sweep could not finish. {named}",
        )
        raise KbSweepIncompleteError(named)
    return (
        f"redriven={redriven} typed={published} reparsed={reparsed} caught_up={caught_up} "
        f"links={checked} "
        f"changed={changed}"
    )


async def _to_the_back(
    tenant_id: UUID,
    source_id: UUID,
    *,
    table: Literal["kb_uploads", "kb_sources"] = "kb_uploads",
    key: Literal["source_id", "id"] = "source_id",
) -> None:
    """Put a re-drive that raised behind the others waiting. The raise rolled its own marks
    back, so without this it stays the oldest row and `MAX_RETRIES_PER_TICK` of them would be
    the whole batch on every tick."""
    try:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(f"UPDATE {table} SET updated_at = now() WHERE {key} = :sid"),
                {"sid": source_id},
            )
    except Exception as exc:
        log.warning("kb_redrive_not_moved", extra={"error": type(exc).__name__})


async def _catch_up_agents(
    failures: list[str], closed: frozenset[UUID], budget: WalkBudget | None = None
) -> int:
    """Bring every agent of every tenant holding knowledge up to that knowledge (D-689).

    The sweep's arm of `kb/service.catch_up_agent`: an agent created or restored after its
    tenant last published converges here within a tick even if nobody publishes it. One
    transaction per agent, so one agent's failure neither rolls back nor starves its
    neighbours; an agent whose tenant is mid-publish is skipped (TRY-lock) and selected
    again next tick. Returns the agents that changed.
    """
    changed = 0
    visited = 0
    async for tenant_id in resumed_walk(
        "kb_catch_up", await _open_tenants_holding_knowledge(closed), budget or WalkBudget()
    ):
        # Checked before the tenant is handled, so the next tick starts with it.
        if visited >= MAX_CATCH_UP_AGENTS_PER_TICK:
            break
        try:
            async with tenant_session(tenant_id) as session:
                agents = await kb_service.knowledge_agents(session, tenant_id=tenant_id)
        except Exception as exc:
            # Named at the end with the rest; raised here, every later tick would stop here too.
            _sweep_item_failed(failures, "catch_up", tenant_id, exc)
            continue
        for agent_id in agents:
            visited += 1
            try:
                async with tenant_session(tenant_id) as session:
                    result = await kb_service.catch_up_agent(
                        session, tenant_id=tenant_id, agent_id=agent_id
                    )
            except Exception as exc:
                _sweep_item_failed(failures, "catch_up", agent_id, exc)
                continue
            if result:
                changed += 1
    return changed


#: How many failed items the tick's error names before it stops listing them.
_SWEEP_FAILURES_NAMED = 5


class KbSweepIncompleteError(RuntimeError):
    """A sweep tick in which at least one item raised; every other item was processed."""


def _sweep_item_failed(failures: list[str], arm: str, item_id: UUID, exc: Exception) -> None:
    """Record one item's failure so the tick can move on to the next.

    One item must not stop the tick. Raised straight out of the loop, a single upload whose
    object cannot be read (a storage outage, a lost key) ended the sweep before every later
    re-drive, the typed-knowledge arm (D-658) and the link re-reads — and its `converting`
    mark rolled back with it, so the same row led the queue on every tick. Ids and the
    `_failure_name` only: a driver or vendor error can quote the row or page it failed on
    (hard rule 6).
    """
    name = _failure_name(exc)
    failures.append(f"{arm}:{item_id}:{name}")
    log.error(
        "kb_upload_sweep_item_failed",
        # A source id, or an agent id for the `catch_up` arm.
        extra={"arm": arm, "item_id": str(item_id), "error": name},
    )


def _failure_name(exc: Exception) -> str:
    """The class, our own refusal code, and the line of ours it came from. Never the message."""
    name = type(exc).__name__
    if isinstance(exc, ProblemError):
        name = f"{name}({exc.code})"
    ours = [
        frame
        for frame in traceback.extract_tb(exc.__traceback__)
        if "/apps/" in frame.filename.replace("\\", "/")
    ]
    return f"{name} at {Path(ours[-1].filename).name}:{ours[-1].lineno}" if ours else name


async def _due_link_sources(due: Sequence[Any]) -> dict[tuple[UUID, UUID], str]:
    """`(tenant_id, source_id) -> name`, for the ACTIVE sources among the due rows.

    One scoped read per tenant rather than one per row: a tick is `MAX_LINKS_PER_TICK`
    rows and they cluster by tenant, so this is a handful of sessions at most. The
    dictionary doubles as the active filter — an id absent from it is a source that is
    switched off, or one this tenant's own seat cannot see, and either way the link is
    not re-read.
    """
    by_tenant: dict[UUID, set[UUID]] = {}
    for row in due:
        by_tenant.setdefault(UUID(str(row[1])), set()).add(UUID(str(row[2])))

    names: dict[tuple[UUID, UUID], str] = {}
    for tenant_id, source_ids in by_tenant.items():
        async with tenant_session(tenant_id) as session:
            rows = (
                await session.execute(
                    text(_LINK_SOURCE_SQL),
                    {"tenant_id": tenant_id, "source_ids": list(source_ids)},
                )
            ).all()
        for source_id, name in rows:
            names[(tenant_id, UUID(str(source_id)))] = str(name)
    return names


#: Is this reading of the page already a LATER version of the same source? The row being
#: checked keeps the digest it was published with (it is half of that version's publish
#: identity, `kb/service._link_digest`), so until a person reviews the new version the page
#: still differs from it on every tick. A later version carrying this exact digest — pending,
#: rejected or live — means the change was already submitted, and submitting it again would
#: put one more identical version in the review queue every day. Only LATER versions count:
#: a page that returns to what an older, archived version said is a change worth reviewing.
_CHANGE_ALREADY_SUBMITTED_SQL = """
SELECT 1
FROM kb_uploads cu
JOIN kb_sources cs ON cs.id = cu.source_id
JOIN kb_sources s ON s.tenant_id = cs.tenant_id AND s.name = cs.name AND s.version > cs.version
JOIN kb_uploads u ON u.source_id = s.id
WHERE cu.id = :checked AND u.content_digest = :d
LIMIT 1
"""


#: Who linked the page this upload row reads: the most recent version of the same named
#: source that a PERSON submitted (a re-read version records nobody), and whether that
#: person is a member of this account. An operator's id is never in `memberships`.
_LINKED_BY_SQL = """
SELECT s.submitted_by,
       EXISTS (
         SELECT 1 FROM memberships m WHERE m.tenant_id = s.tenant_id AND m.user_id = s.submitted_by
       )
FROM kb_uploads cu
JOIN kb_sources cs ON cs.id = cu.source_id
JOIN kb_sources s ON s.tenant_id = cs.tenant_id AND s.name = cs.name AND s.submitted_by IS NOT NULL
WHERE cu.id = :checked
ORDER BY s.version DESC
LIMIT 1
"""


#: Said on a page in use that did not open at its daily check, until it opens again. Its agents
#: go on answering from it, so its owner has to know that nobody is reading it any more.
PAGE_NOT_OPENING: Final = "This page has not opened since "
_PAGE_NOT_OPENING_TAIL: Final = (
    ". Your agents still use what it said before. If it has moved, add its new address and "
    "remove this one."
)

#: The first day is kept however many checks fail, and a sentence about a reading is not lost.
_NOT_OPENED_SQL: Final = """
UPDATE kb_uploads SET last_checked_at = now(),
       read_detail = CASE WHEN COALESCE(read_state, 'ready') = 'ready'
                          THEN COALESCE(read_detail, :detail)
                          ELSE read_detail END
WHERE id = :id
"""
_OPENED_SQL: Final = """
UPDATE kb_uploads SET last_checked_at = now(),
       read_detail = CASE WHEN starts_with(read_detail, :said) THEN NULL ELSE read_detail END
WHERE id = :id
"""


async def _answers_with_the_front_page(url: str, page: bytes) -> bool:
    """Is `page`, read at `url`, the site's front page? Many sites send every address they no
    longer have there. Taken for a change, the front page's words would replace the price list
    the agents were given, and nobody would be told that the list is gone."""
    asked = httpx.URL(url)
    front = asked.copy_with(path="/", query=None, fragment=None)
    if (asked.path, asked.query) == (front.path, front.query):
        return False
    held = await fetch_page(str(front))
    return held is not None and page_digest(held) == page_digest(page)


#: From this share of a page's words already held, it is the page we read before, changed.
_SAME_PAGE_SHARE: Final = 0.5

_HELD_WORDS_SQL: Final = (
    "SELECT string_agg(d.content, ' ' ORDER BY d.idx) FROM kb_documents d "
    "JOIN kb_uploads u ON u.source_id = d.source_id WHERE u.id = :id"
)


def _runs(words: str) -> list[tuple[str, ...]]:
    """Each three words in a row, so a word two unrelated pages share does not count."""
    said = [word.casefold() for word in WORD.findall(words)]
    return [tuple(said[at : at + 3]) for at in range(max(1, len(said) - 2))] if said else []


def same_page_share(before: str, now: str) -> float:
    """How much of what a page says now it said before, from 0 to 1."""
    runs = _runs(now)
    held = set(_runs(before))
    return sum(run in held for run in runs) / len(runs) if runs else 0.0


async def _was_the_front_page(*, tenant_id: UUID, upload_id: UUID, page: bytes) -> bool:
    """Did the owner link another address of the front page (`/index.html`, `/en`, `/?ref=1`)? It
    then reads the same as `/` on every day, and its changes are changes. Told apart from an
    address that is gone by the words we hold of it, which a removed price list does not share
    with a front page beyond its menu."""
    from apps.workers.kb_read import page_text

    async with tenant_session(tenant_id) as session:
        held = await session.scalar(text(_HELD_WORDS_SQL), {"id": upload_id})
    # Taken apart, since a page of many blocks is slow to read and this is the event loop.
    now = await asyncio.to_thread(page_text, page)
    return same_page_share(held or "", now) >= _SAME_PAGE_SHARE


async def _recheck_link(
    *,
    upload_id: UUID,
    tenant_id: UUID,
    url: str,
    known_digest: str | None,
    name: str,
) -> bool:
    """Read one page, and submit a new version if it has materially changed — approved and
    queued for publishing when a member linked the page, for review otherwise.

    **THE SSRF GATE RUNS HERE, NOT ONLY AT SUBMISSION, AND THAT IS THE POINT OF RUNNING IT
    TWICE.** The name belongs to whoever typed it, so a host that answered publicly when
    the link was added can answer `169.254.169.254` today — a time-of-check/time-of-use
    hole rather than a filter hole, which is exactly what `integrations/egress_guard.py`
    exists to narrow and what its docstring's CVE list is about. Redirects are followed by
    hand for the same reason: each hop is a NEW destination and is vetted before it is
    opened.
    """
    fetched = await fetch_page(url)
    if (
        fetched is not None
        and known_digest is not None
        and page_digest(fetched) != known_digest
        and await _answers_with_the_front_page(url, fetched)
        and not await _was_the_front_page(tenant_id=tenant_id, upload_id=upload_id, page=fetched)
    ):
        fetched = None
    async with tenant_session(tenant_id) as session:
        # The fetch ran outside any transaction, and the sweep read this row before it, so
        # the owner may have removed the link meanwhile; a change filed now would bring the
        # removed name back. The row lock is the one `uploads.remove_upload` takes first, so
        # a removal either finished before this (no row) or waits for this to commit.
        still_linked = (
            await session.execute(
                text(
                    "SELECT s.name, u.site_id, u.calls_use FROM kb_uploads u "
                    "JOIN kb_sources s ON s.id = u.source_id WHERE u.id = :id FOR UPDATE OF u"
                ),
                {"id": upload_id},
            )
        ).first()
        if still_linked is None:
            return False
        # It may have been renamed while the page was read, and a version under the old name
        # would stand beside it instead of replacing it.
        name = str(still_linked[0])
        if fetched is None:
            # A page we could not read proves nothing about whether it changed. The clock
            # still moves so one unreachable host cannot monopolise every tick.
            today = datetime.now(IST).strftime("%-d %b %Y")
            await session.execute(
                text(_NOT_OPENED_SQL),
                {"id": upload_id, "detail": f"{PAGE_NOT_OPENING}{today}{_PAGE_NOT_OPENING_TAIL}"},
            )
            return False
        digest = page_digest(fetched)
        await session.execute(text(_OPENED_SQL), {"id": upload_id, "said": PAGE_NOT_OPENING})
        if known_digest is None:
            # The FIRST reading of this page: it is the baseline, not a change. Nothing is
            # submitted for review and nothing is flagged.
            await session.execute(
                text("UPDATE kb_uploads SET content_digest = :d WHERE id = :id"),
                {"id": upload_id, "d": digest},
            )
            return False
        if digest == known_digest:
            await _reread_if_we_read_it_otherwise(
                session, tenant_id=tenant_id, upload_id=upload_id, page=fetched
            )
            return False
        already = (
            await session.execute(
                text(_CHANGE_ALREADY_SUBMITTED_SQL), {"checked": upload_id, "d": digest}
            )
        ).first()
        if already is not None:
            return False

        # WHO LINKED THIS PAGE decides whether its change goes live (D-658, the founder:
        # "the client linked the page, so its updates are theirs"). A member's link is
        # approved in that member's name; an operator's link still waits for a review.
        linker = (await session.execute(text(_LINKED_BY_SQL), {"checked": upload_id})).first()
        member_linked = linker is not None and bool(linker[1])
        source_id, version, status = await kb_service.insert_source_version(
            session,
            tenant_id=tenant_id,
            name=name,
            kind="url",
            uri=url[:2048],
            # NOBODY submitted this version, so nobody is recorded as having submitted it.
            submitted_by=None,
            auto_approve=member_linked,
            approver=linker[0] if member_linked and linker is not None else None,
        )
        await session.execute(
            text(
                "INSERT INTO kb_uploads (id, tenant_id, source_id, source_kind, "
                "source_url, ingest_status, content_digest, last_checked_at, site_id, calls_use, "
                "created_at, updated_at) VALUES (gen_random_uuid(), :tid, :sid, 'url', :url, "
                ":status, :digest, now(), :site, :use, now(), now())"
            ),
            {
                "use": still_linked[2],
                "site": still_linked[1],
                "tid": tenant_id,
                "sid": source_id,
                "url": url[:2048],
                "status": UPLOAD_RECEIVED,
                "digest": digest,
            },
        )
        if status == "approved":
            # Same outbox, same job as an upload: the job publishes under the agent's publish
            # lock and never over a later approved version (`publish_unless_superseded`).
            await enqueue_ingest(
                session, tenant_id=tenant_id, source_id=source_id, may_self_approve=False
            )
        # The flag the client's screen shows against the LIVE row: "this page has changed".
        await session.execute(
            text("UPDATE kb_uploads SET change_detected_at = now() WHERE id = :id"),
            {"id": upload_id},
        )
    log.info(
        "kb_link_changed",
        extra={"upload_id": str(upload_id), "source_id": str(source_id), "version": version},
    )
    return True


async def _reread_if_we_read_it_otherwise(
    session: AsyncSession, *, tenant_id: UUID, upload_id: UUID, page: bytes
) -> None:
    """The page is as it was; our reading of a page may not be (a deploy). Its words are then
    read again in place, as "Read it again" does, and no change is shown to anybody."""
    from apps.api.kb.reading import queue_read
    from apps.workers.kb_read import page_of_its_own

    held = (
        await session.execute(
            text(
                "SELECT u.source_id, (SELECT array_agg(d.content ORDER BY d.idx) "
                "FROM kb_documents d WHERE d.source_id = u.source_id) AS words "
                "FROM kb_uploads u WHERE u.id = :id"
            ),
            {"id": upload_id},
        )
    ).one()
    words = await page_of_its_own(session, source_id=held.source_id, body=page)
    wanted = kb_service.chunk_text(kb_service.without_invisible_characters(words.text))
    if held.words and wanted and list(held.words) != wanted:
        await queue_read(session, tenant_id=tenant_id, source_id=held.source_id, force=True)


def link_http_client() -> httpx.AsyncClient:
    """THE SEAM. The client one page fetch is made with, as a module-level function.

    A function rather than an inlined constructor for `egress_guard.resolve_addresses`'
    reason exactly: the properties worth testing here — the byte ceiling, the hop budget,
    the deadline — cannot be provoked against a real server in a unit test, and a test that
    substituted `httpx.AsyncClient` globally would also be substituting it for the guard's
    own transport check. Nothing else about the fetch moves with it: every judgement in
    `_open` is still made there.

    `follow_redirects=False` is NOT a detail this seam may lose. A vetted address is vetted
    for the hop we make, so the `Location` is followed by hand and re-vetted — the same
    rule `integrations.service.deliver` and `storage._fetch_recording` state.
    """
    return egress_client(timeout=LINK_FETCH_TIMEOUT_S, follow_redirects=False)


@dataclass(frozen=True, slots=True)
class Answer:
    """What an address answered. `body` is None whenever there is no page to read."""

    #: Where the answer came from, after its redirects.
    url: str
    #: None: nobody answered, or the address is not one we may open.
    status: int | None = None
    content_type: str = ""
    body: bytes | None = None
    #: It sends us to `url`, which the caller did not want followed and nothing asked for.
    elsewhere: bool = False
    #: The host's firewall asks whether we are a person.
    bot_check: bool = False


async def _open(
    url: str,
    *,
    may_follow: Callable[[str], bool] | None = None,
    most_bytes: int = MAX_LINK_BYTES,
    accept: str = "text/html,text/*",
) -> Answer:
    """One address, vetted at every hop and bounded in time and bytes.

    NEVER RAISES ON A REMOTE FAILURE. A client's link pointing at a host that is down must
    not fail a sweep that has forty-nine other tenants' rows to walk.

    STREAMED, AND THE CAP IS CHECKED AS THE BYTES ARRIVE. This read `response.content` and
    then sliced it to `MAX_LINK_BYTES`, which is not a limit: by the time the number is
    known the memory is already spent, and the number is chosen by whoever the CLIENT
    pointed us at. `storage._fetch_recording` had the identical defect and the identical
    fix, and this is that idiom rather than a second one. `Content-Length` is consulted
    first so an honest oversized page costs no bytes at all, but it is a HINT — a chunked
    response declares none and a hostile one can lie — so the running total is what
    enforces the ceiling.

    A page that is LARGER than the ceiling is refused outright rather than truncated. A
    prefix of a document is a different document: `page_digest` over it would report a
    change whenever anything before the cut moved and silence when everything after it
    did, so a truncated read is a change signal that lies in both directions.
    """
    current = url
    async with link_http_client() as client:
        for _hop in range(LINK_REDIRECT_LIMIT + 1):
            try:
                vetted = await assert_public_http_url(current, field="url")
            except EgressRefusedError:
                # Logged by the guard itself, with the category. Nothing further to say
                # here and deliberately nothing about the address in this line.
                log.warning("kb_link_egress_refused")
                return Answer(current)
            try:
                # `vetted.url`, not `current`: what was judged is what is requested.
                async with client.stream(
                    "GET", vetted.url, headers={"Accept": accept, "User-Agent": LINK_READER}
                ) as response:
                    status = response.status_code
                    if response.is_redirect:
                        location = response.headers.get("location")
                        if not location:
                            return Answer(current, status)
                        try:
                            following = str(httpx.URL(vetted.url).join(location))
                        except httpx.InvalidURL:
                            # Not an `HTTPError`: an unparsable Location is an unreadable
                            # page, not a failure of the sweep.
                            log.info("kb_link_bad_redirect")
                            return Answer(current, status)
                        if may_follow is not None and not may_follow(following):
                            return Answer(following, status, elsewhere=True)
                        current = following
                        continue
                    kind = response.headers.get("content-type", "").split(";")[0].strip().lower()
                    if status >= 400:
                        log.info("kb_link_fetch_status", extra={"status": status})
                        checks = page_words.items("bot_check_headers")
                        return Answer(
                            current,
                            status,
                            kind,
                            bot_check=any(name in response.headers for name in checks),
                        )
                    declared = response.headers.get("content-length")
                    if declared is not None and declared.isdigit() and int(declared) > most_bytes:
                        log.info("kb_link_too_large", extra={"declared": int(declared)})
                        return Answer(current, status, kind)
                    chunks: list[bytes] = []
                    total = 0
                    async for chunk in response.aiter_bytes():
                        total += len(chunk)
                        if total > most_bytes:
                            log.info("kb_link_too_large", extra={"declared": None})
                            return Answer(current, status, kind)
                        chunks.append(chunk)
                    return Answer(current, status, kind, b"".join(chunks))
            except httpx.HTTPError as failure:
                log.info("kb_link_fetch_failed", extra={"error": type(failure).__name__})
                return Answer(current)
    log.info("kb_link_redirect_limit")
    return Answer(current)


async def open_page(
    url: str,
    *,
    may_follow: Callable[[str], bool] | None = None,
    most_bytes: int = MAX_LINK_BYTES,
    accept: str = "text/html,text/*",
    within_s: float = LINK_FETCH_DEADLINE_S,
) -> Answer:
    """`_open` under ONE deadline covering the whole chain: hops, lookups and bytes together
    rather than each hop separately, a bound a redirect chain walks straight past."""
    try:
        async with asyncio.timeout(within_s):
            return await _open(url, may_follow=may_follow, most_bytes=most_bytes, accept=accept)
    except TimeoutError:
        log.info("kb_link_fetch_deadline")
        return Answer(url)


async def _fetch_page(url: str) -> bytes | None:
    """One page's bytes, or None where there is no page to read."""
    return (await _open(url)).body


async def fetch_page(url: str) -> bytes | None:
    """`_fetch_page` under the same one deadline: the door for a page read by itself."""
    try:
        async with asyncio.timeout(LINK_FETCH_DEADLINE_S):
            return await _fetch_page(url)
    except TimeoutError:
        log.info("kb_link_fetch_deadline")
        return None


__all__ = [
    "LINK_READER",
    "LINK_READER_NAME",
    "MAX_LINKS_PER_TICK",
    "RESCRAPE_AFTER",
    "RETRY_STALLED_AFTER",
    "SWEEP_MINUTES",
    "Answer",
    "delete_kb_upload_objects",
    "fetch_page",
    "ingest_kb_source",
    "link_http_client",
    "open_page",
    "page_digest",
    "publish_kb_source",
    "same_page_share",
    "sweep_kb_uploads",
]
