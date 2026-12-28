import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";

import { ClientFind } from "@/app/c/[slug]/ClientFind";
import LeadDetailPage from "@/app/c/[slug]/leads/[leadId]/page";
import LeadsPage from "@/app/c/[slug]/leads/page";
import type { Me } from "@/lib/api/client";
import type { Lead, LeadList, LeadTimelineEvent } from "@/lib/api/leads";
import { leadStagesKeys } from "@/lib/api/leadStages";

import { PLATFORM_LEAD_STAGES, lensOf, problem, renderClientPage, stillLoading, type ApiCall } from "./harness";
import { LEAD_FIELDS_CORE_ONLY } from "./fixtures/sharedReads";
import { pageMenuItem } from "./listTools";

/**
 * W7.1 the desk, W7.2 team notes, W7.4 Find.
 *
 * The desk is one read per stage under the table's own lens, and a move is the table's own
 * PATCH. A note is a POST body and comes back on the history with Edit for its writer. Find
 * sends its term in a POST body, never in a URL, and shows a number by its last four digits.
 */

const ME: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["leads:read", "leads:write", "calls:read"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Traders", slug: "acme", status: "active" },
};

function lead(over: Partial<Lead> = {}): Lead {
  return {
    id: "lead-a",
    name: "Ramesh Kumar",
    phone_e164: "+919876543210",
    status: "new",
    source: "inbound_call",
    status_set_by: "system",
    data: { need: "Two tonnes of cement" },
    schema_version: 1,
    call_count: 1,
    is_repeat_caller: false,
    last_call_id: null,
    created_at: "2026-11-20T06:00:00Z",
    updated_at: "2026-11-21T04:30:00Z",
    assigned_to: null,
    assigned_to_name: null,
    ...over,
  };
}

function list(items: Lead[], total = items.length): LeadList {
  return {
    items,
    columns: [{ key: "name", label: "Name", kind: "fixed", type: "text" }],
    available_columns: [
      { key: "name", label: "Name", kind: "fixed", type: "text" },
      { key: "need", label: "Looking for", kind: "extraction", type: "text" },
    ],
    dropped_column_keys: [],
    total,
    limit: 20,
    offset: 0,
    status_counts_matching_search: { new: total, contacted: 0, interested: 0, hot: 0, won: 0, lost: 0 },
    semantic_truncated: false,
  };
}

function leadsRoutes() {
  return {
    "/v1/me": ME,
    "/v1/agents": [],
    "/v1/members": [{ id: "u1", name: "Priya Nair", role: "owner" }],
    "POST /v1/leads/search": (call: ApiCall) =>
      ["new", undefined].includes(lensOf(call).status as string | undefined) ? list([lead()], 31) : list([]),
    "PATCH /v1/leads/lead-a": lead({ status: "contacted" }),
    "/v1/leads/facets": { facets: [], omitted_field_count: 0 },
    "/v1/leads/views": { items: [] },
    "/v1/lead-fields": LEAD_FIELDS_CORE_ONLY,
  };
}

describe("the desk", () => {
  // The browser remembers the view last chosen.
  beforeEach(() => window.localStorage.removeItem("whyb:leads-view:acme"));

  it("reads each stage, shows the card's want, and moves a card through the table's own write", async () => {
    const { calls } = await renderClientPage(<LeadsPage />, leadsRoutes());
    fireEvent.click(await pageMenuItem("Show as a desk"));

    const column = await screen.findByRole("region", { name: /by stage/ });
    await within(column).findByText("Ramesh Kumar");
    expect(column.textContent).toContain("Two tonnes of cement");
    expect(column.textContent).toContain("See all 31 in the table");

    const asked = calls.filter((c) => c.path === "/v1/leads/search").map((c) => lensOf(c).status);
    for (const stage of ["new", "contacted", "interested", "hot", "won", "lost"]) expect(asked).toContain(stage);

    fireEvent.change(screen.getByRole("combobox", { name: "Move Ramesh Kumar to another stage" }), {
      target: { value: "contacted" },
    });
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH" && c.path === "/v1/leads/lead-a")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(JSON.parse(patch.body ?? "{}")).toEqual({ status: "contacted" });
  });

  it("counts and exports every stage it shows, whatever stage the table was on", async () => {
    await renderClientPage(<LeadsPage />, { ...leadsRoutes(), "/v1/me": { ...ME, permissions: [...ME.permissions, "calls:read_raw", "recordings:play"] } });
    fireEvent.click(await screen.findByRole("radio", { name: /^Contacted/ }));
    await waitFor(async () => expect((await pageMenuItem(/Export CSV/)).textContent).toContain("0 people"));
    fireEvent.click(await pageMenuItem("Show as a desk"));
    await screen.findByRole("region", { name: /by stage/ });
    await waitFor(async () => expect((await pageMenuItem(/Export CSV/)).textContent).toContain("31 people"));
    // And back again, from the desk itself.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(await screen.findByRole("radio", { name: "List" }));
    expect(await screen.findByRole("radio", { name: /^Contacted/ })).toBeTruthy();
  });

  it("opens the table for somebody sent to tick people, though the desk was last used", async () => {
    window.localStorage.setItem("whyb:leads-view:acme", "desk");
    window.history.replaceState(null, "", "?follow_up=fu-1");
    await renderClientPage(<LeadsPage />, { ...leadsRoutes(), "/v1/follow-ups": { items: [] } });
    expect(await screen.findByRole("checkbox", { name: "Select Ramesh Kumar" })).toBeTruthy();
    expect(screen.getByText(/^Tick the people/)).toBeTruthy();
  });
});

