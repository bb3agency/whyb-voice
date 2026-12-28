"""A question spoken to Pip, turned into words for the ask box (D-1319).

The microphone in Pip's box records in pieces of at most 30 seconds. Each piece is one
request here, and its answer is the words; the person reads them in the box, corrects them
and sends them as they send typed ones. Nothing is asked of Pip by speaking.

WHY THE PROVIDER IS CALLED WITHIN THE REQUEST, where the teach box's voice note goes through
the store and a job. The person is looking at the box, and a job adds two trips to the object
store, the outbox and a poll to a call that is one short round trip. It is the departure
`crm/assist.py` argues and Pip's own answers already make: everything is awaited, no pooled
connection is held during the call, the wait is bounded (`HEAR_TIMEOUT_S`) and the `costly`
rate limit bounds how often. It buys one more thing: the sound is never written anywhere. It
is held in this request's memory and gone when the request ends.

WHO MAY SPEAK. The console's switch for the realm first (`Settings.copilot_voice_clients`,
`copilot_voice_admin`), then on the client's console exactly what an ask needs: the owner has
turned Pip on, the day's fair use is not spent, the platform brake is not on. The day's own
cap on pieces is beside it, because a piece of speech writes no assistant tokens and the
fair-use cap would never see one.

OURS TO PAY FOR: one absorbed row a piece, at the 30 seconds a piece may be
(`speech_to_text.CLIP_CEILING_S`), on the account's ledger or, for an operator, the
platform's. Neither the sound nor the words are logged (hard rule 6).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterable
from typing import Final, Literal
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.invisible_text import strip_invisible

from apps.api.billing.ai_quota import new_assist_ref
from apps.api.billing.models import AI_STT_UNIT_TYPE
from apps.api.billing.platform_ai import record_platform_stt_usage
from apps.api.copilot.fair_use import ist_day_bounds
from apps.api.copilot.identity import ASSISTANT_NAME
from apps.api.copilot.word_lists import spoken_to_pip
from apps.api.core import provider_health
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.tenancy.business_profile import load_profile
from apps.workers import speech_to_text
from apps.workers.redaction import redact

log = get_logger(__name__)

Realm = Literal["client", "admin"]

#: `meta.feature` of a piece heard, on either ledger.
ASSIST_FEATURE_COPILOT_VOICE: Final = "copilot_voice"

#: A 30-second piece at the bit rate our recorder asks for is about 120 KB, and under 1 MB at
#: any rate a browser records speech at when it ignores that.
MAX_CLIP_BYTES: Final = 1024 * 1024
#: What our recorder can produce (`apps/web/src/lib/recorder.ts`), and the bytes each container
#: starts with: (offset, signature).
_SIGNATURES: Final[dict[str, tuple[int, bytes]]] = {
    "audio/webm": (0, b"\x1a\x45\xdf\xa3"),
    "audio/ogg": (0, b"OggS"),
    "audio/mp4": (4, b"ftyp"),
}
#: How long the person waits for one piece before they are told to try again. Well inside
#: nginx's 60 seconds.
HEAR_TIMEOUT_S: Final = 20.0

#: Newest first and at most a dozen of each, so an account with hundreds of campaigns sends the
#: ones it is talking about and still its agents' names.
_NAMES_SQL: Final = (
    "SELECT name FROM ("
    "  (SELECT 0 AS kind, name, created_at FROM organizations WHERE id = :tid)"
    "  UNION ALL (SELECT 1, name, created_at FROM campaigns"
    "    WHERE tenant_id = :tid AND archived_at IS NULL ORDER BY created_at DESC LIMIT 12)"
    "  UNION ALL (SELECT 2, name, created_at FROM agents WHERE tenant_id = :tid"
    "    AND archived_at IS NULL AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 12)"
    "  UNION ALL (SELECT 3, name, created_at FROM inbound_lines"
    "    WHERE tenant_id = :tid AND archived_at IS NULL ORDER BY created_at DESC LIMIT 12)"
    ") names ORDER BY kind, created_at DESC"
)


def switched_on(realm: Realm) -> bool:
    """Is there a microphone on this console? One predicate for the flag the panel reads and
    for the refusal, so a button is never offered for a route that would refuse it."""
    settings = get_settings()
    on = settings.copilot_voice_clients if realm == "client" else settings.copilot_voice_admin
    return on and bool(settings.sarvam_api_key)


def require_switched_on(realm: Realm) -> None:
    if not switched_on(realm):
        raise ProblemError(
            kind="business_rule",
            code="copilot_speech_off",
            title=f"You cannot speak to {ASSISTANT_NAME} yet",
            detail=f"Speaking to {ASSISTANT_NAME} is not switched on.",
            remediation="Type it instead.",
            status=503,
        )


async def read_clip(content_type: str, declared: int | None, body: AsyncIterator[bytes]) -> bytes:
    """The recording, bounded while it arrives, and what its type says it is."""
    kind = content_type.split(";")[0].strip().lower()
    expected = _SIGNATURES.get(kind)
    if expected is None:
        raise _unreadable()
    if declared is not None and declared > MAX_CLIP_BYTES:
        raise _too_large()
    clip = bytearray()
    async for chunk in body:
        clip += chunk
        if len(clip) > MAX_CLIP_BYTES:
            raise _too_large()
    offset, signature = expected
    if clip[offset : offset + len(signature)] != signature:
        raise _unreadable()
    return bytes(clip)


def _too_large() -> ProblemError:
    return ProblemError(
        kind="validation",
        code="copilot_speech_too_long",
        title="That recording is too long",
        detail="One piece of speech can be 30 seconds.",
        remediation="Say it again in shorter parts, or type it.",
        status=413,
    )


def _unreadable() -> ProblemError:
    return ProblemError.business_rule(
        "copilot_speech_unreadable",
        "We could not play that recording.",
        remediation="Say it again, or type it.",
    )


def _busy() -> ProblemError:
    return ProblemError(
        kind="transient",
        code="copilot_speech_busy",
        title="That was not written down",
        detail="We could not turn that into words. What you said is still here.",
        remediation="Try again, or type it.",
    )


async def hear(clip: bytes, content_type: str, *, names: Iterable[str]) -> str:
    """The words in one piece, on one line; empty when nothing was said."""
    settings = get_settings()
    model = settings.copilot_voice_model
    try:
        async with asyncio.timeout(HEAR_TIMEOUT_S):
            heard = await speech_to_text.transcribe(
                clip,
                content_type,
                model=model,
                keyterms=tuple(names),
                timeout_s=HEAR_TIMEOUT_S,
            )
    except (httpx.HTTPError, TimeoutError, RuntimeError, ValueError) as failure:
        log.warning(
            "copilot_speech_failed",
            extra={**provider_health.failure_fields(failure), "model": model},
        )
        if isinstance(failure, httpx.HTTPStatusError) and _about_the_clip(failure):
            raise _unreadable() from None
        # Not counted for a clip the provider could not read: that is one recording, not an outage.
        await provider_health.note_failure("speech", "sarvam", failure, model=model)
        raise _busy() from None
    await provider_health.note_success("speech", "sarvam")
    return " ".join(strip_invisible(heard).split())


def _about_the_clip(failure: httpx.HTTPStatusError) -> bool:
    return failure.response.status_code in (400, 413, 415, 422) and not (
        provider_health.key_refused(failure)
    )


# --- the names it listens for --------------------------------------------------------------


def _as_terms(names: Iterable[str]) -> tuple[str, ...]:
    """Names fit to be sent as they are: one of each, short enough, and none holding a phone
    number, an email or an identity number, because this provider's terms permit training on
    what it receives (SECURITY-COMPLIANCE §4)."""
    out: dict[str, str] = {}
    for name in names:
        term = " ".join(name.split())
        if not 2 <= len(term) <= speech_to_text.KEYTERM_MAX_CHARS:
            continue
        if redact(term).text == term:
            out.setdefault(term.casefold(), term)
    return tuple(out.values())[: speech_to_text.KEYTERMS_MAX]


async def client_names(session: AsyncSession, *, tenant_id: UUID) -> tuple[str, ...]:
    """What this business calls things: itself, what it offers, its campaigns, agents and lines,
    after the product's own names."""
    rows = (await session.execute(text(_NAMES_SQL), {"tid": tenant_id})).scalars().all()
    profile = await load_profile(session, tenant_id=tenant_id)
    offered = [item.name for item in profile.services[:12]]
    return _as_terms([*spoken_to_pip("client"), *rows[:1], *offered, *rows[1:]])


