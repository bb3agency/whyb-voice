"""WhatsApp message templates in a client's own account: WHYB Voice's standard ones and the
client's own (D-784).

Every in-call WhatsApp is a template, because we cannot see the client's 24-hour window
(`actions/whatsapp.py`). On connect, WHYB Voice submits its UTILITY templates (those the
business needs, `standard_for`) to the client's account, in each language it may use that
the template has wording for (`languages_for`); the client may add their own. Meta
reviews each one ("can take up to 24 hours", templates/template-review.md, read 15 Oct
2026) and reports the outcome on the `message_template_status_update` webhook, which
`apply_status_update` records.

Template rules checked here before Meta sees them, each from Meta's pages read 15 Oct 2026:
names are "lowercase alphanumeric characters and underscores" up to 512 characters
(templates/overview.md); a body is at most 1024 characters (templates/components.md); a
template "cannot start or end with a parameter" and may be rejected for "too many variable
parameters relative to the message length" (templates/template-review.md). UTILITY must be
"non-promotional" and tied to the person's order, account or transaction
(templates/template-categorization.md).

The Telugu and Hindi wording below is ours and has not been read by a native speaker
(OPERATIONS gate W-7); Meta reviews only policy, not fluency.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import spoken_lines

from apps.api.agents.languages import client_language_tags
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7
from apps.api.reliability.service import enqueue_outbox, enqueue_outbox_once
from apps.api.tenancy.business_copy import Capabilities, capabilities_for
from apps.api.whatsapp import graph, template_users, token_health
from apps.api.whatsapp.models import TEMPLATE_BODY_MAX, TEMPLATE_CATEGORIES
from apps.api.whatsapp.webhooks import UNPAUSED

log = get_logger(__name__)

#: Who may send a template to Meta for review: the owner, on the WhatsApp screen and on
#: every path that writes one for them (a campaign's WhatsApp follow-up, Pip's tool),
#: because a template goes out in the business's name.
TEMPLATE_PERMISSION: Final = "org:manage"

#: The regional English codes Meta lists beside plain `en` (templates/supported-languages.md).
ENGLISH_VARIANTS: Final = ("en_US", "en_GB", "en_IN")


def client_template_languages(tenant_id: UUID | None = None) -> tuple[str, ...]:
    """Languages a client may write a template in: the ones its agents may speak
    (`agents/languages.client_language_tags`), as Meta codes them, plus Meta's regional
    Englishes. Meta's code for each language we sell is its base tag (`te`, `ta`, `mr`)."""
    bases = dict.fromkeys(tag.split("-")[0] for tag in client_language_tags(tenant_id))
    return (*bases, *ENGLISH_VARIANTS)


#: How many blanks one template may have. Meta states no number; ten keeps a voice agent's
#: message short and well inside "too many variable parameters relative to the length".
MAX_VARIABLES: Final = 10
#: Every detail one message may have had (`template_users`), in use or taken out.
MAX_PLACES: Final = 30
MAX_TEMPLATES_PER_ACCOUNT: Final = 100
#: The job that asks Meta for a submitted template's verdict once review should be over
#: (`workers/whatsapp_meta.check_whatsapp_template`).
TEMPLATE_CHECK_JOB: Final = "check_whatsapp_template"

_NAME_RE: Final = re.compile(r"^[a-z0-9_]{1,512}$")
_BLANK_RE: Final = re.compile(r"\{\{\s*(\d+)\s*\}\}")
#: A numbered blank missing a bracket on either side, once the well-formed ones are removed.
_HALF_BLANK_RE: Final = re.compile(r"\{\s*\d+\s*\}|\{\{\s*\d+|\d+\s*\}\}")


@dataclass(frozen=True, slots=True)
class StandardTemplate:
    purpose: str
    name: str
    #: One label per blank, in order: what the client binds to it on an action.
    variables: tuple[str, ...]
    examples: tuple[str, ...]
    bodies: dict[str, str]
    #: The capabilities (`business_copy.Capabilities`) behind this message. It is submitted
    #: unless EVERY one is judged False: a booking confirmation is noise in the account of a
    #: business that takes no bookings, and Meta reviews each template we submit.
    needs: tuple[str, ...] = ()
    #: The bold title and the reply buttons, by language. A button's place says what a tap on it
    #: means (`booking_messages.BUTTONS`).
    titles: dict[str, str] = field(default_factory=dict)
    replies: dict[str, tuple[str, ...]] = field(default_factory=dict)
    #: Whether a business's own copy may be reworded for it (`workers/whatsapp_wording.tailor`).
    #: Not one the founder approved whole: its buttons answer the question its words ask.
    reworded: bool = True

    def button(self, language: str) -> dict[str, Any] | None:
        texts = self.replies.get(language)
        return graph.reply_buttons(texts) if texts else None


