/**
 * The businesses that invited this login's address and wait for it to join
 * (`GET /v1/auth/client/invitations`), for the page that would otherwise make a second one.
 */

import type { components } from "@/lib/api/schema";
import { clientAuthn } from "@/lib/authn/clientAuthn";

export type WaitingInvitation = components["schemas"]["WaitingInvitationOut"];

export const WAITING_INVITATIONS_KEY = ["waiting-invitations"] as const;

export async function listWaitingInvitations(): Promise<WaitingInvitation[]> {
  const out = await clientAuthn.request<components["schemas"]["WaitingInvitationsOut"]>("/invitations");
  return out.invitations;
}

export function joinWaiting(id: string): Promise<components["schemas"]["JoinedOut"]> {
  return clientAuthn.request("/invitations/" + encodeURIComponent(id) + "/join", { method: "POST" });
}
