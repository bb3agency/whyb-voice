import { screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ClientPageTop } from "@/app/c/[slug]/ClientPageTop";
import ImprovePage from "@/app/c/[slug]/improve/page";

import { EMPTY_ACCOUNT_IMPROVE, NEEDS_YOU } from "./fixtures/accountImprove";
import { renderClientPage } from "./harness";

vi.mock("next/navigation", () => ({
  usePathname: () => "/c/acme/improve",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
}));
vi.mock("@/lib/look", async (original) => ({ ...(await original<object>()), useLook: () => "new" }));

it("counts on the Improve tab exactly the cards the page has, from the one read", async () => {
  const { calls } = await renderClientPage(
    <ClientPageTop slug="acme">
      <ImprovePage params={Promise.resolve({ slug: "acme" })} />
    </ClientPageTop>,
    {
      "/v1/me": {
        impersonating: false, withheld_acts: [], permissions: ["leads:read", "calls:place"], realm: "client", role: "owner", user_id: "u", organization: null,
      },
      "/v1/improve": EMPTY_ACCOUNT_IMPROVE,
      "/v1/improve/needs-you": { ...NEEDS_YOU, shown: 2 },
      "/v1/improve/weekly-summaries?limit=2": [],
      "/v1/teach/questions": { items: [], open_count: 0 },
      "/v1/agents": [],
    },
  );
  const tabs = within(await screen.findByRole("navigation", { name: "Performance: pages" }));
  const tab = await tabs.findByRole("link", { name: /Improve.*6/ });
  expect(tab.getAttribute("href")).toBe("/c/acme/improve");
  expect(screen.getByRole("button", { name: "4 more" })).toBeTruthy();
  expect(calls.filter((call) => call.path === "/v1/improve/needs-you")).toHaveLength(1);
});
