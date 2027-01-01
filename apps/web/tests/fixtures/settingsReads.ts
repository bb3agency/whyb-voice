import type { Complaint } from "@/lib/api/callComplaints";
import type { RightsDesk, RightsRequest } from "@/lib/api/compliancePack";
import type { KycRecord } from "@/lib/api/kyc";
import type { OutboundPledge } from "@/lib/api/verifyBusiness";

import { businessProfileFixture } from "../businessProfileFixture";
import { ownWordsRead } from "../harness";
import { BOOKINGS_SETTINGS } from "./appointments";
import { BILLING_ADDRESS, LEGAL_READY, NOTES_LANGUAGE, OWNER_ME } from "./sharedReads";

/** What the Settings page reads, for an account with everything done. A test changes the read it is about. */

export const VERIFIED = {
  recorded: true,
  status: "verified",
  is_verified: true,
  number_purchase_available: true,
  rejection_reason: null,
  document_kind: "gstin",
  document_ref: "29ABCDE1234F1Z5",
  entity_type: "llp",
  evidence_ref: null,
  signatory_name: null,
  submitted_at: "2026-02-01T06:00:00Z",
  verified_at: "2026-02-02T06:00:00Z",
  self_verification_available: true,
  kyc_path: "manual",
  legal_business_name: "Saptak Sangeet LLP",
  gst_registered: true,
  gstin: "29ABCDE1234F1Z5",
  owner_id_type: null,
  owner_id_masked: null,
  name_match: null,
  digilocker_required: false,
  digilocker_required_reason: null,
  digilocker_outstanding: false,
  digilocker_verified_at: null,
  digilocker_consent: null,
  verification_provider: null,
  verification_reference: null,
  verification_source: null,
  verified_name: null,
  documents: [],
} satisfies KycRecord;

/** Nothing filed for verification yet. */
export const NOT_BEGUN: KycRecord = {
  ...VERIFIED,
  recorded: false,
  status: null,
  is_verified: false,
  entity_type: null,
  legal_business_name: null,
  gst_registered: null,
  submitted_at: null,
  verified_at: null,
};

export const PLEDGED = {
  version: 1,
  pledge_text: "No cold calls.",
  text_sha256: "0".repeat(64),
  accepted_version: 1,
  accepted_at: "2026-02-02T06:00:00Z",
  is_current: true,
} satisfies OutboundPledge;

export const NO_REQUESTS: RightsDesk = { items: [], open: 0, due_soon: 0, overdue: 0, reminder_days: 7, response_days: 90 };

export function rightsRequest(over: Partial<RightsRequest> = {}): RightsRequest {
  return {
    id: "r1",
    kind: "access",
    channel: "phone",
    status: "open",
    outcome: null,
    subject_ref: "ab".repeat(32),
    received_at: "2026-09-20T06:00:00Z",
    due_at: "2026-12-19T06:00:00Z",
    closed_at: null,
    days_left: -12,
    due_soon: false,
    overdue: true,
    deletion_request_id: null,
    ...over,
  };
}

export function complaint(over: Partial<Complaint> = {}): Complaint {
  return {
    id: "c1",
    status: "open",
    from_number: "+918045001234",
    to_number: "+919000000111",
    call_id: null,
    call_date: "2026-12-28",
    registered_at: "2026-12-29T06:00:00Z",
    proof_due_at: "2099-01-09T06:00:00Z",
    proof_sent_at: null,
    ...over,
  };
}

const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const ALL_FINE: Record<string, unknown> = {
  "/v1/me": OWNER_ME,
  "/v1/own-words": ownWordsRead({ person: "student", people: "students", booking: "trial class", bookings: "trial classes", takes_bookings: true }),
  "/v1/business-profile": businessProfileFixture({
    business_name: "Saptak Music School",
    hours: [...WEEK.map((day) => ({ day, opens: "10:00", closes: "20:00", closed: false })), { day: "sun" as const, closed: true }],
    languages: ["en-IN", "hi-IN", "te-IN"],
  }),
  "/v1/members": [
    { id: "u1", name: "Kavya Reddy", role: "owner" },
    { id: "u2", name: "Farah Qureshi", role: "staff" },
  ],
  "/v1/invitations": [],
  "/v1/team-alerts/contacts": { contacts: [], max_contacts: 10, whatsapp_accounts: [] },
  "/v1/appointments/settings": BOOKINGS_SETTINGS,
  "/v1/organization/call-notices": { ai_disclosure_enabled: true, recording_notice_enabled: false, calls_recorded: true, truthful_answer_rule: "It says so." },
  "/v1/dnc?limit=500": [],
  "/v1/organization/notes-language": NOTES_LANGUAGE,
  "/v1/billing-address": BILLING_ADDRESS,
  "/v1/legal/readiness": LEGAL_READY,
  "/v1/compliance/kyc": VERIFIED,
  "/v1/compliance/outbound-pledge": PLEDGED,
  "/v1/compliance/rights-requests?limit=100": NO_REQUESTS,
  "/v1/compliance/deletion-requests?limit=100": [],
  "/v1/call-complaints": [],
  "/v1/copilot/consent": { status: "accepted", can_accept: false, can_withdraw: true, accepted_at: null, withdrawn_at: null },
};