def admin_names() -> tuple[str, ...]:
    """The product's and its suppliers' names, and no client's: a client's name may be a
    person's, and no client has agreed to it being sent."""
    return _as_terms(spoken_to_pip("admin"))


# --- the day's cap and the meters -----------------------------------------------------------


def _refuse_past(heard: int) -> None:
    cap = get_settings().copilot_voice_daily_clips
    if heard >= cap:
        raise ProblemError(
            kind="business_rule",
            code="copilot_speech_daily_limit",
            title="That is all we can hear today",
            detail=f"{ASSISTANT_NAME} has heard as much speech today as it can.",
            remediation="Type it instead. You can speak again tomorrow.",
            status=429,
        )


async def require_client_day(session: AsyncSession, *, tenant_id: UUID) -> None:
    _, day_from, day_to = ist_day_bounds()
    heard = await session.scalar(
        text(
            "SELECT count(*) FROM usage_events WHERE tenant_id = :tid AND unit_type = :unit "
            "AND meta->>'feature' = :feature AND occurred_at >= :day_from AND occurred_at < :day_to"
        ),
        {
            "tid": tenant_id,
            "unit": AI_STT_UNIT_TYPE,
            "feature": ASSIST_FEATURE_COPILOT_VOICE,
            "day_from": day_from,
            "day_to": day_to,
        },
    )
    _refuse_past(int(heard or 0))


