"""Forms linked to campaigns (D-1416): new answers of Google Forms, whoever is too late to call, and
the people of a campaign that ended.

* `linked_form_tick`: every minute, each account with a sheet whose turn has come or somebody whose
  time to be called passed.
* `read_form_sheet`: one look at one sheet.
* `call_form_people`: a campaign ended; the people its forms brought and it never called are the
  account's own to call.
"""

from __future__ import annotations

import time
from datetime import timedelta
from functools import partial
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.campaigns import forms
from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session
from apps.api.ingest import form_intake, form_sheets
from apps.api.ingest.service import IngestConfig, call_from_the_account, load_config
from apps.api.tenancy.members import account_is_open
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

#: One look at one sheet.
READ_JOB: Final = "read_form_sheet"
assert READ_JOB == form_sheets.READ_JOB

TICK_SECOND: Final = 40
#: Under the minute between two ticks; what is not reached is first at the next one.
TICK_BUDGET: Final = timedelta(seconds=45)
#: One look stops here, well inside a job's time; the rows left are the next look's.
LOOK_BUDGET: Final = timedelta(seconds=150)


async def linked_form_tick(ctx: dict[str, Any]) -> str:
    del ctx
    async with admin_session() as directory:
        tenants = (
            (await directory.execute(text("SELECT scanned_tenant_id FROM linked_form_scan()")))
            .scalars()
            .all()
        )
    looks = late = failed = 0
    async for tenant in resumed_walk("linked_forms", tenants, WalkBudget(TICK_BUDGET), key=str):
        try:
            due, passed = await _one_account(UUID(str(tenant)))
        except Exception as exc:
            failed += 1
            log.warning(
                "linked_form_tick_tenant_failed",
                extra={"tenant_id": str(tenant), "error": type(exc).__name__},
            )
            continue
        looks += due
        late += passed
    return f"looks={looks} late={late} failed={failed}"


async def _one_account(tenant_id: UUID) -> tuple[int, int]:
    async with tenant_session(tenant_id) as session:
        late = await forms.leave_out_late(session, tenant_id=tenant_id)
        if not await account_is_open(session, tenant_id):
            return 0, late
        due = (
            await session.execute(
                text(
                    "SELECT f.webhook_id, f.next_read_at FROM form_sheets f "
                    "JOIN inbound_webhooks w ON w.id = f.webhook_id "
                    "WHERE w.active AND f.next_read_at <= now() "
                    "AND (f.held_until IS NULL OR f.held_until < now()) ORDER BY f.next_read_at"
                )
            )
        ).all()
    minute = int(time.time()) // 60
    for webhook_id, _turn in due:
        await enqueue(
            READ_JOB,
            {"tenant_id": str(tenant_id), "webhook_id": str(webhook_id)},
            job_id=job_id_for(READ_JOB, str(webhook_id), str(minute)),
        )
    return len(due), late


async def read_form_sheet(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Take the answers this sheet has gained, each once."""
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    webhook_id = UUID(str(payload["webhook_id"]))
    async with tenant_session(tenant_id) as session:
        held = await form_sheets.hold(session, webhook_id)
        config = await load_config(session, webhook_id) if held is not None else None
    if held is None or config is None:
        return "not_its_turn"
    try:
        taken, more = await _take_new(config, held)
    except form_sheets.SheetAwayError:
        async with tenant_session(tenant_id) as session:
            await form_sheets.could_not_read(session, held, None)
        return "google_away"
    except form_sheets.SheetRefusedError as refused:
        async with tenant_session(tenant_id) as session:
            await form_sheets.could_not_read(session, held, refused.problem)
        log.warning(
            "form_sheet_unreadable",
            extra={"webhook_id": str(webhook_id), "reason": refused.problem},
        )
        return refused.problem
    async with tenant_session(tenant_id) as session:
        await form_sheets.let_go(session, held, more=more)
    return f"taken={taken} more={more}"


async def _take_new(config: IngestConfig, held: form_sheets.Held) -> tuple[int, bool]:
    """How many new answers were taken, and whether some are left for the next look."""
    started = time.monotonic()
    phone = config.mapping.get("phone")
    async with form_sheets.google() as client:
        async with tenant_session(config.tenant_id) as session:
            token = await form_sheets.token_of(
                session, tenant_id=config.tenant_id, credential_id=held.credential_id, client=client
            )
        grid = await form_sheets.whole_tab(
            spreadsheet_id=held.spreadsheet_id,
            worksheet=held.worksheet,
            token=token,
            client=client,
        )
        headers = form_sheets.checked(held, grid, phone if isinstance(phone, str) else None)
        async with tenant_session(config.tenant_id) as session:
            new = await form_sheets.not_taken(
                session, held.webhook_id, form_sheets.rows_by_time(grid)
            )
        most = get_settings().form_sheet_rows_at_once
        answers = (
            await form_sheets.as_shown(held, headers, new[:most], token=token, client=client)
            if new
            else []
        )
    taken = 0
    for answer in answers:
        if time.monotonic() - started > LOOK_BUDGET.total_seconds():
            return taken, True
        if await _take_one(config, answer):
            taken += 1
    return taken, len(new) > most


async def _take_one(config: IngestConfig, answer: form_sheets.Answer) -> bool:
    """One row, in a transaction of its own: a row we cannot take keeps nobody behind it waiting."""
    try:
        reading = await form_intake.learn(config, answer.fields)
        outcome = await form_intake.take(
            reading,
            answer.fields,
            event_key=f"sheet:{answer.key}",
            received_at=time.time(),
            submitted_at=answer.answered_at,
            beside=partial(
                form_sheets.write_down,
                tenant_id=config.tenant_id,
                webhook_id=config.id,
                key=answer.key,
            ),
        )
    except Exception as exc:
        log.warning(
            "form_sheet_row_failed",
            extra={"webhook_id": str(config.id), "error": type(exc).__name__},
        )
        if not (isinstance(exc, ProblemError) and exc.kind in form_intake.NOT_ABOUT_THE_ENTRY):
            alert(
                "WORKER_DELIVERY",
                "form_sheet_row_failed",
                detail=f"one answer of a Google Form could not be taken ({type(exc).__name__})",
                webhook_id=str(config.id),
            )
        return False
    return outcome == "accepted"


async def call_form_people(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Start the account's own calls to people a campaign that ended gave back. Each is a
    transaction; one whose Follow-up started before this job was retried is not started again."""
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    handing = UUID(str(payload["handing"]))
    started = 0
    for lead_id, source_id in payload["people"]:
        async with tenant_session(tenant_id) as session:
            started += await call_from_the_account(
                session,
                tenant_id=tenant_id,
                lead_id=UUID(str(lead_id)),
                source_id=UUID(str(source_id)) if source_id else None,
                handing=handing,
            )
    log.info(
        "form_people_to_account",
        extra={"campaign_id": str(payload["campaign_id"]), "started": started},
    )
    return f"started={started} of={len(payload['people'])}"


__all__ = ["TICK_SECOND", "call_form_people", "linked_form_tick", "read_form_sheet"]
