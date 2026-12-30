"""What a page says, without its furniture, and without losing what only looks like furniture
(D-1348, docs/KNOWLEDGE-READING.md section 1)."""

from __future__ import annotations

import json
import time

import pytest
from apps.workers.web_page import read_page

PROSE = (
    "We treat children and adults. A first visit takes thirty minutes and costs 300 rupees. "
    "Root canal treatment starts at 2,500 rupees and is finished in two visits. "
) * 3


def _text(html: str) -> str:
    return read_page(html.encode()).text


def test_the_furniture_of_a_page_goes_and_what_it_says_stays() -> None:
    page = f"""
    <html><head><title>Services</title></head><body class="modal-open">
    <nav><a href="/">Home</a><a href="/about">About</a></nav>
    <div class="cookie-banner">We use cookies. Accept all</div>
    <div id="loginModal" role="dialog"><p>Sign in to your account</p></div>
    <main><h1>Our services</h1><p>{PROSE}</p>
      <form><label>Your name</label><input name="n"><select><option>Morning</option></select>
        <button>Send</button></form>
      <div class="site-popup">Get 10% off today</div>
      <div hidden>Draft words</div><div style="display: none">Old words</div>
      <span aria-hidden="true">icon words</span>
      <button>Book now</button>
    </main></body></html>"""
    assert _text(page) == f"Our services\n\n{PROSE.strip()}"


def test_a_page_inside_one_big_form_is_still_the_page() -> None:
    """FAILS IF: an ASP.NET site, one form from its header to its footer, reads as empty."""
    page = f"""<body><form id="aspnetForm"><header><h1>Example Dental</h1></header>
    <div><p>{PROSE}</p></div><footer>Call 98480 00000</footer></form></body>"""
    assert PROSE.strip() in _text(page)


def test_answers_and_tabs_that_open_with_a_tap_are_read() -> None:
    page = f"""<main><p>{PROSE}</p>
    <h3><button aria-expanded="false" aria-controls="a1">Do you take cards?</button></h3>
    <div id="a1" hidden>Yes, every card and UPI.</div>
    <div class="tab-pane" style="display:none">Weekend price: 400 rupees</div></main>
    <button aria-controls="mobile-menu">Menu</button>
    <div id="mobile-menu" hidden><a href="/x">Jobs</a></div>"""
    said = _text(page)
    assert "Do you take cards?\n\nYes, every card and UPI." in said
    assert "Weekend price: 400 rupees" in said
    assert "Jobs" not in said


def test_the_contact_details_of_the_header_and_the_footer_are_kept_as_one_block() -> None:
    page = f"""<header><a href="/"><img alt="logo"></a>
      <a href="tel:+919848000000">Call us</a></header>
    <main><h1>Prices</h1><p>{PROSE}</p></main>
    <footer><h4>Quick links</h4><ul><li><a href="/a">About</a></li>
      <li><a href="/b">Blog</a></li></ul>
      <h4>Visit us</h4><p>12-3 Main Road,<br>Kukatpally,<br>Hyderabad 500072</p>
      <p>Mon - Sat: 9:30 am - 8 pm</p>
      <p>Write to <a href="mailto:hello@example.in?subject=x">hello@example.in</a></p>
      <p>Free parking behind the building</p>
      <p>Copyright 2026 Example. All rights reserved</p></footer>"""
    assert _text(page) == (
        f"Prices\n\n{PROSE.strip()}\n\nVisit us\n\nFree parking behind the building\n\n"
        "Contact\nTelephone: +919848000000\nEmail: hello@example.in\n"
        "Address: 12-3 Main Road, Kukatpally, Hyderabad 500072\n"
        "Opening hours: Mon - Sat: 9:30 am - 8 pm"
    )


def test_what_the_page_already_says_is_not_said_again_as_contact() -> None:
    page = f"<main><p>{PROSE} Call 98480 00000.</p></main><footer>+91 98480 00000</footer>"
    assert "Contact" not in _text(page)


def test_the_business_is_read_from_the_pages_structured_data() -> None:
    data = {
        "@context": "https://schema.org",
        "@graph": [
            {"@type": "WebPage", "address": "9 Wrong Street, Nowhere 111111"},
            {
                "@type": "Dentist",
                "telephone": "+91-40-2345-6789",
                "email": "mailto:care@example.in",
                "address": {
                    "@type": "PostalAddress",
                    "streetAddress": "4 Lake Road",
                    "addressLocality": "Warangal",
                    "postalCode": 506001,
                },
                "openingHours": "Mo-Sa 09:00-20:00",
                "openingHoursSpecification": [
                    {"dayOfWeek": ["Sunday"], "opens": "00:00", "closes": "00:00"}
                ],
            },
        ],
    }
    page = (
        f'<script type="application/ld+json">{json.dumps(data)}</script>'
        f'<script type="application/ld+json">{{broken</script><main><p>{PROSE}</p></main>'
    )
    assert _text(page).endswith(
        "Contact\nTelephone: +91-40-2345-6789\nEmail: care@example.in\n"
        "Address: 4 Lake Road, Warangal, 506001\n"
        "Opening hours: Monday-Saturday 09:00-20:00; Sunday closed"
    )


