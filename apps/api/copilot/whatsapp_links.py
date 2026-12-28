"""Whose WhatsApp number this is, proved, and the short conversation held there (D-1320).

PROOF IS A CODE THAT TRAVELS BOTH WAYS. A signed-in person asks for a code in Pip's Settings and
sends it to us from their own WhatsApp. The signed-in session says who they are; Meta's signed
webhook says which number it came from. A number typed anywhere (a profile, the alert opt-in, the
sign-up form) proves neither and is never enough.

The code is eight characters from a 31-letter alphabet, lives ten minutes and works once. It is
held in Redis only, as a keyed digest, so nothing readable is stored anywhere.

WHEN A LINK ENDS. The row is deleted, and its conversation with it:
* the person presses Unlink, or sends STOP;
* `pip_whatsapp_relink_days` after it was made;
* they leave the team, are deactivated, or the account closes;
* the number writes under another WhatsApp id (a number given to somebody new, or taken over by a
  swapped SIM, is a new WhatsApp account), or WhatsApp says the person changed their number;
* somebody else proves the same number is theirs.

A LOST PHONE that is still unlocked can read what its owner may read until it is unlinked. It
cannot spend, call or change anything that asks for a confirmation: those open the dashboard and
need a sign-in (`workers/pip_whatsapp`).
"""

from __future__ import annotations

import json
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.authn import codes
from apps.api.compliance.audit import write_audit
from apps.api.copilot.memory import stored_content
from apps.api.copilot.models import MAX_TURN_CHARS
from apps.api.copilot.schemas import MAX_HISTORY, CopilotTurn
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.db.session import whatsapp_person_session
from apps.api.reliability.service import enqueue_outbox

OUTCOME_JOB: Final = "tell_pip_whatsapp_outcome"
CODE_TTL: Final = timedelta(minutes=10)
CODES_AN_HOUR: Final = 5
#: No 0, 1, I, L or O: people read a code from one screen and type it on another.
_ALPHABET: Final = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_CODE_LENGTH: Final = 8
_CODE_RE: Final = re.compile(r"\bPIP[-\s]?([A-Z2-9]{4})[-\s]?([A-Z2-9]{4})\b", re.IGNORECASE)
_CODE_DOMAIN: Final = "pip-whatsapp-link"
#: Meta takes a free-form answer for this long after the person last wrote ("24 hours", pricing
#: and send-messages, read 28 Dec 2026). The conversation is forgotten on the same clock.
WINDOW: Final = timedelta(hours=24)

EndReason = Literal[
    "unlinked", "stopped", "expired", "member_gone", "number_changed", "number_proved_by_other"
]


def missing_setup() -> tuple[str, ...]:
    """The console settings still empty that an answer needs, by name."""
    cfg = get_settings()
    needed = {
        "whatsapp_cloud_access_token": cfg.whatsapp_cloud_access_token,
        "whatsapp_cloud_phone_number_id": cfg.whatsapp_cloud_phone_number_id,
        "whatsapp_cloud_account_id": cfg.whatsapp_cloud_account_id,
        "meta_app_secret": cfg.meta_app_secret,
        "pip_whatsapp_number": cfg.pip_whatsapp_number,
    }
    return tuple(name for name, value in needed.items() if not (value or "").strip())


def is_on() -> bool:
    """Pip answers on our number: switched on, and everything it needs is saved."""
    return get_settings().pip_whatsapp_enabled and not missing_setup()


@dataclass(frozen=True, slots=True)
class Link:
    id: UUID
    tenant_id: UUID
    user_id: UUID
    #: Never logged, and shown only as `masked`.
    phone_e164: str
    person_ref: str | None
    linked_at: datetime
    expires_at: datetime
    chosen_at: datetime | None
    last_message_at: datetime | None

    @property
    def masked(self) -> str:
        return f"{self.phone_e164[:3]} ••••• ••{self.phone_e164[-3:]}"

    def can_be_told(self, now: datetime) -> bool:
        """Would Meta take a free-form message to them now?"""
        return self.last_message_at is not None and now < self.last_message_at + WINDOW


_COLUMNS: Final = (
    "id, tenant_id, user_id, phone_e164, person_ref, linked_at, expires_at, chosen_at, "
    "last_message_at"
)


def _link(row: Any) -> Link:
    return Link(UUID(str(row[0])), UUID(str(row[1])), UUID(str(row[2])), *row[3:])


async def link_of(session: AsyncSession, *, user_id: UUID) -> Link | None:
    """This person's live link in the session's account."""
    row = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM copilot_whatsapp_links "
                "WHERE user_id = :u AND expires_at > now()"
            ),
            {"u": user_id},
        )
    ).first()
    return None if row is None else _link(row)


async def all_links(session: AsyncSession) -> list[Link]:
    """Every link in the session's account, for the hourly sweep."""
    rows = await session.execute(text(f"SELECT {_COLUMNS} FROM copilot_whatsapp_links ORDER BY id"))
    return [_link(row) for row in rows.all()]


