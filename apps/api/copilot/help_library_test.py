"""Every help article is held to the screens and the code it describes (D-1318).

An article that names a button nobody can find is worse than none, so a rename on the web, a
moved page or a figure that became a console setting turns this red, naming the article.
"""

from __future__ import annotations

import importlib
import re
from collections.abc import Collection, Iterator, Mapping
from datetime import time, timedelta
from functools import cache
from pathlib import Path
from typing import Any

import pytest
from whyb_shared.config import Settings

from apps.api.billing.gst import GST_STATUS_SENTENCE
from apps.api.campaigns.not_cold_calling import STATEMENT_LABEL
from apps.api.copilot import help_library
from apps.api.copilot.help_library import FIGURE, NAME, Article, articles, by_id
from apps.api.copilot.identity import names_a_vendor
from apps.api.copilot.screens import CLIENT_SCREENS
from apps.api.core.settings import get_settings

REPO = Path(__file__).resolve().parents[3]
CLIENT_PAGES = REPO / "apps" / "web" / "src" / "app" / "c" / "[slug]"

#: Businesses that carry calls, speech or answers for us, and our own words for the inside of the
#: product. An app the client connects itself (Google Sheets or Forms, WhatsApp) is not one: `identity`
#: reads a bare "Google" as a vendor, so those two words are taken out before it looks.
_OWN_APPS = re.compile(
    r"Google (?:Sheets?|Forms?|Calendar|account|Drive)|Meta (?:lead|account)", re.I
)
_INSIDE = re.compile(
    r"\b(?:plivo|exotel|bolna|pipecat|cartesia|thinnest\w*|vobiz|postgres|redis|calevate|tenant|"
    r"engine|webhook secret|slug|org_id)\b",
    re.I,
)
_COUNTED = (
    "two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|"
    "fifty|sixty|ninety|hundred|thousand|lakh|twice|thrice|dozen"
)
_A_FIGURE = re.compile(rf"\d[\d,]*(?:\.\d+)?|\b(?:{_COUNTED})\b", re.I)
_COMMENT = re.compile(r"\{?/\*.*?\*/\}?|^\s*//[^\n]*", re.S | re.M)

each = pytest.mark.parametrize("article", articles(), ids=lambda article: article.id)


@cache
def _source(path: str) -> str:
    """A file as the screen's words can be looked for in it: no comments, one space for any."""
    text = (REPO / path).read_text(encoding="utf-8")
    text = _COMMENT.sub(" ", text) if path.endswith((".ts", ".tsx")) else text
    for written, read in (("&apos;", "'"), ("&rsquo;", "'"), ("&amp;", "&"), ("\u2019", "'")):
        text = text.replace(written, read)
    return re.sub(r"\s+", " ", text)


SENT = {STATEMENT_LABEL: "apps/api/campaigns/not_cold_calling.py"}


def _shown_in(name: str, path: str) -> bool:
    wanted = re.escape(name.replace("\u2019", "'"))
    # The account's own word is a blank on the screen too: `Choose {people}` in a worded sentence,
    # `${own.people}` in a template.
    for mark, field in ((r"\{People\}", "[Pp]eople"), (r"\{people\}", "people")):
        wanted = wanted.replace(mark, rf"\$?\{{(?:own\.)?{field}\}}")
    return re.search(rf"(?<![A-Za-z0-9]){wanted}(?![A-Za-z0-9])", _source(path)) is not None


