"""What the product counts as a lead: the one definition every lead count and rate reads.

Every person called or calling gets a row in `leads`, so a row is a contact, a potential
lead, and not a lead. A LEAD is a person whose record reached interested, hot or won: they
showed interest. This is how an ad platform counts leads: Meta's "Leads (form)" is the form
responses people submitted, not everyone who saw the ad, and its cost per lead is spend over
those. The Leads screen keeps listing every contact by status; a COUNT or a RATE that says
"leads" comes from here, and one that means everyone says "people".

WHEN A PERSON BECAME A LEAD is the first `status_change` timeline row into the band. Both
writers of a status move write that row in the same transaction: the after-call rules
(`workers/pipeline._advance_lead_status`) and a person (`crm/service.set_lead_status`).
`status_set_at` is not the date: every later move (interested to hot, or a person's lost)
rewrites it, which would file one lead under several windows or drop it. A lead that later
fell out of the band (marked lost) still became a lead on that day, as a submitted form stays
a lead after the sale is lost, so each person is counted once, on one day, and a total of
leads is the same set with no window. A row standing in the band with no such timeline row
is dated by `status_set_at`, else `created_at`, rather than left out.

A TEST CALL NEVER MAKES A LEAD (founder, 5 Nov 2026). A test call is the owner ringing their
own agent; counting it would lower cost per lead with the owner's own enthusiasm. The
after-call rules move a lead on a test call like on any other (the timeline stays true), so
the exclusion is here, in the one definition, rather than in each reader: a move the
after-call rules made (`by = after_call_rules`) counts only when the call that caused it,
named by the move's `call_id`, was a real call. A person's own move counts whatever calls
came before it, because a person chose it. A move written before moves named their call
counts once the lead has had a real call at or before it; that rule let a test call to a
number that had once had a real call move it to Goal reached.

A MOVE TAKEN BACK NEVER HAPPENED. The mark and its undo both carry `undone`
(`crm/service.set_lead_status`), and neither makes or dates a lead.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final, get_args

from apps.api.crm.schemas import LeadStatus

#: The statuses that make a contact a lead.
LEAD_BAND: Final[tuple[LeadStatus, ...]] = ("interested", "hot", "won")

#: The statuses of a lead that reached the business's goal: `hot` is set when a call ends on
#: an outcome the business marked as its goal (D-836, `analytics/proof.reaches_goal`) or by a
#: person, and `won` lies past it. Every "reached a goal" count reads this.
GOAL_BAND: Final[tuple[LeadStatus, ...]] = ("hot", "won")

#: What an owner reads for the `hot` stage. `hot` is the platform's internal key and a sales
#: word: a business that sells nothing (an app calling its registered users) has no "hot
#: lead", so no client-facing text says it. "Goal reached" is true for every business, and
#: the specific goal is named by the business's own outcome label wherever one call is meant.
GOAL_STAGE_NAME: Final = "Goal reached"

#: Every stage key, in ladder order. The keys are what rules, counts and filters read; a
#: business renames only what its owner and staff read (`clean_stage_labels`).
STAGE_KEYS: Final[tuple[str, ...]] = get_args(LeadStatus)
#: A stage's own name is a tab, a badge and a CSV cell: one short line.
STAGE_LABEL_MAX_CHARS: Final = 30

#: Built by joining quoted literals rather than `repr(LEAD_BAND)`: the same text, but one
#: `scripts/check_raw_sql.py` can trace to literals in this file, where `repr()` of a value
#: is text it cannot vouch for.
_BAND_SQL: Final = "(" + ", ".join(f"'{status}'" for status in LEAD_BAND) + ")"

#: Every lead of the session's account, one row each: `id`, `agent_id`, `first_call_id`,
#: `status`, `became_lead_at`. A derived table: `FROM {BECAME_LEADS_SQL} AS bl WHERE
#: bl.became_lead_at >= :start AND bl.became_lead_at < :end`. RLS on `leads` and
#: `lead_events` scopes it; the timeline read is one grouped pass over the account's
#: status moves (`ix_lead_events_status_moves`), joined by hash rather than probed per lead.
#: A call that is not a test call: not a free-trial call and not a paid test call (D-697,
#: D-859), the same predicate `analytics/service.CALLS_IN_RANGE` leaves test calls out by.
#: Nor our own check that a forwarded number reaches the agent (D-746), which nobody made.
REAL_CALL_SQL: Final = "NOT (c.trial_call OR c.paid_test_call) AND c.forwarding_test_id IS NULL"

#: The account's test calls, by the three partial indexes that hold only them. A call is never
#: deleted, so "not one of these" is "a real call" without reading every call there is.
_TEST_CALLS = (
    "(SELECT t.id FROM calls t WHERE t.trial_call "
    "UNION SELECT t.id FROM calls t WHERE t.paid_test_call "
    "UNION SELECT t.id FROM calls t WHERE t.forwarding_test_id IS NOT NULL)"
)

#: The timeline's moves (`m`) into the stages `{band}` names, each beside the test call that
#: caused it, if one did (`tc`). The call's id is read out of the payload in a step of its own
#: (`OFFSET 0`): that cast is not leakproof, so under row security it may not run inside a
#: join's index condition. Only a move the after-call rules made names a call to look at.
_MOVES = (
    "(SELECT e.lead_id, e.created_at, e.payload ->> 'by' = 'after_call_rules' AS after_call, "
    "CASE WHEN e.payload ->> 'by' = 'after_call_rules' "
    "THEN CAST(e.payload ->> 'call_id' AS uuid) END AS call_id "
    "FROM lead_events e WHERE e.type = 'status_change' AND {band} "
    "AND e.payload ->> 'undone' IS NULL OFFSET 0) m "
    f"LEFT JOIN {_TEST_CALLS} tc ON tc.id = m.call_id"
)

#: A move a test call did not make: a person's own, or the after-call rules' for a real call.
#: One from before moves named their call asks for a real call at or before it.
_REAL_MOVE = (
    "(m.after_call IS NOT TRUE OR (m.call_id IS NOT NULL AND tc.id IS NULL) "
    "OR (m.call_id IS NULL AND EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = m.lead_id "
    f"AND c.created_at <= m.created_at AND {REAL_CALL_SQL})))"
)

#: When the account first reached its goal, the owner's own test calls left out. Bind
#: `:goal` to `GOAL_BAND`.
FIRST_GOAL_SQL: Final = (
    "SELECT min(m.created_at) FROM "
    + _MOVES.format(band="e.payload ->> 'status' = ANY(:goal)")
    + f" WHERE {_REAL_MOVE}"
)

#: For a lead `l` at the goal stage: the business itself put their booking down (typed, on a list
#: or in its own calendar) since they reached it, which is what moved them there or what answered
#: it. Nobody waits for a follow-up then. A booking made on a call is news, and stays. One that is
#: cancelled answers nobody: its person waits again (D-1359), unless another of theirs stands.
BOOKED_BY_THE_BUSINESS_SQL: Final = (
    "EXISTS (SELECT 1 FROM appointments ap WHERE ap.lead_id = l.id AND ap.source <> 'call' "
    "AND ap.state <> 'cancelled' "
    "AND ap.updated_at >= COALESCE(l.status_set_at, l.updated_at))"
)

BECAME_LEADS_SQL: Final = (
    "(SELECT l.id, l.agent_id, l.first_call_id, l.status, "
    "COALESCE(r.reached_at, l.status_set_at, l.created_at) AS became_lead_at "
    "FROM leads l LEFT JOIN ("
    f"SELECT m.lead_id, min(m.created_at) FILTER (WHERE {_REAL_MOVE}) AS reached_at FROM "
    + _MOVES.format(band=f"e.payload ->> 'status' IN {_BAND_SQL}")
    + " GROUP BY m.lead_id) r ON r.lead_id = l.id "
    # A row standing in the band with no timeline move into it (written before the timeline
    # existed) still counts; one whose only moves in were test calls' does not.
    "WHERE l.deleted_at IS NULL AND (r.reached_at IS NOT NULL OR ("
    f"l.status IN {_BAND_SQL} AND r.lead_id IS NULL)))"
)

#: The people at the goal stage who wait for the business: what Home, Improve and Pip count, and
#: the list their links open (`crm/lens`, `waiting`).
WAITING_FOR_US_SQL: Final = (
    f"(SELECT l.id FROM {BECAME_LEADS_SQL} AS bl JOIN leads l ON l.id = bl.id "
    f"WHERE l.status = 'hot' AND NOT {BOOKED_BY_THE_BUSINESS_SQL})"
)


def lead_source_of_call(*, direction: str, trial: bool, campaign: bool) -> str:
    """How a lead came to us, from the call that created it (`crm/models.LEAD_SOURCES`).

    `test_call` for a test call, a free trial's or a paying owner's own (founder decision 7,
    D-859), `campaign` only for a campaign dial, `outbound_call` for any other call we placed (a
    call back, the "call this lead" button)."""
    if trial:
        return "test_call"
    if direction == "inbound":
        return "inbound_call"
    return "campaign" if campaign else "outbound_call"


__all__ = [
    "BECAME_LEADS_SQL",
    "BOOKED_BY_THE_BUSINESS_SQL",
    "FIRST_GOAL_SQL",
    "GOAL_BAND",
    "GOAL_STAGE_NAME",
    "LEAD_BAND",
    "REAL_CALL_SQL",
    "STAGE_KEYS",
    "STAGE_LABEL_MAX_CHARS",
    "WAITING_FOR_US_SQL",
    "clean_stage_labels",
    "default_stage_name",
    "goal_reached_words",
    "lead_source_of_call",
    "stage_name",
]


def default_stage_name(status: str) -> str:
    """The platform's name for a stage: its word capitalised, `hot` as `GOAL_STAGE_NAME`."""
    return GOAL_STAGE_NAME if status == "hot" else status.replace("_", " ").capitalize()


