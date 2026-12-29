import { describe, expect, it } from "vitest";

import {
  UNKNOWN_CAPABILITIES,
  accountCapabilities,
  allSupportAgents,
} from "@/lib/businessCapabilities";
import { clientNavigation, inAccountWords, sidebarEntries } from "@/lib/clientNav";
import { clientPageTitle } from "@/lib/clientPageTitle";
import { ownWordsOf } from "@/lib/ownWords";
import { placeOnScreen } from "@/lib/placeTabs";

/** E2E audit OB-9: the Go live guide was headed "Dashboard". */
describe("the client shell's page title", () => {
  it("names a screen the sidebar does not list", () => {
    expect(clientPageTitle("acme", "/c/acme/go-live")).toBe("Go live");
  });

  it("keeps the sidebar's label for a listed screen and Dashboard for home", () => {
    expect(clientPageTitle("acme", "/c/acme/billing")).toBe("Billing");
    expect(clientPageTitle("acme", "/c/acme/lead-sources")).toBe("Sources and hours");
    expect(clientPageTitle("acme", "/c/acme/ai-assist")).toBe("AI usage");
    expect(clientPageTitle("acme", "/c/acme")).toBe("Dashboard");
    expect(clientPageTitle("acme", "/c/acme/no-such-screen")).toBe("Page not found");
  });

  it("does not take a listed screen's sub-path for an unlisted one", () => {
    expect(clientPageTitle("acme", "/c/acme/agents/go-live")).toBe("Agents");
  });
});

describe("an account whose agents all help customers", () => {
  const roster = (...purposes: ("sales" | "support")[]) => purposes.map((purpose) => ({ purpose }));

  it("is one only when every working agent is a support agent", () => {
    expect(allSupportAgents(roster("support", "support"))).toBe(true);
    expect(allSupportAgents(roster("support", "sales"))).toBe(false);
    expect(allSupportAgents([])).toBe(false);
    expect(allSupportAgents(undefined)).toBe(false);
  });

  it("sells nothing on its calls, whatever the business sells elsewhere", () => {
    const sells = { ...UNKNOWN_CAPABILITIES, sells: true };
    expect(accountCapabilities(sells, true).sells).toBe(false);
    expect(accountCapabilities(sells, false).sells).toBe(true);
  });
});

describe("the menu and the page names in the business's own words (D-1334)", () => {
  const clinic = ownWordsOf({ person: "patient", people: "patients" });

  it("names the list and one record's page, and keeps their paths", () => {
    expect(clientPageTitle("acme", "/c/acme/leads", clinic)).toBe("Patients");
    expect(clientPageTitle("acme", "/c/acme/leads/lead-1", clinic)).toBe("Patients");
    expect(clientPageTitle("acme", "/c/acme/settings/lead-details", clinic)).toBe("What is noted");
    expect(clientPageTitle("acme", "/c/acme/leads", ownWordsOf())).toBe("People");
    const groups = inAccountWords(clientNavigation("acme"), "acme", clinic);
    expect(sidebarEntries(groups).find((entry) => entry.href === "/c/acme/leads")?.label).toBe("Patients");
    const items = groups.flatMap((group) => group.items);
    expect(items.find((item) => item.href === "/c/acme/lead-sources")?.label).toBe("Sources and hours");
  });

  it("heads the page with the word, over a first tab that says People", () => {
    const place = placeOnScreen(inAccountWords(clientNavigation("acme"), "acme", clinic), "/c/acme/leads");
    expect([place?.heading, place?.tabs?.[0]?.label]).toEqual(["Patients", "People"]);
  });
});
