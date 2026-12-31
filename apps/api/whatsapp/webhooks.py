"""Meta's WhatsApp webhooks, normalized to OUR events (D-784).

WHYB Voice runs one Meta app for every client, so every client's WABA delivers to one
callback (`hook_routes.py`). Each delivery is `{"object": "whatsapp_business_account",
"entry": [{"id": <WABA id>, "changes": [{"field", "value"}]}]}` and may batch up to 1,000
updates; Meta retries a failed delivery "for up to 7 days" and asks receivers to deduplicate
(webhooks/overview.md, webhooks/create-webhook-endpoint.md, read 15 Oct 2026).

WHAT IS KEPT, WHAT IS DROPPED (hard rule 6). Only what an operator or the client acts on
leaves this module: a template's verdict, an account or quality event's code, a failed
delivery's error code and a digest of Meta's message id (`message_ref`), whose raw form carries
the person's number. A status's `recipient_id` is that number, and is kept only beside the
person's WhatsApp id, which is matched to it (`people`); of an inbound customer message only the
sender, whether it asks to stop, which of our messages it answers and which of our own reply
buttons it is are kept, never its words (WHYB Voice keeps no WhatsApp
inbox — founder decision 6, send-only). Coexistence echoes (`smb_message_echoes`) are likewise
not stored while coexistence is off; showing them is a condition of turning it on (OPERATIONS
gate W-6).
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import asdict, dataclass, field, replace
from typing import Any, Final, Literal, get_args

from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.ingest.meta import MAX_OBJECT_ID_LEN
from apps.api.whatsapp import graph

log = get_logger(__name__)

WABA_OBJECT: Final = "whatsapp_business_account"
#: The most events one delivery may put us to work for. Meta batches "a maximum of 1000
#: updates"; each of ours is one inbox claim and one queued job.
MAX_EVENTS_PER_DELIVERY: Final = 1000

TEMPLATE_STATUS: Final = "message_template_status_update"
TEMPLATE_CATEGORY: Final = "template_category_update"
TEMPLATE_QUALITY: Final = "message_template_quality_update"
ACCOUNT_REVIEW: Final = "account_review_update"
ACCOUNT_ALERTS: Final = "account_alerts"
ACCOUNT_FIELDS: Final = frozenset({"account_update", ACCOUNT_ALERTS, ACCOUNT_REVIEW})
CAPABILITY: Final = "business_capability_update"
SECURITY: Final = "security"
PHONE_QUALITY: Final = "phone_number_quality_update"
PHONE_NAME: Final = "phone_number_name_update"
MESSAGES: Final = "messages"

#: The fields the founder subscribes our Meta app to (`runbooks/whatsapp-tech-provider.md`
#: step 6): every one a kind below acts on. Meta's app `/subscriptions` edge cannot set
#: WhatsApp's ("Use the App Dashboard instead", graph-api/reference/app/subscriptions, read
#: 19 Dec 2026), so the console lists them to tick by hand. `user_preferences` is left out: Meta
#: itself stops marketing messages to a person who opted out (error 131050).
SUBSCRIBE_TO: Final = (
    MESSAGES,
    TEMPLATE_STATUS,
    TEMPLATE_CATEGORY,
    TEMPLATE_QUALITY,
    "account_update",
    ACCOUNT_ALERTS,
    ACCOUNT_REVIEW,
    CAPABILITY,
    PHONE_QUALITY,
    PHONE_NAME,
    SECURITY,
)

#: The kinds read from a `messages` change, which carry that message's own time.
_FROM_MESSAGES: Final = frozenset({"reply", "send_failed", "delivered", "charged"})
#: `pricing.type` of a status whose message Meta bills (webhooks/reference/messages/status.md,
#: read 19 Dec 2026). The other types are free ones.
BILLABLE_PRICING: Final = "regular"
#: Message statuses that prove a message reached the person. `sent` only means Meta took it.
DELIVERED_STATUSES: Final = frozenset({"delivered", "read"})
#: `other_info.title` of a template whose pause is over. Meta names no `event` for it
#: (webhooks/reference/message_template_status_update, read 20 Dec 2026), so the title decides.
UNPAUSED: Final = "UNPAUSE"

#: Account-level codes (`_account_code`) that mean sending is stopped.
#: `DISABLED_UPDATE` and `ACCOUNT_RESTRICTION` stand for a delivery that named no ban state
#: or restriction, read the cautious way.
ACCOUNT_STOPPING: Final = frozenset(
    {
        "PARTNER_REMOVED",
        "PARTNER_APP_UNINSTALLED",
        "DISABLED_UPDATE",
        "DISABLE",
        "ACCOUNT_RESTRICTION",
        "RESTRICTED_BIZ_INITIATED_MESSAGING",
        "ACCOUNT_DELETED",
        "ACCOUNT_OFFBOARDED",
        "BUSINESS_VERIFICATION_REJECTED",
        "ACCOUNT_REVIEW_REJECTED",
    }
)
#: Meta blocks our kind of message for some days (policy-enforcement, read 20 Dec 2026: 1, 3, 5, 7
#: or 30). It says when that ends and sends nothing when it has, so `sends.lift_restriction` does.
ACCOUNT_RESTRICTED: Final = frozenset({"ACCOUNT_RESTRICTION", "RESTRICTED_BIZ_INITIATED_MESSAGING"})
#: The owner has to know and messages still go: Meta's first answer to a violation is a warning, a
#: planned disabling has not happened yet, and we send no replies (same page).
ACCOUNT_WARNING: Final = frozenset(
    {
        "ACCOUNT_VIOLATION",
        "SCHEDULE_FOR_DISABLE",
        "RESTRICTED_CUSTOMER_INITIATED_MESSAGING",
    }
)
#: The client took our app's access away in Meta Business settings: the token is dead.
TOKEN_GONE: Final = frozenset({"PARTNER_REMOVED", "PARTNER_APP_UNINSTALLED"})
#: Meta lifted what stopped the account. It returns to `connected` unless a set-up step or
#: the token still needs the owner.
ACCOUNT_RESTORED: Final = frozenset({"REINSTATE", "ACCOUNT_RECONNECTED", "ACCOUNT_REVIEW_APPROVED"})


def _restriction(value: dict[str, Any]) -> dict[str, Any]:
    """The restriction that matters here out of the several one event can carry: the one on
    starting chats, which is every message we send."""
    found = value.get("restriction_info")
    parts = [r for r in found if isinstance(r, dict)] if isinstance(found, list) else []
    ours = (r for r in parts if r.get("restriction_type") in ACCOUNT_RESTRICTED)
    return next(ours, parts[0] if parts else {})


def _account_code(event: str | None, value: dict[str, Any]) -> str | None:
    """The most specific code in an `account_update`: the ban state of a `DISABLED_UPDATE`
    (`DISABLE`, `SCHEDULE_FOR_DISABLE`, `REINSTATE`) and the restriction of an
    `ACCOUNT_RESTRICTION` (`RESTRICTED_BIZ_INITIATED_MESSAGING`, …), because the event name
    alone cannot tell a ban from a reinstatement (webhooks/reference/account_update.md, read
    18 Dec 2026)."""
    if event == "DISABLED_UPDATE":
        ban = value.get("ban_info")
        state = _s(ban.get("waba_ban_state"), 64) if isinstance(ban, dict) else None
        return state or event
    if event == "ACCOUNT_RESTRICTION":
        return _s(_restriction(value).get("restriction_type"), 64) or event
    return event


@dataclass(frozen=True, slots=True)
class WabaEvent:
    """One thing Meta told us about one WABA, in our words. `kind` decides the handler."""

    waba_id: str
    kind: str
    change: str
    code: str | None = None
    detail: dict[str, str] = field(default_factory=dict)
    #: When Meta says it happened, in seconds: a message's own `timestamp`, else the entry's
    #: `time`. It also tells two events apart that have no message id of their own: a template
    #: paused, reinstated and paused again is three events, not two.
    at: str | None = None

    def key(self) -> str:
        """The dedupe key: the same event redelivered hashes the same. One that names its
        message is that message's, whenever it is told."""
        told = replace(self, at=None) if self.detail.get("message_ref") else self
        return hashlib.sha256(graph.dumps(asdict(told)).encode()).hexdigest()

    def payload(self) -> dict[str, Any]:
        return asdict(self)


