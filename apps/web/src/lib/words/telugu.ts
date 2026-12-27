import type { Words } from "./say";

/** The Telugu words, one file of their own. Kept once fetched; a fetch that failed is made again by
 *  the next one to ask. */
let held: Words | null = null;

export const teluguHeld = (): Words | null => held;

export async function loadTelugu(): Promise<Words> {
  if (held === null) {
    const { said, menu, server } = (await import("./te.json")).default;
    held = { said, given: { ...menu, ...server } };
  }
  return held;
}
