"""Pip answering on WHYB Voice's own WhatsApp number (D-1320).

The same Pip as in the dashboard: the same loop, tools, memory, consent, fair use and permissions,
run as the person whose number was proved (`copilot/whatsapp_links`). What differs is the layout
(`copilot/whatsapp_layout`), and what a message alone may do:

* Reading runs freely, with that person's own permissions, read again before every model turn.
* No change happens in the run. Each is staged in the Approvals inbox (`service.WHATSAPP_LIMITS`).
  One of the changes the dashboard makes at once, all of which can be undone, runs after a tap on
  Yes. Every other one is a link to the dashboard's own approval page, behind a sign-in, so a phone
  in the wrong hands cannot call, message, spend, publish or delete.
* What an approval in the dashboard did is told here, while WhatsApp still lets us write.

ONE QUEUE A PERSON, ONE ANSWER AT A TIME. `own_inbox` holds each person's messages in Meta's order;
`answer_pip_whatsapp` takes that queue's lease and answers until it is empty. A message leaves the
queue only when it is finished with, so a worker restarted half way takes it up again, twice at
most.

NOTHING IS SENT FIRST. Every message here answers one from the person inside WhatsApp's 24 hours;
outside them nothing goes. Somebody we do not know gets one fixed sentence a day, and it names no
account.

Hard rule 6: no number, no word and no message id reaches a log line; an exception is logged by
its class.
"""

from __future__ import annotations

import asyncio
import contextlib
import secrets
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Any, Final
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.ai_quota import new_assist_ref
from apps.api.compliance.audit import write_audit
from apps.api.compliance.models import ALERT_OPTIN_SELF_SERVE
from apps.api.compliance.whatsapp_optin import read_alert_optin, record_alert_optin
from apps.api.copilot import (
    action_log,
    memory,
    model_tiers,
    quality,
    run_control,
    service,
    undo,
    whatsapp_layout,
    whatsapp_links,
    write_tools,
)
from apps.api.copilot.chart_spec import ChartSpec
from apps.api.copilot.consent import read_consent, refuse_if_withdrawn, require_consent
from apps.api.copilot.context import live_state_block, viewer_for
from apps.api.copilot.fair_use import ist_day_bounds, require_copilot_fair_use
from apps.api.copilot.schemas import CopilotAskIn, CopilotFact, CopilotNavigateEvent, CopilotScreen
from apps.api.copilot.tools import ToolContext, Unmasked
from apps.api.copilot.whatsapp_links import Link
from apps.api.copilot.whatsapp_words import say, short_answer
from apps.api.core.alerting import alert
from apps.api.core.console_links import CONSOLE_BASE
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.core.rbac import STAFF_SWITCHES
from apps.api.core.redis import get_redis, release_lease
from apps.api.core.settings import get_settings
from apps.api.crm.assist import ASSIST_FEATURE_COPILOT, meter_assist
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from apps.api.tenancy.members import acting_member_role
from apps.api.whatsapp import graph
from apps.api.whatsapp.own_inbox import OwnMessage, done, next_message
from apps.workers.fleet_walk import WalkBudget, resumed_walk
from apps.workers.speech_to_text import CLIP_CEILING_S, meter_clip, transcribe

log = get_logger(__name__)

#: `own_inbox.ANSWER_JOB`, spelled here for `scripts/check_job_wiring`.
JOB_NAME: Final = "answer_pip_whatsapp"
#: What the audit row, the memory and the prompt call this place. A route by shape only.
ROUTE: Final = "/whatsapp"

#: One person's queue is worked by one job. Longer than one answer can take, voice note included.
LEASE_S: Final = 200
#: The minute of the hour `sweep_pip_whatsapp` runs on.
SWEEP_MINUTE: Final = 24
#: A job stops taking new messages after this, well inside the worker's 300 s limit.
ROOM_S: Final = 90.0
#: How soon a queue somebody else holds is looked at again.
LOOK_AGAIN_S: Final = 15
#: How many times one message is taken up when the worker dies on it.
MAX_TRIES: Final = 2
CODE_TRIES_AN_HOUR: Final = 5
#: A typed "yes" answers a change shown this recently; a tapped button names its own.
YES_MEANS_WITHIN: Final = timedelta(hours=1)
#: The most a voice note may weigh. Thirty seconds of WhatsApp's own recording is well under
#: 1 MB; anything heavier is longer than we take.
VOICE_MAX_BYTES: Final = 2 * 1024 * 1024
#: The one form WhatsApp records in ("audio/ogg; codecs=opus", webhooks/reference/messages/audio,
#: read 28 Dec 2026).
VOICE_TYPE: Final = "audio/ogg"
FEATURE_VOICE: Final = "pip_whatsapp_voice"
_SEND_AGAIN_AFTER_S: Final = 2.0

