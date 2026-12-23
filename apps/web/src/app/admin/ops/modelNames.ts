import { lookup } from "@/lib/lookup";

/** Model names that do not follow from their id. */
const NAMES: Record<string, string> = {
  "sarvam-105b": "Sarvam 105B",
  "text-embedding-3-small": "OpenAI embedding 3 small",
  "text-embedding-3-large": "OpenAI embedding 3 large",
};

/**
 * A model's id as a person says it: "gemini-2.5-flash-lite" is "Gemini 2.5 Flash Lite" and
 * "gpt-4o-mini" is "GPT-4o mini". Print the id beside it somewhere: the id is what an invoice
 * and the vendor's console carry.
 */
export function modelName(id: string): string {
  const known = lookup(NAMES, id);
  if (known !== undefined) return known;
  const words = id.replace(/^models\//, "").split("-");
  if (words[0] === "gpt" && words.length > 1) return ["GPT-" + words[1], ...words.slice(2)].join(" ");
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
