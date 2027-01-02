"""What a campaign's goal already settles of the details its calls note: the place or the size it
is about, so asking every person for it again gets nothing.

Read by code and only where the goal plainly says it: under a name of its own ("Location: Green
Park"), or, for a size, as the one number of the detail's own unit ("our 3 BHK villas", with the
detail's choices 1BHK to 5BHK). A goal that leaves it open, names two, or asks to find it out
settles nothing. The unit is read from the detail's choices, so it works in any language and any
trade; the names looked for are `call_words.json`'s.
"""

from __future__ import annotations

import re
from typing import Final

from whyb_shared.call_words import LivePattern, say
from whyb_shared.extraction import ExtractionField

_PLACE_DETAIL: Final = LivePattern(lambda: say("settled_details._PLACE_DETAIL"), re.IGNORECASE)
_SIZE_DETAIL: Final = LivePattern(lambda: say("settled_details._SIZE_DETAIL"), re.IGNORECASE)
#: A place or a size of the person's own, which no goal can say for them.
_THEIR_OWN: Final = LivePattern(lambda: say("settled_details._THEIR_OWN"), re.IGNORECASE)
#: The goal leaves it open or asks for it, in the sentence that names it.
_LEFT_OPEN: Final = LivePattern(lambda: say("settled_details._LEFT_OPEN"), re.IGNORECASE)


def _stated_under(names: str) -> re.Pattern[str]:
    """The words after one of `names` and a colon, a dash or an equals sign."""
    return re.compile(
        rf"(?:^|[.;,\u2022*|(-])\s*(?P<name>{names})\s*(?:[:=]|\s[-\u2013\u2014]\s)\s*(?P<value>[^\n.;|)]+)",
        re.IGNORECASE | re.MULTILINE,
    )


_PLACE_STATED: Final = LivePattern(
    lambda: _stated_under(say("settled_details._PLACE_DETAIL")).pattern, re.I | re.M
)
_SIZE_STATED: Final = LivePattern(
    lambda: _stated_under(say("settled_details._SIZE_DETAIL")).pattern, re.I | re.M
)
#: Two values given for one detail ("Green Park or Lake View", "2 and 3 BHK").
_TWO_VALUES: Final = LivePattern(
    lambda: rf"/|&|\+|(?<!\w)(?:{say('settled_details._JOINS')})(?!\w)", re.IGNORECASE
)
#: A longer value is a sentence about the place, not its name.
_VALUE_MAX: Final = 60
_SENTENCE_END: Final = re.compile(r"(?<=[.?!\u0964])\s+|\n+")
_NUMBER: Final = r"\d+(?:\.\d+)?"
_COUNTED_CHOICE: Final = re.compile(rf"^\s*(?P<number>{_NUMBER})\s*-?\s*(?P<unit>[^\W\d_].*?)\s*$")


def _under_its_name(pattern: LivePattern, label: str, goal: str) -> str | None:
    """The one value the goal gives under a name the detail's own label holds; None for none, two
    or an open one."""
    values = {
        " ".join(m.group("value").split()).strip(" ,-")
        for m in pattern.finditer(goal)
        if m.group("name").casefold() in label.casefold()
    }
    if len(values) != 1:
        return None
    (value,) = values
    if not value or len(value) > _VALUE_MAX or "?" in value:
        return None
    return None if _LEFT_OPEN.search(value) or _TWO_VALUES.search(value) else value


def _only_size(field: ExtractionField, goal: str) -> str | None:
    """The one of the field's numbered choices the goal names, by every number it gives the
    choices' own unit. An open-ended choice ("5BHK+") is a range and is never the one."""
    counted = [
        m for c in field.enum_values or [] if "+" not in c and (m := _COUNTED_CHOICE.match(c))
    ]
    units = {" ".join(m.group("unit").casefold().split()) for m in counted}
    if len(units) != 1:
        return None
    (unit,) = units
    run = rf"{_NUMBER}(?:(?:\s*(?:[/,&+\u2013-]|{say('settled_details._JOINS')})\s*)+{_NUMBER})*"
    named = re.compile(rf"(?<![\w.])(?P<run>{run})\s*-?\s*{re.escape(unit)}(?!\w)", re.IGNORECASE)
    numbers: set[str] = set()
    for sentence in _SENTENCE_END.split(goal):
        found = [n for m in named.finditer(sentence) for n in re.findall(_NUMBER, m.group("run"))]
        if found and _LEFT_OPEN.search(sentence):
            return None
        numbers.update(found)
    if len(numbers) != 1:
        return None
    (number,) = numbers
    return next(
        (f"{number} {m.group('unit')}" for m in counted if m.group("number") == number), None
    )


def settled_by_goal(field: ExtractionField, goal: str) -> str | None:
    """What the goal says for this detail, in the goal's own words; None when it says nothing
    certain, and for every detail that is not about a place or a size."""
    if not goal.strip() or _THEIR_OWN.search(field.label):
        return None
    if _SIZE_DETAIL.search(field.label):
        return _under_its_name(_SIZE_STATED, field.label, goal) or _only_size(field, goal)
    if _PLACE_DETAIL.search(field.label):
        return _under_its_name(_PLACE_STATED, field.label, goal)
    return None


__all__ = ["settled_by_goal"]
