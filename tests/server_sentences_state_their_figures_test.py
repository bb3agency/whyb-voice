"""A sentence our own code says about one of its own figures states the figure the code holds.

The reader is a client, an operator or Pip, and the sentence and its constant stand in different
lines or different files, so moving the constant alone would leave the old figure on the screen.
Each row names the file, the words and the constant they come from. The pages' own sentences are
in `figures_in_words_follow_the_server_test.py`; a figure an operator can change has no row in
either, because its sentence is composed from the setting.
"""

from __future__ import annotations

import ast
import inspect
import json
import re
from datetime import timedelta
from functools import cache
from pathlib import Path

import pytest
from apps.api.admin.service import RESEND_MAX_SENDS, RESEND_MIN_INTERVAL
from apps.api.authn.google import STATE_TTL
from apps.api.authn.otp import OTP_LIFETIME
from apps.api.billing.display import display_inr
from apps.api.billing.payment_admin_routes import _EVIDENCE_MAX_BYTES
from apps.api.billing.razorpay_api import MANDATE_MAX_DEBIT_INR
from apps.api.compliance.carrier_complaints import COMPLAINANT_WINDOW_DAYS
from apps.api.compliance.kyc_documents import KYC_MAX_DOCUMENT_BYTES, OWNER_ID_MAX_HOLD
from apps.api.compliance.models import (
    APPLICATION_CONSENT_WINDOW_MONTHS,
    INQUIRY_CONSENT_WINDOW_DAYS,
    RIGHTS_RESPONSE_DAYS,
)
from apps.api.compliance.retention_defaults import CALLER_MEMORY_DAYS, DEFAULT_RETENTION_POLICIES
from apps.api.crm.export_tickets import TICKET_TTL_S
from apps.api.crm.swipe import MAX_AHEAD, MIN_LEAD_TIME
from apps.api.engine.carrier_complaints import PROOF_MAX_BYTES
from apps.api.forwarding.models import RING_SECONDS
from apps.api.forwarding.quiet import QUIET_AFTER
from apps.api.ingest import lead_policy
from apps.api.ingest.service import TRANSACTIONAL_WINDOW
from apps.api.integrations.breaker import STREAK
from apps.api.integrations.feed import FEED_RETENTION
from apps.api.ops.admin_warnings import CODE_TTL as ADMIN_CODE_TTL
from apps.api.reliability.service import replay_dead_letters
from apps.api.team_alerts.service import CODE_TTL as CONTACT_CODE_TTL
from apps.api.tenancy.call_lines import SELF_SERVE_LINES_MAX
from apps.api.tenancy.setup_nudges import EVIDENCE_WINDOW
from apps.api.whatsapp.signup import SIGNUP_STATE
from apps.workers.settings import WorkerSettings
from whyb_shared.mayna_hearing import LANGUAGES_MAX

ROOT = Path(__file__).resolve().parents[1]
ADMIN = ROOT / "apps" / "web" / "src" / "app" / "admin"
_ONES = ("no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")
_KEPT = {row["data_category"]: int(row["ttl_days"]) for row in DEFAULT_RETENTION_POLICIES}


def _word(n: float) -> str:
    assert n == int(n), f"{n} has no whole word"
    return _ONES[int(n)]


def _minutes(span: timedelta) -> int:
    whole = span / timedelta(minutes=1)
    assert whole == int(whole)
    return int(whole)


def _mb(size: int) -> str:
    assert size % 1024**2 == 0
    return f"at most {size // 1024**2} MB"


