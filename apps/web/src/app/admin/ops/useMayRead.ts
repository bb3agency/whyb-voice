import { identityAnswerPending, useAdminMe, type AdminAccess } from "@/app/admin/access";

/**
 * Whether a page may ask for its data: once the account's permissions are known and do not
 * refuse it. Before that answer `access.refused` is still false, and a read sent then is one
 * the server can only turn down.
 */
export function useMayRead(access: AdminAccess): boolean {
  return !identityAnswerPending(useAdminMe()) && !access.refused;
}
