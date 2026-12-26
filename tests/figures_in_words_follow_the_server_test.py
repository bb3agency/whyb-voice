"""A sentence on a screen that states one of our own figures states the one the server holds.

These are figures fixed in code, so a page may say them in words; what it may not do is go on
saying the old one after the code moved. Each row names the file, the words and the constant
they come from. A figure an operator can change from the console has no row here: a page reads
it from the API or says the rule without the number (`apps/web/tests/liveFigures.test.ts`).
"""

from __future__ import annotations

import re
from datetime import time, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from annotated_types import Ge, Le
from apps.api.actions import execution, in_call, pre_dial, schema, sheets
from apps.api.actions.models import ACTION_KINDS
from apps.api.admin.service import INVITE_TTL
from apps.api.api_keys import service as api_keys
from apps.api.authn.otp import OTP_LIFETIME
from apps.api.authn.sessions import REALM_TIMEOUTS
from apps.api.authn.tokens import TOKEN_LIFETIMES
from apps.api.billing.rates import CLIENT_PULSE_SECONDS, VOICE_TIER_LABELS
from apps.api.callbacks.service import GRACE
from apps.api.campaigns.service import DEFAULT_RETRY_POLICY
from apps.api.campaigns.workspace_routes import MAX_TEST_NUMBERS
from apps.api.compliance import kyc_documents
from apps.api.compliance.models import (
    APPLICATION_CONSENT_WINDOW_MONTHS,
    INQUIRY_CONSENT_WINDOW_DAYS,
    RECONSENT_LOCKOUT_DAYS,
    RIGHTS_RESPONSE_DAYS,
)
from apps.api.compliance.retention_defaults import (
    CALLER_MEMORY_DAYS,
    DEFAULT_RETENTION_POLICIES,
)
from apps.api.follow_ups import definition as follow_ups
from apps.api.follow_ups.service import RESULT_DAYS
from apps.api.forwarding.models import DEFAULT_RING_SECONDS, RING_SECONDS
from apps.api.forwarding.quiet import QUIET_AFTER
from apps.api.healer.status import HISTORY_DAYS
from apps.api.ingest.lead_policy import OPEN_PLUS
from apps.api.ingest.service import MAX_GRACE_MINUTES, TRANSACTIONAL_WINDOW
from apps.api.integrations import breaker
from apps.api.integrations import service as integrations
from apps.api.public_api.activity import ACTIVITY_LIMIT
from apps.api.tenancy.business_profile import MAX_CONTACTS
from apps.api.tenancy.closure import GRACE_DAYS
from apps.workers import owner_digest
from apps.workers.action_audit import INVOCATION_LOG_DAYS
from pydantic import BaseModel
from whyb_shared.calling_window import DEFAULT_WINDOW

WEB = Path(__file__).resolve().parents[1] / "apps" / "web" / "src"
CLIENT = "app/c/[slug]"
PUBLIC = "app/(public)"
GUIDES = "lib/marketing/content/guides"
CONNECT = "lib/marketing/content/integrations"

_ONES = ("no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")


def _word(n: int | float) -> str:
    whole = int(n)
    assert whole == n, f"{n} has no whole word"
    return {20: "twenty", 30: "thirty"}.get(whole) or _ONES[whole]


