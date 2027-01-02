/**
 * Forwarding fixtures (D-746). `NO_FORWARDING_ROUTES` is the state of a client with no
 * WHYB Voice number yet, which renders nothing on the dashboard and the phone-number page,
 * so screens that merely host the prompt need only spread it into their routes.
 */
import type { AdminForwarding, Forwarding, ForwardingCodes, ForwardingTest } from "@/lib/api/forwarding";

import { newNumber } from "./newNumbers";
import { CALLER_MESSAGES_PATH, callerMessages } from "./whatsapp";

export const NO_FORWARDING: Forwarding = {
  lines: [],
  whyb_numbers: [],
  testing_available: true,
  concurrency_testable: true,
  max_lines: 5,
};

export const NO_FORWARDING_ROUTES = { "/v1/forwarding": NO_FORWARDING };

/** An owner who agreed to WhatsApp alerts. */
export const WHATSAPP_ALERTS_ON = {
  status: "granted",
  phone_e164: "+919000000000",
  notice_version: "whatsapp-alerts-v1",
  notice_text: null,
  current_notice_version: "whatsapp-alerts-v1",
  current_notice_text: "n",
  decided_at: null,
  on_other_accounts: false,
};

/** The two account-wide settings at the foot of Phone numbers, calls at once and the
 *  save-our-number message, in a quiet state, and where its news goes. */
export const PHONE_NUMBERS_SETTINGS_ROUTES = {
  "/v1/call-lines": { call_lines: 1, in_progress: 0, on_trial: false },
  [CALLER_MESSAGES_PATH]: callerMessages(),
  "/v1/new-number": newNumber("not_started"),
  "/v1/compliance/whatsapp-alerts": WHATSAPP_ALERTS_ON,
};

export const LINE = {
  id: "l1",
  e164: "+919812345678",
  line_kind: "mobile",
  carrier: "airtel",
  mode: "conditional",
  ring_seconds: 20,
  whyb_number_id: "n1",
  whyb_number_e164: "+918012345678",
  status: "working",
  attested_at: "2026-10-11T04:00:00Z",
  last_tested_at: "2026-10-11T05:00:00Z",
  caller_id_finding: "business_number_shown",
  concurrency_finding: "one_arrived",
  last_test_outcome: "arrived",
  quiet_since: "2026-10-08T05:00:00Z",
} satisfies Forwarding["lines"][number];

export const WITH_LINE: Forwarding = {
  ...NO_FORWARDING,
  lines: [LINE],
  whyb_numbers: [{ id: "n1", e164: "+918012345678", answering: true }],
};

export const READY_TO_FORWARD: Forwarding = {
  ...NO_FORWARDING,
  whyb_numbers: [{ id: "n1", e164: "+918012345678", answering: true }],
};

export const SETTLED_TEST: ForwardingTest = {
  id: "t1",
  line_id: "l1",
  status: "settled",
  outcome: "arrived",
  legs_placed: 2,
  caller_id_finding: "business_number_shown",
  concurrency_finding: "one_arrived",
  failure_code: null,
  created_at: "2026-10-11T05:00:00Z",
  settled_at: "2026-10-11T05:03:00Z",
};

type Evidence = "carrier_own" | "web_secondary";
/** Switch-on and stop codes apart, as the catalogue sends them: a carrier may print only one of the two. */
const gsm = (stars: string, evidence: Evidence, off: Evidence = evidence) => {
  const source = "https://example.invalid/codes";
  const on = (condition: string, code: string) => ({ condition, activate: code, deactivate: null, evidence, source });
  const stop = (condition: string, code: string) => ({ condition, activate: null, deactivate: code, evidence: off, source });
  return [
    on("no_answer", `${stars}61*{number}**{seconds}#`),
    on("busy", `${stars}67*{number}#`),
    on("unreachable", `${stars}62*{number}#`),
    on("all_calls", `${stars}21*{number}#`),
    stop("no_answer", "##61#"),
    stop("busy", "##67#"),
    stop("unreachable", "##62#"),
    stop("all_calls", "##21#"),
    { ...stop("all_conditional", "##004#"), evidence: "standards_body" as const },
    stop("everything", "##002#"),
  ];
};
const jioStyle = (condition: string, code: string) => ({
  condition, activate: code, deactivate: null, evidence: "web_secondary" as const, source: "https://example.invalid/codes",
});

export const CODES: ForwardingCodes = {
  carriers: [
    { carrier: "airtel", method: "codes", codes: gsm("**", "web_secondary", "carrier_own"), unconfirmed: [], app_path: null, note: "If a code does not work, change call forwarding in the Airtel Thanks app or your phone's call settings." },
    { carrier: "vi", method: "codes", codes: gsm("*", "carrier_own"), unconfirmed: [], app_path: null, note: null },
    {
      carrier: "jio",
      method: "app",
      codes: [],
      unconfirmed: [
        { label: "Standard codes", codes: gsm("**", "web_secondary") },
        { label: "Jio-style codes", codes: [jioStyle("busy", "*405*{number}"), jioStyle("disputed", "*403*{number}")] },
      ],
      app_path: "MyJio app: Profile > Mobile Settings > Service Settings > Call Forwarding.",
      note: "Jio publishes no codes.",
    },
  ],
  provider: { carrier: "provider", method: "ask_provider", codes: [], unconfirmed: [], app_path: null, note: null },
  ring_time_source: "https://example.invalid/standard",
  read_on: "2026-10-11",
};

export const ADMIN_FORWARDING: AdminForwarding = {
  lines: [LINE],
  recent_tests: [SETTLED_TEST],
  save_number_enabled: true,
  save_number_sent: 4,
};
