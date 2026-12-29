"""Several changes on one card, confirmed together (D-1316).

A person who asks for three things used to get one card, "Confirm this one first, then ask me
for the rest", and two more questions to type. Now Pip prepares them in one answer and the card
lists each with a tick; one press makes the ticked ones, in order.

NOTHING IS MADE BY THIS MODULE THAT ONE CARD WOULD NOT MAKE. Every change keeps its own signed
token (`write_tools.plan_write`), and `confirm_set` hands each to `write_tools.confirm`: the
same person and account check, permission, single use, executor, audit row and Undo, each in a
transaction of its own. So one that fails rolls back alone, and those before it stand.

WHAT STAYS ON A CARD OF ITS OWN: a change that calls or messages someone, spends money, needs an
emailed code, or is a plan over many records. Its cost and its consequence must not be one line
among several. That is inside the token's signature (`own_card`) and checked again here.

WHAT RUNS AFTER A FAILURE. A later change to the same thing is not tried: a rename that failed
because the campaign is gone says all there is to say about its hours. "The same thing" is read
from the tokens (`_things`): the ids each change names. Changes about other things go on.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final
from uuid import UUID

from apps.api.copilot import write_tools
from apps.api.copilot.schemas import (
    CopilotConfirmSetOut,
    CopilotProposalChange,
    CopilotProposalEvent,
    CopilotSetResult,
)
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session

log = get_logger(__name__)

#: Beside a card that shows one of several, when what is left cannot be named shortly.
MORE_CHANGES_LINE: Final = "Confirm this one first, then ask me for the rest."

_USED: Final = "copilot_proposal_already_used"
_GUARD_AWAY: Final = "copilot_confirm_unavailable"

NOT_IN_A_SET: Final = "This one is confirmed on a card of its own. Ask Pip for it again."
SKIPPED: Final = "Not tried, because an earlier change to the same thing was not made."
BROKE: Final = "Something went wrong on our side, and this change was not made. Ask Pip again."


@dataclass(frozen=True, slots=True)
class Prepared:
    """One change planned in this run and not shown yet."""

    proposal: CopilotProposalEvent
    #: The operator console confirms one change at a time, so its changes are all alone.
    alone: bool = False

    @property
    def own_card(self) -> bool:
        return self.alone or self.proposal.own_card

    def same_as(self, other: Prepared) -> bool:
        """The model proposed one change twice: what a person would read is the same."""
        mine, theirs = self.proposal, other.proposal
        return (mine.tool, mine.object_id, mine.title, mine.proposed) == (
            theirs.tool,
            theirs.object_id,
            theirs.title,
            theirs.proposed,
        )


def card_of(prepared: Sequence[Prepared], *, limit: int) -> tuple[CopilotProposalEvent, str]:
    """The one card for everything prepared, and the line saying what is not on it.

    The changes that can share a card go together, up to `limit`; only when none can does the
    first of the others get the card. One card at a time either way: two open cards are two
    sentences a person could agree to by pressing the wrong button."""
    together = [item for item in prepared if not item.own_card][:limit]
    if not together:
        return prepared[0].proposal, MORE_CHANGES_LINE if len(prepared) > 1 else ""
    first, *others = (item.proposal for item in together)
    card = first.model_copy(
        update={
            "more": [
                CopilotProposalChange.model_validate(other.model_dump(exclude={"more"}))
                for other in others
            ]
        }
    )
    left = [item.proposal.title for item in prepared if item not in together]
    if not left:
        return card, ""
    names = left[0] if len(left) == 1 else f"{', '.join(left[:-1])} and {left[-1]}"
    return card, f"Not on this card yet: {names}. Ask me for that next."


def heading_of(card: CopilotProposalEvent) -> tuple[str, str]:
    """A card's title and summary for the stored conversation (`transcript.suggested`)."""
    if not card.more:
        return card.title, card.summary
    titles = [card.title, *(change.title for change in card.more)]
    return f"{len(titles)} changes", "; ".join(titles) + "."


def _things(proposal: Any, *, tenant_id: UUID) -> frozenset[str]:
    """Every record id a change names: its own object and the ids among its arguments. Not the
    account's own: every account setting names it, and they are different things."""
    found = {proposal.object_id}

    def walk(value: object) -> None:
        if isinstance(value, Mapping):
            for item in value.values():
                walk(item)
        elif isinstance(value, list | tuple):
            for item in value:
                walk(item)
        elif isinstance(value, str) and len(value) == 36:
            try:
                found.add(str(UUID(value)))
            except ValueError:
                return

    walk(proposal.args)
    return frozenset(found - {"", str(tenant_id)})


async def confirm_set(
    tokens: Sequence[str], *, principal: Principal, tenant_id: UUID, ip: str | None
) -> CopilotConfirmSetOut:
    """Each ticked change through `write_tools.confirm`, in the card's order.

    Pressing twice, or again after the answer was lost, makes nothing twice: a token is spent
    once, and a spent one comes back as `already`. When the check that a token is unused cannot
    run and nothing has been made yet, the refusal is raised as it is for one change, so the
    card keeps its button."""
    actor = write_tools.actor_for(principal)
    results: list[CopilotSetResult] = []
    unmade: set[str] = set()
    for token in tokens:
        things: frozenset[str] = frozenset()
        try:
            if actor is not None:
                proposal = write_tools.verify_proposal(token, actor=actor)
                things = _things(proposal, tenant_id=tenant_id)
                if proposal.own_card:
                    unmade |= things
                    results.append(CopilotSetResult(status="failed", detail=NOT_IN_A_SET))
                    continue
                if things & unmade:
                    unmade |= things
                    results.append(CopilotSetResult(status="skipped", detail=SKIPPED))
                    continue
            async with tenant_session(tenant_id) as session:
                outcome = await write_tools.confirm(session, token, principal=principal, ip=ip)
        except ProblemError as refused:
            if refused.code == _GUARD_AWAY and not any(r.status == "done" for r in results):
                raise
            if refused.code == _USED:
                results.append(CopilotSetResult(status="already", detail=refused.detail))
                continue
            unmade |= things
            results.append(CopilotSetResult(status="failed", detail=_why(refused)))
            continue
        except Exception:
            # `confirm` rolled this one back and gave its token back; the others still stand on
            # their own. Ids only (hard rule 6).
            log.exception("copilot_set_change_failed", extra={"tenant_id": str(tenant_id)})
            unmade |= things
            results.append(CopilotSetResult(status="failed", detail=BROKE))
            continue
        results.append(CopilotSetResult(status="done", detail=outcome.detail, outcome=outcome))
    return CopilotConfirmSetOut(results=results)


def _why(problem: ProblemError) -> str:
    """A refusal's sentences for one row of the card: what is wrong and what to do."""
    return " ".join(part for part in (problem.detail, problem.remediation) if part)


__all__ = [
    "BROKE",
    "MORE_CHANGES_LINE",
    "NOT_IN_A_SET",
    "SKIPPED",
    "Prepared",
    "card_of",
    "confirm_set",
    "heading_of",
]
