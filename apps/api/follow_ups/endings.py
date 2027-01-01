"""What became of somebody whose way through a Follow-up is over, as one word for every reader: the
people page, one Follow-up's numbers and the list behind each of them (D-1418)."""

from __future__ import annotations

from typing import Final, Literal, get_args

from apps.api.crm.goal_reached import reached_goal_sql

How = Literal[
    "booked",
    "said_no",
    "asked_for_person",
    "goal",
    "no_answer",
    "stopped",
    "with_colleague",
    "other",
]
HOWS: Final[tuple[How, ...]] = get_args(How)

#: The ended run `r`. A booking made while they were in it is what it was for, whoever took it and
#: however the run then ended.
HOW_SQL: Final = (
    "(CASE WHEN r.end_reason = 'booked' OR EXISTS (SELECT 1 FROM appointments b "
    "  WHERE b.phone_e164 = r.phone_e164 AND b.created_at BETWEEN r.created_at AND r.ended_at) "
    "  THEN 'booked' "
    "WHEN r.end_reason IN ('said_no', 'lead_lost', 'do_not_call') THEN 'said_no' "
    "WHEN r.end_reason IN ('asked_for_person', 'with_colleague') THEN r.end_reason "
    "WHEN r.goal_reached OR r.end_reason = 'lead_won' OR EXISTS (SELECT 1 FROM calls k "
    f"  WHERE k.id = r.last_call_id AND {reached_goal_sql('k')}) THEN 'goal' "
    "WHEN r.end_reason IN ('stopped_by_client', 'follow_up_off') THEN 'stopped' "
    "WHEN EXISTS (SELECT 1 FROM follow_up_run_events t WHERE t.run_id = r.id "
    "  AND t.kind = 'call' AND t.result = 'answered') THEN 'other' "
    "WHEN r.end_reason IN ('finished', 'max_days') THEN 'no_answer' ELSE 'other' END)"
)

#: Whether the run `r` reached what its Follow-up is for: one answer for the list, a Follow-up's own
#: numbers and each run, so `booked` and `goal` of `/now` add up to it. A booking, a call that
#: reached the goal by the one rule of calls (`crm/goal_reached`), a won person, or a step its owner
#: marked as the goal. It counts people who went through, where that rule counts calls.
RUN_GOAL_SQL: Final = (
    f"(CASE WHEN r.ended_at IS NULL THEN r.goal_reached ELSE {HOW_SQL} IN ('booked', 'goal') END)"
)

__all__ = ["HOWS", "HOW_SQL", "RUN_GOAL_SQL", "How"]
