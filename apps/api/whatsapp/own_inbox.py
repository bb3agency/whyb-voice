"""What people write to WHYB Voice's OWN WhatsApp number, for Pip (D-1320).

`webhooks.extract_events` keeps no words, and clients' numbers stay that way. This reads the same
signed delivery a second time, for our own account and number only, and only while Pip on WhatsApp
is switched on.

THE WORDS TRAVEL SEALED. A job payload, a dead job and a log line are all kept longer than a
message should be, so none of them holds one: the message is sealed into Redis for a few hours
under its digest, and the job is told only whose queue to read.

IN ORDER, ONCE. Meta may deliver out of order and repeats a delivery for up to 7 days
(webhooks/overview, read 28 Dec 2026). Each message is claimed once in `webhook_inbox_events` and
put on its person's own queue by Meta's time for it; `workers/pip_whatsapp` answers one queue at a
time, oldest first.
"""

from __future__ import annotations

import json
import time
from dataclasses import asdict, dataclass
from typing import Any, Final, Literal

from apps.api.authn import codes
from apps.api.core.envelope import open_fields, seal_to_fields
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.reliability.service import (
    claim_inbox_event,
    mark_inbox_failed,
    mark_inbox_processed,
)
from apps.api.whatsapp.webhooks import (
    MESSAGES,
    WABA_OBJECT,
    asks_to_stop,
    message_ref,
    own_waba_id,
    person_ref,
)

log = get_logger(__name__)

ANSWER_JOB: Final = "answer_pip_whatsapp"
INBOX_PROVIDER: Final = "pip_whatsapp"
#: How long an unread message waits. Past it nobody is still waiting for the answer.
KEEP_S: Final = 6 * 3600
#: A message longer than this is cut. The panel's own bound on a question (`copilot/schemas`).
MAX_TEXT: Final = 8_000

MessageKind = Literal["text", "button", "voice", "other", "number_changed"]


@dataclass(frozen=True, slots=True)
class OwnMessage:
    """One message to our number. Sealed while it waits (`_seal`), never logged."""

    #: Meta's id for it, which holds the person's number: used to mark it read, then dropped.
    message_id: str
    kind: MessageKind
    #: When Meta says it was written, in seconds.
    at: int
    #: None when the person hides their number behind a username; `person` is then who they are.
    phone_e164: str | None = None
    #: WhatsApp's own id for the person, which a message may be sent to in place of a number.
    user_id: str | None = None
    text: str = ""
    #: The id we gave the button or list row they tapped.
    tapped: str = ""
    media_id: str = ""
    media_type: str = ""
    stop: bool = False

    @property
    def person(self) -> str | None:
        """The one-way handle of WhatsApp's id for them, as links store it."""
        return person_ref(self.user_id) if self.user_id else None

    @property
    def ref(self) -> str:
        return message_ref(self.message_id)

    @property
    def address(self) -> dict[str, str]:
        """How Meta is told where an answer goes."""
        if self.phone_e164:
            return {"to": self.phone_e164.lstrip("+")}
        return {"recipient": self.user_id or ""}

    def queue(self) -> str:
        """The key of this person's queue. A keyed digest: a number is short enough to be tried."""
        return codes.code_fingerprint(
            self.phone_e164 or self.user_id or "", domain="pip-whatsapp-person"
        ).hex()


def _said(value: Any, limit: int) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def _digits(value: Any) -> str | None:
    found = _said(value, 32)
    return f"+{found}" if found.isdigit() and 8 <= len(found) <= 15 else None


def _read(message: dict[str, Any]) -> OwnMessage | None:
    kind = message.get("type")
    message_id, stamp = _said(message.get("id"), 512), _said(message.get("timestamp"), 16)
    phone, user = _digits(message.get("from")), _said(message.get("from_user_id"), 256)
    # A reaction is not a question, and `unsupported` is Meta saying it could not read it either.
    if not message_id or not (phone or user) or kind in ("reaction", "unsupported"):
        return None
    part = message.get(str(kind)) if isinstance(message.get(str(kind)), dict) else {}
    assert isinstance(part, dict)
    found: dict[str, Any] = {
        "message_id": message_id,
        "kind": "other",
        "at": int(stamp) if stamp.isdigit() else int(time.time()),
        "phone_e164": phone,
        "user_id": user or None,
        "stop": asks_to_stop(message),
    }
    if kind == "text":
        found |= {"kind": "text", "text": _said(part.get("body"), MAX_TEXT)}
    elif kind == "interactive":
        reply = part.get("button_reply") or part.get("list_reply")
        if isinstance(reply, dict):
            found |= {
                "kind": "button",
                "tapped": _said(reply.get("id"), 256),
                "text": _said(reply.get("title"), 128),
            }
    elif kind == "audio":
        found |= {
            "kind": "voice",
            "media_id": _said(part.get("id"), 64),
            "media_type": _said(part.get("mime_type"), 64),
        }
    elif kind == "system":
        # `user_changed_number`, or `user_changed_user_id` when the new number is hidden
        # (business-scoped-user-ids, read 28 Dec 2026). Either way the old link is over.
        if not _said(part.get("type"), 64).startswith("user_changed"):
            return None
        found |= {
            "kind": "number_changed",
            "user_id": _said(part.get("previous_user_id"), 256) or user or None,
        }
    return OwnMessage(**found)