async def links_for(who: str) -> list[Link]:
    """Every link of one number or WhatsApp id, in every account, newest choice first. Ended by
    time ones included, so the caller can say so."""
    async with whatsapp_person_session(who) as session:
        rows = await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM copilot_whatsapp_links "
                "ORDER BY chosen_at DESC NULLS LAST, linked_at DESC, id"
            )
        )
        return [_link(row) for row in rows.all()]


# --- the code ------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Code:
    #: Ready to send: `PIP-7K4M-Q2XT`.
    shown: str
    expires_at: datetime

    @property
    def open_url(self) -> str:
        """WhatsApp's own link to our chat with the code already typed
        (faq.whatsapp.com/5913398998672934, read 28 Dec 2026)."""
        number = (get_settings().pip_whatsapp_number or "").lstrip("+")
        return f"https://wa.me/{number}?text={quote(self.shown)}"


def _code_key(digest: str) -> str:
    return f"whyb:pip-wa:code:{digest}"


def _waiting_key(tenant_id: UUID, user_id: UUID) -> str:
    return f"whyb:pip-wa:code-of:{tenant_id}:{user_id}"


async def within(key: str, limit: int, seconds: int) -> bool:
    """Count one more use of `key`; False once it is past `limit` in this window."""
    redis = get_redis()
    used = int(await redis.incr(key))
    if used == 1:
        await redis.expire(key, seconds)
    return used <= limit


async def new_code(*, tenant_id: UUID, user_id: UUID) -> Code:
    """A fresh code for this person in this account. The one before it stops working."""
    if not await within(f"whyb:pip-wa:codes-made:{tenant_id}:{user_id}", CODES_AN_HOUR, 3600):
        raise ProblemError(
            kind="business_rule",
            code="pip_whatsapp_codes_used",
            title="Too many codes",
            detail="You asked for several codes in the last hour.",
            remediation="Wait an hour, then ask for a new one.",
            status=429,
        )
    secret = "".join(secrets.choice(_ALPHABET) for _ in range(_CODE_LENGTH))
    digest = codes.code_fingerprint(secret, domain=_CODE_DOMAIN).hex()
    redis = get_redis()
    waiting = _waiting_key(tenant_id, user_id)
    before = await redis.get(waiting)
    if before is not None:
        await redis.delete(_code_key(str(before)))
    ttl = int(CODE_TTL.total_seconds())
    whose = json.dumps({"tenant_id": str(tenant_id), "user_id": str(user_id)})
    await redis.set(_code_key(digest), whose, ex=ttl)
    await redis.set(waiting, digest, ex=ttl)
    return Code(f"PIP-{secret[:4]}-{secret[4:]}", datetime.now(UTC) + CODE_TTL)


async def drop_code(*, tenant_id: UUID, user_id: UUID) -> None:
    redis = get_redis()
    digest = await redis.getdel(_waiting_key(tenant_id, user_id))
    if digest is not None:
        await redis.delete(_code_key(str(digest)))


def code_in(message: str) -> str | None:
    """The code a message carries, or None when it carries none."""
    found = _CODE_RE.search(message)
    return None if found is None else (found.group(1) + found.group(2)).upper()


async def redeem(secret: str) -> tuple[UUID, UUID] | None:
    """Whose code this is, (account, person), used up by asking."""
    redis = get_redis()
    for candidate in codes.code_fingerprints(secret, domain=_CODE_DOMAIN):
        held = await redis.getdel(_code_key(candidate.hex()))
        if held is not None:
            whose = json.loads(str(held))
            tenant_id, user_id = UUID(whose["tenant_id"]), UUID(whose["user_id"])
            await redis.delete(_waiting_key(tenant_id, user_id))
            return tenant_id, user_id
    return None


# --- making and ending a link ----------------------------------------------------------


async def make_link(
    session: AsyncSession,
    *,
    actor: Principal,
    phone_e164: str,
    person_ref: str | None,
) -> Link:
    """The number is this person's from now on, in the session's account. It replaces their own
    earlier number, and whoever in this account had this number before."""
    assert actor.tenant_id is not None and actor.user_id is not None
    await session.execute(
        text("DELETE FROM copilot_whatsapp_links WHERE user_id = :u OR phone_e164 = :p"),
        {"u": actor.user_id, "p": phone_e164},
    )
    row = (
        await session.execute(
            text(
                "INSERT INTO copilot_whatsapp_links (id, tenant_id, user_id, phone_e164, "
                "person_ref, linked_at, expires_at, chosen_at, last_message_at, message_count) "
                "VALUES (:id, :t, :u, :p, :ref, now(), now() + make_interval(days => :days), "
                f"now(), now(), 1) RETURNING {_COLUMNS}"
            ),
            {
                "id": uuid7(),
                "t": actor.tenant_id,
                "u": actor.user_id,
                "p": phone_e164,
                "ref": person_ref,
                "days": get_settings().pip_whatsapp_relink_days,
            },
        )
    ).one()
    made = _link(row)
    # No address: the act arrived as a WhatsApp message, not a request of theirs.
    await _audit(session, made, action="copilot.whatsapp_linked", actor=actor)
    return made


