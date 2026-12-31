/**
 * The billing hub's views, and the `?tab=` vocabulary that reaches them, in one place.
 *
 * D-525 made billing ONE screen; round 2 made it a wallet header (balance, runway, Add
 * credit) above three PEER VIEWS of the account's money, which are tabs since D-1205: Overview,
 * Payments and Statements, with AI usage beside them as a page of its own. The words are the
 * row of tabs' own (`lib/placeTabs.ts`), and Pip names the views by the labels here.
 *
 * The `?tab=` values are a link contract older than this layout: `/credits`, `/usage`,
 * `/spend` and `/invoice` redirect into them (`MOVED` in `next.config.ts`), and the dashboard,
 * the launch gate and the number purchase link to `?tab=credits` and `?tab=usage`. So the
 * retired values still resolve: `credits` opens the Add credit drawer over the default
 * view, and `overview` lands on `usage`, which is what the Overview tab is called in an address.
 */
import { say } from "@/lib/words/say";

export const BILLING_VIEWS = [
  { value: "usage", get label() { return say("Overview"); } },
  { value: "transactions", get label() { return say("Payments"); } },
  { value: "statements", get label() { return say("Statements"); } },
] as const;

/** A lower price for a monthly amount (D-1326). A tab only while there is an offer or one is running. */
export const COMMITMENT_VIEW = { value: "commitment", label: "Commitment" } as const;

export type BillingView = (typeof BILLING_VIEWS)[number]["value"] | typeof COMMITMENT_VIEW.value;

export const DEFAULT_BILLING_VIEW: BillingView = "usage";

export function isBillingView(value: string | null | undefined): value is BillingView {
  return value === COMMITMENT_VIEW.value || BILLING_VIEWS.some((view) => view.value === value);
}

/** What a `?tab=` value asks for: a view, and whether the Add credit drawer opens. */
export function resolveBillingTab(tab: string | null | undefined): {
  view: BillingView;
  addCredit: boolean;
} {
  if (isBillingView(tab)) return { view: tab, addCredit: false };
  return { view: DEFAULT_BILLING_VIEW, addCredit: tab === "credits" };
}