#: The blank that holds the business's own name, in every standard template that has one.
BUSINESS_NAME_VARIABLE: Final = "Your business name"
#: The blank that holds the number a person calls the business on.
BUSINESS_PHONE_VARIABLE: Final = "Your phone number"
#: The blanks of the messages a booking sends (`whatsapp/booking_messages`).
BOOKING_TIME_VARIABLE: Final = "Booking date and time"
BUSINESS_ADDRESS_VARIABLE: Final = "Your address"
#: The two messages to a client's callers (`whatsapp/caller_messages`), by purpose.
MISSED_CALL: Final = "missed_call"
SAVE_NUMBER: Final = "save_number"
#: The language a standard template is always submitted in: Meta's own plain English code,
#: the safe fallback `spoken_lines` documents for a language with no line.
FALLBACK_LANGUAGE: Final = "en"


_BOOKING_EXAMPLES: Final[dict[str, str]] = {
    BUSINESS_NAME_VARIABLE: "Your business",
    BOOKING_TIME_VARIABLE: "Saturday 2 January, 4:30 pm",
    BUSINESS_ADDRESS_VARIABLE: "12 Main Road, Vijayawada",
    BUSINESS_PHONE_VARIABLE: "+91 98765 43210",
}


def _booking(purpose: str, *variables: str) -> StandardTemplate:
    """One message a booking sends by itself, its title, words and buttons from
    `spoken_lines.json`. `_v1` because Meta keeps a deleted name for 30 days: other words for
    everybody are a new name."""
    said: dict[str, dict[str, Any]] = spoken_lines.by_language(f"whatsapp.{purpose}")
    return StandardTemplate(
        purpose=purpose,
        name=f"whyb_{purpose}_v1",
        variables=variables,
        examples=tuple(_BOOKING_EXAMPLES[label] for label in variables),
        bodies={code: str(words["body"]) for code, words in said.items()},
        needs=("takes_bookings",),
        titles={code: str(words["title"]) for code, words in said.items()},
        replies={code: tuple(words["buttons"]) for code, words in said.items()},
        reworded=False,
    )


#: What a booking sends by itself, in the order it can (`booking_messages.PURPOSES`).
BOOKING: Final[tuple[StandardTemplate, ...]] = (
    _booking(
        "booking_note", BUSINESS_NAME_VARIABLE, BOOKING_TIME_VARIABLE, BUSINESS_PHONE_VARIABLE
    ),
    _booking(
        "booking_place",
        BUSINESS_NAME_VARIABLE,
        BOOKING_TIME_VARIABLE,
        BUSINESS_ADDRESS_VARIABLE,
        BUSINESS_PHONE_VARIABLE,
    ),
    _booking("booking_reminder", BUSINESS_NAME_VARIABLE, BOOKING_TIME_VARIABLE),
    _booking("booking_missed", BUSINESS_NAME_VARIABLE, BOOKING_TIME_VARIABLE),
    _booking("booking_after", BUSINESS_NAME_VARIABLE),
)

#: WHYB Voice's standard UTILITY templates, their bodies the founder's
#: (`whyb_shared/spoken_lines.json`, entries `whatsapp.<purpose>`, G4-2). Every body
#: names the business and, where it can, the business's own number to call: Meta's policy
#: asks automated messaging to offer an escalation path (whatsappbusiness.com/policy, read
#: 15 Oct 2026).
STANDARD: Final[tuple[StandardTemplate, ...]] = (
    StandardTemplate(
        purpose="booking_confirmed",
        name="whyb_booking_confirmed",
        variables=("Your business name", "Booking date and time", "Your phone number"),
        examples=("Your business", "Friday 18 October, 4 pm", "+91 98765 43210"),
        needs=("takes_bookings",),
        bodies=spoken_lines.lines("whatsapp.booking_confirmed"),
    ),
    StandardTemplate(
        purpose="details_requested",
        name="whyb_details_you_asked_for",
        variables=("Your business name", "The details", "Your phone number"),
        examples=("Your business", "the address and opening hours", "+91 98765 43210"),
        bodies=spoken_lines.lines("whatsapp.details_requested"),
    ),
    StandardTemplate(
        purpose="payment_link",
        name="whyb_payment_link",
        # The order a payment-link action fills: description, amount, link
        # (`actions/schema.PaymentMessage.body_values`).
        variables=("What the payment is for", "Amount in rupees", "Payment link"),
        examples=("your order", "1500", "https://rzp.io/l/example"),
        needs=("sells", "takes_orders"),
        bodies=spoken_lines.lines("whatsapp.payment_link"),
    ),
    StandardTemplate(
        purpose="callback_time",
        name="whyb_call_back_time",
        variables=("Your business name", "Call-back time", "Your phone number"),
        examples=("Your business", "Friday 18 October, 4 pm", "+91 98765 43210"),
        bodies=spoken_lines.lines("whatsapp.callback_time"),
    ),
    StandardTemplate(
        purpose=MISSED_CALL,
        name="whyb_missed_call",
        variables=(BUSINESS_NAME_VARIABLE,),
        examples=("Your business",),
        bodies=spoken_lines.lines("whatsapp.missed_call"),
    ),
    StandardTemplate(
        purpose=SAVE_NUMBER,
        name="whyb_save_our_number",
        variables=(BUSINESS_NAME_VARIABLE, "The number your agent calls from"),
        examples=("Your business", "+91 98765 43210"),
        bodies=spoken_lines.lines("whatsapp.save_number"),
    ),
    *BOOKING,
)
#: The messages our own code sends and fills by itself: nothing else offers or picks one.
SENT_BY_US: Final = (MISSED_CALL, SAVE_NUMBER, *(t.purpose for t in BOOKING))

