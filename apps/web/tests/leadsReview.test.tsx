import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import LeadsPage from "@/app/c/[slug]/leads/page";
import type { Me } from "@/lib/api/client";
import type { Lead, LeadList } from "@/lib/api/leads";
import { calledTimes, leadNextStep, sourceLabel, stageSetBy } from "@/lib/leadLabels";

import { renderClientPage } from "./harness";
import { LEAD_FIELDS_CORE_ONLY } from "./fixtures/sharedReads";
import { openFilters, showTheTable } from "./listTools";

/**
 * THE LEADS PAGE AS A WORK QUEUE (first-call review F-7): one toolbar, the stage chips and
 * a closed "More filters"; five columns to start — who, what they want, what is next, the
 * last call and the stage; plain words for the source; "Called 3 times" rather than a
 * "repeat" badge; whether the stage was set by a person or after a call; and on a phone a
 * two-line list rather than a table that scrolls sideways.
 */

const ME: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["leads:read", "leads:write"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Raghava Organics", slug: "acme", status: "active" },
};

const USUAL_COLUMNS: LeadList["columns"] = [
  { key: "name", label: "Name", kind: "fixed", type: "text" },
  { key: "need", label: "What they want", kind: "extraction", type: "text" },
  { key: "next_step", label: "Next step", kind: "fixed", type: "text" },
  { key: "last_call", label: "Last call", kind: "fixed", type: "text" },
  { key: "status", label: "Status", kind: "fixed", type: "enum" },
];

function lead(over: Partial<Lead> = {}): Lead {
  return {
    id: "lead-a",
    name: null,
    phone_e164: "+919876543210",
    status: "interested",
    source: "test_call",
    status_set_by: "system",
    data: { need: "Two kilos of green chilli" },
    schema_version: 1,
    call_count: 3,
    is_repeat_caller: true,
    last_call_id: "call-1",
    last_call_headline: "Asked for green chilli; wants a call back",
    last_call_outcome: "call_back_booked",
    next_callback_at: "2026-10-10T12:33:00Z",
    next_step: "Call back with today's price.",
    created_at: "2026-10-10T06:00:00Z",
    updated_at: "2026-10-10T12:30:00Z",
    assigned_to: null,
    assigned_to_name: null,
    ...over,
  };
}

function leadList(items: Lead[]): LeadList {
  return {
    items,
    columns: USUAL_COLUMNS,
    available_columns: [...USUAL_COLUMNS, { key: "quantity", label: "Quantity", kind: "extraction", type: "text" }],
    dropped_column_keys: [],
    total: items.length,
    limit: 100,
    offset: 0,
    status_counts_matching_search: { new: 0, contacted: 0, interested: 1, hot: 0, won: 0, lost: 0 },
    semantic_truncated: false,
  };
}

function routes(items: Lead[]) {
  return {
    "/v1/me": ME,
    "/v1/agents": [],
    "/v1/members": [],
    "POST /v1/leads/search": leadList(items),
    "/v1/leads/facets": { facets: [], omitted_field_count: 0 },
    "/v1/leads/views": { items: [] },
    "/v1/lead-fields": LEAD_FIELDS_CORE_ONLY,
    // Read once people are being chosen, for "Run a Follow-up".
    "/v1/follow-ups": { items: [] },
  };
}