def _s(value: Any, limit: int = 128) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str) and value.strip():
        cleaned = "".join(ch for ch in value.strip() if ch.isprintable())
        return cleaned[:limit] or None
    return None


#: Meta's `phone_number_name_update` decisions in the words of the number's own `name_status`,
#: so the screen reads one vocabulary: a name the webhook calls REJECTED is DECLINED on the
#: number (display-names.md, webhooks/reference/phone_number_name_update.md and
#: business-phone-numbers/phone-numbers.md, read 19 Dec 2026).
NAME_DECISIONS: Final[dict[str, str]] = {
    "APPROVED": "APPROVED",
    "REJECTED": "DECLINED",
    "PENDING": "PENDING_REVIEW",
    "DEFERRED": "PENDING_REVIEW",
}


def _id(value: Any) -> str | None:
    found = _s(value, MAX_OBJECT_ID_LEN)
    return found if found is not None and found.isdigit() else None


def own_waba_id() -> str | None:
    """WHYB Voice's own WhatsApp account, beside the clients' on this one callback."""
    return (get_settings().whatsapp_cloud_account_id or "").strip() or None


def message_ref(message_id: str) -> str:
    """The one-way handle we keep in place of a WhatsApp message id.

    A `wamid.` id is base64 of a record holding the recipient's number in clear: Meta's
    example status id `wamid.HBgLMTY1MDM4Nzk0MzkVAgARGBI3...` decodes to the digits
    16503879439 (developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples,
    read 9 Nov 2026). Kept raw on a lead's timeline it would be the person's number in a
    table neither erasure reaches (`scripts/check_erasure_coverage` exempts `lead_events`
    because no producer writes one). The SHA-256 digest still pairs a failed-delivery
    report with its send, and the id's random half keeps it from being reversed by trying
    every number."""
    return hashlib.sha256(message_id.encode("utf-8")).hexdigest()


