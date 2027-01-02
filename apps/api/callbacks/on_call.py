"""The call a call-back was booked on, kept true when that call-back changes.

The after-call reading writes the booking into the call: `outcome_tag = call_back_booked` and
a next step "Call back booked for Fri 4 Dec, 1:33 pm". Both are stored words, so a call-back
that was called off, moved or never made would leave the call promising it. Every door that ends
or moves one calls `restate`, in its own transaction.

Nobody is owed a call once the booking was called off or the person may not be called any more
(`PERSON_LEVEL_REFUSALS`). So such a call becomes `answered`, or `transferred` when a person had
taken it, and not `needs_you`, unless the reading left the business another step.

A promise WE did not keep is the opposite: it ran out of time, never connected, met a fault of ours
before the agent said a word, or was refused for something about the account. The person still
waits, so the call becomes `needs_you` with that as its next step, unless somebody has spoken with
them since.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.crm.outcomes import unserved_sql
from apps.api.integrations import service as integrations

#: How a next step that is the booking itself begins (`workers/reading_truth.callback_words`).
BOOKED_WORDS: Final = "Call back booked"

#: Those words with the time after them, as `slot_words` writes it.
_BOOKED_PATTERN: Final = (
    f"^{BOOKED_WORDS}( for [A-Z][a-z]{{2}} [0-9]{{1,2}} [A-Z][a-z]{{2}}( [0-9]{{4}})?, "
    "[0-9]{1,2}:[0-9]{2} [ap]m)?"
)

_CALLS_OF: Final = (
    "SELECT DISTINCT k.id FROM scheduled_callbacks s JOIN calls k "
    "ON (k.id = s.source_call_id OR k.engine_call_id = s.source_execution_id) "
    "WHERE s.id = ANY(:ids)"
)

#: Locked in id order before the facts are read, so a change and the after-call reading
#: (`pipeline._record_outcome` takes the same lock) settle one after the other and the later
#: one sees what the earlier one stored.
_LOCK: Final = "SELECT id FROM calls WHERE id = ANY(:ids) ORDER BY id FOR NO KEY UPDATE"

#: The call-back `s` of the call `c` was promised and not made, and nobody has talked to them since.
_BROKEN: Final = (
    "(s.status IN ('missed', 'failed') OR (s.status = 'refused' "
    "  AND NOT (COALESCE(s.last_refusal_rule, '') = ANY(CAST(:person_rules AS text[]))))) "
    "AND NOT EXISTS (SELECT 1 FROM calls k WHERE k.status = 'completed' "
    "  AND k.created_at > c.created_at AND NOT k.trial_call AND NOT k.paid_test_call "
    "  AND k.played_s IS NULL "
    f"  AND NOT {unserved_sql('k')} "
    "  AND (k.to_e164 = s.phone_e164 OR k.from_e164 = s.phone_e164))"
)
_OF_THIS_CALL: Final = "(s.source_call_id = c.id OR s.source_execution_id = c.engine_call_id)"
_WHEN: Final = (
    "(to_char({at} AT TIME ZONE 'Asia/Kolkata', 'Dy FMDD Mon') || CASE "
    "WHEN date_part('year', {at} AT TIME ZONE 'Asia/Kolkata') "
    "  = date_part('year', now() AT TIME ZONE 'Asia/Kolkata') THEN '' "
    "ELSE to_char({at} AT TIME ZONE 'Asia/Kolkata', ' YYYY') END "
    "|| to_char({at} AT TIME ZONE 'Asia/Kolkata', ', FMHH12:MI am'))"
)
#: One ended before its time came, because the account had closed, was never missed.
_NOT_MADE: Final = (
    "'Call them back (' || CASE WHEN b.ahead THEN 'due ' ELSE 'we missed ' END || "
    f"{_WHEN.format(at='b.broken_at')} || ')'"
)

#: `_WHEN` writes the time as `reading_truth.slot_words` does: "Fri 4 Dec, 1:33 pm", with the year
#: of a day that is not of this one.
_RESTATE: Final = (
    "WITH facts AS ("
    "  SELECT c.id, (SELECT min(s.requested_at) FROM scheduled_callbacks s "
    f"    WHERE {_OF_THIS_CALL} "
    "      AND s.status IN ('scheduled', 'dialing', 'completed')) AS at, "
    f"    (SELECT max(s.requested_at) FROM scheduled_callbacks s WHERE {_OF_THIS_CALL} "
    f"      AND {_BROKEN}) AS broken_at, "
    f"    EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE {_OF_THIS_CALL} "
    "      AND s.status = 'missed' AND s.requested_at > now()) AS ahead, "
    "    COALESCE(c.next_step ~ :pattern, false) AS says_booked, "
    "    EXISTS (SELECT 1 FROM handoff_attempts h WHERE h.source_call_id = c.id "
    "      AND h.outcome = 'connected') AS handed_over "
    "  FROM calls c WHERE c.id = ANY(:ids)"
    "), now_booked AS ("
    "  SELECT id, at, ahead, says_booked, handed_over, "
    "    CASE WHEN at IS NULL AND NOT handed_over THEN broken_at END AS broken_at FROM facts"
    ") "
    "UPDATE calls c SET "
    f"  next_step = CASE WHEN b.broken_at IS NOT NULL AND b.says_booked "
    f"      THEN regexp_replace(c.next_step, :pattern, {_NOT_MADE}) "
    "    WHEN b.broken_at IS NOT NULL AND COALESCE(btrim(c.next_step), '') = '' "
    f"      THEN {_NOT_MADE} "
    "    WHEN NOT b.says_booked THEN c.next_step WHEN b.at IS NULL THEN NULL "
    "    ELSE regexp_replace(c.next_step, :pattern, :words || ' for ' || "
    f"      {_WHEN.format(at='b.at')}) END, "
    "  next_step_by = CASE WHEN b.broken_at IS NOT NULL THEN 'business' "
    "    WHEN b.says_booked AND b.at IS NULL THEN 'nobody' "
    "    ELSE c.next_step_by END, "
    "  outcome_tag = CASE WHEN b.at IS NOT NULL "
    "      OR c.outcome_tag IS DISTINCT FROM 'call_back_booked' THEN c.outcome_tag "
    "    WHEN b.handed_over THEN 'transferred' "
    "    WHEN b.broken_at IS NOT NULL THEN 'needs_you' "
    "    WHEN NOT b.says_booked AND COALESCE(btrim(c.next_step), '') <> '' "
    "      AND COALESCE(c.next_step_by, 'business') = 'business' THEN 'needs_you' "
    "    ELSE 'answered' END, "
    "  updated_at = now() "
    "FROM now_booked b WHERE b.id = c.id "
    "  AND (b.says_booked OR (b.at IS NULL AND c.outcome_tag = 'call_back_booked'))"
)


async def restate_calls(session: AsyncSession, call_ids: Sequence[UUID]) -> None:
    """Make each call's outcome and next step say what is booked on it now."""
    if not call_ids:
        return
    # Imported here: `compliance.service` imports the call-back service, which imports this.
    from apps.api.compliance.service import PERSON_LEVEL_REFUSALS

    ids = {"ids": list(call_ids)}
    await session.execute(text(_LOCK), ids)
    await session.execute(
        text(_RESTATE),
        {
            **ids,
            "pattern": _BOOKED_PATTERN,
            "words": BOOKED_WORDS,
            "person_rules": sorted(PERSON_LEVEL_REFUSALS),
        },
    )


async def restate(session: AsyncSession, callback_ids: Sequence[UUID]) -> None:
    """`restate_calls` for the calls these call-backs were booked on, and what waited for them
    let go. Call it after the call-back row has changed, in the same transaction."""
    if not callback_ids:
        return
    # Imported here: it reads what a call-back they asked for is from the service, which
    # imports this.
    from apps.api.follow_ups import standing

    await standing.let_go(session, callback_ids)
    calls = (await session.execute(text(_CALLS_OF), {"ids": list(callback_ids)})).scalars().all()
    await restate_calls(session, calls)
    if calls:
        # A system told "call back booked" hears that it no longer is.
        await integrations.enqueue_outcome_updates(session, calls)


__all__ = ["BOOKED_WORDS", "restate", "restate_calls"]
