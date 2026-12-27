/**
 * Moving one's own login to another email address: `POST /v1/auth/client/email/change` mails the
 * new address a code, `/email/confirm` takes it (`apps/api/authn/email_change.py`).
 *
 * The confirm ROTATES the session, so it holds the rotation barrier and drops what this realm had
 * cached, as `changePassword` does (`realm.ts` argues it).
 */

import type { components } from "@/lib/api/schema";
import { clientAuthn } from "@/lib/authn/clientAuthn";

export type EmailChanged = components["schemas"]["EmailChangedOut"];

export async function askEmailChange(input: { email: string; currentPassword: string }): Promise<void> {
  await clientAuthn.request<void>("/email/change", {
    method: "POST",
    body: { email: input.email, current_password: input.currentPassword },
  });
}

export async function confirmEmailChange(input: { email: string; code: string }): Promise<EmailChanged> {
  const out = await clientAuthn.rotatingRequest<EmailChanged>("/email/confirm", { method: "POST", body: input });
  clientAuthn.reset();
  return out;
}
