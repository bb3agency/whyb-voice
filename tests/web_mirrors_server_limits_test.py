"""Every limit the web app copies from the server is still the server's.

A screen needs some limits before it asks: how long a field may be, how big a file, how many
people one press can take. Each is a constant in `apps/web`, and a copy that falls behind lets
somebody type past what the server takes, or stops them short of it. The constant is read out of
the TypeScript source and compared with the server's own value, so a change on either side fails
here. A new mirror gets a row.
"""

from __future__ import annotations

import re
from datetime import timedelta
from pathlib import Path
from typing import Any, get_args

import pytest
from annotated_types import Le, MaxLen, MinLen
from apps.api.agents import call_mistakes, script_routes
from apps.api.agents.roster import AGENT_ROSTER_LIMIT
from apps.api.analytics.window import MAX_RANGE_DAYS
from apps.api.announcements import schemas as announcement_schemas
from apps.api.announcements import service as announcement_service
from apps.api.authn import codes, hashing, otp
from apps.api.billing import payment_admin_routes, trials
from apps.api.billing.rates import PREPAID_TIERS
from apps.api.callbacks import routes as callback_routes
from apps.api.campaigns import routes as campaign_routes
from apps.api.campaigns import service as campaigns
from apps.api.campaigns import weekly_summary, workspace_routes
from apps.api.compliance import consent, dnc, kyc_documents, preference_scrub
from apps.api.compliance.models import INQUIRY_CONSENT_WINDOW_DAYS
from apps.api.copilot import attachments, routine_schemas
from apps.api.copilot import schemas as copilot_schemas
from apps.api.copilot.schemas import MAX_HISTORY, CopilotAskIn, CopilotScreen
from apps.api.core import middleware
from apps.api.crm import import_columns, lead_definition, live_calls, one_call, swipe
from apps.api.crm.models import LEAD_NOTE_MAX_CHARS
from apps.api.crm.schemas import LeadLensIn
from apps.api.engine import carrier_complaints
from apps.api.first_run.schemas import AnswerIn
from apps.api.follow_ups import deciding as follow_ups_deciding
from apps.api.follow_ups import plan as follow_ups_plan
from apps.api.follow_ups import service as follow_ups_service
from apps.api.forwarding import models as forwarding_models
from apps.api.inbound import lines as inbound_lines
from apps.api.ingest import service as ingest_service
from apps.api.ingest.policy_routes import LeadCallingIn
from apps.api.kb import store as kb_store
from apps.api.kb import uploads as kb_uploads
from apps.api.ops import alerts_service, copilot_quality, reply_times, voice_comparison
from apps.api.ops.maintenance_routes import MaintenanceScheduleIn
from apps.api.quality import sampling
from apps.api.teach import models as teach_models
from apps.api.teach import test_cases
from apps.api.tenancy import billing_address
from apps.api.tenancy.business_profile import Branch
from apps.api.tenancy.models import CALL_LINE_REQUEST_TEXT_MAX
from apps.api.tenancy.signup_routes import SignupIn
from apps.api.whatsapp import template_edit
from apps.workers import campaign_script_ask
from pydantic import BaseModel
from whyb_shared import business_outcomes, call_script, cut_off, events, lead_fields
from whyb_shared.config import Settings

WEB = Path(__file__).resolve().parents[1] / "apps" / "web" / "src"


def _longest(model: type[BaseModel], field: str) -> int:
    """The most a request field takes: its `max_length`, or its `le` when it is a number."""
    info = model.model_fields[field]
    found = [m.max_length for m in info.metadata if isinstance(m, MaxLen)]
    found += [m.le for m in info.metadata if isinstance(m, Le)]  # type: ignore[misc]
    assert len(found) == 1, f"{model.__name__}.{field} has no single upper bound"
    return int(found[0])  # type: ignore[call-overload]


