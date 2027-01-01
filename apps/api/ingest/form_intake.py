"""One entry of a form, from its address or its sheet, taken once (D-1416).

Both doors end here: what the form calls each thing is learnt from the entry (`learn`), and the
entry goes the way every lead goes (`ingest.service.ingest_lead`) in one transaction with the row
that remembers it, so a second sending of it changes nothing.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import replace
from datetime import datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.ingest import form_entries
from apps.api.ingest.service import IngestConfig, ingest_lead
from apps.api.reliability.service import (
    body_hash,
    claim_inbox_event,
    mark_inbox_failed,
    mark_inbox_processed,
)

log = get_logger(__name__)

Taken = Literal["accepted", "duplicate", "refused"]

#: Refusals that say nothing about the entry: something of ours was down, so it is asked for again.
NOT_ABOUT_THE_ENTRY: Final = frozenset({"transient", "dependency", "internal"})


async def learn(config: IngestConfig, fields: dict[str, str]) -> IngestConfig:
    """`config` reading this entry: the owner's own matching of its fields, or our suggestion until
    there is one, with every other field a detail. Remembers the names of fields not seen before,
    for the owner to match them; never an answer.

    In a transaction of its own: an entry we then refuse has still shown us its fields."""
    mapping = {k: v for k, v in config.mapping.items() if isinstance(v, str)}
    suggested = {} if mapping else form_entries.suggest(fields, fields)
    async with tenant_session(config.tenant_id) as session:
        # Only an entry with a name not seen writes anything.
        await session.execute(
            text(
                "UPDATE inbound_webhooks w SET updated_at = now(), seen_fields = ("
                "  SELECT jsonb_agg(name ORDER BY at) FROM ("
                "    SELECT name, min(at) AS at FROM (SELECT * FROM jsonb_array_elements_text("
                "      COALESCE(w.seen_fields, '[]'::jsonb)) WITH ORDINALITY a(name, at) "
                "      UNION ALL SELECT n, 1000 + o FROM unnest(CAST(:names AS text[])) "
                "      WITH ORDINALITY b(n, o)) every GROUP BY name ORDER BY at LIMIT :most) kept) "
                "WHERE w.id = :id AND NOT COALESCE(w.seen_fields, '[]'::jsonb) "
                "@> to_jsonb(CAST(:names AS text[])) "
                "AND jsonb_array_length(COALESCE(w.seen_fields, '[]'::jsonb)) < :most"
            ),
            {"id": config.id, "names": list(fields), "most": form_entries.MAX_FIELDS},
        )
        if "phone" in suggested:
            kept = await session.scalar(
                text(
                    "UPDATE inbound_webhooks SET mapping = CAST(:mapping AS jsonb), "
                    "updated_at = now() WHERE id = :id "
                    "AND COALESCE(mapping, '{}'::jsonb) = '{}'::jsonb RETURNING mapping"
                ),
                {"id": config.id, "mapping": form_entries.as_json(suggested)},
            )
            if kept is None:
                # The owner matched them while this entry was on its way.
                kept = await session.scalar(
                    text("SELECT mapping FROM inbound_webhooks WHERE id = :id"), {"id": config.id}
                )
            mapping = {str(k): str(v) for k, v in dict(kept or {}).items()}
    return replace(config, mapping=form_entries.with_details(mapping or suggested, fields))


async def take(
    config: IngestConfig,
    fields: dict[str, str],
    *,
    event_key: str | Callable[[AsyncSession], Awaitable[str]],
    received_at: float,
    submitted_at: datetime | None,
    beside: Callable[[AsyncSession], Awaitable[bool]] | None = None,
) -> Taken:
    """Save the entry and have its person called, once per `event_key`.

    `beside` runs first in the same transaction and says whether the entry is new to its own door:
    a sheet writes the row down there."""

    async def claim(session: AsyncSession) -> tuple[UUID, bool]:
        key = event_key if isinstance(event_key, str) else await event_key(session)
        claimed = await claim_inbox_event(
            session,
            provider=f"ingest:{config.id}",
            event_key=key,
            # Of the key alone: a tool that sends an entry again with one field tidied is not a
            # forger (`routes._absorb_push_record`).
            payload_hash=body_hash({"source": config.source, "key": key}),
            event_name=config.source,
        )
        return claimed.row_id, claimed.state != "duplicate"

    payload: dict[str, Any] = dict(fields)
    try:
        async with tenant_session(config.tenant_id) as session:
            if beside is not None and not await beside(session):
                return "duplicate"
            row_id, new = await claim(session)
            if not new:
                return "duplicate"
            await ingest_lead(
                session,
                config=config,
                payload=payload,
                received_at=received_at,
                submitted_at=submitted_at,
            )
            await mark_inbox_processed(session, row_id=row_id)
    except ProblemError as exc:
        if exc.kind in NOT_ABOUT_THE_ENTRY:
            raise
        # A verdict about the entry, kept where the owner reads what arrived. It is not asked for
        # again: the same entry would be refused the same way.
        async with tenant_session(config.tenant_id) as session:
            if beside is not None:
                await beside(session)
            row_id, new = await claim(session)
            if new:
                await mark_inbox_failed(session, row_id=row_id, error=exc.code)
        log.warning("form_entry_refused", extra={"webhook_id": str(config.id), "reason": exc.code})
        return "refused"
    return "accepted"


__all__ = ["NOT_ABOUT_THE_ENTRY", "Taken", "learn", "take"]
