"""Change the words of a message Meta already holds (D-1162).

THE OWNER MAY CHANGE EVERYTHING: the words, the order of the details, which details there are.
What fills them follows (`template_users`): a removed detail keeps its place and is simply not
sent, so no value slides onto another; agents' actions stop and start collecting what the message
now holds. Two things are refused, because the message would then fail the customer: a payment
message without its link, and a detail added to a message that something with fixed values sends.

Meta's rules (templates/template-management, updated 11 Dec 2026, read 20 Dec 2026): only an
approved, rejected or paused template can be edited; an approved one "up to 10 times in a 30-day
window, or 1 time in a 24-hour window", the others without limit; an edit replaces every part, so
each is sent each time; and "after you edit an approved or paused template, the API automatically
re-approves the template unless it fails template review". What Meta says of the template right
after the edit is therefore what we record, and the webhook or our own check brings the rest.
"""

from __future__ import annotations

import re
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.owner_text import ist_moment
from apps.api.core.schemas import Strict
from apps.api.db.session import tenant_session
from apps.api.reliability.service import enqueue_outbox
from apps.api.whatsapp import accounts, graph, template_users, templates, token_health
from apps.api.whatsapp.models import DETAIL_EXAMPLE_MAX, DETAIL_LABEL_MAX, TEMPLATE_BODY_MAX
from apps.api.whatsapp.webhooks import Tap

#: Meta's own lengths (templates/components, updated 14 Dec 2026, read 20 Dec 2026).
TITLE_MAX: Final = 60
BUTTON_TEXT_MAX: Final = 40
#: Reply buttons: Meta's utility page says 25 characters where its components page says 40, and "a
#: maximum of 10" of them (read 31 Dec 2026).
REPLY_TEXT_MAX: Final = 25
REPLIES_MAX: Final = 10
LINK_MAX: Final = 2000

#: What an approved message may be edited, by Meta's count.
DAY: Final = timedelta(hours=24)
MONTH: Final = timedelta(days=30)
EDITS_A_MONTH: Final = 10

#: The states Meta lets us edit; `submit_failed` never reached it, so it is sent as new.
EDITABLE: Final = frozenset({"approved", "rejected", "paused", "submit_failed"})

#: The detail a message is pointless without, by what it is for (`templates.STANDARD`).
NEEDED: Final[dict[str, str]] = {"payment_link": "Payment link"}
#: Messages our own code fills, with a fixed list of values.
FILLED_BY_US: Final = frozenset({*templates.SENT_BY_US, "payment_link"})

#: `templates.TEMPLATE_CHECK_JOB`, spelled here because the wiring check reads one file at a time.
CHECK_JOB: Final = "check_whatsapp_template"

_PHONE_RE: Final = re.compile(r"^\+?[1-9]\d{7,14}$")
#: "Do not use Markdown special characters in this component" (the title).
_MARKDOWN_RE: Final = re.compile(r"[*_~`]")


class MessageButton(Strict):
    """One tap for the customer: call the business, or open its page."""

    kind: Literal["call", "link"]
    text: str = Field(min_length=1, max_length=BUTTON_TEXT_MAX)
    value: str = Field(min_length=1, max_length=LINK_MAX)


ReplyText = Annotated[str, StringConstraints(min_length=1, max_length=REPLY_TEXT_MAX)]


class ReplyButtons(Strict):
    """The answers a customer can tap: the ones a booking's message came with, or the two of a
    message a Follow-up sends."""

    kind: Literal["replies"]
    #: In their order: a button's place, not its words, says what a tap on it does.
    texts: list[ReplyText] = Field(min_length=1, max_length=REPLIES_MAX)


AnyButton = Annotated[MessageButton | ReplyButtons, Field(discriminator="kind")]


class MessageExtras(Strict):
    """What stands around the message's own words. None of it holds a blank."""

    header: str | None = Field(default=None, max_length=TITLE_MAX)
    footer: str | None = Field(default=None, max_length=TITLE_MAX)
    button: AnyButton | None = None

    @model_validator(mode="after")
    def _blank_is_none(self) -> MessageExtras:
        self.header = " ".join((self.header or "").split()) or None
        self.footer = " ".join((self.footer or "").split()) or None
        return self