#: What the model is told about where its answer goes: a fact beside the question, so the cached
#: prompt is the panel's to the byte. The layout enforces it whatever the model does.
CHAT_FACT: Final = CopilotFact(
    key="channel",
    label="Where this conversation is",
    value=(
        "WhatsApp, on a phone. There is no screen in front of them. Start with the figure or the "
        "answer itself. Keep to a few short lines. Bold only the key figure. Never use a table, a "
        "heading or a web address. Offer to open the matching screen when there is more to see."
    ),
)


# --- sending ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Chat:
    """Where answers go: one person, on our number."""

    address: Mapping[str, str]

    async def _send(self, body: dict[str, Any]) -> bool:
        cfg = get_settings()
        number = (cfg.whatsapp_cloud_phone_number_id or "").strip()
        token = (cfg.whatsapp_cloud_access_token or "").strip()
        message = {**self.address, **body}
        for attempt in (1, 2):
            try:
                await graph.send_message(phone_number_id=number, token=token, message=message)
                return True
            except graph.GraphError as exc:
                # Only what Meta itself refused for the moment is sent again: after a silence the
                # message may have gone, and twice is worse than once.
                if attempt == 1 and exc.meta_code in graph.TRY_AGAIN_CODES:
                    await asyncio.sleep(_SEND_AGAIN_AFTER_S)
                    continue
                alert(
                    "WORKER_DELIVERY",
                    "pip_whatsapp_cannot_send",
                    detail="Pip could not answer on our WhatsApp number.",
                    meta_code=str(exc.meta_code or "unknown"),
                    status=str(exc.meta_status),
                )
                return False
        return False  # pragma: no cover - the second attempt returns

    async def say(self, words: str) -> bool:
        return await self._send(
            {
                "type": "text",
                "text": {"body": words[: whatsapp_layout.MAX_TEXT], "preview_url": False},
            }
        )

    async def say_once(self, key: str, words: str, *, seconds: int) -> None:
        """Say it unless it was said to them in the last `seconds`."""
        if await whatsapp_links.within(f"whyb:pip-wa:told:{key}", 1, seconds):
            await self.say(words)

    async def ask(self, words: str, buttons: Sequence[tuple[str, str]]) -> bool:
        return await self._interactive(
            words,
            {
                "type": "button",
                "action": {
                    "buttons": [
                        {"type": "reply", "reply": {"id": tapped, "title": _button(title)}}
                        for tapped, title in buttons
                    ]
                },
            },
        )

    async def link(self, words: str, title: str, url: str) -> bool:
        return await self._interactive(
            words,
            {
                "type": "cta_url",
                "action": {
                    "name": "cta_url",
                    "parameters": {"display_text": _button(title), "url": url},
                },
            },
        )

    async def choose(self, words: str, title: str, rows: Sequence[tuple[str, str]]) -> bool:
        listed = [
            {"id": tapped, "title": name[: whatsapp_layout.MAX_ROW_TITLE]}
            for tapped, name in rows[: whatsapp_layout.MAX_ROWS]
        ]
        return await self._interactive(
            words,
            {
                "type": "list",
                "action": {
                    "button": _button(title),
                    "sections": [{"title": _button(title), "rows": listed}],
                },
            },
        )

    async def _interactive(self, words: str, rest: dict[str, Any]) -> bool:
        return await self._send(
            {"type": "interactive", "interactive": {"body": {"text": words}, **rest}}
        )

    async def ask_about(self, change: str, *, question: str, blank: dict[str, str]) -> str:
        """The body that shows `change` and asks, sending the change ahead as plain messages when
        Meta's bound on a body would cut it: what a yes does is never shown in part."""
        body = say(question, change=change, **blank)
        if len(body) <= whatsapp_layout.MAX_INTERACTIVE_BODY:
            return body
        for part in whatsapp_layout.split(change):
            await self.say(part)
        first = change.split("\n", 1)[0]
        return say(question, change=whatsapp_layout.clipped(first, 600), **blank)


def _button(title: str) -> str:
    return title[: whatsapp_layout.MAX_BUTTON]


# --- who is writing --------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Member:
    """The person behind a link as their account has them now."""

    link: Link
    principal: Principal
    business: str
    slug: str


#: Beside the names, the columns of `rbac.STAFF_SWITCHES`, as `core/auth` reads them.
_ACCOUNT: Final = text(
    "SELECT o.name, o.slug, o.staff_may_place_calls, o.staff_may_play_recordings "
    "FROM organizations o WHERE o.id = :t"
)


async def _member(session: AsyncSession, link: Link) -> Member | None:
    """None when they may no longer act here: off the team, deactivated, or the account closed."""
    role = await acting_member_role(session, link.user_id)
    if role is None:
        return None
    row = (await session.execute(_ACCOUNT, {"t": link.tenant_id})).one()
    granted = frozenset(
        permission
        for column, permission in STAFF_SWITCHES.items()
        if role == "staff" and row._mapping[column]
    )
    return Member(
        link=link,
        principal=Principal(
            realm="client",
            user_id=link.user_id,
            tenant_id=link.tenant_id,
            role=role,
            granted=granted,
        ),
        business=str(row[0]),
        slug=str(row[1]),
    )


