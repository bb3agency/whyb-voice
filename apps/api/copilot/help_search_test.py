"""An owner's question finds its article, whichever way it is typed (D-1318).

`help_questions.json` holds 345 questions about the product, 69 each in English, Telugu and Hindi
in English letters, and Telugu and Hindi script, with the articles that answer each, and 15 about
something else. They were written from the article ids alone, by an author who saw neither the
articles nor the word list. The floors sit a little under what is measured, so an article or a
word that breaks a style of asking turns this red.
"""

from __future__ import annotations

import difflib
import json
from collections import Counter
from pathlib import Path
from typing import Any

import pytest

from apps.api.copilot.help_library import by_id, worded
from apps.api.copilot.help_search import WORDS_FILE, search

QUESTIONS: list[dict[str, Any]] = json.loads(
    (Path(__file__).parent / "help_questions.json").read_text(encoding="utf-8")
)
STYLES = ("en", "tenglish", "hinglish", "te", "hi")
ABOUT_US = [asked for asked in QUESTIONS if asked["article"]]


def _found(question: str) -> set[str]:
    return {article.id for _score, article in search(question)}


def test_the_questions_cover_every_style_and_name_articles_that_exist() -> None:
    assert min(Counter(asked["style"] for asked in ABOUT_US)[style] for style in STYLES) >= 60
    assert {i for asked in ABOUT_US for i in asked["article"]} <= set(by_id())


@pytest.mark.parametrize("style", STYLES)
def test_nine_in_ten_find_their_article_in_the_top_three(style: str) -> None:
    asked = [one for one in ABOUT_US if one["style"] == style]
    missed = [one["q"] for one in asked if not _found(one["q"]) & set(one["article"])]
    assert len(missed) <= len(asked) // 10, missed


def test_the_persons_words_with_the_same_in_english_find_it_nearly_always() -> None:
    """What `help_lookup` asks Pip to pass."""
    asked = [one for one in ABOUT_US if "en" in one]
    assert len(asked) >= 100
    missed = [
        one["q"] for one in asked if not _found(f"{one['q']} {one['en']}") & set(one["article"])
    ]
    assert len(missed) <= len(asked) // 20, missed


def test_every_question_an_article_lists_finds_it_and_the_first_finds_it_first() -> None:
    """The first is the one the panel offers to ask."""
    for article in by_id().values():
        assert search(worded(article.questions[0]))[0][1].id == article.id, article.questions[0]
        for question in article.questions:
            assert article.id in _found(worded(question)), (article.id, question)


def test_most_questions_about_something_else_find_nothing() -> None:
    other = [asked["q"] for asked in QUESTIONS if not asked["article"]]
    assert sum(not search(question) for question in other) >= 10
    assert search("zzqx flurb") == []
    assert search("") == []


@pytest.mark.parametrize(
    ("typed", "article"),
    [
        ("how do i rechrge", "add-credit"),
        ("campain start cheyyali", "start-a-campaign"),
        ("campaign ela start cheyali", "start-a-campaign"),
        # The same word in the owner's own spelling of it.
        ("agent ni teeseyali", "delete-an-agent"),
        ("agent ni theeseyyali", "delete-an-agent"),
    ],
)
def test_a_word_spelled_another_way_is_still_that_word(typed: str, article: str) -> None:
    assert article in _found(typed)


def test_an_article_named_in_the_word_list_exists() -> None:
    listed = json.loads(WORDS_FILE.read_text(encoding="utf-8"))
    for language in ("en", "te", "hi"):
        named = {meaning[1:] for meaning in listed[language] if meaning.startswith("@")}
        assert named <= set(by_id()), language


def test_a_long_pasted_text_does_not_hold_up_the_server(monkeypatch: pytest.MonkeyPatch) -> None:
    """Looking up one word's spelling reads every word of the library; 8,000 characters of
    another subject took seconds in which nobody else was answered."""
    looked_up: list[str] = []
    close = difflib.get_close_matches

    def counted(word: str, *args: Any, **kwargs: Any) -> list[str]:
        looked_up.append(word)
        return close(word, *args, **kwargs)

    monkeypatch.setattr(difflib, "get_close_matches", counted)
    pasted = " ".join(f"qz{chr(97 + n % 26)}x{chr(97 + n // 26)}vk" for n in range(600))
    assert search(pasted) == []
    assert len(looked_up) <= 30
