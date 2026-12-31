"""Whom one campaign rings, on an account whose calls were read as calls to other businesses.

A company that sells to clinics rings clinic owners, and may one day ring patients. Its
description is read once for the whole account (`first_run/reading`), and by that alone no
campaign of it carried the health and danger rules (`business_fit.PUBLIC_RAILS`). So each campaign
is read by its own words (`workers/campaign_people`), and the rules come off only the ones to other
businesses (D-1373). One nobody has read yet keeps them: a clinic's owner asked once whether they
are hurt is a smaller fault than an ill person told nothing.

The answer is kept in `campaigns.script_heal_fixed`, beside the other readings of the script, with
the words it was read from: a changed main task is read again.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass, replace
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.business_fit import PUBLIC_RAILS, BusinessFit
from apps.api.first_run.reading import PeopleKind, people_kind_of, stored_reading

#: The key in `campaigns.script_heal_fixed`: `{"kind": PeopleKind, "of": digest of the words}`.
PEOPLE_READ_KEY: Final = "people_read"

_SQL: Final = (
    "SELECT c.name, c.purpose, c.goal, c.main_task, "
    f"c.script_heal_fixed->'{PEOPLE_READ_KEY}' AS held, r.reading, r.brief "
    "FROM campaigns c LEFT JOIN first_runs r ON r.tenant_id = c.tenant_id WHERE c.id = :c"
)


@dataclass(frozen=True, slots=True)
class CampaignPeople:
    #: What the campaign is for, in its owner's words; "" when they have said nothing yet.
    words: str
    name: str
    #: What `words` were read as, or None while nobody has read these words.
    kind: PeopleKind | None
    #: Whom the account's description says its calls are to.
    account_people: str

    @property
    def digest(self) -> str:
        return words_digest(self.words)

    @property
    def public(self) -> bool:
        """Whether the public may be on its calls. Words that do not say leave the account's own
        reading standing, as an unread campaign with no words does."""
        if not self.words:
            return False
        return self.kind in (None, "public", "both")


def words_digest(words: str) -> str:
    return hashlib.sha256(words.encode()).hexdigest()


def _same_as_described(task: str, reading: Any, brief: str) -> bool:
    """Whether the campaign's task is still the one the account's description gave it
    (`first_run/work.main_task_of`), whose reading already says whom it rings."""
    from apps.api.first_run.work import ANSWERS_LEAD

    words = task.partition(f"\n\n{ANSWERS_LEAD}\n")[0].strip()
    return bool(words) and any(
        said.strip().startswith(words) for said in (stored_reading(reading).goal(), brief)
    )


async def campaign_people(session: AsyncSession, campaign_id: UUID) -> CampaignPeople | None:
    """Whom this campaign rings as far as it has been read; None for one that is not there."""
    row = (await session.execute(text(_SQL), {"c": campaign_id})).first()
    if row is None:
        return None
    task = str(row.main_task or "").strip()
    words = task or "\n".join(str(part).strip() for part in (row.goal, row.purpose) if part)
    kind: PeopleKind | None = None
    if task and _same_as_described(task, row.reading, str(row.brief or "")):
        kind = stored_reading(row.reading).people_kind
    elif isinstance(row.held, Mapping) and row.held.get("of") == words_digest(words):
        kind = people_kind_of(row.held.get("kind"))
    return CampaignPeople(
        words=words,
        name=str(row.name or ""),
        kind=kind,
        account_people=stored_reading(row.reading).people,
    )


def asks_whom(fit: BusinessFit) -> bool:
    """Whether it matters whom a campaign of this business rings: its trade brings rules to a call
    with the public, and the account was read as ringing other businesses."""
    return not fit.calls_the_public and bool(PUBLIC_RAILS & (fit.sensitive or frozenset()))


async def fit_for_campaign(
    session: AsyncSession, fit: BusinessFit, campaign_id: UUID
) -> BusinessFit:
    """`fit` knowing whether this campaign rings the public (`BusinessFit.rings_the_public`)."""
    if not asks_whom(fit):
        return fit
    people = await campaign_people(session, campaign_id)
    return replace(fit, rings_the_public=people is not None and people.public)


__all__ = [
    "PEOPLE_READ_KEY",
    "CampaignPeople",
    "asks_whom",
    "campaign_people",
    "fit_for_campaign",
    "words_digest",
]
