import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import { CalendarDays } from "lucide-react";
import { describe, expect, it } from "vitest";

import { ActionRow } from "@/app/c/[slug]/agents/actions/ActionRow";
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
  it("is 44 px wide when only its chevron shows", () => {
    // jsdom has no layout; this pins the classes that measured 44 px in a phone browser
    // (it was 32 px: the word is screen-reader-only below `sm`).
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
    expect((manage.getAttribute("class") ?? "").split(/\s+/)).toEqual(
      expect.arrayContaining(["touch:min-w-11", "justify-center"]),
    );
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
    [LineLoading, "All inbound lines", "/c/acme/inbound", "Opening the line…"],
    [FollowUpLoading, "All Follow-ups", "/c/acme/follow-ups", "Opening the Follow-up…"],
  ])("%#: shows its way back, and no list's name for a title", async (Loading, back, href, label) => {
    await renderClientPage(
      <PageTopFrame on title="Call logs">
        <Loading />
      </PageTopFrame>,
      { "/v1/me": OWNER_ME },
    );
    expect(screen.getByRole("link", { name: back }).getAttribute("href")).toBe(href);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(label);
    expect(screen.getByRole("status").textContent).toBe(label);
  });
});