function noteEvent(over: Partial<LeadTimelineEvent> = {}): LeadTimelineEvent {
  return {
    id: "ev-n",
    type: "note",
    occurred_at: "2026-11-21T04:30:00Z",
    actor_kind: "member",
    actor_name: "Priya Nair",
    title: "Note",
    detail: null,
    call_id: null,
    moments: [],
    note: { id: "note-1", body: "Prefers a call after 6 pm.", version: 1, author_user_id: "u1", edited_at: null },
    ...over,
  };
}

function detailRoutes(over: Record<string, unknown> = {}) {
  return {
    "/v1/me": ME,
    "/v1/agents": [],
    "/v1/members": [{ id: "u1", name: "Priya Nair", role: "owner" }],
    "/v1/leads/lead-a": lead(),
    "/v1/leads/lead-a/timeline?limit=50": { items: [noteEvent()], total: 1, limit: 50, offset: 0 },
    "/v1/leads/lead-a/captured": { fields: [] },
    "/v1/compliance/call-consent/leads/lead-a": { status: "none", captured_at: null, expires_at: null, do_not_call: false, permission_needed: false },
    "POST /v1/leads/lead-a/notes": {
      id: "note-2",
      lead_id: "lead-a",
      call_id: null,
      author_user_id: "u1",
      author_name: "Priya Nair",
      body: "Sent the price list.",
      version: 1,
      created_at: "2026-11-21T05:00:00Z",
      edited_at: null,
    },
    "PATCH /v1/leads/lead-a/notes/note-1": {
      id: "note-1",
      lead_id: "lead-a",
      call_id: null,
      author_user_id: "u1",
      author_name: "Priya Nair",
      body: "Prefers a call after 7 pm.",
      version: 2,
      created_at: "2026-11-21T04:30:00Z",
      edited_at: "2026-11-21T06:00:00Z",
    },
    ...over,
  };
}

const detailPage = () => <LeadDetailPage params={Promise.resolve({ slug: "acme", leadId: "lead-a" })} />;

