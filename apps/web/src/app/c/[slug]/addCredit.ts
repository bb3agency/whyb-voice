"use client";

import { useWriteAccess } from "@/lib/api/hooks";
import type { Session } from "@/lib/api/client";

/**
 * True once it is known that this person may not add credit: the page behind "Add credit" then
 * shows them the balance and no way to pay, so the frame tells them who can instead of offering
 * the button. False while the answer is still out, or an owner would see the button come and go.
 */
export function useOnlyOwnerAddsCredit(session: Session): boolean {
  const access = useWriteAccess(session, "org:manage", "add credit");
  return !access.allowed && !access.unknown;
}