async def end_link(
    session: AsyncSession,
    link: Link,
    reason: EndReason,
    *,
    actor: Principal | None = None,
    ip: str | None = None,
) -> bool:
    """End one link. False when it was already over."""
    gone = await session.execute(
        text("DELETE FROM copilot_whatsapp_links WHERE id = :id"), {"id": link.id}
    )
    if not rowcount_of(gone):
        return False
    await _audit(
        session, link, action="copilot.whatsapp_unlinked", actor=actor, ip=ip, reason=reason
    )
    return True


async def _audit(
    session: AsyncSession,
    link: Link,
    *,
    action: str,
    actor: Principal | None,
    ip: str | None = None,
    **facts: str,
) -> None:
    await write_audit(
        session,
        action=action,
        actor=actor,
        actor_type=None if actor is not None else "system",
        tenant_id=link.tenant_id,
        object_type="user",
        object_id=str(link.user_id),
        ip=ip,
        summary={"via": "whatsapp", **facts},
    )


async def choose(session: AsyncSession, link: Link) -> None:
    """Pip answers this number about this account from now on."""
    await session.execute(
        text(
            "UPDATE copilot_whatsapp_links SET chosen_at = clock_timestamp(), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": link.id},
    )


async def heard(session: AsyncSession, link: Link, *, person_ref: str | None, at: datetime) -> None:
    """They wrote: the 24 hours start again, and WhatsApp's id for them is learned once."""
    await session.execute(
        text(
            "UPDATE copilot_whatsapp_links SET message_count = message_count + 1, "
            "last_message_at = GREATEST(last_message_at, CAST(:at AS timestamptz)), "
            "person_ref = COALESCE(person_ref, CAST(:ref AS text)), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": link.id, "at": at, "ref": person_ref},
    )


async def queue_outcome(session: AsyncSession, *, tenant_id: UUID, action_id: UUID) -> None:
    """An approval was decided in the dashboard: if it was asked for on WhatsApp, say there what
    it did, once this transaction commits."""
    asked_there = await session.scalar(
        text("SELECT 1 FROM copilot_actions WHERE id = :id AND source = 'whatsapp'"),
        {"id": action_id},
    )
    if asked_there is not None:
        await enqueue_outbox(
            session,
            job=OUTCOME_JOB,
            payload={"tenant_id": str(tenant_id), "action_id": str(action_id)},
        )


# --- the conversation ------------------------------------------------------------------


async def history(session: AsyncSession, link: Link) -> list[CopilotTurn]:
    """What was said here in the last day, oldest first, as many turns as the panel replays."""
    rows = await session.execute(
        text(
            "SELECT role, content FROM copilot_whatsapp_turns WHERE link_id = :l "
            "AND created_at > now() - make_interval(secs => :keep) "
            "ORDER BY created_at DESC, id DESC LIMIT :n"
        ),
        {"l": link.id, "keep": WINDOW.total_seconds(), "n": MAX_HISTORY},
    )
    turns = [CopilotTurn(role=row[0], content=row[1]) for row in reversed(rows.all())]
    # An answer whose question fell outside the window reads as Pip speaking first.
    return turns[1:] if turns and turns[0].role == "assistant" else turns


async def keep_exchange(session: AsyncSession, link: Link, *, asked: str, answered: str) -> None:
    """One question and its answer, stored as said, as the panel's turns are (D-788)."""
    for role, said in (("user", asked), ("assistant", answered)):
        content = stored_content(said, cap=MAX_TURN_CHARS)
        if content:
            await session.execute(
                text(
                    "INSERT INTO copilot_whatsapp_turns (id, tenant_id, user_id, link_id, role, "
                    "content, created_at) SELECT :id, l.tenant_id, l.user_id, l.id, :role, "
                    ":content, clock_timestamp() FROM copilot_whatsapp_links l WHERE l.id = :l"
                ),
                {"id": uuid7(), "l": link.id, "role": role, "content": content},
            )


async def forget_old(session: AsyncSession) -> int:
    """Delete this account's turns that are past their day."""
    gone = await session.execute(
        text(
            "DELETE FROM copilot_whatsapp_turns "
            "WHERE created_at <= now() - make_interval(secs => :keep)"
        ),
        {"keep": WINDOW.total_seconds()},
    )
    return int(rowcount_of(gone) or 0)


__all__ = [
    "CODE_TTL",
    "OUTCOME_JOB",
    "WINDOW",
    "Code",
    "EndReason",
    "Link",
    "all_links",
    "choose",
    "code_in",
    "drop_code",
    "end_link",
    "forget_old",
    "heard",
    "history",
    "is_on",
    "keep_exchange",
    "link_of",
    "links_for",
    "make_link",
    "missing_setup",
    "new_code",
    "queue_outcome",
    "redeem",
    "within",
]
