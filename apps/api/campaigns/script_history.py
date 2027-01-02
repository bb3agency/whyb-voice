"""Every saved version of a campaign's or inbound line's script (D-1039).

Each write of a holder's script records a row in `script_versions` in the same transaction:
the script, who wrote it (`Author`), a short reason and when. "Put back the flow from before
Pip" restores the newest version the owner made (`owner_made`), not the script as it stood
before the last write: the automatic passes (script repair, step outcomes, the notice weave)
each save a small edit, and a single switch-back copy taken before each of them held a script
almost identical to the one on screen, so putting it back changed nothing visible.

A restore is saved through the holder's own Save with author `restored`, so it is a version
too and can be undone from the list. It inherits `owner_made` from the version it brings back,
which keeps "put back" pointing at the owner's own script after a restore.

The history is bounded at `KEEP` rows per holder. Two are never pruned: the newest owner-made row,
so a long run of automatic edits cannot push the owner's script out of reach, and the one that went
live last, which calls go on saying while the newer ones are refused (`agents/script_on_calls`).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Final, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict
from sqlalchemy import Row, text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript
from whyb_shared.calling_window import clock_words, day_words

from apps.api.billing.plans import IST
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7

HolderKind = Literal["campaign", "line"]

#: The 409 code a script save from a stale editor gets, as the agent script builder answers it.
SCRIPT_CHANGED_ELSEWHERE: Final = "script_changed_elsewhere"
Author = Literal[
    "owner",
    "pip_draft",
    "pip_repair",
    "pip_outcomes",
    "pip_notices",
    "system",
    "restored",
    "copied",
    "earlier",
]
#: Rows kept per holder, beside the two that are never pruned.
KEEP: Final = 30
#: When what a holder `:h` says on calls went live; NULL for one that is on none.
_WENT_LIVE_AT: Final[dict[HolderKind, str]] = {
    "line": "SELECT published_at FROM inbound_lines WHERE id = :h",
    "campaign": "SELECT engine_agent_at FROM campaigns WHERE id = :h",
}
REASON_MAX: Final = 200

_REASONS: Final[dict[Author, str]] = {
    "owner": "You saved the script.",
    "pip_draft": "You kept a script Pip wrote.",
    "pip_repair": "Pip repaired lines the script checks found.",
    "pip_outcomes": "Pip wrote the outcome of steps that had none.",
    "pip_notices": "Pip added the notices to the opening line.",
    "system": "Updated to match the agent.",
    "restored": "You put back an earlier version.",
    "copied": "Copied from another campaign.",
    "earlier": "The script as it was when versions began.",
}


#: The rules a whole-script rewrite by Pip is written under (founder, 25 Nov 2026: once the
#: fixed writer ships, every script Pip wrote and the owner has not edited since is rewritten
#: under the new rules). A later change of the rules names a new value, which makes the
#: scripts Pip still owns eligible again.
REWRITE_RULES: Final = "2026-11-25"
#: What the version a rewrite saves says, as a `pip_draft`: Pip wrote the script.
REWRITE_REASON: Final = "Pip rewrote its script under the script rules of 25 Nov 2026."
#: What the version the first run saves says: nobody kept it, Pip wrote it as the account
#: was set up (`workers/campaign_script._save_if_asked`).
FIRST_RUN_REASON: Final = "Pip wrote this script as your account was set up."
#: The versions an owner's action made: their save, a version they put back, a script they
#: copied in. Any of them after Pip's last whole script means the script is the owner's.
_OWNER_ACTIONS: Final = ("owner", "restored", "copied")


#: The key in `script_heal_fixed` that records when what the work is for was changed under a script
#: already written (`TASK_CHANGED_SQL`, read by `workers/script_context`).
TASK_CHANGED_KEY: Final = "task_changed"
#: Assigned beside `main_task = :task` in the one statement that saves it.
TASK_CHANGED_SQL: Final = (
    "script_heal_fixed = CASE WHEN script IS NULL OR main_task IS NOT DISTINCT FROM :task "
    "THEN script_heal_fixed ELSE script_heal_fixed || "
    "jsonb_build_object('task_changed', clock_timestamp()) END"
)


async def owner_kept(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> bool:
    """Whether the owner has kept the holder's script: the newest version that is a whole script
    is not one Pip saved with nobody reading it (the first run's, a rewrite). A script with no
    history is the owner's, as `pip_owns` takes it."""
    column = _holder_column(kind)
    reason = (
        await session.execute(
            text(
                f"SELECT reason FROM script_versions WHERE {column} = :h "
                "AND author = ANY(:whole) ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"h": holder_id, "whole": [*_OWNER_ACTIONS, "pip_draft"]},
        )
    ).scalar()
    return reason not in (FIRST_RUN_REASON, REWRITE_REASON)


async def pip_owns(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> bool:
    """Whether the holder's script is still the one Pip wrote: a `pip_draft` version is on
    file and nothing the owner did comes after the newest one (`owner_made`, or an owner's
    action in `_OWNER_ACTIONS`). Pip's own automatic passes after it (`pip_repair`,
    `pip_outcomes`, `pip_notices`) and a sync to the agent (`system`) keep it Pip's.

    A script older than the history has only an `earlier` row, which says nothing about who
    wrote it, so it is never Pip's here: rewriting an owner's script unasked is the costly
    mistake, and such a script still gets the automatic line repairs (`agents/script_heal`)."""
    column = _holder_column(kind)
    return bool(
        (
            await session.execute(
                text(
                    f"WITH last AS (SELECT created_at, id FROM script_versions "
                    f"WHERE {column} = :h AND author = 'pip_draft' "
                    "ORDER BY created_at DESC, id DESC LIMIT 1) "
                    "SELECT EXISTS (SELECT 1 FROM last) AND NOT EXISTS ("
                    f"SELECT 1 FROM script_versions v, last WHERE v.{column} = :h "
                    "AND (v.created_at, v.id) > (last.created_at, last.id) "
                    "AND (v.owner_made OR v.author = ANY(:owner)))"
                ),
                {"h": holder_id, "owner": list(_OWNER_ACTIONS)},
            )
        ).scalar()
    )


#: Who wrote the new words of a version: a person, or nobody knows, which is taken for a person's
#: since rewriting an owner's words unasked is the costly mistake.
_BY_PEOPLE: Final = ("owner", "copied", "earlier")


def words_of(script: Any) -> frozenset[str]:
    """Every text a stored script holds, its spaces made one."""
    if isinstance(script, str):
        said = " ".join(script.split())
        return frozenset({said} if said else ())
    if isinstance(script, dict):
        script = list(script.values())
    if isinstance(script, list):
        return frozenset().union(*(words_of(part) for part in script))
    return frozenset()


async def typed_by_people(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> frozenset[str]:
    """The texts of the holder's scripts that came in with a person's save, which no pass of
    Pip's rewrites by itself (founder, 2 Jan 2027: an approved budget line was replaced by three
    of Pip's a minute after it was saved).

    Read from the versions, oldest first: a text belongs to whoever saved the first version that
    holds it, so a line of Pip's draft stays Pip's through the owner's later saves. What a
    put-back brings that no kept version holds is the owner's when the script it brings is."""
    rows = await session.execute(
        text(
            "SELECT author, owner_made, script FROM script_versions "
            f"WHERE {_holder_column(kind)} = :h ORDER BY created_at, id"
        ),
        {"h": holder_id},
    )
    seen: frozenset[str] = frozenset()
    typed: frozenset[str] = frozenset()
    for row in rows:
        words = words_of(row.script)
        if row.author in _BY_PEOPLE or (row.author == "restored" and row.owner_made):
            typed |= words - seen
        seen |= words
    return typed


async def written_before_the_rules(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> bool:
    """Whether Pip's newest whole script for the holder is from before `REWRITE_RULES`' day. One
    written since already follows them: rewriting it gave an owner who had read a draft and kept
    it another script a minute later."""
    written = (
        await session.execute(
            text(
                f"SELECT max(created_at) FROM script_versions WHERE {_holder_column(kind)} = :h "
                "AND author = 'pip_draft'"
            ),
            {"h": holder_id},
        )
    ).scalar()
    return written is not None and written.astimezone(IST).date() < date.fromisoformat(
        REWRITE_RULES
    )


#: The versions that write no spoken line of the owner's flow: the outcomes each step is judged
#: by, the AI and recording notices in the opening, and a sync to the agent.
BESIDE_THE_FLOW: Final = ("pip_outcomes", "pip_notices", "system")


async def put_back_by_owner(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> bool:
    """Whether the holder's script is one the owner put back and nobody has changed since
    (D-1195). Their choice over Pip's automatic repairs, until they save it, ask Pip for a
    draft or a rewrite, or copy another script in."""
    return bool(
        (
            await session.execute(
                text(
                    f"SELECT author = 'restored' FROM script_versions "
                    f"WHERE {_holder_column(kind)} = :h AND author <> ALL(:beside) "
                    "ORDER BY created_at DESC, id DESC LIMIT 1"
                ),
                {"h": holder_id, "beside": list(BESIDE_THE_FLOW)},
            )
        ).scalar()
    )


def _holder_column(kind: HolderKind) -> str:
    """The holder's column, as a conditional of literals so `scripts/check_raw_sql.py` can
    read it."""
    return "campaign_id" if kind == "campaign" else "inbound_line_id"


@dataclass(frozen=True)
class Version:
    id: UUID
    author: Author
    owner_made: bool
    reason: str
    created_at: datetime
    restored_from: UUID | None


@dataclass(frozen=True)
class PutBack:
    """What "Put back the flow from before Pip" would restore, or why it cannot."""

    #: The newest version on file, which a restore names for its compare-and-set.
    current_version_id: UUID | None
    #: The owner's own last version to bring back; None when `unavailable` says why.
    version: Version | None
    #: `no_owner_version`: nothing the owner saved is on file. `already_current`: the
    #: owner's last version is the script now.
    unavailable: Literal["no_owner_version", "already_current"] | None


def _version(row: Any) -> Version:
    return Version(
        id=row.id,
        author=row.author,
        owner_made=row.owner_made,
        reason=row.reason,
        created_at=row.created_at,
        restored_from=row.restored_from,
    )


_COLUMNS: Final = "id, author, owner_made, reason, created_at, restored_from"


async def record(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    kind: HolderKind,
    holder_id: UUID,
    script: CallScript,
    author: Author,
    made_by: UUID | None = None,
    reason: str | None = None,
    restored_from: UUID | None = None,
    owner_made: bool | None = None,
    at: datetime | None = None,
) -> UUID:
    """Keep this save as a version and prune the holder's history to `KEEP`. Called by every
    writer of a holder's script, inside the transaction that writes it. `owner_made` defaults
    from the author; a restore takes it from the version it brings back. `at` files it at an
    earlier moment than now (`agents/script_on_calls.names_follow`)."""
    column = _holder_column(kind)
    if owner_made is None:
        if author == "restored" and restored_from is not None:
            owner_made = bool(
                (
                    await session.execute(
                        text("SELECT owner_made FROM script_versions WHERE id = :v"),
                        {"v": restored_from},
                    )
                ).scalar()
            )
        else:
            owner_made = author == "owner"
    version_id = uuid7()
    await session.execute(
        text(
            f"INSERT INTO script_versions (id, tenant_id, {column}, script, author, owner_made, "
            "reason, made_by, restored_from, created_at) VALUES (:id, :t, :h, CAST(:s AS jsonb), "
            ":a, :o, :r, :by, :from, COALESCE(CAST(:at AS timestamptz), clock_timestamp()))"
        ),
        {
            "id": version_id,
            "t": tenant_id,
            "h": holder_id,
            "s": script.model_dump_json(),
            "a": author,
            "o": owner_made,
            "r": (reason or _REASONS[author])[:REASON_MAX],
            "by": made_by,
            "from": restored_from,
            "at": at,
        },
    )
    await session.execute(
        text(
            f"DELETE FROM script_versions WHERE {column} = :h AND id NOT IN ("
            f"SELECT id FROM script_versions WHERE {column} = :h "
            "ORDER BY created_at DESC, id DESC LIMIT :keep) "
            f"AND id IS DISTINCT FROM (SELECT id FROM script_versions WHERE {column} = :h "
            "AND owner_made ORDER BY created_at DESC, id DESC LIMIT 1) "
            f"AND id IS DISTINCT FROM (SELECT id FROM script_versions WHERE {column} = :h "
            f"AND created_at <= ({_WENT_LIVE_AT[kind]}) ORDER BY created_at DESC, id DESC LIMIT 1)"
        ),
        {"h": holder_id, "keep": KEEP},
    )
    return version_id


async def saved_scripts(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> Sequence[Row[Any]]:
    """The holder's versions with the script of each, newest first."""
    rows = await session.execute(
        text(
            "SELECT id, author, script, created_at FROM script_versions "
            f"WHERE {_holder_column(kind)} = :h ORDER BY created_at DESC, id DESC LIMIT :n"
        ),
        {"h": holder_id, "n": KEEP + 1},
    )
    return rows.all()


async def versions(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> list[Version]:
    """The holder's versions, newest first, at most `KEEP` + 1."""
    column = _holder_column(kind)
    rows = await session.execute(
        text(
            f"SELECT {_COLUMNS} FROM script_versions WHERE {column} = :h "
            "ORDER BY created_at DESC, id DESC LIMIT :n"
        ),
        {"h": holder_id, "n": KEEP + 1},
    )
    return [_version(row) for row in rows]


async def put_back(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, current: CallScript | None
) -> PutBack:
    column = _holder_column(kind)
    latest = (
        await session.execute(
            text(
                f"SELECT id FROM script_versions WHERE {column} = :h "
                "ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"h": holder_id},
        )
    ).scalar()
    own = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS}, script FROM script_versions WHERE {column} = :h "
                "AND owner_made ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"h": holder_id},
        )
    ).first()
    if own is None:
        return PutBack(current_version_id=latest, version=None, unavailable="no_owner_version")
    if current is not None and CallScript.model_validate(own.script) == current:
        return PutBack(current_version_id=latest, version=None, unavailable="already_current")
    return PutBack(current_version_id=latest, version=_version(own), unavailable=None)


async def script_to_restore(
    session: AsyncSession,
    kind: HolderKind,
    holder_id: UUID,
    *,
    version_id: UUID | None,
    expected_version_id: UUID | None,
    current: CallScript | None,
) -> tuple[CallScript, Version]:
    """The script a restore of `version_id` saves (None: the owner's own last version),
    checked under the holder's row lock the caller holds: refused when another save landed
    since the page read the history (the compare-and-set) and when it is already the
    script, so a put-back never reports a change it did not make."""
    column = _holder_column(kind)
    if version_id is None:
        target = await put_back(session, kind, holder_id, current)
        if target.version is None:
            raise nothing_to_put_back(target.unavailable)
        version_id = target.version.id
    latest = (
        await session.execute(
            text(
                f"SELECT id FROM script_versions WHERE {column} = :h "
                "ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"h": holder_id},
        )
    ).scalar()
    if latest != expected_version_id:
        raise ProblemError.conflict(
            "script_changed",
            "The script changed since you opened it.",
            remediation="Look at the versions again, then put one back.",
        )
    held = (
        await session.execute(
            text(f"SELECT {_COLUMNS}, script FROM script_versions WHERE id = :v AND {column} = :h"),
            {"v": version_id, "h": holder_id},
        )
    ).first()
    if held is None:
        raise ProblemError.not_found("Version")
    script = CallScript.model_validate(held.script)
    if current is not None and script == current:
        raise ProblemError.conflict(
            "script_version_is_current",
            "That version is the script you have now.",
            remediation="Nothing needs putting back.",
        )
    return script, _version(held)


def nothing_to_put_back(unavailable: str | None) -> ProblemError:
    detail = (
        "This is already your own last version."
        if unavailable == "already_current"
        else "There is no version you saved yourself to put back."
    )
    return ProblemError.conflict(
        "nothing_to_put_back", detail, remediation="Open Versions to pick another one."
    )


def script_changed_elsewhere() -> ProblemError:
    """A holder's script save from an editor opened on an older script: someone else's save,
    or one of Pip's own passes, landed since. Refused rather than written over it."""
    return ProblemError.conflict(
        SCRIPT_CHANGED_ELSEWHERE,
        "Someone else changed this script after you opened it.",
        remediation="Reload to see their version, then make your change again.",
    )


def restored_reason(at: datetime) -> str:
    """The reason a restore records: which version came back, its time in IST."""
    local = at.astimezone(IST)
    return f"You put back the version from {day_words(local)}, {clock_words(local)}."


class ScriptVersionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    author: Author
    #: The owner's own script (their save, or one of theirs put back).
    owner_made: bool
    reason: str
    created_at: datetime


class ScriptPutBackOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    #: The version "put back" restores; null when `unavailable` says why it cannot.
    version: ScriptVersionOut | None
    unavailable: Literal["no_owner_version", "already_current"] | None


class MendedLineOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    #: The step it is in, by the step's own name; null for a part outside the steps.
    step: str | None
    #: The part of the script: "opening_line", "stages", "qa" ...
    part: str
    was: str
    now: str
    #: What was wrong with it, as the script's own checks say it; "" when no check says.
    why: str


class ScriptMendedOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    at: datetime
    #: The version an undo brings back: the script before these repairs.
    before_version_id: UUID
    lines: list[MendedLineOut]


class ScriptVersionsOut(BaseModel):
    """A campaign's or line's script versions, newest first (at most `KEEP` + 1), and what
    "Put back the flow from before Pip" would restore."""

    model_config = ConfigDict(extra="forbid")
    #: The newest version, which a restore sends back as `expected_version_id`.
    current_version_id: UUID | None
    put_back: ScriptPutBackOut
    versions: list[ScriptVersionOut]
    #: What Pip's repairs since the last save changed (`agents/script_mended`); null when the
    #: newest script is not one of theirs.
    mended: ScriptMendedOut | None = None


class ScriptRestoreIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    #: `current_version_id` as the page read it: a save since then refuses the restore.
    expected_version_id: UUID | None


def _version_out(v: Version) -> ScriptVersionOut:
    return ScriptVersionOut(
        id=v.id, author=v.author, owner_made=v.owner_made, reason=v.reason, created_at=v.created_at
    )


async def versions_out(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, current: CallScript | None
) -> ScriptVersionsOut:
    target = await put_back(session, kind, holder_id, current)
    return ScriptVersionsOut(
        current_version_id=target.current_version_id,
        put_back=ScriptPutBackOut(
            version=None if target.version is None else _version_out(target.version),
            unavailable=target.unavailable,
        ),
        versions=[_version_out(v) for v in await versions(session, kind, holder_id)],
    )


__all__ = [
    "BESIDE_THE_FLOW",
    "KEEP",
    "REWRITE_REASON",
    "REWRITE_RULES",
    "SCRIPT_CHANGED_ELSEWHERE",
    "TASK_CHANGED_KEY",
    "TASK_CHANGED_SQL",
    "Author",
    "HolderKind",
    "MendedLineOut",
    "PutBack",
    "ScriptMendedOut",
    "ScriptPutBackOut",
    "ScriptRestoreIn",
    "ScriptVersionOut",
    "ScriptVersionsOut",
    "Version",
    "nothing_to_put_back",
    "owner_kept",
    "pip_owns",
    "put_back",
    "record",
    "restored_reason",
    "saved_scripts",
    "script_changed_elsewhere",
    "script_to_restore",
    "typed_by_people",
    "versions",
    "versions_out",
    "words_of",
    "written_before_the_rules",
]
