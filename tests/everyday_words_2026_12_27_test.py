"""An approved everyday word reaches a listed word whatever ending is joined to it, on a call, in
what the writers write and in what the call's model is shown (D-1245)."""

from __future__ import annotations

import json

import pytest
from apps.api.agents.script_lint import LintContext
from apps.workers import step_writer
from apps.workers.opening_line import everyday_opening
from apps.workers.script_heal import everyday_lines
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    StepExamples,
    compile_call_script,
)
from whyb_shared.opening_notices import SaidNotices
from whyb_shared.said_aloud import said_aloud
from whyb_shared.spoken_guard import spoken_swapped, textbook_words
from whyb_shared.spoken_style import (
    PublishedEntry,
    PublishedLanguage,
    install_published,
    style_for,
)

TE, HI = "te-IN", "hi-IN"


@pytest.mark.parametrize(
    ("written", "said"),
    [
        # Lines of the calls of 27 Dec 2026.
        ("రేపు మీకు ఏ సమయంలో కాల్ చేయమంటారు?", "రేపు మీకు ఏ టైమ్ లో కాల్ చేయమంటారు?"),
        ("అడిగిన వివరాలను నింపండి.", "అడిగిన details ని నింపండి."),
        ("దాని గురించి సహాయపడతానని చెప్పాను అండి.", "దాని గురించి help చేస్తానని చెప్పాను అండి."),
        ("మీ సమయాన్ని తీసుకున్నందుకు sorry అండి.", "మీ టైమ్ ని తీసుకున్నందుకు sorry అండి."),
        ("ఖర్చులు, అమ్మకాలను రాసుకోవచ్చు.", "ఖర్చులు, sales ని రాసుకోవచ్చు."),
        # The other endings, and each kind of word.
        ("ఈ ధరకు ఇస్తాం.", "ఈ price కి ఇస్తాం."),
        ("మా సేవల గురించి చెప్తాను.", "మా services గురించి చెప్తాను."),
        ("ఆ తేదీకి రండి.", "ఆ date కి రండి."),
        ("రేపు నిర్ధారిస్తాం.", "రేపు confirm చేస్తాం."),
        ("అది ఇప్పుడు అందుబాటులో లేదు.", "అది ఇప్పుడు లేదు."),
        # A form that means something else, or a word whose swap is not right everywhere.
        ("ఐదు గంటల ప్రాంతంలో వస్తారు.", "ఐదు గంటల ప్రాంతంలో వస్తారు."),
        ("నేను అందుబాటులో ఉంటాను.", "నేను అందుబాటులో ఉంటాను."),
        ("తక్కువ ధరని చెప్పారు.", "తక్కువ ధరని చెప్పారు."),
        ("అది అవసరం లేదు.", "అది అవసరం లేదు."),
        ("సమాచారాన్ని పంపారు.", "సమాచారాన్ని పంపారు."),
        ("ప్రస్తుతానికి చాలు.", "ప్రస్తుతానికి చాలు."),
    ],
)
def test_an_approved_word_is_carried_over_with_its_ending(written: str, said: str) -> None:
    assert spoken_swapped(written, TE) == said
    assert said_aloud(written, TE) == said


def test_hindi_plurals_of_an_approved_word() -> None:
    assert spoken_swapped("आपकी आवश्यकताओं के लिए।", HI) == "आपकी ज़रूरतों के लिए।"


@pytest.mark.parametrize("tag", [TE, HI])
def test_no_form_says_a_textbook_word_or_hides_a_listed_one(tag: str) -> None:
    style = style_for(tag)
    assert style is not None and style.swap_forms
    listed = {formal for formal, _ in style.word_swaps}
    written = [form.written for form in style.swap_forms]
    assert len(written) == len(set(written)) and not listed & set(written)
    for form in style.swap_forms:
        assert textbook_words(form.said, tag) == [], form
        # The checks know the word by the same forms the call swaps.
        assert form.swap in textbook_words(f"{form.written}.", tag)


def test_the_words_already_approved_are_left_as_they_are() -> None:
    style = style_for(TE)
    assert style is not None
    lines = [turn.text for turns in style.examples.values() for turn in turns]
    lines += [*(style.openings or {}).values(), *(filler.text for filler in style.fillers)]
    assert [line for line in lines if spoken_swapped(line, TE) != line] == []


def test_a_word_added_on_the_console_takes_its_endings_too() -> None:
    value = {"formal": "సందేహాలు", "spoken": "doubts", "in_prompt": False, "in_speech": True}
    layer = PublishedLanguage(entries={("swap", "సందేహాలు"): PublishedEntry(value, approved=True)})
    install_published({TE: layer})
    try:
        assert spoken_swapped("మీ సందేహాలను అడగండి.", TE) == "మీ doubts ని అడగండి."
    finally:
        install_published(None)