/** Answer the width queries as a screen this wide would. */
function atWidth(px: number) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) =>
    ({
      matches:
        query.includes("prefers-reduced-motion") || px <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? -1),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe("the words for a lead", () => {
  it("names every source in plain words, and an unknown one as it came", () => {
    expect(
      ["inbound_call", "outbound_call", "test_call", "campaign", "webhook", "manual"].map(sourceLabel),
    ).toEqual(["Incoming call", "Outgoing call", "Test call", "Campaign", "Website form", "Added by your team"]);
    expect(sourceLabel("whatsapp_chat")).toBe("Whatsapp chat");
  });

  it("says how often a lead called instead of a repeat badge, and says nothing for one call", () => {
    expect(calledTimes(3)).toBe("Called 3 times");
    expect(calledTimes(1)).toBeNull();
  });

  it("tells a stage a person chose from one the rules set after a call", () => {
    expect(stageSetBy("person")).toBe("Set by your team");
    expect(stageSetBy("system")).toBe("Set after a call");
    // Nobody has rung a lead that came from a form and is still New.
    expect(stageSetBy("system", "new")).toBeNull();
  });

  it("puts the soonest call back before the suggested next step", () => {
    expect(leadNextStep(lead())).toMatch(/^Call back /);
    expect(leadNextStep(lead({ next_callback_at: null }))).toBe("Call back with today's price.");
    expect(leadNextStep(lead({ next_callback_at: null, next_step: null }))).toBeNull();
  });
});

describe("the leads table", () => {
  it("asks for the usual five columns and the business's own key for what they want", async () => {
    const { calls } = await renderClientPage(<LeadsPage />, routes([lead()]));
    await screen.findAllByRole("columnheader");
    const search = calls.find((c) => c.path === "/v1/leads/search");
    expect(JSON.parse(search?.body ?? "{}").columns).toBe("name,need,next_step,last_call,status");
    // A line each, whose column names are for a screen reader.
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Name", "Stage", "Last call", "When", "More"]);
    await showTheTable();
    const headers = (await screen.findAllByRole("columnheader")).map((h) => h.textContent);
    expect(headers).toEqual(["", "Name", "What they want", "Next step", "Last call", "Stage", "More"]);
  });

  it("reads a row: the number for a nameless lead, called N times, the last call linked, who set the stage", async () => {
    await renderClientPage(<LeadsPage />, routes([lead()]));
    await showTheTable();
    const row = (await screen.findByRole("link", { name: "+91 98765 43210" })).closest("tr")!;
    const cells = within(row);
    expect(cells.getByText("Called 3 times")).toBeTruthy();
    expect(cells.getByText("Two kilos of green chilli")).toBeTruthy();
    expect(cells.getByText(/^Call back /)).toBeTruthy();
    const last = cells.getByRole("link", { name: "Asked for green chilli; wants a call back" });
    expect(last.getAttribute("href")).toContain("/calls/call-1");
    expect(cells.getByTitle("Set after a call")).toBeTruthy();
    expect(row.textContent).not.toContain("repeat");
    expect(row.textContent).not.toContain("No name");
  });

  it("reads a line: who, the stage and who set it, the last call linked, and when", async () => {
    await renderClientPage(<LeadsPage />, routes([lead()]));
    const row = (await screen.findByRole("link", { name: "+91 98765 43210" })).closest("tr")!;
    const cells = within(row);
    const last = cells.getByRole("link", { name: "Asked for green chilli; wants a call back" });
    expect(last.getAttribute("href")).toContain("/calls/call-1");
    expect(cells.getByTitle("Set after a call")).toBeTruthy();
    expect(cells.getByRole("combobox")).toBeTruthy();
    expect(row.querySelector("time")).not.toBeNull();
  });

  it("puts the lines in the order chosen among the filters, and says so until it is taken off", async () => {
    await renderClientPage(<LeadsPage />, routes([lead({ id: "lead-r", name: "Ravi" }), lead({ id: "lead-l", name: "Lakshmi" })]));
    const names = () => screen.getAllByRole("rowheader").map((cell) => cell.textContent);
    await screen.findByText("Ravi");
    expect(names()[0]).toContain("Ravi");
    await openFilters();
    fireEvent.change(screen.getByRole("combobox", { name: "Order" }), { target: { value: "name asc" } });
    expect(names()[0]).toContain("Lakshmi");
    fireEvent.click(screen.getByRole("button", { name: /^Back to the usual order/ }));
    expect(names()[0]).toContain("Ravi");
  });

  it("keeps everything used now and then behind one closed 'Filters' button", async () => {
    const { container } = await renderClientPage(<LeadsPage />, routes([lead()]));
    const button = await screen.findByRole("button", { name: "Filters" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("group", { name: "More filters" })).toBeNull();
    const region = container.querySelector(`#${CSS.escape(button.getAttribute("aria-controls")!)}`)!;
    expect(region.hasAttribute("hidden")).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(region.hasAttribute("hidden")).toBe(false);
    const group = screen.getByRole("group", { name: "More filters" });
    expect(within(group).getByRole("button", { name: "Assigned to me" })).toBeTruthy();
  });

  it("offers a way to bring leads in, and nothing to filter, while nobody is here yet", async () => {
    await renderClientPage(<LeadsPage />, routes([]));
    const add = await screen.findByRole("link", { name: "Set up Sources and hours" });
    expect(add.getAttribute("href")).toContain("/lead-sources");
    expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Filter by stage" })).toBeNull();
  });
});

describe("the leads list by width", () => {
  it("is a table on a laptop, with the Name column pinned while the rest scrolls sideways", async () => {
    restore = atWidth(1280);
    const { container } = await renderClientPage(<LeadsPage />, routes([lead({ name: "Lakshmi" })]));
    await showTheTable();
    const name = await screen.findByRole("link", { name: "Lakshmi" });
    expect(container.querySelector("table")).not.toBeNull();
    expect(name.closest("th")?.className).toContain("sticky");
    // The scroller is the table's own named region, not the page.
    expect(name.closest("[role=region]")?.getAttribute("aria-label")).toBe("Leads");
  });

  it("is a list on a phone, and choosing people offers the same changes as the table", async () => {
    restore = atWidth(375);
    const { container } = await renderClientPage(<LeadsPage />, routes([lead({ name: "Lakshmi" }), lead({ id: "lead-b", name: "Ravi" })]));
    fireEvent.click(await screen.findByRole("button", { name: "Choose leads" }));
    expect(container.querySelector("table")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Lakshmi" }));
    expect(await screen.findByRole("button", { name: "Change stage" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("checkbox", { name: "Select Lakshmi" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change stage" })).toBeNull();
  });
});
