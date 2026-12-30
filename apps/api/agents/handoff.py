"""THE HUNT LIST: who takes a call the agent hands over, and who is on duty right now.

D-533. The founder's question was "if the call is to be forwarded to a real human then how
is it handled, and to which number?" — with four decisions: one ordered hunt list rather
than departments, a spoken whisper to the human before bridging, try the next number then
fall back to a call-back, and never transfer outside business hours.

**WHICH OF THOSE FOUR EACH ENGINE CAN KEEP.** The evidence is in
`whyb_shared.engine.HandoffSpec` and `docs/evidence/handoff-warm-transfer.md`; the summary a
reader of THIS file needs:

* **Nobody is spoken to before the caller is joined, on any engine.** Whoever picks up has the
  caller at once, with no words first and no key to press (founder, D-1380: "just picking up the
  call is enough"). What the call is about reaches them on WhatsApp while their phone rings
  (`handoff_messages`).
* **Failover down the list during the call is our own loop's alone, on Plivo.** There
  `ordinary_takers` is rung one after another without the caller going back to the agent between
  them, and `urgent_takers` all at once. On Exotel, and on Bolna, one person is rung. Bolna
  latches after the first handover and answers every later attempt with "Call transfer already
  in progress"
  (VERIFIED-OSS: `bolna-ai/bolna@cd2e192`, `bolna/agent_manager/task_manager.py:3116-3126`,
  read 4 Sep 2026), so publishing one tool per member would produce an agent that silently
  tries exactly one of them. On our own loop a caller nobody picked up for comes back to the
  agent, which may put them through again (`hand_over_tries`).

**SO ON BOLNA THE HUNT LIST IS RESOLVED BEFORE THE CALL RATHER THAN DURING IT**, and that is the
one honest reading of "tried in turn" that engine supports: `on_duty` walks the roster in
order and returns the FIRST member who is active and within their hours, that number is
published as the agent's single handoff destination, and a handover that reaches nobody
becomes a call-back in the queue that already exists (`callbacks/service.py`). The order is
still the product — position 0 is who normally answers — it is just honoured by choosing
rather than by ringing.

**DECISION 4 IS ENFORCED BY ABSENCE, WHICH IS THE ONLY PLACE IT CAN BE ENFORCED.** The
destination is fixed when the agent is published and no instruction reaches a running call,
so "do not transfer after 9pm" written into a prompt is a request to a model. Outside every
member's hours `on_duty` returns a verdict with no member, `publish_agent` sends
`handoff=None`, the adapter emits no transfer tool at all, and the model has nothing to
fire. Nobody's personal mobile can ring at 11pm because the agent does not know the number.

**UNKNOWN HOURS MEAN NOBODY IS ON DUTY, and that is deliberate.** `is_after_hours` is
tri-valued and its third answer is "we do not know" — an agent with no `business_hours`
recorded, or a day nobody filled in. FLOWS §3's default for the AGENT is 24/7, and this
takes the opposite default for the same reason it takes any default at all: the thing at
stake is not whether an AI answers the phone at 3am, it is whether a named person's private
mobile rings. The client is told exactly this, with the fix ("record your opening hours"),
rather than being left with a feature that is quietly off.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import spoken_lines
from whyb_shared.engine import E164, HandoffSpec
from whyb_shared.languages import get_language

from apps.api.agents.business_hours import is_after_hours
from apps.api.agents.live_apply import queue_live_apply
from apps.api.agents.models import is_published
from apps.api.agents.transfer_providers import PLATFORM_CANNOT_TRANSFER, transfer_blocked_reason
from apps.api.core.edit_digest import assert_not_changed
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.ownership import assert_visible
from apps.api.db.result import rowcount_of
from apps.api.engine import get_engine
from apps.api.forwarding.service import assert_not_forwarded
from apps.workers.redaction import redact

#: What the live apply a saved list queues is recorded as.
LIVE_APPLY_REASON: Final = "hand_over"

#: How many people one agent may hand a call to. A BOUNDED LIST for the reason every
#: bounded list in this repo exists: the roster is rewritten wholesale on every edit, it is
#: read on every publish, and a client pasting a contact export must be refused at the
#: boundary rather than turning one publish into a thousand-row scan. Ten is the business
#: profile's limit on contacts (`tenancy/business_profile.MAX_CONTACTS`),
#: kept identical so the two screens cannot disagree about what a roster is.
MAX_HANDOFF_MEMBERS: Final = 10

#: What counts as urgent for a business is said to the model on every call, so the list is bounded:
#: how many signs, and how long one may be.
MAX_URGENT_SIGNS: Final = 12
MAX_URGENT_SIGN_CHARS: Final = 120

#: What the agent must tell a caller when our hand-over action places no leg. One producer:
#: this sentence is the difference between an honest refusal and a caller left on hold, and
#: a second copy is a second chance to soften it into a promise. It forbids "transferring
#: you now" and "please hold" because both are true only of a leg that was placed. A call back is
#: offered only by an agent that holds the tool: an account that can ring nobody back
#: (`compliance/call_backs`) is published without it.
HANDOFF_DEGRADED_SAY: Final = (
    "You CANNOT put this caller through to a person on this line, and you must not say you "
    "are transferring them or ask them to hold. Tell them plainly that you are not able to "
    "connect them right now, apologise, and offer to take a message or, only if you have a "
    "call-back tool, to have somebody call them back; use that tool if they agree."
)

#: What the agent is told when nobody picked up and the caller is back with it. Its own words,
#: in the caller's language, and nothing already said is said again: the notices of an opening
#: belong to the start of a call and this is the middle of one.
HANDOFF_CAME_BACK_SAY: Final = (
    "You put this caller through and nobody picked up. They are back on the line with you now "
    "and have heard nothing but ringing. In one short sentence of your own, say that nobody is "
    "free to take the call right now. Then ask whether they would like to leave a message or, "
    "only if you have a call-back tool, to be called back; use that tool if they agree. Never "
    "offer a call back without the tool. Do not greet them again, do not "
    "introduce yourself again and do not repeat what was said before. Then carry on with the call."
)


def urgent_came_back_say(help_number: str) -> str:
    """What the agent is told when nobody took an urgent caller and they are back with it. The team
    has been told to ring them (`handoff_messages.tell_missed`), so no call back by the agent is
    offered: a robot ringing back is no help to them."""
    return (
        "You connected this caller as urgent, the business's phones were rung, and nobody took "
        "the call. They are back on the line with you now and have heard nothing but ringing. In "
        "your own words, short and calm, in the language of the call: say that nobody picked up; "
        f"tell them to ring {help_number} now if anybody may be in danger; and say that the team "
        "is being told right now to ring them back. Do not offer or book a call "
        "back from you. Do not say how serious it is and give no advice about it. Do not greet "
        "them again, do not introduce yourself again and do not repeat what was said before. Then "
        "stay with them and carry on with the call."
    )


def urgent_unavailable_say(help_number: str, *, team_told: bool) -> str:
    """What the agent is told when no phone could be rung for an urgent caller."""
    told = (
        "Say that the team is being told right now to ring them back. Do not offer or book a call "
        "back from you."
        if team_told
        else "Ask what they would like the team to know, and say that you will pass it on."
    )
    return (
        "You could NOT connect this caller to a person just now, and you must not say you are "
        "connecting them or ask them to hold. In your own words, short and calm: say so; tell them "
        f"to ring {help_number} now if anybody may be in danger. {told} Do not say how serious it "
        "is and give no advice about it."
    )


#: What a client is told when a handover number is outside India, beside the field.
HANDOFF_NUMBER_NOT_INDIA: Final = (
    "WHYB Voice can only put callers through to Indian numbers. Enter this person's mobile "
    "number starting with +91."
)

#: What a client is told when a number they would pass callers to is a 140-series one.
HANDOFF_NUMBER_PROMOTIONAL: Final = (
    "Calls cannot be passed to a 140-series number, which is kept for promotional calls. "
    "Enter this person's own mobile or landline number."
)


def india_handoff_number(value: str) -> str:
    """Pydantic after-validator for every number callers may be passed or forwarded to.

    The India-only freeze (`compliance.service.INDIA_E164_PREFIX`) is refused when the
    number is registered, so the roster never holds a number the platform will not ring
    and the client is told while they are looking at the form rather than by a caller who
    was never put through. The business profile's contacts
    (`tenancy/business_profile.BusinessContactIn`), the one place a roster number is typed,
    and the healer's forwarding phone (`healer/routes.FallbackPhoneIn`) validate through
    this function.

    A 140-series number (`agents.models.series_for_e164`) is refused too: promotional
    calling is dropped (founder decision, 18 Oct 2026), so no caller is handed to one.

    Imported inside the function because `compliance.service` imports `agents.service`,
    which imports this module.
    """
    from apps.api.agents.models import series_for_e164
    from apps.api.compliance.service import INDIA_E164_PREFIX

    if not value.startswith(INDIA_E164_PREFIX):
        raise ValueError(HANDOFF_NUMBER_NOT_INDIA)
    if series_for_e164(value) == "140":
        raise ValueError(HANDOFF_NUMBER_PROMOTIONAL)
    return value


#: The longest a handover `reason` or `summary` may be after redaction. Both are written
#: by a language model with no length contract and land in a column a client reads, so an
#: unbounded model output would be an unbounded row (`callbacks.MAX_NOTE`'s reason).
MAX_BRIEF_CHARS: Final = 600


def redacted_brief(raw: object) -> str | None:
    """The model's words about a live conversation, redacted and bounded, or None.

    The one producer of `handoff_attempts.reason` / `summary`, written by the engine's
    hand-over job (`workers/handoff`). The prose can carry anything the caller said out
    loud (a card number, an Aadhaar, a second phone number), and SEC-COMP §4's
    `text_redacted` rule applies to the column exactly as to a transcript.
    """
    if not isinstance(raw, str):
        return None
    cleaned = redact(raw.strip()).text.strip()
    return cleaned[:MAX_BRIEF_CHARS] or None


#: WHEN the agent should hand over, when the client has written nothing of their own.
#:
#: The LLM reads this to decide, so it names the caller's own words rather than a category
#: — the vendor's guidance is that a vague description is an unreliable trigger
#: (VERIFIED-VENDOR-DOCS: `bolna-findings/mirror/pages/tool-calling/transfer-calls.md`,
#: "Be Specific"). It deliberately does NOT say "transfer if you cannot answer": that turns
#: every gap in the knowledge base into somebody's phone ringing.
HANDOFF_TRIGGER_DEFAULT: Final = (
    "Hand the call to a person when the caller asks to speak to a human, a manager or the "
    "owner, when they are upset or say they have already tried to resolve this, or when "
    "they raise something about money, a complaint or safety that you have not been given "
    "an answer for. Do not hand over merely because you do not know something."
)

#: The language every template table here falls back to. English rather than Telugu for
#: `compliance/disclosure.DEFAULT_LANGUAGE`'s stated reason: a template rendered in a
#: language the business does not speak is worse than one in the lingua franca.
#:
#: ⚠ **IT IS NO LONGER A HAND-TYPED TAG, AND THE REASON IT WAS ONE STILL HOLDS FOR THE
#: MODULE IT NAMED.** This used to re-spell `disclosure.DEFAULT_LANGUAGE` because importing
#: `compliance/disclosure` from here closes a real cycle (`agents/service` → this →
#: `compliance/disclosure` → `compliance/optout` → `compliance/service` → `agents/service`)
#: that `import apps.api.main` refuses outright. That argument was about THAT module, not
#: about the string: `whyb_shared` imports no app code at all (the first import-linter
#: contract), so taking the tag from the declaration closes nothing. The two constants now
#: agree because they read one row, not because two comments say they should.
_FALLBACK_LANGUAGE: Final = get_language("english_india").bcp47


#: WHAT THE CALLER HEARS while the handover is placed, per language: the founder's lines
#: (`whyb_shared/spoken_lines.json`, entry `handover`), never typed here (G4-1).
#:
#: Composed by the platform rather than typed by a client, for `compliance/disclosure.py`'s
#: reason: this sentence is spoken on every escalated call and the wording is a product
#: decision, not a per-agent field. It promises only what every engine can keep — that
#: somebody is being rung — and never "they know why you are calling", which only the warm
#: hand-over keeps.
def handover_lines() -> dict[str, str]:
    """Read where it is said: the founder writes over it on Ops > How agents speak."""
    return spoken_lines.lines("handover")


#: Why nobody is on duty. Each value is a sentence a CLIENT is shown and an operator
#: metric label, so the set is closed and each member has an authored remediation below.
_UNAVAILABLE_REASONS: Final[dict[str, str]] = {
    "disabled": "Transfer to a person is off for this agent. Turn it on to use it.",
    "no_members": "Nobody is chosen to take calls. Add someone from your team.",
    "none_active": (
        "Everyone on the list is switched off. Switch someone back on, or callers get a call-back."
    ),
    "hours_unknown": (
        "Add your opening hours so we know when to ring your team. Until then, nobody is rung."
    ),
    "outside_hours": "Nobody is available right now, so callers get a call-back.",
    PLATFORM_CANNOT_TRANSFER: (
        "Transfers are not available yet. Callers who ask for a person are told so and "
        "get a call-back. Nothing to change here."
    ),
}


@dataclass(frozen=True)
class RosterMember:
    """One row of the roster, as every reader here uses it."""

    id: UUID
    position: int
    label: str
    #: PII (hard rule 6). Nothing in this module logs it.
    phone_e164: E164
    hours: dict[str, Any] | None
    active: bool
    note: str | None
    #: The business contact this rung is (D-695). Defaulted for rows built in tests.
    contact_id: UUID | None = None
    #: Rung in their turn for a caller who asks for a person, and with the others for an urgent one.
    takes_calls: bool = True
    takes_urgent: bool = False


@dataclass(frozen=True)
class OnDuty:
    """WHO would take a call handed over at this instant, and if nobody, why not.

    A VERDICT RATHER THAN AN `Optional[RosterMember]`, and the reason is the screen. "No
    handover destination" has five distinct causes and four of them are things the client
    can fix in under a minute; returning None would collapse them into one silence and
    leave a client with a feature that does not work and no sentence explaining it. It is
    the shape `DispatchDecision` already uses for the same problem on the dial path.
    """

    member: RosterMember | None
    #: `None` when a member was found; otherwise a key of `_UNAVAILABLE_REASONS`.
    reason: str | None

    @property
    def remediation(self) -> str | None:
        """What the client should do about it, in one sentence they can act on."""
        return None if self.reason is None else _UNAVAILABLE_REASONS[self.reason]


_ROSTER_SQL = (
    "SELECT id, position, label, phone_e164, hours, active, note, contact_id, "
    "takes_calls, takes_urgent "
    "FROM agent_handoff_members WHERE agent_id = :aid ORDER BY position"
)


async def roster(session: AsyncSession, *, agent_id: UUID) -> list[RosterMember]:
    """This agent's roster, in order. RLS scopes it — a wrong id is zero rows.

    No `WHERE tenant_id` and that is not an omission: the policy matches on `tenant_id`
    and a second, weaker expression of the same isolation is what `agents/assist_leg.py`
    argues against at length.
    """
    rows = (await session.execute(text(_ROSTER_SQL), {"aid": agent_id})).all()
    return [
        RosterMember(
            id=row[0],
            position=row[1],
            label=row[2],
            phone_e164=row[3],
            hours=row[4],
            active=row[5],
            note=row[6],
            contact_id=row[7],
            takes_calls=row[8],
            takes_urgent=row[9],
        )
        for row in rows
    ]


def resolve_on_duty(
    members: list[RosterMember],
    *,
    enabled: bool,
    agent_hours: dict[str, Any] | None,
    at: datetime,
) -> OnDuty:
    """The first member who can be rung at `at`, or the reason nobody can.

    PURE, and taking the roster as a value rather than a session, so the rule is testable
    against a clock instead of against a database and so the publish path and the client's
    screen cannot reach two different answers from the same rows.

    A member with their OWN `hours` is judged on those; one with none inherits the agent's.
    Inheriting is what a three-person shop wants — the roster is "who is around when we are
    open" — and per-member hours are what a rota needs.

    ORDERED, ALWAYS, AND THE ORDER IS THE ONLY FAILOVER THIS ENGINE ALLOWS. Position 0 is
    who normally answers; a later position is reached because the earlier ones are off
    duty or switched off, never because an earlier one did not pick up (see the module
    docstring).
    """
    if not enabled:
        return OnDuty(member=None, reason="disabled")
    # Somebody listed for urgent callers alone is not rung for anybody else.
    members = [m for m in members if m.takes_calls]
    if not members:
        return OnDuty(member=None, reason="no_members")
    active = [m for m in members if m.active]
    if not active:
        return OnDuty(member=None, reason="none_active")
    # `unknown` is tracked separately from `outside` so the client is told which of the two
    # they are in: one is fixed by recording opening hours, the other by waiting until
    # morning, and a single "nobody is available" sentence would send half of them looking
    # in the wrong place.
    saw_unknown = False
    for member in active:
        verdict = is_after_hours(member.hours if member.hours else agent_hours, at)
        if verdict is False:
            return OnDuty(member=member, reason=None)
        if verdict is None:
            saw_unknown = True
    return OnDuty(member=None, reason="hours_unknown" if saw_unknown else "outside_hours")


async def on_duty(
    session: AsyncSession,
    *,
    agent_id: UUID,
    enabled: bool,
    agent_hours: dict[str, Any] | None,
    at: datetime | None = None,
) -> OnDuty:
    """`resolve_on_duty` over this agent's stored roster. THE one entry point for a publish: the one
    person an engine whose destination is fixed at publish is given.

    `at` defaults to now in UTC — aware, because `is_after_hours` refuses a naive instant
    rather than guessing between two timezones 5h30m apart.
    """
    from apps.api.tenancy.closed_days import closed_on, hours_in_force

    members = await roster(session, agent_id=agent_id)
    moment = at or datetime.now(UTC)
    # A holiday the callers are told about is a day nobody is at the desk.
    hours = hours_in_force(agent_hours, await closed_on(session), at=moment) if enabled else None
    return resolve_on_duty(members, enabled=enabled, agent_hours=hours, at=moment)


def _each_phone_once(members: Sequence[RosterMember]) -> list[RosterMember]:
    """Two people listed on one phone are one phone: rung twice it would find itself busy."""
    first: dict[str, RosterMember] = {}
    for member in members:
        first.setdefault(member.phone_e164, member)
    return list(first.values())


async def ordinary_takers(
    session: AsyncSession,
    *,
    agent_id: UUID,
    enabled: bool,
    agent_hours: dict[str, Any] | None,
    at: datetime | None = None,
) -> list[RosterMember]:
    """Everybody who can be rung now for a caller who asks for a person, in the owner's order: the
    first of them is `on_duty`'s."""
    from apps.api.tenancy.closed_days import closed_on, hours_in_force

    if not enabled:
        return []
    moment = at or datetime.now(UTC)
    hours = hours_in_force(agent_hours, await closed_on(session), at=moment)
    return _each_phone_once(
        [
            m
            for m in await roster(session, agent_id=agent_id)
            if m.active and m.takes_calls and is_after_hours(m.hours or hours, moment) is False
        ]
    )


