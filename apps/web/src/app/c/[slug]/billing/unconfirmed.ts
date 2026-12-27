import { ApiProblem } from "@/lib/api/client";
import { say } from "@/lib/words/say";

/** Said when the check of a payment came back with no answer at all. */
export const UNCONFIRMED = () => say("Your bank approved it, but we could not check it here yet.");

/**
 * The server's own refusal of a payment check, or null when it never answered (no reply, a
 * timeout, a gateway's page). What the transport says then is written for a write that may be
 * repeated, "Check whether it did before you try again", which under "Do not pay again" is the
 * opposite instruction.
 */
export function answeredBy(error: unknown): ApiProblem | null {
  return error instanceof ApiProblem && error.status >= 400 && error.status < 500 ? error : null;
}
