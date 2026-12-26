"""How many lines people ringing in need, from our own busiest hours (D-1210).

Every hour, off the dial's path. The busiest hour of the last four weeks, in calls on at once on
average, is taken through Erlang B at one caller in a hundred refused. The busiest hour rather than
a usual one: a line too many slows a campaign, a line too few turns a caller away.
`engine/line_capacity.Capacity.kept_for_callers` holds the answer to the operator's floor and to
half of the lines.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final

from sqlalchemy import text

from apps.api.core.logging import get_logger
from apps.api.db.session import untenanted_session
from apps.api.engine.erlang import lines_for

log = get_logger(__name__)

RESERVE_MINUTE: Final = 17
LOOKED_BACK: Final = timedelta(weeks=4)
REFUSED_AT_MOST: Final = 0.01
_MOST: Final = 5000


async def work_out_line_reserve(ctx: dict[str, Any]) -> str:
    del ctx
    async with untenanted_session() as session:
        busiest = (
            await session.execute(
                text(
                    "SELECT max(total) FROM (SELECT sum(seconds) / 3600 AS total "
                    "FROM inbound_call_hours(:since) GROUP BY hour) h"
                ),
                {"since": datetime.now(UTC) - LOOKED_BACK},
            )
        ).scalar()
        load = Decimal(busiest or 0)
        lines = lines_for(float(load), refused_at_most=REFUSED_AT_MOST, most=_MOST)
        await session.execute(
            text(
                "UPDATE call_capacity SET inbound_lines = :lines, inbound_busiest = :load, "
                "inbound_at = now(), updated_at = now() WHERE id = 1"
            ),
            {"lines": lines, "load": round(load, 3)},
        )
    log.info("line_reserve_worked_out", extra={"lines": lines, "busiest": float(load)})
    return f"lines={lines} busiest={load:.3f}"


__all__ = ["RESERVE_MINUTE", "work_out_line_reserve"]
