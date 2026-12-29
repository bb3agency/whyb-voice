"""A code to the phone before our agent rings it for a test (D-1304).

A test call rings a number somebody ticked as their own, from our number and at any hour. With
sign-up open, that tick was the easiest way to have us ring a stranger. So the first test call to a
number asks for a code we send to it on WhatsApp, from WHYB Voice's own account; proved once, it is
the account's for good.

ONLY WHILE THE CODE CAN GO. Until our WhatsApp is set up and Meta has approved the code's message
(`ops/admin_warnings.own_whatsapp`) the tick stands alone, as it has since D-855: refusing then
would stop every test call. A number this account ticked before the first code could be sent keeps
its word too.

No number is kept: a row is the account and `trial_calls.own_number_ref`, a keyed hash. Three
bounds on the codes themselves, because each is a message to somebody who may not have asked: one a
minute for a number at an account, `CODES_PER_NUMBER_A_DAY` for a number whoever asks, and
`CODES_PER_ACCOUNT_A_DAY`.
"""

from __future__ import annotations

import hmac
from datetime import UTC, datetime, timedelta
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.authn import codes
from apps.api.compliance.audit import write_audit
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.ratelimit import LimitProfile, bucket_subject, consume
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session

log = get_logger(__name__)

CODE_TTL: Final = timedelta(minutes=10)
RESEND_WAIT: Final = timedelta(minutes=1)
CODE_MAX_ATTEMPTS: Final = 5
CODES_PER_NUMBER_A_DAY: Final = 3
CODES_PER_ACCOUNT_A_DAY: Final = 10
_DAY: Final = LimitProfile("phone-code", per_client=0, per_tenant=None, window_s=24 * 3600)

NOT_PROVED_CODE: Final = "test_call_phone_not_proved"

Verdict = Literal["right", "wrong", "over"]


async def codes_can_go() -> bool:
    from apps.api.ops.admin_warnings import own_whatsapp

    return (await own_whatsapp()).can_send("admin_code")


async def is_proved(session: AsyncSession, *, tenant_id: UUID, ref: str) -> bool:
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM phone_proofs WHERE tenant_id = :tid "
                "AND phone_ref = :ref AND proved_at IS NOT NULL)"
            ),
            {"tid": tenant_id, "ref": ref},
        )
    )


async def needs_code(
    session: AsyncSession, *, tenant_id: UUID, ref: str, attested_before: bool
) -> bool:
    """Must a code be entered before this number is rung? Asked by the screen as the number is
    typed and by the call itself."""
    if attested_before or await is_proved(session, tenant_id=tenant_id, ref=ref):
        return False
    return await codes_can_go()


def not_proved() -> ProblemError:
    return ProblemError.business_rule(
        NOT_PROVED_CODE,
        "Show that this phone is yours first.",
        remediation="Ask for the code, then enter it. We send it to this number on WhatsApp.",
    )


def _too_many() -> ProblemError:
    return ProblemError(
        kind="transient",
        code="phone_code_limit",
        title="No more codes for now",
        detail="We have sent as many codes as we may today.",
        remediation="Use a code you already have, or try again tomorrow.",
    )


async def _within_the_day(*, tenant_id: UUID, phone_e164: str) -> None:
    from apps.api.agents.trial_calls import own_number_ref

    # The number's own bucket is keyed without the account, so ten accounts do not make thirty.
    anybody = own_number_ref(UUID(int=0), phone_e164)
    for scope, subject, limit in (
        ("number", anybody, CODES_PER_NUMBER_A_DAY),
        ("account", str(tenant_id), CODES_PER_ACCOUNT_A_DAY),
    ):
        # Closed when it cannot count: what this bounds reaches people who never asked.
        decision = await consume(_DAY, scope, bucket_subject(subject), limit, fail_open=False)
        if not decision.allowed:
            log.warning("phone_code_limit", extra={"tenant_id": str(tenant_id), "scope": scope})
            raise _too_many()


def _domain(tenant_id: UUID, ref: str) -> str:
    return f"phone-proof:{tenant_id}:{ref}"


