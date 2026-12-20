/**
 * WhatsApp through Meta (D-784). `WHATSAPP_OFF_ROUTES` is a deployment where WHYB Voice's
 * Meta set-up is not finished and the client has no account: the Integrations screen shows
 * the provider-key guides. Screens that merely host the section spread it into their routes.
 */
import type { CallerMessage, CallerMessages } from "@/lib/api/callerMessages";
import type {
  AdminWhatsApp,
  WhatsAppAccount,
  WhatsAppOverview,
  WhatsAppProfile,
  WhatsAppProfileForm,
  WhatsAppSent,
  WhatsAppTemplate,
} from "@/lib/api/whatsapp";

const PRICING = "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing";
const MANAGER = "https://business.facebook.com/wa/manage/home/";

export const WHATSAPP_OFF: WhatsAppOverview = {
  setup: {
    available: false,
    reason: "not_configured",
    coexistence: false,
    pricing_url: PRICING,
    payment_method_url: MANAGER,
  },
  accounts: [],
};

const CALLER_MESSAGE = {
  enabled: false,
  state: "not_connected",
  sends: false,
  english: null,
  languages: [],
  keys: [],
  provider: null,
  last: null,
} satisfies Partial<CallerMessage>;

/** The two messages to callers (D-1152), before any WhatsApp is connected. */
export const MISSED_CALL: CallerMessage = {
  ...CALLER_MESSAGE,
  message: "missed_call",
  words: [{ language: "en", body: "This is {{1}}. We tried to call you. Thank you." }],
  blanks: ["Your business name"],
  suggested_name: "whyb_missed_call",
};
export const SAVE_NUMBER: CallerMessage = {
  ...CALLER_MESSAGE,
  message: "save_number",
  words: [
    { language: "en", body: "From {{1}}, our next call comes from {{2}}. Thank you." },
    { language: "hi", body: "नमस्ते, {{1}} की अगली कॉल {{2}} से आएगी। धन्यवाद।" },
  ],
  blanks: ["Your business name", "The number your agent calls from"],
  suggested_name: "whyb_save_our_number",
};
export function callerMessages(over: Partial<CallerMessage> = {}): CallerMessages {
  // As the server has it: these two states have a message that can go.
  const said = { sends: over.state === "ready" || over.state === "payment", ...over };
  return { messages: [{ ...MISSED_CALL, ...said }, { ...SAVE_NUMBER, ...said }] };
}
export const CALLER_MESSAGES_PATH = "/v1/whatsapp/caller-messages";

export const WHATSAPP_OFF_ROUTES = {
  "/v1/whatsapp": WHATSAPP_OFF,
  [CALLER_MESSAGES_PATH]: callerMessages(),
};

export const WHATSAPP_READY: WhatsAppOverview = {
  ...WHATSAPP_OFF,
  setup: { ...WHATSAPP_OFF.setup, available: true, reason: null },
};

export const ACCOUNT: WhatsAppAccount = {
  id: "0192f0aa-5555-7000-8000-000000000001",
  credential_id: "cred-meta",
  status: "connected",
  onboarding: "new",
  display_phone_number: "+91 98765 43210",
  verified_name: "Lakshmi Traders",
  name_status: "APPROVED",
  quality_rating: "GREEN",
  messaging_limit: "TIER_250",
  registered: true,
  webhooks_subscribed: true,
  setup_error: null,
  templates_submitted: true,
  account_alert: null,
  account_alert_at: null,
  last_send_error: null,
  last_send_error_at: null,
  last_delivered_at: "2026-10-15T05:00:00Z",
  last_event_at: "2026-10-15T05:00:00Z",
  connected_at: "2026-10-15T04:00:00Z",
  token_state: "ok",
  token_expires_at: null,
  signed_in_at: "2026-10-15T03:59:00Z",
  removed_in_meta: false,
  name_rejection: null,
  name_decided_at: "2026-10-15T06:00:00Z",
  messages: { total: 12, approved: 12, waiting: 0, last_decided_at: "2026-10-15T06:10:00Z" },
  profile_waiting: false,
  profile_error: null,
  payment: "unconfirmed",
  payment_error_at: null,
  last_charged_at: null,
  send_block_code: null,
};

export const PROFILE: WhatsAppProfile = {
  state: "ok",
  category: "RETAIL",
  about: "Open 9 to 9",
  description: "Rice, pulses and oils for homes in Vijayawada.",
  email: "shop@lakshmi.example",
  address: "12 Main Road, Vijayawada",
  websites: ["https://lakshmi.example"],
  picture_url: null,
  waiting: null,
};

