"""A reopened account calls and messages nobody until its owner says go.

An account can be closed for weeks. Its campaigns and Follow-ups were left as they stood, and
without this they would reach people again within a minute of the reopening. So, in the
transaction that reopens it (`closure.restore_account`):

* a running campaign comes back paused, and so does one that something of ours would have
  resumed by itself: a maintenance window ending, the healer giving a line back, a top-up after
  an empty wallet. Each of those resumes only what carries its own mark, and the mark goes here;
* a campaign paused by a person, for a rise in opt-outs or at the spending limit keeps that
  reason: only a person can resume it;
* a campaign waiting for its day, or for its next repeat, goes back to a draft. Paused would be
  wrong for it: Resume starts a campaign that was already checked, and this one never was;
* a live Follow-up comes back paused, its booked calls called off as any pause does.

`auto_pause_reason` and `follow_ups.pause_reason` say why, and the ordinary Resume clears them.
Incoming calls are answered at once: those people are calling the business.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit

REASON: Final = "account_reopened"


@dataclass(frozen=True, slots=True)
class Quieted:
    campaigns: int = 0
    #: Campaigns that were waiting for a start or a repeat, now drafts.
    starts: int = 0
    follow_ups: int = 0


async def keep_quiet(session: AsyncSession, *, tenant_id: UUID) -> Quieted:
    """On the tenant's own session, in the reopening's transaction. Does not commit."""
    from apps.api.campaigns.scheduling import unschedule_campaign
    from apps.api.follow_ups.service import pause
    from apps.api.integrations.events import emit_campaign_status_changed

    rows = (
        await session.execute(
            text(
                "UPDATE campaigns c SET status = 'paused', auto_pause_reason = :reason, "
                "paused_by_maintenance_id = NULL, paused_by_heal_id = NULL, updated_at = now() "
                "FROM campaigns was WHERE was.id = c.id AND c.archived_at IS NULL "
                "AND (c.status = 'running' OR (c.status = 'paused' "
                "  AND (c.auto_pause_reason = 'out_of_credit' "
                "    OR (c.auto_pause_reason IS NULL "
                "      AND (c.paused_by_maintenance_id IS NOT NULL "
                "        OR c.paused_by_heal_id IS NOT NULL))))) "
                "RETURNING c.id, was.status"
            ),
            {"reason": REASON},
        )
    ).all()
    await emit_campaign_status_changed(
        session, campaign_ids=[row[0] for row in rows if row[1] == "running"], change="paused"
    )
    waiting = (
        (
            await session.execute(
                text(
                    "SELECT id FROM campaigns WHERE status = 'scheduled' "
                    "AND schedule IS NOT NULL AND archived_at IS NULL"
                )
            )
        )
        .scalars()
        .all()
    )
    for campaign_id in waiting:
        await unschedule_campaign(session, tenant_id=tenant_id, campaign_id=campaign_id)
    live = (
        (await session.execute(text("SELECT id FROM follow_ups WHERE status = 'live'")))
        .scalars()
        .all()
    )
    for follow_up_id in live:
        await pause(session, follow_up_id, reason=REASON)

    changes = [
        *(("campaign.paused", "campaign", row[0]) for row in rows),
        *(("campaign.schedule_cancelled", "campaign", each) for each in waiting),
        *(("follow_up.paused", "follow_up", each) for each in live),
    ]
    for action, object_type, object_id in changes:
        await write_audit(
            session,
            action=action,
            actor_type="system",
            tenant_id=tenant_id,
            object_type=object_type,
            object_id=str(object_id),
            summary={"reason": REASON},
        )
    return Quieted(campaigns=len(rows), starts=len(waiting), follow_ups=len(live))


__all__ = ["REASON", "Quieted", "keep_quiet"]