async def _still_allowed(link: Link, role: str | None) -> None:
    """Asked again before every further model turn: the link, the person and Pip's switch."""
    async with tenant_session(link.tenant_id) as session:
        held = await whatsapp_links.link_of(session, user_id=link.user_id)
        if held is None or held.id != link.id:
            raise ProblemError.forbidden(say("link_over"))
        await require_consent(session, tenant_id=link.tenant_id)
        if await acting_member_role(session, link.user_id) != role:
            raise ProblemError.forbidden("What you may do on this account changed. Ask again.")


async def _live_members(message: OwnMessage) -> tuple[list[Member], bool]:
    """The accounts this number may ask about now, the chosen one first, and whether a link was
    found over just now."""
    who = message.phone_e164 or message.person
    links = await whatsapp_links.links_for(who) if who else []
    now, members, ended = datetime.now(UTC), [], False
    for link in links:
        async with tenant_session(link.tenant_id) as session:
            member = await _member(session, link)
            over: whatsapp_links.EndReason | None = None
            if link.expires_at <= now:
                over = "expired"
            elif member is None:
                over = "member_gone"
            elif message.person and link.person_ref and message.person != link.person_ref:
                # The same number under another WhatsApp id is another WhatsApp account: the
                # number was given to somebody else, or taken over.
                over = "number_changed"
            if over is not None:
                await whatsapp_links.end_link(session, link, over)
                ended = True
            elif member is not None:
                members.append(member)
    return members, ended


async def _stop(members: Sequence[Member], chat: Chat) -> str:
    """STOP: nothing of ours writes to this number again, Pip or alert, until they ask."""
    for member in members:
        link = member.link
        async with tenant_session(link.tenant_id) as session:
            await whatsapp_links.end_link(session, link, "stopped", actor=member.principal)
            held = await read_alert_optin(
                session,
                tenant_id=link.tenant_id,
                user_id=link.user_id,
                phone_e164=link.phone_e164,
            )
            if held.status == "granted":
                await record_alert_optin(
                    session,
                    tenant_id=link.tenant_id,
                    user_id=link.user_id,
                    phone_e164=link.phone_e164,
                    status="withdrawn",
                    channel=ALERT_OPTIN_SELF_SERVE,
                    recorded_by_user_id=link.user_id,
                    evidence={"said": "STOP on WhatsApp"},
                )
    if members:
        await chat.say(say("stopped"))
    return "stopped"


async def _link(message: OwnMessage, code: str, chat: Chat, queue: str) -> str:
    """A code from Pip's Settings: the number it came from is that person's."""
    if not await whatsapp_links.within(
        f"whyb:pip-wa:codes-tried:{queue}", CODE_TRIES_AN_HOUR, 3600
    ):
        return "code_tries_used"
    if message.phone_e164 is None:
        await chat.say(say("number_hidden"))
        return "number_hidden"
    whose = await whatsapp_links.redeem(code)
    if whose is None:
        await chat.say(say("code_wrong"))
        return "code_wrong"
    tenant_id, user_id = whose
    async with tenant_session(tenant_id) as session:
        role = await acting_member_role(session, user_id)
        if role is None:
            await chat.say(say("code_wrong"))
            return "code_wrong"
        made = await whatsapp_links.make_link(
            session,
            actor=Principal(realm="client", user_id=user_id, tenant_id=tenant_id, role=role),
            phone_e164=message.phone_e164,
            person_ref=message.person,
        )
        member = await _member(session, made)
    assert member is not None
    for other in await whatsapp_links.links_for(message.phone_e164):
        same_whatsapp = other.person_ref is not None and other.person_ref == message.person
        if other.user_id != user_id and not same_whatsapp:
            async with tenant_session(other.tenant_id) as session:
                await whatsapp_links.end_link(session, other, "number_proved_by_other")
    await chat.say(say("linked", business=member.business))
    return "linked"


# --- one message -----------------------------------------------------------------------


