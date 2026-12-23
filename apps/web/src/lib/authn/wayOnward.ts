import { withCarriedPartnerCode } from "@/lib/api/partners";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

import { BUSINESS_SETUP_PATH, CLIENT_CONSOLE_PATH, clientSignedInDestination } from "./clientAuthn";
import { lastPlace, rememberPlace } from "./lastPlace";
import { listMyAccounts } from "./myAccounts";
import { nextFromLocation } from "./nextPath";

/** The set-up form on the client host, with the partner's code a person was sent here with. */
export function businessSetupUrl(carried: string | null = null): string {
  return clientConsoleUrl(withCarriedPartnerCode(BUSINESS_SETUP_PATH, carried));
}

/**
 * Where a person who has just signed in belongs: setting their business up while they have none,
 * otherwise the page they were on the way to.
 *
 * A browser that was last in a dashboard is not made to wait for the answer: `/c` finds out by
 * itself, and nearly everyone signing in is in this case. A read that fails goes the same way.
 */
export async function signedInDestination(): Promise<string> {
  if (lastPlace() !== "dashboard") {
    const mine = await listMyAccounts().catch(() => null);
    if (mine?.accounts.length === 0) {
      rememberPlace("setup");
      return businessSetupUrl(nextFromLocation(CLIENT_CONSOLE_PATH));
    }
    if (mine) rememberPlace("dashboard");
  }
  return clientSignedInDestination();
}
