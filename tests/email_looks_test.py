"""Each kind of email has its strip, drawn and served by the web app (D-1312)."""

from __future__ import annotations

import io
import zlib
from pathlib import Path
from struct import unpack

import pytest
from apps.api.core import brand
from apps.api.core.email_layout import (
    LOOKS,
    NO_NAME,
    LookName,
    figure,
    look_url,
    person,
    shell,
    tiles,
)
from apps.api.core.owner_text import shown_phone

ROOT = Path(__file__).resolve().parents[1]
PICTURES = ROOT / "apps/web/public/brand/email"


def _size(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if path.suffix == ".png":
        width, height = unpack(">II", data[16:24])
        return width, height
    read = io.BytesIO(data[2:])
    while True:
        marker, length = unpack(">HH", read.read(4))
        # A start-of-frame segment, which holds the size, and not one of the three beside them.
        if 0xFFC0 <= marker <= 0xFFCF and marker not in (0xFFC4, 0xFFC8, 0xFFCC):
            height, width = unpack(">HH", read.read(5)[1:])
            return width, height
        read.seek(length - 2, io.SEEK_CUR)


@pytest.mark.parametrize("name", sorted(LOOKS))
def test_every_look_is_drawn_at_the_size_its_email_says(name: LookName) -> None:
    file = PICTURES / look_url(name).rsplit("/", 1)[1]
    assert file.is_file(), f"run apps/web/scripts/email-pictures.mjs: {file.name} is missing"
    width, height = _size(file)
    assert width == 1200
    assert f'width="600" height="{height // 2}" alt=""' in shell(look=name, preheader="p", body="b")
    # Whoever opens it may be on a phone's data.
    assert file.stat().st_size < 80_000


def test_no_picture_is_left_that_no_email_shows() -> None:
    shown = {look_url(name).rsplit("/", 1)[1] for name in LOOKS} | {"logo.png"}
    assert {file.name for file in PICTURES.iterdir()} == shown


def _alphas_and_colours(path: Path) -> list[tuple[int, int, int, int]]:
    """The pixels of an 8-bit RGBA PNG."""
    data, at, packed = path.read_bytes(), 8, b""
    width, height = unpack(">II", data[16:24])
    assert data[24:26] == bytes([8, 6]), "an 8-bit picture with a transparent ground"
    while at < len(data):
        (length,), kind = unpack(">I", data[at : at + 4]), data[at + 4 : at + 8]
        packed += data[at + 8 : at + 8 + length] if kind == b"IDAT" else b""
        at += length + 12
    raw, row, pixels = zlib.decompress(packed), bytearray(width * 4), []
    for line in range(height):
        start = line * (width * 4 + 1)
        method, new = raw[start], bytearray(raw[start + 1 : start + 1 + width * 4])
        for i in range(len(new)):
            left, up = new[i - 4] if i >= 4 else 0, row[i]
            corner = row[i - 4] if i >= 4 else 0
            guess = left + up - corner
            paeth = min((left, up, corner), key=lambda near: abs(guess - near))
            new[i] = (new[i] + (0, left, up, (left + up) // 2, paeth)[method]) % 256
        row = new
        pixels += [tuple(row[i : i + 4]) for i in range(0, len(row), 4)]
    return pixels  # type: ignore[return-value]


def test_the_logo_stands_on_nothing_and_has_no_rim() -> None:
    """The founder, 28 Dec 2026: the logo is its drawing, never a picture with its background cut
    out. FAILS IF: a light pixel stands round the letters or the bubbles."""
    pixels = _alphas_and_colours(PICTURES / "logo.png")
    assert pixels[0][3] == 0 and pixels[-1][3] == 0
    seen = [pixel for pixel in pixels if pixel[3] > 40]
    assert len(seen) > 5_000
    assert not [pixel for pixel in seen if min(pixel[:3]) > 130]


def test_the_logo_keeps_a_light_ground_where_a_mail_app_darkens_the_rest() -> None:
    html = shell(look="paid", preheader="p", body="b")
    assert f"background-image:linear-gradient({brand.APP},{brand.APP})" in html


def test_a_caller_without_a_name_is_not_given_initials() -> None:
    assert ">?</div>" in person(NO_NAME, "+91 98765 43210")
    assert ">RK</div>" in person("Ravi Kumar", "+91 98765 43210")


def test_the_numbers_side_by_side_are_cells_of_one_row_so_they_share_a_height() -> None:
    markup = tiles([("12", "answered"), ("4", "interested callers")])
    assert markup.count("<tr>") == markup.count("<table") == 1


@pytest.mark.parametrize(
    ("e164", "shown"),
    [
        ("+919876543210", "+91 98765 43210"),
        ("+914023456789", "+91 40 2345 6789"),
        ("+918662345678", "+91 86623 45678"),
        ("+911662345678", "+91 1662345678"),
        ("+911409876543", "+91 14098 76543"),
        ("+14155550123", "+14155550123"),
        ("number not given", "number not given"),
    ],
)
def test_a_number_is_written_as_the_screens_write_it(e164: str, shown: str) -> None:
    """The cases of `formatPhone` (`apps/web/src/components/ui.tsx`)."""
    assert shown_phone(e164) == shown


def test_a_word_longer_than_a_phone_breaks_instead_of_widening_the_mail() -> None:
    """An email address or a name typed as one word made the whole mail scroll sideways."""
    html = shell(look="paid", preheader="p", body="b", footer_html="f")
    for cell in ('<td class="c" style="', '<td style="padding:20px 8px 0;'):
        style = html.split(cell, 1)[1].split(">", 1)[0]
        assert "word-break:break-word" in style and "overflow-wrap:anywhere" in style


def test_a_large_amount_fits_a_phone_with_its_word_under_it() -> None:
    """FAILS IF: "₹1,18,000" and "Added" stand side by side, which is wider than a 360px phone."""
    assert figure("₹11,800", word="Added").count("<tr>") == 1
    large = figure("₹1,18,000", word="Added")
    assert large.count("<tr>") == 2 == large.count("</tr>")
    assert "font-size:34px" in large and "white-space:nowrap" in large
