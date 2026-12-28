"""What a business whose callers speak Hindi gets, where Telugu alone used to be right."""

from __future__ import annotations

import pytest
from apps.api.agents.languages import default_extra_languages
from apps.api.campaigns import list_table
from apps.api.engine.voice_sessions import _hearing_language
from apps.api.retrieval import compiled_facts, query_terms
from apps.workers.call_sim.agent import fixture_config, load_fixture
from apps.workers.moments import languages_named, stated_on
from whyb_shared.devanagari import one_spelling
from whyb_shared.engine import AgentConfig
from whyb_shared.mayna_hearing import asked_languages
from whyb_shared.said_choice import matching_choice, named_choices


def _agent(*extra: str) -> AgentConfig:
    made = fixture_config(load_fixture("clinic_inbound"), language="hi-IN")
    return made.model_copy(update={"languages_extra": list(extra)})


def test_the_recogniser_is_told_hindi_for_an_agent_made_with_the_defaults() -> None:
    """Left to find the language itself, it takes a short answer for another one."""
    assert _hearing_language(_agent(*default_extra_languages("hi-IN"))) == "hi-IN"
    assert _hearing_language(_agent("te-IN", "en-IN")) is None
    assert asked_languages(["hi-IN", "en-IN"]) == {
        "language": "multi",
        "mayna_languages": "hi,en",
    }


@pytest.mark.parametrize(
    ("one", "other"),
    [
        ("ज़रूरत", "जरूरत"),
        ("\u095e\u0940\u0938", "फीस"),
        ("हाँ", "हां"),
        ("हिन्दी", "हिंदी"),
        ("नम्बर", "नंबर"),
        ("अपॉइन्टमेन्ट", "अपॉइंटमेंट"),
    ],
)
def test_the_spellings_of_one_hindi_word_compare_equal(one: str, other: str) -> None:
    assert one_spelling(one) == one_spelling(other)


def test_a_half_nasal_that_is_a_sound_of_its_own_stays() -> None:
    assert one_spelling("उन्होंने") == "उन्होंने"
    assert one_spelling("जन्म") == "जन्म"
    assert one_spelling("వెంకటేష్ don't") == "వెంకటేష్ don't"


def test_a_language_is_known_by_its_name_in_hindi() -> None:
    assert languages_named("हिंदी") == {"hindi"}
    assert languages_named("हिंदी और इंग्लिश") == {"hindi", "english_india"}
    assert stated_on("Hindi", "जी मैं हिंदी में बात करूँगा")
    assert stated_on("English", "अंग्रेजी में बोलिए")
    assert not stated_on("Telugu", "जी मैं हिंदी में बात करूँगा")


@pytest.mark.parametrize("said", ["एंड्रॉयड", "एंड्रॉइड", "एन्ड्रॉयड फ़ोन"])
def test_a_choice_said_in_hindi_is_the_listed_one(said: str) -> None:
    choices = ["Android", "iPhone", "Other"]
    assert named_choices(said, choices).split()[0] == "Android"
    assert matching_choice("जयपुर", ["Jaipur", "Udaipur"]) == "Jaipur"


def test_a_question_finds_its_fact_however_the_word_is_spelt() -> None:
    assert query_terms.concepts_in("ऑफ़र क्या है") == query_terms.concepts_in("ऑफर क्या है")
    assert "discount" in query_terms.concepts_in("ऑफ़र क्या है")
    question = compiled_facts.tokens("फीस कितनी")
    assert compiled_facts.score_line(question, "कंसल्टेशन फ़ीस पाँच सौ रुपये") > 0


def test_a_hindi_contact_sheet_names_the_person_and_not_the_village() -> None:
    columns = ["गांव का नाम", "पिता का नाम", "ग्राहक का नाम", "मोबाइल नंबर"]
    table = list_table.PeopleTable(columns, [["रामपुर", "मोहन", "राहुल", "9900000001"]], 1)
    assert list_table.guess_roles(table) == ["detail", "detail", "name", "phone"]
