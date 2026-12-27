"""Close alarm episodes that have gone quiet, and say so once (D-591).

WHY A SWEEP AND NOT A TIMER. `core/alerting.py` mails a `page` on the occurrence that
OPENS an episode and on no other, which is the whole fix for the twenty-six-message
`fx_rate_stale` thread. That rule has a consequence somebody has to pay for: an episode
that never closes is a code that can never mail again. Nothing in the process knows when a
condition has STOPPED — the absence of an alert is not an event, and no callback fires on
it — so the only thing that can notice is a clock looking at `last_seen_at`.

**A CLEAR IS WORTH A MESSAGE OF ITS OWN.** "The FX feed is back" and "the archiver is
succeeding again" are things the person who was woken at 3am is owed; an alerting system
that only ever tells you about onsets leaves every incident open in the reader's head. One
message, to the same mailbox, and only for an episode that actually WOKE somebody — a `page`
that was emailed. Clearing an `attention` or a `record` silently is the point of those
rungs, and mailing a clear for something whose onset was never mailed would be the
noise this decision exists to remove, arriving from the other direction.

**THE QUIET PERIOD IS FOUR FLUSH WINDOWS** (`ALERT_CLEAR_AFTER_S`, an hour, against
`ALERT_REPEAT_INTERVAL_S`'s fifteen minutes). An ongoing condition refreshes `last_seen_at`
on every flush, so an hour of silence is four missed refreshes rather than a jitter — and
closing early is the failure that costs something, because the next occurrence would then
open a fresh episode and mail again, which is the storm coming back one hour at a time.

**IT IS NOT A RETENTION SWEEP.** Closed episodes stay on `/admin/ops/alerts` until
`workers/retention.prune_reliability_tables` forgets them with the other never-tenant-scoped
infra tables. "It cleared" and "it is old enough to forget" are different clocks.
"""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import text

from apps.api.core import transport
from apps.api.core.alarm_severity import (
    MAIL_AT_MOST_EVERY_S,
    mail_at_most_every,
    repeat_while_open,
)
from apps.api.core.alert_email import EpisodeView, compose_alert, compose_clear
from apps.api.core.alert_records import named_clients
from apps.api.core.alerting import (
    ALERT_BUDGET_PER_HOUR,
    ALERT_CLEAR_AFTER_S,
    ALERT_REPEAT_INTERVAL_S,
    AlertNotice,
)
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.core.transport import EmailPurpose
from apps.api.db.session import untenanted_session

log = get_logger(__name__)

#: How many episodes one tick will close and announce. A bound rather than an unbounded
#: UPDATE for `_sweep_in_batches`' reason one module over: a tick that finds a thousand
#: episodes has met something structural, and a thousand emails is the failure mode this
#: whole decision exists to prevent. What it does not reach this tick it reaches the next.
CLEAR_BATCH = 50

#: Closes every episode whose last observation is older than the quiet period, and hands
#: back exactly what a clear notice needs. ONE statement: `RETURNING` on the UPDATE means
#: there is no window between choosing the rows and claiming them, so two workers running
#: this tick cannot both announce the same clear.
_CLOSE_SQL = """
WITH picked AS MATERIALIZED (
    SELECT id FROM platform_alerts
    WHERE cleared_at IS NULL
      AND last_seen_at < now() - make_interval(secs => CASE WHEN severity = 'page'
          AND NOT emailed THEN CAST(:unsent_s AS double precision) ELSE :quiet_s END)
    ORDER BY last_seen_at
    LIMIT :batch
    FOR UPDATE SKIP LOCKED
)
UPDATE platform_alerts SET cleared_at = now()
WHERE id IN (SELECT id FROM picked)
RETURNING code, stage, severity, service, occurrences, emailed, first_seen_at, last_seen_at, ids
"""


async def sweep_alert_clears(ctx: dict[str, Any]) -> str:
    """Close quiet episodes; mail one line for each that had woken somebody.

    Counts and codes only in the log line. An alarm CODE is ours and carries no personal
    data (hard rule 6 is satisfied at the write, in `core/alert_records.py`), but the
    `detail` on the row is not read here at all and the `ids` only for the client's name — a
    clear notice says that a condition ended, and its particulars are on the console screen.
    """
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(_CLOSE_SQL),
                {
                    "quiet_s": ALERT_CLEAR_AFTER_S,
                    "unsent_s": UNSENT_KEPT_S
                    if get_settings().alerts_email
                    else ALERT_CLEAR_AFTER_S,
                    "batch": CLEAR_BATCH,
                },
            )
        ).all()
    # Leaving the block commits the closes before any notice is mailed, so a mail that
    # fails cannot reopen an episode and a second worker cannot announce it again.

    announced = 0
    for row in rows:
        # Only an episode that actually MAILED gets a clear. See the module docstring. A
        # capped code's quiet hour says nothing about its condition, so it gets none.
        if row.emailed and mail_at_most_every(row.code) is None:
            announced += int(await _announce_clear(row))
    totals = {
        "cleared": len(rows),
        "announced": announced,
        "codes": sorted({row.code for row in rows}),
    }
    log.info("alert_episodes_cleared", extra=totals)
    return json.dumps(totals)


