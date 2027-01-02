"""What Pip's repairs after a save changed, for the note beside the script (founder, 2 Jan 2027:
a line changed by itself must be seen where the script is read, with one press to take it back).

Read from the saved versions, so it says only what was really saved: the script before the newest
run of repairs, against the script now. It is gone with the next save, a put-back or a rewrite,
because each is a newer version of somebody else's.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from typing import Any, Final
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript

from apps.api.agents import script_checks, script_gate
from apps.api.campaigns import script_history
from apps.api.campaigns.script_history import MendedLineOut, ScriptMendedOut

#: Parts of a script that are no words of it: names other parts are found by, and records the
#: platform keeps beside a line.
_NOT_WORDS: Final = frozenset(
    {
        "id",
        "mode",
        "target",
        "otherwise",
        "adherence",
        "schema_version",
        "end_positions",
        "step_outcomes",
        "opening_notices",
        "outbound_opening_notices",
    }
)


def _texts(part: Any, path: tuple[str, ...] = ()) -> Iterator[tuple[tuple[str, ...], str]]:
    """Every text of a stored script with where it is; a step by its id, so that one moved is
    still itself."""
    if isinstance(part, str):
        if part.strip():
            yield path, " ".join(part.split())
    elif isinstance(part, Mapping):
        for key, value in part.items():
            if key not in _NOT_WORDS:
                yield from _texts(value, (*path, str(key)))
    elif isinstance(part, list):
        for i, value in enumerate(part):
            named = path == ("stages",) and isinstance(value, Mapping)
            yield from _texts(value, (*path, str(value["id"]) if named else str(i)))


def changed(
    was: Mapping[str, Any], now: Mapping[str, Any]
) -> list[tuple[tuple[str, ...], str, str]]:
    """`(where, was, now)` for each text that differs, in the order of the script."""
    before, after = dict(_texts(was)), dict(_texts(now))
    places = [*after, *(place for place in before if place not in after)]
    return [
        (place, before.get(place, ""), after.get(place, ""))
        for place in places
        if before.get(place, "") != after.get(place, "")
    ]


async def mended(
    session: AsyncSession, kind: script_history.HolderKind, holder_id: UUID
) -> ScriptMendedOut | None:
    """What the newest repairs changed, or None when the newest script is not one of theirs."""
    rows = await script_history.saved_scripts(session, kind, holder_id)
    repairs = []
    for at, row in enumerate(rows):
        if row.author == "pip_repair":
            repairs.append(at)
        elif row.author not in script_history.BESIDE_THE_FLOW:
            break
    if not repairs or repairs[-1] + 1 >= len(rows):
        return None
    before = rows[repairs[-1] + 1]
    found = changed(before.script, rows[0].script)
    if not found:
        return None
    why = await _faults(session, kind, holder_id, before.script)
    names = {
        str(stage.get("id")): str(stage.get("name") or "")
        for script in (before.script, rows[0].script)
        for stage in script.get("stages") or ()
    }
    return ScriptMendedOut(
        at=rows[repairs[0]].created_at,
        before_version_id=before.id,
        lines=[
            MendedLineOut(
                step=names.get(place[1]) or None if place[0] == "stages" else None,
                part=place[0],
                was=was,
                now=now,
                why=why.get(was, ""),
            )
            for place, was, now in found
        ],
    )


async def _faults(
    session: AsyncSession, kind: script_history.HolderKind, holder_id: UUID, script: Any
) -> dict[str, str]:
    """`{line: what was wrong with it}` of the script before the repair."""
    try:
        before = CallScript.model_validate(script)
    except ValidationError:
        return {}
    found = script_checks.run(before, await script_gate.lint_context_of(session, kind, holder_id))
    return {" ".join(f.line.split()): f.problem for f in reversed(found) if f.line}


__all__ = ["changed", "mended"]