export const PROFILE_FORM: WhatsAppProfileForm = {
  suggested: {
    business_name: "Lakshmi Traders",
    category: null,
    about: null,
    description: null,
    email: "owner@lakshmi.example",
    address: "12 Main Road, Vijayawada",
    websites: null,
  },
  categories: [
    { id: "RETAIL", label: "Shopping and Retail" },
    { id: "RESTAURANT", label: "Restaurant" },
  ],
  limits: {
    business_name: 75,
    about: 139,
    description: 512,
    email: 128,
    address: 256,
    website: 256,
    websites: 2,
  },
};

export const SENT: WhatsAppSent[] = [
  {
    id: "0192f0aa-7777-7000-8000-000000000001",
    at: "2026-12-18T06:00:00Z",
    source: "lead",
    outcome: "sent",
    what: "whyb_payment_link",
    name: "Ravi",
    phone_last4: "2345",
    lead_id: "0192f0aa-8888-7000-8000-000000000001",
    reason: null,
  },
  {
    id: "0192f0aa-7777-7000-8000-000000000002",
    at: "2026-12-18T05:00:00Z",
    source: "call",
    outcome: "not_delivered",
    what: "send_details",
    name: null,
    phone_last4: "7890",
    lead_id: null,
    reason: null,
  },
];

/** What the section reads beside the overview: the profile, the form and the history. */
export const WHATSAPP_DETAIL_ROUTES = {
  [CALLER_MESSAGES_PATH]: callerMessages({ state: "ready", languages: ["en", "hi"] }),
  "/v1/whatsapp/profile-form": PROFILE_FORM,
  [`/v1/whatsapp/accounts/${ACCOUNT.id}/profile`]: PROFILE,
  [`/v1/whatsapp/accounts/${ACCOUNT.id}/history`]: SENT,
};

export const WHATSAPP_CONNECTED: WhatsAppOverview = { ...WHATSAPP_READY, accounts: [ACCOUNT] };

export const TEMPLATES: WhatsAppTemplate[] = [
  {
    id: "0192f0aa-6666-7000-8000-000000000001",
    account_id: ACCOUNT.id,
    name: "whyb_payment_link",
    language: "te",
    category: "UTILITY",
    header: null,
    footer: null,
    button: null,
    previous: null,
    edit_from: null,
    body: "నమస్కారం, మీరు {{1}} కోసం అడిగిన చెల్లింపు లింక్ ఇది. మొత్తం: ₹{{2}}. ఇక్కడ చెల్లించండి: {{3}} ధన్యవాదాలు.",
    variables: [
      { label: "What the payment is for", example: "your order" },
      { label: "Amount in rupees", example: "1500" },
      { label: "Payment link", example: "https://rzp.io/l/example" },
    ],
    origin: "whyb",
    purpose: "payment_link",
    status: "approved",
    rejection_code: null,
    category_changed_to: null,
    submitted_at: "2026-10-15T04:00:00Z",
    decided_at: "2026-10-15T06:00:00Z",
  },
  {
    id: "0192f0aa-6666-7000-8000-000000000002",
    account_id: ACCOUNT.id,
    name: "order_ready",
    language: "en",
    category: "UTILITY",
    header: null,
    footer: null,
    button: null,
    previous: null,
    edit_from: null,
    body: "Your order is ready, {{1}}. Thank you.",
    variables: [{ label: "Customer's name", example: "Ravi" }],
    origin: "client",
    purpose: null,
    status: "rejected",
    rejection_code: "INVALID_FORMAT",
    category_changed_to: null,
    submitted_at: "2026-10-15T04:00:00Z",
    decided_at: "2026-10-15T06:00:00Z",
  },
];

export const ADMIN_WHATSAPP: AdminWhatsApp = {
  configured: true,
  app_secret_set: true,
  verify_token_set: true,
  coexistence: false,
  week_count: 3,
  weekly_limit: 10,
  last_event_at: "2026-10-15T05:00:00Z",
  callback_path: "/hooks/v1/meta/whatsapp",
  graph_version: "v25.0",
  graph_version_expires: "2028-07-29",
  clients: [
    {
      tenant_id: "t1",
      name: "Lakshmi Traders",
      slug: "lakshmi",
      accounts: [
        {
          id: ACCOUNT.id,
          status: "connected",
          onboarding: "new",
          display_phone_number: "+91 98765 43210",
          verified_name: "Lakshmi Traders",
          name_status: "APPROVED",
          quality_rating: "GREEN",
          messaging_limit: "TIER_250",
          setup_error: null,
          account_alert: null,
          last_send_error: null,
          last_delivered_at: "2026-10-15T05:00:00Z",
          token_state: "ok",
          token_expires_at: null,
          last_event_at: "2026-10-15T05:00:00Z",
          connected_at: "2026-10-15T04:00:00Z",
          templates_approved: 12,
          templates_pending: 0,
          templates_rejected: 0,
        },
      ],
    },
  ],
};