async def _handle(message: OwnMessage, queue: str) -> str:
    now = datetime.now(UTC)
    if now - datetime.fromtimestamp(message.at, UTC) >= whatsapp_links.WINDOW:
        return "too_late"
    chat = Chat(message.address)
    members, ended = await _live_members(message)
    if message.kind == "number_changed":
        for member in members:
            async with tenant_session(member.link.tenant_id) as session:
                await whatsapp_links.end_link(session, member.link, "number_changed")
        return "number_changed"
    if message.stop:
        return await _stop(members, chat)
    code = whatsapp_links.code_in(message.text) if message.kind == "text" else None
    if code is not None:
        return await _link(message, code, chat, queue)
    if not members:
        words = say("link_over") if ended else say("not_linked")
        await chat.say_once(f"unknown:{queue}", words, seconds=86_400)
        return "link_over" if ended else "not_linked"
    if message.phone_e164 is None:
        # They hide their number and we know them by WhatsApp's id: the number they proved.
        chat = Chat({"to": members[0].link.phone_e164.lstrip("+")})
    for member in members:
        async with tenant_session(member.link.tenant_id) as session:
            await whatsapp_links.heard(
                session,
                member.link,
                person_ref=message.person,
                at=datetime.fromtimestamp(message.at, UTC),
            )
    member = members[0]
    pip = whatsapp_layout.console_link(member.slug, "/assistant")
    if not await whatsapp_links.within(
        f"whyb:pip-wa:messages:{queue}", get_settings().pip_whatsapp_hourly_cap, 3600
    ):
        await chat.say_once(f"many:{queue}", say("too_many", link=pip), seconds=3600)
        return "too_many"
    await _seen(message)
    if message.kind == "button":
        return await _tapped(message.tapped, members, chat)
    if message.kind == "text":
        answer = short_answer(message.text)
        if answer == "switch":
            return await _offer_businesses(members, chat)
        if answer is not None:
            decided = await _typed_answer(member, answer == "yes", chat)
            if decided is not None:
                return decided
        return await _answer(member, message.text, chat, several=len(members) > 1)
    if message.kind != "voice":
        voice = get_settings().pip_whatsapp_voice_notes
        await chat.say(say("text_or_voice", link=pip) if voice else say("text_only"))
        return "not_text"
    heard = await _heard(message, member, chat)
    if heard is None:
        return "voice_not_taken"
    return await _answer(member, heard, chat, several=len(members) > 1)


async def _seen(message: OwnMessage) -> None:
    """Blue ticks and "typing…". A courtesy: an answer never waits on it."""
    cfg = get_settings()
    with contextlib.suppress(graph.GraphError):
        await graph.mark_read(
            phone_number_id=(cfg.whatsapp_cloud_phone_number_id or "").strip(),
            token=(cfg.whatsapp_cloud_access_token or "").strip(),
            message_id=message.message_id,
        )


async def _offer_businesses(members: Sequence[Member], chat: Chat) -> str:
    if len(members) == 1:
        await chat.say(say("only_one", business=members[0].business))
    else:
        rows = [(f"business:{member.link.id}", member.business) for member in members]
        await chat.choose(say("which_business"), say("which_button"), rows)
    return "offered_businesses"


# --- voice -----------------------------------------------------------------------------


def voice_seconds(data: bytes) -> float | None:
    """How long an Ogg Opus note is, or None when it is not one. The last page's granule position
    counts 48 kHz samples, the opening ones of which are not played (RFC 7845, sections 4 and
    5.1)."""
    last, head = data.rfind(b"OggS"), data.find(b"OpusHead", 0, 512)
    if not data.startswith(b"OggS") or head < 0 or last + 14 > len(data):
        return None
    samples = int.from_bytes(data[last + 6 : last + 14], "little", signed=True)
    skipped = int.from_bytes(data[head + 10 : head + 12], "little")
    return max(samples - skipped, 0) / 48_000


async def _heard(message: OwnMessage, member: Member, chat: Chat) -> str | None:
    """A voice note as words, or None once the person was told why not. Nothing of the recording
    is kept."""
    cfg = get_settings()
    if not cfg.pip_whatsapp_voice_notes:
        await chat.say(say("text_only"))
        return None
    too_long = say("voice_long", seconds=CLIP_CEILING_S)
    try:
        if message.media_type.split(";")[0].strip().lower() != VOICE_TYPE:
            raise ValueError("not a voice note")
        data = await graph.download_media(
            phone_number_id=(cfg.whatsapp_cloud_phone_number_id or "").strip(),
            token=(cfg.whatsapp_cloud_access_token or "").strip(),
            media_id=message.media_id,
            max_bytes=VOICE_MAX_BYTES,
        )
        length = None if data is None else voice_seconds(data)
        if data is None or (length is not None and length > CLIP_CEILING_S):
            await chat.say(too_long)
            return None
        if length is None:
            raise ValueError("not a voice note")
        words = await transcribe(data, message.media_type)
    except (graph.GraphError, httpx.HTTPError, ValueError, RuntimeError) as exc:
        log.warning("pip_whatsapp_voice_unread", extra={"error": type(exc).__name__})
        await chat.say(say("voice_unheard"))
        return None
    await meter_clip(member.link.tenant_id, feature=FEATURE_VOICE)
    if not words:
        await chat.say(say("voice_unheard"))
        return None
    return words


# --- a change: yes, no, undo --------------------------------------------------------------


