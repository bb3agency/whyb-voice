import type { ClientPrice } from "@/lib/api/clientPrice";

/** `GET /v1/admin/tenants/{id}/client-price` for a client on the standard price. */
export const STANDARD_PRICE: ClientPrice = {
  voices: [
    { voice: "clear", label: "Clear", standard_inr_per_min: "4.5000", special_inr_per_min: null, pays_inr_per_min: "4.5000", cost_inr_per_min: "3.3100" },
    { voice: "studio", label: "Studio", standard_inr_per_min: "6.0000", special_inr_per_min: null, pays_inr_per_min: "6.0000", cost_inr_per_min: "5.4000" },
  ],
  special: false,
  history: [],
  held_above_price_inr: "0",
  not_available: null,
};

/** The same client once an operator has agreed Clear ₹4.25 and Studio ₹5.90 with them. */
export const SPECIAL_PRICE: ClientPrice = {
  ...STANDARD_PRICE,
  voices: [
    { ...STANDARD_PRICE.voices[0], special_inr_per_min: "4.2500", pays_inr_per_min: "4.2500" },
    { ...STANDARD_PRICE.voices[1], special_inr_per_min: "5.9000", pays_inr_per_min: "5.9000" },
  ],
  special: true,
  history: [
    {
      clear_inr_per_min: "4.2500",
      studio_inr_per_min: "5.9000",
      reason: "first client",
      set_at: "2026-12-23T05:30:00Z",
      set_by_name: "Ops",
    },
  ],
};
