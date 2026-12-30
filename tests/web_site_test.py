"""Choosing a website's pages, and keeping what they all say once (D-1348)."""

from __future__ import annotations

import pytest
from apps.workers import web_site
from apps.workers.web_site import KeptElsewhere, Plan, Robots, address_key, site_of
from whyb_shared import page_words

HOME = "https://clinic.example/"


def _plan(*pages: tuple[str, str], robots: Robots | None = None) -> Plan:
    site = site_of(HOME)
    assert site is not None
    plan = Plan(site, robots or Robots())
    plan.knows(HOME)
    for path, words in pages:
        plan.add(HOME + path, words, depth=1)
    return plan


def _picks(plan: Plan) -> list[str]:
    picked = []
    while (best := plan.pick()) is not None:
        picked.append(best.url.removeprefix(HOME))
    return picked


@pytest.mark.parametrize(
    ("one", "other"),
    [
        ("http://www.clinic.example/fees/", "https://clinic.example/fees"),
        ("https://clinic.example/index.html", "https://CLINIC.example"),
        ("https://clinic.example/a?utm_source=x&id=4#top", "https://clinic.example/a?id=4"),
        ("https://clinic.example/a?b=1&c=2", "https://clinic.example/a?c=2&b=1"),
        (
            "https://clinic.example/%E0%B0%A7%E0%B0%B0%E0%B0%B2%E0%B1%81",
            "https://clinic.example/ధరలు",
        ),
    ],
)
def test_one_page_has_one_key_however_its_address_is_written(one: str, other: str) -> None:
    assert address_key(one) == address_key(other)


def test_different_pages_keep_different_keys() -> None:
    assert address_key(HOME + "a?id=4") != address_key(HOME + "a?id=5")
    assert address_key(HOME + "About-Us.html") != address_key(HOME + "aboutus.html")
    assert web_site.loose_key(HOME + "About-Us.html") == web_site.loose_key(HOME + "aboutus.html")


def test_a_business_on_a_shared_host_is_only_its_own_part_of_it() -> None:
    site = site_of("https://sites.google.com/view/example-cafe/")
    assert site is not None and site.key == "sites.google.com/view/example-cafe"
    assert site.holds("https://sites.google.com/view/example-cafe/menu")
    assert not site.holds("https://sites.google.com/view/example-cafe-2")
    assert not site.holds("https://sites.google.com/")


@pytest.mark.parametrize(
    ("path", "words", "kind"),
    [
        ("who-we-are", "", "about"),
        ("page?id=7", "Fees", "price"),
        ("services/pricing", "", "price"),
        ("services/Root-Canal.html", "", "offer"),
        ("blog/what-a-crown-costs", "", "news"),
        ("refund-and-cancellation-policy", "", "rules"),
        ("implants", "", "other"),
        ("सेवाएं", "", "offer"),
        ("x1", "మమ్మల్ని సంప్రదించండి", "contact"),
        ("te/ధరలు", "", "price"),
        ("hamare-bare-mein", "", "about"),
        ("privacy-policy", "", None),
        ("terms-and-conditions", "Terms", None),
        ("patient-login", "", None),
        ("portal", "Sign in", None),
        ("cart", "", None),
        ("tag/smile", "", None),
        ("blog/page/3", "", None),
        ("2024/05/", "", None),
        ("shop?add-to-cart=9", "", None),
        ("photo.jpg", "", None),
        ("wp-content/uploads/x", "", None),
    ],
)
def test_a_pages_sort_is_read_from_its_address_and_its_link(
    path: str, words: str, kind: str | None
) -> None:
    found = web_site.kind_of(HOME + path, words)
    assert (found.kind if found else None) == kind


def test_one_of_each_sort_comes_before_a_second_of_any() -> None:
    plan = _plan(
        ("blog/one", ""),
        ("services/a", ""),
        ("services/b", ""),
        ("implants", ""),
        ("contact", ""),
        ("fees", ""),
        ("about", ""),
        ("privacy", ""),
    )
    assert _picks(plan) == [
        "about", "services/a", "fees", "contact", "services/b", "implants", "blog/one",
    ]  # fmt: skip


def test_a_doctor_list_gives_three_pages_and_a_few_services_all_of_them() -> None:
    doctors = [(f"doctors/dr-{name}", f"Dr {name}") for name in "abcdefghij"]
    rooted = [(f"dr-{name}-profile2", "") for name in "klmnopqr"]
    numbered = [(f"doctor.php?id={n}", "") for n in range(20)]
    services = [(f"services/{name}", "") for name in "abcdef"]
    plan = _plan(*doctors, *rooted, *numbered, *services)
    assert plan.left() == 3 + 3 + 3 + 6
    picked = _picks(plan)
    assert len(picked) == 15
    assert sum(path.startswith("doctors/") for path in picked) == web_site.SAME_PATTERN
    assert plan.left() == 0


