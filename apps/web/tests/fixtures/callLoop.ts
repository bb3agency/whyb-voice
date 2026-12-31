import type { EngineSetup, SetupVoices } from "@/lib/api/engineSetup";

/** `GET /v1/ops/engine-setup/pipecat`: two of three steps still to do. */
export const CALL_LOOP_TO_DO: EngineSetup = {
  engine: "pipecat",
  label: "Our own call loop",
  selected: true,
  ready: false,
  checks: [
    {
      code: "carrier",
      label: "Phone carrier",
      ok: false,
      missing: "Missing the Plivo token.",
      credentials: ["plivo_auth_token"],
      settings: [
        "carrier",
        "plivo_auth_id",
        "plivo_balance_currency",
        "plivo_charge_currency",
        "plivo_rent_currency",
        "plivo_inr_per_usd",
        "plivo_tax_pct",
        "plivo_balance_warning",
        "plivo_balance_critical",
        "carrier_charge_tolerance_pct",
      ],
      panel: null,
      model: null,
      gives_address: false,
      optional: false,
    },
    {
      code: "callback_address",
      label: "Our address for call results",
      ok: true,
      missing: null,
      credentials: [],
      settings: ["webhook_base_url", "engine_actions_base_url"],
      panel: null,
      model: null,
      gives_address: false,
      optional: false,
    },
    {
      code: "voices",
      label: "Clear voices switched on",
      ok: false,
      missing: "No Clear voice is switched on for it.",
      credentials: [],
      settings: [],
      panel: "voices",
      model: null,
      gives_address: false,
      optional: false,
    },
  ],
  held: false,
  held_since: null,
};

/** The same with every step done. */
export const CALL_LOOP_READY: EngineSetup = {
  ...CALL_LOOP_TO_DO,
  ready: true,
  checks: CALL_LOOP_TO_DO.checks.map((check) => ({ ...check, ok: true, missing: null })),
};

export const SETUP_VOICES: SetupVoices = {
  voices: [
    {
      voice_id: "engine:sarvam-v4-kavitha",
      label: "Kavitha",
      gender: "female",
      language: "te-IN",
      offered: false,
    },
    { voice_id: "engine:sarvam-v3-priya", label: "Priya", gender: "female", language: null, offered: false },
  ],
  languages: [
    { tag: "te-IN", name: "Telugu" },
    { tag: "hi-IN", name: "Hindi" },
  ],
  offered: 0,
  samples: true,
};

/** `GET /v1/ops/engine-setup/pipecat/carrier-balance`: a reading above both alarms. */
export const CARRIER_BALANCE = {
  configured: true,
  balance: "31.25000",
  shown: "₹2,500 (31.25 credits)",
  account_type: "standard",
  billing_mode: "prepaid",
  read_at: "2026-12-11T04:55:00Z",
  tried_at: "2026-12-11T04:55:00Z",
  failures: 0,
  standing: "ok",
  warning: 2000,
  critical: 500,
} as const;
