"""Everything standing between one organisation and operating, in one answer.

WHY THIS EXISTS. Every condition below already had a gate. None of them had a SCREEN:
`launch_blockers` renders them the moment somebody presses Launch, `check_dispatch`
renders one of them on a disabled button, and a client who has not yet built a campaign
had no way to find out that their DLT entity was never linked or that their identity
check is waiting on a human. The worst moment to learn what a launch needs is while pressing
Launch.

THE SET IS THE ORGANISATION-LEVEL ONE, DELIBERATELY, AND THE LINE IS NOT ARBITRARY.
`launch_blockers` composes two families: facts about the TENANT (its account status, its
verification, its registrations, its money, its agreements) and facts about ONE CAMPAIGN
(its template, its number, its contact list, its agent). Only the first family belongs
here — a campaign's own template is answered on the campaign screen, where the campaign
is. Rendering `dlt_template_missing` on an account screen would name a to-do item that
belongs to a thing this page cannot see.

The one exception is the national preference scrub, which IS per campaign, and it is here
as a COUNT (`campaigns_awaiting_scrub`) because the founder asked for it and because the
client's action does not vary by campaign: they cannot scrub anything — it is ours to run
— so "two of your campaigns are waiting on us" is the whole of the actionable fact.

EVERY REASON COMES FROM THE PREDICATE THAT ALREADY OWNS IT. This module composes
`account_stopped_blocker`, `kyc_blocker`, `outbound_pledge_blocker`, `spend_capped`,
`credits_exhausted`,
`legal.service.agreements_blocker` and the platform halt — the same functions the gates
call, returning the same `(rule, reason)` pairs. Nothing here re-derives a verdict, for the
reason `lib/api/aiQuota.ts` states one level up: a second implementation of a compliance
answer is two answers that disagree on the day it matters.

WHAT THIS MODULE ADDS is the two things the pairs never carried — a TITLE naming the
condition, and WHOSE MOVE it is. `ROW_COPY` below is that layer, keyed by rule name, and
`tests/legal_agreements_test.py` asserts every key is a rule the code really emits (it
reads `scripts.check_docs_drift.emitted_rule_names`, the same vocabulary SEC-COMP §3 is
checked against) so a rename cannot leave a screen explaining a rule that no longer exists.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, day_words

from apps.api.billing.caps import limit_is_theirs, read_caps, read_spend_counters
from apps.api.billing.dispute_hold import DISPUTE_HOLD_REASON, dispute_hold_active
from apps.api.billing.platform_fee import (
    PLATFORM_FEE_PAUSE_REASON,
    PLATFORM_FEE_RULE,
    platform_fee_paused,
)
from apps.api.compliance.autodialer import (
    A2P_DECLARATION_MISSING_RULE,
    a2p_declaration_blocker,
    enforced_from,
    enforcement_active,
    outbound_in_use,
    outbound_presented_numbers,
)
from apps.api.compliance.kyc import SENT_BACK, read_kyc
from apps.api.compliance.preference_scrub import campaigns_awaiting_scrub
from apps.api.compliance.regulated_caller import (
    REGULATED_NUMBER_REMEDIATION,
    REGULATED_NUMBER_RULE,
    account_regulated_blocker,
)
from apps.api.compliance.service import (
    NO_CREDITS_REASON,
    SPEND_CAP_REASON,
    account_stopped_blocker,
    credits_exhausted,
    kyc_rule,
    outbound_pledge_blocker,
    spend_capped,
)
from apps.api.core.loadshed import PlatformStatus
from apps.api.core.owner_text import ist_day
from apps.api.legal import catalogue
from apps.api.legal import service as legal_service

#: Whose move it is: something this client can act on, something WHYB Voice must do, or
#: `outside`, which neither can do today.
#:
#: `outside` exists for the national preference scrub. It is made by a registered
#: telemarketer on an access provider's DLT platform, and D-692 records that WHYB Voice does not
#: register as one; whether promotional calls may go out without one is an open legal
#: question (docs/ROADMAP.md, D-692). Filing it as `whyb` told an operator it was theirs
#: to clear, with a button, when no operator can honestly perform the check.
Actor = Literal["client", "whyb", "outside"]


@dataclass(frozen=True, slots=True)
class ReadinessRow:
    """One thing standing in the way, in the three parts a client needs."""

    rule: str
    #: What the condition IS, as a heading. Never a restatement of the reason.
    title: str
    #: WHY it is in the way — the gate's own sentence, verbatim.
    reason: str
    #: WHOSE move.
    actor: Actor
    #: WHAT clears it. The client's next action, or what we are doing about it.
    next_step: str


@dataclass(frozen=True, slots=True)
class _Copy:
    title: str
    actor: Actor
    next_step: str


#: `rule -> (title, whose move, what clears it)`.
#:
#: Only the ORGANISATION-level rules are here; the campaign-level ones are the campaign
#: screen's. A rule this map does not know still renders — see `_row` — because a screen
#: that silently dropped a live blocker would tell a client they are ready when they are
#: not.
ROW_COPY: dict[str, _Copy] = {
    legal_service.AGREEMENTS_RULE: _Copy(
        title="Agreements not accepted",
        actor="client",
        next_step=(
            "The account owner reads each agreement and accepts it on this screen. "
            "Nobody else can accept for them: not another admin here, and not WHYB Voice."
        ),
    ),
    "big_red_switch": _Copy(
        title="Outgoing calls are halted for every client",
        actor="whyb",
        next_step=(
            "Nothing to do at your end. Our operations team has stopped all outgoing "
            "calls across the platform and will release them. Calls coming in are "
            "unaffected."
        ),
    ),
    "account_closed": _Copy(
        title="This account is closed",
        actor="whyb",
        next_step="Talk to us before doing anything else — nothing on this screen will help.",
    ),
    "account_suspended": _Copy(
        title="This account is suspended",
        actor="whyb",
        next_step=(
            "Talk to us; outgoing calls stay stopped until we lift the "
            "suspension. Calls coming in are still answered."
        ),
    ),
    "account_missing": _Copy(
        title="We could not confirm this account",
        actor="whyb",
        next_step="Contact support. Outgoing calls stay stopped until we can read the account.",
    ),
    "kyc_missing": _Copy(
        title="Business not verified",
        actor="client",
        next_step=(
            "Open Verify your business: add the business details and certificate, then "
            "verify the owner's identity."
        ),
    ),
    "kyc_digilocker_required": _Copy(
        title="DigiLocker verification requested",
        actor="client",
        next_step=(
            "Open Verify your business and complete DigiLocker. Outgoing calls resume as "
            "soon as it is done. Incoming calls are not affected."
        ),
    ),
    REGULATED_NUMBER_RULE: _Copy(
        title="Outgoing calls need a 1600 number",
        actor="whyb",
        next_step=REGULATED_NUMBER_REMEDIATION,
    ),
    # D-941. The reason already says incoming calls still work; these say what to do.
    "a2p_declaration_missing": _Copy(
        title="Calling numbers not confirmed",
        actor="client",
        next_step="Confirm your calling numbers on Verify your business.",
    ),
    "a2p_declaration_not_yet_effective": _Copy(
        title="Calling numbers confirmed from a later date",
        actor="client",
        next_step="Nothing to fix. Calls can start on that date.",
    ),
    "a2p_number_undeclared": _Copy(
        title="A calling number is not confirmed",
        actor="client",
        next_step="Add the number to your calling numbers on Verify your business.",
    ),
    "outbound_pledge_missing": _Copy(
        title="No-cold-calls pledge not accepted",
        actor="client",
        next_step="The account owner reads and accepts the pledge on Verify your business.",
    ),
    "outbound_pledge_outdated": _Copy(
        title="No-cold-calls pledge updated",
        actor="client",
        next_step="The account owner reads and accepts the new version on Verify your business.",
    ),
    "kyc_not_verified": _Copy(
        title="Business papers in review",
        actor="whyb",
        next_step="Nothing to do at your end. We have the papers and will tell you the outcome.",
    ),
    "tm_registration_missing": _Copy(
        title="WHYB Voice's telemarketer registration",
        actor="whyb",
        next_step=(
            "Nothing to do at your end. This is our own registration with an access "
            "provider, and no client can place campaign calls until it is live."
        ),
    ),
    "pe_registration_missing": _Copy(
        title="Your DLT registration",
        actor="client",
        next_step=(
            "Register your business as a Principal Entity on an access provider's DLT "
            "platform, then send us the registration id and we will record it. The "
            "Verify your business page shows it once it is on file."
        ),
    ),
    "pe_registration_not_active": _Copy(
        title="Your DLT registration is not active",
        actor="client",
        next_step=(
            "The Verify your business page shows what the registrar says. A suspended or "
            "rejected registration is settled with the registrar, not with us."
        ),
    ),
    "tm_link_not_active": _Copy(
        title="WHYB Voice is not authorised on your DLT account",
        actor="client",
        next_step=(
            "On your DLT platform, authorise WHYB Voice as your telemarketer. Until that "
            "link is active nobody may dial on your behalf, whatever else is in order."
        ),
    ),
    "spend_cap": _Copy(
        title="Monthly spending limit reached",
        actor="client",
        next_step=("Raise your spending limit on Billing, or wait for next month."),
    ),
    "payment_dispute": _Copy(
        title="A payment is disputed",
        actor="whyb",
        next_step="Nothing for you to do: we will email you once the dispute is resolved.",
    ),
    "platform_fee_overdue": _Copy(
        title="This month's platform fee is unpaid",
        actor="client",
        next_step="Pay the fee on the Billing page and outgoing calls resume at once.",
    ),
    "no_credits": _Copy(
        title="No calling credit left",
        actor="client",
        # NAMES THE SCREEN THAT HAS THE BUTTON, and it used to name the wrong one: the
        # top-up form was on "Calling credit" while Usage was the month's charges and
        # could not take a payment. Both are on Billing now (D-525), which
        # is why this says the SCREEN and not the tab — the Credits tab is where the
        # button is, and the screen opens on Overview, which carries it too.
        #
        # ⚠ THE SECOND CLAUSE USED TO READ "incoming calls are answered throughout", which
        # D-521 was right about and D-551 made FALSE: a wallet at zero now silences inbound
        # answering too, and a caller hears a short apology. A readiness screen that tells a
        # client their phone is still being answered while it is not is the worst place in
        # the product to be out of date, so this now says both halves and matches
        # `crm/attention.BLOCK_REMEDIES["no_credits"]` fact for fact — a client must not get
        # two accounts of one event on two screens.
        next_step=(
            "Add credit on the Billing screen. Outgoing calls resume and your "
            "agents start answering incoming ones again as soon as the payment clears; "
            "until then callers hear a short apology."
        ),
    ),
    "national_dnd_scrub_missing": _Copy(
        title="Promotional campaigns are not available yet",
        actor="outside",
        next_step=(
            "A promotional campaign needs its list checked against the national do-not-call "
            "register, and that check is not available yet. Reminders and updates to your "
            "own customers can go out as a service campaign."
        ),
    ),
}

#: What a rule this module has never heard of renders as. It is deliberately OURS to
#: explain: if the platform cannot say whose move a refusal is, telling the client to go
#: and do something is worse than admitting we owe them the answer.
_UNKNOWN = _Copy(
    title="Something else is blocking outgoing calls",
    actor="whyb",
    next_step="Contact support with this screen open — we will say what this one is.",
)


#: The same rule when the limit reached is the one WE set: the client's own limit cannot go
#: above it, so "raise the cap" is a step they cannot take.
#: `kyc_not_verified` for papers we refused, or that lapsed: the next step is the business's own.
_PAPERS_SENT_BACK = _Copy(
    title="Business papers to send again",
    actor="client",
    next_step="Open Verify your business, put right what our review said, and send them again.",
)
_OUR_LIMIT = _Copy(
    title="Monthly spending limit reached",
    actor="whyb",
    next_step="Ask us to raise the limit on this account, or wait for the month to roll over.",
)


def _row(rule: str, reason: str, copy: _Copy | None = None) -> ReadinessRow:
    copy = copy or ROW_COPY.get(rule, _UNKNOWN)
    return ReadinessRow(
        rule=rule, title=copy.title, reason=reason, actor=copy.actor, next_step=copy.next_step
    )


@dataclass(frozen=True, slots=True)
class AccountReadiness:
    """What stands in this client's way, and the two reads it came from that its screen also
    shows. The console's frame asks for it on every opening, and working out which numbers an
    account calls from is a round of queries per calling agent and campaign, so each is read
    once and handed on."""

    rows: list[ReadinessRow]
    accepted: dict[str, legal_service.Acceptance]
    #: `a2p_readiness_row`'s answer: the row, and whether it blocks yet.
    declaration: tuple[ReadinessRow, bool] | None


async def readiness_rows(
    session: AsyncSession, *, tenant_id: UUID, platform: PlatformStatus
) -> list[ReadinessRow]:
    """`account_readiness`, for a caller that wants only what is in the way."""
    return (await account_readiness(session, tenant_id=tenant_id, platform=platform)).rows


async def account_readiness(
    session: AsyncSession, *, tenant_id: UUID, platform: PlatformStatus
) -> AccountReadiness:
    """Every organisation-level condition currently stopping this client's outbound.

    ORDERED THE WAY THE GATES ORDER THEIR REFUSALS, and for their reason rather than for
    tidiness: the platform halt and the account's own lifecycle outrank everything —
    telling a suspended client to top up is advice they cannot act on — then who we are
    allowed to dial as, then the agreements, then the money, then the per-campaign
    paperwork. `check_dispatch` and `launch_blockers` both compose in this sequence.

    Exhaustive rather than fail-fast, like `launch_blockers`: a client fixes a list, not
    one 422 at a time.
    """
    rows: list[ReadinessRow] = []

    # THE PLATFORM HALT IS PASSED IN, NOT READ HERE, and the reason is the connection pool
    # rather than tidiness. `get_platform_status` falls back to its own database session
    # when the cache misses, so a caller that had already opened one — the admin console
    # opens a tenant session to ask this on a client's behalf — held three at once against
    # a pool of two, and every request at that depth waited for a connection only another
    # request at that depth could release. A function handed a session should not open a
    # second one behind the caller's back.
    if platform.outbound_halted:
        rows.append(
            _row(
                "big_red_switch",
                "Our operations team has halted outgoing calls for every client.",
            )
        )

    stopped = await account_stopped_blocker(session, tenant_id=tenant_id)
    if stopped is not None:
        rows.append(_row(*stopped))

    regulated = await account_regulated_blocker(session, tenant_id=tenant_id)
    if regulated is not None and await outbound_in_use(session):
        rows.append(_row(*regulated))

    papers = await read_kyc(session, tenant_id=tenant_id)
    blocked_on_kyc = kyc_rule(papers)
    if blocked_on_kyc is not None:
        sent_back = blocked_on_kyc[0] == "kyc_not_verified" and papers.status in SENT_BACK
        rows.append(_row(*blocked_on_kyc, _PAPERS_SENT_BACK if sent_back else None))

    # D-692: the no-cold-calls pledge, where the DLT entity chain used to be.
    unpledged = await outbound_pledge_blocker(session, tenant_id=tenant_id)
    if unpledged is not None:
        rows.append(_row(*unpledged))

    declaration = await a2p_readiness_row(session, tenant_id=tenant_id)
    if declaration is not None and declaration[1]:
        rows.append(declaration[0])

    accepted = await legal_service.latest_acceptances(session, tenant_id=tenant_id)
    agreements = legal_service.agreements_refusal(accepted)
    if agreements is not None:
        rows.append(_row(*agreements))

    if await spend_capped(session, tenant_id=tenant_id):
        theirs = limit_is_theirs(
            await read_caps(session, tenant_id=tenant_id),
            await read_spend_counters(session, tenant_id=tenant_id),
        )
        rows.append(_row("spend_cap", SPEND_CAP_REASON, None if theirs else _OUR_LIMIT))
    # The dial gate's two outbound-only pauses, in its order (`account_dial_blockers`).
    if await dispute_hold_active(session, tenant_id=tenant_id):
        rows.append(_row("payment_dispute", DISPUTE_HOLD_REASON))
    if await platform_fee_paused(session, tenant_id=tenant_id):
        rows.append(_row(PLATFORM_FEE_RULE, PLATFORM_FEE_PAUSE_REASON))
    if await credits_exhausted(session, tenant_id=tenant_id):
        rows.append(_row("no_credits", NO_CREDITS_REASON))

    waiting = await campaigns_awaiting_scrub(session, tenant_id=tenant_id)
    if waiting:
        rows.append(
            _row(
                "national_dnd_scrub_missing",
                f"{waiting} promotional campaign{'s' if waiting != 1 else ''} "
                f"{'have' if waiting != 1 else 'has'} no current scrub against the "
                "national customer preference register.",
            )
        )

    return AccountReadiness(rows=rows, accepted=accepted, declaration=declaration)


def agreements_upcoming(accepted: dict[str, legal_service.Acceptance]) -> ReadinessRow | None:
    """New versions of agreements this account accepted before, to accept before their notice runs
    out (D-1230). None when there are none, or when one stops the account already."""
    today = datetime.now(IST).date()
    if legal_service.stopping_slugs(accepted, today=today):
        return None
    days = [
        by
        for spec in catalogue.DOCUMENTS
        if spec.blocking
        and spec.slug in accepted
        and (by := catalogue.accept_by(spec, accepted[spec.slug].document_version, today=today))
    ]
    if not days:
        return None
    return ReadinessRow(
        rule=legal_service.AGREEMENTS_RULE,
        title=f"Accept the updated agreements by {ist_day(min(days))}",
        reason=(
            "We have updated them. Your calls are not stopped before that day. After it, new "
            "outgoing calls wait until they are accepted."
        ),
        actor="client",
        next_step="The account owner reads what changed and accepts it on this screen.",
    )


async def a2p_readiness_row(
    session: AsyncSession, *, tenant_id: UUID
) -> tuple[ReadinessRow, bool] | None:
    """The calling-number declaration as a readiness row, and whether it blocks yet (D-941).

    Asked about every number the account's outbound dials present
    (`outbound_presented_numbers`), so the sentence matches the refusal the dial gate would
    give for any of them. Before the enforcement date the
    row is returned as NOT blocking: the screen lists it as due, with the date, and the
    account may still operate. None when the account places no calls or is covered.
    """
    if not await outbound_in_use(session):
        return None
    # Asked with no numbers first: with nothing declared that is already the whole answer, and
    # finding the numbers is a round of queries per calling agent and campaign.
    blocker = await a2p_declaration_blocker(session, tenant_id=tenant_id, caller_ids=())
    if blocker is None or blocker[0] != A2P_DECLARATION_MISSING_RULE:
        numbers = await outbound_presented_numbers(session)
        blocker = await a2p_declaration_blocker(session, tenant_id=tenant_id, caller_ids=numbers)
    if blocker is None:
        return None
    if enforcement_active():
        return _row(*blocker), True
    due = enforced_from()
    return (
        ReadinessRow(
            rule=blocker[0],
            title=f"Confirm your calling numbers before {day_words(due)}",
            reason=(
                f"From {due.day} {due:%b %Y}, the law needs the numbers your agent calls from "
                "to be registered. WHYB Voice registers them once you confirm them. Incoming "
                "calls are not affected."
            ),
            actor="client",
            next_step="Confirm your calling numbers on Verify your business.",
        ),
        False,
    )


__all__ = [
    "ROW_COPY",
    "AccountReadiness",
    "Actor",
    "ReadinessRow",
    "a2p_readiness_row",
    "account_readiness",
    "readiness_rows",
]