_URGENT_SQL = (
    "SELECT a.urgent_enabled, a.urgent_hours, bp.hours FROM agents a "
    "LEFT JOIN business_profiles bp ON bp.tenant_id = a.tenant_id WHERE a.id = :aid"
)


async def urgent_takers(
    session: AsyncSession, *, agent_id: UUID, tenant_id: UUID, at: datetime | None = None
) -> list[RosterMember]:
    """Everybody to ring at once now for an urgent caller (D-1380). Day and night when the owner
    said so, whatever the opening hours, a person's own hours or a holiday say; else while the
    business is open, and as for `on_duty` hours nobody recorded are not open."""
    # Imported here: `urgent_calls` reads this module.
    from apps.api.agents.urgent_calls import urgent_open_to
    from apps.api.tenancy.closed_days import closed_on, hours_in_force

    if not urgent_open_to(tenant_id):
        return []
    row = (await session.execute(text(_URGENT_SQL), {"aid": agent_id})).first()
    if row is None or not row[0]:
        return []
    if row[1] != "always":
        moment = at or datetime.now(UTC)
        hours = hours_in_force(row[2], await closed_on(session), at=moment)
        if is_after_hours(hours, moment) is not False:
            return []
    return _each_phone_once(
        [m for m in await roster(session, agent_id=agent_id) if m.active and m.takes_urgent]
    )