def test_the_writers_other_spoken_parts_come_out_in_everyday_words() -> None:
    row = {"objection": "Not now", "response": "సరే, వివరాలను తర్వాత చెప్తాను."}
    said = "సరే, details ని తర్వాత చెప్తాను."
    frame = step_writer.parsed_frame({"objections": [row]}, placed=True, language=TE)
    assert [o.response for o in frame.objections] == [said]
    part = {"parts": [{"path": "objections.0.response", "text": row["response"]}]}
    paths = ["objections.0.response"]
    assert step_writer.parsed_parts(part, paths, language=TE) == {paths[0]: said}
    # An opening may say a notice, so it is left to its own writer.
    opening = {"parts": [{"path": "opening_line", "text": row["response"]}]}
    kept = step_writer.parsed_parts(opening, ["opening_line"], language=TE)
    assert kept == {"opening_line": row["response"]}
    # The owner's own word stays theirs.
    kept = step_writer.parsed_parts(part, paths, language=TE, allowed="వివరాలు పంపండి")
    assert kept == {paths[0]: row["response"]}


def test_an_owner_who_asks_for_the_everyday_word_is_not_read_as_choosing_the_other() -> None:
    line = "మీ వివరాలు చెప్పండి."
    assert spoken_swapped(line, TE, allowed="వివరాలు పంపండి అని చెప్పండి.") == line
    assert spoken_swapped(line, TE, allowed="Say details, never వివరాలు.") == "మీ details చెప్పండి."


def test_an_opening_is_put_in_everyday_words_but_never_where_it_says_a_notice() -> None:
    notice = "ఇది AI కాల్, ప్రస్తుతం రికార్డ్ అవుతోంది."
    line = f"నమస్కారం. {notice} మీ సమయాన్ని ఒక నిమిషం ఇస్తారా?"
    said = everyday_opening(line, TE, SaidNotices(ai=notice))
    assert notice in said and "టైమ్ ని" in said
    # Words that run over a sentence break are kept beside the line, so the line stays whole.
    across = SaidNotices(recording="వివరాలను చెప్తాను. సరేనా")
    assert everyday_opening("వివరాలను చెప్తాను. సరేనా?", TE, across) == "వివరాలను చెప్తాను. సరేనా?"


def _script(*turns: str) -> CallScript:
    stages = [
        ConversationStage(
            id="a", name="Say", instruction="Say it.", examples={TE: StepExamples(turns=[*turns])}
        ),
        ConversationStage(id="b", name="Close", instruction="Say goodbye."),
    ]
    return CallScript(schema_version=2, opening_line="వివరాలను వింటారా?", stages=stages)


def test_the_healer_swaps_a_saved_scripts_words_with_no_model() -> None:
    script = _script("ఆ వివరాలను చెప్పండి.", "ఆ పేరు నమోదు చెయ్యండి.")
    mended = everyday_lines(script, LintContext(language=TE))
    turns = mended.stages[0].examples[TE].turns
    # The second word's swap is not right in every sentence: that line is left for the model.
    assert turns == ["ఆ details ని చెప్పండి.", "ఆ పేరు నమోదు చెయ్యండి."]
    assert mended.opening_line == script.opening_line
    assert everyday_lines(mended, LintContext(language=TE)) == mended


def test_the_call_is_shown_a_steps_turns_in_everyday_words() -> None:
    script = _script("ఆ వివరాలను చెప్పండి.", "మీ పేరు చెప్తారా?")
    compiled = compile_call_script(script, languages=[TE])
    assert "ఆ details ని చెప్పండి." in compiled and "మీ పేరు చెప్తారా?" in compiled
    assert "వివరాలను చెప్పండి" not in compiled


def test_a_step_writer_is_told_the_words_code_cannot_swap() -> None:
    style = style_for(TE)
    note = step_writer.register_note(TE)
    assert style is not None and "నమోదు -> note" in note
    assert len(note) < step_writer.REGISTER_BUDGET
    assert not any(f"{formal} ->" in note for formal, _ in style.speech_swaps)
    assert json.dumps(note, ensure_ascii=False).count("->") >= 5


def test_a_step_on_a_screen_names_what_to_enter_and_says_why() -> None:
    assert "an entry naming the detail it takes" in step_writer.SCREEN_NOTE
    assert "says in a few words why, from the facts" in step_writer.SCREEN_NOTE