class MessageDetail(Strict):
    label: str = Field(min_length=1, max_length=DETAIL_LABEL_MAX)
    example: str = Field(min_length=1, max_length=DETAIL_EXAMPLE_MAX)


class TemplateEditIn(MessageExtras):
    #: The words; a blank's number is its detail's place in `details`.
    body: str = Field(min_length=1, max_length=TEMPLATE_BODY_MAX)
    #: Every detail the message has had, in their order, then any new one. One the words no
    #: longer name stays listed: its place is how its value is still known.
    details: list[MessageDetail] = Field(default_factory=list, max_length=templates.MAX_PLACES)


class Edited(Strict):
    status: str
    #: The agents whose WhatsApp action now collects something else.
    agents: list[UUID] = Field(default_factory=list)


#: The reply buttons a client may put on a message of its own, by place, as what a tap on each asks
#: (`webhooks.Tap`): the first has the agent call them, the second ends the Follow-up that sent it
#: (`follow_ups/replies`, D-1418). Meta's approval covers them with the message.
FOLLOW_UP_REPLIES: Final[tuple[Tap, ...]] = ("call_me", "no")


def _check_replies(
    texts: tuple[str, ...], held: tuple[str, ...], *, others: bool, fresh: bool
) -> dict[str, Any] | None:
    """The reply buttons with new words, or None for a message that has none.

    A tap is acted on by the button's place (`booking_messages.BUTTONS`), so "Cancel it" moved
    to where "I'm coming" stood would keep a booking its owner meant to let go."""
    if not held and not texts:
        return None
    if not held and not (fresh and len(texts) == len(FOLLOW_UP_REPLIES)):
        raise templates.template_refusal(
            "whatsapp_template_replies_new",
            "A new message can have two reply buttons: one that asks you to call, one that says "
            "not now.",
            "Use both, or a button that calls you or opens a web page.",
        )
    if held and (others or len(texts) != len(held)):
        raise templates.template_refusal(
            "whatsapp_template_replies_kept",
            "This message needs all of its reply buttons. You can change their words.",
            "Put the buttons back as they were, then change only the words.",
        )
    folded = [words.casefold() for words in texts]
    if not all(texts) or len(set(folded)) != len(folded) or any("{{" in w for w in texts):
        raise templates.template_refusal(
            "whatsapp_template_replies_words",
            "Each reply button needs its own words, without a detail.",
            "Give each button different words.",
        )
    if any(w in held and held.index(w) != place for place, w in enumerate(texts)):
        raise templates.template_refusal(
            "whatsapp_template_replies_order",
            "The reply buttons must stay in their order, because each one does its own job.",
            "Put the buttons back in their order, then change only the words.",
        )
    return graph.reply_buttons(texts)


def check_extras(
    extras: MessageExtras, *, held: dict[str, Any] | None = None, fresh: bool = False
) -> dict[str, Any] | None:
    """Refuse what Meta refuses around the body, and reply buttons that are not the ones the
    message has (`held`, its stored button) or, on a message being made (`fresh`), the two of a
    Follow-up; the button as it is stored."""
    for part in (extras.header, extras.footer):
        if part and ("{{" in part or "}}" in part):
            raise templates.template_refusal(
                "whatsapp_template_blank_outside",
                "The title and the small line under the message cannot hold a detail.",
                "Move the detail into the message.",
            )
    if extras.header and _MARKDOWN_RE.search(extras.header):
        raise templates.template_refusal(
            "whatsapp_template_title_marks",
            "The title is always bold, so it takes no *, _, ~ or ` marks.",
            "Remove the marks from the title.",
        )
    button = extras.button
    texts = (
        tuple(" ".join(words.split()) for words in button.texts)
        if isinstance(button, ReplyButtons)
        else ()
    )
    replies = _check_replies(
        texts, graph.replies(held), others=isinstance(button, MessageButton), fresh=fresh
    )
    if not isinstance(button, MessageButton):
        return replies
    value = button.value.strip()
    if button.kind == "call":
        value = re.sub(r"[\s().-]", "", value)
        if not _PHONE_RE.match(value):
            raise templates.template_refusal(
                "whatsapp_template_button_phone",
                "The button needs a full phone number with its country code.",
                "For example: +91 98765 43210.",
            )
    elif not re.match(r"^https?://[^\s/{}]+\.[^\s{}]+$", value):
        raise templates.template_refusal(
            "whatsapp_template_button_link",
            "The button needs a full web address.",
            "For example: https://yourbusiness.in/visit.",
        )
    return {"kind": button.kind, "text": " ".join(button.text.split()), "value": value}


