"""Do again, on a restored database, what a restore undid and the law does not let us undo.

    docker compose -p whyb -f compose.prod.yml run --rm --no-deps --entrypoint python workers \\
      -m scripts.after_restore --preserved-port 5433            # only says what it would do
    ... -m scripts.after_restore --preserved-port 5433 --apply  # does it

The database goes back to a moment, and with it everybody who was erased, asked not to be called
or withdrew their consent after that moment. The only record of them is the cluster the restore
replaced (`runbooks/database-restore.md` §3 keeps it, §9 opens it read-only on another port). This
reads that one and writes the restored one, through `DATABASE_URL`'s own role in both, so every row
is read and written under its client's RLS:

1. it halts every outbound call on the restored database. The halt an operator threw before the
   restore is in the preserved one; without it every campaign that ran at that moment dials again,
   the people it has already reached included. Lifting it is the operator's, on the console;
2. it copies the do-not-call entries and the consent records that are missing;
3. a person's completed erasure keeps no number, only `subject_ref`, its hash. So each number the
   restored client holds is hashed and compared, the certificate's row is copied back, and an
   erasure is filed again for every person who has returned. The workers run it when they start and
   write a new certificate. A request that was still open is put back as it was;
4. it names the clients whose whole account was erased since. That is filed by an operator, whose
   reason goes on the certificate;
5. it has the next nightly clean-up look through every call. The words of old calls that were
   emptied after that moment are back, and the note of what is already empty is kept outside the
   database (`workers/retention.forget_words_marks`).

Counts and ids only are printed (hard rule 6). Running it twice changes nothing the second time.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from apps.api.compliance.deletion import DELETION_JOB, request_erasure
from apps.api.core.loadshed import set_platform_status
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.reliability.service import enqueue_outbox
from apps.workers.retention import forget_words_marks
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession, create_async_engine

HALT_REASON = "The database was restored: lift this when the restore is finished."

_TENANTS = text("SELECT id FROM organizations ORDER BY id")

#: Every text column of a client's tables that can hold a person's number, read from the database
#: itself so that a table added next month is not forgotten. `deletion_requests` is the question,
#: not an answer to it.
_NUMBER_COLUMNS = text(
    "SELECT c.table_name, c.column_name FROM information_schema.columns c "
    "JOIN information_schema.tables t USING (table_schema, table_name) "
    "WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' "
    "AND c.data_type IN ('text', 'character varying') AND c.column_name ~ '(^|_)e164$|_phone$' "
    "AND c.table_name <> 'deletion_requests' AND EXISTS ("
    "  SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' "
    "  AND k.table_name = c.table_name AND k.column_name = 'tenant_id') "
    "ORDER BY 1, 2"
)

_DNC_COLUMNS = "id, tenant_id, phone_e164, scope, source, added_at, created_at"
_CONSENT_COLUMNS = (
    "id, tenant_id, call_id, phone_e164, purpose, status, captured_at, evidence, created_at, "
    "consent_source, expires_at"
)
_ERASURE_COLUMNS = (
    "id, tenant_id, phone_e164, subject_ref, scope, requested_at, completed_at, proof, created_at"
)


@dataclass
class Report:
    """What was, or would be, done again. Counts and ids only."""

    do_not_call: int = 0
    consent: int = 0
    certificates: int = 0
    erasures_filed: int = 0
    accounts_erased: list[str] = field(default_factory=list)
    clients_missing: list[str] = field(default_factory=list)
    #: The clients whose old calls the next clean-up reads again; None when Redis did not answer.
    looked_through: int | None = 0


def preserved_engine(port: int) -> AsyncEngine:
    """The same server, database and role as `DATABASE_URL`, on the port the kept cluster has."""
    return create_async_engine(
        make_url(get_settings().database_url).set(port=port), pool_pre_ping=True
    )


@asynccontextmanager
async def _preserved(engine: AsyncEngine, tenant_id: UUID | None) -> AsyncIterator[AsyncConnection]:
    """One read-only look at the kept cluster, as one client or, for the list of clients and the
    platform's own do-not-call entries, as the admin console."""
    async with engine.connect() as conn:
        await conn.execute(text("SET TRANSACTION READ ONLY"))
        await conn.execute(
            text(
                "SELECT set_config('app.tenant_id', :tid, true), "
                "set_config('app.admin', :adm, true)"
            ),
            {"tid": str(tenant_id or ""), "adm": "" if tenant_id else "on"},
        )
        yield conn