#: Meta's template status words, folded onto ours. Anything unlisted keeps the row's status
#: and is still recorded as `meta_status`.
META_STATUS: Final[dict[str, str]] = {
    "APPROVED": "approved",
    "REINSTATED": "approved",
    UNPAUSED: "approved",
    "UNARCHIVED": "approved",
    "FLAGGED": "approved",
    "PENDING": "pending",
    "IN_APPEAL": "pending",
    "REJECTED": "rejected",
    "PAUSED": "paused",
    "DISABLED": "disabled",
    "LOCKED": "disabled",
    "LIMIT_EXCEEDED": "submit_failed",
    "ARCHIVED": "deleted",
    "DELETED": "deleted",
    "PENDING_DELETION": "deleted",
}


def blanks(body: str) -> list[int]:
    return [int(n) for n in _BLANK_RE.findall(body)]


def template_refusal(code: str, detail: str, remediation: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code=code,
        title="This message cannot be sent to Meta yet",
        detail=detail,
        remediation=remediation,
    )


def check_template(
    *, name: str, language: str, category: str, body: str, examples: list[str]
) -> None:
    """Meta's rules a client can fix before review, as sentences they can act on."""
    if not _NAME_RE.match(name):
        raise template_refusal(
            "whatsapp_template_name_shape",
            "A template name uses only small letters, numbers and underscores.",
            "For example: order_ready or price_list.",
        )
    if language not in client_template_languages():
        raise template_refusal(
            "whatsapp_template_language",
            "Choose one of your agents' languages.",
            "Pick a language from the list.",
        )
    if category not in TEMPLATE_CATEGORIES:
        raise template_refusal(
            "whatsapp_template_category",
            "Choose whether this message is about something the person asked for or did with "
            "you, or is marketing.",
            "Pick Utility or Marketing.",
        )
    stripped = body.strip()
    if not 1 <= len(stripped) <= TEMPLATE_BODY_MAX:
        raise template_refusal(
            "whatsapp_template_length",
            f"The message must be between 1 and {TEMPLATE_BODY_MAX:,} characters.",
            "Shorten the message.",
        )
    # `{1}`, `{{1}` or `{1}}` is not a blank and is not counted as one, so it would pass
    # every check below and come back from Meta's review as INVALID_FORMAT ("Malformed
    # braces").
    if _HALF_BLANK_RE.search(_BLANK_RE.sub("", stripped)):
        raise template_refusal(
            "whatsapp_template_blank_shape",
            "A blank is written with two curly brackets on each side, like {{1}}.",
            "Fix the blank so it reads {{1}}, {{2}} and so on.",
        )
    numbers = blanks(stripped)
    distinct = sorted(set(numbers))
    if distinct != list(range(1, len(distinct) + 1)):
        raise template_refusal(
            "whatsapp_template_blanks_order",
            "Blanks must be numbered in order: {{1}}, then {{2}}, and so on.",
            "Renumber the blanks so none is skipped.",
        )
    if len(distinct) > MAX_VARIABLES:
        raise template_refusal(
            "whatsapp_template_too_many_blanks",
            f"A message can have at most {MAX_VARIABLES} blanks.",
            "Use fewer blanks and more fixed words.",
        )
    if _BLANK_RE.match(stripped) or re.search(r"\{\{\s*\d+\s*\}\}[\s.!?।]*$", stripped):
        raise template_refusal(
            "whatsapp_template_blank_at_edge",
            "Meta refuses a message that starts or ends with a blank.",
            "Add a word before the first blank and after the last one.",
        )
    if len(examples) != len(distinct) or any(not e.strip() for e in examples):
        raise template_refusal(
            "whatsapp_template_examples",
            "Meta needs an example for every blank.",
            "Give a realistic example for each blank.",
        )


