"""A sentence that states a figure states the one the code keeps.

"The link works for 72 hours" is typed beside a constant that decides how long it works. Where
a sentence can take the figure from its constant it does; these are the ones that cannot sit in
an f-string (route summaries, alarm texts, words like "three days"). Each is rebuilt here from
its constant, so a constant that moves without its sentence fails with the sentence's file.

A figure a console SETTING can change is never on this list: it is read when the sentence is
written.
"""

from __future__ import annotations

import ast
from datetime import timedelta
from functools import cache
from pathlib import Path

import pytest
from apps.api.admin import service as admin_service
from apps.api.agents import readiness
from apps.api.api_keys import service as api_keys
from apps.api.authn import google, otp, sessions, tokens
from apps.api.billing import ai_quota, caps, list_rates, payment_admin_routes
from apps.api.billing import service as billing_service
from apps.api.compliance import carrier_complaints, kyc_documents
from apps.api.compliance import models as compliance
from apps.api.compliance.deletion import RECORDING_FLOOR_DAYS
from apps.api.compliance.retention_defaults import CALLER_MEMORY_DAYS
from apps.api.copilot import attachments, write_tools
from apps.api.copilot import models as copilot_models
from apps.api.crm import export_tickets, swipe
from apps.api.engine import carrier_complaints as carrier_proof
from apps.api.engine import plivo_reads
from apps.api.forwarding import quiet
from apps.api.healer import health
from apps.api.healer import status as status_page
from apps.api.ingest.models import (
    LEAD_CALL_RETRY_MAX_MINUTES,
    LEAD_CALL_RETRY_MIN_MINUTES,
    LEAD_CALL_WAIT_MAX_S,
)
from apps.api.ingest.service import TRANSACTIONAL_WINDOW
from apps.api.integrations import breaker, feed
from apps.api.kb import uploads
from apps.api.public_api import models as public_api
from apps.api.team_alerts import service as team_alerts
from apps.api.tenancy import billing_address, closure
from apps.api.whatsapp import signup, template_edit
from apps.workers import healer, retention, speech_to_text
from whyb_shared import document_ingest
from whyb_shared.calling_window import DEFAULT_WINDOW, MAX_AHEAD

REPO = Path(__file__).resolve().parents[1]

_WORDS = {
    1: "one",
    2: "two",
    3: "three",
    4: "four",
    5: "five",
    6: "six",
    7: "seven",
    10: "ten",
    15: "fifteen",
    30: "thirty",
}


def said(figure: float) -> str:
    """The figure as these sentences write it, in words."""
    return _WORDS[int(figure)] if figure in _WORDS else f"<{figure} has no word here>"


def days(span: timedelta) -> float:
    return span / timedelta(days=1)


def hours(span: timedelta) -> float:
    return span / timedelta(hours=1)


def minutes(span: timedelta) -> float:
    return span / timedelta(minutes=1)


def mb(size: int) -> int:
    return size // (1024 * 1024)


OPENS, CLOSES = (moment.hour for moment in DEFAULT_WINDOW)
PM = CLOSES - 12
KYC_MB = mb(kyc_documents.KYC_MAX_DOCUMENT_BYTES)
PROOF_MB = mb(carrier_proof.PROOF_MAX_BYTES)
_OPERATOR = sessions.REALM_TIMEOUTS["admin"]
_STAYING = sessions.REALM_TIMEOUTS["client"]

