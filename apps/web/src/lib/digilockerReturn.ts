/**
 * Handing DigiLocker's answer from the one page it returns to (`/oauth/callback/digilocker`, the
 * address registered with it) to the screen of the business that asked (D-1213).
 *
 * The `state` leads with that business's slug, which is only where to go: the server checks the
 * whole of it against the person and account that started. The one-time code waits in this tab's
 * session storage for the moment the screen takes to open, and is taken out as it is read.
 */

import type { components } from "@/lib/api/schema";

type Returned = components["schemas"]["ReturnFromDigiLockerIn"];

const KEY = "whyb.digilocker.return";
/** What a slug is made of; anything else is not one of our states. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function digilockerReturnKey(slug: string): string {
  return `${KEY}:${slug}`;
}

/** Read the return address. Null when it did not come from a visit we started. */
export function readDigiLockerAddress(search: string): { slug: string; returned: Returned } | null {
  const params = new URLSearchParams(search);
  const state = params.get("state") ?? "";
  const slug = state.split(".", 1)[0] ?? "";
  const code = params.get("code");
  const error = params.get("error");
  if (!SLUG.test(slug) || (!code && !error)) return null;
  // An error wins: a code beside one is not an agreement.
  return { slug, returned: error ? { state, error: error.slice(0, 64) } : { state, code } };
}

/** Keep it for the screen. False when this browser will not store anything. */
export function keepDigiLockerReturn(slug: string, returned: Returned): boolean {
  try {
    window.sessionStorage.setItem(digilockerReturnKey(slug), JSON.stringify(returned));
    return true;
  } catch {
    return false;
  }
}

/** The answer waiting for this business, once. */
export function takeDigiLockerReturn(slug: string): Returned | null {
  try {
    const raw = window.sessionStorage.getItem(digilockerReturnKey(slug));
    if (raw === null) return null;
    window.sessionStorage.removeItem(digilockerReturnKey(slug));
    const returned: Returned = JSON.parse(raw);
    return returned;
  } catch {
    return null;
  }
}