def shift_changed(
    members: list[RosterMember],
    *,
    enabled: bool,
    agent_hours: dict[str, Any] | None,
    at: datetime,
    within: timedelta,
) -> bool:
    """Did who takes the calls change by the clock alone in the `within` before `at`? Asked
    minute by minute, the smallest step opening hours are written in."""
    now = resolve_on_duty(members, enabled=enabled, agent_hours=agent_hours, at=at).member
    return any(
        resolve_on_duty(
            members, enabled=enabled, agent_hours=agent_hours, at=at - timedelta(minutes=back)
        ).member
        != now
        for back in range(1, int(within.total_seconds() // 60) + 1)
    )


async def spec_for(
    session: AsyncSession, agent: dict[str, Any], *, at: datetime | None = None
) -> tuple[HandoffSpec | None, OnDuty]:
    """THE one resolver every publish path uses: `(what to publish, why)`.

    Returns the verdict alongside the spec deliberately. Three callers need this — the
    publish, the experiment-arm publish, and the drift comparison — and each of them
    would otherwise re-derive "so who is on duty" from the spec, which cannot answer it:
    `None` means five different things and only the verdict tells them apart.

    **THE DRIFT PATH IS WHY THIS IS SHARED RATHER THAN INLINED IN `publish_agent`.** The
    half-hourly sweep compares what the engine holds against what a publish RIGHT NOW
    would send; if it built the destination any other way, a sweep run at 9pm would score
    an agent published at 3pm as drifted for the entirely correct reason that the roster
    has gone off duty. It is the same rule at both ends or it is a false alarm generator.

    `agent` is an `agents/service.AgentRow`, spelled loosely here for the reason
    `business_hours.py` duplicates `DAYS`: this module is on the read side of the publish
    and importing `agents/service` would close an import cycle through the opt-out chain
    (`assist_leg.py` documents the same loop).
    """
    # THE PLATFORM IS ASKED BEFORE THE ROSTER, and it decides on its own.
    #
    # An engine that cannot hand a caller over in-call has no destination to be given, and
    # publishing one would put a number on a platform that cannot dial it. It is answered as
    # a VERDICT
    # with its own reason rather than by refusing the publish: see
    # `transfer_providers.transfer_blocked_reason` for why the refusal moved.
    blocked = transfer_blocked_reason(get_engine())
    if blocked is not None:
        return None, OnDuty(member=None, reason=blocked)
    duty = await on_duty(
        session,
        agent_id=agent["id"],
        enabled=bool(agent["handoff_enabled"]),
        agent_hours=agent["business_hours"],
        at=at,
    )
    spec = handoff_spec(
        duty,
        trigger=agent["handoff_trigger"],
        language=str(agent["language_primary"]),
    )
    return spec, duty


def spoken_line_for(language: str) -> str:
    """What the caller hears while the handover is placed, in `language`.

    ONE PRODUCER, so the sentence the client's screen SHOWS and the sentence the engine
    SPEAKS cannot come to differ — `compose_opening_line` is the same discipline about the
    same class of string.

    A language with no line in its own letters gets the English line: the line only says a
    person is being rung, so English is safe, while a Telugu sentence in Latin letters is read
    by the voice as English anyway, and wrongly (D-745).
    """
    said = handover_lines()
    line = said.get(language)
    if line and spoken_lines.in_own_script(line, language):
        return line
    return said[_FALLBACK_LANGUAGE]


def handoff_spec(duty: OnDuty, *, trigger: str | None, language: str) -> HandoffSpec | None:
    """The publish-time value, or None when nobody is on duty.

    None is the whole of decision 4's enforcement: the adapter emits no transfer tool for
    it, so the model has no tool to fire (see the module docstring). Every caller passes
    this straight into `AgentConfig.handoff`; nothing else constructs a `HandoffSpec`.
    """
    if duty.member is None:
        return None
    return HandoffSpec(
        destination_e164=duty.member.phone_e164,
        trigger=(trigger or "").strip() or HANDOFF_TRIGGER_DEFAULT,
        spoken_line=spoken_line_for(language),
    )


@dataclass(frozen=True, slots=True)
class HandoffMemberWrite:
    """One rung of a roster write: a business contact and whether and when this agent may
    put a caller through to them. `hours` is the stored JSON shape (`{day: {opens, closes}
    | None}`), or None for "whenever the business is open"."""

    contact_id: UUID
    active: bool = True
    hours: dict[str, Any] | None = None
    note: str | None = None
    #: None keeps what is stored for this person, so a writer that knows nothing of urgent calls
    #: takes nobody off them.
    takes_calls: bool | None = None
    takes_urgent: bool | None = None


def _with_calls_kept(member: HandoffMemberWrite, held: RosterMember | None) -> HandoffMemberWrite:
    calls, urgent = (held.takes_calls, held.takes_urgent) if held else (True, False)
    return replace(
        member,
        takes_calls=calls if member.takes_calls is None else member.takes_calls,
        takes_urgent=urgent if member.takes_urgent is None else member.takes_urgent,
    )


@dataclass(frozen=True, slots=True)
class UrgentChoice:
    """The owner's choices for urgent callers (D-1380), as stored and as saved."""

    enabled: bool = False
    #: `always`, day and night, or `open`, in opening hours.
    hours: str = "always"
    #: `(text, by)`, `by` being `ai` or `owner`. None while the AI has not written them.
    signs: tuple[tuple[str, str], ...] | None = None
    #: None is the platform's own number.
    help_number: str | None = None


def urgent_signs_of(stored: object) -> tuple[tuple[str, str], ...] | None:
    """`agents.urgent_signs` with who wrote each, or None while nobody has written any."""
    if not isinstance(stored, list):
        return None
    return tuple(
        (str(sign["text"]), "ai" if sign.get("by") == "ai" else "owner")
        for sign in stored
        if isinstance(sign, dict) and sign.get("text")
    )


def urgent_suggested(urgent: UrgentChoice, members: Sequence[RosterMember]) -> bool:
    """The AI found something urgent for this business and nobody is chosen to be rung for it."""
    return any(by == "ai" for _, by in urgent.signs or ()) and not any(
        m.takes_urgent for m in members
    )


def _signs_to_store(
    wanted: tuple[tuple[str, str], ...] | None, held: tuple[tuple[str, str], ...] | None
) -> tuple[tuple[str, str], ...] | None:
    """The owner's list: trimmed, each sign once. Only a sign that still reads as the AI wrote it
    stays the AI's; one that was edited is the owner's, whatever the request says. None keeps
    what is stored."""
    if wanted is None:
        return held
    by_ai = {text for text, by in held or () if by == "ai"}
    kept: dict[str, tuple[str, str]] = {}
    for raw, by in wanted:
        words = " ".join(raw.split())
        if words:
            kept.setdefault(
                words.casefold(), (words, "ai" if by == "ai" and words in by_ai else "owner")
            )
    return tuple(kept.values())


#: One agent's stored choices, in the order `_choices` reads them.
_CHOICES: Final = (
    "handoff_enabled, handoff_trigger, urgent_enabled, urgent_hours, urgent_signs, "
    "urgent_help_number, handoff_whatsapp"
)


@dataclass(frozen=True, slots=True)
class HandoffChoices:
    """Everything a save of the hand-over list replaces, but the list itself."""

    enabled: bool
    trigger: str | None
    urgent: UrgentChoice
    #: Tell the people rung, on WhatsApp, who is calling and why.
    whatsapp: bool


def _choices(row: Sequence[Any]) -> HandoffChoices:
    return HandoffChoices(
        enabled=bool(row[0]),
        trigger=row[1],
        urgent=UrgentChoice(
            enabled=bool(row[2]),
            hours=str(row[3]),
            signs=urgent_signs_of(row[4]),
            help_number=row[5],
        ),
        whatsapp=bool(row[6]),
    )


async def stored_choices(session: AsyncSession, *, agent_id: UUID) -> HandoffChoices:
    """What the owner chose for this agent. One RLS hides, or deleted, is not found."""
    row = (
        await session.execute(
            text(f"SELECT {_CHOICES} FROM agents WHERE id = :aid AND deleted_at IS NULL"),
            {"aid": agent_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Agent")
    return _choices(row)


def config_of(
    choices: HandoffChoices, members: Sequence[RosterMember | HandoffMemberWrite]
) -> dict[str, Any]:
    """What a save of the hand-over list replaces, as its digest reads it. Not the names and
    numbers, which are the business profile's: renaming a contact changes no list."""
    urgent = choices.urgent
    return {
        "enabled": choices.enabled,
        "trigger": (choices.trigger or "").strip() or None,
        "urgent": {
            "enabled": urgent.enabled,
            "hours": urgent.hours,
            "signs": None if urgent.signs is None else [list(sign) for sign in urgent.signs],
            "help_number": urgent.help_number,
        },
        "whatsapp": choices.whatsapp,
        "members": [
            {
                "contact_id": None if m.contact_id is None else str(m.contact_id),
                "active": m.active,
                "hours": m.hours or None,
                "note": m.note or None,
                "takes_calls": m.takes_calls,
                "takes_urgent": m.takes_urgent,
            }
            for m in members
        ],
    }


async def replace_handoff(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    enabled: bool,
    trigger: str | None,
    members: list[HandoffMemberWrite],
    urgent: UrgentChoice | None = None,
    whatsapp: bool | None = None,
    expected_digest: str | None = None,
) -> None:
    """Replace one agent's whole handover configuration, in the order given, and queue the
    agent's live apply: the write behind `PUT /v1/agents/{id}/handoff` and Pip's
    `agent_handover_set`.

    A PERSON WHO STAYS ON THE LIST KEEPS THEIR ROW, keyed on the contact: a handover attempt
    names who was rung by member id (`handoff_attempts.member_id`, `SET NULL`), so writing the
    list afresh would take the name off every past handover each time it is saved. People
    taken off go first and the rest are moved clear of the positions about to be written, or a
    swap would meet the unique position index halfway through.

    `urgent`, `whatsapp` and a member's `takes_calls` and `takes_urgent` left None stay as they
    are stored.

    Refused rather than normalised: the same contact twice (the second rung could never be
    tried), handovers switched on with nobody to ring, urgent calls likewise, and a list that
    changed since the editor read it (`expected_digest`, of `config_of`). The numbers are never
    logged.
    """
    # Imported here: `kb.service` and `urgent_calls` reach the agents' modules.
    from apps.api.agents.urgent_calls import queue_judgement, urgent_open_to
    from apps.api.kb.service import lock_tenant_knowledge

    await assert_visible(session, "agent", agent_id)
    # A save of the business's details holds this while it writes or removes the people listed
    # here. It is taken before the agent, as everywhere (`lock_tenant_knowledge`).
    await lock_tenant_knowledge(session, tenant_id=tenant_id)
    # Two saves at once (a double click, two tabs) would each delete only the rows they can
    # see and then collide on the position and contact unique indexes as a 500. Taking the
    # agent row first runs them one after the other.
    held = (
        await session.execute(
            text(
                f"SELECT {_CHOICES} FROM agents "
                "WHERE id = :aid AND deleted_at IS NULL FOR NO KEY UPDATE"
            ),
            {"aid": agent_id},
        )
    ).first()
    if held is None:
        raise ProblemError.not_found("Agent")
    before = _choices(held)
    listed = await roster(session, agent_id=agent_id)
    on_list = {m.contact_id: m for m in listed}
    members = [_with_calls_kept(m, on_list.get(m.contact_id)) for m in members]
    after = HandoffChoices(
        enabled=enabled,
        trigger=trigger,
        urgent=before.urgent
        if urgent is None
        else replace(urgent, signs=_signs_to_store(urgent.signs, before.urgent.signs)),
        whatsapp=before.whatsapp if whatsapp is None else whatsapp,
    )
    assert_not_changed(
        config_of(before, listed),
        config_of(after, members),
        expected_digest,
        code="handoff_changed_elsewhere",
        detail="Someone else changed who takes these calls while you were editing.",
    )
    chosen = [m.contact_id for m in members]
    if len(set(chosen)) != len(chosen):
        raise ProblemError.business_rule(
            "handoff_duplicate_contact",
            "The same person appears more than once on this handover list.",
            remediation="List each person once. A second listing would never be tried.",
        )
    if enabled and not any(m.takes_calls for m in members):
        raise ProblemError.business_rule(
            "handoff_no_members",
            "Handing calls to a person is switched on, but nobody is on the list.",
            remediation=(
                "Add at least one person who can take a call, or switch handovers off — "
                "callers asking for a person are offered a call-back instead."
            ),
        )
    if after.urgent.enabled and not any(m.takes_urgent for m in members):
        raise ProblemError.business_rule(
            "handoff_urgent_nobody",
            "Urgent calls are switched on, but nobody is chosen to be rung.",
            remediation="Choose who we ring for urgent calls, or switch urgent calls off.",
        )
    # A person whose phone forwards to the WHYB Voice number would hand the caller straight
    # back to the agent (D-746).
    if chosen:
        phones = (
            await session.execute(
                text("SELECT phone_e164 FROM business_contacts WHERE id = ANY(:ids)"),
                {"ids": chosen},
            )
        ).scalars()
        await assert_not_forwarded(session, [str(phone) for phone in phones])
    await session.execute(
        text(
            "DELETE FROM agent_handoff_members WHERE agent_id = :aid "
            "AND NOT (contact_id = ANY(CAST(:chosen AS uuid[])))"
        ),
        {"aid": agent_id, "chosen": [str(contact_id) for contact_id in chosen]},
    )
    await session.execute(
        text("UPDATE agent_handoff_members SET position = position + :clear WHERE agent_id = :aid"),
        {"aid": agent_id, "clear": MAX_HANDOFF_MEMBERS},
    )
    for position, member in enumerate(members):
        # The name and number are copied from the contact: an id that is not one of THIS
        # client's contacts inserts nothing, under RLS, and is refused.
        inserted = await session.execute(
            text(
                "INSERT INTO agent_handoff_members (id, tenant_id, agent_id, contact_id, "
                "position, label, phone_e164, hours, active, note, takes_calls, takes_urgent) "
                "SELECT :id, c.tenant_id, :aid, c.id, :pos, c.label, c.phone_e164, "
                "CAST(:hours AS jsonb), :active, :note, :takes_calls, :takes_urgent "
                "FROM business_contacts c WHERE c.id = :cid AND c.tenant_id = :tid "
                "ON CONFLICT (agent_id, contact_id) DO UPDATE SET "
                "position = EXCLUDED.position, label = EXCLUDED.label, "
                "phone_e164 = EXCLUDED.phone_e164, hours = EXCLUDED.hours, "
                "active = EXCLUDED.active, note = EXCLUDED.note, "
                "takes_calls = EXCLUDED.takes_calls, takes_urgent = EXCLUDED.takes_urgent, "
                "updated_at = now()"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "aid": agent_id,
                "cid": member.contact_id,
                "pos": position,
                "hours": json.dumps(member.hours) if member.hours else None,
                "active": member.active,
                "note": member.note,
                "takes_calls": member.takes_calls,
                "takes_urgent": member.takes_urgent,
            },
        )
        if rowcount_of(inserted) == 0:
            raise ProblemError.not_found("Contact")
    status = (
        await session.execute(
            text(
                "UPDATE agents SET handoff_enabled = :en, handoff_trigger = :trigger, "
                "urgent_enabled = :urgent, urgent_hours = :urgent_hours, "
                "urgent_signs = CAST(:signs AS jsonb), urgent_help_number = :help_number, "
                "handoff_whatsapp = :whatsapp, "
                "updated_at = now() WHERE id = :aid AND deleted_at IS NULL RETURNING status"
            ),
            {
                "en": enabled,
                "trigger": (trigger or "").strip() or None,
                "urgent": after.urgent.enabled,
                "urgent_hours": after.urgent.hours,
                "signs": None
                if after.urgent.signs is None
                else json.dumps([{"text": t, "by": by} for t, by in after.urgent.signs]),
                "help_number": after.urgent.help_number,
                "whatsapp": after.whatsapp,
                "aid": agent_id,
            },
        )
    ).scalar_one_or_none()
    if after.urgent.enabled and after.urgent.signs is None and urgent_open_to(tenant_id):
        await queue_judgement(session, tenant_id=tenant_id, agent_id=agent_id)
    if is_published(status):
        # Our own loop asks who is on duty on every call; an engine whose destination is fixed
        # at publish went on ringing the person just taken off the list.
        await queue_live_apply(
            session,
            scope="agent",
            tenant_id=tenant_id,
            agent_id=agent_id,
            reason=LIVE_APPLY_REASON,
        )


__all__ = [
    "HANDOFF_CAME_BACK_SAY",
    "HANDOFF_DEGRADED_SAY",
    "HANDOFF_NUMBER_NOT_INDIA",
    "HANDOFF_NUMBER_PROMOTIONAL",
    "HANDOFF_TRIGGER_DEFAULT",
    "MAX_BRIEF_CHARS",
    "MAX_HANDOFF_MEMBERS",
    "MAX_URGENT_SIGNS",
    "MAX_URGENT_SIGN_CHARS",
    "HandoffChoices",
    "HandoffMemberWrite",
    "OnDuty",
    "RosterMember",
    "UrgentChoice",
    "config_of",
    "handoff_spec",
    "india_handoff_number",
    "on_duty",
    "ordinary_takers",
    "redacted_brief",
    "replace_handoff",
    "resolve_on_duty",
    "roster",
    "shift_changed",
    "spec_for",
    "spoken_line_for",
    "stored_choices",
    "urgent_came_back_say",
    "urgent_signs_of",
    "urgent_suggested",
    "urgent_takers",
    "urgent_unavailable_say",
]