async def require_operator_day(session: AsyncSession, *, admin_user_id: UUID) -> None:
    _, day_from, day_to = ist_day_bounds()
    heard = await session.scalar(
        text(
            "SELECT count(*) FROM platform_ai_usage WHERE admin_user_id = :who "
            "AND unit_type = :unit AND occurred_at >= :day_from AND occurred_at < :day_to"
        ),
        {"who": admin_user_id, "unit": AI_STT_UNIT_TYPE, "day_from": day_from, "day_to": day_to},
    )
    _refuse_past(int(heard or 0))


async def meter_client(tenant_id: UUID) -> None:
    await speech_to_text.meter_clip(
        tenant_id,
        feature=ASSIST_FEATURE_COPILOT_VOICE,
        model=get_settings().copilot_voice_model,
    )


async def meter_operator(session: AsyncSession, *, admin_user_id: UUID) -> None:
    await record_platform_stt_usage(
        session,
        admin_user_id=admin_user_id,
        ref=new_assist_ref(),
        audio_seconds=speech_to_text.CLIP_CEILING_S,
        model=get_settings().copilot_voice_model,
        feature=ASSIST_FEATURE_COPILOT_VOICE,
        basis="recorder_ceiling",
    )


__all__ = [
    "ASSIST_FEATURE_COPILOT_VOICE",
    "HEAR_TIMEOUT_S",
    "MAX_CLIP_BYTES",
    "Realm",
    "admin_names",
    "client_names",
    "hear",
    "meter_client",
    "meter_operator",
    "read_clip",
    "require_client_day",
    "require_operator_day",
    "require_switched_on",
    "switched_on",
]