def _hours(span: timedelta) -> int:
    return int(span.total_seconds() // 3600)


def _minutes(span: timedelta) -> int:
    return int(span.total_seconds() // 60)


def _bound(model: type[BaseModel], field: str, kind: type[Ge] | type[Le]) -> Decimal:
    (found,) = [m for m in model.model_fields[field].metadata if isinstance(m, kind)]
    return Decimal(str(found.ge if isinstance(found, Ge) else found.le))


def _clock(at: time, *, gap: str) -> str:
    assert at.minute == 0
    return f"{at.hour % 12 or 12}{gap}{'am' if at.hour < 12 else 'pm'}"


def _about(hour: int, minute: int) -> str:
    """The nearest hour, which is how a page says when a daily email arrives."""
    return _clock(time((hour + (minute >= 30)) % 24), gap="")


def _indian(rupees: Decimal) -> str:
    digits = str(int(rupees))
    head, tail = digits[:-3], digits[-3:]
    pairs = re.findall(r"\d{1,2}(?=(?:\d{2})*$)", head)
    return "₹" + ",".join([*pairs, tail]) if head else "₹" + tail


_KEPT = {row["data_category"]: int(row["ttl_days"]) for row in DEFAULT_RETENTION_POLICIES}
_IDLE, _MOST = REALM_TIMEOUTS["client"].idle, REALM_TIMEOUTS["client"].absolute
_SESSION = f"Ends after {_hours(_IDLE)} hours idle, or {_MOST.days} days at most."
_RESET = f"Works once, for {_hours(TOKEN_LIFETIMES['password_reset'])} hour."
_RETRYING = sum(integrations.WEBHOOK_RETRY_SCHEDULE, timedelta())
_STEP = int(CLIENT_PULSE_SECONDS)
_OPEN, _SHUT = DEFAULT_WINDOW
_CLEAR, _STUDIO = VOICE_TIER_LABELS["clear"], VOICE_TIER_LABELS["studio"]
_LINK_LIFE = tuple(
    int(_bound(schema.PaymentLinkConfig, "expire_minutes", kind)) for kind in (Ge, Le)
)
_AMOUNTS = (
    _indian(_bound(schema.PaymentLinkConfig, "min_amount_inr", Ge)),
    _indian(_bound(schema.PaymentLinkConfig, "max_amount_inr", Le)),
)

SAID: list[tuple[str, str]] = [
    # Signing in
    ("app/(auth)/auth/account/page.tsx", _SESSION),
    (f"{CLIENT}/account/AccountScreen.tsx", _SESSION),
    (
        "components/authn/staySignedInRow.tsx",
        f"idle, or {_hours(REALM_TIMEOUTS['admin'].absolute)} hours at most.",
    ),
    ("app/(auth)/auth/reset-password/page.tsx", _RESET),
    ("components/authn/resetRequestForm.tsx", _RESET),
    ("app/(auth)/auth/admin/reset-password/page.tsx", _RESET),
    ("components/authn/emailVerificationPanel.tsx", f"valid for {_minutes(OTP_LIFETIME)} minutes"),
    ("components/authn/signInForm.tsx", f"Valid for {_minutes(OTP_LIFETIME)} minutes"),
    (f"{CLIENT}/settings/team/InviteForm.tsx", f"It works once, for {_hours(INVITE_TTL)} hours."),
    # Calling hours, which the law fixes
    (f"{PUBLIC}/trust/page.tsx", f"{_clock(_OPEN, gap='')} to {_clock(_SHUT, gap='')}"),
    ("lib/marketing/compliance.ts", f"{_clock(_OPEN, gap='')} to {_clock(_SHUT, gap='')}"),
    (f"{GUIDES}/is-ai-calling-legal-in-india.ts", f"{_clock(_OPEN, gap=' ')}"),
    # What is kept, and for how long
    (f"{PUBLIC}/trust/page.tsx", f"recordings are deleted after {_KEPT['recording']} days"),
    # Append-only: nothing deletes it, so no page may give it a term.
    (f"{PUBLIC}/trust/page.tsx", "The consent log is kept."),
    (f"{PUBLIC}/at-a-glance/page.tsx", f"Recordings for {_KEPT['recording']} days by default"),
    ("lib/marketing/compliance.ts", f"Recordings kept at least {_KEPT['recording']} days"),
    (
        f"{GUIDES}/payment-reminder-call-script.ts",
        f"recordings are deleted after {_KEPT['recording']} days",
    ),
    (
        f"{CLIENT}/agents/panels/callerContinuity.tsx",
        f"Deleted after {CALLER_MEMORY_DAYS} days",
    ),
    (f"{CLIENT}/integrations/whatsapp/AccountControl.tsx", f"for {INVOCATION_LOG_DAYS} days"),
    (f"{CLIENT}/settings/close-account/CloseAccountScreen.tsx", f"{GRACE_DAYS} days to come back"),
    (
        f"{CLIENT}/verify-business/About.tsx",
        f"after {kyc_documents.OWNER_ID_MAX_HOLD.days} days",
    ),
    ("app/status/StatusScreen.tsx", f"in the last {HISTORY_DAYS} days"),
    (f"{CLIENT}/data-rights/deskCopy.ts", f"gives you {RIGHTS_RESPONSE_DAYS} days"),
    # New enquiries and forms
    (
        "app/solutions/page.tsx",
        f"more than {_word(_minutes(TRANSACTIONAL_WINDOW))} minutes after the form",
    ),
    (
        f"{GUIDES}/how-fast-to-call-a-new-lead.ts",
        f"more than {_minutes(TRANSACTIONAL_WINDOW)} minutes before the enquiry reached us",
    ),
    (
        f"{CONNECT}/website-forms.ts",
        f"over {_word(_minutes(TRANSACTIONAL_WINDOW))} minutes old",
    ),
    (f"{CONNECT}/meta-lead-ads.ts", f"over {_minutes(TRANSACTIONAL_WINDOW)} minutes later"),
    (f"{CONNECT}/indiamart.ts", f"older than {_word(INQUIRY_CONSENT_WINDOW_DAYS)} days"),
    (
        f"{CONNECT}/property-portals.ts",
        f"less than {_word(INQUIRY_CONSENT_WINDOW_DAYS)} days old",
    ),
    (f"{CONNECT}/property-portals.ts", f"for up to {MAX_GRACE_MINUTES // 60} hours"),
    (
        f"{CLIENT}/lead-sources/AddSourceDrawer.tsx",
        f"within {_word(INQUIRY_CONSENT_WINDOW_DAYS)} days",
    ),
    (
        f"{CLIENT}/lead-sources/FieldsDrawer.tsx",
        f"call for {INQUIRY_CONSENT_WINDOW_DAYS} days after it",
    ),
    (
        f"{CLIENT}/lead-sources/FieldsDrawer.tsx",
        f"call for {APPLICATION_CONSENT_WINDOW_MONTHS} months after it",
    ),
    (
        f"{GUIDES}/how-fast-to-call-a-new-lead.ts",
        f"call {_word(_hours(OPEN_PLUS))} hours after you open",
    ),
    # Follow-ups, tries and call-backs
    (
        f"{GUIDES}/how-fast-to-call-a-new-lead.ts",
        "after a wait you choose, up to a day"
        if follow_ups.CALL_WAIT_MAX_MINUTES == 1440
        else f"up to {follow_ups.CALL_WAIT_MAX_MINUTES} minutes",
    ),
    (
        f"{GUIDES}/how-fast-to-call-a-new-lead.ts",
        f"up to {_word(follow_ups.CALL_RETRIES_MAX)} times after that first call",
    ),
    (
        f"{GUIDES}/appointment-reminder-call-script.ts",
        f"up to {_word(follow_ups.CALL_RETRIES_MAX)} more times",
    ),
    (
        f"{GUIDES}/auto-dialer-vs-ai-calling-agent.ts",
        f"makes {_word(DEFAULT_RETRY_POLICY['max_attempts'])} tries in all unless you change it",
    ),
    (
        f"{GUIDES}/ai-receptionist-for-small-business.ts",
        f"After {_word(_hours(GRACE))} hours of trying",
    ),
    (
        f"{GUIDES}/ai-receptionist-for-small-business.ts",
        f"Pick up to {_word(MAX_CONTACTS)} people",
    ),
    (
        f"{GUIDES}/ai-receptionist-for-small-business.ts",
        f"rings for about {DEFAULT_RING_SECONDS} seconds",
    ),
    (
        "components/forwarding/copy.ts",
        f"take {min(RING_SECONDS)} to {max(RING_SECONDS)} seconds",
    ),
    (
        f"{CLIENT}/phone-number/ExistingNumber.tsx",
        f"No calls in {_word(QUIET_AFTER.days)} days",
    ),
    (f"{CLIENT}/follow-ups/FollowUpsScreen.tsx", f"Reached the goal ({RESULT_DAYS} days)"),
    # What an agent does on a call
    (f"{PUBLIC}/at-a-glance/page.tsx", f"{_word(len(ACTION_KINDS)).capitalize()} actions"),
    ("lib/marketing/compare.ts", f"The {_word(len(ACTION_KINDS))} actions"),
    (
        f"{CONNECT}/google-calendar.ts",
        f"offers up to {_word(execution.FREE_SLOTS_OFFERED)} free times",
    ),
    (f"{CONNECT}/google-sheets.ts", f"in the first {sheets.LOOKUP_MAX_ROWS:,} rows"),
    (f"{CONNECT}/hubspot.ts", f"up to {_word(pre_dial.PRE_DIAL_BUDGET_S)} seconds"),
    (
        f"{CONNECT}/your-own-api.ts",
        f"about {_word(execution.REQUEST_TIMEOUT_S)} seconds",
    ),
    (
        f"{CONNECT}/razorpay.ts",
        f"One call makes at most {_word(in_call.PER_CALL_LIMITS['payment_link'])} links",
    ),
    (f"{CONNECT}/razorpay.ts", f"From {_AMOUNTS[0]} up to {_AMOUNTS[1]}"),
    (f"{CONNECT}/razorpay.ts", f"{_LINK_LIFE[0]} minutes to {_LINK_LIFE[1] // 1440} days"),
    (
        f"{CONNECT}/whatsapp.ts",
        "at most twice in one call"
        if in_call.PER_CALL_LIMITS["whatsapp"] == 2
        else f"at most {in_call.PER_CALL_LIMITS['whatsapp']} times in one call",
    ),
    (f"{CONNECT}/whatsapp.ts", f"again for {RECONSENT_LOCKOUT_DAYS} days"),
    # What we send to other systems
    (f"{PUBLIC}/developers/page.tsx", f"retry for about {_hours(_RETRYING)} hours"),
    (
        f"{CONNECT}/google-sheets.ts",
        "tried again by itself for about a day"
        if 20 <= _hours(_RETRYING) <= 30
        else f"tried again by itself for about {_hours(_RETRYING)} hours",
    ),
    (f"{PUBLIC}/developers/page.tsx", f"expires after {api_keys.LIFETIME.days} days"),
    (
        f"{CLIENT}/integrations/developers/DevelopersScreen.tsx",
        f"stop after {api_keys.LIFETIME.days} days",
    ),
    (
        f"{CLIENT}/integrations/IntegrationsScreen.tsx",
        f"Both secrets work for {integrations.ROTATION_GRACE_MINUTES // 60} hours.",
    ),
    (f"{CLIENT}/integrations/DeliveryLog.tsx", f"failed for {_word(breaker.STREAK.days)} days"),
    (
        f"{CLIENT}/integrations/developers/DevelopersScreen.tsx",
        f"The last {ACTIVITY_LIMIT}, newest first.",
    ),
    (
        f"{CLIENT}/campaigns/CampaignBoosters.tsx",
        f"saved for next time. Up to {MAX_TEST_NUMBERS}.",
    ),
    (
        f"{CLIENT}/settings/alerts/DailySummary.tsx",
        f"around {_about(owner_digest.MORNING_HOUR, owner_digest.MORNING_MINUTE)}",
    ),
    (
        f"{CLIENT}/settings/alerts/DailySummary.tsx",
        f"around {_about(owner_digest.SEND_HOUR, owner_digest.SEND_MINUTE)}",
    ),
    # What a client calls the two voices, where a screen has no answer from the API to read
    ("lib/firstAgent.ts", f"{_STUDIO} voices aren't available right now, so it uses a {_CLEAR}"),
    ("lib/helpPages.ts", f"depends on the voice: {_CLEAR} or {_STUDIO}."),
    ("components/engineCatalogueList.tsx", f"A {_CLEAR} voice plays a short sample"),
    ("components/engineCatalogueList.tsx", f"{_STUDIO} voices are not available"),
    (f"{CLIENT}/agents/panels/voiceTuning.tsx", f"Loudness and emotion need a {_STUDIO} voice."),
    (f"{CLIENT}/billing/VoiceTiers.tsx", f"{_CLEAR} or {_STUDIO}"),
    # How a call is counted
    (f"{GUIDES}/ai-calling-agent-price-in-india.ts", f"Counted in {_STEP}-second steps"),
    (f"{GUIDES}/how-fast-to-call-a-new-lead.ts", f"in {_STEP}-second steps"),
    (f"{GUIDES}/forward-your-number-to-an-ai-agent.ts", f"counted in {_STEP}-second steps"),
]


def _words(file: str) -> str:
    """The file's sentences as one line: a string cut over several lines is put back together."""
    source = (WEB / file).read_text(encoding="utf-8")
    return re.sub(r"\s+", " ", re.sub(r"[\"'`]\s*\+\s*[\"'`]", "", source))


@pytest.mark.parametrize(("file", "said"), SAID, ids=[f"{Path(f).stem}: {s}" for f, s in SAID])
def test_the_page_says_the_figure_the_code_holds(file: str, said: str) -> None:
    assert said in _words(file), f"{file} no longer says “{said}”"


def test_half_minute_steps_are_said_only_while_that_is_the_step() -> None:
    """Three pages say the step as "half a minute"; that is one figure in another spelling."""
    said = [
        path.name
        for path in (WEB / "lib" / "marketing" / "content").rglob("*.ts")
        if re.search(r"half[- ]minutes?\b", path.read_text(encoding="utf-8"))
    ]
    assert _STEP == 30 or not said, f"these pages still say half a minute: {said}"
