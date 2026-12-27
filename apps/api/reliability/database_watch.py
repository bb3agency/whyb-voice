"""Whether the database answers, said by the api while nothing else can say it.

With PostgreSQL away no page loads and no job runs, and `/healthz/live` still answers, so
`workers/site_watch` sees a healthy api. Every crash in a route is an `attention` alarm, which is a
row in that same database. The one mail that came, ten minutes later, was
`background_jobs_stopped`, and its cure is to restart the workers.

The mail needs nothing of the database: `alerting._handle` sends a `page` it could not record. For
the same reason nothing remembers that it was sent, so the reminder's hour is kept here.
"""

from __future__ import annotations

import time
from typing import Final

from apps.api.core.alert_records import sync_dsn
from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.health import in_time
from apps.api.core.logging import get_logger

log = get_logger(__name__)

ALARM: Final = "database_unreachable"
#: Longer than a restart or an update of PostgreSQL takes, and one look more.
AWAY_FOR_S: Final = 110.0
REMIND_EVERY_S: Final = 3600.0

#: Since when it has not answered this process, None while it does.
_away_since: float | None = None
_told_at: float | None = None
#: Whether the alarm may be open; None until a first answer, as another process may have raised it.
_open: bool | None = None


async def _ask() -> None:
    """On a connection of its own: a pool whose connections are all in use is `database_busy`, and
    restarting PostgreSQL is not its cure."""
    import psycopg

    async with await psycopg.AsyncConnection.connect(
        sync_dsn() or "", connect_timeout=2, autocommit=True
    ) as connection:
        await connection.execute("SELECT 1")


async def database_away() -> bool:
    """Ask once. True while it does not answer, telling the operator once that has lasted."""
    global _away_since, _told_at, _open
    now = time.monotonic()
    try:
        await in_time(_ask())
    except Exception as exc:
        wrong = type(exc).__name__
        log.warning("database_unanswered", extra={"error": wrong})
        if _away_since is None:
            _away_since = now
        away = now - _away_since
        if away >= AWAY_FOR_S and (_told_at is None or now - _told_at >= REMIND_EVERY_S):
            _told_at, _open = now, True
            alert(
                "WORKER_STALL",
                ALARM,
                detail=f"PostgreSQL has not answered for {away / 60:.0f} minutes ({wrong}). "
                "No page loads, nothing is saved, and no background job runs",
            )
        return True
    _away_since = _told_at = None
    if _open is not False:
        resolve_alert("WORKER_STALL", ALARM)
        _open = False
    return False


def forget() -> None:
    """What this process has seen. For tests."""
    global _away_since, _told_at, _open
    _away_since = _told_at = _open = None


__all__ = ["ALARM", "AWAY_FOR_S", "REMIND_EVERY_S", "database_away", "forget"]
