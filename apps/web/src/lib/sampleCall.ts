import { minuteRate, rateToTenThousandths, voiceNotOffered, type PublicRateCard, type VoiceTier } from "@/lib/api/rateCard";
import { wholeRupees } from "@/lib/workedMonth";

/** What a call of whole minutes uses on one voice, from the served rate, in whole paise. */
export function callCost(card: PublicRateCard, voice: VoiceTier, minutes: number): string {
  const paise = Math.round((rateToTenThousandths(minuteRate(card, voice)) * minutes) / 100);
  return wholeRupees(`${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`);
}

/** The first call to a new lead, as the pictures time it. Whole minutes, so no billing step changes its cost. */
export const FIRST_CALL_MINUTES = 2;

/** What that first call costs on the voice our prices start from; `null` while no price could be read. */
export function firstCallCost(card: PublicRateCard | null): string | null {
  return card === null ? null : callCost(card, voiceNotOffered(card) === "clear" ? "studio" : "clear", FIRST_CALL_MINUTES);
}
