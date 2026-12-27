import { needsUs } from "@/lib/api/clientHealth";
import { useClientHealth, useHeldTenants } from "@/lib/api/admin";
import { DEFAULT_WINDOW_DAYS, openCounts, useAlerts } from "@/lib/api/alerts";
import { useFilingBoard } from "@/lib/api/callingNumberFilings";
import { waitsOnUs } from "@/lib/api/holds";
import { useJourneys } from "@/lib/api/newNumbers";
import { useOpenCallLineRequests } from "@/lib/api/callLines";
import { useOpenClientRequests } from "@/lib/api/clientRequests";
import { useKycReviewQueue } from "@/lib/api/kycReview";
import { DEFAULT_FILTERS, useQaQueue } from "@/lib/api/qaSamples";

import { useAdminAccess } from "./access";

/** How many wait on a screen, by its address. Undefined while it is not known: never a zero. */
export type Counts = Readonly<Record<string, number | undefined>>;

const length = (list: unknown) => (Array.isArray(list) ? list.length : undefined);

/**
 * What the menu and the tabs count, all from reads the bell (held accounts, identity reviews, what clients asked for) and the
 * alert board already make, under the same keys. A read that failed counts nothing here: the bell
 * and the screen itself say so.
 */
export function useMenuCounts(): Counts {
  const mayReview = useAdminAccess("admin:tenants", "open the identity review queue").allowed;
  const mayAlerts = useAdminAccess("ops:manage", "read the platform's alerts").allowed;
  const held = useHeldTenants();
  const reviews = useKycReviewQueue({ enabled: mayReview });
  const asked = useOpenClientRequests(mayReview);
  const lines = useOpenCallLineRequests();
  const alerts = useAlerts(DEFAULT_WINDOW_DAYS, mayAlerts);
  // "Noted" alarms ask nothing of anybody, so they are not in the number.
  const open = alerts.data?.open_by_severity ? openCounts(alerts.data).filter((each) => each.severity !== "record") : null;
  return {
    "/admin/holds": Array.isArray(held.data) ? held.data.filter(waitsOnUs).length : undefined,
    "/admin/kyc-reviews": length(reviews.data),
    // Requests for more calls at once stand in the same list.
    "/admin/client-requests": asked.data && lines.data ? asked.data.length + lines.data.length : undefined,
    "/admin/ops/alerts": open?.reduce((sum, each) => sum + each.total, 0),
  };
}

/** The clients that need us, for the Health tab. Only over the Clients pages: the board is worked out for everyone. */
export function useHealthCount(): number | undefined {
  const accounts = useClientHealth().data?.accounts;
  return Array.isArray(accounts) ? accounts.filter(needsUs).length : undefined;
}

/** The calls that wait for a reviewer, for the Checks tab. Only over the Call quality pages, whose first one
 *  opens on this same read. */
export function useChecksCount(): number | undefined {
  return useQaQueue(DEFAULT_FILTERS).data?.waiting_total;
}

/** The clients whose new number waits on us, and those with numbers to file. Only over the To review pages,
 *  whose own screens make the same two reads. */
export function useReviewCounts(): Counts {
  const mayNumbers = useAdminAccess("admin:tenants", "open the clients getting a new number").allowed;
  const journeys = useJourneys(null, mayNumbers).data?.clients;
  const filings = useFilingBoard().data?.clients;
  return {
    "/admin/new-numbers": Array.isArray(journeys) ? journeys.filter((client) => client.turn === "operator").length : undefined,
    "/admin/calling-numbers": Array.isArray(filings) ? filings.filter((client) => client.unfiled > 0).length : undefined,
  };
}
