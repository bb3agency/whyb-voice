"""What an agent may know about an inbound caller before it answers (D-716).

What our call loop is told as a call opens (`worker/voice_service._caller_values`): a handful of
short values that fill `{{name}}` and the like in the agent's greeting and instructions.
Read from THIS tenant's records only, with reads only and no network calls, because the
caller hears ringing while the engine waits for the answer.

WHAT IS SENT: `name`, `first_name` and `lead_name` (letters and spaces only), when the
number belongs to a lead. A value is used only where a `{{key}}` names it in the greeting or
the instructions (`call_script.substitute_variables`); `lead_name` is the script's merge field
(`whyb_shared.call_script.STANDARD_VARIABLES`). Founder decision 15 (10 Oct 2026) also sent
`product_interest`, `caller_known`, `callback_allowed`, `last_call_topic`, `open_callback` and
`preferred_language`; no prompt, script or greeting ever named them, so they filled nothing and are
no longer read. One comes back as a key here together with the `{{key}}` that uses it.

`booked_call_back`, the day and time of a call back this person is already promised, so an agent
does not book a second one as if they were new (D-1142). It says when, never what about.

`rang`, when this business last rang this number, whether it was taken and what the call was
about (D-1172). Our own act and our own reason, never what was said on it: that is what the owner's
memory switch and statement are about ("a short note of what they ask about"), so this is told with
memory off and `earlier_calls` is not. Where that call played a campaign's message, it is what the
message said (D-1359): the business's own words, the same for everybody on its list.

`earlier_calls`, on an engine that keeps no caller memory and for an agent whose owner switched
memory on and accepted its statement (D-1098): what our own calls with this person said.

NEVER SENT: the number, email, address, amounts, notes, transcript text or any other field
of the lead. The lookup is answered on the number the call CLAIMS to come from, which is caller
ID and can be spoofed, so nothing here is anything a caller
spoofing a number should be able to learn beyond a name. Memory is the owner's own exception
to that, and off until they choose it.

Limits are the vendor's: at most 20 values, each at most 150 characters, scalars only
(update-agent `callStartUrl`, read 10 Oct 2026).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_clock import dated, when_was
from whyb_shared.calling_window import IST, clock_words
from whyb_shared.engine import (
    CALL_BACK_VARIABLE,
    EARLIER_CALLS_VARIABLE,
    WE_RANG_VARIABLE,
    call_variable_value,
    person_name_value,
)

from apps.api.compliance.caller_memory import MEMORY_ON_SQL
from apps.api.compliance.retention_defaults import CALLER_MEMORY_DAYS
from apps.api.core.settings import get_settings
from apps.api.crm.service import redacted_summary

MAX_VALUES: Final = 20
MAX_VALUE_CHARS: Final = 150


def clean_name(raw: Any) -> str | None:
    """A lead's name as an agent may greet them by it (`person_name_value`), or None. Anybody
    can fill in a web form with somebody else's number and a sentence for a name, and that
    person is greeted by it when they ring back."""
    return (person_name_value(raw) or None) if isinstance(raw, str) else None


def bounded(values: dict[str, str]) -> dict[str, str]:
    """The vendor's limits, applied here so nothing is cut where we cannot see it."""
    out: dict[str, str] = {}
    for key, value in values.items():
        if len(out) >= MAX_VALUES:
            break
        if value:
            out[key] = value[:MAX_VALUE_CHARS]
    return out


#: The most of one earlier call's summary the agent is given: about its first two sentences,
#: which is what a summary is asked to hold. The list is read on every turn of the call.
EARLIER_CALL_CHARS: Final = 300

#: Read off our calls at the moment of the call, so the switch, the owner's statement and an
#: erasure all count at once. Only this agent's calls, as the engine that keeps its own memory
#: does, and only as far back as the statement promises notes are kept.
_EARLIER_CALLS_SQL: Final = (
    "SELECT COALESCE(c.started_at, c.created_at) AS at, c.summary FROM calls c "
    "JOIN agents a ON a.id = c.agent_id JOIN organizations o ON o.id = a.tenant_id "
    f"WHERE c.agent_id = :aid AND {MEMORY_ON_SQL} AND btrim(c.summary) <> '' "
    "AND (c.from_e164 = :p OR c.to_e164 = :p) "
    "AND :p = CASE WHEN c.direction = 'inbound' THEN c.from_e164 ELSE c.to_e164 END "
    "AND c.created_at > now() - make_interval(days => COALESCE((SELECT r.ttl_days FROM "
    "retention_policies r WHERE r.data_category = 'caller_memory' "
    "AND r.tenant_id = a.tenant_id), :days)) "
    "ORDER BY at DESC LIMIT :n"
)


