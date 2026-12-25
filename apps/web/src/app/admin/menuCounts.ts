import { needsUs } from "@/lib/api/clientHealth";
import { useClientHealth, useHeldTenants } from "@/lib/api/admin";
import { DEFAULT_WINDOW_DAYS, openCounts, useAlerts } from "@/lib/api/alerts";
import { useKycReviewQueue } from "@/lib/api/kycReview";

import { useAdminAccess } from "./access";

/** How many wait on a screen, by its address. Undefined while it is not known: never a zero. */
export type Counts = Readonly<Record<string, number | undefined>>;

const length = (list: unknown) => (Array.isArray(list) ? list.length : undefined);

/**
 * What the menu and the tabs count, all from reads the bell (held accounts, identity reviews) and the
 * alert board already make, under the same keys. A read that failed counts nothing here: the bell
 * and the screen itself say so.
 */
export function useMenuCounts(): Counts {
  const mayReview = useAdminAccess("admin:tenants", "open the identity review queue").allowed;
  const mayAlerts = useAdminAccess("ops:manage", "read the platform's alerts").allowed;
  const held = useHeldTenants();
  const reviews = useKycReviewQueue({ enabled: mayReview });
  const alerts = useAlerts(DEFAULT_WINDOW_DAYS, mayAlerts);
  // "Noted" alarms ask nothing of anybody, so they are not in the number.
  const open = alerts.data?.open_by_severity ? openCounts(alerts.data).filter((each) => each.severity !== "record") : null;
  return {
    "/admin/holds": length(held.data),
    "/admin/kyc-reviews": length(reviews.data),
    "/admin/ops/alerts": open?.reduce((sum, each) => sum + each.total, 0),
  };
}

/** The clients that need us, for the Health tab. Only over the Clients pages: the board is worked out for everyone. */
export function useHealthCount(): number | undefined {
  const accounts = useClientHealth().data?.accounts;
  return Array.isArray(accounts) ? accounts.filter(needsUs).length : undefined;
}