async def _tapped(tapped: str, members: Sequence[Member], chat: Chat) -> str:
    what, _, named = tapped.partition(":")
    try:
        about = UUID(named)
    except ValueError:
        return "tap_unknown"
    if what == "business":
        for member in members:
            if member.link.id == about:
                async with tenant_session(member.link.tenant_id) as session:
                    await whatsapp_links.choose(session, member.link)
                await chat.say(say("chosen", business=member.business))
                return "chosen"
        return "tap_unknown"
    if what not in ("yes", "no", "undo"):
        return "tap_unknown"
    for member in members:
        async with tenant_session(member.link.tenant_id) as session:
            row = await action_log.read_for_update(session, realm="client", action_id=about)
        # Another account's is no row under RLS, and a colleague's is not theirs to decide.
        if row is None or row.actor_id != member.link.user_id:
            continue
        if what == "undo":
            return await _undo(member, about, chat)
        return await _decide(member, row, what == "yes", chat)
    await chat.say(say("decided_already"))
    return "decided_already"


_WAITING: Final = (
    "SELECT id FROM copilot_actions WHERE actor_user_id = :u AND source = 'whatsapp' "
    "AND status = 'pending_approval' AND created_at > :since ORDER BY created_at DESC LIMIT 2"
)


async def _typed_answer(member: Member, yes: bool, chat: Chat) -> str | None:
    """A typed yes or no, when exactly one change was just shown. None sends it to Pip as an
    ordinary message."""
    async with tenant_session(member.link.tenant_id) as session:
        found = await session.execute(
            text(_WAITING),
            {"u": member.link.user_id, "since": datetime.now(UTC) - YES_MEANS_WITHIN},
        )
        waiting = [UUID(str(row[0])) for row in found.all()]
        if len(waiting) != 1:
            return None
        row = await action_log.read_for_update(session, realm="client", action_id=waiting[0])
    return None if row is None else await _decide(member, row, yes, chat)


async def _decide(member: Member, row: action_log.ActionRow, yes: bool, chat: Chat) -> str:
    link, principal = member.link, member.principal
    if row.status != "pending_approval" or row.source != "whatsapp":
        await chat.say(say("decided_already"))
        return "decided_already"
    if yes and write_tools.tier_of(row.tool) != "immediate":
        # THE LINE A MESSAGE DOES NOT CROSS, read from the registry at the moment of the tap: what
        # calls, sends, spends, publishes or cannot be undone is approved behind a sign-in.
        there = whatsapp_layout.approvals_link(member.slug)
        await chat.say(say("approve_there", link=there))
        return "approve_there"
    try:
        async with tenant_session(link.tenant_id) as session:
            await refuse_if_withdrawn(session, tenant_id=link.tenant_id)
            if not yes:
                await write_tools.reject(session, row.id, principal=principal)
                said, undoable = say("left_alone"), False
            else:
                result = await write_tools.approve(session, row.id, principal=principal, ip=None)
                after = await action_log.read_for_update(session, realm="client", action_id=row.id)
                undoable = after is not None and after.can_undo(datetime.now(UTC))
                said = result.detail if result.applied else say("not_done", reason=result.detail)
            await whatsapp_links.keep_exchange(
                session, link, asked="Yes" if yes else "No", answered=said
            )
    except ProblemError as refusal:
        await chat.say(_refused(refusal))
        return refusal.code
    said = whatsapp_layout.to_whatsapp(said)
    if undoable and len(said) <= whatsapp_layout.MAX_INTERACTIVE_BODY:
        await chat.ask(said, [(f"undo:{row.id}", say("undo_button"))])
    else:
        await chat.say(said)
    return "done" if yes else "left_alone"


async def _undo(member: Member, action_id: UUID, chat: Chat) -> str:
    link = member.link
    try:
        async with tenant_session(link.tenant_id) as session:
            await refuse_if_withdrawn(session, tenant_id=link.tenant_id)
            undone = await undo.undo_client_action(
                session, action_id, principal=member.principal, ip=None
            )
            await whatsapp_links.keep_exchange(
                session, link, asked="Undo that", answered=undone.detail
            )
    except ProblemError as refusal:
        await chat.say(_refused(refusal))
        return refusal.code
    await chat.say(whatsapp_layout.to_whatsapp(undone.detail))
    return "undone"


_ALREADY_DECIDED: Final = frozenset({"copilot_approval_decided", "copilot_approval_expired"})


def _refused(refusal: ProblemError) -> str:
    if refusal.code in _ALREADY_DECIDED:
        return say("decided_already")
    reason = " ".join(part for part in (refusal.detail, refusal.remediation) if part)
    return say("not_done", reason=reason or refusal.title)


# --- a question --------------------------------------------------------------------------


