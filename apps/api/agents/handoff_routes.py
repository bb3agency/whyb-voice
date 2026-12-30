"""The handover list, as the client edits it (D-533).

    GET /v1/agents/{agent_id}/handoff   the roster, the switch, and who is on duty NOW
    PUT /v1/agents/{agent_id}/handoff   replace the whole list, the switch and the trigger

**ONE `PUT` OF THE WHOLE THING, NOT FIVE ROUTES OVER ROWS.** "Move Priya above Ravi and
take Ravi off while he is away" is one intention; expressed as a POST, a DELETE and two
PATCHes it is four requests that can half-apply, and the half-applied states are two
people at position 1 (which the unique index refuses, so the client gets a 500 for a
sensible edit) or a roster that is briefly empty (which, if a call lands in that instant,
is a caller told nobody is available). The whole-list write also makes the ORDER an
explicit property of the request rather than something inferred from insertion history.

**THE READ ANSWERS "AND IS IT WORKING RIGHT NOW", which is the question the screen is
actually for.** A list of names does not tell a client whether their next caller will
reach a person: that depends on the master switch, on who is active, and on a clock. So
the response carries `on_duty` and, when nobody is, the reason and the one sentence that
fixes it — the shape `DispatchDecision` already uses on the dial path, for the same reason.

PERMISSIONS. Reading is `agents:read`; writing is `org:manage`, which is what every
CLIENT-REALM agent-configuration write in this product already declares (`POST /v1/agents`,
the script builder, the notice toggles) — `agents:write` is an admin-realm permission no
client role holds, so declaring it here would have made the screen unusable by the person
it is for. It is the right permission substantively as well: putting a named person's
personal mobile on a list that will be DIALLED is an owner's decision, not something a
staff member who can edit leads should be able to do. It is deliberately not a `leads:`
permission — nothing here is about a caller.

A SAVE REACHES THE NEXT CALL. Our own call loop asks who is on duty on every call, and an
engine that holds the destination itself is republished straight after the save (the live
apply, D-720), read back like any publish.

Hard rule 6: the numbers are staff mobiles. They are returned to a caller who already
holds `agents:read` on this tenant and are written to no log line here.

This router is NOT mounted here — the integrator mounts it in `main._mount_routers`.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.agents import handoff as handoff_service
from apps.api.agents import urgent_calls
from apps.api.agents.business_hours import DAYS, day_sittings
from apps.api.agents.models import is_published
from apps.api.agents.transfer_providers import transfer_blocked_reason
from apps.api.agents.where_it_works import engine_of_agent
from apps.api.compliance import hand_over_optin
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.edit_digest import digest_of
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.crm.cut_short import party_sql
from apps.api.db.ownership import assert_visible
from apps.api.engine import engine_named
from apps.api.notifications.hand_over_preview import hand_over_preview
from apps.api.tenancy.closed_days import closed_on, hours_in_force

router = APIRouter(prefix="/v1/agents/{agent_id}/handoff", tags=["agents"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("agents:read"))]
Writer = Annotated[Principal, Depends(requires("org:manage"))]


# EVERY WIRE MODEL HERE IS PREFIXED `Handoff`, AND THAT IS A CONTRACT CONSTRAINT RATHER
# THAN A STYLE ONE. The OpenAPI document is generated into a FLAT `components.schemas` map
# and `openapi-typescript` fully-qualifies BOTH sides of any collision — so a `MemberOut`
# here would have silently renamed `tenancy/routes.MemberOut` to
# `apps__api__tenancy__routes__MemberOut` and broken two existing frontend modules that
# name it. Measured, not reasoned about: `pnpm typecheck` failed on exactly that.


class HandoffDayWindow(Strict):
    """One day's opening window, in the shape `agents.business_hours` already stores.

    `HH:MM`, 24-hour, IST wall clock — the zone is a property of the column and is argued
    in `agents/business_hours.py`, not repeated per request. A pattern rather than a
    `time` type because this round-trips into JSONB that a different writer (the intake
    wizard) also fills, and one storage shape with two spellings is how the two start
    disagreeing about when a shop opens.
    """

    opens: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    closes: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")


class HandoffMemberIn(Strict):
    """One rung of the list: a business contact, chosen from the client's one roster
    (`business_contacts`, D-695). Names and numbers are edited there, once, for every
    agent; this says only whether and when THIS agent may put a caller through to them."""

    contact_id: UUID
    active: bool = True
    #: This person's OWN hours, or omitted to be reachable whenever the business is open.
    #: A day left out of the map is a day this person is not available — `is_after_hours`
    #: answers "unknown" for it, and an unknown hour is not one we ring a mobile in.
    hours: dict[str, HandoffDayWindow | None] | None = None
    note: str | None = Field(default=None, max_length=500)
    #: Rung for a caller who asks for a person, and for an urgent one. Omitted, each stays as it
    #: is stored for this person.
    takes_calls: bool | None = None
    takes_urgent: bool | None = None

    @field_validator("hours")
    @classmethod
    def _days_are_ours(
        cls, hours: dict[str, HandoffDayWindow | None] | None
    ) -> dict[str, HandoffDayWindow | None] | None:
        # A key the hours reader does not know ("monday") would be stored and never read, so
        # that person would silently never be on duty.
        unknown = sorted(set(hours or {}) - set(DAYS))
        if unknown:
            raise ValueError(f"days are {', '.join(DAYS)}; not {', '.join(unknown)}")
        return hours


class HandoffUrgentSign(Strict):
    """One thing that is urgent for this business, in a few words."""

    text: str = Field(max_length=handoff_service.MAX_URGENT_SIGN_CHARS)
    #: Who wrote it. A sign the owner changes becomes the owner's, whatever a save says.
    by: Literal["ai", "owner"] = "owner"


class HandoffUrgentIn(Strict):
    """What the owner chose for urgent callers (D-1380)."""

    enabled: bool
    #: `always`: day and night. `open`: in opening hours.
    hours: Literal["always", "open"] = "always"
    #: The whole list. Null keeps the one stored, or the one still being written.
    signs: list[HandoffUrgentSign] | None = Field(
        default=None, max_length=handoff_service.MAX_URGENT_SIGNS
    )
    #: The number a caller in danger is told first. Null is the platform's own.
    help_number: str | None = Field(default=None, pattern=r"^[0-9]{3,12}$")


class HandoffIn(Strict):
    """The whole configuration, replaced in one write."""

    enabled: bool
    #: The client's own words for WHEN to hand over, or null for the composed default.
    #: Bounded because it becomes a tool description the model reads on every turn.
    trigger: str | None = Field(default=None, max_length=1000)
    members: list[HandoffMemberIn] = Field(
        default_factory=list, max_length=handoff_service.MAX_HANDOFF_MEMBERS
    )
    #: Omitted, urgent calls stay as they are stored.
    urgent: HandoffUrgentIn | None = None
    #: Send the people rung the caller's details on WhatsApp. Omitted, it stays as it is stored.
    whatsapp: bool | None = None
    #: The box beside `HandoffOut.whatsapp_notice`. True: everybody on the list has agreed. False:
    #: they have not, and none of them is messaged. Omitted, what was said before stands.
    whatsapp_agreed: bool | None = None
    #: The version of the sentence the box stood beside; without it a tick records nothing.
    whatsapp_notice: str | None = Field(default=None, max_length=64)
    #: The `digest` of the list the edit began from. Sent, a save over a list changed since is
    #: refused (409), because the body is the whole list.
    expected_digest: str | None = Field(default=None, max_length=64)


class HandoffMemberOut(Strict):
    id: UUID
    #: The business contact this rung is; names and numbers are edited on the profile.
    contact_id: UUID | None
    position: int
    label: str
    phone_e164: str
    active: bool
    hours: dict[str, HandoffDayWindow | None] | None
    note: str | None
    takes_calls: bool
    takes_urgent: bool
    #: The business has said they agreed to our WhatsApp messages; until then they get none.
    whatsapp_agreed: bool
    #: Is this the person a caller would reach RIGHT NOW? Exactly one member can be, and
    #: for a roster where nobody is, none of them is.
    on_duty: bool


class HandoffAttemptOut(Strict):
    """One handover that actually happened, as the client sees it.

    **THE NUMBER IS NOT ON THIS OBJECT AND THE LABEL MAY BE NULL**, which is deliberate
    rather than an oversight. `handoff_attempts.destination_e164` records the number that
    rang because an operator may have to answer for it; a client's own screen already knows
    who is on the list and gains nothing from seeing the digits again on every row (hard
    rule 6, minimum necessary). `member` is null when that person has since been removed
    from the roster — the FK is `SET NULL` precisely so removing somebody does not rewrite
    the history of the calls they took — and the row still says what happened.
    """

    id: UUID
    started_at: datetime
    #: An urgent caller, so everybody in `rang` was rung at once.
    urgent: bool
    #: Who took the call: their label, or null if nobody did or they have since been removed.
    member: str | None
    #: Everybody whose phone rang and who is still on the list.
    rang: list[str]
    #: Who was put through, by the name we hold, and their call; null when either is not known.
    #: Never their number: the call's own page has it.
    caller: str | None
    call_id: UUID | None
    #: `started` (still in progress), `connected`, `unreached`, `unknown`, `abandoned`.
    outcome: str
    #: One sentence a client can read, because `unreached` is our word and not theirs.
    explanation: str
    #: How long the person and the caller spoke, when the platform reported it.
    duration_s: int | None
    #: The voice platform recorded the transferred leg SEPARATELY and WHYB Voice does not
    #: hold that recording. Surfaced rather than hidden: a client answering a deletion
    #: request needs to know it exists (OPERATIONS §2 gate 46b).
    second_recording_at_platform: bool
    #: The call-back booked because nobody took the call.
    callback_id: UUID | None


#: What each ending means, in the client's words. `callbacks/routes.py` carries the same
#: table for the same reason: a screen must not print a status word and leave a client to
#: guess what happened to their caller.
_OUTCOME_SENTENCES: dict[str, str] = {
    "started": "The call was being put through when we last heard.",
    "connected": "Your caller was put through and someone took the call.",
    "unreached": "The agent offered your caller a call-back instead.",
    "unknown": "We could not tell whether anyone took the call. The phone system did not say.",
    "abandoned": (
        "The agent started putting your caller through and the phone system never reported "
        "placing the call."
    ),
}

#: An urgent caller nobody picked up for is the team's to ring, not a call-back's to wait for.
_URGENT_UNREACHED = "Please ring this caller."


class HandoffUrgentOut(Strict):
    """Urgent callers, as the owner set them (D-1380)."""

    enabled: bool
    hours: Literal["always", "open"]
    #: What counts as urgent for this business. Empty while `writing`.
    signs: list[HandoffUrgentSign]
    #: The AI is writing the first list from what the business does.
    writing: bool
    #: The owner's own number, or null for `default_help_number`.
    help_number: str | None
    default_help_number: str
    #: Is this open for the account yet? False hides it from the screen.
    available: bool
    #: The AI found something urgent for this business and nobody is chosen to be rung.
    suggested: bool


class HandoffWhatsappNotice(Strict):
    """What a save with the WhatsApp switch on says of the people listed. Shown word for word."""

    version: str
    text: str


class HandoffOut(Strict):
    agent_id: UUID
    enabled: bool
    trigger: str | None
    #: What the model is actually told when `trigger` is null — returned so the screen can
    #: SHOW the default rather than an empty box that implies nothing happens.
    effective_trigger: str
    #: What the caller hears while the handover is placed, in this agent's language.
    #: Composed by us and not editable: see `agents/handoff.spoken_line_for`.
    spoken_line: str
    members: list[HandoffMemberOut]
    urgent: HandoffUrgentOut
    #: Send the people rung the caller's details on WhatsApp.
    whatsapp: bool
    whatsapp_notice: HandoffWhatsappNotice
    #: The message the people rung are sent, for a made-up caller.
    whatsapp_preview: str
    #: When the business is open today, a holiday counted: empty when it is closed, null when
    #: nobody has said.
    opening_today: list[HandoffDayWindow] | None
    #: Null when nobody is on duty; then `unavailable_reason` and `remediation` say why.
    on_duty_member_id: UUID | None
    unavailable_reason: str | None
    remediation: str | None
    #: The most recent handovers this agent actually made, newest first. Bounded — see
    #: `RECENT_ATTEMPTS`; a client wanting the whole history reads it on the calls list,
    #: where each escalated call carries its own row.
    recent: list[HandoffAttemptOut]
    #: IS THIS AGENT PUBLISHED (live, or ready)? The honest half of "is my handover list live".
    #:
    #: False means nothing here is in effect at all: the agent takes no calls. True does NOT
    #: say that an engine which holds the destination itself has today's on-duty member; only
    #: the read-back can (`EngineDrift.handoff_applied`).
    published: bool
    #: Sent back with a save, so a list changed meanwhile is refused.
    digest: str


#: The hours are the BUSINESS's, from its one profile (D-695); `agents.business_hours` is
#: no longer read.
_AGENT_SQL = (
    "SELECT a.tenant_id, "
    "(SELECT bp.hours FROM business_profiles bp WHERE bp.tenant_id = a.tenant_id), "
    "a.language_primary, a.status, a.urgent_judgement, "
    "(SELECT o.name FROM organizations o WHERE o.id = a.tenant_id) FROM agents a "
    "WHERE a.id = :aid AND a.deleted_at IS NULL"
)


async def _agent(session: AsyncSession, agent_id: UUID) -> tuple[Any, ...]:
    row = (await session.execute(text(_AGENT_SQL), {"aid": agent_id})).first()
    if row is None:
        raise ProblemError.not_found("Agent")
    return tuple(row)


async def _render(session: AsyncSession, agent_id: UUID) -> HandoffOut:
    """The whole answer, from the same resolver a publish uses.

    `handoff_service.resolve_on_duty` and not a second walk of the list: a screen that
    said somebody was available while the publish thought otherwise would be worse than a
    screen that said nothing.
    """
    tenant_id, opening_hours, language, status, judged, business = await _agent(session, agent_id)
    choices = await handoff_service.stored_choices(session, agent_id=agent_id)
    now = datetime.now(UTC)
    members = await handoff_service.roster(session, agent_id=agent_id)
    # THE PLATFORM IS ASKED THE SAME WAY THE PUBLISH ASKS IT (`agents/handoff.spec_for`).
    # A screen that named somebody as on duty while the publish sends no destination would
    # be telling a client their next caller reaches a person when nothing will dial.
    hours = hours_in_force(opening_hours, await closed_on(session), at=now)
    engine = await engine_of_agent(session, agent_id=agent_id)
    blocked = transfer_blocked_reason(engine_named(engine))
    duty = (
        handoff_service.OnDuty(member=None, reason=blocked)
        if blocked is not None
        else handoff_service.resolve_on_duty(
            [m for m in members if m.takes_calls],
            enabled=choices.enabled,
            agent_hours=hours,
            at=now,
        )
    )
    agreed = await hand_over_optin.agreed_at(
        session, tenant_id=tenant_id, phones=[m.phone_e164 for m in members]
    )
    return HandoffOut(
        agent_id=agent_id,
        enabled=choices.enabled,
        trigger=choices.trigger,
        effective_trigger=(choices.trigger or "").strip()
        or handoff_service.HANDOFF_TRIGGER_DEFAULT,
        spoken_line=handoff_service.spoken_line_for(str(language)),
        members=[
            HandoffMemberOut(
                id=m.id,
                contact_id=m.contact_id,
                position=m.position,
                label=m.label,
                phone_e164=m.phone_e164,
                active=m.active,
                hours=_hours_out(m.hours),
                note=m.note,
                takes_calls=m.takes_calls,
                takes_urgent=m.takes_urgent,
                whatsapp_agreed=m.phone_e164 in agreed,
                on_duty=duty.member is not None and duty.member.id == m.id,
            )
            for m in members
        ],
        urgent=(urgent := _urgent_out(tenant_id, choices.urgent, members, judged)),
        whatsapp=choices.whatsapp,
        whatsapp_notice=HandoffWhatsappNotice(
            version=hand_over_optin.NOTICE_VERSION, text=hand_over_optin.NOTICE_TEXT
        ),
        whatsapp_preview=hand_over_preview(
            urgent=urgent.available,
            business=str(business or ""),
            reason=next((sign.text for sign in urgent.signs), None),
        ),
        opening_today=_open_today(hours, now),
        recent=await _recent(session, agent_id),
        on_duty_member_id=duty.member.id if duty.member is not None else None,
        unavailable_reason=duty.reason,
        remediation=duty.remediation,
        published=is_published(status),
        digest=digest_of(handoff_service.config_of(choices, members)),
    )


def _urgent_out(
    tenant_id: UUID,
    urgent: handoff_service.UrgentChoice,
    members: list[handoff_service.RosterMember],
    judged: object,
) -> HandoffUrgentOut:
    judgement = urgent_calls.read_judgement(judged)
    available = urgent_calls.urgent_open_to(tenant_id)
    return HandoffUrgentOut(
        enabled=urgent.enabled,
        hours="open" if urgent.hours == "open" else "always",
        signs=[
            HandoffUrgentSign(text=words, by="ai" if by == "ai" else "owner")
            for words, by in urgent.signs or ()
        ],
        # One that stopped without an answer is tried again later; meanwhile nobody is told to wait.
        writing=available
        and urgent.signs is None
        and (judgement is None or judgement.state not in ("failed", "skipped")),
        help_number=urgent.help_number,
        default_help_number=urgent_calls.help_number_of(None),
        available=available,
        suggested=available and handoff_service.urgent_suggested(urgent, members),
    )


def _open_today(hours: dict[str, Any] | None, now: datetime) -> list[HandoffDayWindow] | None:
    day = DAYS[now.astimezone(IST).weekday()]
    if hours is None or day not in hours:
        return None
    if hours[day] is None:
        return []
    sittings = day_sittings(hours[day])
    if sittings is None:
        return None
    return [
        HandoffDayWindow(opens=f"{opens:%H:%M}", closes=f"{closes:%H:%M}")
        for opens, closes in sittings
    ]


#: How many past handovers the configuration screen carries. BOUNDED because the list
#: grows with a client's call volume and nothing else caps it — `scripts/check_list_bounds`
#: exists for exactly this shape. Ten is what a shop owner glances at to answer "is this
#: working"; the full history is per-call.
RECENT_ATTEMPTS = 10

_RECENT_SQL = (
    "SELECT h.id, h.started_at, m.label, h.outcome, h.leg_duration_s, "
    "  h.leg_recording_present, h.callback_id, h.urgent, "
    "  ARRAY(SELECT r.label FROM agent_handoff_members r "
    "        WHERE r.id = ANY(h.rang_member_ids) ORDER BY r.position), c.id, c.name "
    "FROM handoff_attempts h "
    "LEFT JOIN agent_handoff_members m ON m.id = h.member_id "
    "LEFT JOIN LATERAL ("
    "  SELECT c.id, COALESCE(l.name, (SELECT p.name FROM leads p WHERE p.agent_id = h.agent_id "
    f"    AND p.phone_e164 = {party_sql('c')} AND p.deleted_at IS NULL "
    "    ORDER BY p.updated_at DESC LIMIT 1)) AS name "
    "  FROM calls c LEFT JOIN leads l ON l.id = c.lead_id "
    "  WHERE c.id = h.source_call_id OR c.engine_call_id = h.source_execution_id LIMIT 1"
    ") c ON true "
    "WHERE h.agent_id = :aid ORDER BY h.started_at DESC LIMIT :lim"
)


async def _recent(session: AsyncSession, agent_id: UUID) -> list[HandoffAttemptOut]:
    rows = (
        await session.execute(text(_RECENT_SQL), {"aid": agent_id, "lim": RECENT_ATTEMPTS})
    ).all()
    return [
        HandoffAttemptOut(
            id=row[0],
            started_at=row[1],
            member=row[2],
            outcome=row[3],
            urgent=row[7],
            rang=list(row[8]),
            call_id=row[9],
            caller=row[10],
            explanation=_URGENT_UNREACHED
            if row[7] and row[3] == "unreached"
            else _OUTCOME_SENTENCES.get(
                row[3],
                # Every member of the CHECK is in the table above, so this is unreachable
                # through the front door and is here for the reason `_load_agent` narrows
                # `direction`: a restore without constraints, or a value added to the
                # migration and not here, must produce an honest sentence rather than a
                # KeyError inside a client's screen.
                "We do not have a reading for what happened to this handover.",
            ),
            duration_s=row[4],
            second_recording_at_platform=bool(row[5]),
            callback_id=row[6],
        )
        for row in rows
    ]


def _hours_out(raw: dict[str, Any] | None) -> dict[str, HandoffDayWindow | None] | None:
    """The stored JSONB as the wire model, with anything unreadable dropped.

    A day whose stored value is not a window we can parse comes back ABSENT rather than as
    a malformed object: the column is also written by the admin intake wizard, and a shape
    this endpoint cannot render must not be handed to a browser that will then PUT it back.
    Dropping it is visible on the screen (the day shows as unset) which is the outcome a
    client can act on.
    """
    if not raw:
        return None
    out: dict[str, HandoffDayWindow | None] = {}
    for day in DAYS:
        if day not in raw:
            continue
        value = raw[day]
        if value is None:
            out[day] = None
            continue
        if isinstance(value, dict) and isinstance(value.get("opens"), str):
            try:
                out[day] = HandoffDayWindow(opens=value["opens"], closes=value["closes"])
            except (KeyError, TypeError, ValueError):
                continue
    return out or None


@router.get(
    "",
    response_model=HandoffOut,
    summary="The people this agent hands a caller to, and who is on duty now",
    openapi_extra=permission_meta("agents:read"),
)
async def get_handoff(agent_id: UUID, session: Session, principal: Reader) -> HandoffOut:
    await assert_visible(session, "agent", agent_id)
    answer = await _render(session, agent_id)
    if (
        answer.urgent.available
        and not answer.urgent.signs
        and (await handoff_service.stored_choices(session, agent_id=agent_id)).urgent.signs is None
    ):
        # Asked for by the first look, so the owner finds the list written rather than empty.
        assert principal.tenant_id is not None  # client realm; `requires()` resolves it
        await urgent_calls.queue_judgement(
            session, tenant_id=principal.tenant_id, agent_id=agent_id
        )
    return answer


@router.put(
    "",
    response_model=HandoffOut,
    summary="Replace this agent's handover list, its switch and its trigger",
    openapi_extra=permission_meta("org:manage"),
)
async def put_handoff(
    agent_id: UUID,
    payload: HandoffIn,
    session: Session,
    principal: Writer,
    ip: Annotated[str | None, Depends(client_request_ip)],
) -> HandoffOut:
    """Replace the whole configuration in the order given (`handoff.replace_handoff`, which
    also serves Pip's `agent_handover_set`)."""
    assert principal.tenant_id is not None  # client realm; `requires()` resolves it
    await handoff_service.replace_handoff(
        session,
        tenant_id=principal.tenant_id,
        agent_id=agent_id,
        enabled=payload.enabled,
        trigger=payload.trigger,
        members=[
            handoff_service.HandoffMemberWrite(
                contact_id=member.contact_id,
                active=member.active,
                hours=(
                    {
                        day: (None if window is None else window.model_dump())
                        for day, window in member.hours.items()
                    }
                    if member.hours
                    else None
                ),
                note=member.note,
                takes_calls=member.takes_calls,
                takes_urgent=member.takes_urgent,
            )
            for member in payload.members
        ],
        urgent=None
        if payload.urgent is None
        else handoff_service.UrgentChoice(
            enabled=payload.urgent.enabled,
            hours=payload.urgent.hours,
            signs=None
            if payload.urgent.signs is None
            else tuple((sign.text, sign.by) for sign in payload.urgent.signs),
            help_number=payload.urgent.help_number,
        ),
        whatsapp=payload.whatsapp,
        expected_digest=payload.expected_digest,
    )
    if payload.whatsapp_agreed is not None:
        await hand_over_optin.record_answer(
            session,
            actor=principal,
            phones=[m.phone_e164 for m in await handoff_service.roster(session, agent_id=agent_id)],
            agreed=payload.whatsapp_agreed,
            notice_version=payload.whatsapp_notice,
            ip=ip,
        )
    saved = await _render(session, agent_id)
    # AUDITED, AND THE COUNT IS THE WHOLE RECORD. Who a client's callers get handed to is
    # a decision somebody should be able to answer for months later; the numbers themselves
    # are NOT written here (hard rule 6) — they are in the table this row points at, behind
    # the same role check.
    await write_audit(
        session,
        actor=principal,
        action="agent.handoff.replace",
        object_type="agent",
        object_id=str(agent_id),
        ip=ip,
        summary={
            "enabled": saved.enabled,
            "members": len(saved.members),
            "urgent": saved.urgent.enabled,
            "urgent_members": sum(m.takes_urgent for m in saved.members),
        },
    )
    return saved


__all__ = ["router"]
