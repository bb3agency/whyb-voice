import { act, fireEvent, screen } from "@testing-library/react";
import { Suspense, type ReactElement, type ReactNode } from "react";

import { ClientRows, ClientTab } from "@/app/admin/tenants/[tenantId]/clientRows";
import { currentISTMonth } from "@/lib/api/invoice";

import { renderAdminPage, stillLoading, type ClientPageRender, type Routes } from "./harness";

/**
 * `renderAdminPage`, for the admin screens that take a `params` PROMISE.
 *
 * `harness.tsx` says out loud that it renders admin screens synchronously because "there
 * is no Suspense boundary here and no `use(params)` promise on the screens this renders".
 * Every screen under `/admin/tenants/[tenantId]` breaks that premise: Next 15 hands a
 * page its route params as a promise, and React 19's `use()` SUSPENDS on it — even one
 * already resolved, because the resumption is a microtask. Without a boundary that throw
 * escapes the renderer and the test fails with a promise instead of an assertion.
 *
 * So the boundary lives here rather than in the harness: the harness is shared with the
 * client realm and with the admin screens that take no params, and widening it would make
 * every one of those tests render through a Suspense fallback they do not have in
 * production. This wrapper is the truthful shape for THESE routes and nothing else — the
 * real `app/admin/layout.tsx` is a client component tree that resolves the same way.
 *
 * `fallback={null}` on purpose: a fallback with content would be indistinguishable, in an
 * assertion on `container.textContent`, from the screen's own loading state — and several
 * tests below are specifically about which of those is on screen.
 *
 * ASYNC, for the reason `renderClientPage` is: a synchronous `render` returns with the
 * boundary still showing its fallback, and React's resumption then happens outside `act`,
 * where the act-environment queue never flushes it. That does not fail as an assertion —
 * it fails as an empty container and a warning, on EVERY test in the file at once, which
 * is a diagnosis nobody should have to make twice. Awaiting an async `act` around the
 * render lets the params promise settle before the test looks.
 */
/**
 * What the OTHER rows of one client's tab read for their folded line. A page of one client is a tab of
 * rows, and a test is about one of them: its neighbours are left loading, which says nothing on screen,
 * and a test that is about one names its route, which wins over this.
 */
export function neighbourRows(routes: Routes): Routes {
  const tenant = Object.keys(routes)
    .map((key) => /\/v1\/admin\/(?:tenants|organizations|numbers\/tenants)\/([^/?]+)/.exec(key)?.[1])
    .find((id) => id !== undefined);
  if (tenant === undefined) return {};
  const month = currentISTMonth();
  const paths = [
    `tenants/${tenant}`,
    ...["platform-fee", "margin", "commercial-terms", "client-price", "commitment", "paid", "trial", "wallet"].map((part) => `tenants/${tenant}/${part}`),
    ...[`invoice?month=${month}`, `spend?month=${month}`, "credits?limit=50"].map((part) => `tenants/${tenant}/${part}`),
    ...["lead-fields", "kyc", "regulated-caller", "readiness"].map((part) => `tenants/${tenant}/${part}`),
    ...["business-profile", "profile", "members", "invitations", "activity?limit=25&offset=0", "feature-flags", "closure", "whatsapp-alerts"].map((part) => `tenants/${tenant}/${part}`),
    ...["call-lines", "call-handling", "llm-defaults"].map((part) => `organizations/${tenant}/${part}`),
    `numbers/tenants/${tenant}`,
    "numbers/accounts",
    "me",
    `forwarding/tenants/${tenant}?limit=5`,
  ].map((path) => `/v1/admin/${path}`);
  return Object.fromEntries(
    [...paths, "/v1/agents", "/v1/compliance/kyc", "/v1/billing/caps", "/v1/campaigns/numbers", "/v1/campaigns/templates"].map((path) => [`GET ${path}`, stillLoading()]),
  );
}

/** One row alone, open, in the tab it belongs to: for a test of a row's own file. */
export function OpenRow({ tenantId, tab, id, children }: { tenantId: string; tab: string; id: string; children: ReactNode }) {
  return (
    <ClientTab tenantId={tenantId} tab={tab} at="" opens={[id]}>
      <ClientRows>{children}</ClientRows>
    </ClientTab>
  );
}

/** Opens one of a tab's rows by its name, as a press on the folded line does. */
export async function openRow(name: string): Promise<void> {
  const button = await screen.findByRole("button", { name });
  if (button.getAttribute("aria-expanded") === "true") return;
  await act(async () => {
    fireEvent.click(button);
  });
}

/** `renderAdminRoute`, and then the named rows of the tab opened. */
export async function renderAdminRow(rows: string | string[], ui: ReactElement, routes: Routes): Promise<ClientPageRender> {
  const result = await renderAdminRoute(ui, routes);
  for (const row of [rows].flat()) await openRow(row);
  return result;
}

export async function renderAdminRoute(
  ui: ReactElement,
  routes: Routes,
): Promise<ClientPageRender> {
  let result!: ClientPageRender;
  await act(async () => {
    // Into the test's own table and not a copy of it: a test changes an answer by writing to it. The
    // verb's own key is looked up first, so a route named by its path alone must have no such rival.
    for (const [key, answer] of Object.entries(neighbourRows(routes))) {
      if (!Object.hasOwn(routes, key) && !Object.hasOwn(routes, key.slice("GET ".length))) routes[key] = answer;
    }
    result = renderAdminPage(<Suspense fallback={null}>{ui}</Suspense>, routes);
  });
  return result;
}

/** The route params a page reads with `use()`, in the shape Next 15 hands them over. */
export function routeParams<T extends Record<string, string>>(params: T): Promise<T> {
  return Promise.resolve(params);
}