async def refuse_duplicate(
    session: AsyncSession, *, account_id: UUID, name: str, language: str, body: str
) -> None:
    """Meta rejects "a duplicate of an existing template" with the same wording
    (templates/template-review.md, read 18 Dec 2026), so the same words in the same language
    on this account are refused here, where the owner can see which template has them. A
    row under the same name is the resubmission `insert_template` handles, not a duplicate."""
    same = (
        await session.execute(
            text(
                "SELECT 1 FROM whatsapp_templates WHERE account_id = :a AND language = :l "
                "AND name <> :n AND status NOT IN ('deleted', 'rejected', 'submit_failed') "
                "AND regexp_replace(btrim(body), '\\s+', ' ', 'g') = "
                "regexp_replace(btrim(CAST(:b AS text)), '\\s+', ' ', 'g') LIMIT 1"
            ),
            {"a": account_id, "l": language, "n": name, "b": body},
        )
    ).first()
    if same is not None:
        raise template_refusal(
            "whatsapp_template_duplicate",
            "Another of your templates already says exactly this in this language.",
            "Change the wording, or use the template you already have.",
        )


def map_meta_status(word: str | None) -> str | None:
    return META_STATUS.get((word or "").upper())


async def insert_template(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    account_id: UUID,
    name: str,
    language: str,
    category: str,
    body: str,
    variables: list[dict[str, str]],
    origin: str,
    purpose: str | None,
    header: str | None = None,
    footer: str | None = None,
    button: dict[str, Any] | None = None,
    revive_deleted: bool = True,
) -> UUID | None:
    """One draft row. None when this account already has the name in this language.

    Except a row whose submission to Meta failed, or one deleted or archived there: that one
    becomes the draft again, with this content, and its id is returned so the caller submits
    it. Nothing on Meta's side holds the name, and refusing it left a template that nobody
    could send again. `revive_deleted` is False where no person asked for it: what the owner
    deleted on purpose stays deleted."""
    row = (
        await session.execute(
            text(
                "INSERT INTO whatsapp_templates (id, tenant_id, account_id, name, language, "
                "category, body, header, footer, button, variables, origin, purpose, status, "
                "created_at, updated_at) "
                "VALUES (:id, :tid, :aid, :name, :lang, :cat, :body, :header, :footer, "
                "CAST(:button AS jsonb), CAST(:vars AS jsonb), "
                ":origin, :purpose, 'draft', now(), now()) "
                "ON CONFLICT (account_id, name, language) DO UPDATE SET "
                "category = EXCLUDED.category, body = EXCLUDED.body, header = EXCLUDED.header, "
                "footer = EXCLUDED.footer, button = EXCLUDED.button, "
                "variables = EXCLUDED.variables, origin = EXCLUDED.origin, "
                "purpose = EXCLUDED.purpose, status = 'draft', rejection_code = NULL, "
                "meta_status = NULL, meta_template_id = NULL, decided_at = NULL, "
                "category_changed_to = NULL, updated_at = now() "
                "WHERE whatsapp_templates.status = 'submit_failed' "
                "OR (:revive AND whatsapp_templates.status = 'deleted') RETURNING id"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "aid": account_id,
                "name": name,
                "lang": language,
                "cat": category,
                "body": body,
                "header": header,
                "footer": footer,
                "button": None if button is None else graph.dumps(button),
                "vars": graph.dumps(variables),
                "origin": origin,
                "purpose": purpose,
                "revive": revive_deleted,
            },
        )
    ).first()
    return UUID(str(row[0])) if row is not None else None


async def submit(session: AsyncSession, *, template_id: UUID, waba_id: str, token: str) -> str:
    """Send one stored draft to Meta and record what Meta said. Returns our status."""
    row = (
        await session.execute(
            text(
                "SELECT name, language, category, body, variables, tenant_id, account_id, "
                "header, footer, button FROM whatsapp_templates WHERE id = :id"
            ),
            {"id": template_id},
        )
    ).one()
    variables: list[dict[str, Any]] = list(row[4] or [])
    parts = graph.MessageParts(
        body=str(row[3]),
        examples=tuple(str(v.get("example") or "") for v in variables),
        header=row[7],
        footer=row[8],
        button=row[9],
    )
    sent = template_users.for_meta(parts)
    try:
        meta_id, meta_status = await graph.create_template(
            waba_id=waba_id,
            token=token,
            name=str(row[0]),
            language=str(row[1]),
            category=str(row[2]),
            parts=sent,
        )
    except graph.GraphError as exc:
        if exc.meta_subcode == graph.TEMPLATE_EXISTS_SUBCODE:
            held = await _held_by_meta(
                waba_id=waba_id, token=token, name=str(row[0]), language=str(row[1]), ours=sent
            )
            if held is not None:
                return await adopt(
                    session,
                    template_id=template_id,
                    tenant_id=UUID(str(row[5])),
                    held=held,
                    places=template_users.in_use(parts.body),
                )
        if exc.token_dead:
            await token_health.mark_token_invalid(
                session, account_id=UUID(str(row[6])), cause=exc.step
            )
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET status = 'submit_failed', rejection_code = :code, "
                "updated_at = now() WHERE id = :id"
            ),
            {"id": template_id, "code": f"meta_{exc.meta_code}" if exc.meta_code else exc.code},
        )
        return "submit_failed"
    return await with_meta(
        session,
        template_id=template_id,
        tenant_id=UUID(str(row[5])),
        meta_id=meta_id,
        meta_status=meta_status,
    )