@dataclass(slots=True)
class Run:
    """What one run produced, for the layout and the records."""

    text: list[str] = field(default_factory=list)
    charts: list[ChartSpec] = field(default_factory=list)
    screens: list[CopilotNavigateEvent] = field(default_factory=list)
    staged: list[write_tools.StagedApproval] = field(default_factory=list)
    spends: list[service.CopilotSpend] = field(default_factory=list)
    capture: quality.AnswerCapture = field(default_factory=quality.AnswerCapture)
    completed: bool = False
    metered: bool = False

    @property
    def answer(self) -> str:
        return "".join(self.text).strip()

    @property
    def kept(self) -> str:
        """The answer as the next question's history has it: what was shown, in words."""
        shown = [self.answer]
        shown += [f"Showed a chart: {chart.title}. {chart.counted}" for chart in self.charts]
        shown += [f"Waiting for their yes: {one.summary}" for one in self.staged]
        return "\n".join(part for part in shown if part)


async def _answer(member: Member, question: str, chat: Chat, *, several: bool) -> str:
    """One question through Pip, laid out and sent."""
    link = member.link
    tenant_id = link.tenant_id
    asked = question.strip()
    if not asked:
        return "empty"
    try:
        async with tenant_session(tenant_id) as session:
            if not (await read_consent(session, tenant_id=tenant_id)).unmasked:
                words = say("pip_off", business=member.business)
                await chat.say_once(f"off:{link.id}", words, seconds=3600)
                return "pip_off"
            await require_copilot_fair_use(session, tenant_id=tenant_id)
            before = await whatsapp_links.history(session, link)
            remembered = memory.beyond_history(
                await memory.recall(session, user_id=link.user_id, question=asked), before
            )
    except ProblemError as refusal:
        # The day's limit and a pause last a while, so each is told once a day, not per message.
        told = f"{refusal.code}:{link.id}:{ist_day_bounds()[0]}"
        await chat.say_once(told, _plainly(refusal), seconds=86_400)
        return refusal.code

    facts = [CHAT_FACT]
    if remembered:
        facts.append(
            CopilotFact(
                key="remembered",
                label=memory.REMEMBERED_LABEL,
                value=memory.render_for_prompt(remembered),
            )
        )
    payload = CopilotAskIn(
        screen=CopilotScreen(route=ROUTE, title="WhatsApp", realm="client"),
        question=asked,
        facts=facts,
        history=before,
    )
    run, failed = Run(), None
    try:
        await _run(member, payload, run)
        run.completed = True
    except ProblemError as refusal:
        failed = refusal.code
        await chat.say(_plainly(refusal))
    except (httpx.HTTPError, TimeoutError) as exc:
        log.warning("pip_whatsapp_run_failed", extra={"error": type(exc).__name__})
        failed = "cannot_answer"
        await chat.say(_cannot_answer(member))
    finally:
        await _record(member, payload, run)
    if run.answer or run.charts or run.staged or run.screens:
        await _show(member, run, chat, several=several)
    return failed or "answered"


def _plainly(refusal: ProblemError) -> str:
    return " ".join(part for part in (refusal.detail, refusal.remediation) if part)


def _cannot_answer(member: Member) -> str:
    return say("cannot_answer", link=whatsapp_layout.console_link(member.slug, "/assistant"))


async def _run(member: Member, payload: CopilotAskIn, run: Run) -> None:
    """The panel's own loop, with every change waiting (`service.WHATSAPP_LIMITS`)."""
    link, principal = member.link, member.principal
    assert principal.role is not None
    paid = service.PaidTurns()
    control = run_control.RunControl(
        owner=run_control.owner_of(principal),
        run_id=uuid7(),
        tenant_id=link.tenant_id,
        still_allowed=partial(_still_allowed, link, principal.role),
    )
    viewer = viewer_for(role=principal.role, route=ROUTE, granted=principal.granted)
    live = await live_state_block(link.tenant_id, viewer)
    try:
        async with control:
            async for event in service.run_copilot(
                payload,
                control=control,
                tenant_leg=model_tiers.tier_leg(model_tiers.route_tier(payload.question)),
                allow_azure=get_settings().copilot_azure_fallback,
                paid=paid,
                tool_context=ToolContext(
                    tenant_id=link.tenant_id,
                    role=principal.role,
                    granted=principal.granted,
                    # The gate above refused an account that has not turned Pip on.
                    unmasked=Unmasked(actor=principal, ip=None),
                    user_id=principal.client_user_id,
                ),
                live=live,
                principal=principal,
                seed=write_tools.conversation_seed(
                    payload.question, [turn.content for turn in payload.history]
                ),
                ip=None,
                limits=service.WHATSAPP_LIMITS,
            ):
                run.capture.observe(event)
                if event.text is not None:
                    run.text.append(event.text)
                if event.chart is not None:
                    run.charts.append(event.chart)
                if event.navigate is not None:
                    run.screens.append(event.navigate)
                if event.approval is not None:
                    run.staged.append(event.approval)
                if event.spend is not None:
                    run.spends.append(event.spend)
    finally:
        if (unhanded := paid.outstanding()) is not None:
            run.spends.append(unhanded)


