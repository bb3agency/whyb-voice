import type { ConfigField } from "@/lib/api/opsConfig";
import { lookup } from "@/lib/lookup";

import { controlKind, draftOf, isTypedList } from "./configControl";

/**
 * The pale example in an empty box, for a setting the server sends none for. Each shows the
 * shape of an answer, never a real id, address or number of ours.
 */
const BY_KEY: Record<string, string> = {
  object_store_bucket: "calls-and-files",
  copilot_upload_bucket: "pip-uploads",
  copilot_upload_access_key_id: "0123456789abcdef0123",
  bolna_webhook_source_ips: "203.0.113.10",
  closed_engines: "oldengine",
  plivo_auth_id: "MA...",
  plivo_known_applications: "12345678901234567",
  exotel_account_sid: "ourcompany1",
  exotel_flow_id: "123456",
  voice_worker_service_host: "voice-worker.our-organisation",
  support_contact_hours: "Mon-Sat, 9am-7pm IST",
  azure_openai_resource: "our-openai-resource",
  azure_openai_deployment: "gpt-4o-mini",
  google_oauth_client_id: "1234567890-abc.apps.googleusercontent.com",
  google_cloud_project_number: "123456789012",
  zoho_oauth_client_id: "1000.ABCDEFGHIJ",
  hubspot_oauth_client_id: "01234567-89ab-cdef-0123-456789abcdef",
  meta_app_id: "123456789012345",
  whatsapp_signup_config_id: "123456789012345",
  whatsapp_cloud_phone_number_id: "123456789012345",
  whatsapp_cloud_account_id: "123456789012345",
  whatsapp_template_new_number: "whyb_new_number_v1",
  whatsapp_template_urgent_ringing: "whyb_urgent_caller_v1",
  whatsapp_template_caller_ringing: "whyb_caller_waiting_v1",
  whatsapp_template_urgent_taken: "whyb_urgent_taken_v1",
  whatsapp_template_urgent_missed: "whyb_urgent_missed_v1",
  supermemory_embedding_model: "text-embedding-3-small",
  smtp_host: "smtp.example.com",
  smtp_username: "mailer@example.com",
  vapid_subject: "mailto:ops@example.com",
  release_version: "2026-12-01",
  razorpay_key_id: "rzp_test_...",
  kyc_verification_client_id: "CF12345",
  gst_supplier_legal_name: "Our Company Private Limited",
  gst_supplier_address: "12, Example Road, Hyderabad, Telangana 500001",
  gst_supplier_gstin: "22AAAAA0000A1Z5",
  gst_supply_sac: "9983XX",
  healer_shadow_playbooks: "engine_drift",
};

const BY_KIND: Record<string, string> = {
  url: "https://api.example.com",
  email: "name@example.com",
  phone_in: "90000 00001",
  phone: "90000 00001",
};

export function exampleFor(field: ConfigField): string | null {
  const own = field.control.placeholder ?? lookup(BY_KEY, field.key);
  if (own) return own;
  const byKind = lookup(BY_KIND, controlKind(field));
  if (byKind) return byKind;
  const shipped = field.default === null || field.default === undefined ? "" : draftOf(field, field.default);
  return shipped && !isTypedList(field) ? shipped : null;
}
