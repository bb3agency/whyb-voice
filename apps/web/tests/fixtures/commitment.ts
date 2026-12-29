import type { AdminCommitment, Commitment, MyCommitment } from "@/lib/api/commitment";

export const OFFER: Commitment = {
  id: "0192f0aa-5555-7000-8000-0000000000c1",
  monthly_inr: "150000.00",
  voices: [
    { voice: "clear", label: "Clear", standard_inr_per_min: "4.5000", price_inr_per_min: "3.7500" },
    { voice: "studio", label: "Studio", standard_inr_per_min: "6.0000", price_inr_per_min: "5.2500" },
  ],
  offered_at: "2026-12-30T10:10:00Z",
  open_until: "2027-01-13",
  accepted_at: null,
  accepted_by_name: null,
  month_first: null,
  month_last: null,
  added_inr: null,
};

export const RUNNING: Commitment = {
  ...OFFER,
  accepted_at: "2026-12-30T10:42:00Z",
  accepted_by_name: "Asha",
  month_first: "2026-12-30",
  month_last: "2027-01-29",
  added_inr: "90000.00",
};

const WORDS = [
  "The credit is yours and lasts 12 months.",
  "If a month falls short, we call you before the price changes.",
  "To stop, contact us. We end it for you.",
];

export const NO_COMMITMENT: MyCommitment = { state: "none", current: null, from_inr: "100000.00", words: [], accept_line: null };
export const MY_OFFER: MyCommitment = {
  state: "offered",
  current: OFFER,
  from_inr: "100000.00",
  words: WORDS,
  accept_line: "I accept this commitment for Sri Clinic.",
};
export const MY_COMMITMENT: MyCommitment = { state: "active", current: RUNNING, from_inr: "100000.00", words: WORDS, accept_line: null };

export const NOTHING_AGREED: AdminCommitment = {
  state: "none",
  current: null,
  asked_at: null,
  asked_note: null,
  pays: OFFER.voices.map((voice) => ({ ...voice, price_inr_per_min: voice.standard_inr_per_min })),
  suggestions: [
    { from_inr: "50000", clear_inr_per_min: "4.00", studio_inr_per_min: "5.50" },
    { from_inr: "100000", clear_inr_per_min: "3.75", studio_inr_per_min: "5.25" },
  ],
  offer_days: 14,
  steps: [],
  not_available: null,
};

const offered = { commitment_id: OFFER.id, event: "offered" as const, at: OFFER.offered_at, by_name: "Ops", reason: null, shown: null };
export const OFFERED: AdminCommitment = { ...NOTHING_AGREED, state: "offered", current: OFFER, steps: [offered] };
export const AGREED: AdminCommitment = {
  ...NOTHING_AGREED,
  state: "active",
  current: RUNNING,
  steps: [
    { ...offered, event: "accepted", at: "2026-12-30T10:42:00Z", by_name: "Asha", shown: "You add every month: ₹1,50,000\nClear: ₹3.75 a minute" },
    offered,
  ],
};