async def _held_by_meta(
    *, waba_id: str, token: str, name: str, language: str, ours: graph.MessageParts
) -> graph.HeldTemplate | None:
    """The template Meta already holds under this name, when it can stand for ours: a business
    that connects again finds last time's templates still on its account, and Meta refuses to
    create them twice. One whose blanks or reply buttons differ would be sent with the wrong
    values in them, so it is left as a refusal."""
    try:
        held = await graph.find_template(waba_id=waba_id, token=token, name=name, language=language)
    except graph.GraphError:
        return None
    return held if held is not None and can_stand_for(held, ours) else None


def can_stand_for(held: graph.HeldTemplate, ours: graph.MessageParts) -> bool:
    """Whether what we fill (`ours`, as Meta numbers its blanks) fits the template Meta holds."""
    return (
        held.parts is not None
        and set(blanks(held.parts.body)) == set(blanks(ours.body))
        and len(graph.replies(held.parts.button)) == len(graph.replies(ours.button))
    )


async def adopt(
    session: AsyncSession,
    *,
    template_id: UUID,
    tenant_id: UUID,
    held: graph.HeldTemplate,
    places: list[int],
) -> str:
    # Meta's words are what will be sent, so they are what we show.
    if held.parts is not None:
        own = replace(held.parts, body=template_users.opened_out(held.parts.body, places))
        await store_parts(session, template_id=template_id, parts=own)
    return await with_meta(
        session,
        template_id=template_id,
        tenant_id=tenant_id,
        meta_id=held.template_id,
        meta_status=held.status,
    )


async def store_parts(
    session: AsyncSession, *, template_id: UUID, parts: graph.MessageParts
) -> None:
    await session.execute(
        text(
            "UPDATE whatsapp_templates SET body = :b, header = :h, footer = :f, "
            "button = CAST(:btn AS jsonb), updated_at = now() WHERE id = :id"
        ),
        {
            "id": template_id,
            "b": parts.body,
            "h": parts.header,
            "f": parts.footer,
            "btn": None if parts.button is None else graph.dumps(parts.button),
        },
    )


async def with_meta(
    session: AsyncSession,
    *,
    template_id: UUID,
    tenant_id: UUID,
    meta_id: str | None,
    meta_status: str | None,
) -> str:
    """Record that Meta holds the template, and watch for its verdict when there is none yet."""
    status = map_meta_status(meta_status) or "pending"
    await session.execute(
        text(
            "UPDATE whatsapp_templates SET status = CAST(:status AS text), "
            "meta_status = :meta, meta_template_id = :mid, submitted_at = now(), "
            "rejection_code = NULL, "
            # A verdict already given with the answer; the next one is later than it.
            "decided_at = CASE WHEN CAST(:status AS text) = 'pending' THEN NULL ELSE now() END, "
            "updated_at = now() WHERE id = :id"
        ),
        {"id": template_id, "status": status, "meta": meta_status, "mid": meta_id},
    )
    if status == "pending" and meta_id is not None:
        # Meta's verdict normally arrives as a webhook; this asks Meta directly once review
        # should be over, so a lost webhook cannot leave the template pending for ever.
        await enqueue_outbox(
            session,
            job=TEMPLATE_CHECK_JOB,
            payload={"tenant_id": str(tenant_id), "template_id": str(template_id), "check": 0},
        )
    return status


def standard_for(caps: Capabilities) -> tuple[StandardTemplate, ...]:
    """The standard templates this business gets: each whose capabilities are not all judged
    False (None keeps it, the unknown rule)."""
    return tuple(
        template
        for template in STANDARD
        if not template.needs
        or not all(getattr(caps, need).applies is False for need in template.needs)
    )


