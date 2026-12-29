"""A business's own names for its lead stages: the reader every owner-facing text uses, the
save, and the names its own goals and outcomes suggest.

The ladder (`new … hot … won`, `crm.schemas.LeadStatus`) is the platform's: the after-call
rules, the counts and the filters all read the key. What the owner and their staff READ is
the business's: an app that calls its users to help them install it reads its `hot` stage
as "App installed", a property business as "Site visit booked". A stage the owner has not
named reads by the name the AI wrote for this business when it judged it (D-1334, kept once
in `organizations.suggested_words`), and by the platform's name until there is one
(`lead_definition.default_stage_name`).

Suggestions come from what the business already wrote: its campaigns' goals and its agents'
own call outcomes (D-836), each offered for the stage that outcome moves a lead to. Nothing
is applied without the owner choosing it, because a campaign goal is an aim ("Install the
app") and a stage name is a state, and only the owner can say which wording fits.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.call_outcomes import account_outcomes, stored_outcomes
from apps.api.agents.draft_checks import carries_personal_data, normalise
from apps.api.core.edit_digest import assert_not_changed
from apps.api.crm.lead_definition import (
    STAGE_KEYS,
    STAGE_LABEL_MAX_CHARS,
    clean_stage_labels,
    default_stage_name,
)

#: Names offered per stage, newest source first.
MAX_SUGGESTIONS: Final = 6
#: Agents read for their outcomes, most recently changed first.
MAX_OUTCOME_JOBS: Final = 50
#: Campaigns read for their goals; the newest are the ones an owner is working on.
MAX_GOAL_CAMPAIGNS: Final = 20


@dataclass(frozen=True, slots=True)
class StageNames:
    """One business's stage names, by who wrote them. A stage in neither reads by the
    platform's name."""

    owner: dict[str, str] = field(default_factory=dict)
    suggested: dict[str, str] = field(default_factory=dict)

    @property
    def in_use(self) -> dict[str, str]:
        return {**self.suggested, **self.owner}


async def stage_names(session: AsyncSession, *, tenant_id: UUID | None = None) -> StageNames:
    """The names for `tenant_id`, or for the tenant the session is scoped to when omitted."""
    if tenant_id is None:
        statement = (
            "SELECT lead_stage_labels, suggested_words -> 'stages' FROM organizations "
            "WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid"
        )
        params: dict[str, object] = {}
    else:
        statement = (
            "SELECT lead_stage_labels, suggested_words -> 'stages' FROM organizations "
            "WHERE id = :tid"
        )
        params = {"tid": tenant_id}
    row = (await session.execute(text(statement), params)).first()
    if row is None:
        return StageNames()
    suggested = clean_stage_labels(row[1] if isinstance(row[1], dict) else None)
    return StageNames(owner=clean_stage_labels(row[0], suggested), suggested=suggested)


async def stage_labels(session: AsyncSession, *, tenant_id: UUID | None = None) -> dict[str, str]:
    """The names this business reads its stages by, wherever they differ from the platform's:
    the owner's, else the ones suggested for it. `{}` when there is no such account."""
    return (await stage_names(session, tenant_id=tenant_id)).in_use


async def stages_to_keep(
    session: AsyncSession, *, drafted: Mapping[str, object], owner: object
) -> dict[str, str]:
    """Which of the AI's stage names an account takes (`tenancy.own_words.keep_suggested`).
    None where the owner has named a stage and calls have been made: their team already reads
    this set, and a word that changed beside theirs would look like a mistake. Otherwise all of
    them, but one that repeats a name the owner gave another stage."""
    named = clean_stage_labels(owner if isinstance(owner, dict) else None)
    if named and (await session.execute(text("SELECT EXISTS (SELECT 1 FROM calls)"))).scalar():
        return {}
    theirs = {name.casefold() for name in named.values()}
    return {
        key: name
        for key, name in clean_stage_labels(drafted).items()
        if name.casefold() not in theirs and not carries_personal_data(name)
    }


async def save_stage_labels(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    labels: dict[str, str],
    expected_digest: str | None = None,
) -> dict[str, str]:
    """Replace the owner's stage names; a blank one reads by the name suggested for this
    business again, or by the platform's. Refused when they changed since the editor read them
    (`expected_digest`, the digest of `StageNames.owner`)."""
    await session.execute(
        text("SELECT 1 FROM organizations WHERE id = :tid FOR NO KEY UPDATE"), {"tid": tenant_id}
    )
    before = await stage_names(session, tenant_id=tenant_id)
    named = clean_stage_labels(labels, before.suggested)
    assert_not_changed(
        before.owner,
        named,
        expected_digest,
        code="stage_names_changed_elsewhere",
        detail="Someone else changed these stage names while you were editing.",
    )
    await session.execute(
        text(
            "UPDATE organizations SET lead_stage_labels = CAST(:labels AS jsonb), "
            "updated_at = now() WHERE id = :tid"
        ),
        {"tid": tenant_id, "labels": json.dumps(named)},
    )
    return named


def _add(out: dict[str, list[str]], stage: str, label: str | None, shown: set[str]) -> None:
    """Offer `label` for `stage` unless it is already a name the owner reads (`shown`: every
    stage's current name, whoever wrote it) or already offered for any
    stage: a name already in use would give two stages one name, and one offered twice
    leaves the owner to guess which stage it is for."""
    line = " ".join((label or "").split())
    if not line or len(line) > STAGE_LABEL_MAX_CHARS or carries_personal_data(line):
        return
    key = normalise(line)
    if not key or key in shown:
        return
    offered = out.setdefault(stage, [])
    if len(offered) < MAX_SUGGESTIONS:
        offered.append(line)
        shown.add(key)


async def stage_suggestions(session: AsyncSession) -> dict[str, list[str]]:
    """Names the business's own words offer, stage key to names: each open campaign's and
    line's own outcomes under the stage they move a lead to, then each open campaign's goal
    under `hot`, the stage a call that reached its goal puts a lead at. The neutral starting
    outcomes a job has before its own are written are not offered: they are the platform's
    words. A name already in use, or offered once, is not offered again (`_add`)."""
    out: dict[str, list[str]] = {}
    # Every platform name as well as the business's own: `clean_stage_labels` refuses a name
    # another stage's platform name already is, so offering one would offer a no-op save.
    named = await stage_labels(session)
    shown = {normalise(default_stage_name(key)) for key in STAGE_KEYS}
    shown |= {normalise(name) for name in named.values()}
    for raw in await account_outcomes(session, limit=MAX_OUTCOME_JOBS):
        for outcome in stored_outcomes(raw) or ():
            _add(out, outcome.lead_status, outcome.label, shown)
    goals = (
        await session.execute(
            text(
                "SELECT goal FROM campaigns WHERE goal IS NOT NULL AND archived_at IS NULL "
                "ORDER BY created_at DESC, id LIMIT :n"
            ),
            {"n": MAX_GOAL_CAMPAIGNS},
        )
    ).scalars()
    for goal in goals:
        _add(out, "hot", str(goal), shown)
    return out


__all__ = [
    "MAX_GOAL_CAMPAIGNS",
    "MAX_OUTCOME_JOBS",
    "MAX_SUGGESTIONS",
    "StageNames",
    "save_stage_labels",
    "stage_labels",
    "stage_names",
    "stage_suggestions",
    "stages_to_keep",
]