def next_edit_at(approved_edits: list[str] | None, *, now: datetime) -> datetime | None:
    """When Meta next lets an approved message be edited, or None when it does now."""
    times = sorted(datetime.fromisoformat(t) for t in approved_edits or [])
    waits = [t + DAY for t in times[-1:] if t + DAY > now]
    month = [t for t in times if t + MONTH > now]
    if len(month) >= EDITS_A_MONTH:
        waits.append(month[-EDITS_A_MONTH] + MONTH)
    return max(waits, default=None)


def _words_of(row: Any) -> dict[str, Any]:
    return {
        "header": row.header,
        "body": row.body,
        "footer": row.footer,
        "button": row.button,
        "variables": [
            {"label": str(v.get("label") or ""), "example": str(v.get("example") or "")}
            for v in row.variables or []
        ],
    }


async def _refused(exc: graph.GraphError, *, tenant_id: UUID, account_id: UUID) -> ProblemError:
    if exc.token_dead:
        # Its own transaction: the refusal rolls back the request's.
        async with tenant_session(tenant_id) as session:
            await token_health.mark_token_invalid(session, account_id=account_id, cause=exc.step)
        return ProblemError.business_rule(
            "whatsapp_reconnect_needed",
            "WHYB Voice can no longer reach this WhatsApp account.",
            remediation="Press Reconnect WhatsApp and pick the same number in Meta's window.",
        )
    if 400 <= exc.meta_status < 500 and exc.meta_status != 429:
        said = f" Meta says: {exc.user_message}" if exc.user_message else ""
        return ProblemError.business_rule(
            "whatsapp_template_edit_refused",
            f"Meta did not take this change. Your old words are still in use.{said}",
            remediation="Change the words and send it again.",
        )
    return ProblemError(
        kind="dependency",
        code="whatsapp_template_edit_unanswered",
        title="Your change was not sent",
        detail="Meta did not answer. Your old words are still in use.",
        remediation="Try again in a minute.",
    )


def _check_state(row: Any, *, now: datetime) -> None:
    if row.status in ("draft", "pending"):
        raise ProblemError.conflict(
            "whatsapp_template_in_review",
            "Meta is checking this message now.",
            remediation="Change it once Meta has decided, usually within 24 hours.",
        )
    if row.status not in EDITABLE:
        raise ProblemError.conflict(
            "whatsapp_template_not_editable",
            "Meta has switched this message off, so it can't be changed.",
            remediation="Write a new message instead.",
        )
    if row.status == "approved" and (at := next_edit_at(row.approved_edits, now=now)) is not None:
        raise ProblemError.business_rule(
            "whatsapp_template_edit_limit",
            "Meta lets an approved message be changed once a day, and ten times in 30 days.",
            remediation=f"You can change it again from {ist_moment(at)}.",
        )