async def earlier_calls(session: AsyncSession, *, agent_id: UUID, phone_e164: str) -> str:
    """What this agent's earlier calls with this person said, newest first, as one line of the
    prompt; empty while its memory is off or they never spoke.

    Summaries and not transcripts: short enough to read on every turn. Redacted, because the
    agent can say anything it is given and the number is only what the caller claims."""
    rows = (
        await session.execute(
            text(_EARLIER_CALLS_SQL),
            {
                "aid": agent_id,
                "p": phone_e164,
                "days": CALLER_MEMORY_DAYS,
                "n": get_settings().caller_memory_calls_recalled,
            },
        )
    ).all()
    told, now = [], datetime.now(UTC)
    for at, summary in rows:
        said = dated(redacted_summary(summary) or "", at)
        told.append(f"{when_was(at, now)}: {call_variable_value(said, EARLIER_CALL_CHARS)}")
    return "; ".join(told)


#: The next call back this person was promised and the last time we rang them, in one read: the
#: caller hears ringing until it is back. `rang.missed`: they had rung us in the day before it and
#: nobody answered, which is why a Follow-up rang them.
_OUR_SIDE_SQL: Final = text(
    "SELECT (SELECT min(requested_at) FROM scheduled_callbacks "
    "  WHERE phone_e164 = :p AND status = 'scheduled' AND requested_at > now() "
    "  AND NOT source_execution_id LIKE ANY(CAST(:ours AS text[]))) AS booked, "
    "rang.* FROM (SELECT 1) one LEFT JOIN LATERAL ("
    "  SELECT c.created_at AS at, c.status, g.purpose, c.played_s IS NOT NULL AS played, w.body, "
    "    c.callback_of_call_id IS NOT NULL AS follows, "
    "    (SELECT s.source_execution_id FROM scheduled_callbacks s WHERE s.last_call_id = c.id "
    "     LIMIT 1) AS source, "
    "    EXISTS (SELECT 1 FROM calls m WHERE m.from_e164 = :p AND m.direction = 'inbound' "
    "      AND m.status <> 'completed' AND m.created_at < c.created_at "
    "      AND m.created_at > c.created_at - interval '1 day') AS missed "
    "  FROM calls c LEFT JOIN campaigns g ON g.id = c.campaign_id "
    "  LEFT JOIN campaign_messages w ON w.id = c.played_message_id "
    "  WHERE c.direction = 'outbound' AND c.to_e164 = :p AND c.not_placed_reason IS NULL "
    "    AND c.status NOT IN ('queued', 'failed') "
    "    AND c.created_at > now() - make_interval(hours => :hours) "
    "  ORDER BY c.created_at DESC, c.id DESC LIMIT 1) rang ON true"
)

#: How the agent is told a call of ours ended, by `calls.status`.
_TAKEN: Final = {"completed": "they answered", "ringing": "just now", "in_progress": "just now"}
#: Said with the fact, so an agent with nothing to tell reads no rule about it.
WHEN_TO_SAY_IT: Final = "Say so only if they bring it up"
#: The most of a played message that is told: every word of one at the console's own limit for them.
PLAYED_WORDS_MAX: Final = 1_000


def _why_we_rang(rang: Any) -> str:
    """What our call was about, from what placed it; empty when nothing says."""
    # Imported here: all of these reach this package.
    from apps.api.appointments.calls import KEY_PREFIX as APPOINTMENT_PREFIX
    from apps.api.callbacks.service import CLIENT_SCHEDULE_PREFIX
    from apps.api.follow_ups.runner import CALLBACK_PREFIX
    from apps.api.ingest.lead_policy import new_lead_attempt

    if rang.played:
        # Never the campaign's main task: no agent talked, and the person knows only the message.
        return "we played them a message" if rang.status in _TAKEN else "to play them a message"
    source = rang.source or ""
    if source.startswith(CALLBACK_PREFIX) and rang.missed:
        return "because they had rung us"
    if new_lead_attempt(source) is not None:
        return "about the enquiry they sent"
    if source.startswith(APPOINTMENT_PREFIX):
        return "about their booking"
    if source and not source.startswith((CALLBACK_PREFIX, CLIENT_SCHEDULE_PREFIX)):
        return "as they had asked"
    if rang.purpose:
        return f"about: {str(rang.purpose).strip().rstrip('.')}"
    return "to follow up an earlier call" if rang.follows else ""