async def _record(member: Member, payload: CopilotAskIn, run: Run) -> None:
    """The meter, the audit row, the score, the conversation and the memory, in one transaction,
    as the panel's route writes them. A finished model turn was paid for whatever came of it."""
    link, principal = member.link, member.principal
    if not run.spends and not run.kept:
        return
    async with tenant_session(link.tenant_id) as session:
        for spent in run.spends:
            metering = await meter_assist(
                session,
                tenant_id=link.tenant_id,
                ref=new_assist_ref(),
                result=spent,
                feature=ASSIST_FEATURE_COPILOT,
                model=spent.model,
                unused=spent.unused,
            )
            run.metered = run.metered or metering.metered
        if run.spends:
            await write_audit(
                session,
                action="copilot.ask",
                actor=principal,
                tenant_id=link.tenant_id,
                object_type="screen",
                object_id=ROUTE,
                ip=None,
                summary={
                    "via": "whatsapp",
                    "provider": run.spends[-1].capability.provider,
                    "spend_count": len(run.spends),
                    "metered": run.metered,
                    "completed": run.completed,
                    "staged_count": len(run.staged),
                },
            )
        await quality.record_answer(
            session,
            realm="client",
            turn_id=uuid7(),
            owner_id=link.user_id,
            tenant_id=link.tenant_id,
            capture=run.capture,
            completed=run.completed,
        )
        await whatsapp_links.keep_exchange(session, link, asked=payload.question, answered=run.kept)
        if run.spends:
            await memory.remember_exchange(
                session,
                tenant_id=link.tenant_id,
                user_id=link.user_id,
                screen_route=ROUTE,
                question=payload.question,
                answer=run.kept,
                meta={"realm": "client", "provider": run.spends[-1].capability.provider},
            )


async def _show(member: Member, run: Run, chat: Chat, *, several: bool) -> None:
    """The answer first, then its charts and links, and last what waits for a yes."""
    words = whatsapp_layout.answer_messages(run.answer, slug=member.slug) if run.answer else []
    if words and several:
        # Two businesses in one chat: every answer says whose figures these are.
        words[0] = f"*{member.business}*\n{words[0]}"
    for part in words:
        await chat.say(part)
    for chart in run.charts:
        await chat.say(whatsapp_layout.chart_message(chart, slug=member.slug))
    for screen in run.screens:
        path = screen.route.removeprefix("/c/{slug}")
        there = whatsapp_layout.console_link(member.slug, path)
        await chat.say(say("see_screen", screen=screen.screen, link=there))
    for staged in run.staged:
        await _ask_for(member, staged, chat)


#: Whose record a change is about, by the id in its arguments. In the dashboard the person sees the
#: lead they are on; here "this lead" is nobody until it is named.
_ABOUT: Final = {
    "lead_id": ("Lead", text("SELECT name, phone_e164 FROM leads WHERE id = :id")),
    "call_id": (
        "Call with",
        text(
            "SELECT l.name, l.phone_e164 FROM calls c JOIN leads l ON l.id = c.lead_id "
            "WHERE c.id = :id"
        ),
    ),
    "campaign_id": ("Campaign", text("SELECT name, NULL FROM campaigns WHERE id = :id")),
    "agent_id": ("Agent", text("SELECT name, NULL FROM agents WHERE id = :id")),
}


async def _named(member: Member, action_id: UUID, change: str) -> list[str]:
    """The records a waiting change is about, those its own words do not already name."""
    lines: list[str] = []
    async with tenant_session(member.link.tenant_id) as session:
        row = await action_log.read_for_update(session, realm="client", action_id=action_id)
        args = row.pending_args if row is not None and row.pending_args is not None else {}
        for key, (kind, statement) in _ABOUT.items():
            try:
                found = (await session.execute(statement, {"id": UUID(str(args[key]))})).first()
            except (KeyError, ValueError):
                continue
            who = [part for part in found or () if part]
            if who and str(who[0]) not in change:
                lines.append(f"{kind}: {', '.join(str(part) for part in who)}")
    return lines


async def _ask_for(member: Member, staged: write_tools.StagedApproval, chat: Chat) -> None:
    """Exactly what will change, what it costs and whether it can be taken back, then the way to
    say yes: a button for what can be undone, the dashboard for everything else."""
    about = await _named(member, staged.action_id, f"{staged.title}\n{staged.summary}")
    lines = [f"**{staged.title}**", *about, staged.summary]
    if staged.cost:
        lines.append(say("cost", cost=staged.cost))
    if staged.reversal:
        lines.append(staged.reversal)
    change = whatsapp_layout.to_whatsapp("\n".join(lines))
    if staged.tier == "immediate":
        body = await chat.ask_about(change, question="ask", blank={})
        await chat.ask(
            body,
            [
                (f"yes:{staged.action_id}", say("yes_button")),
                (f"no:{staged.action_id}", say("no_button")),
            ],
        )
        return
    body = await chat.ask_about(change, question="ask_link", blank={})
    await chat.link(body, say("open_button"), whatsapp_layout.approvals_link(member.slug))


