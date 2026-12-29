"""The webhook breaker: pause a destination that has failed for three days, hold what it
would have been sent, tell the owner, and replay it all on Resume (D-1049, W2.5).

**Paused, never deactivated, and nothing is dropped.** A paused endpoint keeps its
subscription and the fan-out keeps queueing its deliveries; the delivery worker records
each one `held` instead of sending it (`workers/outbound_webhooks`). Resume puts the held
deliveries, and the ones that failed during the streak, back on the retry sweep oldest
first, under their own delivery ids, so a receiver that saw any of them already dedupes it.

**When it trips.** Every delivery since the endpoint last accepted one has failed, the
first of those failures is at least `STREAK` old, the latest is within `STILL_FAILING`,
and the failures span at least `MIN_SPAN`. 72 hours is the plan's figure (MASTER-PLAN
W2.5); the span and the recency follow Svix, which disables an endpoint after five days of
failures and starts that clock only once failures 12 hours apart have been seen
(docs.svix.com/retries, read 28 Nov 2026), so one stale failure on a quiet endpoint never
trips it. Standard Webhooks asks a producer to tell the consumer through another channel
before disabling ("Deliverability and reliability", standard-webhooks spec, read 28 Nov
2026): the owner is emailed once per pause and a notice is posted to their bell.

Test deliveries are never counted. A `skipped` delivery is neither a failure nor a
success. Every kind of destination is covered: a spreadsheet that has not been shared with
us fails for the same three days a dead URL does.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final
from urllib.parse import urlsplit
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.announcements.models import MAX_MESSAGE_CHARS
from apps.api.compliance.audit import write_audit
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.result import rowcount_of
from apps.api.integrations.service import RETRYING, sheet_name
from apps.api.reliability.service import enqueue_outbox_once

log = get_logger(__name__)

STREAK: Final = timedelta(hours=72)
STILL_FAILING: Final = timedelta(hours=24)
MIN_SPAN: Final = timedelta(hours=12)

#: The delivery status of a delivery not sent because its endpoint is paused.
HELD: Final = "held"

#: `outbound_webhooks.pause_reason` when it was not the breaker that paused it: the person
#: whose API key made it was taken off the team.
KEY_MAKER_LEFT: Final = "key_maker_left"

#: The outbox job that tells the owner, once per pause (`workers/webhooks_breaker`).
PAUSED_NOTICE_JOB: Final = "notify_endpoint_paused"

ENDPOINT_PAUSED: Final = "integration_endpoint.paused"
ENDPOINT_RESUMED: Final = "integration_endpoint.resumed"

#: Where the bell's notice of a pause leads.
PAUSED_NOTICE_LINK: Final = "/integrations"

#: `webhook_deliveries.reason` of a delivery Resume put back and nobody has tried since. It is
#: older than the streak rule asks and has not failed again, so until its attempt overwrites
#: this it must not pause the destination a second time.
REPLAYED: Final = "replayed"

#: Outbound deliveries that count: not tests, not skipped.
_COUNTED: Final = "d.direction = 'out' AND NOT d.is_test AND d.status <> 'skipped'"

#: Per endpoint of this tenant (RLS on `outbound_webhooks`): the streak since its last
#: accepted delivery. `last_ok` is the latest `last_at` of a delivered row, and the streak
#: is every counted delivery that began after it.
_TRIPPED_SQL: Final = f"""
SELECT w.id, s.first_failed
FROM outbound_webhooks w
CROSS JOIN LATERAL (
  SELECT max(d.last_at) AS last_ok FROM webhook_deliveries d
  WHERE d.endpoint_id = w.id AND {_COUNTED} AND d.status = 'delivered'
) ok
CROSS JOIN LATERAL (
  SELECT min(d.first_at) AS first_failed, max(d.last_at) AS last_failed, count(*) AS n
  FROM webhook_deliveries d
  WHERE d.endpoint_id = w.id AND {_COUNTED} AND d.status IN ('failed', '{RETRYING}')
    AND d.reason IS DISTINCT FROM '{REPLAYED}'
    AND d.first_at > COALESCE(ok.last_ok, '-infinity'::timestamptz)
) s
WHERE w.active AND w.paused_at IS NULL
  AND s.n >= 2
  AND s.first_failed <= now() - CAST(:streak AS interval)
  AND s.last_failed >= now() - CAST(:still AS interval)
  AND s.last_failed - s.first_failed >= CAST(:span AS interval)