def person_ref(user_id: str) -> str:
    """The one-way handle we keep in place of a person's business-scoped user id
    (`people`). Enough to know them again, and of no use to anybody else."""
    return hashlib.sha256(f"whatsapp-user:{user_id}".encode()).hexdigest()


def _pair(number: str | None, user_id: Any) -> dict[str, str | None]:
    """A report's person: the handle of their WhatsApp id, and their number beside it."""
    known = _s(user_id, 256)
    if known is None:
        return {}
    return {"person_ref": person_ref(known), "to_e164": f"+{number}" if number else None}


def _detail(**values: Any) -> dict[str, str]:
    return {k: v for k, v in values.items() if isinstance(v, str)}


#: A whole message that asks a business to stop writing, by keyword or by the button a template
#: offers for it. Matched whole: "stop" inside a sentence is usually about something else.
_STOP_WORDS: Final = frozenset(
    {
        "stop",
        "stop all",
        "stop messages",
        "stop messaging",
        "stop messaging me",
        "stop promotions",
        "unsubscribe",
        "opt out",
        "optout",
        "no more messages",
    }
)


#: Said around the request and no part of it.
_POLITE: Final = frozenset({"please", "pls", "plz", "kindly"})


def _only_stop(words: str) -> bool:
    """A letter of another script is a word we do not read, so with one the request is not taken for
    a bare "stop"; a picture or a mark beside it says nothing."""
    if len(words) > 40 or any(c.isalpha() and not c.isascii() for c in words):
        return False
    said = re.sub(r"[^a-z]+", " ", words.lower()).split()
    return " ".join(word for word in said if word not in _POLITE) in _STOP_WORDS


def _asks_to_stop(message: dict[str, Any]) -> bool:
    """Whether the message is only a request to stop. A typed one holds its words in
    `text.body`, a tapped template button in `button.text`, a tapped reply button in
    `interactive.button_reply.title` (Meta's webhooks/reference/messages pages, REPORTED: read
    through a search on 25 Dec 2026, the host is blocked here)."""
    typed, button, tapped = (message.get(k) for k in ("text", "button", "interactive"))
    reply = tapped.get("button_reply") if isinstance(tapped, dict) else None
    said = (
        typed.get("body") if isinstance(typed, dict) else None,
        button.get("text") if isinstance(button, dict) else None,
        reply.get("title") if isinstance(reply, dict) else None,
    )
    return any(_only_stop(words) for words in said if isinstance(words, str))


