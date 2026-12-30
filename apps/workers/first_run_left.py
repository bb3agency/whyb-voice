"""Descriptions nobody has read: a draft written from one is put right (D-1357).

A description is read when it is saved (`first_run/reading`, D-1350), and what it asks for decides
the first work's goal, notes and script. One saved before that was built, or while no model could
answer, was never read: a company selling to clinics kept a draft campaign asking clinic owners for
their symptoms until somebody pressed Continue again (a real account, 30 Dec 2026).

The sweep looks at each open account in turn and asks for one reading where a draft waits on it.
The job reads the description and nothing else: the questions the owner saw, and their answers, stay
as they are. What follows is what follows any reading (`changed_words.carry`): only a draft whose
goal, notes and script are still ours is changed.
"""

from __future__ import annotations

import json
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.core.logging import get_logger
from apps.api.db.session import admin_session, tenant_session
from apps.api.first_run.models import MIN_BRIEF_CHARS
from apps.api.first_run.service import ensure_run
from apps.api.reliability.service import enqueue_outbox
from apps.workers import first_run
from apps.workers.fleet_walk import WalkCursor, rotating_page

log = get_logger(__name__)

JOB_NAME: Final = "read_first_run_left"
SWEEP_MINUTE: Final = 34
#: The accounts one look opens; the next goes on from the last of them.
CLIENTS_A_LOOK: Final = 50
#: How often one description is asked about: a model that cannot read it will not later either.
READINGS_MAX: Final = 3
#: Where the count is kept, on `first_runs.build_steps`.
_STEP: Final = "readings_asked"
_WALK: Final = "first_runs_unread"

_ACCOUNTS_SQL: Final = text(
    "SELECT id FROM organizations WHERE deleted_at IS NULL AND status IN ('onboarding', 'active') "
    "AND (CAST(:after AS uuid) IS NULL OR id > CAST(:after AS uuid)) ORDER BY id LIMIT :n"
)
#: A described run nobody has read, with a draft of its own that somebody may still be about to
#: use. Counted in the same statement, so two looks or two workers ask once.
_ASK_SQL: Final = text(
    "UPDATE first_runs r SET build_steps = build_steps || jsonb_build_object("
    f"'{_STEP}', coalesce((build_steps->>'{_STEP}')::int, 0) + 1), updated_at = now() "
    "WHERE length(btrim(coalesce(brief, ''))) >= :least AND reading = '{}'::jsonb "
    "AND questions_status <> 'writing' "
    f"AND coalesce((build_steps->>'{_STEP}')::int, 0) < :most "
    "AND r.updated_at < now() - interval '1 hour' AND ("
    "EXISTS (SELECT 1 FROM campaigns c WHERE c.id = r.campaign_id AND c.status = 'draft' "
    "AND c.archived_at IS NULL) OR EXISTS (SELECT 1 FROM inbound_lines l "
    "WHERE l.id = r.line_id AND l.published_at IS NULL AND l.archived_at IS NULL)) "
    "RETURNING r.id"
)


async def sweep_first_runs_unread(ctx: dict[str, Any]) -> str:
    """Ask for the reading of each description left unread behind a draft."""
    del ctx

    async def fetch(after: str | None, limit: int) -> list[UUID]:
        async with admin_session() as session:
            rows = await session.execute(_ACCOUNTS_SQL, {"after": after, "n": limit})
            return [UUID(str(row)) for row in rows.scalars()]

    asked = 0
    cursor = WalkCursor(_WALK)
    for tenant_id in await rotating_page(_WALK, fetch, limit=CLIENTS_A_LOOK):
        async with tenant_session(tenant_id) as session:
            run_id = await session.scalar(
                _ASK_SQL, {"least": MIN_BRIEF_CHARS, "most": READINGS_MAX}
            )
            if run_id is not None:
                await enqueue_outbox(
                    session,
                    job=JOB_NAME,
                    payload={"tenant_id": str(tenant_id), "run_id": str(run_id)},
                )
                asked += 1
        await cursor.reached_key(str(tenant_id))
    return f"asked={asked}"


async def read_first_run_left(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Read one description, and carry what it asks for to the draft written from it."""
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    run_id = UUID(str(payload["run_id"]))
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT r.brief, r.jobs, r.answers, o.vertical_template, o.name AS business "
                    "FROM first_runs r JOIN organizations o ON o.id = r.tenant_id "
                    "WHERE r.id = :id AND r.reading = '{}'::jsonb "
                    "AND r.questions_status <> 'writing'"
                ),
                {"id": run_id},
            )
        ).first()
    if row is None:
        return "not_pending"
    read = await first_run.read_and_ask(tenant_id, run_id, row)
    async with tenant_session(tenant_id) as session:
        before = await ensure_run(session, tenant_id=tenant_id)
        stored = (
            await session.execute(
                text(
                    "UPDATE first_runs SET reading = CAST(:reading AS jsonb), updated_at = now() "
                    "WHERE id = :id AND reading = '{}'::jsonb AND questions_status <> 'writing' "
                    "AND brief IS NOT DISTINCT FROM :brief RETURNING id"
                ),
                {
                    "id": run_id,
                    "brief": row.brief,
                    "reading": json.dumps(read.reading.stored() if read.reading.said else {}),
                },
            )
        ).first() is not None
        if stored and read.reading.said:
            await first_run.follow_the_reading(session, tenant_id=tenant_id, before=before)
        await first_run._meter(session, tenant_id, read.spent)
    outcome = "read" if stored and read.reading.said else "nothing_read"
    log.info("first_run_left_read", extra={"run_id": str(run_id), "outcome": outcome})
    return outcome


__all__ = ["JOB_NAME", "SWEEP_MINUTE", "read_first_run_left", "sweep_first_runs_unread"]
