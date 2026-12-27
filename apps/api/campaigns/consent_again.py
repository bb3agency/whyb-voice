"""Where a campaign's list came from, recorded: the first time, and again once it has started.

BEFORE IT STARTS the owner records any source and date
(`service.declare_consent_provenance`). ONCE IT HAS STARTED (D-1219) they may only confirm it
again with a NEWER date: consent ages out (`service._consent_age_blocker`), and asking the
people again is the remedy, which a campaign part-way through its list had no way to say.

The rule that a source chosen after the calls went out documents nothing stands:

- a started campaign with no record at all still cannot be given a first one;
- a date that is not newer than the one on record is refused, so a record is never backdated;
- a bought list cannot be recorded over an answer the calls were made on, nor be answered over;
- the record replaced stays in the audit trail, in a row of its own. The row is the only durable
  copy: `write_audit`'s `summary` goes to the log and not to the table, so the old source and
  date are written into `object_id`.

Nothing here starts a campaign. The gate reads the record on every dial, so a running campaign
goes on by itself and a paused, stopped or finished one by Resume or Start.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.plans import IST
from apps.api.campaigns import service
from apps.api.campaigns.models import REFUSED_CONSENT_SOURCES
from apps.api.compliance.audit import write_audit
from apps.api.core.errors import ProblemError

#: The audit action and object type of the record a confirmation replaced.
SUPERSEDED_ACTION: Final = "campaign.consent_superseded"
SUPERSEDED_OBJECT: Final = "campaign_consent"

#: `record`: any source and date. `confirm_again`: a newer date only. None: neither.
ConsentStep = Literal["record", "confirm_again"]


@dataclass(frozen=True, slots=True)
class ConsentRecord:
    source: str
    collected_at: datetime


def consent_step(
    status: str, *, launched: bool, archived: bool, source: str | None
) -> ConsentStep | None:
    """What the owner may do about this campaign's consent record right now."""
    if service.consent_recordable(status, launched=launched):
        return "record"
    if archived or source is None or source in REFUSED_CONSENT_SOURCES:
        return None
    return "confirm_again"


async def record_consent(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    consent_source: str,
    consent_collected_at: datetime,
) -> ConsentRecord | None:
    """Record it, or confirm it again on a started campaign. Returns the record it replaced on
    a started campaign, else None. The caller writes the audit row that names who did it."""
    row = (
        await session.execute(
            text(
                "SELECT status, launched_at IS NOT NULL, archived_at IS NOT NULL, "
                "consent_source, consent_collected_at FROM campaigns WHERE id = :cid "
                "FOR NO KEY UPDATE"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign")
    status, launched, archived, held_source, held_at = row
    if service.consent_recordable(str(status), launched=bool(launched)) or held_source is None:
        await service.declare_consent_provenance(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            consent_source=consent_source,
            consent_collected_at=consent_collected_at,
        )
        return None
    if archived:
        raise ProblemError.conflict(
            "campaign_archived",
            "This campaign is archived. Restore it first.",
            remediation="Restore the campaign, then confirm the consent.",
        )
    source, collected_at = service._validated_provenance(consent_source, consent_collected_at)
    if source in REFUSED_CONSENT_SOURCES or held_source in REFUSED_CONSENT_SOURCES:
        raise ProblemError.business_rule(
            "consent_source_refused",
            service.PURCHASED_LIST_REASON,
            remediation="If this list was bought, stop the campaign.",
        )
    assert source is not None and collected_at is not None  # both are given on this path
    if collected_at <= held_at:
        on = held_at.astimezone(IST)
        raise ProblemError.business_rule(
            "consent_not_newer",
            "This campaign has started, so its consent can only be confirmed with a newer date "
            f"than the one on record, {on.day} {on:%b %Y}.",
            remediation="Ask the people on the list again, then record that date.",
        )
    await session.execute(
        text(
            # What held it back is gone, so it calls at the next tick rather than a minute on.
            "UPDATE campaigns SET consent_source = :source, consent_collected_at = :at, "
            "dial_held_until = NULL, updated_at = now() WHERE id = :cid"
        ),
        {"source": source, "at": collected_at, "cid": campaign_id},
    )
    await write_audit(
        session,
        action=SUPERSEDED_ACTION,
        tenant_id=tenant_id,
        object_type=SUPERSEDED_OBJECT,
        object_id=f"{campaign_id}:{held_source}:{held_at.isoformat()}",
    )
    return ConsentRecord(source=str(held_source), collected_at=held_at)


__all__ = [
    "SUPERSEDED_ACTION",
    "SUPERSEDED_OBJECT",
    "ConsentRecord",
    "ConsentStep",
    "consent_step",
    "record_consent",
]