async def _standard_of(session: AsyncSession, tenant_id: UUID) -> tuple[StandardTemplate, ...]:
    """The standard templates this account gets: what its business does, and the bookings' own for
    an owner who keeps bookings here whatever we judged."""
    wanted = standard_for(await capabilities_for(session, tenant_id))
    if all(template in wanted for template in BOOKING):
        return wanted
    keeps = await session.scalar(
        text("SELECT shown FROM appointment_settings WHERE tenant_id = :t"), {"t": tenant_id}
    )
    return (*wanted, *BOOKING) if keeps else wanted


def languages_for(template: StandardTemplate, tenant_id: UUID | None = None) -> tuple[str, ...]:
    """The Meta codes one standard template is submitted in for this business: each language it
    may use (`client_template_languages`) that THIS template has wording for, and plain English
    always. Per template, so one still without a language's wording does not take that language
    away from the others; it joins once its line is in `spoken_lines.json`."""
    offered = [code for code in client_template_languages(tenant_id) if code in template.bodies]
    return tuple(dict.fromkeys([*offered, FALLBACK_LANGUAGE]))


async def standard_missing(session: AsyncSession, *, tenant_id: UUID, account_id: UUID) -> bool:
    """Whether the account lacks a standard template this business now gets: one added, or
    given another language, after the account was connected."""
    held = await _held_standard(session, account_id=account_id)
    return any(
        not held & {(template.name, language), (template.purpose, language)}
        for template in await _standard_of(session, tenant_id)
        for language in languages_for(template, tenant_id)
    )


async def _held_standard(session: AsyncSession, *, account_id: UUID) -> set[tuple[str, str]]:
    """(name, language) and (purpose, language) of every template the account has had. By
    purpose too, because one sent again after a deletion has a new name."""
    rows = await session.execute(
        text(
            "SELECT name, language, CASE WHEN origin = 'whyb' THEN purpose END "
            "FROM whatsapp_templates WHERE account_id = :a"
        ),
        {"a": account_id},
    )
    return {(str(key), str(r[1])) for r in rows for key in (r[0], r[2]) if key is not None}


def _clean(value: object) -> str | None:
    return " ".join(str(value or "").split()) or None


def _examples(
    template: StandardTemplate, business_name: str | None, phone: str | None = None
) -> tuple[str, ...]:
    """The examples Meta reviews, with the business's own name and number where a blank holds
    them: a reviewer reads the real business, not another trade's."""
    own = {BUSINESS_NAME_VARIABLE: business_name, BUSINESS_PHONE_VARIABLE: phone}
    return tuple(
        own.get(label) or example
        for label, example in zip(template.variables, template.examples, strict=True)
    )


def _variables(template: StandardTemplate, examples: tuple[str, ...]) -> list[dict[str, str]]:
    return [
        {"label": label, "example": example}
        for label, example in zip(template.variables, examples, strict=True)
    ]


async def _own_details(
    session: AsyncSession, *, tenant_id: UUID, account_id: UUID
) -> tuple[str | None, str | None]:
    """The business's name and its WhatsApp number, for the examples Meta reviews."""
    row = (
        await session.execute(
            text(
                "SELECT o.name, a.display_phone_number FROM organizations o "
                "LEFT JOIN whatsapp_accounts a ON a.id = :aid WHERE o.id = :tid"
            ),
            {"tid": tenant_id, "aid": account_id},
        )
    ).one()
    return _clean(row[0]), _clean(row[1])


async def _unsent_names(session: AsyncSession, *, account_id: UUID) -> set[tuple[str, str]]:
    rows = await session.execute(
        text(
            "SELECT name, language FROM whatsapp_templates "
            "WHERE account_id = :a AND status = 'submit_failed'"
        ),
        {"a": account_id},
    )
    return {(str(r[0]), str(r[1])) for r in rows}


#: A ready-made message's words for one business: (title or None, body), by (purpose, language).
Tailored = Mapping[tuple[str, str], tuple[str | None, str]]


async def standard_owed(
    session: AsyncSession, *, tenant_id: UUID, account_id: UUID
) -> list[tuple[StandardTemplate, str]]:
    """Each standard template and language `seed_standard` would submit now."""
    unsent = await _unsent_names(session, account_id=account_id)
    held = await _held_standard(session, account_id=account_id)
    return [
        (template, language)
        for template in await _standard_of(session, tenant_id)
        for language in languages_for(template, tenant_id)
        if (template.purpose, language) not in held or (template.name, language) in unsent
    ]