ORDER BY w.id
"""


@dataclass(frozen=True, slots=True)
class Paused:
    endpoint_id: UUID
    paused_at: datetime
    failing_since: datetime


async def pause_tripped(session: AsyncSession, *, tenant_id: UUID) -> list[Paused]:
    """Pause every endpoint of this tenant whose streak has tripped, in this transaction,
    and promise each owner notice once per pause. CAS on `paused_at IS NULL`, so two
    sweeps pause an endpoint once."""
    tripped = (
        await session.execute(
            text(_TRIPPED_SQL), {"streak": STREAK, "still": STILL_FAILING, "span": MIN_SPAN}
        )
    ).all()
    paused: list[Paused] = []
    for endpoint_id, first_failed in tripped:
        row = (
            await session.execute(
                text(
                    "UPDATE outbound_webhooks SET paused_at = now(), failing_since = :since, "
                    "pause_reason = NULL, updated_at = now() "
                    "WHERE id = :id AND active AND paused_at IS NULL "
                    "RETURNING paused_at"
                ),
                {"id": endpoint_id, "since": first_failed},
            )
        ).first()
        if row is None:
            continue
        item = Paused(
            endpoint_id=UUID(str(endpoint_id)), paused_at=row[0], failing_since=first_failed
        )
        await enqueue_outbox_once(
            session,
            job=PAUSED_NOTICE_JOB,
            payload={"tenant_id": str(tenant_id), "endpoint_id": str(item.endpoint_id)},
            dedupe_key=f"endpoint-paused:{item.endpoint_id}:{item.paused_at.isoformat()}",
        )
        await write_audit(
            session,
            action=ENDPOINT_PAUSED,
            actor=None,
            actor_type="system",
            tenant_id=tenant_id,
            object_type="outbound_webhook",
            object_id=str(item.endpoint_id),
            summary={"failing_since": item.failing_since.isoformat()},
        )
        log.info(
            "outbound_endpoint_paused",
            extra={"tenant_id": str(tenant_id), "endpoint_id": str(item.endpoint_id)},
        )
        paused.append(item)
    return paused


async def pause_made_by(session: AsyncSession, *, creator: UUID) -> int:
    """Stop every destination a program of `creator` made with one of their API keys. Returns
    how many stopped, for the person removing them.

    Their keys are revoked with the membership (`api_keys/service.revoke_keys_made_by`), which
    stops what those programs ask us for; this stops what we send them, callers' names and
    numbers among it. Asked by who made the key, not by which key was revoked just now, so an
    owner who revoked the key first and removed the person after is covered too.

    Paused rather than switched off: what waits is held, not sent, and an owner who wants the
    program to go on presses Resume. One the breaker had already paused keeps its dates, so
    Resume still sends what failed, and takes this reason over that one.
    """
    rows = (
        await session.execute(
            text(
                "UPDATE outbound_webhooks w SET paused_at = COALESCE(w.paused_at, now()), "
                "pause_reason = :reason, updated_at = now() FROM api_keys k "
                "WHERE k.id = w.managed_by_key_id AND k.created_by = :creator AND w.active "
                "AND w.pause_reason IS DISTINCT FROM :reason "
                "RETURNING w.id, w.tenant_id"
            ),
            {"reason": KEY_MAKER_LEFT, "creator": creator},
        )
    ).all()
    for endpoint_id, tenant_id in rows:
        await write_audit(
            session,
            action=ENDPOINT_PAUSED,
            actor=None,
            actor_type="system",
            tenant_id=tenant_id,
            object_type="outbound_webhook",
            object_id=str(endpoint_id),
            summary={"reason": KEY_MAKER_LEFT},
        )
    return len(rows)


#: The deliveries Resume puts back on the sweep: every held one, and every one that failed
#: during the streak whose body the outbox still holds (`service.resend_delivery`'s test of
#: "can it be sent again"). A held delivery whose body is gone goes back too, and the sweep
#: settles it `failed` with `delivery_body_not_held`, the same as any retry whose body was
#: pruned. Spaced a millisecond apart in `created_at` order, because the sweep claims oldest
#: `next_attempt_at` first.
_REPLAY_SQL: Final = f"""
WITH due AS (
  SELECT d.id, row_number() OVER (ORDER BY d.created_at, d.id) AS n
  FROM webhook_deliveries d
  WHERE d.endpoint_id = :eid AND d.direction = 'out' AND NOT d.is_test
    AND (d.status = '{HELD}'
      OR (d.status = 'failed' AND d.first_at >= :since
          AND EXISTS (SELECT 1 FROM outbox_messages m WHERE m.id = d.outbox_message_id
                      AND m.payload <> '{{}}'::jsonb)))
)
UPDATE webhook_deliveries d SET status = '{RETRYING}',
  next_attempt_at = now() + due.n * interval '1 millisecond', reason = '{REPLAYED}',
  last_at = now()
