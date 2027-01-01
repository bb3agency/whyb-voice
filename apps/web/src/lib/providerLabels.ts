import { lookup } from "@/lib/lookup";

/**
 * OUR NAME FOR EACH MODEL AND VOICE PROVIDER, for admin screens only: a client screen names no
 * provider (D-679). An unknown key returns unchanged, so a provider the server adds before this
 * table learns its name still renders as something.
 */
export const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  google: "Google Gemini",
  // No longer used (D-1411); the prices and answers recorded for them stay on screen.
  azure_openai: "Azure OpenAI",
  openai: "OpenAI",
  // Voice vendors, keyed by the provider the wire names. A retired vendor's append-only rows
  // print their provider id unchanged.
  sarvam: "Sarvam",
  cartesia: "Cartesia",
  gnani: "Gnani",
  plivo: "Koyal (Plivo)",
  bolna: "Bolna",
  pipecat: "Our own call loop",
};

export function providerLabel(provider: string): string {
  return lookup(PROVIDER_LABELS, provider) ?? provider;
}
