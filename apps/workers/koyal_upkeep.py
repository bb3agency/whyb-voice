"""What Plivo holds and says of our Koyal voices, kept in step (D-1174): each client's pronunciation
dictionary, the model every request names, and the characters billed.

Nothing here is on a call's way. A dictionary that cannot be saved is left out of calls
(`engine/koyal_dictionaries`), and the voice speaks without it.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared import koyal_speech
from whyb_shared.backoff import ladder_delay_s

from apps.api.billing.display import display_count
from apps.api.billing.koyal_usage import gap_pct, read_today
from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session
from apps.api.engine import koyal_dictionaries as dictionaries
from apps.api.engine import koyal_voices
from apps.api.engine.clear_companies import KOYAL
from apps.api.engine.opening_promises import have_dictionary_synced, have_koyal_openings_made
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

#: Minutes no other fleet-wide walk fires in.
UPKEEP_MINUTE: Final = 7
USAGE_HOUR: Final = 4
USAGE_MINUTE: Final = 50
_RETRY_AFTER_S: Final = (30, 120, 600)


def _episode(tenant_id: UUID) -> str:
    return f"koyal-dictionary:{tenant_id}"


async def sync_koyal_dictionary(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Bring one client's dictionary up to what its agents teach, then ask for the openings that
    were waiting for it. They are asked for after a failure too, and are then made without it."""
    tenant_id = UUID(str(payload["tenant_id"]))
    try:
        outcome = await dictionaries.bring_up(tenant_id)
    except ProblemError as exc:
        await have_koyal_openings_made(tenant_id)
        full = exc.code == dictionaries.FULL_CODE
        attempt = job_try(ctx)
        if not full and attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc
        if full:
            alert(
                "CORE_LOGIC",
                "koyal_dictionaries_full",
                detail=f"Plivo keeps {dictionaries.MOST_DICTIONARIES} pronunciation dictionaries "
                "for our account and all are taken, so one more client's names are said without "
                "one. Our own spelling of each name still reaches the voice.",
            )
            return "full"
        alert(
            "CORE_LOGIC",
            "koyal_dictionary_failed",
            detail="Plivo did not take one client's list of names, so the voice speaks without "
            f"it ({exc.code}). It is tried again every hour.",
            episode=_episode(tenant_id),
            tenant_id=str(tenant_id),
        )
        return "failed"
    resolve_alert("CORE_LOGIC", "koyal_dictionary_failed", episode=_episode(tenant_id))
    if outcome != "busy":
        await have_koyal_openings_made(tenant_id)
    return outcome


async def _check_the_model() -> None:
    if await koyal_voices.model_listed():
        resolve_alert("CORE_LOGIC", "koyal_model_gone")
        return
    alert(
        "CORE_LOGIC",
        "koyal_model_gone",
        detail=f"Plivo no longer lists {koyal_speech.MODEL}, the voice model our calls ask for. "
        "When it stops answering, calls on a Koyal voice speak in the Sarvam stand-in. Read "
        "Plivo's Models page and change the model in our code.",
    )


async def koyal_upkeep(ctx: dict[str, Any]) -> str:
    """Hourly: is our model still there, and does each client's dictionary stand as it should?"""
    if not KOYAL.key_saved():
        return "off"
    try:
        await _check_the_model()
        ours, _ = await dictionaries.at_plivo()
    except ProblemError as exc:
        attempt = job_try(ctx)
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc
        # The hourly read of the same account's voices is what tells an operator.
        log.warning("koyal_upkeep_unread", extra={"reason": exc.code})
        return "unread"
    async with admin_session() as session:
        tenants: list[UUID] = list(
            (await session.execute(text("SELECT id FROM organizations ORDER BY id"))).scalars()
        )
    asked = crashed = 0
    async for tenant_id in resumed_walk("koyal_upkeep", tenants, WalkBudget()):
        try:
            if await dictionaries.behind(tenant_id, ours):
                async with tenant_session(tenant_id) as session:
                    await have_dictionary_synced(session, tenant_id)
                asked += 1
        except Exception as exc:
            # Raised here it would end the walk, and the next one begins at the client whose
            # turn raised, so nobody after it would have their names brought up again.
            crashed += 1
            log.warning(
                "koyal_upkeep_tenant_failed",
                extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
            )
    here = set(tenants)
    dropped = 0
    try:
        for one in ours:
            dropped += await dictionaries.drop_if_nobodys(one, known=one.owner in here)
    except ProblemError as exc:
        # What is left is taken away in an hour.
        log.warning("koyal_dictionary_not_deleted", extra={"reason": exc.code})
    if crashed:
        raise RuntimeError(f"{crashed} client(s) could not have their names checked")
    return f"asked:{asked},dropped:{dropped}"


async def compare_koyal_usage(ctx: dict[str, Any]) -> str:
    """Each morning, while the lines are quiet: what Plivo billed since yesterday, beside ours."""
    if not KOYAL.key_saved():
        return "off"
    try:
        found = await read_today(datetime.now(UTC))
    except ProblemError as exc:
        attempt = job_try(ctx)
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc
        raise
    row = found.row
    if row.billed is None or row.ours is None:
        return row.outcome
    if not row.apart:
        resolve_alert("CORE_LOGIC", "koyal_usage_variance")
        return "within"
    alert(
        "CORE_LOGIC",
        "koyal_usage_variance",
        detail=f"In the day to {row.day.isoformat()} Plivo billed "
        f"{display_count(row.billed)} characters of Koyal speech and we recorded "
        f"{display_count(row.ours)}: {gap_pct(row.billed, row.ours)}% apart, more "
        f"than the {get_settings().koyal_usage_tolerance_pct}% allowed. The delay measure's own "
        "lines are billed and in no record of ours. More than that is speech nobody recorded, or "
        "somebody else using the account's token.",
    )
    return "apart"


__all__ = [
    "UPKEEP_MINUTE",
    "USAGE_HOUR",
    "USAGE_MINUTE",
    "compare_koyal_usage",
    "koyal_upkeep",
    "sync_koyal_dictionary",
]
