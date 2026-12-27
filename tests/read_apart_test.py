"""Files made to cost far more than they look: each is stopped or read, and nobody waits."""

from __future__ import annotations

import asyncio
import io
import re
import struct
import time
import zipfile

import pytest
from apps.api.main import app
from apps.workers import kb_ingest, read_apart
from apps.workers.document_text import read_document
from apps.workers.read_apart import ReadStoppedError
from httpx import ASGITransport, AsyncClient
from tests.api_security_test import _make_tenant
from whyb_shared.document_ingest import DocumentRefusedError, DocumentUnreadableError

_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PACKAGE = "http://schemas.openxmlformats.org/package/2006"


def _lying_docx(megabytes: int) -> bytes:
    """A Word file whose one part says it holds 300 bytes and holds `megabytes` MB."""
    held = io.BytesIO()
    with (
        zipfile.ZipFile(held, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive,
        archive.open("word/document.xml", "w") as part,
    ):
        part.write(f"<w:document {_W}><w:body>".encode())
        for _ in range(megabytes):
            part.write(b" " * (1 << 20))
        part.write(b"</w:body></w:document>")
    data = bytearray(held.getvalue())
    struct.pack_into("<I", data, data.rfind(b"PK\x01\x02") + 24, 300)
    struct.pack_into("<I", data, 22, 300)
    return bytes(data)


def _sheet(rows: int, column: str) -> bytes:
    """An Excel file with one cell a row, in `column`."""
    held = io.BytesIO()
    cells = "".join(
        f'<row r="{n}"><c r="{column}{n}" t="inlineStr"><is><t>x{n}</t></is></c></row>'
        for n in range(1, rows + 1)
    )
    ooxml = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    with zipfile.ZipFile(held, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            f'<Types xmlns="{_PACKAGE}/content-types"><Default Extension="rels" '
            'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            f'<Override PartName="/xl/workbook.xml" ContentType="{ooxml}.sheet.main+xml"/>'
            f'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{ooxml}.worksheet+xml"/>'
            "</Types>",
        )
        for path, kind, target in (
            ("_rels/.rels", "officeDocument", "xl/workbook.xml"),
            ("xl/_rels/workbook.xml.rels", "worksheet", "worksheets/sheet1.xml"),
        ):
            archive.writestr(
                path,
                f'<Relationships xmlns="{_PACKAGE}/relationships"><Relationship Id="r1" '
                f'Type="{_REL}/{kind}" Target="{target}"/></Relationships>',
            )
        archive.writestr(
            "xl/workbook.xml",
            f'<workbook xmlns="{_MAIN}" xmlns:r="{_REL}"><sheets>'
            '<sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            f'<worksheet xmlns="{_MAIN}"><sheetData>{cells}</sheetData></worksheet>',
        )
    return held.getvalue()


async def test_a_file_that_lies_about_its_size_costs_us_no_memory() -> None:
    data = await asyncio.to_thread(_lying_docx, 900)
    assert len(data) < 5_000_000
    with pytest.raises(ReadStoppedError) as stopped:
        await read_apart.read_apart("document", data, "docx", seconds=30)
    assert stopped.value.why == "memory"


async def test_a_reading_that_takes_too_long_is_stopped_and_its_process_gone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    children: list[asyncio.subprocess.Process] = []
    begin = asyncio.create_subprocess_exec

    async def kept(*args: object, **kwargs: object) -> asyncio.subprocess.Process:
        child = await begin(*args, **kwargs)  # type: ignore[arg-type]
        children.append(child)
        return child

    monkeypatch.setattr(asyncio, "create_subprocess_exec", kept)
    monkeypatch.setattr(read_apart, "START_ALLOWANCE_S", 0.0)
    with pytest.raises(ReadStoppedError) as stopped:
        await read_apart.read_apart("contact_sheet", _sheet(10, "A"), seconds=0.05)
    assert stopped.value.why == "time"
    assert [child.returncode is not None for child in children] == [True]


async def test_what_the_reader_refuses_is_refused_here_in_its_own_words() -> None:
    with pytest.raises(DocumentRefusedError) as apart:
        await read_apart.read_apart("document", b"not a zip", "docx", seconds=30)
    with pytest.raises(DocumentRefusedError) as here:
        read_document(b"not a zip", "docx")
    assert type(apart.value) is type(here.value)
    assert (apart.value.code, apart.value.detail, apart.value.remediation) == (
        here.value.code,
        here.value.detail,
        here.value.remediation,
    )


async def test_an_ordinary_file_reads_the_same_apart() -> None:
    data = _sheet(3, "A")
    assert await read_apart.read_apart("document", data, "xlsx", seconds=30) == read_document(
        data, "xlsx"
    )


def test_one_stray_cell_in_the_last_column_does_not_fill_every_row_out_to_it() -> None:
    data = _sheet(300, "XFD")
    began = time.process_time()
    with pytest.raises(DocumentRefusedError):
        read_document(data, "xlsx")
    assert time.process_time() - began < 1.5


def test_a_word_file_nested_past_reading_is_refused_not_a_fault() -> None:
    depth = 5_000
    held = io.BytesIO()
    with zipfile.ZipFile(held, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "word/document.xml",
            f"<w:document {_W}><w:body>{'<w:sdt><w:sdtContent>' * depth}<w:p/>"
            f"{'</w:sdtContent></w:sdt>' * depth}</w:body></w:document>",
        )
    with pytest.raises(DocumentUnreadableError):
        read_document(held.getvalue(), "docx")


@pytest.mark.parametrize(
    ("data", "kind"),
    [
        ((" " * 400_000 + "x").encode(), "txt"),
        (("a" + "\t " * 200_000 + "x").encode(), "txt"),
        ((",\n" * 400_000 + "name,price\nRice,40").encode(), "csv"),
    ],
)
def test_a_file_of_blanks_is_read_in_the_time_its_size_takes(data: bytes, kind: str) -> None:
    began = time.process_time()
    assert read_document(data, kind).blocks  # type: ignore[arg-type]
    assert time.process_time() - began < 5


@pytest.mark.parametrize("piece", [b"<", b"<script>", b"<a b=", b"<style>x", b"<!-- "])
def test_a_page_of_openings_never_closed_is_digested_at_once(piece: bytes) -> None:
    began = time.process_time()
    kb_ingest.page_digest(piece * (kb_ingest.MAX_LINK_BYTES // len(piece)))
    assert time.process_time() - began < 5


def test_a_pages_digest_leaves_out_what_the_patterns_it_replaced_did() -> None:
    """The digests on file were made by these two patterns; another answer for the same page
    would read as a changed page and ask the owner to approve it again."""
    scripts = re.compile(rb"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
    tags = re.compile(rb"<[^>]+>")
    pages = [
        b"<html><head><STYLE a='>'>p{}</Style><title>T</title></head><p>5 < 6 > 4 <> x</p>",
        b"<script src=x></script>a<script>if (a<b) {}</script >b</script><scripts>c</scripts>",
        b"<style>never closed <script>x</script> y <p>z",
        b"a<script>b</SCRIPT>c<",
        b"<<p>> <",
        b"",
    ]
    for page in pages:
        without = kb_ingest._without_scripts(page)
        assert without == scripts.sub(b" ", page)
        assert kb_ingest._without_tags(without) == tags.sub(b" ", without)


async def test_an_excel_contact_list_that_takes_too_long_is_told_to_the_person(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.campaigns import workspace_routes

    async def stopped(*_a: object, **_k: object) -> None:
        raise ReadStoppedError("time")

    monkeypatch.setattr(workspace_routes, "read_apart", stopped)
    _, slug, token = await _make_tenant("owner")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        response = await http.post(
            "/v1/campaigns/contacts/from-excel",
            files={"file": ("people.xlsx", _sheet(2, "A"))},
            headers={"Authorization": f"Bearer {token}", "X-Org-Slug": slug},
        )
    assert response.status_code == 422, response.text
    assert response.json()["type"].endswith("/contact_sheet_too_heavy")


async def _add_people(slug: str, token: str) -> tuple[int, str]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        response = await http.post(
            "/v1/campaigns/contacts/from-excel",
            files={"file": ("people.xlsx", _sheet(2, "A"))},
            headers={"Authorization": f"Bearer {token}", "X-Org-Slug": slug},
        )
    return response.status_code, str(response.json().get("type", "")).rsplit("/", 1)[-1]


async def test_one_business_takes_one_of_the_places_everybodys_files_are_read_in(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.campaigns import workspace_routes

    reading, done = asyncio.Semaphore(0), asyncio.Event()

    async def slow(*_a: object, **_k: object) -> tuple[str, int]:
        reading.release()
        await done.wait()
        return "phone\r\n", 1

    monkeypatch.setattr(workspace_routes, "read_apart", slow)
    _, busy, busy_token = await _make_tenant("owner")
    _, other, other_token = await _make_tenant("owner")
    first = asyncio.create_task(_add_people(busy, busy_token))
    await reading.acquire()
    again = asyncio.create_task(_add_people(busy, busy_token))
    await asyncio.wait({again}, timeout=20)
    theirs = asyncio.create_task(_add_people(other, other_token))
    await asyncio.wait_for(reading.acquire(), 20)
    done.set()
    assert await again == (429, "contact_sheet_being_read")
    assert (await first)[0] == (await theirs)[0] == 200
    assert (await _add_people(busy, busy_token))[0] == 200


async def test_somebody_waiting_for_a_place_is_told_when_none_comes_free(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.campaigns import workspace_routes

    monkeypatch.setattr(workspace_routes, "CONTACT_SHEET_WAIT_S", 0.05)
    _, slug, token = await _make_tenant("owner")
    places = [read_apart._place() for _ in range(read_apart.MAX_AT_ONCE)]
    for place in places:
        await place.acquire()
    try:
        told = await asyncio.wait_for(_add_people(slug, token), 20)
    finally:
        for place in places:
            place.release()
    assert told == (503, "contact_sheet_readers_busy")
    assert (await _add_people(slug, token))[0] == 200, "a place that is free again is used"
