"""Which step asks for each detail the calls note, where code cannot tell.

A step Pip writes names what it finds out (`ConversationStage.collect`). A step a person wrote may
not, and "ask when they plan to buy" shares no word with "Timeline": read by words alone, the
owner was told that no step asked for it, and the repair after their save wrote their approved
lines again to ask it (2 Jan 2027). So what a step's words do not show is read once by a model
(`workers/asked_details`), kept beside the script with what it was read from, and until it has been
read nothing is said of it.

Kept in the holder's `script_heal_fixed`, beside the other readings of its script
(`campaigns/people_read`). Here too, which details to note the goal has no use for, as the writer
read it (`workers/goal_reading`): they are offered to be dropped (`workers/field_suggestions`).
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript

from apps.api.reliability.service import enqueue_outbox

HolderKind = Literal["campaign", "line"]

#: The ARQ name of the reading (`workers/asked_details`).
JOB: Final = "read_asked_details"
#: `{"of": digest of the steps, "asked": {label: whether a step asks it}}`.
ASKED_KEY: Final = "asked_read"
#: `{"of": digest of the goal, "labels": [...]}`.
UNNEEDED_KEY: Final = "notes_unneeded"
#: `{"of": digest of the goal, "parts": [...]}`: the goal as its draft's writer sorted it, for the
#: draft's rehearsal (`workers/goal_tries`).
GOAL_KEY: Final = "goal_read"


def table_of(kind: HolderKind) -> str:
    """The holder's table, as a conditional of literals so `scripts/check_raw_sql.py` can
    read it."""
    return "campaigns" if kind == "campaign" else "inbound_lines"


def steps_digest(script: CallScript) -> str:
    """What a reading of the steps rests on: what each does and finds out, never how it sounds."""
    said = [
        [s.id, s.name, s.instruction, [p.action for p in s.procedure], list(s.collect)]
        for s in script.stages
    ]
    return hashlib.sha256(json.dumps(said, ensure_ascii=False).encode()).hexdigest()


def goal_digest(main_task: str) -> str:
    return hashlib.sha256(" ".join(main_task.split()).encode()).hexdigest()


@dataclass(frozen=True, slots=True)
class AskedRead:
    """Whether a step asks each detail, as last read; it counts only for the steps it was read
    from, and says nothing of a detail noted since."""

    of: str = ""
    asked: tuple[tuple[str, bool], ...] = ()

    @classmethod
    def read(cls, raw: Any) -> AskedRead:
        if not isinstance(raw, Mapping) or not isinstance(raw.get("asked"), Mapping):
            return cls()
        return cls(
            str(raw.get("of") or ""), tuple((str(k), v is True) for k, v in raw["asked"].items())
        )

    def not_asked(self, script: CallScript, labels: Sequence[str]) -> list[str]:
        """Those of `labels` the reading found no step to ask, for the script it was made of."""
        if not self.asked or self.of != steps_digest(script):
            return []
        held = dict(self.asked)
        return [label for label in labels if held.get(label) is False]

    def unread(self, script: CallScript, labels: Sequence[str]) -> list[str]:
        held = dict(self.asked) if self.of == steps_digest(script) else {}
        return [label for label in labels if label not in held]


async def asked_read(session: AsyncSession, kind: HolderKind, holder_id: UUID) -> AskedRead:
    return AskedRead.read(
        await session.scalar(
            text(f"SELECT script_heal_fixed->'{ASKED_KEY}' FROM {table_of(kind)} WHERE id = :h"),
            {"h": holder_id},
        )
    )


async def keep_reading(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, key: str, held: Mapping[str, Any]
) -> None:
    await session.execute(
        text(
            f"UPDATE {table_of(kind)} SET script_heal_fixed = script_heal_fixed || "
            "jsonb_build_object(CAST(:key AS text), CAST(:held AS jsonb)) WHERE id = :h"
        ),
        {"key": key, "held": json.dumps(held, ensure_ascii=False), "h": holder_id},
    )


def unneeded_of(raw: Any, main_task: str) -> tuple[str, ...]:
    """The details the goal has no use for, as last read of this very goal."""
    if not isinstance(raw, Mapping) or raw.get("of") != goal_digest(main_task):
        return ()
    labels = raw.get("labels")
    return tuple(str(label) for label in labels) if isinstance(labels, list) else ()


async def queue_reading(
    session: AsyncSession, kind: HolderKind, *, tenant_id: UUID, holder_id: UUID, script: CallScript
) -> None:
    """In the saving transaction: have the steps read for the details no step names as its own.
    The job asks a model only where the words leave one open."""
    if script.raw_override is not None or not script.stages:
        return
    await enqueue_outbox(
        session,
        job=JOB,
        payload={"tenant_id": str(tenant_id), "kind": kind, "holder_id": str(holder_id)},
    )


__all__ = [
    "ASKED_KEY",
    "GOAL_KEY",
    "JOB",
    "UNNEEDED_KEY",
    "AskedRead",
    "asked_read",
    "goal_digest",
    "keep_reading",
    "queue_reading",
    "steps_digest",
    "unneeded_of",
]