async def seed_standard(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    account_id: UUID,
    waba_id: str,
    token: str,
    tailored: Tailored | None = None,
) -> dict[str, int]:
    """Store and submit every standard template this business needs and has never had, in the
    words written for it (`workers/whatsapp_wording.tailor`) where there are any. One the
    owner deleted at Meta is not sent again (`send_standard_again` is for that)."""
    counts = {"submitted": 0, "failed": 0, "already": 0}
    business_name, phone = await _own_details(session, tenant_id=tenant_id, account_id=account_id)
    unsent = await _unsent_names(session, account_id=account_id)
    held = await _held_standard(session, account_id=account_id)
    for template in await _standard_of(session, tenant_id):
        examples = _examples(template, business_name, phone)
        for language in languages_for(template, tenant_id):
            if (template.purpose, language) in held and (template.name, language) not in unsent:
                counts["already"] += 1
                continue
            title, words = (tailored or {}).get(
                (template.purpose, language),
                (template.titles.get(language), template.bodies[language]),
            )
            new_id = await insert_template(
                session,
                tenant_id=tenant_id,
                account_id=account_id,
                name=template.name,
                language=language,
                category="UTILITY",
                header=title,
                body=words,
                button=template.button(language),
                variables=_variables(template, examples),
                origin="whyb",
                purpose=template.purpose,
                revive_deleted=False,
            )
            if new_id is None:
                counts["already"] += 1
                continue
            outcome = await submit(session, template_id=new_id, waba_id=waba_id, token=token)
            counts["failed" if outcome == "submit_failed" else "submitted"] += 1
    if counts["failed"]:
        # Left unstamped, so the account's next setup step (`accounts.finish_setup`) seeds
        # again, and `insert_template` hands the failed rows back for another submission.
        return counts
    await session.execute(
        text("UPDATE whatsapp_accounts SET templates_seeded_at = now() WHERE id = :id"),
        {"id": account_id},
    )
    return counts


#: A standard template in one of these states goes to Meta again when its owner asks.
SENT_AGAIN: Final = frozenset({"submit_failed", "deleted", "disabled"})


def _next_name(name: str, taken: set[str]) -> str:
    """`whyb_missed_call`, `whyb_missed_call_2`, `whyb_missed_call_3`: the first one free."""
    numbered = re.fullmatch(r"(.+)_(\d+)", name)
    base, count = (numbered[1], int(numbered[2])) if numbered else (name, 1)
    while (candidate := f"{base}_{count + 1}") in taken:
        count += 1
    return candidate


async def send_standard_again(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    account_id: UUID,
    waba_id: str,
    token: str,
    template: StandardTemplate,
) -> None:
    """The owner asked for one standard message back, in every language it is missing in.

    One Meta has held before goes under a new name: "If you delete an approved template, you
    cannot create a new template with the same name for 30 days", and a disabled one "cannot be
    deleted" and keeps its name (templates/template-management, read 20 Dec 2026). One that
    never reached Meta keeps its name, unless Meta itself refuses it."""
    rows = (
        await session.execute(
            text(
                "SELECT id, name, language, status FROM whatsapp_templates "
                "WHERE account_id = :a "
                "AND origin = 'whyb' AND purpose = :p ORDER BY language FOR UPDATE"
            ),
            {"a": account_id, "p": template.purpose},
        )
    ).all()
    taken = {
        str(r[0])
        for r in await session.execute(
            text("SELECT name FROM whatsapp_templates WHERE account_id = :a"), {"a": account_id}
        )
    }
    fresh = _next_name(str(rows[0].name) if rows else template.name, taken)
    examples = _examples(
        template, *await _own_details(session, tenant_id=tenant_id, account_id=account_id)
    )

    # In the words it had: the owner may have rewritten them.
    async def send(row: Any, name: str) -> str | None:
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET name = :n, variables = "
                "CAST(:v AS jsonb), status = 'draft', rejection_code = NULL, meta_status = NULL, "
                "meta_template_id = NULL, decided_at = NULL, category_changed_to = NULL, "
                "updated_at = now() WHERE id = :id"
            ),
            {
                "id": row.id,
                "n": name,
                "v": graph.dumps(_variables(template, examples)),
            },
        )
        await submit(session, template_id=row.id, waba_id=waba_id, token=token)
        code = (
            await session.execute(
                text("SELECT rejection_code FROM whatsapp_templates WHERE id = :id"),
                {"id": row.id},
            )
        ).scalar_one()
        return None if code is None else str(code)

    for row in rows:
        if row.status not in SENT_AGAIN or row.language not in template.bodies:
            continue
        if row.status != "submit_failed" or ((await send(row, str(row.name))) or "").startswith(
            "meta_"
        ):
            await send(row, fresh)


@dataclass(frozen=True, slots=True)
class StatusUpdate:
    meta_template_id: str | None
    name: str | None
    language: str | None
    event: str
    reason: str | None
    new_category: str | None = None
    #: When Meta decided (a webhook's own time); None for an answer read from Meta just now.
    at: datetime | None = None


