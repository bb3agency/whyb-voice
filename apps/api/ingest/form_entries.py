"""One filled-in form, as field names and answers, whatever tool sent it (D-1416).

WHAT COMES IN. JSON, an ordinary form post or a multipart one; a file in it is dropped. Three shapes
are unwrapped, each from its maker's own page (read 1 Jan 2027), and everything else is read as the
fields it holds, one level of nesting flattened:

* Typeform: `form_response.answers[]`, each with its `field.ref` or `.id` and one value named by its
  `type`; the question is the title in `form_response.definition.fields[]`. `form_response.token` is
  the response's id and `submitted_at` its time (typeform.com/developers/webhooks/example-payload).
* Tally: `data.fields[]` of `{key, label, type, value, options}`, a choice being the ids of its
  options, and each option of a tick list coming again as a field of its own;
  `data.responseId` is the id and `createdAt` the time (tally.so/help/webhooks).
* Elementor and others post `fields[name][value]`, or the labels themselves.

WHICH FIELD IS WHAT is suggested from the names and from the answers (`suggest`), and the owner can
change it. Every other field is a detail the script may use, under the form's own name for it.

MAY WE CALL? decides only as a clear yes (`says_yes`); anything else, a blank one too, is a no.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache
from importlib import resources
from typing import Any, Final
from urllib.parse import parse_qsl

from python_multipart.exceptions import MultipartParseError
from starlette.datastructures import Headers
from starlette.formparsers import MultiPartException, MultiPartParser

from apps.api.core.storable import storable

#: Fields read of one entry, and how long a field's name and its answer may be: what one person's
#: details on a campaign may be (`campaigns/routes.MAX_CONTACT_CUSTOM_*`), with room to choose from.
MAX_FIELDS: Final = 50
MAX_NAME: Final = 128
MAX_ANSWER: Final = 200
MAX_DETAILS: Final = 10

#: Our names an entry's fields are read under; a detail may not take one.
OURS: Final = frozenset(
    {
        "phone",
        "phone_number",
        "name",
        "full_name",
        "first_name",
        "last_name",
        "consent_field",
        "submitted_at",
        "do_not_call",
        "enquiry_id",
        "enquiry_type",
        "enquiry_at",
    }
)


@dataclass(frozen=True, slots=True)
class Entry:
    fields: dict[str, str]
    #: The tool's own id for it: what a second sending of the same entry is known by.
    key: str | None = None
    sent_at: datetime | None = None


@cache
def _words() -> dict[str, list[str]]:
    raw = resources.files(__package__).joinpath("form_words.json").read_text(encoding="utf-8")
    loaded: dict[str, Any] = json.loads(raw)
    return {key: value for key, value in loaded.items() if isinstance(value, list)}


def _plain(text: str) -> str:
    return " ".join(re.sub(r"[\s_\-:.,?!*()\[\]/]+", " ", text.casefold()).split())


def _has(text: str, words: Iterable[str]) -> bool:
    padded = f" {text} "
    return any(f" {_plain(word)} " in padded for word in words)


def says_yes(answer: object) -> bool:
    """A clear yes to "May we call you?". "Yes, please call" is one and "Yes, but do not call" is
    not; what is neither is a no, because a call nobody agreed to cannot be taken back."""
    if isinstance(answer, bool):
        return answer
    said = _plain(str(answer if answer is not None else "").replace("\u2019", "'"))
    words = _words()
    if not said or _has(said, words["no"]) or "n't" in said:
        return False
    if said in {_plain(word) for word in words["yes"]}:
        return True
    return any(said.startswith(f"{_plain(word)} ") for word in words["yes"] if len(word) > 1)


# --- reading the body -----------------------------------------------------------------------


async def _multipart(raw: bytes, content_type: str) -> dict[str, str]:
    async def once() -> Any:
        yield raw

    parser = MultiPartParser(
        Headers({"content-type": content_type}),
        once(),
        max_files=MAX_FIELDS,
        max_fields=MAX_FIELDS * 4,
    )
    form = await parser.parse()
    try:
        return {key: value for key, value in form.multi_items() if isinstance(value, str)}
    finally:
        await form.close()


async def read(raw: bytes, content_type: str) -> Entry | None:
    """The entry in this body, or None when there is none we can read."""
    kind = content_type.split(";")[0].strip().lower()
    try:
        if kind == "multipart/form-data":
            body: Any = await _multipart(raw, content_type)
        elif kind == "application/x-www-form-urlencoded":
            sent = raw.decode("utf-8")
            body = dict(parse_qsl(sent, keep_blank_values=True, max_num_fields=MAX_FIELDS * 4))
        else:
            body = json.loads(raw)
    except (ValueError, RecursionError, KeyError, MultiPartException, MultipartParseError):
        return None
    body = storable(body)
    if isinstance(body, list) and body:
        body = body[0]
    if not isinstance(body, dict):
        return None
    return _typeform(body) or _tally(body) or _any_other(body)


def _typeform(body: Mapping[str, Any]) -> Entry | None:
    response = body.get("form_response")
    if not isinstance(response, dict) or not isinstance(response.get("answers"), list):
        return None
    definition = response.get("definition")
    asked = definition.get("fields") if isinstance(definition, dict) else None
    titles = {
        str(f.get("id")): str(f.get("title") or f.get("ref") or f.get("id"))
        for f in (asked if isinstance(asked, list) else [])
        if isinstance(f, dict)
    }
    found: list[tuple[str, Any]] = []
    for answer in response["answers"]:
        field = answer.get("field") if isinstance(answer, dict) else None
        if not isinstance(field, dict):
            continue
        value = answer.get(str(answer.get("type")))
        if isinstance(value, dict):
            value = value.get("label") or value.get("labels") or value.get("text")
        elif isinstance(value, list):
            value = [v.get("label") if isinstance(v, dict) else v for v in value]
        name = titles.get(str(field.get("id"))) or str(field.get("ref") or field.get("id"))
        found.append((name, value))
    hidden = response.get("hidden")
    if isinstance(hidden, dict):
        found.extend(hidden.items())
    sent_at = _instant(response.get("submitted_at"))
    return Entry(_tidy(found), _key("typeform", response.get("token")), sent_at)


def _tally(body: Mapping[str, Any]) -> Entry | None:
    data = body.get("data")
    fields = data.get("fields") if isinstance(data, dict) else None
    if not isinstance(data, dict) or not isinstance(fields, list):
        return None
    found: list[tuple[str, Any]] = []
    asked = {str(f.get("key")) for f in fields if isinstance(f, dict)}
    for field in fields:
        if not isinstance(field, dict):
            continue
        key = str(field.get("key") or "")
        # Each option of a tick list again, as a yes or no of its own: `question_x_option`.
        if isinstance(field.get("value"), bool) and any(
            other != key and key.startswith(f"{other}_") for other in asked
        ):
            continue
        value = field.get("value")
        options = field.get("options")
        if isinstance(value, list) and isinstance(options, list):
            says = {str(o.get("id")): o.get("text") for o in options if isinstance(o, dict)}
            value = [says.get(str(one), one) for one in value]
        found.append((str(field.get("label") or key), value))
    return Entry(
        _tidy(found),
        _key("tally", data.get("responseId") or body.get("eventId")),
        _instant(data.get("createdAt") or body.get("createdAt")),
    )


#: `fields[name][value]`, as some WordPress form builders post.
_BRACKETED: Final = re.compile(r"^(?:form_)?fields\[([^\]]+)\](?:\[(\w+)\])?$")


def _any_other(body: Mapping[str, Any]) -> Entry:
    found: list[tuple[str, Any]] = []
    titles: dict[str, str] = {}
    bracketed: dict[str, Any] = {}
    for name, value in body.items():
        match = _BRACKETED.match(str(name))
        if match is not None:
            part = match.group(2)
            if part == "title":
                titles[match.group(1)] = str(value)
            elif part in (None, "value"):
                bracketed[match.group(1)] = value
        elif isinstance(value, dict):
            inside = value.get("value")
            if inside is not None and not isinstance(inside, dict):
                found.append((str(value.get("title") or value.get("label") or name), inside))
            else:
                for key, one in value.items():
                    if isinstance(one, dict):
                        found.append(
                            (str(one.get("title") or one.get("label") or key), one.get("value"))
                        )
                    else:
                        found.append((str(key), one))
        elif (
            isinstance(value, list)
            and value
            and all(isinstance(one, dict) and "value" in one for one in value)
        ):
            found.extend(
                (str(one.get("label") or one.get("name") or one.get("title") or name), one["value"])
                for one in value
            )
        else:
            found.append((str(name), value))
    found.extend((titles.get(key) or key, value) for key, value in bracketed.items())
    return Entry(_tidy(found))


def _key(tool: str, raw: object) -> str | None:
    return f"{tool}:{raw}"[:200] if isinstance(raw, str) and raw.strip() else None


def _instant(raw: object) -> datetime | None:
    if not isinstance(raw, str):
        return None
    try:
        at = datetime.fromisoformat(raw.strip())
    except ValueError:
        return None
    return at.astimezone(UTC) if at.tzinfo is not None else None


def _said(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, list):
        return ", ".join(filter(None, (_said(one) for one in value)))
    if isinstance(value, dict):
        return ""
    # A number typed as one: `9876543210.0` is no phone number.
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return " ".join(str(value).split())


def tidy(fields: Mapping[str, Any]) -> dict[str, str]:
    return _tidy(fields.items())


def _tidy(found: Iterable[tuple[str, Any]]) -> dict[str, str]:
    """Field name to answer, in the form's order: bounded, and without what only the tool reads."""
    machine = {_plain(word) for word in _words()["not_details"]}
    kept: dict[str, str] = {}
    for raw_name, value in found:
        name = " ".join(str(raw_name).split())[:MAX_NAME].strip()
        if not name or name.startswith("_") or _plain(name) in machine:
            continue
        if name in kept or len(kept) < MAX_FIELDS:
            kept[name] = _said(value)[:MAX_ANSWER]
    return kept