def clean_stage_labels(
    labels: Mapping[str, object] | None, suggested: Mapping[str, str] | None = None
) -> dict[str, str]:
    """A business's own stage names, keyed by stage, as stored and served. Unknown keys,
    blanks and a name the stage reads by anyway are dropped (no override): the platform's, or
    the one `suggested` for this business (`crm.stage_labels.suggested_stages`). Each name is
    one line cut to `STAGE_LABEL_MAX_CHARS`; a name another stage already reads by is dropped,
    so two tabs never read the same. The web's `stageLabel` reads the result."""
    defaults = {key: (suggested or {}).get(key) or default_stage_name(key) for key in STAGE_KEYS}
    out: dict[str, str] = {}
    taken: set[str] = set()
    for key in STAGE_KEYS:
        raw = (labels or {}).get(key)
        if not isinstance(raw, str):
            continue
        label = " ".join(raw.split())[:STAGE_LABEL_MAX_CHARS].strip()
        if not label or label == defaults[key]:
            continue
        folded = label.casefold()
        clashes = {name.casefold() for other, name in defaults.items() if other != key}
        if folded in clashes or folded in taken:
            continue
        taken.add(folded)
        out[key] = label
    return out


def stage_name(status: str, labels: Mapping[str, str] | None = None) -> str:
    """A stage as this business reads it: its own name when it has one (`labels`, from
    `crm.stage_labels.stage_labels`), else the platform's. The web's `stageLabel` spells the
    same mapping for the screens."""
    named = (labels or {}).get(status)
    return named or default_stage_name(status)


def goal_reached_words(labels: Mapping[str, str] | None = None) -> str:
    """What "reached the goal" says after a count or a name: "reached a goal" while the
    business has not named its goal stage, else "at App installed"."""
    named = (labels or {}).get("hot")
    return f"at {named}" if named else "reached a goal"
