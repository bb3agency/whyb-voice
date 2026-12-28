"""One row of a raw list, judged: who it is, what the agent is told, what is wrong (D-1313).

A pure function of the row's cells, what each column is, and what its owner corrected, so
choosing another column or fixing a number only runs it again. What depends on the rest of the
list or on the account (the same number twice, already on this campaign, asked not to be called)
is not here: it is asked of the database each time (`lists._VIEW`), because it changes under a
list that has not.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final, Literal

from apps.api.campaigns.list_numbers import PhoneProblem, read_phone
from apps.api.crm.import_columns import ColumnRole

NAME_MAX_CHARS: Final = 120
DETAIL_MAX_CHARS: Final = 200

RowProblem = PhoneProblem | Literal["name_long", "detail_long"]
#: What no edit of the row can mend: the person is left out, and the reason is shown.
NOT_CALLABLE: Final[frozenset[str]] = frozenset({"none", "foreign"})


@dataclass(frozen=True, slots=True)
class Person:
    phone_e164: str | None
    name: str | None
    details: dict[str, str] = field(default_factory=dict)
    problem: RowProblem | None = None
    may_be: tuple[str, ...] = ()
    #: The phone as the file has it.
    written: str = ""


def tidy_name(raw: str) -> str:
    """A name as it is said: one space between words, and a name typed in capitals in the usual
    case, because a voice reads capitals out as letters."""
    name = " ".join(raw.split()).strip(" ,;:-./")
    return name.title() if name.isascii() and name.isupper() and len(name) > 3 else name


def judge(
    cells: Sequence[str],
    columns: Sequence[str],
    roles: Sequence[ColumnRole],
    *,
    spare_phones: Sequence[int] = (),
    fixes: Mapping[str, Any] | None = None,
    landline_ok: bool = False,
) -> Person:
    fixed = fixes or {}
    at = {role: roles.index(role) for role in ("phone", "name") if role in roles}
    written = cells[at["phone"]] if "phone" in at else ""
    phone = read_phone(written)
    if phone.e164 is None and phone.problem in ("none", "short", "landline"):
        for index in spare_phones:
            other = read_phone(cells[index])
            if other.e164 is not None:
                phone, written = other, cells[index]
                break
    if "phone" in fixed:
        phone = read_phone(str(fixed["phone"]))
    e164, problem = phone.e164, phone.problem
    if problem == "landline" and landline_ok:
        e164, problem = phone.may_be[0], None
    name = str(fixed.get("name", tidy_name(cells[at["name"]]) if "name" in at else "")).strip()
    told: dict[str, str] = {
        column: cells[index]
        for index, column in enumerate(columns)
        if roles[index] == "detail" and cells[index]
    }
    for column, value in dict(fixed.get("details") or {}).items():
        told[str(column)] = str(value).strip()
    details = {column: value for column, value in told.items() if value}
    found: RowProblem | None = problem
    if found is None and len(name) > NAME_MAX_CHARS:
        found = "name_long"
    if found is None and any(len(value) > DETAIL_MAX_CHARS for value in details.values()):
        found = "detail_long"
    return Person(
        phone_e164=e164 if found is None else None,
        name=name or None,
        details=details,
        problem=found,
        may_be=phone.may_be,
        written=written,
    )


__all__ = [
    "DETAIL_MAX_CHARS",
    "NAME_MAX_CHARS",
    "NOT_CALLABLE",
    "Person",
    "RowProblem",
    "judge",
    "tidy_name",
]
