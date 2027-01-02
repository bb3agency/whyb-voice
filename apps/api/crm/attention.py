"""The "needs attention" queue (SURFACES §2b).

Everything this platform refuses to do quietly ends up here. That is the design claim
and it is worth stating plainly: the compliance gate blocks dials, the DNC list ends
campaigns' contacts, endpoints reject deliveries, and campaigns pause — and every one
of those is *correct behaviour* that nonetheless leaves a human with something to
decide. A product that enforces rules without surfacing their consequences reads as
broken (SURFACES §2b: "blocked features visibly explained").

Each source is its own small query rather than one clever UNION. They have different
shapes, different fixes and different urgencies, and a union would force them into a
lowest-common-denominator row that helps nobody. The cost is a handful of indexed
counts per page load, against tables the tenant's own RLS already scopes.

**A count and a page are different questions, and every source answers both.** Each
query carries `count(*) OVER ()` beside its rows — the size of the set the page was
drawn FROM, not the size of the page — because the badge, the "showing N of M" sentence
and the operator reading them are all asking how much there IS. See `attention_queue`
for why that is one query per source rather than two, and for the bug it replaces.

Deliberately NOT here: anything the client cannot act on. A failed engine webhook is
our problem and belongs in ops alerting, not in a business owner's queue.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final, NamedTuple
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import day_words, moment_words
from whyb_shared.extraction import owner_step

from apps.api.agents.call_outcomes import CALL_OUTCOMES_SQL, outcome_lead_move
from apps.api.agents.service import CLIENT_NUMBER_UNAVAILABLE_RULE, NEEDS_A_NUMBER_RULES
from apps.api.agents.where_it_works import AGENT_REF_COLUMN, engine_of_ref
from apps.api.billing.display import display_count, display_inr
from apps.api.billing.dispute_hold import DISPUTE_HOLD_REASON
from apps.api.billing.plans import IST
from apps.api.billing.rates import PREPAID_TIERS
from apps.api.billing.service import low_balance_line, plan_tier_of
from apps.api.billing.trials import trial_billing_active
from apps.api.campaigns import cut_short
from apps.api.campaigns.cut_short import WAITING_CALLS_SQL
from apps.api.campaigns.forms import TOO_LATE_RULE
from apps.api.campaigns.job_ref import CALL_CAMPAIGN_SQL
from apps.api.campaigns.scheduling import START_REFUSED_RULE, refused_starts
from apps.api.campaigns.service import campaigns_stopped_by_their_number
from apps.api.compliance.autodialer import (
    A2P_DECLARATION_MISSING_REASON,
    A2P_DECLARATION_MISSING_RULE,
    A2P_NUMBER_UNDECLARED_REASON,
    A2P_NUMBER_UNDECLARED_RULE,
)
from apps.api.compliance.caller_memory import MEMORY_ON_SQL
from apps.api.compliance.kyc import DIGILOCKER_REQUIRED_REASON
from apps.api.compliance.models import RIGHTS_REMINDER_DAYS
from apps.api.compliance.outbound_pledge import (
    PLEDGE_MISSING_REASON,
    PLEDGE_MISSING_RULE,
    PLEDGE_OUTDATED_REASON,
    PLEDGE_OUTDATED_RULE,
)
from apps.api.compliance.regulated_caller import REGULATED_NUMBER_REASON, REGULATED_NUMBER_RULE
from apps.api.compliance.service import (
    ACCOUNT_CLOSED_REASON,
    ACCOUNT_SUSPENDED_REASON,
    DESTINATION_ERASED_REASON,
    DESTINATION_ERASED_RULE,
    DESTINATION_NOT_INDIA_REASON,
    DISCLOSURE_NOT_SAID_RULE,
    NO_CONSENT_RECORD_RULE,
    TRUTHFUL_ANSWER_DRIFT_REASON,
    TRUTHFUL_ANSWER_DRIFT_RULE,
)
from apps.api.compliance.trial_access import (
    TRIAL_ENDED_REASON,
    TRIAL_ENDED_RULE,
    TRIAL_MINUTES_USED_REASON,
    TRIAL_MINUTES_USED_RULE,
    TRIAL_REFUSALS,
)
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.crm import cut_short_people
from apps.api.crm.cut_short import party_sql
from apps.api.crm.cut_short_people import WAITING_OTHERS_SQL
from apps.api.crm.lead_definition import (
    BECAME_LEADS_SQL,
    BOOKED_BY_THE_BUSINESS_SQL,
    REAL_CALL_SQL,
)
from apps.api.crm.note_language import shown_note
from apps.api.crm.schemas import AttentionKind
from apps.api.crm.stage_labels import stage_labels
from apps.api.db.session import session_tenant
from apps.api.engine.hosted_platform import remembers_callers
from apps.api.ingest.service import (
    NO_CONSENT_FIELD_RULE,
    NO_FOLLOW_UP_RULE,
    STALE_SUBMISSION_RULE,
)
from apps.api.integrations.service import DELIVERY_TIMEOUT_S, EVENT_WORDS
from apps.api.legal.service import AGREEMENTS_REASON, AGREEMENTS_RULE
from apps.api.tenancy.caller_words import CallerWords, caller_words_for
from apps.api.tenancy.own_words import OwnWords, capitalised, with_article, words_for
from apps.workers.redaction import redact

log = get_logger(__name__)

# How far back the queue looks. A blocked dial from last month is history, not a
# to-do; leaving it in the list is how a queue becomes wallpaper nobody reads.
WINDOW_DAYS = 14

# How many rows EACH source fetches, and how many the merged queue returns. One number
# for both on purpose: the newest N of a merge can all come from a single source, so a
# source capped below the merged limit would make "the N most recent" false — the screen
# would print a stale row above a newer one nobody fetched. `attention_queue` passes its
# own limit down for the same reason, so the property holds at every limit the route
# allows (1..100), not just at the default.
DEFAULT_LIMIT = 50

#: A new enquiry from somebody a Follow-up is already with (`ingest.service.ingest_lead`).
ALREADY_IN_RULE: Final = "follow_up_already_in"

# Rules the CLIENT can do something about, mapped to what they should do. A rule
# missing from here still appears — with its raw name — because silently dropping an
# item is worse than showing one whose copy we have not written yet.
BLOCK_REMEDIES: dict[str, str] = {
    "dnc": "This person asked not to be called. Nothing to do — we will not dial them.",
    "calling_hours": "Outside 9am to 9pm. We will try again in the next window.",
    "spend_cap": "Your monthly spending limit is reached. Raise it on Billing, or ask us.",
    "platform_fee_overdue": (
        "This month's platform fee is unpaid. Pay it on the Billing page and calling resumes "
        "at once. Incoming calls are not affected."
    ),
    # ⚠ **THE INBOUND SENTENCE IS REVERSED AS OF 8 SEP 2026, AND THIS ENTRY USED TO SAY
    # THE OPPOSITE.** It read "People calling you still get through — a low balance never
    # blocks an incoming call, though answering one does use credit like any other", which
    # was true of the code that day and is now false in the direction that matters most: a
    # client would read it, do nothing, and their phone would be turning callers away.
    #
    # The founder's decision: at a balance of zero or below the agents stop answering and
    # the caller hears a short neutral message
    # (`agents.service.CREDIT_STOP_MESSAGE`). So this is now the most consequential
    # sentence on the screen, and it leads with the consequence rather than a reassurance
    # that no longer holds.
    #
    # IT SAYS WHAT THE CALLER HEARS, AND IT SAYS WHAT WE DO NOT TELL THEM. A client whose
    # phone has gone quiet will assume the worst — that their customers got a dead line, or
    # were told the business has not paid — and both of those would be OUR reputational
    # damage to their name. The one sentence that answers it is that the message gives no
    # reason, so it is here, in the client's own words, on the screen they check first.
    #
    # AND IT SAYS THAT TOPPING UP IS ENOUGH. There is no support ticket, no republish and
    # no human in the loop: the top-up itself brings the phone back
    # (`billing.service.record_entry` → `workers/inbound_cutover.py`). A client who does
    # not know that will ring us at 9pm, and the answer is one they should never have
    # needed to ask for.
    #
    # The client console carries the same facts in the same order; a client must not get
    # two accounts of one event on two screens.
    "no_credits": (
        "Your credit ran out, so we have stopped making outgoing calls and your agents "
        "are no longer answering incoming ones — callers hear a short apology that gives "
        "no reason and says nothing about your account. Top up and both start again "
        "straight away."
    ),
    "no_form_consent": "The form did not confirm permission to call. Add the consent "
    "checkbox to your form, or call them yourself.",
    "agent_not_live": "Your agent is not published yet.",
    # Refusals of the dial itself, which a new lead now keeps (`ingest.service.ingest_lead`).
    "agent_not_published": "Your agent is not published yet.",
    # D-1019: the agent works nowhere that can place the call.
    "no_assignment_to_call_through": (
        "Your agent is not working anywhere that can place this call. Start a campaign or "
        "put an inbound line live for it."
    ),
    "engine_rejected": (
        "The phone system would not place this call, so nobody was rung. Call them yourself, "
        "or ask us to look."
    ),
    "carrier_dial_precondition_failed": (
        "We could not read the agent's opening line, so we did not dial. Check the opening "
        "line and save it again."
    ),
    # Pushed lead sources (D-942, `ingest/portals.py`).
    "marked_do_not_call": "Your CRM marks this person do-not-call, so we did not ring them.",
    "not_a_direct_enquiry": (
        "This was a bought contact or a catalogue view, not an enquiry sent to you, so we do "
        "not call it. Call them yourself if you have their permission."
    ),
    "enquiry_window_closed": (
        "This enquiry reached us more than seven days after it was made, which is too late "
        "to call about it."
    ),
    REGULATED_NUMBER_RULE: f"{REGULATED_NUMBER_REASON} Ring this person yourself.",
    "big_red_switch": "Outgoing calls are paused for everyone. We are on it.",
    "disclosure_missing": "The agent is missing the line that says it is an AI, so it may not "
    "call. Ask us to put it back.",
    DISCLOSURE_NOT_SAID_RULE: "The agent's first words do not say the notices you switched on. "
    "Put its script live again; if this stays, tell us.",
    "agent_missing": "The agent chosen for new people is no longer on this account. Choose "
    "another under Follow-ups.",
    DESTINATION_ERASED_RULE: DESTINATION_ERASED_REASON,
    # What the account must do first, in the gate's own words.
    "kyc_missing": "Your business is not verified yet. Verify it to start calling; until then, "
    "call them yourself.",
    "kyc_not_verified": "Your business check is not finished. Open Verify your business to see "
    "what is left; until then, call them yourself.",
    "kyc_digilocker_required": DIGILOCKER_REQUIRED_REASON,
    PLEDGE_MISSING_RULE: PLEDGE_MISSING_REASON,
    PLEDGE_OUTDATED_RULE: PLEDGE_OUTDATED_REASON,
    AGREEMENTS_RULE: AGREEMENTS_REASON,
    A2P_DECLARATION_MISSING_RULE: A2P_DECLARATION_MISSING_REASON,
    A2P_NUMBER_UNDECLARED_RULE: A2P_NUMBER_UNDECLARED_REASON,
    TRIAL_REFUSALS["live_outbound"][0]: TRIAL_REFUSALS["live_outbound"][1],
    TRIAL_ENDED_RULE: TRIAL_ENDED_REASON,
    TRIAL_MINUTES_USED_RULE: TRIAL_MINUTES_USED_REASON,
    "payment_dispute": DISPUTE_HOLD_REASON,
    "account_suspended": ACCOUNT_SUSPENDED_REASON,
    "account_closed": ACCOUNT_CLOSED_REASON,
    TRUTHFUL_ANSWER_DRIFT_RULE: TRUTHFUL_ANSWER_DRIFT_REASON,
    "agent_inbound_only": "The agent chosen for new people only answers calls. Choose one that "
    "places calls, under Follow-ups.",
    CLIENT_NUMBER_UNAVAILABLE_RULE: "You have no phone number this call can be made from. Get "
    "one on Phone numbers.",
    # About the person, or how the enquiry reached us.
    "no_consent": "This person has not agreed to be called, so we did not ring them.",
    "consent_expired": "This person's permission to be called has run out. Ask them again "
    "before calling.",
    NO_CONSENT_RECORD_RULE: "Your account calls only people who agreed to it, and none is on "
    "file for this person.",
    "destination_not_india": DESTINATION_NOT_INDIA_REASON,
    NO_CONSENT_FIELD_RULE: "This form does not ask whether we may call. Add that question to "
    "the form, or call them yourself.",
    STALE_SUBMISSION_RULE: "This enquiry reached us too long after it was sent to call about "
    "it. Call them yourself if they still expect it.",
    TOO_LATE_RULE: "They filled in your form too long ago for your agent to call them. Call them "
    "yourself if they still expect it.",
    NO_FOLLOW_UP_RULE: "Calling new people is switched off. Switch it on under Follow-ups, or "
    "call them yourself.",
    # A Follow-up's own settings, as the owner left them.
    "follow_up_not_matched": "This person does not match who your follow-up calls.",
    "follow_up_not_again": "Your follow-up has already been through this person, and does not "
    "start again for them.",
    "follow_up_not_live": "Your follow-up was switched off as this enquiry came in.",
    # Their page says this of every time; the queue adds that it is over (`blocked_leads`).
    ALREADY_IN_RULE: "They got in touch again while your follow-up was with them.",
}


@dataclass(frozen=True, slots=True)
class AttentionItem:
    # Typed against the response model's own union (`crm.schemas.AttentionKind`) rather
    # than `str`: a fifth kind added here without being declared there is now a mypy
    # error, instead of a 500 when `extra="forbid"` meets it at serialization time.
    kind: AttentionKind
    id: str
    title: str
    detail: str
    rule: str | None
    occurred_at: Any
    href: str | None = None
    #: An https address outside the console, where the row's own button goes instead.
    opens: str | None = None


@dataclass(frozen=True, slots=True)
class AttentionSource:
    """One source's newest rows, and the TRUE size of the set they were drawn from.

    Modelled on `crm.service.LeadPage`, which pairs a page with the numbers that
    describe what it is a page OF, and for the same reason: the moment a caller has to
    derive the second from the first, it derives it wrong the instant the page is capped.
    """

    kind: AttentionKind
    # The newest `limit` rows. Capped, and honestly so — `total` says by how much.
    items: list[AttentionItem]
    # Everything this source's predicate matches, cap or no cap. What the nav badge
    # counts and what the "showing N of M" sentence divides by.
    total: int


def _matching(rows: Sequence[Any]) -> int:
    """The `count(*) OVER () AS matching` every source's query carries on each row.

    Postgres evaluates window functions after WHERE/GROUP BY/HAVING and BEFORE
    ORDER BY/LIMIT, so this is the whole matching set even when the row it rode in on is
    one of `limit`. No rows means nothing matched, which is the one case where the count
    cannot be read off a row and is the only value it could have: 0.
    """
    return int(rows[0].matching) if rows else 0


async def blocked_leads(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """Leads whose dial the compliance gate refused (FLOWS §4).

    The lead landed — that is the module's whole promise — and the timeline says which
    rule stopped the call. This turns "why didn't anyone ring them?" from a support
    ticket into a line the owner can read.

    One line a person, for the latest refusal: somebody who filled the form twice was two
    people to call. And none once a call with them has gone out since, answered or not: a
    person who did not pick up stays `new`, and "was not called" was no longer true. Nor for one who
    enquired again while their Follow-up is still with them: nobody has to do anything.
    """
    rows = (
        await session.execute(
            text(
                "SELECT b.id, b.lead_id, b.payload, b.created_at, b.name, b.phone_e164, "
                "  count(*) OVER () AS matching FROM ("
                "SELECT DISTINCT ON (e.lead_id) e.id, e.lead_id, e.payload, e.created_at, "
                "  l.name, l.phone_e164 "
                "FROM lead_events e JOIN leads l ON l.id = e.lead_id "
                "WHERE e.type = 'note' AND e.payload->>'kind' = 'blocked' "
                f"  AND e.created_at > now() - interval '{WINDOW_DAYS} days' "
                "  AND l.deleted_at IS NULL AND l.status = 'new' "
                "ORDER BY e.lead_id, e.created_at DESC, e.id DESC) b "
                "WHERE NOT EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = b.lead_id "
                "  AND c.created_at > b.created_at AND c.not_placed_reason IS NULL) "
                "AND NOT (b.payload->>'rule' = :already_in AND EXISTS (SELECT 1 "
                "  FROM follow_up_runs r WHERE r.lead_id = b.lead_id "
                "  AND r.status IN ('running', 'waiting'))) "
                "ORDER BY b.created_at DESC, b.id DESC LIMIT :limit"
            ),
            {"limit": limit, "already_in": ALREADY_IN_RULE},
        )
    ).all()
    items: list[AttentionItem] = []
    for row in rows:
        rule = str((row[2] or {}).get("rule") or "unknown")
        # The captured NAME, falling back to the number in full — this row's whole
        # purpose is "ring this person back", and a title nobody can dial is a to-do
        # nobody can do (D-436). `title` is rendered, never logged: `AttentionItem`
        # goes to the response model and nowhere near `get_logger`.
        who = row[4] or row[5]
        items.append(
            AttentionItem(
                kind="lead_blocked",
                id=str(row[1]),
                title=f"{who} was not called",
                detail=block_remedy(rule)
                + (" It ended without another call." if rule == ALREADY_IN_RULE else ""),
                rule=rule,
                occurred_at=row[3],
                href=f"/leads/{row[1]}",
            )
        )
    return AttentionSource(kind="lead_blocked", items=items, total=_matching(rows))


def block_remedy(rule: str) -> str:
    """What the client is told about a blocked dial — never the rule's WIRE NAME.

    The fallback used to be `f"Blocked by the {rule} rule."`, which put a snake_case
    identifier (`no_form_consent`, `dnc_tenant`) on a business owner's screen. That is
    banned across this product: an identifier is a fact about our code, it is not
    actionable, and a client cannot tell a rule name from an error.

    An unmapped rule is OUR defect rather than the client's, so it is also an operator
    log line: it means a refusal shipped without copy, and nothing else would report it.
    The rule NAME is logged (it is not PII — hard rule 6 is about numbers, transcripts
    and extraction payloads) and the tenant is not named here, because the caller has
    the tenant in scope and this is a statement about a missing sentence, not about a
    client.
    """
    remedy = BLOCK_REMEDIES.get(rule)
    if remedy is not None:
        return remedy
    log.warning("attention_block_remedy_missing", extra={"rule": rule})
    return (
        "This call was stopped by one of our safety checks. We are looking at it — "
        "there is nothing for you to do."
    )


# What a failed SHEETS delivery means, in the words of the person who has to fix it.
# Keyed by the authored reason codes in `apps/workers/sheets_sync.py` and
# `apps/workers/google_sheets.py` — never by vendor prose, which is untrusted text that
# can quote the lead row we handed Google (hard rule 6).
#
# Every one of these is a sentence a business owner can act on WITHOUT a support call,
# which is the entire test for whether a row belongs in this queue. The ones they cannot
# act on say so and name us as the party who must, rather than leaving a red row with an
# error code on it and no next step.
SHEET_FAILURE_REMEDIES: dict[str, str] = {
    "sheet_not_shared": (
        "Your Google account has not given WHYB Voice this spreadsheet. On the Integrations "
        "page, choose the spreadsheet again in Google's file picker."
    ),
    "spreadsheet_not_found": (
        "That spreadsheet no longer exists, or it was moved to a different account. "
        "On the Integrations page, choose the spreadsheet again."
    ),
    "worksheet_not_found": (
        "The tab we were told to write to is not in that spreadsheet any more. Rename "
        "it back, or choose the tab you use now on the Integrations page."
    ),
    "no_credential_ref": (
        "This sheet has no Google account connected. Connect Google Sheets on the "
        "Integrations page, then set this sheet up again."
    ),
    "google_auth_failed": (
        "Your Google account stopped letting WHYB Voice write to your sheets. Disconnect "
        "Google Sheets on the Integrations page and connect it again."
    ),
    "google_rate_limited": (
        "Google was busy and would not take the row, so it is not in your sheet. Press "
        "Send again on the Integrations page."
    ),
    "google_unavailable": (
        "Google Sheets could not be reached, so the row is not in your sheet. Press Send "
        "again on the Integrations page."
    ),
    "google_deadline_exceeded": (
        "Google took too long to accept the row. Check your sheet for it, and press Send "
        "again on the Integrations page if it is missing."
    ),
    "dedupe_probe_failed": (
        "Google would not let us check whether this row is already in your sheet, so we did "
        "not write it. Press Send again on the Integrations page."
    ),
    "dev_sink_refused_outside_local": (
        "Google Sheets delivery is misconfigured on our side — nothing for you to do. "
        "We have been alerted."
    ),
    "no_spreadsheet_configured": (
        "No spreadsheet is chosen here. Choose it on the Integrations page."
    ),
}


#: A failed LeadSquared write (D-942), keyed by `integrations/leadsquared.py`'s codes.
LEADSQUARED_FAILURE_REMEDIES: dict[str, str] = {
    "leadsquared_auth_failed": (
        "LeadSquared refused your keys. Copy the access key and secret key again from "
        "LeadSquared (Settings → API and Webhooks) and reconnect it on the Integrations page."
    ),
    "leadsquared_not_connected": (
        "This LeadSquared connection has no keys we can use. Remove it and connect "
        "LeadSquared again on the Integrations page."
    ),
    "leadsquared_rejected": (
        "LeadSquared would not save this person. Check that the field names you gave match "
        "fields in your LeadSquared account."
    ),
    "leadsquared_no_phone": "This person has no phone number, so LeadSquared had nothing to match.",
    "leadsquared_nothing_to_write": (
        "No LeadSquared field was chosen for call results, so there was nothing to write. "
        "Choose one on the Integrations page."
    ),
}


#: What several, one and a new person say, where each kind of destination is named as the owner
#: names it. Written out whole, because the Telugu of a line is found by the whole line.
_MISSED_AT: Final[dict[str, tuple[str, str, str]]] = {
    "google_sheets": (
        "{n} updates did not reach your spreadsheet",
        "{what} did not reach your spreadsheet",
        "A new person did not reach your spreadsheet",
    ),
    "leadsquared": (
        "{n} updates did not reach LeadSquared",
        "{what} did not reach LeadSquared",
        "A new person did not reach LeadSquared",
    ),
}
_MISSED_AT_A_SYSTEM: Final = (
    "{n} updates did not reach your system",
    "{what} did not reach your system",
    "A new person did not reach your system",
)


def delivery_title(kind: str, event_type: str, *, missed: int = 1) -> str:
    """`A new lead did not reach your spreadsheet`: the event in the owner's words
    (`integrations.service.EVENT_WORDS`), never its wire name. Several say how many instead."""
    several, one, new_person = _MISSED_AT.get(kind, _MISSED_AT_A_SYSTEM)
    if missed != 1:
        return several.format(n=display_count(missed))
    if event_type == "lead.created":
        return new_person
    return one.format(what=EVENT_WORDS.get(event_type, "An update"))


def _sheet_failure_detail(reason: str | None) -> str:
    """One sheets failure → one sentence. Unknown codes degrade to something honest.

    A reason we have not written copy for still produces a row that says what happened
    and who is dealing with it, rather than an empty detail or the raw code — the same
    reasoning as `BLOCK_REMEDIES` falling through to the rule name.
    """
    if reason and reason in SHEET_FAILURE_REMEDIES:
        return SHEET_FAILURE_REMEDIES[reason]
    if reason and reason.startswith("provider_not_implemented"):
        return (
            "Google Sheets delivery is not switched on for this account yet — nothing "
            "for you to do. We have been alerted."
        )
    return (
        "We could not write the row to your spreadsheet. Check that Google Sheets is still "
        "connected on the Integrations page, or contact support."
    )


#: Statuses a receiver answers when the request itself is wrong; the worker does not retry
#: them (`workers/outbound_webhooks.TRANSIENT_CLIENT_STATUS` names the 4xx it does retry).
_RETRIED_4XX = frozenset({408, 425, 429})

#: httpx timeout types and asyncio's, as `integrations.service.deliver` records them.
_TIMEOUTS = frozenset(
    {"TimeoutError", "ConnectTimeout", "ReadTimeout", "WriteTimeout", "PoolTimeout"}
)


def _webhook_failure_detail(source: str | None, reason: str | None, attempts: int) -> str:
    """One failed webhook delivery → what happened at the client's endpoint, in words.

    `source` is `http_<status>` when the endpoint answered and bare `http` when it did not;
    `reason` is then an exception type or one of our egress refusal codes
    (`integrations/egress_guard`), where nothing was sent at all. Neither is shown raw.
    """
    tries = "once" if attempts == 1 else f"{attempts} times"
    status = source.removeprefix("http_") if source and source.startswith("http_") else ""
    if status.isdigit():
        code = int(status)
        if 400 <= code < 500 and code not in _RETRIED_4XX:
            return (
                f"Your endpoint refused it with HTTP {code}, so we did not try again. Check "
                "the address and that it accepts our signed POST."
            )
        return (
            f"Your endpoint answered HTTP {code} each time (we tried {tries}). Check that "
            "it is up and answers with a 2xx status."
        )
    if reason and reason.startswith("webhook_url_"):
        return (
            "Nothing was sent: your endpoint's address does not lead to a public server we "
            "may send to. Check the address on the Integrations page."
        )
    if reason in _TIMEOUTS:
        return (
            f"Your endpoint did not answer within {DELIVERY_TIMEOUT_S:g} seconds "
            f"(we tried {tries}). Check that it is reachable and answers quickly."
        )
    return (
        f"We could not connect to your endpoint (we tried {tries}). Check that it is "
        "reachable from the internet."
    )


def delivery_failure_detail(
    *, kind: str, source: str | None, reason: str | None, attempts: int
) -> str:
    """One failed delivery → what the owner can do about it, worded for its kind."""
    if kind == "google_sheets":
        return _sheet_failure_detail(reason)
    if kind == "leadsquared":
        return LEADSQUARED_FAILURE_REMEDIES.get(
            str(reason),
            "LeadSquared did not accept it after several tries. We keep them here; "
            "check that LeadSquared is up, then send it again from the delivery log.",
        )
    return _webhook_failure_detail(source, reason, attempts)


#: Why a delivery was deliberately not sent (`skipped`) or is being kept (`held`), by the
#: reason the worker recorded.
DELIVERY_NOT_SENT_WORDS: dict[str, str] = {
    "leadsquared_no_phone": LEADSQUARED_FAILURE_REMEDIES["leadsquared_no_phone"],
    "leadsquared_not_in_this_call": (
        "This call did not capture any of the details you chose to send to LeadSquared."
    ),
    "leadsquared_newer_sent": (
        "Newer details of this person already reached LeadSquared, so these were not written over "
        "them."
    ),
    "endpoint_paused": (
        "This destination is paused after three days of failures. Resume it to send this."
    ),
    "endpoint_maker_left": (
        "The person whose program set this destination up left your team. Resume it to send this."
    ),
    "recording_opt_in_withdrawn": "You stopped sending recording links to this destination.",
    "recording_unavailable": "The recording is no longer kept, so there was no link to send.",
    "person_erased": "This person asked for their details to be deleted, so this was not sent.",
}


def delivery_why(
    *, status: str | None, kind: str, source: str | None, reason: str | None, attempts: int
) -> str | None:
    """The delivery log's "Why?" for a row that did not arrive, or None for one that did
    or is still being tried."""
    if status == "failed":
        return delivery_failure_detail(
            kind=kind, source=source, reason=reason, attempts=max(attempts, 1)
        )
    if status in ("skipped", "held"):
        if reason is None:
            return "This destination was switched off before it was sent."
        return DELIVERY_NOT_SENT_WORDS.get(reason)
    return None


#: What did not arrive in the window. Scoped through `outbound_webhooks` because
#: `webhook_deliveries` has no RLS policy of its own by design (migration 4be32bf3d12c); that join
#: is also what words it per kind, since `kind` lives on the endpoint.
_MISSED_SQL: Final = (
    "FROM webhook_deliveries d JOIN outbound_webhooks w ON w.id = d.endpoint_id "
    "WHERE d.direction = 'out' AND d.status = 'failed' "
    f"  AND d.last_at > now() - interval '{WINDOW_DAYS} days' "
)

#: The Integrations page's log of one destination, narrowed to what did not arrive
#: (`integrations/anchors.MISSED_ANCHOR`).
_MISSED_HREF: Final = "/integrations#missed-"


async def failed_deliveries(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """The destinations something did not reach (D-23), one line each with how many (D-1372).

    A line for each missed item buried everybody waiting for a call under one CRM that was down
    for a day. The items are kept as they were, each with its own reason and Send again, on the
    page the line opens. The line's own words are the newest one's.

    Webhooks and sheets fail in different ways and the copy follows: a webhook failure is a
    statement about a server the client operates, a sheet's usually about sharing.
    """
    rows = (
        await session.execute(
            text(
                "SELECT endpoint_id, event_type, attempts, last_at, source, kind, reason, missed, "
                "  count(*) OVER () AS matching FROM ("
                "SELECT d.endpoint_id, d.event_type, d.attempts, d.last_at, d.source, w.kind, "
                "  d.reason, count(*) OVER (PARTITION BY d.endpoint_id) AS missed, "
                "  row_number() OVER (PARTITION BY d.endpoint_id "
                "    ORDER BY d.last_at DESC, d.id DESC) AS place "
                f"{_MISSED_SQL}) AS each WHERE place = 1 "
                "ORDER BY last_at DESC LIMIT :limit"
            ),
            {"limit": limit},
        )
    ).all()
    items: list[AttentionItem] = []
    for endpoint_id, event_type, attempts, last_at, source, kind, reason, missed, _all in rows:
        # `rule` is what the client-facing screens group and filter on.
        if kind == "google_sheets":
            rule = reason if reason in SHEET_FAILURE_REMEDIES else None
        elif kind == "leadsquared":
            rule = reason if reason in LEADSQUARED_FAILURE_REMEDIES else None
        else:
            rule = None
        items.append(
            AttentionItem(
                kind="delivery_failed",
                id=str(endpoint_id),
                title=delivery_title(str(kind), str(event_type), missed=int(missed)),
                detail=delivery_failure_detail(
                    kind=str(kind), source=source, reason=reason, attempts=int(attempts or 1)
                ),
                rule=rule,
                occurred_at=last_at,
                href=f"{_MISSED_HREF}{endpoint_id}",
            )
        )
    return AttentionSource(kind="delivery_failed", items=items, total=_matching(rows))


@dataclass(frozen=True, slots=True)
class MissedDelivery:
    id: UUID
    title: str


async def missed_deliveries(
    session: AsyncSession, *, limit: int
) -> tuple[list[MissedDelivery], int]:
    """The newest things that did not arrive, one by one, and how many there are in all: what a
    single one is sent again by."""
    rows = (
        await session.execute(
            text(
                "SELECT d.id, d.event_type, w.kind, count(*) OVER () AS matching "
                f"{_MISSED_SQL} ORDER BY d.last_at DESC, d.id DESC LIMIT :limit"
            ),
            {"limit": limit},
        )
    ).all()
    missed = [MissedDelivery(UUID(str(r[0])), delivery_title(str(r[2]), str(r[1]))) for r in rows]
    return missed, _matching(rows)


#: The next dial tick closes a campaign whose last call is over
#: (`campaign_dispatch.TICK_INTERVAL_S`), so until it has had several of them one that has nobody
#: left has just finished and is not stalled.
STALLED_AFTER_MIN: Final = 5


async def stalled_campaigns(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """Campaigns that are paused, running with nothing left they can dial, refused their
    planned start, or stopped by the number they would ring from.

    A campaign whose remaining contacts are all `dnc_blocked` or `failed` will never
    finish on its own and will never dial again — from the dashboard it looks busy, and
    that silence is exactly what this queue exists to break. One whose last people are on
    the line now is making calls, and an archived one was put away on purpose: neither is
    here. "Still to call" is the campaign page's own count, so nobody switched off or left
    out is in it.

    **"Stalled" is a HAVING clause, not a Python `continue`.** It used to be the latter,
    and a predicate applied after LIMIT is wrong twice over: a healthy running campaign
    burned one of the `limit` slots on its way to being discarded, so an account with 60
    busy campaigns and 3 stalled ones could show none of the 3 — and no count taken from
    the query could be the count of stalled campaigns, because the query did not select
    them. In SQL, both the page and `count(*) OVER ()` are about the same set.
    """
    rows = (
        await session.execute(
            text(
                "SELECT c.id, c.name, c.status, c.updated_at, "
                "  count(cc.id) FILTER (WHERE cc.status = 'pending' AND cc.included) AS pending, "
                "  count(cc.id) FILTER (WHERE cc.status = 'dnc_blocked') AS blocked, "
                "  count(*) OVER () AS matching "
                "FROM campaigns c LEFT JOIN campaign_contacts cc ON cc.campaign_id = c.id "
                "WHERE c.status IN ('paused', 'running') AND c.archived_at IS NULL "
                "GROUP BY c.id "
                # Paused, or running with nothing dialable left. `count(...)` is never
                # NULL, so a campaign with no contacts at all satisfies `= 0` and is
                # reported — a running campaign with an empty list is stalled by any
                # reading. HAVING runs BEFORE the window, so `matching` counts the
                # campaigns that survive it, not the ones that were considered.
                "HAVING c.status = 'paused' "
                "   OR (count(cc.id) FILTER (WHERE cc.status = 'dialing' "
                "        OR (cc.status = 'pending' AND cc.included)) = 0 "
                "       AND greatest(c.updated_at, max(cc.updated_at)) "
                f"          < now() - interval '{STALLED_AFTER_MIN} minutes') "
                "ORDER BY c.updated_at DESC LIMIT :limit"
            ),
            {"limit": limit},
        )
    ).all()
    items: list[AttentionItem] = []
    for campaign_id, name, status, updated_at, pending, blocked, _matched in rows:
        # Whole sentences, one for one and one for many: the Telugu screens know them as written.
        if status == "paused":
            detail = (
                "Paused with 1 person still to call."
                if pending == 1
                else f"Paused with {display_count(pending)} people still to call."
            )
        elif blocked:
            detail = (
                "Running, but nobody is left to call: 1 number is on the do-not-call list."
                if blocked == 1
                else f"Running, but nobody is left to call: {display_count(blocked)} numbers are "
                "on the do-not-call list."
            )
        else:
            detail = "Running, but everyone on the list has been tried."
        items.append(
            AttentionItem(
                kind="campaign_stalled",
                id=str(campaign_id),
                title=f"Campaign “{name}” is not making calls",
                detail=detail,
                rule=status,
                occurred_at=updated_at,
                href="/campaigns",
            )
        )
    refused, refused_total = await refused_starts(session, limit=limit)
    items += [
        AttentionItem(
            kind="campaign_stalled",
            id=str(start.campaign_id),
            title=f"Campaign “{start.name}” did not start",
            detail=start.detail,
            rule=START_REFUSED_RULE,
            occurred_at=start.refused_at,
            href=f"/campaigns/{start.campaign_id}",
        )
        for start in refused
    ]
    stopped = await campaigns_stopped_by_their_number(
        session, tenant_id=await session_tenant(session)
    )
    items += [
        AttentionItem(
            kind="campaign_stalled",
            id=str(campaign.id),
            title=f"Campaign “{campaign.name}” is not making calls",
            detail=(
                REGULATED_NUMBER_REASON
                if campaign.rule == REGULATED_NUMBER_RULE
                else "It has no number that can make calls. It goes on by itself once you have one."
                if campaign.rule in NEEDS_A_NUMBER_RULES
                else "Confirm the number it calls from, and it goes on by itself."
            ),
            rule=campaign.rule,
            occurred_at=campaign.since,
            href=(
                f"/campaigns/{campaign.id}"
                if campaign.rule == REGULATED_NUMBER_RULE
                else "/phone-number"
                if campaign.rule in NEEDS_A_NUMBER_RULES
                else "/verify-business"
            ),
        )
        for campaign in stopped
    ]
    return AttentionSource(
        kind="campaign_stalled",
        items=sorted(items, key=lambda item: item.occurred_at, reverse=True)[:limit],
        total=_matching(rows) + refused_total + len(stopped),
    )


async def knowledge_waiting(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """Knowledge the client submitted that we rejected (FLOWS §7).

    `pending_approval` is deliberately excluded: waiting for us is not the client's
    to-do, and putting it here would make our review queue look like their backlog.
    """
    rows = (
        await session.execute(
            text(
                "SELECT id, name, updated_at, rejection_reason, count(*) OVER () AS matching "
                "FROM kb_sources "
                f"WHERE status = 'rejected' AND updated_at > now() - interval '{WINDOW_DAYS} days' "
                "ORDER BY updated_at DESC LIMIT :limit"
            ),
            {"limit": limit},
        )
    ).all()
    return AttentionSource(
        kind="kb_rejected",
        items=[
            AttentionItem(
                kind="kb_rejected",
                id=str(row[0]),
                title=f"“{row[1]}” was not added to your agent",
                detail=str(row[3] or "No note was left."),
                rule=None,
                occurred_at=row[2],
                href="/knowledge",
            )
            for row in rows
        ],
        total=_matching(rows),
    )


#: What the client is told when their agents have stopped answering, and the ONE action
#: that undoes it. Split out of `BLOCK_REMEDIES` because that map answers "why was this
#: DIAL refused" and this answers "why is my phone quiet" — the same cause, two different
#: questions, and a client with no outbound traffic at all never sees the first one.
INBOUND_STOPPED_DETAIL = (
    "Your calling credit ran out, so this agent is not answering incoming calls. Callers "
    "hear a short apology that gives no reason and says nothing about your account. Top "
    "up and it starts answering again straight away."
)


async def inbound_stopped(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """Agents that have stopped answering their number because the wallet is empty.

    **THE ONE SOURCE THAT IS NOT WINDOWED, AND THAT IS THE POINT.** Every other source here
    is a fortnight of history, because a blocked dial from last month is wallpaper. This
    one is a LIVE STATE: the client's phone is not being answered as they read the screen,
    and it will still not be answered tomorrow. Ageing it out would take the row away while
    the silence continued, which is the failure this queue exists to prevent.

    **READ OFF `agents.inbound_silenced_at`, NOT off the balance.** The column is what the
    ENGINE was observed to hold (`agents/models.py` argues its shape), so this screen says
    what a caller would actually hear rather than what our policy says they should — if a
    vendor write failed and an agent is still answering normally, this row does not appear
    and an operator has an alarm instead. The alternative — deriving it from
    `credits_exhausted` — would render a confident "your phone is silent" over an agent
    that is cheerfully taking bookings.

    It disappears without anybody clearing it: the top-up republishes the agent and clears
    the column in the same act (`workers/inbound_cutover.py`).
    """
    rows = (
        await session.execute(
            text(
                "SELECT id, name, inbound_silenced_at, count(*) OVER () AS matching "
                # A line the healer is holding is explained by its own notice (D-701),
                # not by the wallet.
                "FROM agents WHERE inbound_silenced_at IS NOT NULL AND status = 'live' "
                "AND inbound_silence_reason IS DISTINCT FROM 'healer' "
                "AND deleted_at IS NULL AND archived_at IS NULL "
                "ORDER BY inbound_silenced_at DESC, id LIMIT :limit"
            ),
            {"limit": limit},
        )
    ).all()
    return AttentionSource(
        kind="inbound_stopped",
        items=[
            AttentionItem(
                kind="inbound_stopped",
                id=str(row[0]),
                title=f"“{row[1]}” has stopped answering calls",
                detail=INBOUND_STOPPED_DETAIL,
                # The same machine name the dial gate refuses under, so a screen that
                # groups by rule puts the two halves of one event together.
                rule="no_credits",
                occurred_at=row[2],
                href="/credits",
            )
            for row in rows
        ],
        total=_matching(rows),
    )


#: Outcomes of a run that mean the connection is the problem
#: (`actions/in_call.CONNECTION_BROKEN`, spelled here to keep crm off the actions package).
_BROKEN_OUTCOMES = frozenset({"no_credential", "credential_unusable", "auth_failed"})
#: The service behind an action that cannot run without its account, by kind or provider, in
#: the owner's words. An action on the client's own address may have no account at all.
_SERVICE_WORDS: Mapping[str, str] = {
    "google": "Google Calendar",
    "whatsapp": "WhatsApp",
    "razorpay": "Razorpay",
    "zoho": "Zoho CRM",
    "hubspot": "HubSpot",
    "sheet": "Google Sheets",
    "api": "Your own system",
}


def _service_of(kind: str, provider: str | None) -> str:
    if kind == "whatsapp":
        return "whatsapp"
    return "sheet" if kind == "sheets" else provider or "api"


def _names(names: Sequence[str]) -> str:
    """Every agent by name: a stopped agent the owner is not told of keeps failing callers."""
    unique = list(dict.fromkeys(names))
    return unique[0] if len(unique) == 1 else f"{', '.join(unique[:-1])} and {unique[-1]}"


_Version = tuple[UUID, UUID | None]


class _Stopped(NamedTuple):
    """One thing to mend, and the agents it stops."""

    id: str
    title: str
    agents: list[str]
    at: datetime
    #: Each action it stops, with the campaign or line whose own account it is, or None.
    versions: list[_Version]
    rule: str = "connection"
    #: None: the account stopped, which `_stopped_detail` words and Integrations mends.
    detail: str | None = None
    href: str | None = None


async def _stopped_accounts(session: AsyncSession) -> list[_Stopped]:
    """Switched-on actions that cannot run, gathered by the ACCOUNT that stops them: one lost
    account can stop every agent, and mending it once mends them all (D-1155).

    A campaign or line that chose an account of its own (D-1178) is a version of the action beside
    the agent's. An account is lost when an action's was removed (a LIVE state, like
    `inbound_stopped`), or when the last run that used it, since it was last connected,
    was refused on it. A payment link's run does not say which of its two accounts refused, so
    it speaks for itself only."""
    tools = (
        await session.execute(
            text(
                "WITH versions AS (SELECT id, credential_id AS account, "
                "config -> 'message' ->> 'credential_id' AS message, CAST(NULL AS uuid) AS job, "
                "updated_at FROM action_tools "
                "UNION ALL SELECT t.id, CASE WHEN 'credential_id' = ANY(j.own_settings) "
                "THEN j.credential_id ELSE t.credential_id END, "
                "CASE WHEN 'config.message' = ANY(j.own_settings) "
                "THEN j.settings -> 'config.message' ->> 'credential_id' "
                "ELSE t.config -> 'message' ->> 'credential_id' END, "
                "COALESCE(j.campaign_id, j.inbound_line_id), j.updated_at "
                "FROM job_actions j JOIN action_tools t ON t.id = j.tool_id "
                "LEFT JOIN campaigns c ON c.id = j.campaign_id "
                "LEFT JOIN inbound_lines l ON l.id = j.inbound_line_id "
                "WHERE j.enabled AND CAST(j.own_settings AS text[]) "
                "&& ARRAY['credential_id', 'config.message'] "
                "AND c.archived_at IS NULL AND l.archived_at IS NULL "
                "AND COALESCE(c.status, '') NOT IN ('completed', 'cancelled')) "
                "SELECT t.id, t.name, t.kind, t.provider, v.account, v.message, a.name, "
                "v.updated_at, r.status, r.created_at, v.job FROM versions v "
                "JOIN action_tools t ON t.id = v.id JOIN agents a ON a.id = t.agent_id "
                "LEFT JOIN LATERAL (SELECT i.status, i.created_at FROM action_invocations i "
                " WHERE i.tool_id = t.id AND i.created_at > now() - make_interval(days => :window)"
                # A run logged before accounts were is the agent's own.
                " AND (i.credential_id IS NOT DISTINCT FROM v.account"
                "  OR (i.credential_id IS NULL AND v.job IS NULL))"
                " ORDER BY i.created_at DESC LIMIT 1) r ON true "
                # A deleted agent, or one whose actions are switched off, tells nobody anything.
                "WHERE t.enabled AND a.api_actions_enabled AND a.deleted_at IS NULL "
                "AND a.archived_at IS NULL "
                "ORDER BY a.created_at, t.created_at, v.job NULLS FIRST"
            ),
            {"window": WINDOW_DAYS},
        )
    ).all()
    if not tools:
        return []
    connected = {
        str(r[0]): r[1]
        for r in await session.execute(text("SELECT id, updated_at FROM integration_credentials"))
    }
    latest: dict[str, tuple[datetime, str]] = {}
    for row in tools:
        used, status, ran_at = str(row[4]), row[8], row[9]
        since = connected.get(used)
        if row[2] == "payment_link" or since is None or ran_at is None or ran_at <= since:
            continue
        if used not in latest or ran_at > latest[used][0]:
            latest[used] = (ran_at, str(status))
    refused = {a: at for a, (at, status) in latest.items() if status in _BROKEN_OUTCOMES}

    groups: dict[str, _Stopped] = {}

    def add(key: str, title: str, agent: str, at: datetime, tool: _Version) -> None:
        held = groups.get(key)
        if held is None:
            groups[key] = _Stopped(key, title, [agent], at, [tool])
        else:
            held.agents.append(agent)
            held.versions.append(tool)
            groups[key] = held._replace(at=max(held.at, at))

    for row in tools:
        tool_id, name, kind, provider, credential, message, agent, updated, status, ran_at = row[
            :10
        ]
        version = (tool_id, row[10])
        service = _service_of(kind, provider)
        word = _SERVICE_WORDS.get(service, "An account")
        needs_one = kind != "custom_api" and service != "api"
        accounts: list[tuple[str | None, str]] = [
            (None if credential is None else str(credential), word)
        ]
        if kind == "payment_link":
            accounts.append((message, _SERVICE_WORDS["whatsapp"]))
        stopped = False
        for account, label in accounts:
            if account is None or (needs_one and account not in connected):
                if needs_one:
                    add(f"lost:{label}", f"{label} is not connected", agent, updated, version)
                    stopped = True
            elif account in refused:
                add(account, f"{label} stopped working", agent, refused[account], version)
                stopped = True
        since = connected.get(str(credential))
        fresh = ran_at is not None and (since is None or ran_at > since)
        own_run = kind == "payment_link" or credential is None
        if not stopped and own_run and fresh and status in _BROKEN_OUTCOMES:
            add(str(tool_id), f"“{name}” cannot run", agent, ran_at, version)
    return sorted(groups.values(), key=lambda g: (g.at, g.id), reverse=True)


#: What a run found instead of the spreadsheet, tab or calendar its action is set up with
#: (`actions/execution.py`): the run's outcome, then the rule, the title and what to do.
_LOST: Final[Mapping[str, tuple[str, str, str]]] = {
    "sheet_not_shared": (
        "action_spreadsheet",
        "{names} cannot open {its} spreadsheet",
        "The spreadsheet was deleted, or your Google account can no longer open it. "
        "Choose it again.",
    ),
    "sheet_tab_missing": (
        "action_tab",
        "{names} cannot find {its} tab",
        "The “{tab}” tab was renamed or deleted. Give it that name again in Google Sheets, or "
        "choose the tab again.",
    ),
    "sheet_heading_missing": (
        "action_columns",
        "{names} cannot find {its} columns",
        "A heading in the “{tab}” tab was renamed or deleted. Give it that name again in Google "
        "Sheets, or choose the columns again.",
    ),
    "sheet_read_only": (
        "action_spreadsheet",
        "{names} cannot write in {its} spreadsheet",
        "Your Google account may only look at this spreadsheet, or its cells are locked. Allow it "
        "to make changes in Google Sheets, or choose another.",
    ),
    "sheet_times_too_many": (
        "action_tab",
        "{names} cannot read all of {its} tab",
        "The “{tab}” tab has too many rows. Move the days that are over to another tab.",
    ),
    "calendar_not_found": (
        "action_calendar",
        "{names} cannot find {its} calendar",
        "The calendar was deleted, or your Google account can no longer see it. Choose it again.",
    ),
    "calendar_read_only": (
        "action_calendar",
        "{names} cannot save in {its} calendar",
        "Your Google account may only look at this calendar. Allow it to make changes in Google "
        "Calendar, or choose another.",
    ),
}
#: Outcomes of a run that reached what it is set up with, whatever it found there. Any other
#: outcome (a time in the past, a busy service, a lost account) says nothing about it.
_REACHED: Final = (
    "checked",
    "booked",
    "slot_taken",
    "no_such_time",
    "found",
    "not_found",
    "row_added",
    "row_updated",
    "sheet_column_missing",
    "sheet_too_large",
)
#: The settings that say which spreadsheet, tab or calendar, and as whom it is opened.
_TARGET_SETTINGS: Final = (
    "ARRAY['credential_id', 'config.spreadsheet_id', 'config.worksheet', 'config.calendar_id', "
    "'config.day_header', 'config.time_header', 'config.name_header', 'config.phone_header']"
)


def _target_sql(setting: str) -> str:
    return (
        f"CASE WHEN 'config.{setting}' = ANY(j.own_settings) "
        f"THEN j.settings ->> 'config.{setting}' ELSE t.config ->> '{setting}' END"
    )


#: Each switched-on version of an action on a spreadsheet or calendar, with its last two runs
#: since it was last changed. A run belongs to the campaign or line its call was for (or that
#: `JOB_REF_PREFIX` names), where that has a target of its own; every other is the agent's.
_LOST_TARGETS_SQL: Final = text(
    "WITH versions AS ("
    "SELECT t.id, CAST(NULL AS uuid) AS job, NULL AS job_kind, NULL AS job_name, "
    "false AS own_account, t.updated_at, t.config ->> 'spreadsheet_id' AS sheet, "
    "t.config ->> 'worksheet' AS tab, t.config ->> 'calendar_id' AS calendar FROM action_tools t "
    "UNION ALL SELECT t.id, COALESCE(c.id, l.id), "
    "CASE WHEN c.id IS NULL THEN 'line' ELSE 'campaign' END, COALESCE(c.name, l.name), "
    "'credential_id' = ANY(j.own_settings), j.updated_at, "
    f"{_target_sql('spreadsheet_id')}, {_target_sql('worksheet')}, {_target_sql('calendar_id')} "
    "FROM job_actions j JOIN action_tools t ON t.id = j.tool_id "
    "LEFT JOIN campaigns c ON c.id = j.campaign_id "
    "LEFT JOIN inbound_lines l ON l.id = j.inbound_line_id "
    f"WHERE j.enabled AND CAST(j.own_settings AS text[]) && {_TARGET_SETTINGS} "
    "AND c.archived_at IS NULL AND l.archived_at IS NULL "
    "AND COALESCE(c.status, '') NOT IN ('completed', 'cancelled')) "
    "SELECT v.id, v.job, v.job_kind, v.job_name, v.own_account, v.sheet, v.tab, v.calendar, "
    "t.name, t.setup_id, CAST(t.own_settings AS text[]) "
    f"&& {_TARGET_SETTINGS} AS agents_own, a.id AS agent_id, a.name AS agent, "
    "r.newest, r.at FROM versions v "
    "JOIN action_tools t ON t.id = v.id JOIN agents a ON a.id = t.agent_id "
    "CROSS JOIN LATERAL (SELECT array_agg(CAST(last.status AS text)) AS statuses, "
    " max(last.created_at) AS at, "
    " (array_agg(CAST(last.status AS text) ORDER BY last.created_at DESC))[1] AS newest FROM ("
    " SELECT i.status, i.created_at FROM action_invocations i "
    " LEFT JOIN calls c ON c.engine_call_id = i.call_ref "
    " CROSS JOIN LATERAL (SELECT CASE WHEN i.call_ref LIKE 'job:%' "
    "  THEN CAST(substr(i.call_ref, 5) AS uuid) "
    f"  ELSE COALESCE({CALL_CAMPAIGN_SQL}, c.inbound_line_id) END AS id) ran_for "
    " WHERE i.tool_id = v.id AND i.created_at > v.updated_at "
    " AND i.created_at > now() - make_interval(days => :window) "
    " AND i.status = ANY(CAST(:telling AS text[])) "
    " AND CASE WHEN v.job IS NOT NULL THEN ran_for.id = v.job ELSE ran_for.id IS NULL "
    "  OR NOT EXISTS (SELECT 1 FROM job_actions o WHERE o.tool_id = v.id "
    "  AND ran_for.id IN (o.campaign_id, o.inbound_line_id) "
    f"  AND CAST(o.own_settings AS text[]) && {_TARGET_SETTINGS}) END "
    " ORDER BY i.created_at DESC LIMIT 2) last) r "
    "WHERE t.enabled AND a.api_actions_enabled AND a.deleted_at IS NULL "
    "AND a.archived_at IS NULL AND (t.kind IN ('sheets', 'calendar') "
    "OR (t.kind = 'caller_lookup' AND t.provider = 'sheet')) "
    "AND cardinality(r.statuses) = 2 AND r.statuses <@ CAST(:lost AS text[]) "
    "ORDER BY a.created_at, t.created_at, v.job NULLS FIRST"
)


def _action_name(name: str) -> str:
    """The name an action is called by on calls ("save_to_sheet"), as words."""
    words = " ".join(name.replace("_", " ").split())
    return f"“{words[:1].upper()}{words[1:]}”"


async def _lost_targets(session: AsyncSession, stopped: set[_Version]) -> list[_Stopped]:
    """Switched-on actions whose last two telling runs did not find their spreadsheet, tab or
    calendar, or may not write in it, one row for each thing lost. Two, because Google answers
    one odd refusal now and then. Left out where the account itself is what stops it
    (`stopped`): mending that comes first. It goes with the next run that works (the Test button
    is one), or once another is chosen."""
    rows = (
        await session.execute(
            _LOST_TARGETS_SQL,
            {"window": WINDOW_DAYS, "telling": [*_LOST, *_REACHED], "lost": list(_LOST)},
        )
    ).all()
    found: dict[tuple[Any, ...], _Stopped] = {}
    names: dict[tuple[Any, ...], list[str]] = {}
    for row in rows:
        if (row.id, row.job if row.own_account else None) in stopped:
            continue
        rule, _, _ = _LOST[row.newest]
        key = (row.newest, row.sheet, row.tab, row.calendar, row.job)
        held = found.get(key)
        agent = str(row.agent) if row.job is None else f"{row.agent} ({row.job_name})"
        if held is None:
            if row.job is not None:
                page = "campaigns" if row.job_kind == "campaign" else "inbound"
                href = f"/{page}/{row.job}#{row.job_kind}-integrations"
            elif row.agents_own or row.setup_id is None:
                href = f"/agents/{row.agent_id}?section=actions"
            else:
                href = f"/integrations#setup-{row.setup_id}"
            held = _Stopped(
                id=str(row.id) if row.job is None else f"{row.id}:{row.job}",
                title="",
                agents=[],
                at=row.at,
                versions=[],
                rule=rule,
                href=href,
            )
        held.agents.append(agent)
        held.versions.append((row.id, row.job))
        names.setdefault(key, []).append(_action_name(str(row.name)))
        found[key] = held._replace(at=max(held.at, row.at))
    out: list[_Stopped] = []
    for key, one in found.items():
        _, title, todo = _LOST[key[0]]
        called = list(dict.fromkeys(names[key]))
        its = "its" if len(called) == 1 else "their"
        agents = list(dict.fromkeys(one.agents))
        use = "uses" if len(agents) == 1 else "use"
        out.append(
            one._replace(
                title=title.format(names=_names(called), its=its),
                detail=f"{_names(agents)} {use} it on calls and it does not work. "
                + todo.format(tab=key[2] or ""),
            )
        )
    return out


async def _stopped(session: AsyncSession) -> list[_Stopped]:
    accounts = await _stopped_accounts(session)
    lost = await _lost_targets(session, {v for one in accounts for v in one.versions})
    return sorted([*accounts, *lost], key=lambda g: (g.at, g.id), reverse=True)


class StoppedAction(NamedTuple):
    title: str
    #: Where the spreadsheet, tab or calendar it lost is chosen again; None when its account is
    #: what stopped it.
    href: str | None


async def stopped_actions(
    session: AsyncSession,
) -> dict[tuple[UUID, UUID | None], StoppedAction]:
    """Each switched-on action that cannot run, with what is wrong: the same answer Needs
    attention gives. Keyed by the action and None, or the campaign or line whose own account,
    spreadsheet or calendar it is."""
    return {
        tool: StoppedAction(one.title, one.href)
        for one in await _stopped(session)
        for tool in one.versions
    }


def _stopped_detail(agents: Sequence[str]) -> str:
    names = list(dict.fromkeys(agents))
    use = "uses" if len(names) == 1 else "use"
    mend = "it" if len(names) == 1 else "all of them"
    return (
        f"{_names(names)} {use} it on calls, and {'tells' if len(names) == 1 else 'tell'} callers "
        f"it can't be done right now. Reconnect it once and {mend} will work again."
    )


async def broken_actions(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """What stops an agent's actions, each naming every agent it stops: a lost account (D-700,
    D-1155), or a spreadsheet, tab or calendar that is gone or cannot be written."""
    stopped = await _stopped(session)
    return AttentionSource(
        kind="action_broken",
        items=[
            AttentionItem(
                kind="action_broken",
                id=one.id,
                title=one.title,
                detail=one.detail or _stopped_detail(one.agents),
                rule=one.rule,
                occurred_at=one.at,
                href=one.href or "/integrations",
            )
            for one in stopped[:limit]
        ],
        total=len(stopped),
    )


#: Failed calls are news rather than a backlog: two days, not the fortnight, so a bad morning
#: on a campaign does not sit on the bell for two weeks after it has been looked at.
FAILED_CALL_DAYS = 2


#: What a goal-reached row asks of the owner. Neutral on purpose: what the goal was is the
#: business's own outcome label, in the title.
GOAL_REACHED_DETAIL = "Follow up while it is fresh."
#: In its place for somebody who may not be rung: what they reached is still news.
GOAL_REACHED_NEVER_RING_DETAIL = "This number is on your do-not-call list."


def _who(name: str | None, words: CallerWords | None) -> str:
    """A row's person: their name, else "A patient" in the business's own word."""
    return " ".join((name or "").split()) or capitalised(
        with_article((words or CallerWords()).caller)
    )


async def who_is(session: AsyncSession, name: str | None) -> str:
    """Their name, or what this business calls somebody it has no name of; never the number."""
    return _who(
        name, None if name else await caller_words_for(session, await session_tenant(session))
    )


def goal_title(
    name: str | None,
    outcome_label: str | None,
    words: CallerWords,
    stages: Mapping[str, str] | None = None,
) -> str:
    """A goal-reached row's title in the business's own words: the outcome its agent ended
    the call on ("Ravi: App installed successfully"), else the business's own name for the
    goal stage, else the neutral "reached a goal". Never "hot lead": `hot` is the platform's
    key, and a business that sells nothing has none."""
    who = _who(name, words)
    label = " ".join((outcome_label or "").split()) or (stages or {}).get("hot", "")
    if label:
        return f"{who}: {label}"
    return f"{who} reached a goal"


async def goal_outcome_labels(session: AsyncSession, lead_ids: Sequence[Any]) -> dict[Any, str]:
    """Each lead's latest call that ended on a goal outcome, as that outcome's label. Whether
    an outcome is a goal is read from the call's job's own list (`outcome_lead_move`), as every
    other goal count does, because the call keeps only the key and label."""
    if not lead_ids:
        return {}
    rows = (
        await session.execute(
            text(
                "SELECT c.lead_id, c.business_outcome, c.business_outcome_label, "
                f"{CALL_OUTCOMES_SQL} FROM calls c JOIN agents a ON a.id = c.agent_id "
                "WHERE c.lead_id = ANY(:ids) AND c.business_outcome IS NOT NULL "
                "ORDER BY c.created_at DESC"
            ),
            {"ids": list(lead_ids)},
        )
    ).all()
    labels: dict[Any, str] = {}
    for lead_id, key, label, outcomes in rows:
        if lead_id not in labels and label and outcome_lead_move(outcomes, key) == "hot":
            labels[lead_id] = str(label)
    return labels


async def hot_leads(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """Leads at the `hot` stage in the window and still there: someone to follow up while it
    matters. Named by the outcome of the lead's latest call that reached the goal, the
    business's own words. The title is the captured name only, never the number, because
    the same item becomes a desktop notification that can show on a locked screen."""
    # Through `BECAME_LEADS_SQL`, as the dashboard's `hot_leads_open` counts: a lead whose
    # only moves into the band were the owner's own test calls is not someone to follow up.
    # Dated by when the lead reached the stage (`status_set_at`), not `updated_at`: every call
    # touches the lead row, so a test call to a number that reached the goal weeks ago brought
    # it back as a new Goal reached item dated that minute.
    rows = (
        await session.execute(
            text(
                "SELECT l.id, l.name, COALESCE(l.status_set_at, l.updated_at) AS reached_at, "
                "count(*) OVER () AS matching, EXISTS (SELECT 1 FROM dnc_list d "
                "  WHERE d.phone_e164 = l.phone_e164) AS never_ring "
                f"FROM leads l JOIN {BECAME_LEADS_SQL} AS bl ON bl.id = l.id "
                "WHERE l.status = 'hot' AND l.deleted_at IS NULL "
                f"  AND NOT {BOOKED_BY_THE_BUSINESS_SQL} "
                "  AND COALESCE(l.status_set_at, l.updated_at) "
                "    > now() - make_interval(days => :window) "
                "ORDER BY reached_at DESC, l.id LIMIT :limit"
            ),
            {"window": WINDOW_DAYS, "limit": limit},
        )
    ).all()
    labels = await goal_outcome_labels(session, [row[0] for row in rows])
    words = await caller_words_for(session, await session_tenant(session)) if rows else None
    stages = await stage_labels(session) if rows else {}
    return AttentionSource(
        kind="lead_hot",
        items=[
            AttentionItem(
                kind="lead_hot",
                id=str(row[0]),
                title=goal_title(row[1], labels.get(row[0]), words or CallerWords(), stages),
                detail=GOAL_REACHED_NEVER_RING_DETAIL if row.never_ring else GOAL_REACHED_DETAIL,
                rule=None,
                occurred_at=row[2],
                href=f"/leads/{row[0]}",
            )
            for row in rows
        ],
        total=_matching(rows),
    )


#: A "Needs you" call nobody marked handled, when it carries no next step of its own.
NEEDS_YOU_DETAIL = "Your agent could not finish this. Open the call to see what they need."
#: A caller with something urgent whom the agent put through to nobody (D-1380).
URGENT_DETAIL = "They had something urgent and did not reach anybody. Ring them now."
#: In place of the call's own next step, which is often to ring them. They stay on the list: what
#: they needed, a refund say, may still be owed.
NEEDS_YOU_NEVER_RING_DETAIL = (
    "This number is on your do-not-call list. Open the call to see what they needed."
)


async def calls_needing_you(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """Calls that ended asking the business to act (`crm/outcomes`: `needs_you`), or that a
    person marked as still needing them, and that nobody has marked handled since: the same
    set as the call log's "Needs you" + "Not handled yet". The owner's own test calls are
    left out. The detail is the call's next step, redacted, because the item can become a
    desktop notification on a locked screen."""
    rows = (
        await session.execute(
            text(
                f"SELECT c.id, l.name, {shown_note('c', 'next_step')}, c.created_at, "
                "EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = "
                f"{party_sql('c')}) AS never_ring, count(*) OVER () AS matching, "
                "COALESCE(c.step_progress -> 'urgent' ->> 'state', '') "
                "  IN ('missed', 'waiting') AS urgent "
                "FROM calls c LEFT JOIN leads l ON l.id = c.lead_id AND l.deleted_at IS NULL "
                "WHERE (c.outcome_tag = 'needs_you' OR c.follow_up_state = 'needs_you') "
                "  AND c.follow_up_state IS DISTINCT FROM 'resolved' "
                f"  AND {REAL_CALL_SQL} "
                # Named once: `calls_cut_short` has the same person, with what to do.
                f"  AND c.id NOT IN ({WAITING_CALLS_SQL}) "
                f"  AND c.id NOT IN ({WAITING_OTHERS_SQL}) "
                "  AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE "
                f"    s.source_call_id = c.id AND s.last_call_id IN ({WAITING_OTHERS_SQL})) "
                "  AND c.created_at > now() - make_interval(days => :window) "
                "ORDER BY c.created_at DESC, c.id LIMIT :limit"
            ),
            {"window": WINDOW_DAYS, "limit": limit, "days": cut_short.listed_days()},
        )
    ).all()
    words = await caller_words_for(session, await session_tenant(session)) if rows else None
    items: list[AttentionItem] = []
    for call_id, name, next_step, created_at, never_ring, _matched, urgent in rows:
        who = _who(name, words)
        step = owner_step(" ".join(redact(next_step).text.split())) if next_step else ""
        items.append(
            AttentionItem(
                kind="call_needs_you",
                id=str(call_id),
                title=f"{who} needs you",
                detail=(
                    NEEDS_YOU_NEVER_RING_DETAIL
                    if never_ring
                    else URGENT_DETAIL
                    if urgent
                    else step or NEEDS_YOU_DETAIL
                ),
                rule=None,
                occurred_at=created_at,
                href=f"/calls/{call_id}",
            )
        )
    return AttentionSource(kind="call_needs_you", items=items, total=_matching(rows))


#: What the owner reads of somebody no campaign rang.
CUT_SHORT_THEY_RANG: Final = "They rang you, and a fault on our side cut the call short."
CUT_SHORT_WE_RANG: Final = "Your agent rang them, and a fault on our side cut the call short."


async def calls_cut_short(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """People whose call a fault of ours cut short, until the owner calls them again or says there
    is no need: a campaign's (D-1149), and everybody else, whoever rang whom (D-1216). None of
    them is rung by itself; one a call is booked to is not here."""
    total, people = await cut_short.people(session, limit=limit)
    more, others = await cut_short_people.people(session, limit=limit)
    words = await caller_words_for(session, await session_tenant(session)) if total + more else None

    def item(
        call_id: UUID, name: str | None, detail: str, at: datetime, href: str
    ) -> AttentionItem:
        return AttentionItem(
            kind="call_cut_short",
            id=str(call_id),
            title=f"Call {name or with_article((words or CallerWords()).caller)} again",
            detail=detail,
            rule=None,
            occurred_at=at,
            href=href,
        )

    items = [
        item(
            p.call_id,
            p.name,
            f"A fault on our side cut the call short. From {p.campaign_name}.",
            p.at,
            f"/campaigns/{p.campaign_id}",
        )
        for p in people
    ] + [
        item(
            p.call_id,
            p.name,
            CUT_SHORT_THEY_RANG if p.they_rang else CUT_SHORT_WE_RANG,
            p.at,
            f"/calls/{p.call_id}",
        )
        for p in others
    ]
    items.sort(key=lambda found: found.occurred_at, reverse=True)
    return AttentionSource(kind="call_cut_short", items=items[:limit], total=total + more)


async def failed_calls(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """Calls that ended in `failed` (not unanswered or busy, which are ordinary outcomes)."""
    rows = (
        await session.execute(
            text(
                "SELECT c.id, c.direction, l.name, c.created_at, "
                "(c.trial_call OR c.paid_test_call), count(*) OVER () AS matching "
                "FROM calls c LEFT JOIN leads l ON l.id = c.lead_id AND l.deleted_at IS NULL "
                "WHERE c.status = 'failed' AND c.forwarding_test_id IS NULL "
                # A dial refused because every line was in use never rang anybody; it is
                # retried within a minute, so it is not a failed call to report. One a person
                # placed by hand is not retried, so they are told. A campaign's dial refused for
                # our account is retried the same way, every half hour while that lasts.
                "  AND (c.not_placed_reason IS DISTINCT FROM 'lines_full' OR c.placed_by_person) "
                "  AND (c.not_placed_reason IS DISTINCT FROM 'refused' OR c.campaign_id IS NULL "
                "       OR c.placed_by_person) "
                "  AND c.created_at > now() - make_interval(days => :window) "
                "ORDER BY c.created_at DESC, c.id LIMIT :limit"
            ),
            {"window": FAILED_CALL_DAYS, "limit": limit},
        )
    ).all()
    words = await caller_words_for(session, await session_tenant(session)) if rows else None
    items: list[AttentionItem] = []
    for call_id, direction, name, created_at, test_call, _matched in rows:
        who = " ".join((name or "").split()) or with_article((words or CallerWords()).caller)
        call = "A test call" if test_call else "A call"
        title = (
            f"{call} to {who} failed" if direction == "outbound" else f"{call} from {who} failed"
        )
        items.append(
            AttentionItem(
                kind="call_failed",
                id=str(call_id),
                title=title,
                detail="The call did not go through. Open it to see what happened.",
                rule=None,
                occurred_at=created_at,
                href=f"/calls/{call_id}",
            )
        )
    return AttentionSource(kind="call_failed", items=items, total=_matching(rows))


async def low_credit(session: AsyncSession) -> AttentionSource:
    """The wallet below the client's warning line (`billing.service.low_balance_line`) — a
    LIVE state,
    read off the newest ledger entry under RLS, like the wallet screen. An account with no
    ledger entry yet has never been funded and is told about that elsewhere, not here. At
    zero or below the agents stop answering, which `inbound_stopped` says in full."""
    row = (
        await session.execute(
            text(
                "SELECT balance_after, occurred_at FROM credit_ledger "
                "ORDER BY occurred_at DESC, id DESC LIMIT 1"
            )
        )
    ).first()
    nothing = AttentionSource(kind="credit_low", items=[], total=0)
    tenant_id = await session_tenant(session)
    line = await low_balance_line(session, tenant_id=tenant_id)
    if row is None or Decimal(str(row[0])) >= line:
        return nothing
    # Whose calls no credit pays for is not warned about it, as in `wallet_alerts`.
    if await plan_tier_of(session, tenant_id) not in PREPAID_TIERS or await trial_billing_active(
        session, tenant_id=tenant_id
    ):
        return nothing
    empty = Decimal(str(row[0])) <= 0
    item = AttentionItem(
        kind="credit_low",
        id="credit-low",
        title="Your credit has run out" if empty else "Your credit is running low",
        detail=(
            "Top up so your agents keep answering and calling."
            if empty
            else f"Below {display_inr(line)}. Top up before your calls stop."
        ),
        rule="no_credits" if empty else "low_balance",
        occurred_at=row[1],
        href="/credits",
    )
    return AttentionSource(kind="credit_low", items=[item], total=1)


#: What the client is told when their forwarded number has gone quiet (D-746).
FORWARDED_QUIET_DETAIL = (
    "Calls to this number normally reach your agent, and none has for three days. The "
    "forward on your phone may be off. Run the forwarding test again."
)


async def forwarded_line_quiet(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """A forwarded number that normally brings calls and has been silent for three days (a
    LIVE state, like `inbound_stopped`): the episode `forwarding/quiet.py` opened and an
    inbound call or a working test closes."""
    rows = (
        await session.execute(
            text(
                "SELECT id, e164, quiet_since, count(*) OVER () AS matching "
                "FROM forwarded_lines WHERE quiet_since IS NOT NULL "
                "ORDER BY quiet_since DESC, id LIMIT :limit"
            ),
            {"limit": limit},
        )
    ).all()
    return AttentionSource(
        kind="forwarded_line_quiet",
        items=[
            AttentionItem(
                kind="forwarded_line_quiet",
                id=str(row[0]),
                # The business's own published number, not a caller's.
                title=f"No calls from {row[1]} for three days",
                detail=FORWARDED_QUIET_DETAIL,
                rule=None,
                occurred_at=row[2],
                href="/phone-number?section=existing",
            )
            for row in rows
        ],
        total=_matching(rows),
    )


#: What the owner is told while caller memory waits on the updated statement (D-900).
CALLER_MEMORY_PAUSED_DETAIL = "Accept the updated statement to resume it on your agents."

_CALLER_MEMORY_PAUSED_SQL = (
    f"SELECT a.id, COALESCE(o.caller_memory_attested_at, a.updated_at), {AGENT_REF_COLUMN} "
    "FROM agents a JOIN organizations o ON o.id = a.tenant_id "
    "WHERE a.caller_memory_enabled AND a.deleted_at IS NULL AND a.archived_at IS NULL "
    f"AND NOT {MEMORY_ON_SQL} ORDER BY a.created_at, a.id LIMIT 200"
)


async def caller_memory_paused(session: AsyncSession) -> AttentionSource:
    """One item for the account while agents it switched to remember callers are paused on
    an older caller-memory statement (a LIVE state, like `low_credit`). It links to the
    first such agent's settings, where the statement is accepted once for the account. None
    where calls cannot use a memory: there is nothing to resume."""
    paused = (await session.execute(text(_CALLER_MEMORY_PAUSED_SQL))).all()
    row = next((r for r in paused if remembers_callers(engine_of_ref(r[2]))), None)
    if row is None:
        return AttentionSource(kind="caller_memory_paused", items=[], total=0)
    item = AttentionItem(
        kind="caller_memory_paused",
        id="caller-memory-paused",
        title="Caller memory is paused",
        detail=CALLER_MEMORY_PAUSED_DETAIL,
        rule=None,
        occurred_at=row[1],
        href=f"/agents/{row[0]}?section=settings#call-handling",
    )
    return AttentionSource(kind="caller_memory_paused", items=[item], total=1)


#: What the owner is told about a customer data request nearing its deadline (D-943).
RIGHTS_REQUEST_DUE_DETAIL = "A customer asked about their data. Answer it on Data requests."

#: A data request's kind (`compliance.models.RIGHTS_REQUEST_KINDS`) as the owner says it.
RIGHTS_REQUEST_WORDS: dict[str, str] = {
    "access": "request to see their data",
    "correction": "request to correct their data",
    "erasure": "request to delete their data",
    "nomination": "request to name someone for their data",
    "grievance": "complaint about their data",
}


def rights_request_title(kind: str, due_at: datetime) -> str:
    """`Answer a customer's request to delete their data by 3 Dec`, the day in IST."""
    what = RIGHTS_REQUEST_WORDS.get(kind, "request about their data")
    day = due_at.astimezone(IST)
    return f"Answer a customer's {what} by {day_words(day)}"


_RIGHTS_DUE_SQL = (
    "SELECT id, kind, due_at, greatest(created_at, due_at - make_interval(days => :days)), "
    "count(*) OVER () AS matching FROM data_rights_requests "
    "WHERE status = 'open' AND due_at <= now() + make_interval(days => :days) "
    "ORDER BY due_at, id LIMIT :limit"
)


async def rights_requests_due(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """Open customer data requests within `RIGHTS_REMINDER_DAYS` of their 90-day deadline,
    or past it (a LIVE state, like `forwarded_line_quiet`): answering one clears it. Dated by when
    it came onto this list, not by its deadline: a date still to come is newer than every mark
    a person can make, so the bell counted it as unread however often they looked."""
    rows = (
        await session.execute(text(_RIGHTS_DUE_SQL), {"days": RIGHTS_REMINDER_DAYS, "limit": limit})
    ).all()
    return AttentionSource(
        kind="rights_request_due",
        items=[
            AttentionItem(
                kind="rights_request_due",
                id=str(row[0]),
                title=rights_request_title(str(row[1]), row[2]),
                detail=RIGHTS_REQUEST_DUE_DETAIL,
                rule=None,
                occurred_at=row[3],
                href="/data-rights",
            )
            for row in rows
        ],
        total=_matching(rows),
    )


_BOOKINGS_WAITING_SQL: Final = (
    "SELECT id, name, state, starts_at, wanted_at, updated_at, count(*) OVER () AS matching "
    "FROM appointments WHERE (state = ANY(:needs) OR no_call_reason = :not_reached) "
    "AND no_call_reason IS DISTINCT FROM 'closed_day' AND (starts_at > now() "
    # Asked for on the late call, once their own time had passed: waited for until the new one.
    "OR (state = 'wants_time' AND coalesce(wanted_at, starts_at + interval '1 day') > now()) "
    "OR (no_call_reason = :not_reached AND updated_at > now() - interval '2 days')) "
    "ORDER BY starts_at, id LIMIT :limit"
)


#: One line for each day the business is closed and people are booked on: a clinic's holiday added
#: late is one thing to settle, not forty.
_BOOKED_ON_CLOSED_DAYS_SQL: Final = (
    "SELECT CAST(a.starts_at AT TIME ZONE 'Asia/Kolkata' AS date) AS day, count(*) AS people, "
    "min(a.name) AS name, coalesce(max(s.at), now()) AS since, count(*) OVER () AS matching "
    "FROM appointments a LEFT JOIN LATERAL (SELECT max(at) AS at FROM appointment_steps "
    "WHERE appointment_id = a.id AND kind = 'closed_day') s ON true "
    "WHERE a.no_call_reason = 'closed_day' AND a.starts_at > now() "
    "GROUP BY 1 ORDER BY 1 LIMIT :limit"
)


async def _booked_on_closed_days(session: AsyncSession, *, limit: int) -> AttentionSource:
    """People booked on a day the business has since said it is closed (D-1370). Nobody reminds them
    to come to a shut door, and the owner says of each whether it stands."""
    rows = (await session.execute(text(_BOOKED_ON_CLOSED_DAYS_SQL), {"limit": limit})).all()
    words = await caller_words_for(session, await session_tenant(session)) if rows else None
    own = await words_for(session, await session_tenant(session)) if rows else OwnWords()
    items = []
    for row in rows:
        day = f"{row.day:%a} {day_words(row.day)}"
        if row.people == 1:
            title = f"{_who(row.name, words)} is booked on a day you are closed"
            detail = f"{day}. No reminder goes out until you move, cancel or keep it."
        else:
            title = f"{row.people} {own.people} are booked on a day you are closed"
            detail = f"{day}. No reminder goes out until you move, cancel or keep each one."
        items.append(
            AttentionItem(
                kind="booking_needs_you",
                id=f"closed:{row.day.isoformat()}",
                title=title,
                detail=detail,
                rule=None,
                occurred_at=row.since,
                href=f"/appointments?day={row.day.isoformat()}",
            )
        )
    return AttentionSource(kind="booking_needs_you", items=items, total=_matching(rows))


async def bookings_waiting(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """Bookings only the owner can settle while there is time to: somebody asked for another time
    that has not passed, did not pick up before their own (a LIVE state, D-1332), or is booked on a
    day the business is closed. Named as `hot_leads` is, never by the number."""
    from apps.api.appointments.rules import NEEDS_OWNER, NOT_REACHED

    rows = (
        await session.execute(
            text(_BOOKINGS_WAITING_SQL),
            {"needs": sorted(NEEDS_OWNER), "not_reached": NOT_REACHED, "limit": limit},
        )
    ).all()
    words = await caller_words_for(session, await session_tenant(session)) if rows else None
    closed = await _booked_on_closed_days(session, limit=limit)
    items = list(closed.items)
    for row in rows:
        who = _who(row[1], words)
        booked = f"Booked for {moment_words(row[3])}."
        if row[4] is not None:
            booked = f"Booked for {moment_words(row[3])}. They asked for {moment_words(row[4])}."
        items.append(
            AttentionItem(
                kind="booking_needs_you",
                id=str(row[0]),
                title=f"{who} wants another time"
                if row[2] == "wants_time"
                else f"{who} did not answer the reminder"
                if row[2] == "no_answer"
                else f"{who} asked for a call and did not pick up",
                detail=booked,
                rule=None,
                occurred_at=row[5],
                href="/appointments",
            )
        )
    return AttentionSource(
        kind="booking_needs_you", items=items[:limit], total=closed.total + _matching(rows)
    )


#: How long a cancelled booking stays on the list. It is news and nothing to settle: it goes sooner
#: once its time has come, or the person has booked again.
_CANCELLED_IS_NEWS_FOR: Final = timedelta(days=2)
_CANCELLED_ON_A_CALL_SQL: Final = (
    "SELECT a.id, a.name, a.starts_at, max(s.at) AS at, count(*) OVER () AS matching "
    "FROM appointments a JOIN appointment_steps s ON s.appointment_id = a.id "
    "AND s.kind = 'cancelled' AND s.by_kind = 'caller' AND s.at > :since "
    "WHERE a.state = 'cancelled' AND a.starts_at > now() "
    "AND coalesce(a.phone_e164, a.name) IS NOT NULL "
    f"AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = s.call_id AND NOT ({REAL_CALL_SQL})) "
    "AND NOT EXISTS (SELECT 1 FROM appointments b WHERE b.phone_e164 = a.phone_e164 "
    "AND b.state <> 'cancelled' AND b.created_at > s.at) "
    "GROUP BY a.id, a.name, a.starts_at ORDER BY max(s.at) DESC, a.id LIMIT :limit"
)


async def bookings_cancelled(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT
) -> AttentionSource:
    """Bookings somebody cancelled on a call with the agent (D-1370): the time is free again while
    there is time to give it to another. One cancelled by the desk or in the calendar is no news."""
    rows = (
        await session.execute(
            text(_CANCELLED_ON_A_CALL_SQL),
            {"since": datetime.now(UTC) - _CANCELLED_IS_NEWS_FOR, "limit": limit},
        )
    ).all()
    tenant_id = await session_tenant(session)
    words = await caller_words_for(session, tenant_id) if rows else None
    booking = (await words_for(session, tenant_id)).booking if rows else ""
    return AttentionSource(
        kind="booking_cancelled",
        items=[
            AttentionItem(
                kind="booking_cancelled",
                id=str(row.id),
                title=f"{_who(row.name, words)} cancelled their {booking}",
                detail=f"{moment_words(row.starts_at)} is free again.",
                rule=None,
                occurred_at=row.at,
                href=f"/appointments?day={row.starts_at.astimezone(IST).date().isoformat()}",
            )
            for row in rows
        ],
        total=_matching(rows),
    )


async def few_times_left(session: AsyncSession, *, limit: int = DEFAULT_LIMIT) -> AttentionSource:
    """Sheets of free times a running campaign or live line books into that are nearly used up, as
    the last look counted them (D-1427). It goes once times are added; one that runs low again after
    that is another (`notifications/few_times`)."""
    from apps.api.notifications import few_times

    rows = (
        await session.execute(
            text(
                "SELECT id, spreadsheet_id, name, free, low_since, count(*) OVER () AS matching "
                "FROM booking_sheets WHERE low_since IS NOT NULL AND free <= :most "
                "ORDER BY low_since DESC, id LIMIT :limit"
            ),
            {"most": get_settings().sheet_times_low, "limit": limit},
        )
    ).all()
    return AttentionSource(
        kind="few_times",
        items=[
            AttentionItem(
                kind="few_times",
                id=f"{row.id}:{int(row.low_since.timestamp())}",
                title=few_times.title(row.free, row.name),
                detail=few_times.DETAIL,
                rule=None,
                occurred_at=row.low_since,
                href="/attention",
                opens=few_times.sheet_address(row.spreadsheet_id),
            )
            for row in rows
        ],
        total=_matching(rows),
    )


async def save_number_message(session: AsyncSession) -> AttentionSource:
    """The "save our number" message of an account that has it on: that it is not going out, or
    that Meta charges the owner for it now (D-1159, `whatsapp/save_number_notice`)."""
    # Imported here: `whatsapp` reads this package.
    from apps.api.whatsapp import save_number_notice

    notice = await save_number_notice.read(session)
    if notice is None:
        return AttentionSource(kind="save_number_stopped", items=[], total=0)
    kind: AttentionKind
    if notice.state == "charged":
        kind = "save_number_charged"
        title = "Meta charges you for “Save our number”"
        detail = (
            "This WhatsApp to callers now goes from your own number, so Meta charges you "
            "for each one. You can switch it off."
        )
        href = "/integrations#caller-messages"
    elif notice.because == "provider_setup":
        kind = "save_number_stopped"
        title = "“Save our number” is not going out"
        detail = (
            "This WhatsApp to callers now goes from your own number. Add the message at your "
            "WhatsApp company to send it again."
        )
        href = "/integrations#caller-messages"
    else:
        kind = "save_number_stopped"
        title = "“Save our number” is not going out"
        detail = (
            "This WhatsApp to callers now goes from your own number. Connect your WhatsApp to "
            "send it again."
        )
        href = "/integrations#whatsapp"
    item = AttentionItem(
        kind=kind,
        id="save-number",
        title=title,
        detail=detail,
        rule=notice.because,
        occurred_at=notice.since,
        href=href,
    )
    return AttentionSource(kind=kind, items=[item], total=1)


#: What stops a client's WhatsApp (`whatsapp/stopped_notice.Because`): the title, one line, and the
#: part of the Integrations screen that mends it. "{message}" is the message's name there.
_WHATSAPP_STOPPED: Final[dict[str, tuple[str, str, str]]] = {
    "reconnect": ("WhatsApp is not sending", "Connect it again to start it.", "whatsapp"),
    "expiring": ("WhatsApp stops on {ends}", "Connect it again before then.", "whatsapp"),
    "payment": ("Meta could not take payment", "WhatsApp waits until you fix it.", "whatsapp"),
    "setup": ("WhatsApp is not sending", "One set-up step did not finish.", "whatsapp"),
    "stopped": ("WhatsApp is not sending", "Meta has stopped your number for now.", "whatsapp"),
    "refused": ("“{message}” is not going out", "Meta did not approve it.", "caller-messages"),
    "removed": ("“{message}” is not going out", "It was removed at Meta.", "caller-messages"),
    "unsent": ("“{message}” is not going out", "Meta did not get it.", "caller-messages"),
}


async def whatsapp_stopped(session: AsyncSession) -> AttentionSource:
    """The client's WhatsApp, or a message switched on in it, that has stopped sending."""
    # Imported here: `whatsapp` reads this package.
    from apps.api.whatsapp import stopped_notice
    from apps.api.whatsapp.caller_messages import MESSAGE_NAMES

    found = await stopped_notice.read(session)
    if any(one.because == "reconnect" for one in found):
        # A refused key an action met is already listed under its account, naming the agents.
        told = {one.id for one in await _stopped_accounts(session)}
        found = [one for one in found if str(one.credential_id) not in told]
    items = []
    for one in found:
        title, detail, part = _WHATSAPP_STOPPED[one.because]
        items.append(
            AttentionItem(
                kind="whatsapp_stopped",
                id=f"whatsapp-{one.because}-{one.message or 'account'}",
                title=title.format(
                    message=MESSAGE_NAMES[one.message] if one.message else "",
                    ends=day_words(one.ends.astimezone(IST)) if one.ends else "",
                ),
                detail=detail,
                rule=f"whatsapp_{one.because}",
                occurred_at=one.since,
                href=f"/integrations#{part}",
            )
        )
    return AttentionSource(kind="whatsapp_stopped", items=items, total=len(items))


