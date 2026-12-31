"""A raw list of people read into columns, and each row judged (D-1313). Made-up numbers only."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest
from apps.api.campaigns import list_table
from apps.api.campaigns.list_check import judge, tidy_name
from apps.api.campaigns.list_numbers import read_phone
from apps.api.campaigns.list_table import from_text, guess_roles

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    ("cell", "e164"),
    [
        ("9900000001", "+919900000001"),
        ("+91-99000 00001", "+919900000001"),
        ("ph: 099000 00001", "+919900000001"),
        ("9900000001.0", "+919900000001"),
        ("9.900000001E+09", "+919900000001"),
        ("99000-00001 / 040 2345 6781", "+919900000001"),
        ("౯౯౦౦౦౦౦౦౦౧", "+919900000001"),
        ("9900000001, 9900000001", "+919900000001"),
        ("(+91) 99000 00001", "+919900000001"),
    ],
)
def test_one_number_is_read_however_it_is_written(cell: str, e164: str) -> None:
    assert read_phone(cell).e164 == e164


@pytest.mark.parametrize(
    ("cell", "problem", "may_be"),
    [
        ("9900000001 / 9900000002", "two", ("+919900000001", "+919900000002")),
        ("9900000001 9900000002", "two", ("+919900000001", "+919900000002")),
        ("9900000001/02", "two", ("+919900000001", "+919900000002")),
        ("040 2345 6782", "landline", ("+914023456782",)),
        ("+1 415 555 0100", "foreign", ("+14155550100",)),
        ("99000 O0001", "letter", ("+919900000001",)),
        ("9.9E+09", "cut", ()),
        ("99000 0001", "short", ()),
        ("99000 000011", "long", ()),
        ("99000 0?001", "short", ()),
        ("not given", "none", ()),
        ("", "none", ()),
    ],
)
def test_a_number_that_is_not_whole_is_asked_about_and_never_guessed(
    cell: str, problem: str, may_be: tuple[str, ...]
) -> None:
    read = read_phone(cell)
    assert (read.e164, read.problem, read.may_be) == (None, problem, may_be)


def test_a_sheet_under_a_title_is_read_from_its_column_names() -> None:
    table = list_table.from_grid(
        [
            ["Expo visitors 2026", None, None, None],
            [],
            ["S.No", "Cust.", "Mobile No", "Village name"],
            [1, "RAVI KUMAR", 9900000001.0, "Kompally"],
            [2, "Padma", "9900000002", ""],
        ]
    )
    assert table.columns == ["S.No", "Cust.", "Mobile No", "Village name"]
    assert list_table.guess_roles(table) == ["skip", "name", "phone", "detail"]


def test_a_list_of_names_and_numbers_alone_has_no_other_column() -> None:
    """Founder, 28 Dec 2026: a raw list need not say what anybody is interested in."""
    table = list_table.from_grid([["9900000001", "Ravi"], ["9900000002", "Padma"]])
    assert table.columns == ["Phone", "Name"]
    assert list_table.guess_roles(table) == ["phone", "name"]


def test_an_id_column_is_not_taken_for_the_phone_and_a_shop_is_not_the_person() -> None:
    table = list_table.from_grid(
        [
            ["Registration number", "Shop name", "Contact person", "Contact"],
            ["AP09AB1234", "Sri Stores", "Ravi", "9900000001"],
        ]
    )
    assert list_table.guess_roles(table) == ["detail", "detail", "name", "phone"]


def test_what_the_business_chose_last_time_wins() -> None:
    table = list_table.from_grid([["Phone", "Name", "Plot"], ["9900000001", "Ravi", "12"]])
    roles = list_table.guess_roles(table, saved={"plot": "skip"})
    assert roles == ["phone", "name", "skip"]


def test_the_tabs_of_one_workbook_are_one_list() -> None:
    book = list_table.PeopleTable()
    book.add(list_table.from_grid([["Name", "Phone"], ["Ravi", "9900000001"]]))
    book.add(list_table.from_grid([["Notes only"], ["Nothing here"]]))
    book.add(list_table.from_grid([["phone", "City"], ["9900000002", "Guntur"]]))
    assert book.columns[:2] == ["Name", "Phone"]
    assert book.rows[-1][:2] == ["", "9900000002"]
    assert "Guntur" in book.rows[-1]


def test_lines_of_text_are_taken_apart_round_the_number() -> None:
    table = list_table.from_text(
        "Visitors\n1. Ravi Kumar - 99000 00001, Kompally\nPadma ph: 9900000002\n"
        "Srinivas\n9900000003\n9900000004 Anitha\n"
    )
    people = [(row[0], row[1]) for row in table.rows if row[0]]
    assert people == [
        ("99000 00001", "Ravi Kumar"),
        ("9900000002", "Padma"),
        ("9900000003", "Srinivas"),
        ("9900000004", "Anitha"),
    ]
    assert table.rows[1][2] == "Kompally"


def test_a_printed_page_with_a_blank_cell_keeps_its_values_out_of_the_wrong_column() -> None:
    table = list_table.from_lines(
        [
            "Name          Mobile        Area        Remarks",
            "Ravi          9900000001    Uppal       call late",
            "Padma         9900000002                call early",
        ]
    )
    assert table.columns == ["Phone", "Name", "Details"]
    assert table.rows == [
        ["9900000001", "Ravi", "Uppal, call late"],
        ["9900000002", "Padma", "call early"],
    ]


def test_a_page_of_words_is_nobody() -> None:
    assert not list_table.from_text("Our prices are good.\nCome and see us.").rows


def test_the_second_phone_is_used_when_the_first_is_empty() -> None:
    columns = ["Phone", "Name", "Alternate mobile"]
    roles = list_table.guess_roles(list_table.PeopleTable(columns, [["9900000001", "Ravi", ""]], 1))
    spare = list_table.also_phones(columns, roles)
    person = judge(["", "Padma", "9900000002"], columns, roles, spare_phones=spare)
    assert (person.phone_e164, person.problem) == ("+919900000002", None)


def test_the_owners_corrections_stand_over_the_file() -> None:
    columns, roles = ["Phone", "Name", "Area"], ["phone", "name", "detail"]
    row = ["040 2345 6782", "KAVITHA", "Uppal"]
    assert judge(row, columns, roles).problem == "landline"  # type: ignore[arg-type]
    kept = judge(row, columns, roles, landline_ok=True)  # type: ignore[arg-type]
    assert (kept.phone_e164, kept.name) == ("+914023456782", "Kavitha")
    fixed = judge(
        row,
        columns,
        roles,  # type: ignore[arg-type]
        fixes={"phone": "9900000001", "name": "Kavitha R", "details": {"Area": ""}},
    )
    assert (fixed.phone_e164, fixed.name, fixed.details) == ("+919900000001", "Kavitha R", {})


def test_a_detail_too_long_to_say_is_asked_about() -> None:
    found = judge(["9900000001", "x" * 201], ["Phone", "Notes"], ["phone", "detail"])
    assert (found.problem, found.phone_e164) == ("detail_long", None)


def test_capitals_are_written_as_a_name_and_initials_are_left() -> None:
    assert (tidy_name("RAVI  KUMAR"), tidy_name("RK"), tidy_name("రవి")) == (
        "Ravi Kumar",
        "RK",
        "రవి",
    )


def test_the_server_knows_every_heading_the_browser_knows() -> None:
    browser = json.loads(
        (ROOT / "apps/web/src/app/c/[slug]/campaigns/contactHeaders.json").read_text("utf-8")
    )
    server = json.loads((ROOT / "apps/api/campaigns/contact_headers.json").read_text("utf-8"))
    assert set(browser["phone"]) <= set(server["phone"])
    assert set(browser["phoneMaybe"]) <= set(server["phone_maybe"])
    assert set(browser["name"]) <= set(server["name"])
    assert set(browser["person"]) <= set(server["person"])
    assert set(browser["notThePerson"]) <= set(server["not_the_person"])


@pytest.mark.parametrize("between", [", ", ";", "\t"])
def test_numbers_alone_on_one_line_are_a_person_each(between: str) -> None:
    table = from_text(between.join(["9900000001", "+91 99000 00002", "09900000003"]))
    assert [judge(row, table.columns, guess_roles(table)).phone_e164 for row in table.rows] == [
        "+919900000001",
        "+919900000002",
        "+919900000003",
    ]


def test_people_on_one_line_keep_their_own_names() -> None:
    table = from_text("Ravi 9900000001, Padma 9900000002, Anitha 9900000003")
    people = [judge(row, table.columns, guess_roles(table)) for row in table.rows]
    assert [(p.name, p.phone_e164) for p in people] == [
        ("Ravi", "+919900000001"),
        ("Padma", "+919900000002"),
        ("Anitha", "+919900000003"),
    ]


def test_a_person_with_two_numbers_and_a_name_stays_one_person() -> None:
    table = from_text("Ravi,9900000001,9900000002\nPadma,9900000003,9900000004")
    assert [row[table.columns.index("Name")] for row in table.rows] == ["Ravi", "Padma"]


def test_a_numbered_list_of_numbers_is_not_too_many_digits() -> None:
    table = from_text("1. 9900000001\n2) 99000 00002\n#3. +91 99000 00003\n4. 99000 000")
    people = [judge(row, table.columns, guess_roles(table)) for row in table.rows]
    assert [p.phone_e164 for p in people] == [
        "+919900000001",
        "+919900000002",
        "+919900000003",
        None,
    ]


def test_awkward_text_is_read_in_the_time_its_length_takes() -> None:
    began = time.perf_counter()
    table = from_text("1" + " (" * 100_000 + "1" * 13)
    assert time.perf_counter() - began < 5
    assert len(table.rows) == 1


@pytest.mark.parametrize("label", ["no", "ph.", "mob no", "whats app"])
def test_a_long_gap_after_a_label_is_read_in_the_time_its_length_takes(label: str) -> None:
    began = time.perf_counter()
    table = from_text(label + " " * 100_000 + "x 99000 00001")
    assert time.perf_counter() - began < 5
    assert len(table.rows) == 1


@pytest.mark.parametrize(
    "written",
    ["Ravi ph 9900000001", "Ravi Ph. No.: 9900000001", "Ravi mobile no - 9900000001"],
)
def test_a_label_before_the_number_is_not_part_of_the_name(written: str) -> None:
    table = from_text(written)
    assert table.rows[0][1] == "Ravi"
