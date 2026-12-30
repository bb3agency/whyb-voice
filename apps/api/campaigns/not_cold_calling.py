"""The one tick before a campaign calls anybody: this is not cold calling (D-1379).

It replaced "where did this list come from, and when did they agree?" (founder, 30 Dec 2026). The
account's owner has accepted the no-cold-calls pledge already (`compliance/outbound_pledge`), which
covers bought lists for every campaign; this is the same promise made of ONE list by whoever starts
it, and the record a complaint about that list is answered with: which words, by whom and when.

Asked for before the first start, and again by a start or a resume when people were added since
or the tick has grown old (`service._consent_blockers`). A start or repeat that fires by itself
does not ask about people added since: nobody is there to answer, and a repeat exists to call them.

A campaign from before the tick keeps the source and date it was given. One recorded as a bought
list is held until somebody ticks.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.models import CLIENT_CONFIRMED
from apps.api.compliance.audit import write_audit
from apps.api.core.errors import ProblemError

#: The founder's words (30 Dec 2026). A change to either is a new version: the row keeps the one
#: that was read.
STATEMENT_VERSION: Final = 1
STATEMENT_LABEL: Final = "This is not cold calling"
STATEMENT_DETAIL: Final = (
    "Everyone on this list is our customer, contacted us, or agreed to be called. It is not a "
    "bought list."
)
STATEMENT_SHA256: Final = hashlib.sha256(
    f"{STATEMENT_LABEL}\n{STATEMENT_DETAIL}".encode()
).hexdigest()

CONFIRMED_ACTION: Final = "campaign.not_cold_calling_confirmed"
#: The audit action and object type of the record a tick replaced. Its `object_id` holds the old
#: source and time, because `write_audit`'s `summary` goes to the log and not to the table.
SUPERSEDED_ACTION: Final = "campaign.consent_superseded"
SUPERSEDED_OBJECT: Final = "campaign_consent"


@dataclass(frozen=True, slots=True)
class HeldRecord:
    source: str
    collected_at: datetime


async def confirm(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    statement_version: int,
    user_id: UUID | None,
) -> HeldRecord | None:
    """Record the tick. Returns the record it replaced, or None. The caller writes the audit row
    that names who ticked it (`CONFIRMED_ACTION`), in this transaction."""
    if statement_version != STATEMENT_VERSION:
        raise ProblemError.conflict(
            "not_cold_calling_outdated",
            "These words have changed since the page was opened.",
            remediation="Refresh the page, read them and tick again.",
        )
    row = (
        await session.execute(
            text(
                "SELECT tenant_id, consent_source, consent_collected_at, archived_at IS NOT NULL "
                "FROM campaigns WHERE id = :cid FOR NO KEY UPDATE"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign")
    tenant_id, source, collected_at, archived = row
    if archived:
        raise ProblemError.conflict(
            "campaign_archived",
            "This campaign is archived. Restore it first.",
            remediation="Restore the campaign, then start it.",
        )
    await session.execute(
        text(
            # What held it back is gone, so it calls at the next tick rather than a minute on.
            "UPDATE campaigns SET consent_source = :source, consent_collected_at = now(), "
            "consent_confirmed_by = :by, consent_statement_version = :version, "
            "dial_held_until = NULL, updated_at = now() WHERE id = :cid"
        ),
        {
            "source": CLIENT_CONFIRMED,
            "by": user_id,
            "version": statement_version,
            "cid": campaign_id,
        },
    )
    if source is None:
        return None
    await write_audit(
        session,
        action=SUPERSEDED_ACTION,
        tenant_id=tenant_id,
        object_type=SUPERSEDED_OBJECT,
        object_id=f"{campaign_id}:{source}:{collected_at.isoformat()}",
    )
    return HeldRecord(source=str(source), collected_at=collected_at)


__all__ = [
    "CONFIRMED_ACTION",
    "STATEMENT_DETAIL",
    "STATEMENT_LABEL",
    "STATEMENT_SHA256",
    "STATEMENT_VERSION",
    "SUPERSEDED_ACTION",
    "SUPERSEDED_OBJECT",
    "HeldRecord",
    "confirm",
]
