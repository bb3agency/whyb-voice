"""`record_email_event`: one Resend delivery outcome applied to `email_suppressions` (D-1130).

Queued by `apps/api/notifications/resend_hook_routes.py` after the signature and the inbox
claim. An address moving into a blocking state raises `email_address_bouncing`, because from
then on the emails to it are skipped at send time and somebody should know whose they were.

Ids, domains and codes only in every log line (hard rule 6).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import ladder_delay_s

from apps.api.campaigns.engine_numbers import live_tenants
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.notifications.email_events import (
    Outcome,
    account_addresses,
    apply_outcome,
    outcomes,
)
from apps.api.reliability.service import mark_inbox_failed, mark_inbox_processed
from apps.api.reliability.service_refusals import doubt
from apps.workers.fleet_walk import WalkBudget

log = get_logger(__name__)

_RETRY_AFTER_S: Final = (30.0, 120.0)

_STATE_WORDS: Final = {
    "hard_bounce": "a hard bounce",
    "complaint": "a spam complaint",
    "suppressed": "a suppression",
}


async def _close_inbox(inbox_id: str | None) -> None:
    if not inbox_id:
        return
    async with untenanted_session() as session:
        await mark_inbox_processed(session, row_id=UUID(inbox_id))


async def _fail_inbox(inbox_id: str | None, *, error: str) -> None:
    if not inbox_id:
        return
    try:
        async with untenanted_session() as session:
            await mark_inbox_failed(session, row_id=UUID(inbox_id), error=error)
    except Exception:
        log.exception("email_event_inbox_unmarked")


def _domain(address: str) -> str:
    return address.rpartition("@")[2] or "unknown"


def _raise_bouncing(outcome: Outcome, state: str) -> None:
    alert(
        "WORKER_DELIVERY",
        "email_address_bouncing",
        detail=(
            f"our email provider reported {_STATE_WORDS.get(state, state)} for an address at "
            f"{_domain(outcome.address)} ({outcome.purpose or 'unknown'} email); emails to it "
            "are skipped until it clears or its owner asks to try again"
        ),
        state=state,
        purpose=outcome.purpose or "unknown",
        recipient_domain=_domain(outcome.address),
    )


async def _tell_warnings(kind: str, email_id: str | None) -> None:
    """One of our warnings to an admin arrived, or did not and goes another way (D-1169). The
    address's own record does not wait on it: one that fails here is logged and left as sent."""
    if not email_id:
        return
    try:
        from apps.workers.service_warnings import heard_from_resend

        await heard_from_resend(kind, email_id)
    except Exception as exc:
        log.warning("service_warning_report_not_kept", extra={"error": type(exc).__name__})


async def record_email_event(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    event = payload.get("event")
    if not isinstance(event, dict):
        return "malformed"
    inbox_id = payload.get("inbox_id")
    kind = str(event.get("type"))
    data = event.get("data")
    email_id = data.get("email_id") if isinstance(data, dict) else None
    if kind == "email.failed":
        log.warning("email_failed_at_provider", extra={"provider_email_id": email_id})
        # A used-up quota is one of its reasons, so what is left is read again.
        await doubt("resend")
        await _tell_warnings(kind, email_id)
        await _close_inbox(inbox_id)
        return "noted"
    moved = outcomes(event, get_settings())
    attempt = job_try(ctx)
    blocked: list[tuple[Outcome, str]] = []
    try:
        async with untenanted_session() as session:
            for outcome in moved:
                applied = await apply_outcome(session, outcome)
                if applied.newly_blocked and applied.after is not None:
                    blocked.append((outcome, applied.after))
    except Exception as exc:
        # Resend was answered 200, so this job's retries are the only ones; the inbox row
        # stays open across them and is marked `failed` when the last gives up.
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc
        await _fail_inbox(inbox_id, error=type(exc).__name__)
        alert(
            "WORKER_TERMINAL",
            "email_event_not_applied",
            detail=(
                f"a {kind} event from our email provider failed {attempt} time(s) "
                f"({type(exc).__name__}) and was dropped"
            ),
            event=kind,
        )
        return "abandoned"
    await _tell_warnings(kind, email_id)
    await _close_inbox(inbox_id)
    for outcome, state in blocked:
        _raise_bouncing(outcome, state)
    log.info(
        "email_event_recorded",
        extra={"event": kind, "addresses": len(moved), "newly_blocked": len(blocked)},
    )
    return f"applied:{len(moved)}"


#: When Resend has given up repeating an event: the waits it lists add up to 27 h 35 min
#: (resend.com/docs/webhooks/retries-and-replays, read 20 Dec 2026). Until then a lifted block's
#: row is what tells an old bounce arriving late from a new one.
RESEND_REPEATS_FOR: Final = timedelta(hours=28)
#: After `prune_reliability_tables`, on a minute no other fleet-wide walk uses.
EMAIL_BLOCK_MINUTE: Final = 20


async def forget_email_blocks(ctx: dict[str, Any]) -> str:
    """Nightly. An address leaves `email_suppressions` once its block is lifted, or once nobody we
    write to has it: no account that still stands (`live_tenants` leaves out an erased one) and no
    operator. Forgetting one too many costs one email, which Resend reports on again."""
    del ctx
    async with untenanted_session() as session:
        lifted = rowcount_of(
            await session.execute(
                text("DELETE FROM email_suppressions WHERE state = 'cleared' AND cleared_at < :at"),
                {"at": datetime.now(UTC) - RESEND_REPEATS_FOR},
            )
        )
        rows = await session.execute(text("SELECT address FROM email_suppressions"))
        unclaimed = {str(a) for a in rows.scalars()}
        operators = await session.execute(
            text(
                "SELECT lower(btrim(email)) FROM admin_users "
                "WHERE email IS NOT NULL AND deactivated_at IS NULL"
            )
        )
        unclaimed -= {str(a) for a in operators.scalars()}
    budget = WalkBudget()
    for tenant_id in await live_tenants() if unclaimed else []:
        if budget.spent():
            # An address an unread account may hold is never forgotten.
            alert(
                "WORKER_STALL",
                "email_block_sweep_incomplete",
                detail="not every account could be read in time, so no unused address was "
                "forgotten; it runs again tomorrow",
            )
            return f"lifted:{lifted} unread"
        async with tenant_session(tenant_id) as session:
            unclaimed -= await account_addresses(session, tenant_id)
        if not unclaimed:
            break
    if unclaimed:
        async with untenanted_session() as session:
            await session.execute(
                text("DELETE FROM email_suppressions WHERE address = ANY(:gone)"),
                {"gone": sorted(unclaimed)},
            )
    log.info("email_blocks_forgotten", extra={"lifted": lifted, "unused": len(unclaimed)})
    return f"lifted:{lifted} unused:{len(unclaimed)}"


__all__ = ["EMAIL_BLOCK_MINUTE", "RESEND_REPEATS_FOR", "forget_email_blocks", "record_email_event"]