_ONES = ("", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")


def _numbers(value: Any) -> Iterator[int | float]:
    """Every figure a sentence could give for this constant."""
    if isinstance(value, timedelta):
        minutes = value.total_seconds() / 60
        yield from (minutes, minutes / 60, minutes / 1440, minutes / 10080)
    elif isinstance(value, time):
        yield value.hour % 12 or 12
    elif isinstance(value, re.Pattern | str):
        yield from (
            int(found) for found in re.findall(r"\d+", str(getattr(value, "pattern", value)))
        )
    elif isinstance(value, Mapping):
        yield from (figure for held in value.values() for figure in _numbers(held))
    elif isinstance(value, Collection):
        yield from (figure for held in value for figure in _numbers(held))
    elif value is not None and not isinstance(value, bool):
        whole = float(value)
        # As it is; bytes as MB; minutes as hours.
        yield from (whole, whole / 1024**2, whole / 60)


def _fixes(path: str, constant: str, figure: str) -> bool:
    typed = _ONES.index(figure) if figure in _ONES else int(figure.replace(",", ""))
    if not path.endswith(".py"):
        # A page's own constant: its figure is somewhere in its declaration.
        declared = _source(path).partition(constant)[2]
        return re.search(rf"\b{typed}\b", declared) is not None
    module = path.removesuffix(".py").removeprefix("packages/shared/src/").replace("/", ".")
    return typed in set(_numbers(getattr(importlib.import_module(module), constant)))


def test_the_library_is_there_and_every_id_is_its_files_name() -> None:
    names = {path.stem for path in help_library.LIBRARY_DIR.glob("*.json")}
    assert len(names) > 40
    assert {article.id for article in articles()} == names
    titles = [article.title.casefold() for article in articles()]
    assert len(titles) == len(set(titles))


@each
def test_every_word_it_quotes_is_on_a_screen_it_cites(article: Article) -> None:
    web = [path for path in article.sources if path.startswith("apps/web/src/")]
    assert web, "cites no screen"
    # The menu's entry for its people is held to the menu by `screens_test`.
    names = [name for name in article.names() if name != "{People}"]
    # Words the server sends the screen, held to the file that has them.
    names = [name for name in names if SENT.get(name) not in article.sources]
    missing = [name for name in names if not any(_shown_in(name, p) for p in web)]
    assert not missing, f"no longer in the files it cites: {missing}"


@each
def test_every_file_it_cites_exists(article: Article) -> None:
    gone = [path for path in article.sources if not (REPO / path).is_file()]
    assert not gone


@each
def test_its_screen_and_its_link_open(article: Article) -> None:
    assert article.screen in {screen.route for screen in CLIENT_SCREENS}
    if article.link is None:
        return
    path, _, query = article.link.partition("?")
    page = CLIENT_PAGES.joinpath(*path.strip("/").split("/")) / "page.tsx"
    assert page.is_file(), f"{path} has no page"
    assert "redirect(" not in page.read_text(encoding="utf-8"), f"{path} only sends you elsewhere"
    if query:
        value = query.partition("=")[2]
        beside = "".join(p.read_text(encoding="utf-8") for p in page.parent.glob("*.ts*"))
        assert re.search(rf"[\"'`]{re.escape(value)}[\"'`]|\b{re.escape(value)}:", beside), query


@each
def test_a_figure_is_read_from_the_settings_or_cites_the_code_that_fixes_it(
    article: Article,
) -> None:
    typed: set[str] = set()
    for line in article.lines():
        for _kind, setting in FIGURE.findall(line):
            assert setting in Settings.model_fields, setting
        # A figure inside a name is the button's own word.
        plain = NAME.sub(" ", FIGURE.sub(" ", line))
        typed |= {found.casefold() for found in _A_FIGURE.findall(plain)}
    assert typed == {figure.casefold() for figure in article.fixed}
    for figure, cited in article.fixed.items():
        path, _, constant = cited.partition(" ")
        assert constant, f"{figure} names no constant"
        assert constant not in Settings.model_fields, (
            f"{figure} is set on the console: write {{setting:{constant}}}"
        )
        assert _fixes(path, constant, figure), f"{figure} is not what {cited} says"


@each
def test_it_names_no_provider_and_nothing_from_the_inside(article: Article) -> None:
    for line in (*article.lines(), *article.questions):
        assert not names_a_vendor(_OWN_APPS.sub("", line)), line
        assert not _INSIDE.search(line), line
        assert "/c/" not in line and "http" not in line, line
        assert "\u2013" not in line and "\u2014" not in line, line


@each
def test_it_leads_to_articles_that_exist(article: Article) -> None:
    assert set(article.related) <= set(by_id()) - {article.id}


@each
def test_it_is_short_enough_to_read(article: Article) -> None:
    assert sum(len(line) for line in article.lines()) <= 1400
    for line in article.lines():
        for sentence in re.split(r"(?<=[.?!])\s+", line):
            assert len(sentence.split()) <= 26, sentence


@each
def test_it_reads_out_with_no_mark_left_in_it(article: Article) -> None:
    said = help_library.passage(article)
    assert "[[" not in said and "{" not in said and "None" not in said


def test_an_article_about_what_is_off_for_everyone_gives_no_steps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gated = [article for article in articles() if article.switch is not None]
    assert gated
    for article in gated:
        assert article.switch in Settings.model_fields
        assert article.switch is not None
        monkeypatch.setattr(get_settings(), article.switch, False)
        said = help_library.passage(article)
        assert "switched off" in said and not re.search(r"^\d\. ", said, re.M)


def test_a_console_figure_is_the_live_one_and_an_unset_one_takes_its_line_with_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    line = "One person is called at most {setting:person_daily_call_cap} times a day."
    monkeypatch.setattr(get_settings(), "person_daily_call_cap", 7)
    assert help_library.said([line]) == ["One person is called at most 7 times a day."]
    monkeypatch.setattr(get_settings(), "person_daily_call_cap", None)
    assert help_library.said([line]) == []
    monkeypatch.setattr(get_settings(), "trial_call_max_seconds", 150)
    assert help_library.said(["Up to {minutes:trial_call_max_seconds} minutes."]) == [
        "Up to 2.5 minutes."
    ]


def test_what_the_articles_say_about_gst_is_what_every_screen_says() -> None:
    """The day we register, this sentence changes, and these articles with it."""
    told = [
        a.id
        for a in articles()
        if any("We are not registered for GST" in x or "no GST" in x for x in a.lines())
    ]
    assert set(told) >= {"bills-and-receipts", "what-a-call-costs"}
    assert "not registered for GST" in GST_STATUS_SENTENCE


def test_no_article_calls_a_business_its_people_leads() -> None:
    """A clinic reads these too. The names of a screen or a service are not our word for them."""
    said = [
        f"{article.id}: {line}"
        for article in articles()
        for line in article.lines()
        if re.search(r"\bleads?\b", NAME.sub("", line), re.IGNORECASE)
    ]
    assert said == []


def test_staff_who_may_call_are_told_they_may_call_a_missed_caller_back() -> None:
    assert by_id()["missed-callers"].permission == "calls:place"
