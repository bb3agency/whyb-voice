import type { PublicRateCard } from "@/lib/api/rateCard";

import { RATE_CARD } from "./rateCard";

/** `RATE_CARD` where a minute costs the same with every pack, the only card the server accepts. */
const CLEAR = "5.2500";
const STUDIO = "7.0000";
const minutes = (amount: string, rate: string) => Math.floor(Number(amount) / Number(rate));

export const ONE_PRICE_CARD: PublicRateCard = {
  ...RATE_CARD,
  list_rate_inr_per_min: CLEAR,
  from_inr_per_min: CLEAR,
  from_clear_inr_per_min: CLEAR,
  from_studio_inr_per_min: STUDIO,
  packs: RATE_CARD.packs.map((pack) => ({
    ...pack,
    clear_inr_per_min: CLEAR,
    studio_inr_per_min: STUDIO,
    effective_rate_inr_per_min: CLEAR,
    clear_minutes: minutes(pack.amount_inr, CLEAR),
    studio_minutes: minutes(pack.amount_inr, STUDIO),
    talk_time_minutes: minutes(pack.amount_inr, CLEAR),
  })),
  worked_month: {
    ...RATE_CARD.worked_month,
    voices: [
      { voice: "studio", pack_id: "pro", inr_per_min: "7.00", talk_inr: "21000.00", total_inr: null, all_in_inr_per_min: null },
    ],
  },
};