async def _copy_missing(
    session: AsyncSession, *, table: str, columns: str, rows: Sequence[Any], apply: bool
) -> int:
    """Insert each row the restored table does not hold yet; how many there were."""
    names = columns.split(", ")
    values = ", ".join(
        f"CAST(:{n} AS jsonb)" if n in ("evidence", "proof") else f":{n}" for n in names
    )
    missing = 0
    for row in rows:
        params = dict(zip(names, row, strict=True))
        # A do-not-call number may have come back under another row id: the number is the entry.
        same = "id = :id"
        if table == "dnc_list":
            same += " OR (phone_e164 = :phone_e164 AND tenant_id IS NOT DISTINCT FROM :tenant_id)"
        elif table == "deletion_requests":
            same += " OR (phone_e164 = :phone_e164 AND completed_at IS NULL)"
        held = await session.scalar(text(f"SELECT 1 FROM {table} WHERE {same}"), params)
        if held is not None:
            continue
        missing += 1
        if apply:
            await session.execute(
                text(f"INSERT INTO {table} ({columns}) VALUES ({values})"),
                params,
            )
    return missing


async def _numbers_again(session: AsyncSession, refs: list[str]) -> set[str]:
    """The numbers this client holds whose hash is one of `refs`."""
    if not refs:
        return set()
    found: set[str] = set()
    for table, column in (await session.execute(_NUMBER_COLUMNS)).all():
        found.update(
            (
                await session.scalars(
                    text(
                        f'SELECT DISTINCT "{column}" FROM "{table}" WHERE left(encode(sha256('
                        f"convert_to(\"{column}\", 'UTF8')), 'hex'), 32) = ANY(:refs)"
                    ),
                    {"refs": refs},
                )
            ).all()
        )
    return found


async def _one_client(engine: AsyncEngine, tenant_id: UUID, report: Report, *, apply: bool) -> None:
    async with _preserved(engine, tenant_id) as old:
        dnc = (
            await old.execute(
                text(f"SELECT {_DNC_COLUMNS} FROM dnc_list WHERE tenant_id = :tid"),
                {"tid": tenant_id},
            )
        ).all()
        consent = (
            await old.execute(
                text(
                    f"SELECT {_CONSENT_COLUMNS.replace('evidence', 'evidence::text')} "
                    "FROM consent_ledger WHERE tenant_id = :tid ORDER BY created_at"
                ),
                {"tid": tenant_id},
            )
        ).all()
        erasures = (
            await old.execute(
                text(
                    f"SELECT {_ERASURE_COLUMNS.replace('proof', 'proof::text')} "
                    "FROM deletion_requests WHERE tenant_id = :tid ORDER BY requested_at"
                ),
                {"tid": tenant_id},
            )
        ).all()
        erased_account = await old.scalar(
            text(
                "SELECT count(*) FROM tenant_erasure_requests "
                "WHERE tenant_id = :tid AND completed_at IS NOT NULL"
            ),
            {"tid": tenant_id},
        )

    async with tenant_session(tenant_id) as session:
        report.do_not_call += await _copy_missing(
            session, table="dnc_list", columns=_DNC_COLUMNS, rows=dnc, apply=apply
        )
        # The ledger points at calls the restored database may not have.
        calls = set((await session.scalars(text("SELECT id FROM calls"))).all())
        consent = [
            tuple(None if i == 2 and value not in calls else value for i, value in enumerate(row))
            for row in consent
        ]
        report.consent += await _copy_missing(
            session, table="consent_ledger", columns=_CONSENT_COLUMNS, rows=consent, apply=apply
        )

        here = dict(
            (await session.execute(text("SELECT id, completed_at FROM deletion_requests")))
            .tuples()
            .all()
        )
        new = [row for row in erasures if row.id not in here]
        done = [row for row in new if row.completed_at is not None]
        again = await _numbers_again(session, sorted({row.subject_ref for row in done}))
        report.certificates += await _copy_missing(
            session, table="deletion_requests", columns=_ERASURE_COLUMNS, rows=done, apply=apply
        )
        # A request that was still open is put back as it was, so a second run finds it.
        waiting = [row for row in new if row.completed_at is None]
        report.erasures_filed += len(again) + len(waiting)
        if apply:
            await _copy_missing(
                session,
                table="deletion_requests",
                columns=_ERASURE_COLUMNS,
                rows=waiting,
                apply=True,
            )
            for row in waiting:
                await enqueue_outbox(
                    session,
                    job=DELETION_JOB,
                    payload={"tenant_id": str(tenant_id), "request_id": str(row.id)},
                )
            for phone in sorted(again):
                await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)

        if erased_account and not await session.scalar(
            text("SELECT count(*) FROM tenant_erasure_requests WHERE completed_at IS NOT NULL")
        ):
            report.accounts_erased.append(str(tenant_id))


