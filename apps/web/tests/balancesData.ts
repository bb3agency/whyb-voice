import type { AdminWarnings } from "@/lib/api/adminWarnings";
import type { Balances, ServiceBalance } from "@/lib/api/balances";

/** Made-up balances and warning settings, for the page's own tests and the accessibility sweep. */

export const LEVELS = { low_days: 7, very_low_days: 2, low_inr: "500.00", very_low_inr: "150.00" };

export function service(over: Partial<ServiceBalance>): ServiceBalance {
  return {
    key: "gemini",
    name: "Google Gemini",
    kind: "money",
    in_use: true,
    needed_for_calls: true,
    stops: "Every call stops.",
    state: "fine",
    state_since: "2026-12-20T05:00:00Z",
    why: null,
    known_by: "estimate",
    known_how: "Our estimate: the last top-up you typed, less what we spent since.",
    as_of: "2026-12-20T10:00:00Z",
    left_inr: "2140.00",
    left_text: "About ₹2,140",
    allowance: null,
    date: null,
    pace_inr_per_day: "44.10",
    days_left: "48.5",
    levels: { ...LEVELS, own: false },
    pay_url: "https://billing.example.com",
    pay_label: "Open their billing",
    can_type: ["balance", "top_up"],
    type_what: null,
    setup: null,
    read_failed_at: null,
    typed: null,
    warning: null,
    ...over,
  };
}

export const UNKNOWN: Partial<ServiceBalance> = {
  key: "server",
  name: "Our server",
  needed_for_calls: false,
  kind: "date",
  state: "not_known",
  known_by: "nothing",
  as_of: null,
  left_inr: null,
  left_text: null,
  days_left: null,
  pace_inr_per_day: null,
  can_type: ["date"],
  type_what: "The day it must be paid again.",
};

export function balances(services: ServiceBalance[], over: Partial<Balances> = {}): Balances {
  const count = (state: ServiceBalance["state"]) => services.filter((s) => s.in_use && s.state === state).length;
  return {
    calls_stopped: null,
    counts: {
      fine: count("fine"),
      low: count("low"),
      very_low: count("very_low"),
      out: count("out"),
      not_known: count("not_known"),
    },
    levels: LEVELS,
    services,
    ...over,
  };
}

export const MESSAGES: AdminWarnings["whatsapp"]["messages"] = (["service_low", "service_fine", "admin_code"] as const).map(
  (key) => ({
    key,
    name: `whyb_${key}_v1`,
    header: key === "admin_code" ? null : "A service needs attention",
    body: key === "admin_code" ? null : "*Service:* {{1}}",
    footer: null,
    button: null,
    status: "approved" as const,
  }),
);

export function warnings(over: Partial<AdminWarnings> = {}, whatsapp: Partial<AdminWarnings["whatsapp"]> = {}): AdminWarnings {
  return {
    email: "asha@example.com",
    email_on: true,
    whatsapp_on: false,
    number_masked: null,
    number_confirmed: false,
    code_waiting: false,
    told_by_email: 2,
    told_by_whatsapp: 0,
    last_email: null,
    last_whatsapp: null,
    whatsapp: {
      state: "ready",
      missing: [],
      number_connected: true,
      unread: false,
      checked_at: null,
      messages: MESSAGES,
      ...whatsapp,
    },
    ...over,
  };
}
