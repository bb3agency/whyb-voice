import { fireEvent, screen, within } from "@testing-library/react";

import BillingPage from "@/app/c/[slug]/billing/page";
import { WALLET_LOTS_PATH } from "@/app/c/[slug]/billing/lots";
import { spendSeriesPath, statementsPath } from "@/lib/api/billingHistory";

import { COST_PER_RESULT_ROUTE } from "./fixtures/proof";
import { PLATFORM_FEE_OFF, walletLots } from "./fixtures/sharedReads";
import { renderClientPage, stillLoading, type Routes } from "./harness";

/**
 * The billing hub (`/c/[slug]/billing`), rendered on a chosen view.
 *
 * ## Why a helper rather than a URL
 *
 * The screen reads its opening view from `?tab=`, and `tests/setup.ts` mocks
 * `useSearchParams()` to an empty `URLSearchParams` for the whole suite. Re-mocking
 * `next/navigation` per file to smuggle a query string in would test the mock; CLICKING
 * the control tests the control, which is the thing that has to work.
 *
 * The hub is the calling credit over three tabs (D-525, D-1205): "Overview" (the default, whose
 * parts are folded rows, so asking for it opens them all), "Payments" and "Statements"; and
 * "Credits" is the Add credit drawer the header's primary button opens. Ask for no view and the
 * Overview stands as it is found, folded.
 *
 * ## The routes every view costs, and why some have defaults
 *
 * The hub reads `/v1/me`, the wallet, the ledger, the pack rate card and the LOT QUEUE on
 * mount whatever view is open, and the default Usage view also reads the month's usage,
 * the spending limit, the month's per-agent breakdown and the daily series. An unrouted
 * request fails the test (`unansweredRoutes.ts`), so each of those has a DEFAULT any caller
 * may override:
 *
 * - the lot queue answers one open lot (`walletLots()`);
 * - the five Usage reads NEVER ANSWER (`stillLoading()`). A suite about the wallet then
 *   meets skeletons where the month's figures would be — never a ₹0.00 it did not ask for,
 *   which several wallet assertions ("never a zero") would otherwise trip over. A suite
 *   about usage routes them itself, exactly as it always has.
 */
export const HUB_SPEND_ROUTE = `/v1/billing/spend?month=${encodeURIComponent(
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7),
)}`;
export const HUB_STATEMENTS_ROUTE = statementsPath(6);
export const HUB_SPEND_SERIES_ROUTE = spendSeriesPath({ days: 30 });
export const CREDIT_USAGE_PATH = "/v1/billing/credit-usage";
export const VOICE_TIERS_PATH = "/v1/billing/voice-tiers";

/** The five Usage-view reads, never answering — for a suite that renders the hub itself. */
export function hubUsageIdle(): Routes {
  return {
    "/v1/usage": stillLoading(),
    "/v1/billing/caps": stillLoading(),
    [HUB_SPEND_ROUTE]: stillLoading(),
    [HUB_STATEMENTS_ROUTE]: stillLoading(),
    [HUB_SPEND_SERIES_ROUTE]: stillLoading(),
    // The top-up capability, which decides whether auto top-up is offered at all; a suite
    // about payment routes it itself.
    "/v1/billing/topups/capability": stillLoading(),
    // The auto-recharge card on the Overview (D-699); its own suite answers these.
    "/v1/billing/auto-recharge": stillLoading(),
    "/v1/billing/auto-recharge/charges?limit=20": stillLoading(),
    // Refunds on their way back: none. The views wait for this answer, so it does come.
    "/v1/billing/wallet/refunds": [],
    // The partner link card beside them (D-1055); `estatePages.test.tsx` covers it.
    "/v1/billing/partner-link": stillLoading(),
    // Where the credit went (this month / all time) and Clear against Studio (D-869).
    [CREDIT_USAGE_PATH]: stillLoading(),
    [VOICE_TIERS_PATH]: stillLoading(),
    // The monthly platform fee card (D-707), switched off: it renders nothing.
    "/v1/billing/platform-fee": PLATFORM_FEE_OFF,
    // What each result cost (D-944); its own suites answer it.
    [COST_PER_RESULT_ROUTE]: stillLoading(),
  };
}

/** Opens every (i) in `root`: a fact's argument is not drawn before it is asked for. */
export function openEveryInfo(root: HTMLElement): void {
  for (const info of within(root).queryAllByRole("button", { name: /^About / })) {
    if (info.getAttribute("aria-expanded") === "false") fireEvent.click(info);
  }
}

export async function renderBillingHub(
  routes: Routes,
  view?: "Overview" | "Credits" | "Payments" | "Statements",
) {
  // Which rows were left open is remembered per browser, and every test starts as a new one.
  for (const key of Object.keys(window.localStorage)) if (key.startsWith("whyb:fold:")) window.localStorage.removeItem(key);
  const rendered = await renderClientPage(
    <BillingPage params={Promise.resolve({ slug: "acme" })} />,
    {
      [WALLET_LOTS_PATH]: walletLots(),
      ...hubUsageIdle(),
      ...routes,
    },
  );
  if (view === "Credits") {
    fireEvent.click(await screen.findByRole("button", { name: "Add credit" }));
    // The drawer is portalled to <body>, outside the render container, so a suite reading
    // `container.textContent` on the Credits view reads the whole document instead.
    return { ...rendered, container: document.body };
  } else if (view === "Overview") {
    // Its rows are folded, and a folded row's figures are in no reader's way until it is opened.
    fireEvent.click(await screen.findByRole("button", { name: "Open all" }));
  } else if (view !== undefined) {
    fireEvent.click(await screen.findByRole("tab", { name: view }));
  }
  return rendered;
}
