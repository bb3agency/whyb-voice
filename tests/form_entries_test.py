"""What a filled-in form says, whichever tool sent it (D-1416, `ingest/form_entries`).

FAILS IF: a tool's entry is read under the wrong question, a tick list is read twice, a file is
taken for an answer, the phone or the consent question is mistaken for another, or anything but a
clear yes is read as leave to call.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime

import pytest
from apps.api.ingest import form_entries
from apps.api.ingest.form_entries import details_of, read, says_yes, suggest, with_details

JSON = "application/json"


async def _fields(body: object) -> dict[str, str]:
    entry = await read(json.dumps(body).encode(), JSON)
    assert entry is not None
    return entry.fields


async def test_typeform_answers_are_read_under_their_questions() -> None:
    entry = await read(
        json.dumps(
            {
                "event_id": "01",
                "event_type": "form_response",
                "form_response": {
                    "form_id": "abc",
                    "token": "tok123",
                    "submitted_at": "2027-01-01T05:30:00Z",
                    "definition": {
                        "fields": [
                            {"id": "f1", "title": "Your name", "ref": "r1", "type": "short_text"},
                            {"id": "f2", "title": "Mobile", "ref": "r2", "type": "phone_number"},
                            {"id": "f3", "title": "Which crop?", "ref": "r3"},
                            {"id": "f4", "title": "May we call you?", "ref": "r4"},
                            {"id": "f5", "title": "Tools", "ref": "r5"},
                        ]
                    },
                    "answers": [
                        {"type": "text", "text": "Ravi", "field": {"id": "f1", "ref": "r1"}},
                        {
                            "type": "phone_number",
                            "phone_number": "+919876543210",
                            "field": {"id": "f2"},
                        },
                        {"type": "choice", "choice": {"label": "Paddy"}, "field": {"id": "f3"}},
                        {"type": "boolean", "boolean": True, "field": {"id": "f4"}},
                        {
                            "type": "choices",
                            "choices": {"labels": ["Tractor", "Sprayer"]},
                            "field": {"id": "f5"},
                        },
                    ],
                    "hidden": {"village": "Kothur"},
                },
            }
        ).encode(),
        JSON,
    )
    assert entry is not None
    assert entry.fields == {
        "Your name": "Ravi",
        "Mobile": "+919876543210",
        "Which crop?": "Paddy",
        "May we call you?": "yes",
        "Tools": "Tractor, Sprayer",
        "village": "Kothur",
    }
    assert entry.key == "typeform:tok123"
    assert entry.sent_at == datetime(2027, 1, 1, 5, 30, tzinfo=UTC)


async def test_tally_choices_are_read_as_words_and_a_tick_list_once() -> None:
    entry = await read(
        json.dumps(
            {
                "eventId": "e1",
                "eventType": "FORM_RESPONSE",
                "createdAt": "2027-01-01T05:30:00.000Z",
                "data": {
                    "responseId": "resp1",
                    "fields": [
                        {
                            "key": "q_phone",
                            "label": "Phone number",
                            "type": "INPUT_PHONE_NUMBER",
                            "value": "+919876543210",
                        },
                        {
                            "key": "q_crop",
                            "label": "Crop",
                            "type": "MULTIPLE_CHOICE",
                            "value": ["o1"],
                            "options": [{"id": "o1", "text": "Cotton"}, {"id": "o2", "text": "X"}],
                        },
                        {
                            "key": "q_call",
                            "label": "May we call you?",
                            "type": "CHECKBOXES",
                            "value": ["y"],
                            "options": [{"id": "y", "text": "Yes"}],
                        },
                        {
                            "key": "q_call_y",
                            "label": "May we call you? (Yes)",
                            "type": "CHECKBOXES",
                            "value": True,
                        },
                    ],
                },
            }
        ).encode(),
        JSON,
    )
    assert entry is not None and entry.key == "tally:resp1"
    assert entry.fields == {
        "Phone number": "+919876543210",
        "Crop": "Cotton",
        "May we call you?": "Yes",
    }


@pytest.mark.parametrize(
    "body",
    [
        {"your-name": "Ravi", "tel-472": "9876543210", "_wpcf7": "12", "g-recaptcha-response": "x"},
        {"data": {"your-name": "Ravi", "tel-472": "9876543210"}},
        {"fields": {"a": {"title": "your-name", "value": "Ravi"}, "tel-472": "9876543210"}},
        {
            "answers": [
                {"label": "your-name", "value": "Ravi"},
                {"label": "tel-472", "value": "9876543210"},
            ]
        },
        {"your-name": "Ravi", "tel-472": 9876543210},
        {"your-name": "Ravi", "tel-472": 9876543210.0},
        [{"your-name": "Ravi", "tel-472": "9876543210"}],
    ],
)
async def test_any_other_shape_is_read_as_the_fields_it_holds(body: object) -> None:
    assert await _fields(body) == {"your-name": "Ravi", "tel-472": "9876543210"}


async def test_an_ordinary_form_post_and_a_multipart_one() -> None:
    posted = await read(
        b"fields%5Bname%5D%5Btitle%5D=Name&fields%5Bname%5D%5Bvalue%5D=Ravi&phone=98765+43210",
        "application/x-www-form-urlencoded; charset=utf-8",
    )
    assert posted is not None and posted.fields == {"phone": "98765 43210", "Name": "Ravi"}
    body = (
        b'--b\r\nContent-Disposition: form-data; name="phone"\r\n\r\n9876543210\r\n'
        b'--b\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\n'
        b"Content-Type: image/jpeg\r\n\r\n\xff\xd8\xff\r\n--b--\r\n"
    )
    parts = await read(body, "multipart/form-data; boundary=b")
    assert parts is not None and parts.fields == {"phone": "9876543210"}, "a file is no answer"


@pytest.mark.parametrize(
    ("raw", "kind"),
    [
        (b"not json", JSON),
        (b'"text"', JSON),
        (b"[]", JSON),
        (b"\xff\xfe", "application/x-www-form-urlencoded"),
        (b"no boundary here", "multipart/form-data; boundary=b"),
        (b"x", "multipart/form-data"),
        (b"[" * 100_000, JSON),
    ],
)
async def test_what_cannot_be_read_is_no_entry_and_no_error(raw: bytes, kind: str) -> None:
    entry = await read(raw, kind)
    assert entry is None or entry.fields == {}


async def test_an_entry_is_bounded() -> None:
    fields = await _fields({f"q{n}": "x" * 1000 for n in range(200)})
    assert len(fields) == form_entries.MAX_FIELDS
    assert {len(v) for v in fields.values()} == {form_entries.MAX_ANSWER}


@pytest.mark.parametrize(
    ("names", "answers", "expected"),
    [
        (
            ["Mobile number", "Your name", "Can we call you?", "Village"],
            {},
            {"phone": "Mobile number", "name": "Your name", "consent_field": "Can we call you?"},
        ),
        (
            ["tel-472", "text-1", "first-name", "last-name"],
            {"tel-472": "9876543210"},
            {"phone": "tel-472", "first_name": "first-name", "last_name": "last-name"},
        ),
        # The answer says more than the name of the field.
        (["Number", "Name"], {"Number": "98765 43210"}, {"phone": "Number", "name": "Name"}),
        # The person's own, not another's beside it.
        (
            ["Alternate phone", "Phone", "Company name", "Name"],
            {"Alternate phone": "9876543211", "Phone": "9876543210"},
            {"phone": "Phone", "name": "Name"},
        ),
        (["ఫోన్", "పేరు"], {"ఫోన్": "9876543210"}, {"phone": "ఫోన్", "name": "పేరు"}),
        (["Village", "Crop"], {"Village": "Kothur"}, {}),
    ],
)
def test_which_field_is_what(
    names: list[str], answers: dict[str, str], expected: dict[str, str]
) -> None:
    assert suggest(names, answers) == expected


@pytest.mark.parametrize(
    ("answer", "yes"),
    [
        ("Yes", True),
        ("yes, please call", True),
        ("I agree", True),
        ("I agree to be called", True),
        ("on", True),
        (True, True),
        ("true", True),
        ("అవును", True),
        ("हाँ", True),
        ("No", False),
        ("Yes, but do not call", False),
        ("yes don\u2019t", False),
        ("I disagree", False),
        ("Yesterday", False),
        ("maybe", False),
        ("", False),
        (None, False),
        (False, False),
    ],
)
def test_only_a_clear_yes_lets_us_call(answer: object, yes: bool) -> None:
    assert says_yes(answer) is yes


def test_every_other_field_is_a_detail_and_none_passes_for_one_of_ours() -> None:
    mapping = with_details(
        {"phone": "tel-472", "consent_field": "ok"}, ["tel-472", "ok", "Village", "phone", "Name"]
    )
    assert mapping == {"phone": "tel-472", "consent_field": "ok", "Village": "Village"}


def test_details_are_as_many_as_one_person_may_carry_answered_ones_first() -> None:
    told = details_of({"phone": "x", "blank": "", **{f"d{n}": str(n) for n in range(20)}})
    assert len(told) == form_entries.MAX_DETAILS and "phone" not in told and "blank" not in told
    assert details_of({"blank": ""}) == {"blank": ""}, "an answer taken back goes"
