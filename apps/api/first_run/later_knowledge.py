"""Knowledge added after the first script was written reaches that script (D-1351).

An owner signs up, gets a campaign written from a paragraph, and then adds their price list and
website, which nothing read again: the script stayed what it was before it knew the business (a
client's account, 30 Dec 2026). So once new knowledge is read and summed up (`workers/kb_digest`),
the first run's own work is written again, by the rewrite that saves itself only over a script that
is still Pip's (`workers/campaign_script._save_if_rewrite`). A script the owner has touched is
theirs, and work already taking calls is left alone: what it says there is changed by a person.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents import caller_help
from apps.api.billing.ai_quota import read_ai_quota
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session

if TYPE_CHECKING:
    from apps.api.campaigns.script_history import HolderKind

log = get_logger(__name__)

#: How often one account's first work is written again. Each write is the client's own AI allowance,
#: and an owner adding files one by one all afternoon should not pay for a script after each.
REWRITES_MAX: Final = 3
#: Where the count is kept, on `first_runs.build_steps`.
_STEP: Final = "knowledge_rewrites"

#: Set there when knowledge landed while a script was already being written: that draft had read
#: what was known before it, so it is written again once it is saved (`rewrite_if_owed`).
_OWED: Final = "knowledge_owed"

#: The first work that is still a draft, locked so a writer cannot start between this read and what
#: is decided from it. One literal statement per holder table.
_DRAFT_SQL: Final[dict[str, str]] = {
    "campaign": (
        "SELECT script IS NOT NULL AS written, script_proposal->>'status' = 'drafting' "
        "AND script_proposal->>'claimed' IS NOT NULL AS under_way FROM campaigns "
        "WHERE id = :h AND status = 'draft' AND archived_at IS NULL FOR UPDATE"
    ),
    "line": (
        "SELECT script IS NOT NULL AS written, script_proposal->>'status' = 'drafting' "
        "AND script_proposal->>'claimed' IS NOT NULL AS under_way FROM inbound_lines "
        "WHERE id = :h AND published_at IS NULL AND archived_at IS NULL FOR UPDATE"
    ),
}


async def rewrite_first_work(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Ask for the first work's script again, for each piece of it still a draft. Whether any was
    asked for; one being written now is owed it instead."""
    row = (
        await session.execute(
            text(
                "SELECT id, coalesce((build_steps->>'knowledge_rewrites')::int, 0) AS done, "
                "campaign_id, line_id FROM first_runs FOR UPDATE"
            )
        )
    ).first()
    if row is None or int(row.done) >= REWRITES_MAX:
        return False
    held: tuple[tuple[HolderKind, UUID | None], ...] = (
        ("campaign", row.campaign_id),
        ("line", row.line_id),
    )
    # Their agents first, as every save of a script takes the two (`caller_help.hold_agent`).
    for kind, holder_id in held:
        if holder_id is not None:
            await caller_help.hold_agent(session, kind, holder_id)
    ready: list[tuple[HolderKind, UUID]] = []
    for kind, holder_id in held:
        if holder_id is None:
            continue
        work = (await session.execute(text(_DRAFT_SQL[kind]), {"h": holder_id})).first()
        if work is None:
            continue
        if work.under_way:
            await _note(session, row.id, {_OWED: True})
        elif work.written:
            ready.append((kind, holder_id))
    asked = [
        kind
        for kind, holder_id in ready
        if await _ask_again(session, tenant_id=tenant_id, kind=kind, holder_id=holder_id)
    ]
    if not asked:
        return False
    await _note(session, row.id, {_STEP: int(row.done) + 1})
    log.info("first_work_rewritten_for_knowledge", extra={"kinds": asked})
    return True


async def rewrite_if_owed(tenant_id: UUID) -> bool:
    """A first script has just been written: written again when knowledge landed meanwhile."""
    async with tenant_session(tenant_id) as session:
        owed = await session.execute(
            text(
                "UPDATE first_runs SET build_steps = build_steps - 'knowledge_owed', "
                "updated_at = now() WHERE build_steps->>'knowledge_owed' IS NOT NULL RETURNING id"
            )
        )
        if owed.first() is None:
            return False
        return await rewrite_first_work(session, tenant_id=tenant_id)


async def _note(session: AsyncSession, run_id: UUID, step: dict[str, object]) -> None:
    await session.execute(
        text(
            "UPDATE first_runs SET build_steps = build_steps || CAST(:step AS jsonb), "
            "updated_at = now() WHERE id = :id"
        ),
        {"id": run_id, "step": json.dumps(step)},
    )


async def _ask_again(
    session: AsyncSession, *, tenant_id: UUID, kind: HolderKind, holder_id: UUID
) -> bool:
    from apps.api.campaigns import script_history, workspace
    from apps.api.inbound import lines

    if not await script_history.pip_owns(session, kind, holder_id):
        return False
    quota = await read_ai_quota(session, tenant_id=tenant_id)
    if quota.at_ceiling or quota.platform_paused:
        return False
    ask = {"rewrite": script_history.REWRITE_RULES}
    try:
        async with session.begin_nested():
            if kind == "campaign":
                await workspace.request_proposal(
                    session, tenant_id=tenant_id, campaign_id=holder_id, requested_by=None, ask=ask
                )
            else:
                await lines.request_proposal(
                    session, tenant_id=tenant_id, line_id=holder_id, requested_by=None, ask=ask
                )
    except ProblemError as refused:
        # Asked for and not started: that draft reads the knowledge when its turn comes.
        log.info("first_work_not_rewritten", extra={"reason": refused.code})
        return False
    return True


__all__ = ["REWRITES_MAX", "rewrite_first_work", "rewrite_if_owed"]
