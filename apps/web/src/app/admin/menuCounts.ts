import { needsUs } from "@/lib/api/clientHealth";
import { useClientHealth, useHeldTenants } from "@/lib/api/admin";
import { needsAnswer, useDisputes } from "@/lib/api/adminPayments";
import { DEFAULT_WINDOW_DAYS, openCounts, useAlerts } from "@/lib/api/alerts";
import { AWAITING_PROOF, useAdminComplaints } from "@/lib/api/callComplaints";
import { useFilingBoard } from "@/lib/api/callingNumberFilings";
import { waitsOnUs } from "@/lib/api/holds";
import { useJourneys } from "@/lib/api/newNumbers";
import { useOpenCallLineRequests } from "@/lib/api/callLines";
import { useOpenClientRequests } from "@/lib/api/clientRequests";
import { useKycReviewQueue } from "@/lib/api/kycReview";
import { useHealerOverview } from "@/lib/api/opsHealer";
import { DEFAULT_FILTERS, useQaQueue } from "@/lib/api/qaSamples";

import { useAdminAccess } from "./access";

/** How many wait on a screen, by its address. Undefined while it is not known: never a zero. */
export type Counts = Readonly<Record<string, number | undefined>>;

const length = (list: unknown) => (Array.isArray(list) ? list.length : undefined);

/**
 * What the menu and the tabs count: from reads the bell (held accounts, identity reviews, what clients asked for) and the
 * alert board already make, under the same keys, and the two with a last day somebody else set: a call complaint that needs
 * its proof within seven days, a dispute the bank wants answered. An alarm mail that was read and put off left nothing of
 * them on any other page. A read that failed counts nothing here: the screen itself says so.
 */
export function useMenuCounts(): Counts {
  const mayReview = useAdminAccess("admin:tenants", "open the identity review queue").allowed;
  const mayAlerts = useAdminAccess("ops:manage", "read the platform's alerts").allowed;
  const held = useHeldTenants();
  const reviews = useKycReviewQueue({ enabled: mayReview });
  const asked = useOpenClientRequests(mayReview);
  const lines = useOpenCallLineRequests();
  const complaints = useAdminComplaints(mayReview);
  // The menu is on every page and need not ask again at each one; Payments itself does.
  const disputes = useDisputes(false, true, 30_000);
  const alerts = useAlerts(DEFAULT_WINDOW_DAYS, mayAlerts);
  // "Noted" alarms ask nothing of anybody, so they are not in the number.
  const open = alerts.data?.open_by_severity ? openCounts(alerts.data).filter((each) => each.severity !== "record") : null;
  return {
    "/admin/holds": Array.isArray(held.data) ? held.data.filter(waitsOnUs).length : undefined,
    "/admin/kyc-reviews": length(reviews.data),
    // Requests for more calls at once stand in the same list.
    "/admin/client-requests": asked.data && lines.data ? asked.data.length + lines.data.length : undefined,
    "/admin/call-complaints": Array.isArray(complaints.data)
      ? complaints.data.filter((each) => AWAITING_PROOF.has(each.status)).length
      : undefined,
    "/admin/payments": Array.isArray(disputes.data) ? disputes.data.filter(needsAnswer).length : undefined,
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

/** The problems the healer gave to a person, for its tab. Only over the Operations pages: the alarm that told of one
 *  counts as stopped an hour later, with the problem still there. */
export function useHealerCount(): number | undefined {
  const mayHealer = useAdminAccess("ops:manage", "read the auto-healer").allowed;
  return useHealerOverview(mayHealer).data?.escalated_incidents;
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