async def _our_side(session: AsyncSession, *, phone_e164: str) -> tuple[str, str]:
    """(when this person is next promised a call back, how we last rang them), each empty when
    there is nothing to tell."""
    # Our own calls that wait, a Follow-up's and a new lead's with its retries, are nothing this
    # person was told of; nor is a booking's own reminder. Imported here: all reach this package.
    from apps.api.appointments.calls import KEY_PREFIX as APPOINTMENT_PREFIX
    from apps.api.follow_ups.runner import CALLBACK_PREFIX
    from apps.api.ingest.lead_policy import (
        LEAD_INGEST_PREFIX,
        LEAD_RELEASE_PREFIX,
        LEAD_RETRY_PREFIX,
    )

    ours = (
        APPOINTMENT_PREFIX,
        CALLBACK_PREFIX,
        LEAD_INGEST_PREFIX,
        LEAD_RELEASE_PREFIX,
        LEAD_RETRY_PREFIX,
    )
    row = (
        await session.execute(
            _OUR_SIDE_SQL,
            {
                "p": phone_e164,
                "ours": [f"{prefix}%" for prefix in ours],
                "hours": get_settings().caller_rang_recently_hours,
            },
        )
    ).one()
    booked = "" if row.booked is None else f"{row.booked.astimezone(IST):%a %d %b, %I:%M %p}"
    if row.at is None:
        return booked, ""
    at = row.at.astimezone(IST)
    words = call_variable_value(row.body or "", PLAYED_WORDS_MAX) if row.played else ""
    end = (f'. The message: "{words}"' if words else "") + f". {WHEN_TO_SAY_IT}"
    told = ", ".join(
        filter(
            None,
            (
                f"{at:%a %d %b}",
                clock_words(at),
                _TAKEN.get(row.status, "not answered"),
                _why_we_rang(row),
            ),
        )
    )
    return booked, call_variable_value(told, MAX_VALUE_CHARS - len(WHEN_TO_SAY_IT) - 2) + end


async def booked_call_back(session: AsyncSession, *, phone_e164: str) -> str:
    """When this person is next promised a call back, in Indian time; empty when they are not."""
    return (await _our_side(session, phone_e164=phone_e164))[0]


async def caller_variables(
    session: AsyncSession, *, agent_id: UUID, phone_e164: str, recall: bool = False
) -> dict[str, str]:
    """The lookup answer for `phone_e164` calling `agent_id`, from the records of the
    session's tenant (RLS scopes the read). `recall`: the engine keeps no caller memory, so an
    agent that remembers its callers is told here (`earlier_calls`)."""
    known = await _known_caller(session, agent_id=agent_id, phone_e164=phone_e164)
    booked, rang = await _our_side(session, phone_e164=phone_e164)
    if booked:
        known[CALL_BACK_VARIABLE] = booked
    if rang:
        known[WE_RANG_VARIABLE] = rang
    if recall:
        told = await earlier_calls(session, agent_id=agent_id, phone_e164=phone_e164)
        if told:
            known[EARLIER_CALLS_VARIABLE] = told
    return known


#: The name on the list of the campaign that last rang `:phone`. A campaign that played a message
#: makes no record of the person, so when they ring back this is the only place that names them.
_LISTED_NAME_SQL: Final = (
    "(SELECT listed.name FROM calls rang JOIN campaign_contacts listed "
    "ON listed.campaign_id = rang.campaign_id AND listed.phone_e164 = rang.to_e164 "
    "WHERE rang.to_e164 = :phone AND rang.direction = 'outbound' "
    "AND rang.not_placed_reason IS NULL AND NULLIF(btrim(listed.name), '') IS NOT NULL "
    "ORDER BY rang.created_at DESC LIMIT 1)"
)
#: For a new `leads` row of `:phone` with no name given: the name the person's record under
#: another agent holds, else the one on the list that rang them. The lookup below greets them by
#: it, so no call asks for it, and without this their new record would have none and the next call
#: would not know them.
NAME_ON_FILE_SQL: Final = (
    "COALESCE((SELECT known.name FROM leads known WHERE known.tenant_id = :tid "
    "AND known.phone_e164 = :phone AND known.deleted_at IS NULL "
    "AND NULLIF(btrim(known.name), '') IS NOT NULL ORDER BY known.updated_at DESC LIMIT 1), "
    f"{_LISTED_NAME_SQL})"
)


async def _known_caller(
    session: AsyncSession, *, agent_id: UUID, phone_e164: str
) -> dict[str, str]:
    lead = (
        await session.execute(
            text(
                "SELECT COALESCE((SELECT name FROM leads WHERE phone_e164 = :phone "
                "AND deleted_at IS NULL AND NULLIF(btrim(name), '') IS NOT NULL "
                # The lead this agent holds first, then the newest of any other agent's.
                f"ORDER BY (agent_id = :aid) DESC, updated_at DESC LIMIT 1), {_LISTED_NAME_SQL})"
            ),
            {"phone": phone_e164, "aid": agent_id},
        )
    ).scalar()
    name = clean_name(lead)
    if not name:
        return {}
    return bounded({"name": name, "lead_name": name, "first_name": name.split(" ")[0]})


__all__ = [
    "MAX_VALUES",
    "MAX_VALUE_CHARS",
    "NAME_ON_FILE_SQL",
    "booked_call_back",
    "bounded",
    "caller_variables",
    "clean_name",
    "earlier_calls",
]