def as_json(mapping: Mapping[str, str]) -> str:
    return json.dumps(dict(mapping))


# --- which field is what --------------------------------------------------------------------


def suggest(names: Iterable[str], answers: Mapping[str, str] | None = None) -> dict[str, str]:
    """Our mapping for these fields (`phone`, `name` or `first_name` and `last_name`,
    `consent_field`), as far as they can be told apart. An answer that is a phone number says more
    than a field's name; of several, the one whose name sounds like the person's own."""
    # Imported here: `ingest.service` reads this module's `says_yes`.
    from apps.api.ingest.service import normalize_phone

    words, listed = _words(), list(names)
    plain = {name: _plain(name) for name in listed}
    numbers = [n for n in listed if answers and normalize_phone(answers.get(n, "")) is not None]
    sounds = [n for n in listed if _has(plain[n], words["phone"])]
    own = [n for n in sounds if not _has(plain[n], words["not_the_phone"])]
    found: dict[str, str] = {}
    phone = next(
        (n for pool in ([x for x in own if x in numbers], numbers, own, sounds) for n in pool), None
    )
    if phone is not None:
        found["phone"] = phone
    left = [n for n in listed if n != phone]
    consent = next((n for n in left if _has(plain[n], words["consent"])), None)
    left = [n for n in left if n != consent and not _has(plain[n], words["not_the_name"])]
    whole = next((n for n in left if plain[n] in map(_plain, words["full_name"])), None) or next(
        (
            n
            for n in left
            if _has(plain[n], words["full_name"])
            and not _has(plain[n], (*words["first_name"], *words["last_name"]))
        ),
        None,
    )
    first = next((n for n in left if _has(plain[n], words["first_name"])), None)
    last = next((n for n in left if _has(plain[n], words["last_name"])), None)
    if whole is not None:
        found["name"] = whole
    elif first is not None:
        found["first_name"] = first
    if last is not None:
        found["last_name"] = last
    if consent is not None:
        found["consent_field"] = consent
    return found