# --- the jobs ----------------------------------------------------------------------------


async def _look_again(queue: str) -> None:
    await enqueue(
        JOB_NAME,
        {"queue": queue},
        job_id=f"pip-wa-again:{queue}:{int(time.time()) // LOOK_AGAIN_S}",
        _defer_by=LOOK_AGAIN_S,
    )


async def answer_pip_whatsapp(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Answer one person's waiting messages, oldest first."""
    del ctx
    queue = str(payload["queue"])
    if not whatsapp_links.is_on():
        return "off"
    redis, token = get_redis(), secrets.token_hex(16)
    lease = f"whyb:pip-wa:lease:{queue}"
    if not await redis.set(lease, token, nx=True, ex=LEASE_S):
        # Another job is on this queue and will reach the message; look again in case it dies.
        await _look_again(queue)
        return "busy"
    until, handled = time.monotonic() + ROOM_S, 0
    try:
        while (waiting := await next_message(queue)) is not None:
            if handled and time.monotonic() > until:
                await _look_again(queue)
                break
            place, message = waiting
            await redis.expire(lease, LEASE_S)
            if message is not None:
                await _one(message, queue)
            await done(queue, place)
            handled += 1
    finally:
        await release_lease(redis, lease, token)
    return f"answered {handled}"


async def _one(message: OwnMessage, queue: str) -> None:
    """One message, whatever happens. A failure is told to the person once and the next message is
    still answered."""
    try:
        if not await whatsapp_links.within(f"whyb:pip-wa:tries:{message.ref}", MAX_TRIES, 86_400):
            log.warning("pip_whatsapp_message_given_up")
            return
        outcome = await _handle(message, queue)
    except Exception as exc:
        log.warning("pip_whatsapp_message_failed", extra={"error": type(exc).__name__})
        alert(
            "WORKER_TERMINAL",
            "pip_whatsapp_message_failed",
            detail=f"A message to Pip on WhatsApp was not answered ({type(exc).__name__}).",
        )
        await Chat(message.address).say_once(
            f"failed:{queue}", say("cannot_answer", link=CONSOLE_BASE), seconds=600
        )
        return
    log.info("pip_whatsapp_message", extra={"kind": message.kind, "outcome": outcome})


async def tell_pip_whatsapp_outcome(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """A change asked for on WhatsApp was approved in the dashboard: say there what it did.
    Queued in the approval's own transaction (`whatsapp_links.queue_outcome`)."""
    del ctx
    if not whatsapp_links.is_on():
        return "off"
    tenant_id, action_id = UUID(str(payload["tenant_id"])), UUID(str(payload["action_id"]))
    async with tenant_session(tenant_id) as session:
        row = await action_log.read_for_update(session, realm="client", action_id=action_id)
        if row is None or row.actor_id is None or row.source != "whatsapp":
            return "not_ours"
        link = await whatsapp_links.link_of(session, user_id=row.actor_id)
        if link is None or not link.can_be_told(datetime.now(UTC)):
            return "not_told"
        if row.status == "done":
            words = say("approved", result=row.summary or "")
        elif row.status == "refused":
            words = say("approved_not_done", result=row.refusal_reason or "")
        else:
            return "not_decided"
        await whatsapp_links.keep_exchange(session, link, asked="", answered=words)
    await Chat({"to": link.phone_e164.lstrip("+")}).say(whatsapp_layout.to_whatsapp(words))
    return "told"


async def sweep_pip_whatsapp(ctx: dict[str, Any]) -> str:
    """Hourly: forget what was said more than a day ago, and end the links that are over though
    nobody wrote. Every message asks the same of its own link, so this is for the silent ones."""
    del ctx
    async with admin_session() as session:
        found = await session.execute(text("SELECT scanned_tenant_id FROM pip_whatsapp_scan()"))
        tenants = [UUID(str(row[0])) for row in found.all()]
    forgotten = ended = 0
    async for tenant_id in resumed_walk("pip_whatsapp", tenants, WalkBudget()):
        try:
            async with tenant_session(tenant_id) as session:
                forgotten += await whatsapp_links.forget_old(session)
                for link in await whatsapp_links.all_links(session):
                    gone = await acting_member_role(session, link.user_id) is None
                    if gone or link.expires_at <= datetime.now(UTC):
                        await whatsapp_links.end_link(
                            session, link, "member_gone" if gone else "expired"
                        )
                        ended += 1
        except Exception as exc:
            # One account's failure leaves the rest to be swept; the next hour tries it again.
            log.warning("pip_whatsapp_sweep_failed", extra={"error": type(exc).__name__})
    return f"forgot {forgotten} turn(s), ended {ended} link(s)"


__all__ = [
    "JOB_NAME",
    "SWEEP_MINUTE",
    "answer_pip_whatsapp",
    "sweep_pip_whatsapp",
    "tell_pip_whatsapp_outcome",
    "voice_seconds",
]