FROM due WHERE d.id = due.id
"""


def destination_words(kind: str, url: str | None, mapping: dict[str, Any] | None = None) -> str:
    """How the client's notice names the destination. A business may have a spreadsheet for each
    campaign and line (D-1178), so one is named by its own name."""
    if kind == "google_sheets":
        name = sheet_name(mapping or {})
        return f"your Google Sheet “{name}”" if name else "your Google Sheet"
    if kind == "leadsquared":
        return "your LeadSquared"
    host = urlsplit(url or "").hostname
    return f"your address at {host}" if host else "your webhook address"


def paused_notice(destination: str) -> str:
    """The bell's words. A long spreadsheet or host name is cut, never what to do about it:
    a message over the limit is refused, and the owner would then hear nothing at all."""
    said = f"We paused sending to {destination}"
    then = ". Nothing is lost: resume it on Integrations."
    room = MAX_MESSAGE_CHARS - len(then)
    return (said if len(said) <= room else f"{said[: room - 1]}…") + then


async def put_away_notice(session: AsyncSession, *, endpoint_id: UUID) -> None:
    """Take the bell's "we paused it, resume it" off this account once the destination is
    resumed or removed. One that reads the same for another still paused stays."""
    # Local: `announcements.service` reaches this module through `tenancy.members`.
    from apps.api.announcements import service as announcements

    rows = (
        await session.execute(
            text(
                "SELECT id, tenant_id, kind, url, mapping FROM outbound_webhooks "
                "WHERE id = :id OR (active AND paused_at IS NOT NULL)"
            ),
            {"id": endpoint_id},
        )
    ).all()
    said = {row[0]: paused_notice(destination_words(str(row[2]), row[3], row[4])) for row in rows}
    ours = said.pop(endpoint_id, None)
    if ours is None or ours in said.values():
        return
    tenant_id = next(row[1] for row in rows if row[0] == endpoint_id)
    notices = await session.execute(
        text(
            "SELECT id FROM platform_announcements WHERE target_tenant_id = :tid "
            "AND created_by IS NULL AND link_url = :link AND message = :said "
            "AND ended_at IS NULL AND ends_at > now()"
        ),
        {"tid": tenant_id, "link": PAUSED_NOTICE_LINK, "said": ours},
    )
    for notice_id in notices.scalars().all():
        await announcements.dismiss(session, tenant_id=tenant_id, announcement_id=notice_id)


async def still_paused(session: AsyncSession, *, endpoint_id: UUID) -> bool:
    """Whether what would be sent there is to be held, asked in the transaction that holds it.
    `resume_endpoint` waits for that transaction, so what it holds is let go with the rest."""
    return (
        await session.scalar(
            text(
                "SELECT 1 FROM outbound_webhooks WHERE id = :id AND paused_at IS NOT NULL FOR SHARE"
            ),
            {"id": endpoint_id},
        )
    ) is not None


@dataclass(frozen=True, slots=True)
class Resumed:
    resumed: bool
    replayed: int


async def resume_endpoint(session: AsyncSession, *, endpoint_id: UUID) -> Resumed:
    """Unpause and replay. Idempotent: an endpoint that is not paused answers
    `resumed=False, replayed=0`, so a second click is not an error. MUST run inside the
    owner's `tenant_session`: the endpoint is found through RLS, and `webhook_deliveries`
    (no policy) is reached only by an endpoint id that passed it. The caller writes the
    audit row, with the person and their address."""
    row = (
        await session.execute(
            text(
                # RETURNING reads the new row, so the streak's start comes from the locked
                # old one.
                "WITH old AS (SELECT id, failing_since, paused_at FROM outbound_webhooks "
                "  WHERE id = :id AND active AND paused_at IS NOT NULL FOR UPDATE) "
                "UPDATE outbound_webhooks w SET paused_at = NULL, failing_since = NULL, "
                "pause_reason = NULL, updated_at = now() FROM old WHERE w.id = old.id "
                "RETURNING old.failing_since, old.paused_at"
            ),
            {"id": endpoint_id},
        )
    ).first()
    if row is None:
        found = (
            await session.execute(
                text("SELECT active FROM outbound_webhooks WHERE id = :id"), {"id": endpoint_id}
            )
        ).first()
        if found is None:
            raise ProblemError.not_found("Endpoint")
        if not found[0]:
            raise ProblemError.business_rule(
                "endpoint_inactive",
                "This endpoint is switched off, so there is nothing to resume.",
                remediation="Add the destination again to start sending to it.",
            )
        return Resumed(resumed=False, replayed=0)
    await put_away_notice(session, endpoint_id=endpoint_id)
    since = row[0] or row[1]
    replayed = rowcount_of(
        await session.execute(text(_REPLAY_SQL), {"eid": endpoint_id, "since": since})
    )
    return Resumed(resumed=True, replayed=replayed)


__all__ = [
    "ENDPOINT_PAUSED",
    "ENDPOINT_RESUMED",
    "HELD",
    "KEY_MAKER_LEFT",
    "MIN_SPAN",
    "PAUSED_NOTICE_JOB",
    "PAUSED_NOTICE_LINK",
    "REPLAYED",
    "STILL_FAILING",
    "STREAK",
    "Paused",
    "Resumed",
    "destination_words",
    "pause_made_by",
    "pause_tripped",
    "paused_notice",
    "put_away_notice",
    "resume_endpoint",
    "still_paused",
]
