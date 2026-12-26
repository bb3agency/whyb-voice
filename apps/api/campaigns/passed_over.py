"""Somebody a campaign passed over for good, back on it once what stood in the way is gone.

A campaign settles a person it may never ring (`campaign_dispatch._SETTLE_PERSON_REFUSED`), and
the same number uploaded again is a duplicate of that row. So when the number comes off the
do-not-call list, or the permission it lacked is recorded, only this lets a campaign that has them
call them, which is what both screens say happens. The gate still asks everything at the dial.
On a campaign that has finished they read as not called, for Start or Call again to take up: one
whose people all lacked permission finishes within a minute of its start.
"""

from __future__ import annotations

from typing import Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

#: Not on a promotional campaign: its people were settled by the national do-not-disturb check of
#: that day (`compliance/preference_scrub`), which this knows nothing of.
#: Nor somebody with no tries left, who would be sent the message for a person never reached.
_PUT_BACK_SQL: Final = text(
    "UPDATE campaign_contacts cc SET status = 'pending', next_attempt_at = NULL, "
    "waiting_rule = NULL, waiting_reason = NULL, updated_at = now() "
    "FROM campaigns c WHERE c.id = cc.campaign_id AND cc.phone_e164 = :phone "
    "AND cc.status = 'dnc_blocked' AND c.archived_at IS NULL "
    "AND c.classification <> 'promotional' "
    "AND cc.attempts < coalesce(CAST(c.retry_policy->>'max_attempts' AS integer), :tries)"
)


async def put_back(session: AsyncSession, *, phone_e164: str) -> None:
    # Imported here: `campaigns.service` reaches `compliance`, whose modules call this.
    from apps.api.campaigns.service import DEFAULT_RETRY_POLICY

    await session.execute(
        _PUT_BACK_SQL, {"phone": phone_e164, "tries": DEFAULT_RETRY_POLICY["max_attempts"]}
    )


__all__ = ["put_back"]