#: A file of the server, and a piece of a sentence it holds, written from the constant.
SENTENCES: tuple[tuple[str, str], ...] = (
    # Calling hours, which the platform fixes and no client, setting or agent widens.
    ("apps/api/compliance/service.py", f"between {OPENS}:00 and {CLOSES}:00 IST"),
    ("apps/api/compliance/outbound_pledge.py", f"between {OPENS}:00 and {CLOSES}:00 IST"),
    ("apps/api/campaigns/service.py", f"{OPENS:02}:00-{CLOSES:02}:00 IST"),
    ("apps/api/callbacks/routes.py", f"between {OPENS}am and {PM}pm India time"),
    ("apps/api/crm/swipe.py", f"between {OPENS}am and {PM}pm India time"),
    ("apps/api/crm/lead_dial.py", f"between {OPENS} am and {PM} pm"),
    ("apps/api/crm/service.py", f"({OPENS} am to {PM} pm)"),
    ("apps/api/crm/attention.py", f"Outside {OPENS}am to {PM}pm"),
    ("apps/api/campaigns/waiting_words.json", f"({OPENS}am to {PM}pm India time)"),
    ("apps/api/ingest/lead_policy.py", f"inside {OPENS} AM to {PM} PM"),
    (
        "apps/api/ingest/lead_policy.py",
        f"between {LEAD_CALL_RETRY_MIN_MINUTES} minutes and "
        f"{LEAD_CALL_RETRY_MAX_MINUTES // 60} hours",
    ),
    ("apps/api/ingest/lead_policy.py", f"seconds and {said(LEAD_CALL_WAIT_MAX_S / 3600)} hour"),
    ("apps/api/ingest/policy_routes.py", f"between {OPENS} AM and {PM} PM"),
    ("apps/api/copilot/account_actions.py", f"{OPENS} AM-{PM} PM"),
    ("apps/api/copilot/set_actions.py", f"Between {OPENS}am and {PM}pm India time"),
    ("apps/workers/first_run.py", f"within {OPENS}am to {PM}pm"),
    # Links and codes.
    ("apps/api/admin/routes.py", f"The {hours(admin_service.INVITE_TTL):.0f}-hour clock"),
    ("apps/api/tenancy/routes.py", f"the {hours(admin_service.INVITE_TTL):.0f}-hour clock"),
    (
        "apps/api/copilot/account_actions.py",
        f"works once, for {hours(admin_service.INVITE_TTL):.0f} hours",
    ),
    (
        "apps/workers/email_render.py",
        f"expires in {hours(tokens.TOKEN_LIFETIMES['invite_password']):.0f} hours",
    ),
    (
        "apps/workers/email_render.py",
        f"expires in {said(hours(tokens.TOKEN_LIFETIMES['password_reset']))} hour",
    ),
    ("apps/api/authn/service.py", f"work for {said(minutes(otp.OTP_LIFETIME))} minutes"),
    ("apps/api/authn/google.py", f"longer than {said(minutes(google.STATE_TTL))} minutes"),
    ("apps/api/whatsapp/signup.py", f"longer than {minutes(signup.SIGNUP_STATE.ttl):.0f} minutes"),
    ("apps/api/team_alerts/service.py", f"within {minutes(team_alerts.CODE_TTL):.0f} minutes"),
    (
        "apps/api/tenancy/billing_address_routes.py",
        f"within {minutes(billing_address.CODE_TTL):.0f} minutes",
    ),
    ("apps/api/copilot/routes.py", f"{said(minutes(write_tools.PROPOSAL_TTL))} minutes after it"),
    (
        "apps/api/copilot/lead_actions.py",
        f"within {said(export_tickets.TICKET_TTL_S / 60)} minutes",
    ),
    ("apps/api/crm/export_tickets.py", f"within {said(export_tickets.TICKET_TTL_S / 60)} minutes"),
    ("apps/api/api_keys/routes.py", f"another {days(api_keys.LIFETIME):.0f} days"),
    (
        "apps/api/admin/operator_routes.py",
        f"{minutes(_OPERATOR.idle):.0f} minutes idle and {hours(_OPERATOR.absolute):.0f} hours",
    ),
    (
        "apps/api/authn/stay_signed_in_routes.py",
        f"idle for {hours(_STAYING.idle):.0f} hours and last {days(_STAYING.absolute):.0f} days",
    ),
    # What is kept, and for how long.
    ("apps/api/compliance/caller_memory.py", f"kept for {CALLER_MEMORY_DAYS} days"),
    ("apps/api/agents/routes.py", f"deleted after {CALLER_MEMORY_DAYS} days"),
    ("apps/api/compliance/tenant_erasure.py", f"{RECORDING_FLOOR_DAYS}-day floor"),
    ("apps/api/core/alarm_guide.py", f"{RECORDING_FLOOR_DAYS}-day recording floor"),
    (
        "apps/api/integrations/service.py",
        f"kept for {days(retention.RELIABILITY_PRUNE_AFTER):.0f} days",
    ),
    ("apps/api/integrations/feed.py", f"older than {days(feed.FEED_RETENTION):.0f} days"),
    ("apps/workers/webhooks_feed.py", f"older than {days(feed.FEED_RETENTION):.0f} days"),
    ("apps/workers/api_requests.py", f"past {public_api.RETENTION_DAYS} days"),
    ("apps/api/tenancy/closure_routes.py", f"erased after {closure.GRACE_DAYS} days"),
    (
        "apps/workers/kyc_notices.py",
        f"deleted {days(kyc_documents.OWNER_ID_MAX_HOLD):.0f} days after upload",
    ),
    (
        "apps/api/compliance/kyc_routes.py",
        f"after {days(kyc_documents.OWNER_ID_MAX_HOLD):.0f} days if nobody does",
    ),
    ("apps/api/healer/routes.py", "in the last ninety days"),
    # The law's own periods.
    ("apps/api/compliance/rights_desk_routes.py", f"the {compliance.RIGHTS_RESPONSE_DAYS}-day"),
    ("apps/api/copilot/console_reads.py", f"within {compliance.RIGHTS_RESPONSE_DAYS} days"),
    (
        "apps/api/compliance/call_purpose.py",
        f"{compliance.INQUIRY_CONSENT_WINDOW_DAYS} days from their enquiry",
    ),
    (
        "apps/api/compliance/call_purpose.py",
        f"{compliance.APPLICATION_CONSENT_WINDOW_MONTHS} months from their application",
    ),
    (
        "apps/api/ingest/routes.py",
        f"more than {said(compliance.INQUIRY_CONSENT_WINDOW_DAYS)} days old",
    ),
    (
        "apps/api/crm/attention.py",
        f"more than {said(compliance.INQUIRY_CONSENT_WINDOW_DAYS)} days after",
    ),
    ("apps/api/campaigns/service.py", f"within {said(minutes(TRANSACTIONAL_WINDOW))} minutes"),
    (
        "apps/api/compliance/carrier_complaints.py",
        f"within {said(carrier_complaints.PROOF_DAYS)} days",
    ),
    ("apps/api/core/alarm_guide.py", f"within {carrier_complaints.PROOF_DAYS} days"),
    # Files.
    (
        "apps/api/compliance/kyc_documents.py",
        f"up to {KYC_MB} MB",
    ),
    (
        "apps/api/compliance/kyc_routes.py",
        f"at most {KYC_MB} MB",
    ),
    (
        "apps/api/compliance/carrier_complaints.py",
        f"at most {PROOF_MB} MB",
    ),
    (
        "apps/api/billing/payment_admin_routes.py",
        f"at most {mb(payment_admin_routes._EVIDENCE_MAX_BYTES)} MB",
    ),
    ("apps/api/kb/routes.py", f"up to {mb(uploads.MAX_UPLOAD_BYTES)} MB"),
    ("apps/api/copilot/attachment_routes.py", f"Up to {mb(attachments.MAX_FILE_BYTES)} MB a file"),
    ("apps/api/copilot/attachment_routes.py", f"{mb(attachments.MAX_PICTURE_BYTES)} MB a picture"),
    ("apps/api/copilot/attachment_routes.py", f"{mb(attachments.MAX_PDF_BYTES)} MB a PDF"),
    ("apps/api/copilot/attachment_routes.py", f"up to {attachments.MAX_FILES} files"),
    ("apps/api/teach/routes.py", f"under {speech_to_text.CLIP_CEILING_S} seconds"),
    ("apps/api/first_run/routes.py", f"under {speech_to_text.CLIP_CEILING_S} seconds"),
    # Money.
    ("apps/api/billing/ai_quota.py", f"passed {ai_quota.PLATFORM_BRAKE_WARN_AT:.0%}"),
    ("apps/api/billing/caps.py", f"used {caps.CAP_WARN_AT:.0%}"),
    ("apps/api/billing/credit_routes.py", f"above ₹{billing_service.LARGE_GRANT_INR:,.0f}"),
    ("apps/api/ops/config_routes.py", f"at least {list_rates.CARD_NOTICE_DAYS} days out"),
    # What an alarm or a notice waited for.
    ("apps/api/crm/attention.py", f"for {said(days(quiet.QUIET_AFTER))} days"),
    ("apps/api/forwarding/quiet.py", f"for {said(days(quiet.QUIET_AFTER))} days"),
    ("apps/api/integrations/routes.py", f"failed for {said(days(breaker.STREAK))} days"),
    ("apps/workers/webhooks_breaker.py", f"failing for {said(days(breaker.STREAK))} days"),
    ("apps/api/crm/attention.py", f"after {said(days(breaker.STREAK))} days of failures"),
    ("apps/api/agents/readiness.py", f"in the last {days(readiness.MISSED_WINDOW):.0f} days"),
    ("apps/api/healer/wording.py", f"within {said(health.SHORT_CALL_S)} seconds"),
    ("apps/workers/healer.py", f"within {said(health.SHORT_CALL_S)} seconds"),
    ("apps/api/healer/wording.py", f"three {minutes(health.WINDOW):.0f}-minute windows"),
    ("apps/api/healer/wording.py", f"requests in {said(healer.OUTAGE_WINDOW_MIN)} minutes"),
    ("apps/api/healer/wording.py", f"after {healer.QUIET_MINUTES} quiet minutes"),
    ("apps/api/healer/wording.py", f"for {said(hours(healer.PROBATION))} hours"),
    ("apps/api/healer/playbooks.py", f"for {said(healer.QUIET_MINUTES)} minutes"),
    # What a vendor allows.
    ("apps/api/whatsapp/template_edit.py", f"{said(template_edit.EDITS_A_MONTH)} times in 30 days"),
    ("apps/api/ops/carrier_recordings_routes.py", f"last {plivo_reads.RECORDING_WINDOW_DAYS} days"),
)


