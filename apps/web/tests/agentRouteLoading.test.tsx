import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import { CalendarDays } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { ActionRow } from "@/app/c/[slug]/agents/actions/ActionRow";
import CampaignsLoading from "@/app/c/[slug]/campaigns/loading";
import LeadsLoading from "@/app/c/[slug]/leads/loading";
import RealmLoading from "@/app/c/[slug]/loading";
import AgentsLoading from "@/app/c/[slug]/agents/loading";
import AgentLoading from "@/app/c/[slug]/agents/[agentId]/loading";
import CallLoading from "@/app/c/[slug]/calls/[callId]/loading";
import FollowUpLoading from "@/app/c/[slug]/follow-ups/[followUpId]/loading";
import LineLoading from "@/app/c/[slug]/inbound/[lineId]/loading";
import LeadLoading from "@/app/c/[slug]/leads/[leadId]/loading";
import NewAgentLoading from "@/app/c/[slug]/agents/new/loading";
import FirstRunLoading from "@/app/c/[slug]/agents/first/loading";
import { PageTopFrame } from "@/components/console/pageTop";

import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

const usePathname = vi.hoisted(() => vi.fn(() => "/"));
vi.mock("next/navigation", () => ({ usePathname, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

/**
 * A tap on a phone must change the screen at once.
 *
 * Without a `loading.tsx` in the segment, Next keeps the screen being LEFT on view until the
 * next route's JavaScript has downloaded (the navigation is a transition with no Suspense
 * boundary to fall back to). On a throttled phone (400 ms round trip, 400 kbit/s, 4x CPU) a
 * tap on an agent row changed nothing for about six seconds and New agent for two and a
 * half, which an owner reads as a dead page. With the boundaries, the route skeleton showed
 * within about a third of a second.
 */

const APP = join(__dirname, "..", "src", "app", "c", "[slug]");

describe("every agents screen has a loading boundary", () => {
  it.each([
    ["the client realm", "."],
    ["the agents list", "agents"],
    ["one agent", "agents/[agentId]"],
    ["a new agent", "agents/new"],
    ["the first run", "agents/first"],
  ])("%s", (_name, dir) => {
    expect(existsSync(join(APP, dir, "loading.tsx"))).toBe(true);
  });

  // The realm's own shows only when the part changes: inside one part the old screen stayed.
  it.each(["calls", "campaigns", "follow-ups", "help", "inbound", "integrations", "leads", "phone-number", "settings"])(
    "every page inside %s",
    (dir) => {
      expect(existsSync(join(APP, dir, "loading.tsx"))).toBe(true);
    },
  );

  it("shows a campaign's way back while it opens, and a grey list on the way back to all of them", async () => {
    usePathname.mockReturnValue("/c/acme/campaigns/0192f0aa-0000-7000-8000-0000000000a1");
    const one = await renderClientPage(<CampaignsLoading />, { "/v1/me": OWNER_ME });
    expect(screen.getByRole("link", { name: "All campaigns" }).getAttribute("href")).toBe("/c/acme/campaigns");
    expect(screen.getByRole("status").textContent).toBe("Opening the campaign…");
    one.unmount();
    usePathname.mockReturnValue("/c/acme/leads");
    await renderClientPage(<LeadsLoading />, { "/v1/me": OWNER_ME });
    expect(screen.getByRole("status").textContent).toBe("Opening…");
    usePathname.mockReturnValue("/");
  });

  it("draws the fallback without code of its own to download", () => {
    // A client module here would be one more chunk to fetch before the skeleton can show,
    // which is the wait this boundary exists to cover.
    const source = readFileSync(
      join(__dirname, "..", "src", "components", "console", "routeLoading.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/^["']use client["']/m);
    expect(source).not.toMatch(/^import /m);
  });
});

describe("an action's Change button on a phone", () => {
  it("keeps its word at every width and a full touch target", () => {
    // jsdom has no layout; this pins the classes that decide both.
    render(
      <ul>
        <ActionRow
          title="Book a slot"
          summary=""
          logo={null}
          icon={CalendarDays}
          open={{ label: "Change", onClick: () => {} }}
        />
      </ul>,
    );
    const manage = screen.getByRole("button", { name: "Change Book a slot" });
    expect(manage.textContent).toBe("Change");
    expect(manage.innerHTML).not.toContain("sr-only");
    expect((manage.getAttribute("class") ?? "").split(/\s+/)).toContain("touch:min-h-11");
  });
});

describe("the skeleton says what is opening", () => {
  it.each([
    [RealmLoading, "Opening…"],
    [AgentsLoading, "Opening your agents…"],
    [NewAgentLoading, "Opening the new agent form…"],
    [FirstRunLoading, "Opening…"],
  ])("%#", (Loading, label) => {
    const { container } = render(<Loading />);
    expect(screen.getByRole("status").textContent).toBe(label);
    // Nothing to tab to while the screen is on its way.
    expect(container.querySelector("a, button, input, [tabindex]")).toBeNull();
  });
});

describe("a record on its way", () => {
  it.each([
    [AgentLoading, "All agents", "/c/acme/agents", "Opening the agent…"],
    [CallLoading, "All calls", "/c/acme/calls", "Opening the call…"],
    [LeadLoading, "All leads", "/c/acme/leads", "Opening the lead…"],
    [LineLoading, "All Inbound lines", "/c/acme/inbound", "Opening the line…"],
    [FollowUpLoading, "All Follow-ups", "/c/acme/follow-ups", "Opening the Follow-up…"],
  ])("%#: shows its way back, and no list's name for a title", async (Loading, back, href, label) => {
    await renderClientPage(
      <PageTopFrame on title="Calls">
        <Loading />
      </PageTopFrame>,
      { "/v1/me": OWNER_ME },
    );
    expect(screen.getByRole("link", { name: back }).getAttribute("href")).toBe(href);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(label);
    expect(screen.getByRole("status").textContent).toBe(label);
  });
});