def own_messages(payload: Any) -> list[OwnMessage]:
    """The messages in a delivery that were written to our own number."""
    settings = get_settings()
    ours, number = own_waba_id(), (settings.whatsapp_cloud_phone_number_id or "").strip()
    if not ours or not number or not isinstance(payload, dict):
        return []
    if payload.get("object") != WABA_OBJECT:
        return []
    found: list[OwnMessage] = []
    entries = payload.get("entry")
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict) or str(entry.get("id")) != ours:
            continue
        changes = entry.get("changes")
        for change in changes if isinstance(changes, list) else []:
            value = change.get("value") if isinstance(change, dict) else None
            if not isinstance(value, dict) or change.get("field") != MESSAGES:
                continue
            about = value.get("metadata")
            if not isinstance(about, dict) or str(about.get("phone_number_id")) != number:
                continue
            messages = value.get("messages")
            for message in messages if isinstance(messages, list) else []:
                read = _read(message) if isinstance(message, dict) else None
                if read is not None:
                    found.append(read)
    return found


def _context(ref: str) -> str:
    return f"pip-whatsapp-message:{ref}"


def _message_key(ref: str) -> str:
    return f"whyb:pip-wa:message:{ref}"


def queue_key(queue: str) -> str:
    return f"whyb:pip-wa:queue:{queue}"


def seal(message: OwnMessage) -> str:
    sealed = seal_to_fields(json.dumps(asdict(message)), context=_context(message.ref))
    return json.dumps(sealed)


def unseal(sealed: str, ref: str) -> OwnMessage:
    return OwnMessage(**json.loads(open_fields(json.loads(sealed), context=_context(ref))))


async def _put(message: OwnMessage) -> None:
    redis = get_redis()
    queue = queue_key(message.queue())
    await redis.set(_message_key(message.ref), seal(message), ex=KEEP_S)
    # Meta's time has whole seconds; within one, the order they reached us decides.
    await redis.zadd(queue, {f"{time.time_ns():020d}:{message.ref}": float(message.at)})
    await redis.expire(queue, KEEP_S)


async def next_message(queue: str) -> tuple[str, OwnMessage | None] | None:
    """The oldest waiting message and its place in the queue, left there until `done`. The
    message is None when it ran out before anybody read it."""
    redis = get_redis()
    waiting = await redis.zrange(queue_key(queue), 0, 0)
    if not waiting:
        return None
    place = str(waiting[0])
    ref = place.partition(":")[2]
    sealed = await redis.get(_message_key(ref))
    return place, None if sealed is None else unseal(str(sealed), ref)


async def done(queue: str, place: str) -> None:
    """This message is finished with: off the queue, and its words gone."""
    redis = get_redis()
    await redis.zrem(queue_key(queue), place)
    await redis.delete(_message_key(place.partition(":")[2]))


async def queue_own_messages(payload: Any) -> int:
    """Put every new message to our number on its person's queue. Raises when it could not, so
    the route answers 503 and Meta delivers again."""
    if not get_settings().pip_whatsapp_enabled:
        return 0
    taken = 0
    for message in own_messages(payload):
        ref = message.ref
        async with untenanted_session() as session:
            claim = await claim_inbox_event(
                session,
                provider=INBOX_PROVIDER,
                event_key=ref,
                payload_hash=ref,
                event_name=MESSAGES,
            )
        if claim.state == "duplicate":
            continue
        try:
            await _put(message)
            await enqueue(ANSWER_JOB, {"queue": message.queue()}, job_id=f"pip-wa:{ref}")
        except Exception as exc:
            async with untenanted_session() as session:
                await mark_inbox_failed(session, row_id=claim.row_id, error=type(exc).__name__)
            raise
        async with untenanted_session() as session:
            await mark_inbox_processed(session, row_id=claim.row_id)
        taken += 1
    return taken


__all__ = [
    "ANSWER_JOB",
    "KEEP_S",
    "MessageKind",
    "OwnMessage",
    "done",
    "next_message",
    "own_messages",
    "queue_key",
    "queue_own_messages",
    "seal",
    "unseal",
]