@pytest.mark.parametrize(
    "line", ["2000-1999-1998", "GSTIN 36ABCDE1234F1Z5", "Reg. 10012345678901", "10:00 - 18:00"]
)
def test_other_numbers_are_not_telephones(line: str) -> None:
    assert "Telephone" not in _text(f"<main><p>{PROSE}</p></main><footer><p>{line}</p></footer>")


def test_when_almost_nothing_is_left_the_page_is_read_whole() -> None:
    """FAILS IF: a site whose own class names look like furniture loses its prices."""
    parts = "".join(f'<div class="popup-card">{PROSE} Item {n}.</div>' for n in range(4))
    said = _text(f"<body><p>Welcome.</p>{parts}</body>")
    assert "Item 0." in said and "Item 3." in said


def test_a_sentence_cut_for_its_looks_is_one_sentence() -> None:
    page = (
        "<h2>Ongoing and<br>Upcoming</h2><div>Ongoing and</div><div>Projects</div>"
        "<div>2,500 rupees</div><div>per night</div><p>Whole.</p><p>idli and dosa</p>"
    )
    assert _text(page) == (
        "Ongoing and Upcoming\n\nOngoing and Projects\n\n2,500 rupees per night\n\nWhole.\n\n"
        "idli and dosa"
    )


def test_a_list_is_one_paragraph_with_a_line_for_each_item() -> None:
    page = (
        "<h2>Menu</h2><ul><li><div>Idli</div><div>40</div></li><li><span>dosa</span> <b>60</b>"
        "<li>vada</ul><p>Address:<br>12 Main Road<br><br>Open daily</p>"
    )
    assert _text(page) == "Menu\n\nIdli 40\ndosa 60\nvada\n\nAddress:\n12 Main Road\n\nOpen daily"


def test_a_hidden_item_with_no_end_tag_hides_only_itself() -> None:
    page = f"<p>{PROSE}</p><ul><li>Idli 40<li hidden>Old price<li>Dosa 60</ul>"
    assert _text(page).endswith("Idli 40\nDosa 60")


def test_a_telugu_page_is_read_with_its_words_whole() -> None:
    words = "మా క్లినిక్ ప్రతి రోజు ఉదయం తొమ్మిది గంటలకు తెరుస్తాము. మొదటి సందర్శన 300 రూపాయలు. " * 4
    page = read_page(f"<title>మా గురించి</title><nav><a href='/'>హోమ్</a></nav><p>{words}</p>".encode())
    assert (page.text, page.title) == (words.strip(), "మా గురించి")


def test_what_a_site_reading_needs_of_a_page() -> None:
    page = read_page(
        b"<head><title>About | Example</title><base href='https://example.in/a/'>"
        b"<link rel=canonical href='/about'><meta http-equiv=refresh content='0; url=home.html'>"
        b"</head><nav><a href='/fees'>Fees <svg><title>arrow</title></svg></a>"
        b"<a href='/c'><img alt='Contact us'></a><a href='tel:1'>x</a></nav><h1>Who we are</h1>"
    )
    assert (page.title, page.heading) == ("About | Example", "Who we are")
    assert (page.canonical, page.base) == ("/about", "https://example.in/a/")
    assert [(link.href, link.words) for link in page.links] == [
        ("home.html", ""),
        ("/fees", "Fees"),
        ("/c", "Contact us"),
    ]


def test_a_page_a_script_draws_is_told_from_a_short_one() -> None:
    drawn = read_page(b"<title>x</title><div id=root>Loading</div><script src=a.js></script>")
    assert drawn.nothing_but_script
    short = read_page(
        b"<p>We are closed on Mondays. Call us before you come, please.</p>"
        b"<script src=a.js></script>"
    )
    assert short.text and not short.nothing_but_script


def test_a_link_left_open_ends_where_the_next_begins() -> None:
    page = read_page(b"<p><a href=/fees>Our fees <b>today</b> <a href=/visit>Visit us</a></p>")
    assert [(link.href, link.words) for link in page.links] == [
        ("/fees", "Our fees today"),
        ("/visit", "Visit us"),
    ]
    assert "Our fees today Visit us" in page.text


@pytest.mark.parametrize(
    "page",
    [
        b"<div>" * 60_000 + b"x" + b"</b>" * 60_000,
        b"<div><table><td>" + b"<b>" * 50_000 + b"</div>" * 50_000,
        b"<p>x" * 200_000,
        b"<li hidden>" * 100_000,
        b"<nav>" * 30_000 + b"98480 00000 " * 20_000,
        b'<script type="application/ld+json">' + b'[{"@type":' * 50_000 + b"</script>",
        b"9" * 500_000,
        b"<footer>" + b"9 " * 300_000,
        b"<a href=/x>w " * 50_000,
        b"<main>" + b"a word " * 60_000 + b"</main><footer>" + b"a" * 200_000 + b"</footer>",
        b"<main>" + b"a word " * 60_000 + b"</main><footer>" + b"9." * 100_000 + b"</footer>",
    ],
)
def test_a_page_built_to_be_slow_is_read_in_seconds(page: bytes) -> None:
    began = time.process_time()
    read_page(page)
    assert time.process_time() - began < 20