async def _announce_clear(row: Any) -> bool:
    """The cleared mail (`core/alert_email.compose_clear`), on the onset's transport.

    Returns whether it landed. Best effort — a clear notice that cannot be sent is a log line,
    never an exception that leaves the rest of the batch unannounced.
    """
    settings = get_settings()
    recipient = settings.alerts_email or None
    if not recipient:
        return False
    try:
        # Composed inside the guard: the episodes are already committed closed, so a mail
        # that cannot be built must cost this one notice, not the rest of the batch.
        message = compose_clear(
            row,
            app_env=settings.app_env,
            status=f"no further occurrence for {ALERT_CLEAR_AFTER_S / 60:.0f} minutes",
            recovered=False,
            clients=await asyncio.to_thread(named_clients, row.ids),
        )
        # Off the event loop: `send` is blocking socket I/O (smtplib, or a sync httpx
        # POST) and this job shares its loop with the outbox and dispatch ticks.
        return await asyncio.to_thread(
            transport.get_transport(EmailPurpose.OPERATOR).send,
            to=recipient,
            subject=message.subject,
            body=message.text,
            html=message.html,
        )
    except Exception as exc:  # pragma: no cover - transport failures are logged, not raised
        log.warning("alert_clear_notice_failed", extra={"error": type(exc).__name__})
        return False


#: How long a `page` nobody could be mailed stays open to be mailed late.
UNSENT_KEPT_S = 24 * 3600.0
#: Older than the delivery thread's own two tries.
UNSENT_FROM_S = 300.0
#: A tick's share, under the hourly budget of the onsets (`alerting.ALERT_BUDGET_PER_HOUR`).
UNSENT_BATCH = 1

_UNSENT_SQL = """
WITH picked AS MATERIALIZED (
    SELECT id FROM platform_alerts
    WHERE cleared_at IS NULL AND severity = 'page' AND NOT emailed
      AND first_seen_at < now() - make_interval(secs => :from_s)
      AND code <> ALL (CAST(:capped AS text[]))
    ORDER BY first_seen_at
    LIMIT :batch
    FOR UPDATE SKIP LOCKED
)
UPDATE platform_alerts SET emailed = true, emailed_at = now()
WHERE id IN (SELECT id FROM picked)
RETURNING id, code, stage, severity, service, detail, ids, occurrences, first_seen_at, last_seen_at
"""


async def mail_unsent_pages(ctx: dict[str, Any]) -> str:
    """Mail the alarms whose mail could not leave when they were raised.

    `alerting._deliver` tries twice within seconds. For a condition that goes on, the next
    occurrence mails; an alarm about one event has no next one, so with the mail service or our
    own network away at that moment nobody ever heard of it. Claimed before it is sent, so two
    workers cannot both send it, and handed back when it does not leave."""
    del ctx
    settings = get_settings()
    if not settings.alerts_email:
        return "no_recipient"
    asked = {
        "from_s": UNSENT_FROM_S,
        "capped": list(MAIL_AT_MOST_EVERY_S),
        "batch": UNSENT_BATCH,
    }
    async with untenanted_session() as session:
        rows = (await session.execute(text(_UNSENT_SQL), asked)).all()
    sent = 0
    for row in rows:
        if await _mail_late(row, to=settings.alerts_email, app_env=settings.app_env):
            sent += 1
            log.info("alert_mailed_late", extra={"code": row.code})
            continue
        async with untenanted_session() as session:
            await session.execute(
                text("UPDATE platform_alerts SET emailed = false, emailed_at = NULL WHERE id = :i"),
                {"i": row.id},
            )
    return f"sent={sent} of {len(rows)}"


async def _mail_late(row: Any, *, to: str, app_env: str) -> bool:
    try:
        message = compose_alert(
            AlertNotice(
                stage=row.stage,
                code=row.code,
                severity=row.severity,
                detail=row.detail,
                ids={str(k): str(v) for k, v in (row.ids or {}).items()},
                suppressed=0,
                rate_limited=0,
            ),
            service=row.service,
            app_env=app_env,
            episode=EpisodeView(
                first_seen_at=row.first_seen_at,
                last_seen_at=row.last_seen_at,
                occurrences=row.occurrences,
            ),
            now=datetime.now(UTC),
            repeat_window_s=ALERT_REPEAT_INTERVAL_S,
            rate_budget_per_hour=ALERT_BUDGET_PER_HOUR,
            reminder_every_s=repeat_while_open(row.code),
        )
        return await asyncio.to_thread(
            transport.get_transport(EmailPurpose.OPERATOR).send,
            to=to,
            subject=message.subject,
            body=message.text,
            html=message.html,
        )
    except Exception as exc:
        log.warning("alert_late_mail_failed", extra={"code": row.code, "error": type(exc).__name__})
        return False


__all__ = ["CLEAR_BATCH", "mail_unsent_pages", "sweep_alert_clears"]