def with_details(mapping: Mapping[str, str], names: Iterable[str]) -> dict[str, str]:
    """`mapping` and every field it does not name, each under its own name: the details the agent
    knows. A field that has the name of one of ours is left out rather than read as that."""
    taken = set(mapping.values())
    return {
        **mapping,
        **{n: n for n in names if n not in taken and _plain(n).replace(" ", "_") not in OURS},
    }


def details_of(mapped: Mapping[str, Any]) -> dict[str, str]:
    """What the script may use of an entry already read by our mapping: answered details first,
    blank ones after them so that an answer taken back goes, as many as one person may carry."""
    told = {
        str(key)[:MAX_NAME]: _said(value)[:MAX_ANSWER]
        for key, value in mapped.items()
        if key not in OURS and not isinstance(value, dict)
    }
    answered = {key: value for key, value in told.items() if value}
    blank = {key: value for key, value in told.items() if not value}
    return dict(list((answered | blank).items())[:MAX_DETAILS])


__all__ = [
    "MAX_ANSWER",
    "MAX_DETAILS",
    "MAX_FIELDS",
    "MAX_NAME",
    "OURS",
    "Entry",
    "as_json",
    "details_of",
    "read",
    "says_yes",
    "suggest",
    "tidy",
    "with_details",
]