def _shortest(model: type[BaseModel], field: str) -> int:
    (found,) = [m.min_length for m in model.model_fields[field].metadata if isinstance(m, MinLen)]
    return int(found)


def _ms(span: timedelta) -> int:
    return int(span.total_seconds() * 1000)


CLIENT = "app/c/[slug]"

ADDRESS_MAX = Branch.model_json_schema()["properties"]["address"]["maxLength"]

#: (file under apps/web/src, constant, the server's value).
MIRRORS: list[tuple[str, str, Any]] = [
    (
        f"{CLIENT}/agents/[agentId]/script/scriptModel.ts",
        "OUTBOUND_PURPOSE_MAX",
        _longest(call_script.CallScript, "outbound_purpose"),
    ),
    (f"{CLIENT}/agents/Roster.tsx", "ROSTER_LIMIT", AGENT_ROSTER_LIMIT),
    (f"{CLIENT}/campaigns/AddSource.tsx", "SOURCE_MAX_BYTES", kb_uploads.MAX_UPLOAD_BYTES),
    (
        f"{CLIENT}/campaigns/contactList.ts",
        "MAX_CONTACTS_PER_UPLOAD",
        _longest(campaign_routes.AddContactsIn, "contacts"),
    ),
    (
        f"{CLIENT}/campaigns/contactList.ts",
        "MAX_VARIABLES",
        campaign_routes.MAX_CONTACT_CUSTOM_FIELDS,
    ),
    (
        f"{CLIENT}/campaigns/contactList.ts",
        "MAX_VARIABLE_NAME",
        campaign_routes.MAX_CONTACT_CUSTOM_KEY_LEN,
    ),
    (
        f"{CLIENT}/campaigns/contactList.ts",
        "MAX_VARIABLE_VALUE",
        campaign_routes.MAX_CONTACT_CUSTOM_VALUE_LEN,
    ),
    (f"{CLIENT}/campaigns/contactList.ts", "MAX_NAME", _longest(campaign_routes.ContactIn, "name")),
    (f"{CLIENT}/campaigns/contactList.ts", "MAX_BODY_BYTES", middleware.MAX_BODY_BYTES),
    (
        f"{CLIENT}/campaigns/contactList.ts",
        "MAX_FILE_BYTES",
        workspace_routes.CONTACT_SHEET_MAX_BYTES,
    ),
    (
        f"{CLIENT}/follow-ups/[followUpId]/SideCards.tsx",
        "ENQUIRY_CALL_DAYS",
        INQUIRY_CONSENT_WINDOW_DAYS,
    ),
    (
        f"{CLIENT}/follow-ups/[followUpId]/SimpleSteps.tsx",
        "MAX_MESSAGES",
        follow_ups_deciding.MAX_MESSAGES,
    ),
    (
        f"{CLIENT}/follow-ups/people/[leadId]/PersonPlanScreen.tsx",
        "MOST",
        follow_ups_plan.HAPPENED_MAX,
    ),
    (f"{CLIENT}/inbound/InboundLineScreen.tsx", "NAME_MAX", inbound_lines.NAME_MAX),
    (f"{CLIENT}/knowledge/NotesList.tsx", "MAX_NAME", kb_store.MAX_NAME_CHARS),
    (
        f"{CLIENT}/knowledge/uploadCopy.ts",
        "MAX_UPLOAD_MB",
        kb_uploads.MAX_UPLOAD_BYTES // (1024 * 1024),
    ),
    (f"{CLIENT}/lead-sources/Holidays.tsx", "HOLIDAYS_MAX", _longest(LeadCallingIn, "holidays")),
    (f"{CLIENT}/lead-sources/FieldsDrawer.tsx", "MAX_ENTRIES", ingest_service.MAX_MAPPING_ENTRIES),
    (f"{CLIENT}/leads/MoreFilters.tsx", "MAX_CAPTURED", _longest(LeadLensIn, "captured")),
    (f"{CLIENT}/settings/BillingAddress.tsx", "RESEND_WAIT_MS", _ms(billing_address.RESEND_WAIT)),
    (
        "app/admin/announcements/announcementDraft.ts",
        "MAX_MESSAGE_CHARS",
        announcement_schemas.MAX_MESSAGE_CHARS,
    ),
    (
        "app/admin/announcements/announcementDraft.ts",
        "MAX_LINK_CHARS",
        announcement_schemas.MAX_LINK_CHARS,
    ),
    (
        "app/admin/announcements/announcementDraft.ts",
        "MAX_LINK_LABEL_CHARS",
        announcement_schemas.MAX_LINK_LABEL_CHARS,
    ),
    (
        "app/admin/ops/maintenance/windowForms.tsx",
        "DRAIN_MAX",
        _longest(MaintenanceScheduleIn, "max_drain_minutes"),
    ),
    (
        "app/admin/ops/maintenance/windowForms.tsx",
        "REASON_MIN",
        _shortest(MaintenanceScheduleIn, "reason"),
    ),
    (
        "app/admin/ops/maintenance/windowForms.tsx",
        "REASON_MAX",
        _longest(MaintenanceScheduleIn, "reason"),
    ),
    (
        "app/admin/payments/PaymentsScreen.tsx",
        "EVIDENCE_MAX_BYTES",
        payment_admin_routes._EVIDENCE_MAX_BYTES,
    ),
    (
        "app/admin/payments/PaymentsScreen.tsx",
        "EVIDENCE_MAX_FILES",
        payment_admin_routes.EVIDENCE_MAX_FILES,
    ),
    ("components/callLines/AskForMoreLines.tsx", "NOTE_MAX", CALL_LINE_REQUEST_TEXT_MAX),
    ("components/calls/followUpActions.tsx", "MAX_DAYS_AHEAD", swipe.MAX_AHEAD.days),
    ("components/copilot/workspace/Routines.tsx", "NAME_MAX", routine_schemas.MAX_ROUTINE_NAME),
    (
        "components/copilot/workspace/Routines.tsx",
        "INSTRUCTION_MAX",
        routine_schemas.MAX_ROUTINE_INSTRUCTION,
    ),
    ("components/console/dateChoice.tsx", "MOST_DAYS", MAX_RANGE_DAYS),
    (
        "components/improve/RefusalReasonsCard.tsx",
        "ANSWER_MAX",
        teach_models.MAX_PINNED_ANSWER_CHARS,
    ),
    ("components/improvement/SavedTests.tsx", "MAX_SAVED_TESTS", test_cases.MAX_CASES_PER_AGENT),
    ("components/improvement/SavedTests.tsx", "MAX_CALLER_LINES", teach_models.MAX_CASE_LINES),
    (
        "components/leadFields/CallOutcomesView.tsx",
        "CONDITION_MAX",
        business_outcomes.CONDITION_MAX,
    ),
    (
        "components/leadFields/CoreDetails.tsx",
        "CORE_LABEL_MAX",
        lead_fields.CORE_LABEL_MAX_CHARS,
    ),
    (
        "app/c/[slug]/settings/your-words/StageStep.tsx",
        "STAGE_LABEL_MAX",
        lead_definition.STAGE_LABEL_MAX_CHARS,
    ),
    ("lib/api/accountImprove.ts", "PAST_WEEKS", weekly_summary.MAX_LISTED),
    ("lib/api/alerts.ts", "DEFAULT_WINDOW_DAYS", alerts_service.DEFAULT_WINDOW_DAYS),
    ("lib/api/announcements.ts", "MAX_ANNOUNCEMENTS", announcement_service.MAX_ADMIN_PAGE),
    ("lib/api/billing.ts", "PREPAID_TIERS", list(PREPAID_TIERS)),
    ("lib/api/callComplaints.ts", "PROOF_MAX_BYTES", carrier_complaints.PROOF_MAX_BYTES),
    ("lib/api/callMistakes.ts", "FIX_NOTE_MAX", call_mistakes.NOTE_MAX_CHARS),
    ("lib/api/callbacks.ts", "CALLBACK_LIST_LIMIT", callback_routes.MAX_PAGE),
    ("lib/api/campaignWorkspace.ts", "INSTRUCTION_MAX", campaign_script_ask.INSTRUCTION_MAX),
    ("lib/api/dnc.ts", "MAX_NUMBERS_PER_ADD", dnc.MAX_NUMBERS_PER_ADD),
    ("lib/api/dnc.ts", "DNC_LIST_LIMIT", dnc.MAX_LIST),
    ("lib/api/dnc.ts", "RESTORE_NOTE_MAX", dnc.RESTORE_NOTE_MAX),
    ("lib/api/dnc.ts", "RESTORE_NOTE_MIN", dnc.RESTORE_NOTE_MIN),
    ("lib/api/followUps.ts", "FOLLOW_UP_START_MAX", follow_ups_service.MAX_START_LEADS),
    ("lib/whatsappMessage.ts", "REPLY_TEXT_MAX", template_edit.REPLY_TEXT_MAX),
    ("lib/api/forwarding.ts", "RING_SECONDS", list(forwarding_models.RING_SECONDS)),
    ("lib/api/forwarding.ts", "DEFAULT_RING_SECONDS", forwarding_models.DEFAULT_RING_SECONDS),
    ("lib/api/importColumns.ts", "MAX_COLUMNS_PER_SAVE", import_columns.MAX_COLUMNS_PER_SAVE),
    ("lib/api/leadNotes.ts", "NOTE_MAX_CHARS", LEAD_NOTE_MAX_CHARS),
    ("lib/api/liveCalls.ts", "MAX_LIVE_IDS", live_calls.MAX_LIVE_IDS),
    (
        "lib/api/messagingConsent.ts",
        "CONSENT_VALIDITY_DAYS",
        consent.MESSAGING_CONSENT_VALIDITY_DAYS,
    ),
    ("lib/api/oneCall.ts", "REASON_MAX", _longest(one_call.OneCallIn, "reason")),
    ("lib/api/oneCall.ts", "DETAILS_MAX", _longest(one_call.OneCallIn, "details")),
    ("lib/api/oneCall.ts", "NAME_MAX", _longest(one_call.OneCallIn, "name")),
    ("lib/api/opsHostedVoices.ts", "MAX_SAMPLE_BYTES", middleware.MAX_BODY_BYTES),
    (
        "lib/api/opsVoiceComparison.ts",
        "MAX_VOICES_PER_PROVIDER",
        voice_comparison.MAX_VOICES_PER_PROVIDER,
    ),
    ("lib/api/opsVoiceComparison.ts", "MAX_SENTENCES", voice_comparison.MAX_SENTENCES),
    ("lib/api/opsVoiceComparison.ts", "MAX_SENTENCE_CHARS", voice_comparison.MAX_SENTENCE_CHARS),
    ("lib/api/partners.ts", "MAX_PARTNER_CODE_CHARS", _longest(SignupIn, "partner_code")),
    ("lib/api/pipQuality.ts", "PIP_DEFAULT_WINDOW_DAYS", copilot_quality.DEFAULT_WINDOW_DAYS),
    ("lib/api/preferenceScrub.ts", "MAX_BLOCKED_NUMBERS", preference_scrub.MAX_BLOCKED_NUMBERS),
    ("lib/api/qaSamples.ts", "QUEUE_MAX_OFFSET", sampling.QUEUE_WINDOW_MAX - 100),
    ("lib/api/replyTimes.ts", "DEFAULT_WINDOW_DAYS", reply_times.DEFAULT_WINDOW_DAYS),
    ("lib/api/script.ts", "STEP_OUTCOME_MAX", call_script.STEP_OUTCOME_MAX),
    ("lib/api/script.ts", "OPENING_LINE_MAX", _longest(call_script.CallScript, "opening_line")),
    ("lib/api/trials.ts", "MIN_TRIAL_DAYS", trials.MIN_TRIAL_DAYS),
    ("lib/api/trials.ts", "MAX_TRIAL_DAYS", trials.MAX_TRIAL_DAYS),
    ("lib/api/trials.ts", "MIN_FREE_MINUTES", trials.MIN_FREE_MINUTES),
    ("lib/api/trials.ts", "MAX_FREE_MINUTES", trials.MAX_FREE_MINUTES),
    ("lib/api/trials.ts", "DEFAULT_ERASURE_GRACE_DAYS", trials.DEFAULT_ERASURE_GRACE_DAYS),
    ("lib/api/trials.ts", "MIN_ERASURE_GRACE_DAYS", trials.MIN_ERASURE_GRACE_DAYS),
    ("lib/api/trials.ts", "MAX_ERASURE_GRACE_DAYS", trials.MAX_ERASURE_GRACE_DAYS),
    ("lib/api/verifyBusiness.ts", "MAX_DOCUMENT_BYTES", kyc_documents.KYC_MAX_DOCUMENT_BYTES),
    ("lib/authn/otp.ts", "OTP_LENGTH", codes.OTP_DIGITS),
    ("lib/authn/otp.ts", "OTP_RESEND_COOLDOWN_MS", _ms(otp.OTP_RESEND_COOLDOWN)),
    ("lib/authn/password.ts", "MAX_PASSWORD_CHARS", hashing.MAX_PASSWORD_CHARS),
    ("lib/callReview.ts", "SPEECH_CHARS_PER_SECOND", cut_off.AGENT_CHARS_PER_SECOND),
    ("lib/copilot/attachments.ts", "MAX_FILE_BYTES", attachments.MAX_FILE_BYTES),
    ("lib/copilot/attachments.ts", "MAX_PICTURE_BYTES", attachments.MAX_PICTURE_BYTES),
    ("lib/copilot/attachments.ts", "MAX_PDF_BYTES", attachments.MAX_PDF_BYTES),
    ("lib/copilot/attachments.ts", "MAX_MESSAGE_BYTES", attachments.MAX_MESSAGE_BYTES),
    ("lib/copilot/attachments.ts", "MAX_INLINE_BYTES", attachments.MAX_INLINE_BYTES),
    ("lib/copilot/attachments.ts", "MAX_CONCURRENT_UPLOADS", attachments.MAX_CONCURRENT_UPLOADS),
    ("lib/copilot/fallback.ts", "MAX_ROUTE", _longest(CopilotScreen, "route")),
    ("lib/copilot/questionLimit.ts", "MAX_QUESTION_CHARS", _longest(CopilotAskIn, "question")),
    ("lib/copilot/rating.ts", "MAX_NOTE", _longest(copilot_schemas.CopilotVoteIn, "note")),
    ("lib/copilot/useCopilotConversation.ts", "MAX_HISTORY", MAX_HISTORY),
    ("lib/firstRunQuestions.ts", "MAX_SERVICES", _longest(AnswerIn, "services")),
    ("lib/firstRunQuestions.ts", "MAX_TEXT_CHARS", _longest(AnswerIn, "text")),
    ("lib/firstRunQuestions.ts", "MAX_ADDRESS_CHARS", ADDRESS_MAX),
]