async def _held(row: Any, *, tenant_id: UUID, waba_id: str, token: str) -> graph.HeldTemplate:
    try:
        held = await graph.find_template(
            waba_id=waba_id, token=token, name=row.name, language=row.language
        )
    except graph.GraphError as exc:
        raise await _refused(exc, tenant_id=tenant_id, account_id=row.account_id) from exc
    if held is None:
        raise ProblemError.conflict(
            "whatsapp_template_gone",
            "This message is no longer in your WhatsApp account.",
            remediation="Write it again as a new message.",
        )
    ours = len(graph.replies(row.button))
    if held.more or (held.parts and len(graph.replies(held.parts.button)) != ours):
        raise ProblemError.conflict(
            "whatsapp_template_more_parts",
            "This message has a picture or more buttons, added in WhatsApp Manager. Changing it "
            "here would remove them.",
            remediation="Change it in WhatsApp Manager.",
        )
    return held


async def edit(
    session: AsyncSession, *, tenant_id: UUID, template_id: UUID, change: TemplateEditIn
) -> Edited:
    """Put new words into one message and send them to Meta."""
    now = datetime.now(UTC)
    row = (
        await session.execute(
            text(
                "SELECT id, account_id, name, language, category, body, header, footer, button, "
                "variables, status, approved_edits, previous, meta_template_id, purpose "
                "FROM whatsapp_templates WHERE id = :id AND status <> 'deleted' FOR UPDATE"
            ),
            {"id": template_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Message")
    account = await accounts.get_account(session, row.account_id)
    if account.status != "connected":
        raise ProblemError.business_rule(
            "whatsapp_account_not_ready",
            "This WhatsApp account is not ready yet.",
            remediation="Finish connecting it first.",
        )
    _check_state(row, now=now)
    body = change.body.strip()
    button = check_extras(change, held=row.button)
    details = [d.model_dump() for d in change.details]
    message = template_users.Message(
        template_id=template_id,
        credential_id=account.credential_id,
        name=row.name,
        language=row.language,
    )
    await _check_details(session, message, row, body=body, details=details)
    parts = graph.MessageParts(
        body=body,
        examples=tuple(d["example"].strip() for d in details),
        header=change.header,
        footer=change.footer,
        button=button,
    )
    sent = template_users.for_meta(parts)
    templates.check_template(
        name=row.name,
        language=row.language,
        category=row.category,
        body=sent.body,
        examples=list(sent.examples),
    )
    await templates.refuse_duplicate(
        session, account_id=row.account_id, name=row.name, language=row.language, body=body
    )
    words = {
        "header": change.header,
        "body": body,
        "footer": change.footer,
        "button": button,
        "variables": [
            {"label": d["label"], "example": e}
            for d, e in zip(details, parts.examples, strict=True)
        ],
    }
    if words == _words_of(row) and row.status != "submit_failed":
        raise templates.template_refusal(
            "whatsapp_template_unchanged",
            "Nothing has changed in this message.",
            "Change some words first.",
        )
    token = await accounts.account_token(session, tenant_id=tenant_id, account=account)

    async def keep() -> list[UUID]:
        await templates.store_parts(session, template_id=template_id, parts=parts)
        await session.execute(
            text("UPDATE whatsapp_templates SET variables = CAST(:v AS jsonb) WHERE id = :id"),
            {"id": template_id, "v": graph.dumps(words["variables"])},
        )
        return await template_users.follow(
            session,
            message,
            before=template_users.in_use(row.body),
            after=template_users.in_use(body),
            details=details,
        )

    if row.status == "submit_failed":
        agents = await keep()
        status = await templates.submit(
            session, template_id=template_id, waba_id=account.waba_id, token=token
        )
        return Edited(status=status, agents=agents)
    held = await _held(row, tenant_id=tenant_id, waba_id=account.waba_id, token=token)
    try:
        await graph.edit_template(template_id=held.template_id, token=token, parts=sent)
    except graph.GraphError as exc:
        # No answer is not a refusal: Meta may hold the new words already.
        if exc.meta_status != 0 or not await _took_it(row, account.waba_id, token, sent):
            raise await _refused(exc, tenant_id=tenant_id, account_id=row.account_id) from exc
    agents = await keep()
    approved = row.status == "approved"
    await session.execute(
        text(
            "UPDATE whatsapp_templates SET status = 'pending', meta_template_id = :mid, "
            # Now, not NULL: a webhook about the words just replaced is older, and is ignored.
            "decided_at = now(), submitted_at = now(), rejection_code = NULL, "
            "previous = CAST(:prev AS jsonb), approved_edits = CAST(:edits AS jsonb), "
            "updated_at = now() WHERE id = :id"
        ),
        {
            "id": template_id,
            "mid": held.template_id,
            # The last words Meta approved, kept through any number of refused tries.
            "prev": graph.dumps(_words_of(row))
            if row.status in ("approved", "paused")
            else (None if row.previous is None else graph.dumps(row.previous)),
            "edits": graph.dumps(
                [
                    *[t for t in row.approved_edits if datetime.fromisoformat(t) + MONTH > now],
                    *([now.isoformat()] if approved else []),
                ]
            ),
        },
    )
    status = await _read_back(session, tenant_id, template_id, held.template_id, token)
    return Edited(status=status, agents=agents)


async def _check_details(
    session: AsyncSession,
    message: template_users.Message,
    row: Any,
    *,
    body: str,
    details: list[dict[str, str]],
) -> None:
    """Refuse a change of details that would leave a value unknown or the customer stuck."""
    had = [str(v.get("label") or "") for v in row.variables or []]
    used = template_users.in_use(body)
    if [d["label"] for d in details[: len(had)]] != had or (used and used[-1] > len(details)):
        # The screen always sends every detail back; only an out-of-date one does not.
        raise ProblemError.conflict(
            "whatsapp_template_details_changed",
            "This message changed since you opened it.",
            remediation="Open it again and make your change.",
        )
    needed = NEEDED.get(row.purpose or "")
    if needed in had and had.index(needed) + 1 not in used:
        raise templates.template_refusal(
            "whatsapp_template_detail_needed",
            f"Your customer can't pay without the {needed.lower()}.",
            f"Put “{needed}” back into the message.",
        )
    if any(place > len(had) for place in used) and (
        row.purpose in FILLED_BY_US or await template_users.holds_fixed_values(session, message)
    ):
        raise templates.template_refusal(
            "whatsapp_template_detail_new",
            "This message is sent by itself, so nothing can fill in a new detail.",
            "Take the new detail out, or write a new message for your agent to send.",
        )


async def _took_it(row: Any, waba_id: str, token: str, parts: graph.MessageParts) -> bool:
    try:
        held = await graph.find_template(
            waba_id=waba_id, token=token, name=row.name, language=row.language
        )
    except graph.GraphError:
        return False
    return (
        held is not None
        and held.parts is not None
        and replace(held.parts, examples=()) == replace(parts, examples=())
    )


async def _read_back(
    session: AsyncSession, tenant_id: UUID, template_id: UUID, meta_id: str, token: str
) -> str:
    """Meta's own word for the message now. Approved at once, it can be sent at once; anything
    else waits for Meta's verdict, which our own check asks for if no webhook brings it."""
    try:
        word, _reason = await graph.template_status(template_id=meta_id, token=token)
    except graph.GraphError:
        word = None
    if templates.map_meta_status(word) == "approved":
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET status = 'approved', meta_status = :m WHERE id = :id"
            ),
            {"id": template_id, "m": word},
        )
        return "approved"
    await enqueue_outbox(
        session,
        job=CHECK_JOB,
        payload={"tenant_id": str(tenant_id), "template_id": str(template_id), "check": 0},
    )
    return "pending"


__all__ = [
    "BUTTON_TEXT_MAX",
    "EDITABLE",
    "EDITS_A_MONTH",
    "FILLED_BY_US",
    "FOLLOW_UP_REPLIES",
    "NEEDED",
    "REPLIES_MAX",
    "REPLY_TEXT_MAX",
    "TITLE_MAX",
    "AnyButton",
    "Edited",
    "MessageButton",
    "MessageDetail",
    "MessageExtras",
    "ReplyButtons",
    "TemplateEditIn",
    "check_extras",
    "edit",
    "next_edit_at",
]
