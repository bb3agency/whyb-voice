"""The help articles Pip answers "how do I" and "why is" from: one JSON file per topic in
`help_library/`, written against the screens and the code (D-1318).

Files and not a table: an article states what the screens of THIS release say, so it is changed
and reviewed with them, and `help_library_test.py` can hold every button name, link and figure to
the source in the same commit.

Three marks inside an article's text:

* `[[Send invite]]` is a word the screen shows: a button, a tab, a screen or a field. It is read
  out in quotes, and the test looks for it in the files the article cites.
* `{setting:person_daily_call_cap}` is a figure an operator sets on the console, read from the
  live settings when the article is read; `{minutes:...}` gives one held in seconds as minutes.
  A line whose setting is empty is left out. A figure fixed in code may be typed, with the file
  that fixes it beside it in `fixed`.
* `{people}`, `{person}` and `{a person}` are what this account calls its people (D-1334), with a
  capital where the mark has one: `[[{People}]]` is the menu's entry for them.

`sources` names the files each article was checked against. It is for us and is never shown.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from decimal import Decimal
from functools import cache
from pathlib import Path
from typing import Final, Literal

from pydantic import BaseModel, ConfigDict, Field

from apps.api.billing.display import display_decimal
from apps.api.copilot.screens import CLIENT_SCREENS, Screen, where_is
from apps.api.core.rbac import Permission
from apps.api.core.settings import get_settings
from apps.api.tenancy.own_words import OwnWords, capitalised, in_use, with_article

LIBRARY_DIR: Final = Path(__file__).parent / "help_library"

NAME: Final = re.compile(r"\[\[([^\[\]]+)\]\]")
PERSON: Final = re.compile(r"\{([Aa] )?([Pp])(erson|eople)\}")
FIGURE: Final = re.compile(r"\{(setting|minutes):([a-z_]+)\}")


class Article(BaseModel):
    """One topic. `kind` is `how` (steps in order), `why` (things to check, likeliest first)
    or `what` (points in no order)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(pattern=r"^[a-z0-9-]+$")
    title: str = Field(min_length=3, max_length=70)
    kind: Literal["how", "why", "what"]
    #: The questions this answers, in plain English. The first is also what the panel offers as a
    #: next question, so it is short.
    questions: tuple[str, ...] = Field(min_length=3, max_length=8)
    #: Other words owners use for it, for the search alone; never shown.
    also: tuple[str, ...] = Field(default=(), max_length=8)
    #: The answer in a sentence or two.
    answer: str = Field(min_length=10, max_length=320)
    steps: tuple[str, ...] = Field(max_length=8)
    #: What has to be true first (credit, a verified business, a live agent).
    needs: tuple[str, ...] = Field(default=(), max_length=4)
    notes: tuple[str, ...] = Field(default=(), max_length=4)
    #: The screen it is done on, as `screens.CLIENT_SCREENS` spells its route.
    screen: str
    #: The page to open when it is deeper than the screen, under `/c/{slug}`.
    link: str | None = None
    #: What the job needs; None when everybody on the account may do it.
    permission: Permission | None = None
    related: tuple[str, ...] = Field(default=(), max_length=4)
    #: The setting that is the master switch of what this is about (`ops/client_features`). While it
    #: is off no client has it, and the article is not an answer.
    switch: str | None = None
    #: Each figure typed in the text, and the code that fixes it.
    fixed: dict[str, str] = Field(default_factory=dict)
    sources: tuple[str, ...] = Field(min_length=1)

    def lines(self) -> tuple[str, ...]:
        """Every sentence a person may read, as written."""
        return (self.title, self.answer, *self.steps, *self.needs, *self.notes)

    def names(self) -> tuple[str, ...]:
        return tuple(name for line in self.lines() for name in NAME.findall(line))

    def on_screen(self) -> Screen:
        return next(screen for screen in CLIENT_SCREENS if screen.route == self.screen)

    def href(self) -> str:
        return f"/c/{{slug}}{self.link}" if self.link is not None else self.screen


@cache
def articles() -> tuple[Article, ...]:
    return tuple(
        Article.model_validate(json.loads(path.read_text(encoding="utf-8")))
        for path in sorted(LIBRARY_DIR.glob("*.json"))
    )


@cache
def by_id() -> dict[str, Article]:
    return {article.id: article for article in articles()}


def worded(line: str, words: OwnWords | None = None) -> str:
    """The line with the account's own word for its people in it; `words` when they are not
    those of the run being answered."""
    own = words or in_use()

    def fill(mark: re.Match[str]) -> str:
        article, letter, rest = mark.groups()
        word = own.person if rest == "erson" else own.people
        said = with_article(word) if article else word
        return capitalised(said) if article == "A " or letter == "P" else said

    return PERSON.sub(fill, line)


def _figure(kind: str, setting: str) -> str | None:
    value = getattr(get_settings(), setting)
    if value is None:
        return None
    number = Decimal(value) / 60 if kind == "minutes" else Decimal(value)
    whole = number.to_integral_value()
    return display_decimal(whole if number == whole else number)


def _said(line: str) -> str | None:
    """The line as it is read out, or None when a figure in it is not set."""
    figures = {match.group(0): _figure(*match.groups()) for match in FIGURE.finditer(line)}
    if None in figures.values():
        return None
    for mark, figure in figures.items():
        line = line.replace(mark, figure or "")
    return NAME.sub(r'"\1"', worded(line))


def said(lines: Iterable[str]) -> list[str]:
    return [spoken for line in lines if (spoken := _said(line)) is not None]


def passage(article: Article, *, who: str | None = None, brief: bool = False) -> str:
    """The article as Pip reads it. `who` says who may do it, when this person may not; `brief`
    leaves the notes out, for an article that came second."""
    if article.switch is not None and not getattr(get_settings(), article.switch):
        return (
            f"## {worded(article.title)}\nThis is switched off for now, for every account, so no "
            "screen shows it and nobody here can switch it on. Say so, and give no steps for it."
        )
    parts = [f"## {worded(article.title)}", *said((article.answer,))]
    if needs := said(article.needs):
        parts.append("Needed first: " + " ".join(needs))
    steps = said(article.steps)
    if article.kind == "how":
        parts += [f"{at}. {step}" for at, step in enumerate(steps, 1)]
    else:
        parts += [f"- {step}" for step in steps]
    if not brief:
        parts += said(article.notes)
    parts.append(f"Screen: {where_is(article.on_screen())}.")
    if who is not None:
        parts.append(who)
    return "\n".join(parts)


__all__ = [
    "FIGURE",
    "LIBRARY_DIR",
    "NAME",
    "Article",
    "articles",
    "by_id",
    "passage",
    "said",
]
