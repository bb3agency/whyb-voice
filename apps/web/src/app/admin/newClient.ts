import { useAdminAccess } from "./access";

/** Where a client is added, and why this account may not, for the bar's button and the phone's menu. */
export function useNewClient() {
  return { href: "/admin/new", ...useAdminAccess("admin:tenants", "create clients") };
}