#: What a reply button of ours stands for: the payload it is sent with (`booking_messages`).
Tap = Literal["coming", "new_time", "cancel", "no", "call_me"]
_TAPS: Final = frozenset(get_args(Tap))


def _tap(message: dict[str, Any]) -> str | None:
    """Which of our buttons they tapped (webhooks/reference/messages/button, read 31 Dec 2026).
    Any other payload is another sender's, or a button's own words, and is not kept."""
    button = message.get("button")
    payload = button.get("payload") if isinstance(button, dict) else None
    return payload if isinstance(payload, str) and payload in _TAPS else None


def _from_change(waba_id: str, name: str, value: dict[str, Any]) -> list[WabaEvent]:
    if name == TEMPLATE_STATUS:
        # `reason` is Meta's code (`INVALID_FORMAT`, `PROMOTIONAL`, …) and `NONE` on a pause,
        # whose kind is `other_info.title` (`FIRST_PAUSE`, `SECOND_PAUSE`, `DISABLED`, …).
        # `rejection_info.reason` is free text about the template's words and is not kept.
        # (webhooks/reference/message_template_status_update.md, read 18 Dec 2026.)
        other = value.get("other_info")
        title = _s(other.get("title"), 64) if isinstance(other, dict) else None
        unpaused = title == UNPAUSED
        reason = _s(value.get("reason"), 64)
        if reason is None or reason.upper() == "NONE":
            reason = title
        return [
            WabaEvent(
                waba_id,
                "template_status",
                name,
                UNPAUSED if unpaused else _s(value.get("event"), 32),
                _detail(
                    template_id=_id(value.get("message_template_id")),
                    name=_s(value.get("message_template_name"), 512),
                    language=_s(value.get("message_template_language"), 16),
                    reason=None if unpaused else reason,
                ),
            )
        ]
    if name == TEMPLATE_CATEGORY:
        # Meta warns a day ahead with `correct_category` (what it will become) beside
        # `new_category` (what it still is), then sends `new_category` with
        # `previous_category` once applied (templates/template-categorization.md, read
        # 18 Dec 2026). Either way the category the template ends in is the one kept.
        return [
            WabaEvent(
                waba_id,
                "template_category",
                name,
                _s(value.get("correct_category"), 32) or _s(value.get("new_category"), 32),
                _detail(
                    template_id=_id(value.get("message_template_id")),
                    name=_s(value.get("message_template_name"), 512),
                    language=_s(value.get("message_template_language"), 16),
                    previous=_s(value.get("previous_category"), 32),
                ),
            )
        ]
    if name == TEMPLATE_QUALITY:
        return [
            WabaEvent(
                waba_id,
                "template_quality",
                name,
                _s(value.get("new_quality_score"), 32),
                _detail(
                    template_id=_id(value.get("message_template_id")),
                    name=_s(value.get("message_template_name"), 512),
                    language=_s(value.get("message_template_language"), 16),
                ),
            )
        ]
    if name == ACCOUNT_REVIEW:
        # `APPROVED`, `REJECTED`, `PENDING`, `DEFERRED` (webhooks/reference/
        # account_review_update, read 19 Dec 2026), named for what was decided so a bare
        # "REJECTED" on a screen is not read as a template's.
        decision = _s(value.get("decision"), 32)
        code = f"ACCOUNT_REVIEW_{decision}" if decision else None
        return [WabaEvent(waba_id, "account", name, code)]
    if name == ACCOUNT_ALERTS:
        # The type is inside `alert_info` (webhooks/reference/account_alerts, read
        # 19 Dec 2026).
        info = value.get("alert_info")
        kind = _s(info.get("alert_type"), 64) if isinstance(info, dict) else None
        return [WabaEvent(waba_id, "account", name, kind or _s(value.get("alert_type"), 64))]
    if name in ACCOUNT_FIELDS:
        # Which app was removed, so another provider's removal is not read as ours.
        info = value.get("waba_info")
        app_id = _id(info.get("partner_app_id")) if isinstance(info, dict) else None
        return [
            WabaEvent(
                waba_id,
                "account",
                name,
                _account_code(_s(value.get("event"), 64), value),
                _detail(partner_app_id=app_id, ends=_s(_restriction(value).get("expiration"), 16)),
            )
        ]
    if name == CAPABILITY:
        # A limit that moved, in either direction; a string tier or a bare number (webhooks/
        # reference/business_capability_update, read 19 Dec 2026, shows both).
        return [
            WabaEvent(
                waba_id,
                "capability",
                name,
                None,
                _detail(limit=_s(value.get("max_daily_conversations_per_business"), 32)),
            )
        ]
    if name == SECURITY:
        # `PIN_CHANGED`, `PIN_RESET_REQUEST`, `PIN_REQUEST_SUCCESS` (webhooks/reference/
        # security, read 19 Dec 2026). The requester's Meta user id is not kept.
        return [WabaEvent(waba_id, "security", name, _s(value.get("event"), 32))]
    if name == PHONE_QUALITY:
        # `max_daily_conversations_per_business` replaces `current_limit`, which Meta marks
        # for removal (webhooks/reference/phone_number_quality_update.md, read 18 Dec 2026).
        limit = _s(value.get("max_daily_conversations_per_business"), 32) or _s(
            value.get("current_limit"), 32
        )
        return [
            WabaEvent(
                waba_id, "phone_quality", name, _s(value.get("event"), 32), _detail(limit=limit)
            )
        ]
    if name == PHONE_NAME:
        return [
            WabaEvent(
                waba_id,
                "phone_name",
                name,
                _s(value.get("decision"), 32),
                _detail(
                    reason=_s(value.get("rejection_reason"), 48),
                    number=_id(value.get("display_phone_number")),
                ),
            )
        ]
    if name == MESSAGES:
        events: list[WabaEvent] = []
        # An account may hold numbers we do not send from; the worker leaves those alone.
        metadata = value.get("metadata")
        number_id = _id(metadata.get("phone_number_id")) if isinstance(metadata, dict) else None
        # A message a person sent to the client's number (D-940): only that it arrived, from
        # which number, and whether it is nothing but a request to stop. Its text goes no
        # further than that question (`_asks_to_stop`). Its id travels only as `message_ref`:
        # the raw `wamid.` holds the number in clear and would otherwise ride the queued job.
        # The digest still tells two replies apart.
        messages = value.get("messages")
        for message in messages if isinstance(messages, list) else []:
            if not isinstance(message, dict):
                continue
            # Meta leaves `from` out when the person writes under a username and their number is
            # not known to the business ("omitted if user's phone number is unavailable",
            # embedded-signup/onboarding-business-app-users, read through a search on 27 Dec
            # 2026). `from_user_id` is then who they are (`people`), and `context.id` which of
            # our messages they answered.
            sender = _id(message.get("from"))
            context = message.get("context")
            answered = _s(context.get("id"), 256) if isinstance(context, dict) else None
            wrote = _s(message.get("from_user_id"), 256)
            if sender is None and answered is None and wrote is None:
                if _asks_to_stop(message):
                    log.warning("whatsapp_stop_from_nobody_known", extra={"waba_id": waba_id})
                continue
            reply_id = _s(message.get("id"), 256)
            events.append(
                WabaEvent(
                    waba_id,
                    "reply",
                    name,
                    None,
                    _detail(
                        from_e164=f"+{sender}" if sender else None,
                        answers=message_ref(answered) if answered and not sender else None,
                        about=message_ref(answered) if answered else None,
                        tap=_tap(message),
                        person_ref=person_ref(wrote) if wrote else None,
                        stop="yes" if _asks_to_stop(message) else None,
                        message_ref=message_ref(reply_id) if reply_id else None,
                        number_id=number_id,
                    ),
                    _s(message.get("timestamp"), 32),
                )
            )
        statuses = value.get("statuses")
        for status in statuses if isinstance(statuses, list) else []:
            word = _s(status.get("status"), 16) if isinstance(status, dict) else None
            pricing = status.get("pricing") if isinstance(status, dict) else None
            counted = isinstance(pricing, dict) and pricing.get("type") == BILLABLE_PRICING
            person = (
                _pair(_id(status.get("recipient_id")), status.get("recipient_user_id"))
                if isinstance(status, dict)
                else {}
            )
            # Meta's price comes with `sent` or with one of `delivered` and `read`, and may be left
            # out of the second (webhooks/reference/messages/status, read 20 Dec 2026), so a
            # billed `sent` counts as paid for and not as delivered.
            if word in DELIVERED_STATUSES or (word == "sent" and counted):
                # That a message from the number reached someone, whether Meta bills it, and
                # whose WhatsApp id goes with whose number. No message id but for our own
                # account, whose warnings to admins are followed until they arrive
                # (`workers/service_warnings`).
                arrived = _s(status.get("id"), 256) if word in DELIVERED_STATUSES else None
                ours = waba_id == own_waba_id()
                events.append(
                    WabaEvent(
                        waba_id,
                        "delivered" if word in DELIVERED_STATUSES else "charged",
                        name,
                        word,
                        _detail(
                            number_id=number_id,
                            counted="yes" if counted else None,
                            message_ref=message_ref(arrived) if ours and arrived else None,
                            **person,
                        ),
                        _s(status.get("timestamp"), 32),
                    )
                )
                continue
            if not isinstance(status, dict) or word != "failed":
                continue
            errors = status.get("errors")
            first = errors[0] if isinstance(errors, list) and errors else {}
            code = _s(first.get("code"), 16) if isinstance(first, dict) else None
            failed = _s(status.get("id"), 256)
            events.append(
                WabaEvent(
                    waba_id,
                    "send_failed",
                    name,
                    code,
                    _detail(
                        message_ref=message_ref(failed) if failed else None,
                        number_id=number_id,
                        **person,
                    ),
                    _s(status.get("timestamp"), 32),
                )
            )
        return events
    return []


