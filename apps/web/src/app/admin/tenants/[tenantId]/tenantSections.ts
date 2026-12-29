/**
 * One client's pages are six tabs, each a page of rows (D-1205). What used to be a page of its own
 * is a row now, and its address still opens it: emails, alerts, runbooks, Pip and other screens link
 * to all of them.
 *
 * The row of tabs, the palette and the tests all read this list, so a row that is added or renamed
 * here is renamed everywhere at once.
 */

export interface TenantSection {
  /** Path under `/admin/tenants/<id>`, "" for the overview. */
  path: string;
  /** The row's own name. */
  label: string;
  /** Element ids the address opens, the first of them brought into view. */
  opens?: readonly string[];
  /** Other paths this item answers for, e.g. a route that redirects into it. */
  alsoMatches?: readonly string[];
}

export interface TenantTab {
  label: string;
  /** The tab's own address: every row folded. */
  path: string;
  items: readonly TenantSection[];
}

/** The rows an address, a notice or another row opens by name. */
export const ROW = {
  knowledge: "knowledge",
  businessType: "business-type",
  numbers: "numbers",
  /** The bell's and the email's `?focus=` says the same word (`core/console_links`). */
  callLines: "call-lines",
  ownNumber: "their-own-number",
  noted: "what-is-noted",
  model: "ai-model",
  history: "wallet-history",
  price: "price-a-minute",
  committed: "committed-usage",
  paid: "paid-account",
  fee: "monthly-fee",
  terms: "terms",
  limit: "spending-limit",
  spend: "where-it-went",
  month: "cost-and-margin",
  invoice: "invoice",
  trial: "free-trial",
  identity: "identity",
  readiness: "before-their-first-call",
  scrub: "dnd-scrub",
  setup: "campaign-setup",
  business: "business-details",
  team: "team",
  handling: "call-handling",
  activity: "activity",
  flags: "feature-flags",
  state: "account-state",
  close: "close-the-account",
} as const;

export const TENANT_TABS: readonly TenantTab[] = [
  { label: "Overview", path: "", items: [{ path: "", label: "Overview" }] },
  {
    // Everything that decides what a caller hears, and what a call writes down.
    label: "Agents and numbers",
    path: "/agents",
    items: [
      { path: "/agents", label: "Agents" },
      { path: "/numbers", label: "Numbers", opens: [ROW.numbers] },
      { path: "/lead-details", label: "What is noted", opens: [ROW.noted] },
      { path: "/llm-model", label: "AI model", opens: [ROW.model] },
    ],
  },
  { label: "Campaigns", path: "/campaigns", items: [{ path: "/campaigns", label: "Campaigns" }] },
  {
    label: "Money",
    path: "/money",
    items: [
      { path: "/credits", label: "Wallet history", opens: [ROW.history] },
      // The fee and the terms were one page, and the links to it are about either.
      { path: "/commercials", label: "Monthly fee and terms", opens: [ROW.fee, ROW.terms] },
      { path: "/spend", label: "Where it went", opens: [ROW.spend] },
      { path: "/invoice", label: "Invoice", opens: [ROW.invoice] },
    ],
  },
  {
    label: "Compliance",
    path: "/compliance",
    items: [
      { path: "/kyc", label: "Identity", opens: [ROW.identity] },
      { path: "/readiness", label: "Before their first call", opens: [ROW.readiness] },
      { path: "/dnd-scrub", label: "DND scrub", opens: [ROW.scrub] },
      { path: "/campaign-setup", label: "Campaign setup", opens: [ROW.setup] },
    ],
  },
  {
    label: "Account",
    path: "/account",
    items: [
      { path: "/profile", label: "Business details", opens: [ROW.business] },
      // Members and invitations are one row; `/invitations` redirects into it.
      { path: "/members", label: "Team", opens: [ROW.team], alsoMatches: ["/invitations"] },
      // The whole client's default. Not under Agents: an agent's own page has a Call handling part,
      // and two links of one name that set different things sat on that page together.
      { path: "/call-handling", label: "Call handling", opens: [ROW.handling] },
      { path: "/activity", label: "Activity", opens: [ROW.activity] },
      { path: "/feature-flags", label: "Feature flags", opens: [ROW.flags] },
      { path: "/lifecycle", label: "Account state", opens: [ROW.state] },
      { path: "/closure", label: "Close the account", opens: [ROW.close] },
    ],
  },
];

export const TENANT_SECTIONS: readonly TenantSection[] = TENANT_TABS.flatMap((tab) => tab.items);

export function tenantBase(tenantId: string): string {
  return `/admin/tenants/${tenantId}`;
}

export function tenantSectionHref(tenantId: string, section: { path: string }): string {
  return `${tenantBase(tenantId)}${section.path}`;
}

/** The address under one client's own, or null where it is not one of this client's. */
function under(tenantId: string, pathname: string): string | null {
  const base = tenantBase(tenantId);
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return null;
  return pathname.slice(base.length).replace(/\/$/, "");
}

/**
 * The item `pathname` belongs to: the longest matching path segment wins, so
 * `/agents/<id>/prompt` lands on Agents. The overview matches only its own path; a tab's own
 * address and an unknown sub-route name no item.
 */
export function currentTenantSection(
  tenantId: string,
  pathname: string,
): TenantSection | undefined {
  const rest = under(tenantId, pathname);
  if (rest === null) return undefined;
  let best: TenantSection | undefined;
  let bestLength = -1;
  for (const section of TENANT_SECTIONS) {
    for (const path of [section.path, ...(section.alsoMatches ?? [])]) {
      const hit = path === "" ? rest === "" : rest === path || rest.startsWith(`${path}/`);
      if (hit && path.length > bestLength) {
        best = section;
        bestLength = path.length;
      }
    }
  }
  return best;
}

/** The tab `pathname` stands under. */
export function currentTenantTab(tenantId: string, pathname: string): TenantTab | undefined {
  const rest = under(tenantId, pathname);
  const section = currentTenantSection(tenantId, pathname);
  return TENANT_TABS.find((tab) => tab.path === rest || (section !== undefined && tab.items.includes(section)));
}

/** What an address opens within `tab`; null where it is not a row of that tab. */
export function rowsAt(tab: TenantTab, tenantId: string, pathname: string): readonly string[] | null {
  const rest = under(tenantId, pathname);
  return (rest !== null && tab.items.find((item) => item.path === rest)?.opens) || null;
}