def test_a_page_is_offered_once_and_only_from_this_site() -> None:
    plan = _plan(("fees", ""), ("fees/?utm_source=x", ""), ("price-list.pdf", "Price list"))
    plan.add("https://elsewhere.example/fees", "", depth=1)
    plan.add("mailto:a@clinic.example", "", depth=1)
    assert _picks(plan) == ["fees"]
    assert len(plan.documents) == 1
    plan.add(HOME + "fees", "", depth=1)
    assert plan.pick() is None


def test_robots_is_read_as_its_standard_says() -> None:
    """RFC 9309: our group over everybody's, the longest rule, allowing on a tie, `*` and `$`."""
    body = """
    User-agent: *
    Disallow: /
    User-agent: OtherBot
    User-agent: WhybBot/2.0   # both
    Disallow: /private
    Allow: /private/prices
    Disallow: /*.pdf$
    Disallow: /x*y*z
    Disallow:
    Sitemap: https://clinic.example/map.xml
    """
    robots = web_site.read_robots(body, agent="WhybBot")
    allowed = {
        path: robots.allows(HOME + path)
        for path in ("", "private", "private/prices", "a.pdf", "a.pdf?x", "x1y2z3", "x1z")
    }
    assert allowed == {
        "": True, "private": False, "private/prices": True, "a.pdf": False, "a.pdf?x": True,
        "x1y2z3": False, "x1z": True,
    }  # fmt: skip
    assert robots.sitemaps == ("https://clinic.example/map.xml",)
    assert not web_site.read_robots(body, agent="Another").allows(HOME)
    assert not web_site.KEEP_OUT.allows(HOME)
    assert web_site.read_robots("<html>not found</html>", agent="WhybBot").allows(HOME)


def test_sitemaps_are_read_and_one_with_a_doctype_is_not() -> None:
    urls = b"\n<?xml version='1.0'?><urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9'>"
    entry = b"<url><loc> https://clinic.example/fees </loc><lastmod>2026</lastmod></url>"
    assert web_site.read_sitemap(urls + entry * 3 + b"</urlset>", most=2) == (
        ["https://clinic.example/fees"] * 2,
        [],
    )
    index = (
        b"<sitemapindex><sitemap><loc>https://clinic.example/p.xml</loc></sitemap></sitemapindex>"
    )
    assert web_site.read_sitemap(index, most=9) == ([], ["https://clinic.example/p.xml"])
    bomb = b'<!DOCTYPE u [<!ENTITY a "aaaa">]><urlset><url><loc>&a;</loc></url></urlset>'
    for other in (bomb, b"<html><p>404</html>", b"<urlset><url>", b"", b"plain"):
        assert web_site.read_sitemap(other, most=9) == ([], [])


FOOTER = "We are open every day of the year and parking is always free here"


def test_what_half_the_pages_say_is_found_and_left_with_one() -> None:
    pages = [[FOOTER, "Fees", f"{n}00 rupees"] for n in range(1, 5)]
    pages[3] = ["Fees", "400 rupees"]
    repeated = web_site.on_most_pages(pages)
    assert repeated == {FOOTER.casefold(), "fees"}
    own = web_site.blocks_of_its_own(pages[1], repeated.__contains__)
    assert own == ["Fees", "200 rupees"], "a price keeps the word it stands under"
    assert web_site.on_most_pages(pages[:3]) == frozenset()


def test_a_page_read_again_leaves_out_only_what_was_left_out_before() -> None:
    others = [f"{FOOTER}\n\nCall 98480 00000\n\n300 rupees\n\nCrowns"]
    elsewhere = KeptElsewhere.among(["Fees\n\nA visit is 200 rupees"], others)
    blocks = [FOOTER, "Fees", "A visit is 200 rupees", "300 rupees", "Call 98480 00000"]
    assert web_site.blocks_of_its_own(blocks, elsewhere) == blocks[1:4]


def test_pages_are_named_by_their_own_part_of_the_title() -> None:
    titles = [
        ("Example Clinic - Home", "Welcome"),
        ("Fees | Example Clinic", ""),
        ("Example Clinic", "Our doctors"),
        ("", ""),
        ("Top - Notch Services | Example Clinic", ""),
    ]
    assert web_site.names_of(titles) == ["Home", "Fees", "Our doctors", "", "Top - Notch Services"]


def test_every_word_list_is_one_the_code_can_read() -> None:
    for name in ("furniture", "opens_on_a_tap", "leave_out_words", "bot_check", "not_found"):
        assert page_words.phrases(name).search("zzz") is None
    assert page_words.kinds()[0].kind == "about"
    assert all(kind.words.search("zzz") is None for kind in page_words.kinds())