async def watch_pause(
    session: AsyncSession, *, tenant_id: UUID, account_id: UUID, update: StatusUpdate
) -> None:
    """Queue the check that asks Meta whether a pause is over ("A template will unpause on its own",
    templates/template-pausing, read 20 Dec 2026), so a lost report cannot leave it paused here."""
    row = (
        await session.execute(
            text(
                "SELECT id, decided_at FROM whatsapp_templates WHERE account_id = :aid "
                "AND status = 'paused' AND meta_template_id IS NOT NULL "
                "AND (meta_template_id = :mid OR (name = :name AND language = :lang))"
            ),
            {
                "aid": account_id,
                "mid": update.meta_template_id,
                "name": update.name,
                "lang": update.language,
            },
        )
    ).first()
    if row is None or row[1] is None:
        return
    paused_at = row[1].isoformat()
    await enqueue_outbox_once(
        session,
        job=TEMPLATE_CHECK_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "template_id": str(row[0]),
            "check": 0,
            "paused_at": paused_at,
        },
        dedupe_key=f"whatsapp-template-pause:{row[0]}:{paused_at}",
    )


async def apply_status_update(
    session: AsyncSession, *, account_id: UUID, update: StatusUpdate
) -> str | None:
    """Record Meta's verdict on one template. Returns our status, or None for a template we
    do not hold. A verdict older than the one recorded changes nothing: Meta's webhooks "can be
    delayed or arrive out of order" (webhooks/overview.md, read 19 Dec 2026)."""
    ours = map_meta_status(update.event)
    params: dict[str, Any] = {
        "aid": account_id,
        "mid": update.meta_template_id,
        "name": update.name,
        "lang": update.language,
        "meta": update.event[:32],
        "status": ours,
        "reason": (update.reason or "")[:128] or None,
        "cat": (update.new_category or "")[:32] or None,
        "at": update.at or datetime.now(UTC),
    }
    # `decided_at` is kept to the microsecond and a webhook's time is whole seconds, so a
    # verdict of the same second is the newer one.
    newer = (
        "(CAST(:status AS text) IS NULL OR decided_at IS NULL "
        "OR date_trunc('second', decided_at) <= CAST(:at AS timestamptz))"
    )
    mine = (
        "account_id = :aid AND ((CAST(:mid AS text) IS NOT NULL "
        "AND meta_template_id = CAST(:mid AS text)) OR (name = :name AND language = :lang))"
    )
    result = await session.execute(
        text(
            "UPDATE whatsapp_templates SET "
            "meta_status = COALESCE(NULLIF(:meta, ''), meta_status), "
            "status = COALESCE(CAST(:status AS text), status), "
            "rejection_code = CASE WHEN CAST(:status AS text) IN ('rejected', 'paused', "
            "'disabled') THEN CAST(:reason AS text) WHEN CAST(:status AS text) = 'approved' "
            "THEN NULL ELSE rejection_code END, "
            # Moved back to the category it was submitted in (an appeal won) is no change.
            "category_changed_to = CASE WHEN CAST(:cat AS text) IS NULL "
            "THEN category_changed_to WHEN CAST(:cat AS text) = category THEN NULL "
            "ELSE CAST(:cat AS text) END, "
            "decided_at = CASE WHEN CAST(:status AS text) IS NULL THEN decided_at "
            "ELSE CAST(:at AS timestamptz) END, "
            f"updated_at = now() WHERE {mine} AND {newer} RETURNING status"
        ),
        params,
    )
    row = result.first()
    if row is None:
        held = {key: params[key] for key in ("aid", "mid", "name", "lang")}
        row = (
            await session.execute(text(f"SELECT status FROM whatsapp_templates WHERE {mine}"), held)
        ).first()
    return str(row[0]) if row is not None else None


__all__ = [
    "BOOKING",
    "BOOKING_TIME_VARIABLE",
    "BUSINESS_ADDRESS_VARIABLE",
    "BUSINESS_NAME_VARIABLE",
    "BUSINESS_PHONE_VARIABLE",
    "ENGLISH_VARIANTS",
    "FALLBACK_LANGUAGE",
    "MAX_PLACES",
    "MAX_TEMPLATES_PER_ACCOUNT",
    "MAX_VARIABLES",
    "META_STATUS",
    "MISSED_CALL",
    "SAVE_NUMBER",
    "SENT_AGAIN",
    "SENT_BY_US",
    "STANDARD",
    "TEMPLATE_CHECK_JOB",
    "StandardTemplate",
    "StatusUpdate",
    "Tailored",
    "adopt",
    "apply_status_update",
    "blanks",
    "can_stand_for",
    "check_template",
    "client_template_languages",
    "insert_template",
    "languages_for",
    "map_meta_status",
    "refuse_duplicate",
    "seed_standard",
    "send_standard_again",
    "standard_for",
    "standard_missing",
    "standard_owed",
    "store_parts",
    "submit",
    "template_refusal",
    "watch_pause",
    "with_meta",
]