async def papers_refused(session: AsyncSession) -> AttentionSource:
    """The business papers we turned down, a LIVE state: sending new ones moves the record on
    (`kyc.submit_for_manual_review`) and clears it. What was wrong stays on the page it opens,
    which is where it can be put right."""
    refused_at = (
        await session.execute(
            text("SELECT updated_at FROM kyc_records WHERE status = 'rejected' LIMIT 1")
        )
    ).scalar()
    if refused_at is None:
        return AttentionSource(kind="papers_refused", items=[], total=0)
    item = AttentionItem(
        kind="papers_refused",
        id="papers",
        title="Your business papers were not accepted",
        detail="See what we said, then send them again.",
        rule=None,
        occurred_at=refused_at,
        href="/verify-business",
    )
    return AttentionSource(kind="papers_refused", items=[item], total=1)


#: Kinds that say how something stands now, dated by when it began. They keep their place on the
#: page whatever came after: a line that stopped answering on Monday is still not answering on
#: Thursday, behind fifty calls that need a look.
STANDING_KINDS: Final[frozenset[AttentionKind]] = frozenset(
    {
        "inbound_stopped",
        "credit_low",
        "action_broken",
        "whatsapp_stopped",
        "forwarded_line_quiet",
        "papers_refused",
        "rights_request_due",
        "booking_needs_you",
        "few_times",
        "caller_memory_paused",
        "save_number_stopped",
        "save_number_charged",
    }
)

