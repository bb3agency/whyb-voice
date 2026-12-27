/**
 * The answers a console page asked for before its code had arrived (`earlyScript.ts`), handed to the
 * read that wants each one. `client.ts` and `authn/transport.ts` ask here before they send a GET.
 */

/** Set once a console has opened in this browser. Holds nothing about whose. */
export const CONSOLE_MARK = "whyb.console-opened";

export interface EarlyAnswer {
  answer: Promise<Response>;
  stop: AbortController;
}

declare global {
  interface Window {
    /** What was asked for and not yet taken, by its whole address. */
    __whybEarly?: Record<string, EarlyAnswer>;
  }
}

/**
 * The early answer to `url`, once, or null when there is none and the caller sends its own request.
 * `signal` ends it as it would end a request of the caller's own.
 */
export function takeEarly(url: string, signal?: AbortSignal | null): Promise<Response> | null {
  const waiting = typeof window === "undefined" ? undefined : window.__whybEarly;
  if (!waiting || !Object.hasOwn(waiting, url) || signal?.aborted) return null;
  const { answer, stop } = waiting[url]!;
  delete waiting[url];
  signal?.addEventListener("abort", () => stop.abort(signal.reason), { once: true });
  return answer;
}

/** How long after the console has opened an early answer may still be taken. */
export const EARLY_TAKEN_WITHIN_MS = 10_000;

/**
 * The console has opened. Marks this browser for the next opening, hands every request still on its
 * way to `carry` (a session may not rotate while one is, `lib/authn/realm.ts`), and drops what no
 * read has taken in time, so a screen opened later never gets an answer from this one's opening.
 * Returns the undo of the last.
 */
export function settleEarly(carry: (request: Promise<unknown>) => Promise<unknown>): () => void {
  try {
    window.localStorage.setItem(CONSOLE_MARK, "1");
  } catch {
    // Storage is closed: every opening asks once the code is here.
  }
  for (const { answer } of Object.values(window.__whybEarly ?? {})) carry(answer).catch(() => {});
  const timer = setTimeout(dropEarly, EARLY_TAKEN_WITHIN_MS);
  return () => clearTimeout(timer);
}

export function dropEarly(): void {
  for (const { stop } of Object.values(window.__whybEarly ?? {})) stop.abort();
  delete window.__whybEarly;
}