def _web_value(file: str, name: str) -> Any:
    source = (WEB / file).read_text(encoding="utf-8")
    match = re.search(
        rf"^(?:export )?const {name}(?::[^=]+)? =\s*(?P<value>[^;]+);", source, re.MULTILINE
    )
    assert match is not None, f"{file} no longer defines {name}"
    value = re.sub(r"\s+as const$", "", match["value"]).strip()
    if value.startswith("["):
        items = [item.strip().strip("\"'") for item in value.strip("[]").split(",")]
        return [int(item) if item.isdigit() else item for item in items if item]
    product = 1
    for part in value.split("*"):
        product *= int(part.strip().replace("_", ""))
    return product


@pytest.mark.parametrize(
    ("file", "name", "server"), MIRRORS, ids=[f"{Path(f).stem}.{n}" for f, n, _ in MIRRORS]
)
def test_the_web_copy_is_the_servers_value(file: str, name: str, server: Any) -> None:
    assert _web_value(file, name) == server


def test_every_set_of_call_statuses_a_screen_keeps_is_the_servers() -> None:
    """Seven files ask "is this call still on?" or "did nobody talk?" with a set of their own. A
    status added to the server and not to one of them leaves that screen waiting for ever, or
    showing a live call as over."""
    statuses = set(get_args(events.CallStatus))
    over = set(events.TERMINAL_STATUSES)
    # The last is a call nobody has answered yet, which has no page to open.
    known = [statuses - over, over, over - {"completed"}, {"queued", "ringing"}]
    found = 0
    for path in WEB.rglob("*.ts*"):
        if path.name == "schema.d.ts":
            continue
        for match in re.finditer(r"new Set(?:<[^>]*>)?\(\[([^\]]*)\]\)", path.read_text("utf-8")):
            held = set(re.findall(r'"([^"]+)"', match[1]))
            if len(held) > 1 and held <= statuses:
                found += 1
                assert held in known, f"{path.relative_to(WEB)}: {sorted(held)}"
    assert found >= 7


