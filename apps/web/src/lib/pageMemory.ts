const kept = new Map<string, string>();

/**
 * What the console remembers until its page is reloaded or closed.
 *
 * In memory and not in the browser's storage, because the cookie page (`lib/legal/cookies.ts`)
 * names every item we store there one by one. Written from effects and presses only, so the
 * server's copy of this module stays empty.
 */
export const pageMemory = {
  getItem: (key: string): string | null => kept.get(key) ?? null,
  setItem: (key: string, value: string): void => void kept.set(key, value),
  removeItem: (key: string): void => void kept.delete(key),
  clear: (): void => kept.clear(),
};