def _waba_of(entry_id: str | None, name: str, value: dict[str, Any]) -> str | None:
    """The account a change is about. A `PARTNER_*` `account_update` is addressed to OUR
    business portfolio and names the client's account inside `waba_info`
    (webhooks/reference/account_update.md, the "Partner app uninstalled" and "Partner removed"
    examples, read 19 Dec 2026); read off the entry, a client removing us matched nobody."""
    info = value.get("waba_info") if name == "account_update" else None
    named = _id(info.get("waba_id")) if isinstance(info, dict) else None
    return named or entry_id


def extract_events(payload: Any) -> list[WabaEvent]:
    """Meta's delivery → our events. Anything not ours is skipped, never an error: a 4xx
    would make Meta retry a delivery that is fine."""
    if not isinstance(payload, dict) or payload.get("object") != WABA_OBJECT:
        return []
    entries = payload.get("entry")
    found: list[WabaEvent] = []
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict):
            continue
        entry_id = _id(entry.get("id"))
        at = _s(entry.get("time"), 32)
        changes = entry.get("changes")
        if not isinstance(changes, list):
            continue
        for change in changes:
            if not isinstance(change, dict) or not isinstance(change.get("value"), dict):
                continue
            name = _s(change.get("field"), 64) or ""
            waba_id = _waba_of(entry_id, name, change["value"])
            if waba_id is None:
                continue
            produced = _from_change(waba_id, name, change["value"])
            # Every change, even one we do not act on, is proof the account's webhooks work.
            found.extend(
                event if event.kind in _FROM_MESSAGES and event.at else replace(event, at=at)
                for event in produced or [WabaEvent(waba_id, "activity", name)]
            )
    return found


def event_from_payload(raw: dict[str, Any]) -> WabaEvent:
    detail = raw.get("detail")
    return WabaEvent(
        waba_id=str(raw["waba_id"]),
        kind=str(raw["kind"]),
        change=str(raw.get("change") or ""),
        code=raw.get("code") if isinstance(raw.get("code"), str) else None,
        detail={str(k): str(v) for k, v in detail.items()} if isinstance(detail, dict) else {},
        at=raw.get("at") if isinstance(raw.get("at"), str) else None,
    )


__all__ = [
    "ACCOUNT_RESTORED",
    "ACCOUNT_RESTRICTED",
    "ACCOUNT_STOPPING",
    "ACCOUNT_WARNING",
    "MAX_EVENTS_PER_DELIVERY",
    "NAME_DECISIONS",
    "TOKEN_GONE",
    "UNPAUSED",
    "WABA_OBJECT",
    "Tap",
    "WabaEvent",
    "event_from_payload",
    "extract_events",
    "message_ref",
    "person_ref",
]