@cache
def _sentences(rel: str) -> str:
    """Every string the file holds, comments and docstrings aside, an f-string's pieces joined;
    a data file whole."""
    source = (REPO / rel).read_text(encoding="utf-8")
    if rel.endswith(".json"):
        return source
    tree = ast.parse(source)
    prose = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Expr)}
    held: list[str] = []
    for node in ast.walk(tree):
        if id(node) in prose:
            continue
        if isinstance(node, ast.JoinedStr):
            held.append(
                "".join(
                    str(part.value) if isinstance(part, ast.Constant) else "{}"
                    for part in node.values
                )
            )
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            held.append(node.value)
    return "\n".join(held)


@pytest.mark.parametrize(("rel", "words"), SENTENCES)
def test_a_sentence_states_the_figure_the_code_keeps(rel: str, words: str) -> None:
    assert words in _sentences(rel), f"{rel} no longer says {words!r}: change it with its constant"


def test_the_same_limit_kept_twice_is_one_figure() -> None:
    """Pairs that cannot import one another: a database CHECK, a schema module that imports no
    service, a shared package that imports no app."""
    assert tokens.TOKEN_LIFETIMES["invite_password"] == admin_service.INVITE_TTL
    assert copilot_models.MAX_UPLOAD_BYTES == attachments.MAX_FILE_BYTES
    assert uploads.MAX_UPLOAD_BYTES == document_ingest.MAX_SOURCE_BYTES
    assert f"<= {kyc_documents.KYC_MAX_DOCUMENT_BYTES}" in _sentences(
        "apps/api/compliance/models.py"
    )
    assert timedelta(days=30) == MAX_AHEAD
    assert status_page.HISTORY_DAYS == 90
    assert timedelta(minutes=2) == swipe.MIN_LEAD_TIME
