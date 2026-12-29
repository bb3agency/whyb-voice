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
* a live Follow-up comes back paused, its booked calls called off as any pause does;
* the calls about bookings are switched off, where the account keeps any. Its calendar was not read
  while it was closed, so a booking cancelled there would still be rung;
* every other call that was waiting (a call back, a new person's first call, one a person set for a
  time) is ended as not made, for the owner to make or leave.

`auto_pause_reason` and `follow_ups.pause_reason` say why, and the ordinary Resume clears them.
Incoming calls are answered at once: those people are calling the business.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.db.result import rowcount_of

REASON: Final = "account_reopened"


@dataclass(frozen=True, slots=True)
class Quieted:
    campaigns: int = 0
    #: Campaigns that were waiting for a start or a repeat, now drafts.
    starts: int = 0
    follow_ups: int = 0
    #: The calls about bookings were on, and are off now.
    booking_calls: bool = False
    #: Calls that were waiting for their time, ended as not made.
    waiting_calls: int = 0


async def _quiet_bookings(session: AsyncSession, *, tenant_id: UUID) -> bool:
    from apps.api.appointments import service
    from apps.api.appointments import settings as own

    kept = await session.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM appointments WHERE starts_at > now()) "
            "OR EXISTS (SELECT 1 FROM calendar_channels)"
        )
    )
    if not kept:
        return False
    figures = (await own.resolve(session, tenant_id=tenant_id)).figures
    # A call somebody pressed for before the closing is weeks old too.
    asked = await session.execute(
        text("UPDATE appointments SET call_by_person = false WHERE call_by_person")
    )
    await own.save(session, tenant_id=tenant_id, changes={"reminder_on": False, "late_on": False})
    await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    return figures.reminder_on or figures.late_on or bool(rowcount_of(asked))


async def keep_quiet(session: AsyncSession, *, tenant_id: UUID) -> Quieted:
    """On the tenant's own session, in the reopening's transaction. Does not commit."""
    from apps.api.callbacks.service import end_for_reopened_account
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
    booking_calls = await _quiet_bookings(session, tenant_id=tenant_id)
    # Last: a Follow-up's and a booking's calls were called off by their own doors above, and a
    # campaign's are held by its pause.
    waiting_calls = await end_for_reopened_account(session)

    changes = [
        *(("campaign.paused", "campaign", row[0]) for row in rows),
        *(("campaign.schedule_cancelled", "campaign", each) for each in waiting),
        *(("follow_up.paused", "follow_up", each) for each in live),
        *([("appointment.settings_changed", "organization", tenant_id)] if booking_calls else ()),
        *([("callbacks.called_off", "organization", tenant_id)] if waiting_calls else ()),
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
    return Quieted(
        campaigns=len(rows),
        starts=len(waiting),
        follow_ups=len(live),
        booking_calls=booking_calls,
        waiting_calls=waiting_calls,
    )


__all__ = ["REASON", "Quieted", "keep_quiet"]
