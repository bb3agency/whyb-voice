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

from apps.api.billing.ai_quota import read_ai_quota
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger

if TYPE_CHECKING:
    from apps.api.campaigns.script_history import HolderKind

log = get_logger(__name__)

#: How often one account's first work is written again. Each write is the client's own AI allowance,
#: and an owner adding files one by one all afternoon should not pay for a script after each.
REWRITES_MAX: Final = 3
#: Where the count is kept, on `first_runs.build_steps`.
_STEP: Final = "knowledge_rewrites"

_WORK_SQL: Final = text(
    "SELECT r.id, coalesce((r.build_steps->>'knowledge_rewrites')::int, 0) AS done, "
    "r.campaign_id, r.line_id FROM first_runs r "
    "LEFT JOIN campaigns c ON c.id = r.campaign_id LEFT JOIN inbound_lines l ON l.id = r.line_id "
    "WHERE (c.status = 'draft' AND c.archived_at IS NULL AND c.script IS NOT NULL) "
    "OR (l.published_at IS NULL AND l.archived_at IS NULL AND l.script IS NOT NULL) "
    "FOR UPDATE OF r"
)


async def rewrite_first_work(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Ask for the first work's script again. Whether it was asked for."""
    from apps.api.campaigns import script_history, workspace
    from apps.api.inbound import lines

    row = (await session.execute(_WORK_SQL)).first()
    if row is None or int(row.done) >= REWRITES_MAX:
        return False
    kind: HolderKind = "campaign" if row.campaign_id is not None else "line"
    holder_id = UUID(str(row.campaign_id or row.line_id))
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
        # Being written now: that draft reads the knowledge when its turn comes, or the next
        # change asks again.
        log.info("first_work_not_rewritten", extra={"reason": refused.code})
        return False
    await session.execute(
        text(
            "UPDATE first_runs SET build_steps = build_steps || CAST(:step AS jsonb), "
            "updated_at = now() WHERE id = :id"
        ),
        {"id": row.id, "step": json.dumps({_STEP: int(row.done) + 1})},
    )
    log.info("first_work_rewritten_for_knowledge", extra={"kind": kind})
    return True


__all__ = ["REWRITES_MAX", "rewrite_first_work"]