describe("team notes on a lead", () => {
  it("shows a note's words on the history and adds one in a request body", async () => {
    const { calls } = await renderClientPage(detailPage(), detailRoutes());
    await screen.findByText("Prefers a call after 6 pm.");

    fireEvent.change(screen.getByRole("textbox", { name: "A note for your team" }), {
      target: { value: "  Sent the price list.  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/leads/lead-a/notes")).toBe(true));
    const post = calls.find((c) => c.method === "POST" && c.path === "/v1/leads/lead-a/notes")!;
    expect(JSON.parse(post.body ?? "{}")).toEqual({ body: "Sent the price list." });
  });

  it("lets the writer edit with the version they read", async () => {
    const { calls } = await renderClientPage(detailPage(), detailRoutes());
    await screen.findByText("Prefers a call after 6 pm.");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Change this note" }), {
      target: { value: "Prefers a call after 7 pm." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(JSON.parse(patch.body ?? "{}")).toEqual({ body: "Prefers a call after 7 pm.", expected_version: 1 });
  });

  it("shows a colleague's newer words before anything is written over them", async () => {
    // The first save is refused, the history is read again, and the page now holds version 2.
    let theirs = false;
    const { calls } = await renderClientPage(
      detailPage(),
      detailRoutes({
        "/v1/leads/lead-a/timeline?limit=50": () => ({
          items: [
            theirs
              ? noteEvent({ note: { id: "note-1", body: "Rang him, he bought.", version: 2, author_user_id: "u1", edited_at: "2026-11-21T06:00:00Z" } })
              : noteEvent(),
          ],
          total: 1,
          limit: 50,
          offset: 0,
        }),
        "PATCH /v1/leads/lead-a/notes/note-1": () => {
          theirs = true;
          return problem(409, { code: "note_changed", detail: "Someone changed this note while you were editing it." });
        },
      }),
    );
    await screen.findByText("Prefers a call after 6 pm.");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByRole("textbox", { name: "Change this note" });
    fireEvent.change(box, { target: { value: "Prefers a call after 7 pm." } });
    fireEvent.submit(box);

    expect(await screen.findByText("Rang him, he bought.")).toBeTruthy();
    fireEvent.submit(box);
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Replace it with mine" }));
    fireEvent.submit(box);
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    const sent = calls.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.body ?? "{}").expected_version);
    expect(sent).toEqual([1, 2]);
  });

  it("offers no Edit on a colleague's note to a member who is not the owner", async () => {
    await renderClientPage(
      detailPage(),
      detailRoutes({
        "/v1/me": { ...ME, role: "staff" },
        "/v1/leads/lead-a/timeline?limit=50": {
          items: [noteEvent({ note: { id: "note-1", body: "Theirs.", version: 1, author_user_id: "u9", edited_at: null } })],
          total: 1,
          limit: 50,
          offset: 0,
        },
      }),
    );
    await screen.findByText("Theirs.");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("Find", () => {
  const FOUND = {
    people: [{ lead_id: "lead-a", name: "శ్రీనివాస్", phone_last4: "7345", status: "hot" }],
    calls: [],
    screens: [{ route: "/c/{slug}/billing", name: "Billing", group: "Account" }],
    calls_shown: true,
  };

  it("sends the term in a body, shows the last four digits, and offers Pip last", async () => {
    const { calls } = await renderClientPage(<ClientFind slug="acme" />, {
      "/v1/me": ME,
      "/v1/agents": [],
      "/v1/campaigns": [],
      "/v1/inbound-lines": { lines: [] },
      "POST /v1/find": FOUND,
    });
    fireEvent.click(screen.getByRole("button", { name: "Find a person, call or screen" }));
    const box = await screen.findByRole("combobox", { name: "Find a person, call or screen" });
    fireEvent.change(box, { target: { value: "7345" } });

    const dialog = screen.getByRole("dialog");
    await within(dialog).findByText("శ్రీనివాస్");
    expect(dialog.textContent).toContain("ends 7345");
    expect(dialog.textContent).toContain("Ask Pip: 7345");

    const find = calls.find((c) => c.path === "/v1/find")!;
    expect(find.method).toBe("POST");
    expect(JSON.parse(find.body ?? "{}")).toEqual({ q: "7345" });
    expect(calls.every((c) => !c.url.includes("7345"))).toBe(true);
  });

  it("does not offer the people of the words before while the new words are searched", async () => {
    await renderClientPage(<ClientFind slug="acme" />, {
      "/v1/me": ME,
      "/v1/agents": [],
      "/v1/campaigns": [],
      "/v1/inbound-lines": { lines: [] },
      "POST /v1/find": (call: ApiCall) => (JSON.parse(call.body ?? "{}").q === "7345" ? FOUND : stillLoading()),
    });
    fireEvent.click(screen.getByRole("button", { name: "Find a person, call or screen" }));
    const box = await screen.findByRole("combobox", { name: "Find a person, call or screen" });
    fireEvent.change(box, { target: { value: "7345" } });
    await screen.findByText("శ్రీనివాస్");

    fireEvent.change(box, { target: { value: "8812" } });
    await waitFor(() => expect(screen.queryByText("శ్రీనివాస్")).toBeNull());
    await screen.findByText("Searching…");
    // Nor does Enter fall through to the one row that is there, Pip's.
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("draws Pip's row first on a phone, and still opens the person on Enter", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width: 639.98px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      await renderClientPage(<ClientFind slug="acme" />, {
        "/v1/me": ME,
        "/v1/agents": [],
        "/v1/campaigns": [],
        "/v1/inbound-lines": { lines: [] },
        "POST /v1/find": FOUND,
      });
      fireEvent.click(screen.getByRole("button", { name: "Find a person, call or screen" }));
      fireEvent.change(await screen.findByRole("combobox", { name: "Find a person, call or screen" }), {
        target: { value: "7345" },
      });
      await screen.findByText("శ్రీనివాస్");
      const [first, second] = screen.getAllByRole("option");
      expect(first.textContent).toBe("Ask Pip: 7345");
      expect(first.getAttribute("aria-selected")).toBe("false");
      expect(second.textContent).toContain("శ్రీనివాస్");
      expect(second.getAttribute("aria-selected")).toBe("true");
    } finally {
      window.matchMedia = real;
    }
  });

  it("names a person's stage by the business's own name once the names arrive", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(
      <ClientFind slug="acme" />,
      {
        "/v1/me": ME,
        "/v1/agents": [],
        "/v1/campaigns": [],
        "/v1/inbound-lines": { lines: [] },
        "/v1/lead-stages": PLATFORM_LEAD_STAGES,
        "POST /v1/find": FOUND,
      },
      "acme",
      client,
    );
    fireEvent.click(screen.getByRole("button", { name: "Find a person, call or screen" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "Find a person, call or screen" }), {
      target: { value: "7345" },
    });
    const dialog = screen.getByRole("dialog");
    await within(dialog).findByText("శ్రీనివాస్");
    await waitFor(() => expect(dialog.textContent).toContain("ends 7345 · Goal reached"));

    // The owner names the stage (another tab, or the stages read landing late).
    act(() => {
      client.setQueryData(leadStagesKeys.client("acme"), {
        stages: PLATFORM_LEAD_STAGES.stages.map((stage) =>
          stage.key === "hot" ? { ...stage, label: "Site visit booked", named: true } : stage,
        ),
      });
    });
    await waitFor(() => expect(dialog.textContent).toContain("ends 7345 · Site visit booked"));
  });
});