async def send_code(*, tenant_id: UUID, phone_e164: str, ref: str) -> None:
    """A fresh code to this number. One that never left is forgotten, so asking again does not have
    to wait it out, and the code before it, which they may still have, works again."""
    from apps.api.ops.admin_warnings import send_whatsapp
    from apps.workers.whatsapp import Destination

    if not await codes_can_go():
        raise ProblemError.business_rule(
            "phone_code_not_needed",
            "No code is needed right now.",
            remediation="Tick that the number is your own, then call.",
        )
    code = codes.new_otp_code()
    where = {"tid": tenant_id, "ref": ref}
    fingerprint = codes.code_fingerprint(code, domain=_domain(tenant_id, ref))
    async with tenant_session(tenant_id) as session:
        before = (
            await session.execute(
                text(
                    "SELECT code_hash, code_expires_at, code_sent_at, code_attempts "
                    "FROM phone_proofs WHERE tenant_id = :tid AND phone_ref = :ref FOR UPDATE"
                ),
                where,
            )
        ).first()
        claimed = await session.scalar(
            text(
                "INSERT INTO phone_proofs AS p (id, tenant_id, phone_ref, code_hash, "
                "code_expires_at, code_sent_at, code_attempts, created_at, updated_at) "
                "VALUES (:id, :tid, :ref, :hash, :expires, now(), 0, now(), now()) "
                "ON CONFLICT (tenant_id, phone_ref) DO UPDATE SET code_hash = EXCLUDED.code_hash, "
                "code_expires_at = EXCLUDED.code_expires_at, code_sent_at = now(), "
                "code_attempts = 0, updated_at = now() WHERE p.code_sent_at IS NULL "
                "OR p.code_sent_at < now() - make_interval(secs => :wait) RETURNING id"
            ),
            {
                **where,
                "id": uuid7(),
                "hash": fingerprint,
                "expires": datetime.now(UTC) + CODE_TTL,
                "wait": RESEND_WAIT.total_seconds(),
            },
        )
    if claimed is None:
        raise ProblemError.conflict(
            "phone_code_just_sent",
            "A code was sent a moment ago.",
            remediation="Wait a minute, then ask for another.",
        )
    sent = False
    try:
        await _within_the_day(tenant_id=tenant_id, phone_e164=phone_e164)
        asked = Destination(to_e164=phone_e164, opt_in_at=datetime.now(UTC))
        sent = (await send_whatsapp(asked, "admin_code", (code,))).delivered
    finally:
        if not sent:
            async with tenant_session(tenant_id) as session:
                await session.execute(
                    text(
                        "UPDATE phone_proofs SET code_hash = CAST(:hash AS bytea), "
                        "code_expires_at = CAST(:expires AS timestamptz), "
                        "code_sent_at = CAST(:sent AS timestamptz), code_attempts = :attempts, "
                        "updated_at = now() "
                        "WHERE tenant_id = :tid AND phone_ref = :ref AND code_hash = :ours"
                    ),
                    {
                        **where,
                        "hash": before[0] if before else None,
                        "expires": before[1] if before else None,
                        "sent": before[2] if before else None,
                        "attempts": before[3] if before else 0,
                        "ours": fingerprint,
                    },
                )
    if not sent:
        raise ProblemError(
            kind="dependency",
            code="phone_code_not_sent",
            title="The code did not go",
            detail="WhatsApp did not take the message for this number.",
            remediation="Check that this phone is on WhatsApp, then try again.",
        )


async def confirm_code(
    *, principal: Principal, tenant_id: UUID, ref: str, code: str, ip: str | None
) -> Verdict:
    """In its own committed transaction, so a wrong guess is counted although the request then
    answers with a refusal."""
    where = {"tid": tenant_id, "ref": ref}
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT proved_at, code_hash, code_expires_at, code_attempts FROM phone_proofs "
                    "WHERE tenant_id = :tid AND phone_ref = :ref FOR UPDATE"
                ),
                where,
            )
        ).first()
        if row is None:
            return "over"
        if row[1] is None:
            return "right" if row[0] is not None else "over"
        if int(row[3]) >= CODE_MAX_ATTEMPTS or row[2] <= datetime.now(UTC):
            return "over"
        tried = codes.code_fingerprints(code.strip(), domain=_domain(tenant_id, ref))
        if not any(hmac.compare_digest(bytes(row[1]), candidate) for candidate in tried):
            await session.execute(
                text(
                    "UPDATE phone_proofs SET code_attempts = code_attempts + 1, "
                    "updated_at = now() WHERE tenant_id = :tid AND phone_ref = :ref"
                ),
                where,
            )
            return "wrong"
        await session.execute(
            text(
                "UPDATE phone_proofs SET proved_at = now(), code_hash = NULL, "
                "code_expires_at = NULL, code_sent_at = NULL, code_attempts = 0, "
                "updated_at = now() WHERE tenant_id = :tid AND phone_ref = :ref"
            ),
            where,
        )
        await write_audit(
            session,
            action="trial.number_proved",
            actor=principal,
            tenant_id=tenant_id,
            object_type="own_number",
            object_id=ref,
            ip=ip,
            summary={"by": "whatsapp_code"},
        )
        return "right"


def refuse_code(verdict: Verdict) -> ProblemError:
    if verdict == "wrong":
        return ProblemError(
            kind="validation",
            code="phone_code_wrong",
            title="That code is not right",
            detail="Enter the six digits from the latest WhatsApp message.",
            fields=[{"field": "code", "rule": "match", "message": "Not the code we sent."}],
        )
    return ProblemError.business_rule(
        "phone_code_over",
        "That code can no longer be used.",
        remediation="Ask for a new one.",
    )


__all__ = [
    "CODES_PER_ACCOUNT_A_DAY",
    "CODES_PER_NUMBER_A_DAY",
    "CODE_MAX_ATTEMPTS",
    "NOT_PROVED_CODE",
    "confirm_code",
    "needs_code",
    "not_proved",
    "refuse_code",
    "send_code",
]
