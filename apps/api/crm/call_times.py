"""When a call happened, and "since then" said so that an index serves it. Imports nothing, so
every module that reads calls can."""

from __future__ import annotations

from typing import Final

#: When a call happened, for filtering and ordering the log: when it connected, else when it
#: was placed or arrived. On `started_at` alone a call still ringing, and one nobody
#: answered, fell outside every date range and sorted below the whole history.
CALL_AT: Final = "COALESCE(c.started_at, c.created_at)"


def called_since_sql(bound: str) -> str:
    """`CALL_AT >= bound` (an SQL expression), said over the two columns themselves. PostgreSQL
    does not take the COALESCE as an index condition under row security, so a read of the last
    days written with it reads every call the account has; this one is served by
    `ix_calls_tenant_started`."""
    return f"(c.started_at >= {bound} OR (c.started_at IS NULL AND c.created_at >= {bound}))"


CALLED_SINCE_SQL: Final = called_since_sql(":since")

__all__ = ["CALLED_SINCE_SQL", "CALL_AT", "called_since_sql"]
