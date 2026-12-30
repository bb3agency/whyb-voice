"""What a call came to, decided from facts (founder decision 6, 10 Oct 2026).

The client reads one word per call — `whyb_shared.extraction.OutcomeTag` — and the word
used to be the extraction model's own tag, defaulted to `resolved` whenever the model said
nothing usable. That is how a call that ended with a booked call back read "Resolved" and
the Follow up panel then refused to follow it up (first-call review F-4). The verdict is now
derived here, AFTER extraction, from things the platform holds:

1. the call never connected                    -> `missed`
2. they had something urgent and reached nobody -> `needs_you` (D-1380: a call back booked for
                                                   later does not answer it)
3. a call back was booked on this call          -> `call_back_booked` (always: a promise
                                                   made to a caller outranks every reading)
4. a hand-over reached a person                 -> `transferred`
5. a hand-over was tried and reached nobody     -> `needs_you`
6. the caller said no to what the call was for,
   and neither asked for a call back nor left
   the business something to do                 -> `answered`: dealt with, nothing is owed
7. a connected call too short to be a talk      -> `hung_up_early`
8. the caller asked for a call back nobody
   booked, or asked about something the agent
   could not handle, or the model read a need
   nobody met and did not put the next step on
   the caller or on nobody                      -> `needs_you`
9. the model read `answered` but wrote a next
   step that the BUSINESS must take              -> `needs_you`
10. the model read `hung_up_early` of a call the
   person talked on                             -> `needs_you` when the business owes a step,
                                                   else `answered`
11. the model read the conversation             -> its own hint
12. otherwise                                   -> None (unknown)

Unknown happens when no model reading was stored: the provider failed (`errors._model`, which
`workers/extraction_reread` reads again up to three times within a day of the call, D-841)
or its answer named no hint. What the call came to for the BUSINESS is a separate reading
(`calls.business_outcome`, D-836) and does not depend on this one.

A NO IS A CONVERSATION (D-1172). On the founder's call of 20 Dec 2026 the caller said they did not
want it, and the call read "hung up before saying what they wanted", which is on the list of people
owed a call. The refusal is the reading's own fact (`calls.refusal_reason`), so it is used in place
of the hint. A call too short for a talk in which they said no is one too.

"Very short" is a proxy: the engines report HOW a call ended, never WHICH PARTY hung up, so
`hung_up_early` is a connected call under `HUNG_UP_EARLY_S` in which the caller said at most
one thing. A model reading `hung_up_early` on a longer call (a wrong number that took a
minute to discover) is kept, because the model saw the words.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final, get_args

from whyb_shared.extraction import (
    OUTCOME_HINTS,
    SAID_NO,
    NextStepBy,
    OutcomeHint,
    OutcomeTag,
)

from apps.api.core.settings import get_settings
from apps.api.insights.detection import about_the_line

#: Every outcome a client can see, in the order the call list explains them.
OUTCOME_TAGS: Final[tuple[OutcomeTag, ...]] = get_args(OutcomeTag)

#: A connected call shorter than this, in which the caller spoke at most once, ended before
#: a conversation did. Twenty seconds is the AI notice plus one exchange.
HUNG_UP_EARLY_S: Final = 20

#: The `calls.status` values that mean the phone was answered by somebody.
CONNECTED_STATUSES: Final = frozenset({"completed"})

#: The `handoff_attempts.outcome` that means a person picked up.
HANDOFF_CONNECTED: Final = "connected"

#: The two-step deprecation map (hard rule 8): what a stored pre-10-Oct value means now.
#: `needs_follow_up` maps to `needs_you`; the migration upgrades it to `call_back_booked`
#: where a call back row proves one. `dropped` named both "nothing said" and "never
#: connected"; the migration splits it on `calls.status` and this reader cannot, so it
#: takes the connected reading.
LEGACY_TO_CURRENT: Final[dict[str, OutcomeTag]] = {
    "resolved": "answered",
    "needs_follow_up": "needs_you",
    "transferred": "transferred",
    "dropped": "hung_up_early",
}


@dataclass(frozen=True, slots=True)
class CallFacts:
    """What the platform knows about one call once the pipeline has run. No PII."""

    status: str
    duration_s: int | None
    caller_turns: int
    callback_booked: bool
    #: `handoff_attempts.outcome` for this call, or None when the agent never handed over.
    handoff_outcome: str | None
    #: The extraction model's reading, None when no model read the call.
    hint: OutcomeHint | None
    callback_requested: bool
    out_of_scope: bool
    #: The reading wrote a next step (`calls.next_step`). The prompt asks for "" when
    #: nothing is left to do.
    next_step_due: bool = False
    #: Who acts on that step (`calls.next_step_by`); None for a reading from before it was
    #: asked, which keeps the older rule that any written step is the business's.
    next_step_by: NextStepBy | None = None
    #: The caller refused what the call was for (`whyb_shared.extraction.said_no`).
    refused: bool = False
    #: The person gave more answers than a call hung up early has (`talked_through`).
    talked: bool = False
    #: They had something urgent and were put through to nobody (`crm/step_progress.UrgentReading`).
    urgent_waiting: bool = False


#: "Needs you" means a person in the business must act. A step that waits on the caller
#: ("they will WhatsApp if stuck") or on nobody is not one, and reading every written step
#: as the owner's put "Needs you" on a call with nothing to do (4 Nov 2026 call review).
def _business_must_act(facts: CallFacts) -> bool:
    return facts.next_step_due and facts.next_step_by in (None, "business")


def talked_through(said: Iterable[str]) -> bool:
    """Whether the other side's lines are a conversation: more of them than
    `hung_up_early_max_answers`, a hello or a word about the line not counted."""
    answers = sum(1 for line in said if line.strip() and not about_the_line(line))
    return answers > get_settings().hung_up_early_max_answers


def derive_outcome(facts: CallFacts) -> OutcomeTag | None:
    """The client-facing outcome, by the precedence in the module docstring."""
    if facts.status not in CONNECTED_STATUSES:
        return "missed"
    if facts.urgent_waiting:
        return "needs_you"
    if facts.callback_booked:
        return "call_back_booked"
    if facts.handoff_outcome == HANDOFF_CONNECTED:
        return "transferred"
    if facts.handoff_outcome is not None:
        return "needs_you"
    if facts.refused and facts.caller_turns and not facts.callback_requested:
        # A step the business must take was raised by the call itself (`settled_next_step`): they
        # may want nothing more of the offer and still be owed an answer about something else.
        owed = facts.next_step_due and facts.next_step_by == "business"
        return "needs_you" if owed else "answered"
    short = facts.duration_s is not None and facts.duration_s < HUNG_UP_EARLY_S
    if short and facts.caller_turns <= 1:
        return "hung_up_early"
    if facts.callback_requested or facts.out_of_scope:
        return "needs_you"
    if facts.hint == "needs_you":
        # The same reading saying the step is the caller's, or that nothing is left, is the
        # more specific answer: the hint is one word, the owner of the step is the question
        # this verdict exists to answer.
        return "answered" if facts.next_step_by in ("caller", "nobody") else "needs_you"
    # `transferred` from the model alone is not a fact we hold: no hand-over row says a
    # person picked up, so the caller is still owed one.
    if facts.hint == "transferred":
        return "needs_you"
    # `answered` means nothing is left open, and the same reading naming a next step says
    # something is. The two cannot both be true, and the costly error is the one that tells
    # an owner nothing is due: a call that agreed a site visit read "Answered, no follow-up
    # is due" beside "Next step: confirm the site visit" (25 Oct 2026, D-887).
    if facts.hint == "answered" and _business_must_act(facts):
        return "needs_you"
    # "Hung up before saying what they wanted" of a call five minutes long (27 Dec 2026): the
    # reading is of how it ended, and a call read so is also rung again.
    if facts.hint == "hung_up_early" and facts.talked:
        return "needs_you" if _business_must_act(facts) else "answered"
    return facts.hint


#: `SAID_NO` as SQL, typed out so only our own text reaches the string (`scripts/check_raw_sql`);
#: the check keeps the two spellings one fact.
_SAID_NO_SQL: Final = "('already_has', 'no_trust', 'not_interested', 'other', 'price')"
if "(" + ", ".join(f"'{reason}'" for reason in sorted(SAID_NO)) + ")" != _SAID_NO_SQL:
    raise RuntimeError("_SAID_NO_SQL no longer spells SAID_NO")


def said_no_sql(alias: str) -> str:
    """True or false, never NULL, for a `calls` row `alias` whose caller said no. For the readers
    that ring people: a call read before D-1172 still carries `hung_up_early` beside its refusal."""
    return f"(COALESCE({alias}.refusal_reason, '') IN {_SAID_NO_SQL})"


def unserved_sql(alias: str) -> str:
    """`whyb_shared.events.CallEnding.unserved` for the `calls` row `alias`: a fault of ours ended
    it before the agent had said a word. True or false, never NULL."""
    return (
        f"(COALESCE({alias}.ending ->> 'agent_spoke', '') = 'false' "
        f"AND (COALESCE({alias}.ending ->> 'how', '') = 'provider_failed' "
        f"OR COALESCE({alias}.ending ->> 'cut_short', '') = 'true'))"
    )


def being_written_sql(alias: str) -> str:
    """The `calls` row `alias`, known to be over, may yet turn out to have been no conversation:
    what it came to is not written. Past half an hour nobody will say that the person hung up at
    once, and it stands as one. True or false, never NULL."""
    return (
        f"({alias}.outcome_tag IS NULL AND {alias}.played_s IS NULL "
        f"AND {alias}.updated_at >= now() - interval '30 minutes')"
    )


def normalise(stored: str | None) -> OutcomeTag | None:
    """A stored `calls.outcome_tag` as the current vocabulary. Unknown values read as None."""
    if stored is None:
        return None
    if stored in OUTCOME_TAGS:
        return stored
    return LEGACY_TO_CURRENT.get(stored)


def hint_of(raw: object) -> OutcomeHint | None:
    """A model's `outcome_tag` answer, if it is one of the hints; legacy words mapped.

    "Needs you", "needs-you" and "NEEDS_YOU" are the same answer: a model that writes the
    word the way a person would still said it.
    """
    if not isinstance(raw, str):
        return None
    value = re.sub(r"[\s\-]+", "_", raw.strip().lower())
    if value in OUTCOME_HINTS:
        return value
    mapped = LEGACY_TO_CURRENT.get(value)
    return mapped if mapped in OUTCOME_HINTS else None


__all__ = [
    "CONNECTED_STATUSES",
    "HANDOFF_CONNECTED",
    "HUNG_UP_EARLY_S",
    "LEGACY_TO_CURRENT",
    "OUTCOME_TAGS",
    "CallFacts",
    "derive_outcome",
    "hint_of",
    "normalise",
    "said_no_sql",
    "talked_through",
    "unserved_sql",
]
