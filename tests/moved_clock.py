"""A clock a test moves by hand, for our code and for Postgres together.

Most of what a campaign does over days is decided by comparing `now()` in a statement with an
instant Python wrote, so moving one of the two proves nothing. `MovedClock` moves both:

* Python: every loaded module of ours that holds the `datetime` class gets one whose `now` is
  moved. It still builds real `datetime` objects, so nothing downstream sees another type. The
  test file itself is loaded under its bare name and keeps the real one: it asks `clock.now`.
* Postgres: a `now()` of our own in a schema of its own, put before `pg_catalog` on the search path
  of each transaction this process opens. The offset is a setting of that transaction, so no other
  connection and no other test sees it. A column default was bound to the real `now()` when the
  table was made; what the code under test writes names `now()` itself.

Redis keeps its own time: a test whose steps are longer than a lease or a hold clears those itself.
"""

from __future__ import annotations

import datetime as _datetime
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.orm import Session
from whyb_shared.config import Settings

_REAL = _datetime.datetime
_OURS = ("apps.", "whyb_shared.", "tests.")
_MAKE_SQL = (
    "CREATE SCHEMA IF NOT EXISTS moved_clock",
    *(
        f"CREATE OR REPLACE FUNCTION moved_clock.{name}() RETURNS timestamptz LANGUAGE sql "
        f"{kind} AS $$ SELECT pg_catalog.{name}() + make_interval(secs => "
        "coalesce(nullif(current_setting('moved_clock.by', true), ''), '0')::float8) $$"
        for name, kind in (("now", "STABLE"), ("clock_timestamp", "VOLATILE"))
    ),
    "GRANT USAGE ON SCHEMA moved_clock TO PUBLIC",
)


async def make_moved_clock() -> None:
    """The schema `moved_clock` needs, as the database's owner. It stays: a function nobody has on
    their search path changes nothing."""
    url = Settings().alembic_database_url
    assert url, "ALEMBIC_DATABASE_URL required: the application role owns no schema"
    engine = create_async_engine(url)
    try:
        async with engine.begin() as connection:
            for statement in _MAKE_SQL:
                await connection.execute(text(statement))
    finally:
        await engine.dispose()


async def forget_moved_days() -> None:
    """Takes the audit entries of a moved clock away, once it is back. No entry there may be dated
    before the one it follows (`compliance/audit.write_audit`), so with one left every later test's
    entries would lie in those days too. As the owner, with the table's own guards off for that one
    statement, each put back as it was (`conftest.purge_platform_list_rates` says why)."""
    url = Settings().alembic_database_url
    assert url, "ALEMBIC_DATABASE_URL required: audit_log is append-only"
    engine = create_async_engine(url)
    try:
        async with engine.begin() as connection:
            guards = await connection.execute(
                text(
                    "SELECT tgname, tgenabled FROM pg_trigger "
                    "WHERE tgrelid = 'audit_log'::regclass AND NOT tgisinternal"
                )
            )
            modes = guards.all()
            await connection.execute(text("ALTER TABLE audit_log DISABLE TRIGGER USER"))
            await connection.execute(text("DELETE FROM audit_log WHERE created_at > now()"))
            for name, mode in modes:
                verb = {"A": "ENABLE ALWAYS", "R": "ENABLE REPLICA", "D": "DISABLE"}.get(
                    str(mode), "ENABLE"
                )
                await connection.execute(text(f'ALTER TABLE audit_log {verb} TRIGGER "{name}"'))
    finally:
        await engine.dispose()


def a_monday(*, at: _datetime.time, tz: _datetime.tzinfo) -> _datetime.datetime:
    """The first Monday at least a week ahead. Ahead, whenever the test is run: a column default
    writes the real time, which must not be later than the moved one."""
    day = _REAL.now(tz).date() + _datetime.timedelta(days=7)
    return _REAL.combine(day + _datetime.timedelta(days=-day.weekday() % 7), at, tz)


class _IsReal(type):
    def __instancecheck__(cls, instance: object) -> bool:
        return isinstance(instance, _REAL)


class MovedClock:
    """`clock.at(moment)` makes it that moment; time runs on from there."""

    def __init__(self) -> None:
        self.by = _datetime.timedelta()

    def at(self, moment: _datetime.datetime) -> None:
        self.by = moment - _REAL.now(_datetime.UTC)

    def on(self, **step: float) -> None:
        self.by += _datetime.timedelta(**step)

    def now(self, tz: _datetime.tzinfo | None = None) -> _datetime.datetime:
        return _REAL.now(tz) + self.by


def _moved_class(clock: MovedClock) -> type:
    class datetime(metaclass=_IsReal):  # noqa: N801 - it stands where the real class did
        min, max, resolution = _REAL.min, _REAL.max, _REAL.resolution

        def __new__(cls, *args: Any, **kwargs: Any) -> Any:
            return _REAL(*args, **kwargs)

        now = staticmethod(clock.now)
        utcnow = staticmethod(lambda: clock.now(_datetime.UTC).replace(tzinfo=None))
        combine = staticmethod(_REAL.combine)
        fromisoformat = staticmethod(_REAL.fromisoformat)
        fromtimestamp = staticmethod(_REAL.fromtimestamp)
        strptime = staticmethod(_REAL.strptime)

    return datetime


@contextmanager
def moved_clock() -> Iterator[MovedClock]:
    """Needs `make_moved_clock` first."""
    clock = MovedClock()
    moved = _moved_class(clock)
    changed = [
        module
        for name, module in list(sys.modules.items())
        if name.startswith(_OURS)
        and name != __name__
        and getattr(module, "datetime", None) is _REAL
    ]

    def begun(_session: Session, _transaction: Any, connection: Any) -> None:
        connection.execute(
            text(
                "SELECT set_config('search_path', 'moved_clock, pg_catalog, public', true), "
                "set_config('moved_clock.by', :by, true)"
            ),
            {"by": str(clock.by.total_seconds())},
        )

    for module in changed:
        module.datetime = moved  # type: ignore[attr-defined]
    event.listen(Session, "after_begin", begun)
    try:
        yield clock
    finally:
        event.remove(Session, "after_begin", begun)
        for module in changed:
            module.datetime = _REAL  # type: ignore[attr-defined]