async def run(engine: AsyncEngine, *, apply: bool) -> Report:
    report = Report()
    if apply:
        await set_platform_status(outbound_halted=True, halt_reason=HALT_REASON, actor_id=None)

    async with _preserved(engine, None) as old:
        before = set((await old.scalars(_TENANTS)).all())
        global_dnc = (
            await old.execute(text(f"SELECT {_DNC_COLUMNS} FROM dnc_list WHERE tenant_id IS NULL"))
        ).all()
    async with admin_session() as session:
        now = set((await session.scalars(_TENANTS)).all())
    async with untenanted_session() as session:
        report.do_not_call += await _copy_missing(
            session, table="dnc_list", columns=_DNC_COLUMNS, rows=global_dnc, apply=apply
        )
    report.clients_missing = sorted(str(t) for t in before - now)
    for tenant_id in sorted(before & now):
        await _one_client(engine, tenant_id, report, apply=apply)
    if apply:
        try:
            report.looked_through = await forget_words_marks()
        except (RedisError, OSError):
            report.looked_through = None
    return report


def _say(report: Report, *, apply: bool) -> None:
    did = "" if apply else "would be "
    print(f"outbound calls: {did}halted (lift it on the console, Ops, when the restore is done)")
    print(f"do-not-call entries {did}put back: {report.do_not_call}")
    print(f"consent records {did}put back: {report.consent}")
    print(f"erasure certificates {did}put back: {report.certificates}")
    print(f"people {did}erased again: {report.erasures_filed}")
    for tenant_id in report.accounts_erased:
        print(f"ERASED ACCOUNT IS BACK, close and erase it on the console: client {tenant_id}")
    for tenant_id in report.clients_missing:
        print(f"client that signed up after the moment you restored to, lost: {tenant_id}")
    if report.looked_through is None:
        print(
            "NOT DONE, Redis did not answer: old calls whose words came back with the restore wait "
            "up to a week to be emptied. Start Redis and run this again with --apply"
        )
    else:
        print(f"every client's old calls {did}looked through whole by the next clean-up")
    if not apply:
        print("nothing was changed: run it again with --apply")


async def _main(port: int, *, apply: bool) -> int:
    engine = preserved_engine(port)
    try:
        report = await run(engine, apply=apply)
        _say(report, apply=apply)
        return int(report.looked_through is None)
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--preserved-port", type=int, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args(argv)
    if make_url(get_settings().database_url).port == args.preserved_port:
        print(
            "that is the port of the restored database itself, not of the kept one", file=sys.stderr
        )
        return 2
    return asyncio.run(_main(args.preserved_port, apply=args.apply))


if __name__ == "__main__":
    raise SystemExit(main())