SAID: list[tuple[str, str]] = [
    ("authn/service.py", f"Codes work for {_word(_minutes(OTP_LIFETIME))} minutes"),
    ("authn/google.py", f"it took longer than {_word(_minutes(STATE_TTL))} minutes."),
    ("crm/export_tickets.py", f"within {_word(TICKET_TTL_S / 60)} minutes."),
    ("copilot/lead_actions.py", f"on this card within {_word(TICKET_TTL_S / 60)} minutes."),
    ("crm/swipe.py", f"at least {_word(_minutes(MIN_LEAD_TIME))} minutes from now."),
    ("crm/swipe.py", f"within the next {MAX_AHEAD.days} days."),
    ("crm/attention.py", f"none has for {_word(QUIET_AFTER.days)} days."),
    ("crm/attention.py", f"No calls from for {_word(QUIET_AFTER.days)} days"),
    ("crm/attention.py", f"paused after {_word(STREAK.days)} days of failures."),
    ("copilot/console_reads.py", f"must be answered within {RIGHTS_RESPONSE_DAYS} days."),
    ("copilot/console_reads.py", f" past the {RIGHTS_RESPONSE_DAYS}-day deadline, "),
    ("compliance/caller_memory.py", f"that notes are kept for {CALLER_MEMORY_DAYS} days"),
    ("agents/routes.py", f"is deleted after {CALLER_MEMORY_DAYS} days or sooner"),
    ("compliance/kyc_routes.py", f"or after {OWNER_ID_MAX_HOLD.days} days if nobody does."),
    ("compliance/kyc_documents.py", f"can be up to {KYC_MAX_DOCUMENT_BYTES // 1024**2} MB."),
    (
        "compliance/carrier_complaints.py",
        f"Proof must be a PDF, PNG or JPEG of {_mb(PROOF_MAX_BYTES)}.",
    ),
    (
        "billing/payment_admin_routes.py",
        f"must be a PDF, JPEG or PNG of {_mb(_EVIDENCE_MAX_BYTES)}.",
    ),
    ("compliance/call_purpose.py", f"{_minutes(TRANSACTIONAL_WINDOW)} minutes"),
    ("compliance/call_purpose.py", f"{INQUIRY_CONSENT_WINDOW_DAYS} days from their enquiry"),
    (
        "compliance/call_purpose.py",
        f"{APPLICATION_CONSENT_WINDOW_MONTHS} months from their application",
    ),
    ("team_alerts/service.py", f"enter it within {_minutes(CONTACT_CODE_TTL)} minutes."),
    ("whatsapp/signup.py", f"it took longer than {_minutes(SIGNUP_STATE.ttl)} minutes."),
    (
        "ingest/lead_policy.py",
        f"Keep trying for between {lead_policy.CALLBACK_GRACE_MIN} minutes and "
        f"{lead_policy.CALLBACK_GRACE_MAX // 60} hours.",
    ),
    (
        "ingest/lead_policy.py",
        f"Call back between 1 and {lead_policy.CALLBACK_DEFAULT_DAYS_MAX} days later.",
    ),
    ("ingest/lead_policy.py", f"Retry at most {lead_policy.RETRY_MAX} times."),
    (
        "forwarding/service.py",
        f"Choose a ring time of {min(RING_SECONDS)} to {max(RING_SECONDS)} seconds",
    ),
    ("integrations/feed.py", f"it is older than {FEED_RETENTION.days} days"),
    ("tenancy/setup_nudges.py", f" in the last {EVIDENCE_WINDOW.days} days "),
    (
        "tenancy/routes.py",
        f"one send every {_word(_minutes(RESEND_MIN_INTERVAL))} minutes and "
        f"{_word(RESEND_MAX_SENDS)} sends in all",
    ),
    ("ops/config_catalog.py", f"past the {_word(SELF_SERVE_LINES_MAX)} it adds itself."),
    ("ops/config_catalog.py", f"Different people within {_word(COMPLAINANT_WINDOW_DAYS)} days."),
    ("compliance/tenant_erasure.py", f"the {_KEPT['recording']}-day floor"),
]


@cache
def _sentences(file: str) -> str:
    """Every string of the module, an f-string's holes left empty."""
    tree = ast.parse((ROOT / "apps" / "api" / file).read_text(encoding="utf-8"))
    said: list[str] = []
    for node in ast.walk(tree):
        parts = node.values if isinstance(node, ast.JoinedStr) else [node]
        said.append(
            "".join(p.value for p in parts if isinstance(p, ast.Constant) and type(p.value) is str)
        )
    return re.sub(r"[ \n]+", " ", "\n".join(said))


@pytest.mark.parametrize(("file", "said"), SAID)
def test_the_sentence_states_the_figure_the_code_holds(file: str, said: str) -> None:
    assert said in _sentences(file), f"apps/api/{file} no longer says “{said}”"


def test_the_whatsapp_code_message_expires_when_the_code_does() -> None:
    """Meta writes "This code expires in N minutes" from the figure our template sends it."""
    drafts = json.loads((ROOT / "apps/api/ops/admin_whatsapp_templates.json").read_text("utf-8"))
    assert drafts["admin_code"]["minutes"] == _minutes(ADMIN_CODE_TTL)


def test_the_review_page_names_the_hour_the_weekly_draw_runs() -> None:
    (draw,) = [job for job in WorkerSettings.cron_jobs if "draw_qa_samples" in job.name]
    assert draw.weekday == {0}
    assert isinstance(draw.hour, set) and isinstance(draw.minute, set)
    (hour,), (minute,) = draw.hour, draw.minute
    page = (ADMIN / "qa-sampling" / "QaQueueScreen.tsx").read_text(encoding="utf-8")
    assert f"New calls are picked Monday at {hour:02}:{minute:02} IST." in page


def test_the_hearing_card_names_the_most_languages_mayna_takes() -> None:
    card = (ADMIN / "ops" / "voices" / "hosted" / "MaynaHearingCard.tsx").read_text("utf-8")
    assert f"they speak more than {_word(LANGUAGES_MAX)}." in card


def test_the_resend_panel_names_the_most_one_press_resends() -> None:
    limit = inspect.signature(replay_dead_letters).parameters["limit"].default
    panel = (ADMIN / "ops" / "OutboxReplayPanel.tsx").read_text(encoding="utf-8")
    assert f"up to {limit} at a time." in panel


def test_the_terms_name_the_most_one_automatic_payment_takes() -> None:
    terms = (ROOT / "apps/web/src/lib/legal/terms.ts").read_text(encoding="utf-8")
    assert f"never more than {display_inr(MANDATE_MAX_DEBIT_INR)} in one payment." in terms
