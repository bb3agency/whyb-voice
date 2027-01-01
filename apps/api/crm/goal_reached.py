"""Did this call reach the goal? The one answer, for every figure that counts such calls: Improve's
comparison and its week's note, what each result cost (Improve, Billing, Home), Performance and Pip.

A call reached the goal when somebody picked it up and any of these holds:

- **a booking was made on it** that still stands. A booking is this business's goal stage wherever
  it is made (`appointments/service._move_lead`).
- **it ended as an outcome its campaign or line marks as the goal**, unless the same call was judged
  not to meet the campaign's goal: the rule the person's stage is raised by
  (`workers/pipeline.after_call_status`). An Inbound line has no goal to be judged against, so this
  is how its calls reach one.
- **it was judged to meet its campaign's goal**, for a campaign whose goal is in words no outcome of
  its list says.

Counting only the judged calls leaves every Inbound line at none; only the outcomes, every campaign
whose goal is its own sentence. A PERSON standing at the goal stage is another thing
(`lead_definition.GOAL_BAND`): a person can be put there by hand, and one person may reach a goal on
two calls. "Done" on a campaign's people (`campaigns/sorted_people`) is this rule too, but for a
goal judged met in words no outcome says, after which the person may still wait to be called.
"""

from __future__ import annotations

from typing import Final

from whyb_shared.business_outcomes import PAST_STARTING_OUTCOMES, STARTING_OUTCOMES

# A job with no list of its own is read against the starting set, and a call read before the list
# was drafted keeps its key. Neither set has a goal, so only a job's own list can say one.
assert not any(o.lead_status == "hot" for o in (*STARTING_OUTCOMES, *PAST_STARTING_OUTCOMES))


def _goal_outcomes(table: str) -> str:
    return (
        f"SELECT j.id, o.item ->> 'key' FROM {table} j CROSS JOIN LATERAL jsonb_array_elements("
        "CASE WHEN jsonb_typeof(j.business_outcomes) = 'array' THEN j.business_outcomes "
        "ELSE '[]'::jsonb END) AS o(item) WHERE o.item ->> 'lead_status' = 'hot'"
    )


#: Every (job, outcome key) of the account that is a goal, read once for a whole statement. The
#: agents' own lists are for a call of no job (`call_outcomes.CALL_OUTCOMES_SQL`).
_GOALS_SQL: Final = (
    f"{_goal_outcomes('campaigns')} UNION ALL {_goal_outcomes('inbound_lines')} "
    f"UNION ALL {_goal_outcomes('agents')}"
)

#: The calls a booking that still stands was made on. Read once as well: no index leads from a call
#: to its booking.
_BOOKED_SQL: Final = (
    "SELECT made.source_call_id FROM appointments made "
    "WHERE made.source_call_id IS NOT NULL AND made.state <> 'cancelled'"
)


def _job(alias: str) -> str:
    return f"COALESCE({alias}.campaign_id, {alias}.inbound_line_id, {alias}.agent_id)"


def reached_goal_sql(alias: str) -> str:
    """True or false, never NULL, for the `calls` row `alias`."""
    return (
        f"COALESCE({alias}.status = 'completed' AND ("
        f"{alias}.goal_reached = 'yes' OR {alias}.id IN ({_BOOKED_SQL}) "
        f"OR ({alias}.business_outcome IS NOT NULL AND {alias}.goal_reached IS NULL "
        f"AND ({_job(alias)}, "
        f"{alias}.business_outcome) IN ({_GOALS_SQL}))), false)"
    )


def goal_known_sql(alias: str) -> str:
    """Whether it is known if the `calls` row `alias` reached its goal: what "N of M" divides by.

    Beside the calls that reached it, one judged yes or no, and one nobody judged that was sorted
    by a list that marks a goal. Without the last, an Inbound line's calls that ended another way
    would be in neither number and every line would read "4 of 4"."""
    return (
        f"({reached_goal_sql(alias)} OR COALESCE({alias}.status = 'completed' AND ("
        f"{alias}.goal_reached IN ('yes', 'no') "
        f"OR ({alias}.goal_reached IS NULL AND {alias}.business_outcome IS NOT NULL "
        f"AND {_job(alias)} IN (SELECT g.id FROM ({_GOALS_SQL}) AS g(id, key)))), false))"
    )


def has_goal_sql(alias: str) -> str:
    """Whether the `calls` row `alias` had a goal to reach: its campaign's own sentence, an outcome
    its campaign's, line's or agent's list marks as one, or a goal it did reach (a booking)."""
    return (
        f"({reached_goal_sql(alias)} "
        f"OR EXISTS (SELECT 1 FROM campaigns g WHERE g.id = {alias}.campaign_id "
        "AND g.goal IS NOT NULL) "
        f"OR COALESCE({_job(alias)} IN (SELECT g.id FROM ({_GOALS_SQL}) AS g(id, key)), false))"
    )


#: One `calls` row, aliased `c`.
REACHED_GOAL_SQL: Final = reached_goal_sql("c")

__all__ = ["REACHED_GOAL_SQL", "goal_known_sql", "has_goal_sql", "reached_goal_sql"]