def _object(file: str, name: str) -> dict[str, Any]:
    """The number and number-list members of an object a screen uses until the API answers."""
    source = (WEB / file).read_text(encoding="utf-8")
    match = re.search(rf"^export const {name}: \w+ = \{{(?P<body>[^}}]*)\}};", source, re.MULTILINE)
    assert match is not None, f"{file} no longer defines {name}"
    pairs = re.findall(r"(\w+): (\d[\d_]*|\[[^\]]*\])", match["body"])
    return {
        key: [int(n) for n in re.findall(r"\d+", value)]
        if value.startswith("[")
        else int(value.replace("_", ""))
        for key, value in pairs
    }


def test_the_campaign_form_starts_from_the_consoles_own_defaults() -> None:
    fields = Settings.model_fields
    longest = fields["campaign_retry_gap_max_minutes"].default
    assert _object("lib/api/campaigns.ts", "DEFAULT_CAMPAIGN_LIMITS") == {
        "max_concurrency": fields["campaign_max_concurrency"].default,
        "max_retry_attempts": fields["campaign_max_retry_attempts"].default,
        "retry_gap_choices": [m for m in campaigns.RETRY_GAP_MENU if m <= longest],
    }


def test_the_campaign_form_starts_from_the_servers_own_tries() -> None:
    served = campaigns.DEFAULT_RETRY_POLICY
    assert _object("lib/api/campaigns.ts", "DEFAULT_RETRY") == {
        "max_attempts": served["max_attempts"],
        "gaps_minutes": served["backoff_minutes"],
    }


def test_the_script_editor_starts_from_the_servers_own_limits() -> None:
    limits = script_routes._limits()
    assert _object(f"{CLIENT}/agents/[agentId]/script/scriptModel.ts", "DEFAULT_LIMITS") == {
        "maxSections": limits.max_sections,
        "nameMax": limits.section_title_max,
        "detailMax": limits.section_detail_max,
        "soundsLikeMax": limits.sounds_like_max,
        "maxBranches": limits.max_branches,
        "maxCollect": limits.max_collect,
        "maxProcedureSteps": limits.max_procedure_steps,
        "procedureStepMax": limits.procedure_step_max,
        "procedureWaitMax": limits.procedure_wait_max,
    }