#: Rows of each kind that a whole page always holds, its first: the screen offers every kind with
#: its count, and choosing one that newer rows had pushed off showed an empty list.
KEPT_OF_A_KIND: Final = 3


async def attention_queue(
    session: AsyncSession, *, limit: int = DEFAULT_LIMIT, sends_papers: bool = False
) -> dict[str, Any]:
    """Every source, newest first, with per-kind counts for the nav badge.

    **A count and a page are different questions, and this answers both separately.**
    `counts`/`total` are how many things EXIST; `items` is the newest `limit` of them.
    They used to be one question — each source fetched 25 rows and the counts were `len()`
    over what came back — so a client with 40 blocked leads was told 25, and the nav badge,
    the screen's "showing N of M" and the operator planning the day all inherited it. A
    number that saturates silently is worse than a missing one: nothing about a flat 25
    says "this is a floor", so it gets read as a fact and planned against.

    Counting separately from fetching is the answer THIS REPO ALREADY CHOSE for the same
    bug one screen over: `LeadListOut.status_counts_matching_search` exists because a
    tally derived from a capped page told a client "new 0, contacted 0"
    (crm/schemas.py states it). Following the precedent also keeps one way of answering
    "how many" in the CRM, which is worth more than either implementation.

    Rejected, raising the cap: 25 → 200 moves the ceiling without removing it, and the
    number underneath is still `len(page)` in a bigger hat — it fails silently again at
    the first tenant who exceeds it, which is exactly the tenant who most needs the
    queue. Rejected, publishing the saturation as an `at_least` flag: it is honest, but
    it makes every consumer of the badge — this screen, the shell's bell, whatever reads
    the API next — carry two cases forever to save one aggregate over a 14-day,
    tenant-scoped window that the row query already scans.

    **One round trip per source, not two.** The count's scope here is IDENTICAL to the
    page's (same predicate, no offset, just newest-N), so each source's query carries
    `count(*) OVER () AS matching` on every row: the window is evaluated over the whole
    result set before LIMIT truncates it, so one statement answers both. That is the
    difference from `list_leads_page`, which genuinely needs two statements because its
    counts deliberately drop the `status` filter its rows keep.

    MEASURED, on one tenant seeded with a busy fortnight — 2,000 blocked leads, 400
    failed deliveries, 400 campaigns (800 contacts), 400 rejected KB sources — over a
    warm pooled connection to local pg16, median of 9 whole-queue runs, twice:

    - the four capped queries this replaces (LIMIT 25, no counts): 21.0ms / 22.2ms
    - the four shipped here (LIMIT 50 + `count(*) OVER ()`):       22.9ms / 22.4ms
    - eight statements: each page plus its own `SELECT count(*)`:  37.5ms / 41.5ms

    So the truth costs about **+1.4ms (+7%)**, and the obvious way of buying it would
    have cost +78% — the same four predicates scanned twice plus four more round trips.
    The window count is not free in principle: it denies the planner an early-terminating
    LIMIT and materializes the matching set. It is cheap here because that set is one
    tenant's 14-day backlog and the ORDER BY already had to see all of it.

    **Each source is fetched to the MERGED limit**, not to a smaller per-source one: the
    newest `limit` rows of a merge can all come from a single source, so a source capped
    lower would make "the N most recent" false while the sentence on the screen kept
    claiming it. When there are more rows than places, a whole page holds `KEPT_OF_A_KIND` of each
    kind first, then `STANDING_KINDS`, then the newest of the rest.
    """
    sources = [
        await blocked_leads(session, limit=limit),
        await failed_deliveries(session, limit=limit),
        await stalled_campaigns(session, limit=limit),
        await knowledge_waiting(session, limit=limit),
        await inbound_stopped(session, limit=limit),
        await broken_actions(session, limit=limit),
        await hot_leads(session, limit=limit),
        await bookings_waiting(session, limit=limit),
        await bookings_cancelled(session, limit=limit),
        await few_times_left(session, limit=limit),
        await calls_needing_you(session, limit=limit),
        await calls_cut_short(session, limit=limit),
        await failed_calls(session, limit=limit),
        await forwarded_line_quiet(session, limit=limit),
        await low_credit(session),
        await caller_memory_paused(session),
        await rights_requests_due(session, limit=limit),
        await save_number_message(session),
        await whatsapp_stopped(session),
    ]
    # `sends_papers`: only an owner may (`org:manage`), so nobody else is given it to do.
    if sends_papers:
        sources.append(await papers_refused(session))
    newest = sorted(
        (item for source in sources for item in source.items),
        key=lambda item: item.occurred_at,
        reverse=True,
    )
    # A shorter list, the bell's, is the newest news and offers no choice of kind.
    kept = KEPT_OF_A_KIND if limit >= DEFAULT_LIMIT else 0
    first = {id(item) for source in sources for item in source.items[:kept]}
    page = sorted(newest, key=lambda i: (id(i) not in first, i.kind not in STANDING_KINDS))[:limit]
    items = sorted(page, key=lambda item: item.occurred_at, reverse=True)
    # Kinds with nothing in them stay OUT of the map rather than answering 0 — the
    # documented contract (`AttentionOut.counts`) that the screen reads as "absent means
    # zero" when it decides which chips to draw.
    counts: dict[str, int] = {source.kind: source.total for source in sources if source.total}
    return {
        "total": sum(counts.values()),
        "counts": counts,
        "items": [
            {
                "kind": item.kind,
                "id": item.id,
                "title": item.title,
                "detail": item.detail,
                "rule": item.rule,
                "occurred_at": item.occurred_at,
                "href": item.href,
                "opens": item.opens,
            }
            for item in items
        ],
    }


__all__ = [
    "BLOCK_REMEDIES",
    "DEFAULT_LIMIT",
    "FAILED_CALL_DAYS",
    "GOAL_REACHED_DETAIL",
    "NEEDS_YOU_DETAIL",
    "SHEET_FAILURE_REMEDIES",
    "URGENT_DETAIL",
    "WINDOW_DAYS",
    "AttentionItem",
    "AttentionSource",
    "MissedDelivery",
    "attention_queue",
    "blocked_leads",
    "bookings_waiting",
    "caller_memory_paused",
    "calls_cut_short",
    "calls_needing_you",
    "failed_calls",
    "failed_deliveries",
    "few_times_left",
    "goal_outcome_labels",
    "goal_title",
    "hot_leads",
    "knowledge_waiting",
    "low_credit",
    "missed_deliveries",
    "papers_refused",
    "rights_requests_due",
    "save_number_message",
    "stalled_campaigns",
    "whatsapp_stopped",
    "who_is",
]
