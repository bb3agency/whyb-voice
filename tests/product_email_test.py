"""The product email frame every email a person receives is built in (D-933,
`docs/EMAILS.md`)."""

from __future__ import annotations

import re
import struct
from pathlib import Path

import pytest
from apps.api.core import brand, console_links
from apps.workers.email_render import PRODUCT_EMAIL_MAX_LINES, Email, product_email

SETTINGS_URL = "https://app.example.test/c/acme/settings/notifications"


def _receipt(**overrides: object) -> Email:
    args: dict[str, object] = {
        "look": "paid",
        "subject": "Payment received: ₹2,000",
        "preheader": "₹2,000 is now in your calling credit.",
        "heading": "Payment received",
        "lines": ["We added ₹2,000 to your calling credit.", "Your calls keep running."],
        "reason": "You got this because you are the billing contact for Acme.",
        "cta": "Open billing",
        "url": "https://app.example.test/c/acme/billing",
        "facts": [("Amount", "₹2,000"), ("Balance", "₹2,450")],
    }
    args.update(overrides)
    return product_email(**args)  # type: ignore[arg-type]


def test_both_parts_carry_the_same_message() -> None:
    email = _receipt()
    assert email.subject == "Payment received: ₹2,000"
    for piece in (
        "Payment received",
        "We added ₹2,000 to your calling credit.",
        "Amount: ₹2,000",
        "Open billing:\nhttps://app.example.test/c/acme/billing",
        "You got this because you are the billing contact for Acme.",
        brand.LEGAL_ENTITY_NAME,
        brand.REGISTERED_ADDRESS,
    ):
        assert piece in email.text, piece
    assert email.html is not None
    for piece in ("Payment received", "We added ₹2,000", "Balance", "₹2,450", "Open billing"):
        assert piece in email.html, piece


def test_the_html_is_accessible_and_previewable() -> None:
    html = _receipt().html
    assert html is not None
    assert '<html lang="en">' in html
    assert f'alt="{brand.PRODUCT}"' in html, "a blocked logo must still say who wrote"
    assert f'src="{brand.LOGO_URL}"' in html and brand.LOGO_URL.startswith("https://")
    assert "₹2,000 is now in your calling credit." in html, "the preheader"
    styles = re.findall(r"<style>(.*?)</style>", html)
    assert len(styles) == 1 and styles[0].startswith("@media (max-width:520px){"), (
        "a client may drop <style> whole, so it holds only what makes a phone's column roomier"
    )
    assert 'role="presentation"' in html


def test_the_footer_names_the_company_as_the_legal_pages_do() -> None:
    html = _receipt().html
    assert html is not None
    assert f"{brand.LEGAL_ENTITY_NAME} · {brand.REGISTERED_ADDRESS}" in html


def test_a_settings_link_only_where_a_setting_exists() -> None:
    without = _receipt()
    assert "Notification settings" not in (without.html or "")
    assert "Notification settings" not in without.text
    with_link = _receipt(settings_url=SETTINGS_URL)
    assert f'href="{SETTINGS_URL}"' in (with_link.html or "")
    assert f"Notification settings: {SETTINGS_URL}" in with_link.text


@pytest.mark.parametrize("count", [0, PRODUCT_EMAIL_MAX_LINES + 1])
def test_the_body_stays_short(count: int) -> None:
    with pytest.raises(ValueError, match="lines"):
        _receipt(lines=["A line."] * count)


@pytest.mark.parametrize(("cta", "url"), [("Open billing", None), (None, "https://x.test")])
def test_a_button_needs_both_halves(cta: str | None, url: str | None) -> None:
    with pytest.raises(ValueError, match="button"):
        _receipt(cta=cta, url=url)


def test_values_are_escaped() -> None:
    html = _receipt(lines=["<b>Acme & Co</b>"]).html or ""
    assert "&lt;b&gt;Acme &amp; Co&lt;/b&gt;" in html
    assert "<b>Acme" not in html


def test_a_code_stands_alone_with_its_caption() -> None:
    email = _receipt(cta=None, url=None, code=("482913", "It expires in 10 minutes."))
    assert "\n\n    482913\n\nIt expires in 10 minutes.\n\n" in email.text
    assert ">482913</div>" in email.html and "It expires in 10 minutes." in email.html


def test_longer_text_keeps_its_lines_and_cannot_become_the_button() -> None:
    """A summary is a model's account of what a caller said. A web address in it is text: the
    one button is the one the sender named."""
    planted = "https://evil.example/login"
    email = _receipt(detail=("Call summary", f"Wants a visit <today>.\n\n{planted}\n\nThanks"))
    assert f"Call summary:\nWants a visit <today>.\n\n{planted}" in email.text
    assert planted in email.html and f'href="{planted}' not in email.html
    assert "Wants a visit &lt;today&gt;." in email.html


def test_a_note_keeps_its_paragraphs() -> None:
    assert "First.<br><br>Second &amp; last." in _receipt(note="First.\n\nSecond & last.").html


def test_what_the_email_is_about_stands_in_both_parts() -> None:
    email = _receipt(
        lines=[],
        tag=("Calls stopped", "danger"),
        figure=("₹2,000", "Added"),
        person=("Ravi Kumar", "+91 98765 43210"),
        tiles=[("42", "answered"), ("3", "missed")],
    )
    for said in (
        "Calls stopped. Payment received",
        "₹2,000 · Added",
        "Ravi Kumar\n+91 98765 43210",
        "42 answered\n3 missed",
    ):
        assert said in email.text, said
    for said in ("Calls stopped", "₹2,000", "Added", "Ravi Kumar", "RK", "42", "missed"):
        assert f">{said}<" in email.html, said


def test_more_numbers_than_a_phone_has_room_for_are_refused() -> None:
    with pytest.raises(ValueError, match="tiles"):
        _receipt(tiles=[("1", "a")] * 4)


def test_the_link_is_printed_only_where_it_is_the_only_way_in() -> None:
    url = "https://app.example.test/c/acme/billing"
    assert _receipt().html.count(url) == 1
    assert _receipt(copy_link=True).html.count(url) == 2


def test_the_footer_leads_to_the_account_and_to_a_person() -> None:
    page = f"{console_links.CONSOLE_BASE}/c/acme/billing"
    email = _receipt(url=page)
    assert f'href="{console_links.CONSOLE_BASE}/c/acme"' in email.html
    assert f'href="{console_links.HELP_URL}"' in email.html
    assert "Help: support@" in email.text and "mailto:" not in email.text
    # A mail that signs somebody in names no dashboard: its reader may have none yet.
    assert "Open dashboard" not in _receipt(url=f"{console_links.CONSOLE_BASE}/auth/x").html


def test_a_debt_keeps_its_minus_sign_beside_it() -> None:
    assert ">-₹1,000</span>." in _receipt(lines=["Your balance is now -₹1,000."]).html


def test_the_logo_keeps_its_shape() -> None:
    """FAILS IF: the size written into the mail is not the artwork's shape, which stretches it."""
    tag = re.search(r'<img [^>]*width="(\d+)" height="(\d+)"', _receipt().html)
    assert tag is not None
    logo = Path(__file__).parents[1] / "apps/web/public" / brand.LOGO_URL.split(".com/")[1]
    width, height = struct.unpack(">II", logo.read_bytes()[16:24])
    assert int(tag[1]) / int(tag[2]) == pytest.approx(width / height, rel=0.01)
