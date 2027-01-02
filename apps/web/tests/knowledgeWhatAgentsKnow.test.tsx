import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { scriptsLine } from "@/app/c/[slug]/knowledge/AgentScripts";
import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { knowledgeTally, tallyParts } from "@/app/c/[slug]/knowledge/tally";
import type { Me } from "@/lib/api/client";
import type { KbUpload } from "@/lib/api/kb";

import { businessProfileFixture } from "./businessProfileFixture";
import { problem, renderClientPage, type Routes } from "./harness";
import { SCRIPT_COUNTS } from "./rows";

/**
 * THE PAGE SHOWS WHAT THE AGENTS KNOW, NOT ONLY WHAT WAS SENT (founder, 6 Nov 2026). A guide
 * that taught the agents a dozen things used to read as one row with a size; the hours,
 * addresses and team every agent is told were not on the page at all; and each agent's own
 * script had no pointer from it.
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "kb:write", "org:manage"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const GUIDE: KbUpload = {
  id: "u1",
  source_id: "s1",
  facts_count: 2,
  name: "Voice agent guide.md",
  source_kind: "txt",
  ingest_status: "processed",
  ingest_detail: null,
  review_state: "approved",
  is_live: true,
  version: 1,
  filename: "guide.md",
  byte_size: 21_000,
  source_url: null,
  text_provenance: "parsed",
  change_detected_at: null,
  read_state: null,
  read_detail: null,
  page_count: null,
  reaches_agents: true,
  call_instructions: [
    { section: "How the agent should speak", text: "Say who you are." },
    { section: null, text: "Ask whether now is a good time." },
  ],
};

async function renderKnowledge(over: Routes = {}) {
  return await renderClientPage(<KnowledgePage />, {
    "/v1/me": ME,
    "/v1/kb/notes": { notes: [] },
    "/v1/kb/uploads": [GUIDE],
    "/v1/kb/uploads/u1": GUIDE,
    "/v1/teach/questions": { items: [], open_count: 0 },
    ...SCRIPT_COUNTS,
    "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
    "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
    "/v1/kb/teach/open": { teaching: null },
    "/v1/business-profile": businessProfileFixture({
      services: [],
      faqs: [],
      staff: [{ name: "Ravi", role: "Support", pronunciation: null }],
    }),
    "/v1/agents": [],
    ...over,
  });
}

describe("how much the agents know", () => {
  it("claims no number while a source it adds up could not be read", async () => {
    await renderKnowledge({ "/v1/kb/uploads": problem(404) });
    expect(await screen.findByText("Your files and links did not load.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "How much your agents know" })).toBeNull();
    // Nor does it say that nothing waits.
    expect(screen.queryByText("No file or page waits for you.")).toBeNull();
  });

  it("adds up every source the agents use, and leads to each", async () => {
    await renderKnowledge();
    // Hours (one line), one address, one team member, and two things from the file.
    const whole = await screen.findByRole("region", { name: "How much your agents know" });
    expect(within(whole).getByText("5 things")).toBeTruthy();
    const where = within(whole).getByRole("list", { name: "Where it came from" });
    expect(within(where).getByRole("link", { name: "Business details 3" }).getAttribute("href")).toBe("#knows-business");
    expect(within(where).getByRole("link", { name: "Files 2" }).getAttribute("href")).toBe("#knows-files");
    // The same count, on the file's own card.
    expect(screen.getByText("File, 2 things learned")).toBeTruthy();
  });

  it("is always the sum of the parts it shows", () => {
    const link = { ...GUIDE, id: "u2", source_kind: "url", read_state: "ready", facts_count: 9 };
    const tally = knowledgeTally({ pinned: 3, facts: 9, profile: businessProfileFixture(), files: [GUIDE, { ...GUIDE, facts_count: 29 }], links: [link], notes: 2 });
    const parts = tallyParts(tally);
    expect(parts.map((part) => [part.label, part.count])).toEqual([
      ["Business details", 3],
      ["Your own words", 14],
      ["Files", 31],
      ["Web pages", 1],
    ]);
    expect(parts.reduce((sum, part) => sum + part.count, 0)).toBe(tally.total);
  });

  it("counts nothing from a file the agents do not use yet", () => {
    const waiting = { ...GUIDE, is_live: false, review_state: "pending_approval" };
    const tally = knowledgeTally({ pinned: 0, facts: 0, profile: undefined, files: [waiting], links: [], notes: 0 });
    expect(tally.total).toBe(0);
    expect(tally.files).toBe(0);
    expect(tallyParts(tally)).toEqual([]);
  });
});

describe("what the business details tell every agent", () => {
  it("answers the callers' questions with them, and leads to where each is changed", async () => {
    await renderKnowledge();
    const hours = await screen.findByRole("region", { name: "When are you open?" });
    // Once on its card, and once on a phone's row.
    expect(within(hours).getAllByText("9am to 6pm")).toHaveLength(2);
    expect(within(hours).getByText("Monday")).toBeTruthy();
    expect(within(hours).getByText("Other days are not told yet")).toBeTruthy();
    expect(within(hours).getByRole("link").getAttribute("href")).toBe("/c/acme/settings/business#answers-hours");
    expect(within(screen.getByRole("region", { name: "Where are you?" })).getAllByText("1 Test Road, Hyderabad").length).toBeGreaterThan(0);
    expect(within(screen.getByRole("region", { name: "Who works with you?" })).getAllByText("Ravi").length).toBeGreaterThan(0);
    // What was never told is called that, never left to look empty.
    expect(within(screen.getByRole("region", { name: "What do you offer?" })).getAllByText("Not told yet").length).toBeGreaterThan(0);
  });
});

describe("what one job knows alone", () => {
  it("counts the scripts and opens the two places they are written", async () => {
    await renderKnowledge({ "/v1/inbound-lines": { lines: [{ id: "l1" }] }, "/v1/campaigns": [{ id: "c1", archived_at: null }, { id: "c2", archived_at: "2026-11-01T00:00:00Z" }, { id: "c3", archived_at: null, plays_message: true }] });
    const card = await screen.findByRole("region", { name: "Scripts add to this" });
    expect(await within(card).findByText("1 inbound line and 1 campaign each have their own.")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Open Inbound" }).getAttribute("href")).toBe("/c/acme/inbound");
    expect(within(card).getByRole("link", { name: "Open Campaigns" }).getAttribute("href")).toBe("/c/acme/campaigns");
  });

  it("says no count it has not read, and none where there are none", () => {
    expect(scriptsLine(null, 3)).toBe("Each inbound line and campaign has its own.");
    expect(scriptsLine(0, 0)).toBe("An inbound line or a campaign brings its own.");
    expect(scriptsLine(0, 1)).toBe("1 campaign has its own.");
    expect(scriptsLine(0, 3)).toBe("3 campaigns each have their own.");
  });
});

describe("the owner's rules among the pinned facts", () => {
  it("labels a pinned Never line a rule and leaves a fact as it is (W3.17)", async () => {
    const fact = { question: null, pinned: true, origin: "quick_fact", created_at: "2026-11-28T10:00:00Z" };
    await renderKnowledge({
      "/v1/kb/knows": {
        facts: [
          { ...fact, id: "f1", text: "Never promise a time for a call back.", is_rule: true },
          { ...fact, id: "f2", text: "We open at 9am.", is_rule: false },
        ],
        facts_state: "live",
        items: [],
        pinned_not_yet_on: [],
      },
    });
    const pinned = await screen.findByRole("list", { name: "Pinned facts" });
    const rows = within(pinned).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Rule:")).toBeTruthy();
    expect(within(rows[1]!).queryByText("Rule:")).toBeNull();
  });
});

const PIP_OFF = {
  status: "withdrawn",
  can_accept: true,
  can_withdraw: false,
  accepted_at: null,
  withdrawn_at: null,
};

describe("what Pip being off leaves an agent unable to find", () => {
  it("says so in one line, with the button that changes it", async () => {
    await renderKnowledge({ "/v1/copilot/consent": PIP_OFF });
    expect(await screen.findByText(/agents also find answers by meaning/)).toBeTruthy();
    const turnOn = screen.getByRole("link", { name: "Turn on Pip" });
    expect(turnOn.getAttribute("href")).toMatch(/\/assistant$/);
  });

  it("leads to the terms, for an account that has not accepted them", async () => {
    const due = { ...PIP_OFF, status: "terms_due" };
    await renderKnowledge({ "/v1/copilot/consent": due });
    expect(await screen.findByText(/agents also find answers by meaning/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Read our terms" }).getAttribute("href")).toMatch(/\/agreements$/);
    expect(screen.queryByRole("link", { name: "Turn on Pip" })).toBeNull();
    cleanup();
    await renderKnowledge({ "/v1/copilot/consent": { ...due, can_accept: false } });
    expect(await screen.findByText(/starts once the account owner accepts our terms/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Read our terms" })).toBeNull();
  });

  it("names who can, for someone who cannot", async () => {
    await renderKnowledge({ "/v1/copilot/consent": { ...PIP_OFF, can_accept: false } });
    expect(await screen.findByText(/The account owner can turn it on/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Turn on Pip" })).toBeNull();
  });

  it("says so when whether Pip is on could not be read", async () => {
    await renderKnowledge({ "/v1/copilot/consent": problem(500) });
    expect(await screen.findByText(/We could not check whether Pip is on/)).toBeTruthy();
    expect(screen.queryByText(/agents also find answers by meaning/)).toBeNull();
  });

  it("says nothing once Pip is on", async () => {
    await renderKnowledge({ "/v1/copilot/consent": { ...PIP_OFF, status: "accepted" } });
    await screen.findByText("5 things");
    expect(screen.queryByText(/agents also find answers by meaning/)).toBeNull();
  });
});

describe("a removed price an owner's own script still says", () => {
  it("names each script with a button to open it, until it is dismissed", async () => {
    await renderKnowledge({
      "DELETE /v1/kb/uploads/u1": {
        still_in_scripts: [{ kind: "inbound_line", id: "line-1", name: "Front desk" }],
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Voice agent guide.md" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    expect(await screen.findByText(/One script still says/)).toBeTruthy();
    expect(screen.getByText("Front desk")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open script" }).getAttribute("href")).toMatch(
      /\/inbound\/line-1$/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByText("Front desk")).toBeNull());
  });
});
