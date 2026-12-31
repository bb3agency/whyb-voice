import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { cloneElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CallsPage from "@/app/c/[slug]/calls/page";
import type { CallSummary, Me } from "@/lib/api/client";
import { ClientRealmProvider } from "@/lib/api/session";
import * as launcher from "@/lib/copilot/launcher";
import { useCopilotSurfaceHolder, type SurfaceHolder } from "@/lib/copilot/registry";

import { dltRegistrationRoute } from "./campaignFixtures";
import { agentRow } from "./fixtures/sharedReads";
import { browserOffline, csv, noReply, problem, renderClientPage, stubDownloads } from "./harness";
import { PLAN_ID, planFixture } from "./planFixture";
import { openFilters, pageMenuItem } from "./listTools";

/**
 * The call log — the screen a client opens when they want to know what actually
 * happened, and the one that holds the most personal data per pixel.
 *
 * Ranked by what a wrong render costs:
 *
 * 1. A caller's number in a LINK TARGET. Since D-436 the number is printed in full —
 *    ringing back is the only action this screen leads to — but every row carries one,
 *    so an `href` that picked it up would be a hundred log entries at once. URLs reach
 *    access logs, referrers and browser history; that half of hard rule 6 is unmoved.
 * 2. An empty list that is actually a failed request. "No calls" and "we could not
 *    read your calls" are opposite facts — the first sends an owner to check their
 *    phone line, the second to check with us.
 * 3. A filter that cannot express what the system records. `calls.status` holds eight
 *    values; the chips used to offer four, so a client asking "which went to
 *    voicemail" had no way to ask.
 * 4. A status this build has never heard of rendering as a blank row. It fails VISIBLE
 *    — neutral medallion, and the status still printed, because an unknown status is
 *    exactly the one worth reading.
 */

const ME: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["calls:read"],
  impersonating: false,
  withheld_acts: [],
  organization: {
    id: "o1",
    name: "Sri Clinic",
    slug: "acme",
    status: "active",
  },
};

function call(over: Partial<CallSummary> = {}): CallSummary {
  return {
    id: "c1",
    agent_id: "a1",
    campaign: null,
    inbound_line: null,
    agent_name: "Reception",
    direction: "inbound",
    status: "completed",
    caller_e164: "+919876543210",
    started_at: "2026-08-13T04:30:00Z",
    duration_s: 92,
    outcome_tag: "call_back_booked",
    summary_state: "ready",
    test_call: false,
    cut_short: false,
    sentiment: "positive",
    summary: "Caller asked for a Tuesday slot.",
    lead_id: null,
    ...over,
  };
}

const page = <CallsPage params={Promise.resolve({ slug: "acme" })} />;

function routes(calls: unknown, over: Record<string, unknown> = {}) {
  return { "/v1/me": ME, "/v1/agents": [], "/v1/calls/views": { items: [] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] }, "/v1/calls?limit=100": calls, ...over };
}

describe("the call log", () => {
  it("renders the caller's number and keeps it out of every link target", async () => {
    const { container } = await renderClientPage(page, routes([call()]));

    // WAS `not.toContain("9876543210")`. D-436 reversed it: a call log nobody can ring
    // back from is a list of things that already happened and cannot be acted on.
    // Printed grouped for reading (`formatPhone`); the E.164 form stays the value.
    expect(await screen.findByText("+91 98765 43210")).toBeTruthy();
    expect(screen.getByRole("link", { name: "+91 98765 43210" }).getAttribute("href")).toBe("/c/acme/calls/c1");
    // The half that did NOT change: an id is fine in a URL, a phone number is not,
    // because URLs reach logs, referrers and the browser's history.
    for (const link of Array.from(container.querySelectorAll("a"))) {
      expect(link.getAttribute("href") ?? "").not.toMatch(/\d{10}/);
    }
  });

  it("tells a failed request apart from an empty one", async () => {
    const { container } = await renderClientPage(
      page,
      routes(problem(503, { title: "Service unavailable" })),
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    // The empty state must NOT also render: "no calls yet" under an error is the
    // sentence that sends a client to check their phone line instead of ringing us.
    expect(container.textContent).not.toContain("No calls yet");
    expect(container.textContent).not.toContain("No calls match these filters.");
  });

  it("says how many rows the filter matched, and only once it knows", async () => {
    const { container } = await renderClientPage(
      page,
      routes([call(), call({ id: "c2" })]),
    );
    // The instruction line that used to head the log ("Open a call to see …") is gone:
    // the rows are links and say so themselves. Wait on a row instead.
    await screen.findAllByText("+91 98765 43210");
    expect(container.textContent).toContain("2");
    expect(container.textContent).toContain("calls");
  });

  it("stops claiming a total once the page is full — 100 rows is our query, not their business", async () => {
    // A full page means the account may have any number of calls past it; "100 calls"
    // read forever on a busy account is the statement-about-our-query defect the leads
    // screen's docstring names (ux-audit CL1).
    const fullPage = Array.from({ length: 100 }, (_, i) =>
      call({ id: `c-${i}` }),
    );
    const { container } = await renderClientPage(page, routes(fullPage));
    await screen.findByText(/Showing the/);
    expect(container.textContent).toContain("Showing the");
    expect(container.textContent).toContain("most recent");
    expect(container.textContent).not.toContain("100 calls");
  });

  it("reaches yesterday — Show older calls appends the next offset page (CL2)", async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) =>
      call({ id: `c-${i}` }),
    );
    const { container } = await renderClientPage(
      page,
      routes(fullPage, {
        "/v1/calls?limit=100&offset=100": [
          call({ id: "c-oldest", lead_name: "The oldest caller" }),
        ],
      }),
    );
    await screen.findByText(/Showing the/);
    fireEvent.click(screen.getByRole("button", { name: "Show older calls" }));
    await screen.findByText("The oldest caller");
    // Appended, and the short second page ends the log: the count is now the total.
    expect(container.textContent).toContain("101");
    expect(
      screen.queryByRole("button", { name: "Show older calls" }),
    ).toBeNull();
  });

  it("shows the ways a call ends that are used daily with their counts, and the rest under More", async () => {
    await renderClientPage(
      page,
      routes([
        call(),
        call({ id: "c2", outcome_tag: "missed" }),
        call({ id: "c3", outcome_tag: "missed" }),
        call({ id: "c4", outcome_tag: "transferred" }),
      ]),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("radio").map((each) => each.textContent)).toEqual([
        "All4",
        "Needs you0",
        "Missed2",
        "Call-back booked1",
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "More ways a call ended" }));
    const menu = await screen.findByRole("menu", { name: "More ways a call ended" });
    expect(within(menu).getAllByRole("menuitem").map((each) => each.textContent)).toEqual([
      "Answered0",
      "Transferred1",
      "Hung up early0",
    ]);
  });

  it("gives a way of ending no count while there are older calls nobody has counted", async () => {
    await renderClientPage(page, routes(Array.from({ length: 100 }, (_, i) => call({ id: `c-${i}` }))));
    await screen.findByText(/Showing the/);
    expect(screen.getAllByRole("radio").map((each) => each.textContent)).toEqual(["All", "Needs you", "Missed", "Call-back booked"]);
  });

  it("keeps the days, which way, the order and the test-call switch behind the filter button", async () => {
    await renderClientPage(page, routes([call()]));
    await screen.findByText("+91 98765 43210");
    expect(screen.queryByRole("combobox", { name: "Which way" })).toBeNull();
    await openFilters();
    // When is a span of India-time days (the kit date-range picker), not a dropdown.
    expect(screen.getByRole("button", { name: "Dates" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Which way" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Order" })).toBeTruthy();
    expect(screen.getByLabelText("Saved view")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Include test calls" }) as HTMLInputElement).checked).toBe(true);
  });

  it("puts the calls in the order chosen, and says so until it is taken off", async () => {
    await renderClientPage(
      page,
      routes([call({ lead_name: "Short", duration_s: 10 }), call({ id: "c2", lead_name: "Long", duration_s: 300 })]),
    );
    const first = () => screen.getAllByRole("rowheader")[0].textContent;
    await screen.findByText("Short");
    expect(first()).toContain("Short");
    await openFilters();
    fireEvent.change(screen.getByRole("combobox", { name: "Order" }), { target: { value: "duration desc" } });
    expect(first()).toContain("Long");
    fireEvent.click(screen.getByRole("button", { name: /^Back to newest first/ }));
    expect(first()).toContain("Short");
  });

  it("offers Make a call to somebody who may place one, and to nobody else", async () => {
    const seen = await renderClientPage(page, routes([call()], { "/v1/me": { ...ME, permissions: ["calls:read", "leads:dispatch", "calls:place"] } }));
    const link = await screen.findByRole("link", { name: "Make a call" });
    expect(link.getAttribute("href")).toBe("/c/acme/make-a-call");
    seen.unmount();
    await renderClientPage(page, routes([call()]));
    await screen.findByText("+91 98765 43210");
    expect(screen.queryByRole("link", { name: "Make a call" })).toBeNull();
  });

  it("asks Pip to summarise the calls from the page's menu", async () => {
    await renderClientPage(page, routes([call()]));
    await screen.findByText("+91 98765 43210");
    const asked = vi.spyOn(launcher, "openAssistant");
    fireEvent.click(await pageMenuItem("Summarise my calls"));
    expect(asked).toHaveBeenCalledWith({ prompt: expect.stringContaining("Summarise my latest calls") });
    asked.mockRestore();
  });

  it("asks the server for the outcome the chip names", async () => {
    const { calls } = await renderClientPage(
      page,
      routes([call()], { "/v1/calls?outcome=missed&limit=100": [] }),
    );

    fireEvent.click(await screen.findByRole("radio", { name: /^Missed/ }));
    await screen.findByText("No calls match these filters.");

    // Server-side, not a client-side slice of a capped list — the difference decides
    // whether row 101 is findable at all.
    expect(calls.some((c) => c.path === "/v1/calls?outcome=missed&limit=100")).toBe(true);
  });

  it("leaves test calls out on the server when the switch is turned off", async () => {
    const { calls } = await renderClientPage(
      page,
      routes([call({ test_call: true })], { "/v1/calls?test_calls=false&limit=100": [] }),
    );
    expect(await screen.findByText("Test call")).toBeTruthy();
    await openFilters();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include test calls" }));
    await screen.findByText("No calls match these filters.");
    expect(calls.some((c) => c.path === "/v1/calls?test_calls=false&limit=100")).toBe(true);
  });

  it("asks the server for calls not yet handled and with no call-back waiting (D-893)", async () => {
    const { calls } = await renderClientPage(
      page,
      routes([call()], {
        "/v1/calls?follow_up=not_done&limit=100": [call()],
        "/v1/calls?follow_up=not_done&callback_open=false&limit=100": [],
      }),
    );
    await openFilters();
    fireEvent.change(await screen.findByRole("combobox", { name: "Marked done" }), {
      target: { value: "not_done" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Call-back" }), {
      target: { value: "false" },
    });
    await screen.findByText("No calls match these filters.");
    expect(
      calls.some((c) => c.path === "/v1/calls?follow_up=not_done&callback_open=false&limit=100"),
    ).toBe(true);
    // Each is a chip that takes it off, whether or not the filters are open; one press clears them all.
    expect(screen.getByRole("button", { name: "Remove the filter: Not marked done" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filters, 2 on" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await screen.findByText("+91 98765 43210");
    expect((screen.getByRole("combobox", { name: "Marked done" }) as HTMLSelectElement).value).toBe("");
  });

  it("renders a status it has never seen rather than dropping the row", async () => {
    const { container } = await renderClientPage(
      page,
      // No assertion: `CallSummaryOut.status` is an open `string` on the wire, so
      // `as CallSummary["status"]` asserted `string` to `string` and bought nothing but a
      // place for the compiler to stop looking.
      routes([call({ status: "abandoned" })]),
    );

    await screen.findByText("+91 98765 43210");
    // Fails visible: the row is there and the unfamiliar word is printed, because a
    // status this build does not know is the one a reader most needs to see.
    // Sentence case since REDESIGN-2, like the outcome tag beside it.
    expect(container.textContent).toContain("Abandoned");
  });

  /**
   * THE PAUSED QUERY — the state that is neither loading nor failed.
   *
   * TanStack does not start a fetch it believes cannot succeed: with the default
   * `networkMode: "online"` it parks the query (`fetchStatus: "paused"`), so
   * `isLoading` — which is `isPending && isFetching` — is FALSE, `error` is null and
   * `data` is undefined. A two-armed ladder therefore walks past both arms into its data
   * branch with nothing in it. `browserOffline()` flips the library's own switch rather
   * than mocking anything, so this is the branch a dropped connection actually produces.
   */
  it("does not report an empty call log over a read the browser never made", async () => {
    browserOffline();
    const { container } = await renderClientPage(page, routes([call()]));

    expect(container.textContent).not.toContain("No calls yet");
    expect(container.textContent).toContain("If it keeps happening, contact us.");
  });
});

describe("exporting the call log (REDESIGN-2)", () => {
  it("downloads the same filtered log, for an owner who may read raw calls", async () => {
    stubDownloads();
    const owner: Me = { ...ME, permissions: ["calls:read", "calls:read_raw", "recordings:play"] };
    const { calls } = await renderClientPage(page, {
      "/v1/me": owner,
      "/v1/agents": [],
      "/v1/calls/views": { items: [] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
      "/v1/calls?limit=100": [call()],
      "/v1/calls?direction=inbound&limit=100": [call()],
      "/v1/calls/export.csv?direction=inbound": csv("Started (India time),Direction\n"),
    });

    await openFilters();
    fireEvent.change(await screen.findByRole("combobox", { name: "Which way" }), {
      target: { value: "inbound" },
    });
    fireEvent.click(await pageMenuItem("Export CSV"));
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/v1/calls/export.csv?direction=inbound")).toBe(true),
    );
  });

  it("offers no export to someone the server would refuse", async () => {
    await renderClientPage(page, routes([call()]));
    await screen.findByText("+91 98765 43210");
    await pageMenuItem("Summarise my calls");
    expect(screen.queryByRole("menuitem", { name: "Export CSV" })).toBeNull();
  });
});

/**
 * WHAT ONE ROW SAYS (first-call review F-6): who (the lead's name, or the number), the
 * one-line headline written after the call and never the last thing said, how it ended
 * in words, how long and when. The warning tone is kept for the two things that ask the
 * owner to act: "Needs you" and a call back that is late.
 */
describe("a call row", () => {
  // The preview is for a pointer that can rest on a row; jsdom has none unless told.
  const original = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("hover: hover"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = original;
  });

  it("says of a played message whether they heard it all, in place of an outcome (D-1335)", async () => {
    await renderClientPage(
      page,
      routes([
        call({ id: "c1", lead_name: "Lakshmi", outcome_tag: null, summary: null, headline: null, played: { seconds: 24, heard_all: true, audio_url: null, bars: [] } }),
        call({ id: "c2", lead_name: "Ravi", outcome_tag: null, summary: null, headline: null, played: { seconds: 24, heard_all: false, audio_url: null, bars: [] } }),
      ], { "/v1/calls/c1": noReply(), "/v1/calls/c2": noReply() }),
    );
    const row = async (name: string) => (await screen.findByRole("link", { name })).closest("tr, li")!;
    expect((await row("Lakshmi")).textContent).toContain("Heard it all");
    expect((await row("Ravi")).textContent).toContain("Hung up early");
  });

  it("leads with the lead's name and the headline, never the last utterance", async () => {
    await renderClientPage(
      page,
      routes([
        call({
          lead_name: "Lakshmi",
          headline: "Asked for green chilli; wants a call back today",
          summary: "agent: ధన్యవాదాలు అండి, మళ్ళీ మాట్లాడతాము.",
        }),
      ], { "/v1/calls/c1": noReply() }),
    );
    const link = await screen.findByRole("link", { name: "Lakshmi" });
    // One line: the headline and the number are in the row's preview, and on the call's own page.
    fireEvent.focus(link);
    const preview = await screen.findByRole("dialog", { name: "Preview of the call with Lakshmi" });
    expect(preview.textContent).toContain("Asked for green chilli; wants a call back today");
    expect(preview.textContent).toContain("+91 98765 43210");
    expect(document.body.textContent).not.toContain("agent: ధన్యవాదాలు");
  });

  it("says the summary is on its way for a fresh call rather than printing nothing", async () => {
    await renderClientPage(
      page,
      routes([call({ summary: null, headline: null, summary_state: "pending", outcome_tag: null })], { "/v1/calls/c1": noReply() }),
    );
    fireEvent.focus(await screen.findByRole("link", { name: "+91 98765 43210" }));
    expect(await screen.findByText("Summary on its way")).toBeTruthy();
  });

  it("uses the warning tone only for Needs you and an overdue call back", async () => {
    await renderClientPage(
      page,
      routes([
        call({ id: "c1", outcome_tag: "needs_you" }),
        call({ id: "c2", outcome_tag: "answered" }),
        call({
          id: "c3",
          outcome_tag: "call_back_booked",
          callback: { id: "cb", due_at: "2020-01-01T00:00:00Z", status: "scheduled", booked_by: "in_call", time_from: null, next_try_at: "2020-01-01T00:00:00Z" },
        }),
      ]),
    );
    await screen.findAllByText("+91 98765 43210");
    const needs = screen.getAllByText("Needs you").find((el) => el.tagName === "SPAN")!;
    expect(needs.className).toContain("text-warn");
    const answered = screen.getAllByText("Answered").find((el) => el.tagName === "SPAN")!;
    expect(answered.closest(".text-warn")).toBeNull();
    const late = screen.getAllByText("Call-back overdue")[0];
    expect(late.className).toContain("text-warn");
    // The late call back is said beside its outcome, not instead of it.
    expect(screen.getAllByText("Call-back booked").some((el) => el.tagName === "SPAN")).toBe(true);
  });

  it("shows the outcome AND Needs you on one row, with the outcome's colour", async () => {
    const { container } = await renderClientPage(
      page,
      routes([
        call({
          id: "c1",
          outcome_tag: "needs_you",
          business_outcome: "site_visit",
          business_outcome_label: "Site visit agreed",
          business_outcome_lead_status: "interested",
        }),
      ]),
    );
    const outcome = (await screen.findAllByText("Site visit agreed"))[0];
    const row = outcome.closest("tr, li")!;
    expect(row.textContent).toContain("Needs you");
    expect(outcome.getAttribute("data-result")).toBe("interested");
    expect(container.querySelector('[data-result="other"]')).toBeNull();
  });

  it("does not repeat Needs you once a person has marked the call", async () => {
    await renderClientPage(
      page,
      routes([call({ id: "c1", outcome_tag: "needs_you", follow_up_state: "resolved" })]),
    );
    await screen.findAllByText("Marked done");
    expect(screen.queryAllByText("Needs you").filter((el) => el.tagName === "SPAN")).toHaveLength(0);
  });

  it("counts a call somebody marked as needing them among those that need you", async () => {
    await renderClientPage(
      page,
      routes([
        call({ id: "c1", outcome_tag: "answered", follow_up_state: "needs_you" }),
        call({ id: "c2", outcome_tag: "needs_you" }),
        call({ id: "c3", outcome_tag: "needs_you", follow_up_state: "resolved" }),
      ]),
    );
    expect(await screen.findByText(/2 need you/)).toBeTruthy();
  });
});

/**
 * ONE AGENT'S CALLS, BY LINK. The agent page links its Calls entry to
 * `/c/{slug}/calls?agent_id=<id>`; the log asks the server for that agent only and says so
 * with a chip that clears it.
 */
describe("the agent filter from a link", () => {
  it("asks the server for that agent's calls and names the agent in a removable chip", async () => {
    window.history.replaceState(null, "", "/c/acme/calls?agent_id=a1");
    try {
      const { calls } = await renderClientPage(
        page,
        routes([call()], { "/v1/calls?agent_id=a1&limit=100": [call()] }),
      );
      const chip = await screen.findByRole("button", { name: "Remove the filter: Agent: Reception" });
      expect(calls.some((c) => c.path === "/v1/calls?agent_id=a1&limit=100")).toBe(true);
      fireEvent.click(chip);
      await waitFor(() => expect(screen.queryByRole("button", { name: /Agent:/ })).toBeNull());
      expect(calls.some((c) => c.path === "/v1/calls?limit=100")).toBe(true);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("a filter link followed while the log is already open", () => {
  it("applies the new query rather than keeping the filters it opened with", async () => {
    // The header's live-calls link opens `?status=in_progress` from any page, this one too.
    window.history.replaceState(null, "", "/c/acme/calls");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      const { calls, rerender } = await renderClientPage(
        page,
        routes([call()], { "/v1/calls?agent_id=a1&limit=100": [call()] }),
        "acme",
        client,
      );
      await waitFor(() => expect(calls.some((c) => c.path === "/v1/calls?limit=100")).toBe(true));
      expect(screen.queryByRole("button", { name: /Remove the filter: Agent/ })).toBeNull();
      await act(async () => {
        window.history.replaceState(null, "", "/c/acme/calls?agent_id=a1");
        rerender(
          <QueryClientProvider client={client}>
            {/* A new element, so React renders the route again rather than reusing the old tree. */}
            <ClientRealmProvider slug="acme">{cloneElement(page)}</ClientRealmProvider>
          </QueryClientProvider>,
        );
      });
      expect(await screen.findByRole("button", { name: "Remove the filter: Agent: Reception" })).toBeTruthy();
      expect(calls.some((c) => c.path === "/v1/calls?agent_id=a1&limit=100")).toBe(true);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("saved views of the call log (D-893)", () => {
  const writer: Me = { ...ME, permissions: ["calls:read", "leads:write"] };
  const VIEW = {
    id: "cv1",
    name: "Incoming, not handled",
    filters: {
      status: null,
      agent_id: null,
      campaign_id: null,
      outcome: "needs_you",
      direction: "inbound",
      when: null,
      test_calls: false,
      follow_up: "not_done",
      callback_open: null,
    },
    created_at: "2026-10-27T00:00:00Z",
    updated_at: "2026-10-27T00:00:00Z",
  };

  it("puts back every filter a view holds and says what it shows", async () => {
    const { calls } = await renderClientPage(
      page,
      routes([call()], {
        "/v1/calls/views": { items: [VIEW] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
        "/v1/calls?outcome=needs_you&direction=inbound&test_calls=false&follow_up=not_done&limit=100": [
          call(),
        ],
      }),
    );
    fireEvent.change(await screen.findByLabelText("Saved view"), { target: { value: "cv1" } });

    expect(await screen.findByText(/Shows needs you, incoming, not marked done, no test calls\./)).toBeTruthy();
    await waitFor(() =>
      expect(calls.some((c) => c.path.startsWith("/v1/calls?") && c.path.includes("follow_up=not_done"))).toBe(
        true,
      ),
    );
  });

  it("puts the view down when its filters are cleared, so Update cannot save an emptied one", async () => {
    await renderClientPage(
      page,
      routes([call()], {
        "/v1/calls/views": { items: [VIEW] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
        "/v1/calls?outcome=needs_you&direction=inbound&test_calls=false&follow_up=not_done&limit=100": [call()],
      }),
    );
    const picker = (await screen.findByLabelText("Saved view")) as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: "cv1" } });
    await screen.findByText(/Shows needs you/);
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(picker.value).toBe(""));
    expect(screen.queryByText(/Shows needs you/)).toBeNull();
  });

  it("saves the log's filters under a name", async () => {
    const { calls } = await renderClientPage(page, {
      ...routes([call()], { "/v1/me": writer }),
      "/v1/calls?direction=inbound&limit=100": [call()],
      // The saved view becomes the chosen one, so its own filters are read next.
      "/v1/calls?outcome=needs_you&direction=inbound&test_calls=false&follow_up=not_done&limit=100": [call()],
      "POST /v1/calls/views": VIEW,
    });
    await openFilters();
    fireEvent.change(await screen.findByRole("combobox", { name: "Which way" }), {
      target: { value: "inbound" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Save this view/ }));
    fireEvent.change(await screen.findByLabelText("Name this view"), { target: { value: "Incoming" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const posted = await vi.waitFor(() => {
      const found = calls.find((c) => c.method === "POST" && c.path === "/v1/calls/views");
      if (!found) throw new Error("the view was never saved");
      return found;
    });
    expect(JSON.parse(posted.body ?? "{}")).toMatchObject({
      name: "Incoming",
      filters: { direction: "inbound", test_calls: true, when: null },
    });
  });
});

describe("a poll that fails after the log has arrived", () => {
  it("keeps the calls on screen under the notice rather than blanking the log", async () => {
    const table: Record<string, unknown> = routes([call()]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await renderClientPage(page, table, "acme", client);
    expect(await screen.findByText("+91 98765 43210")).toBeTruthy();

    table["/v1/calls?limit=100"] = problem(503, { title: "Service unavailable" });
    await act(async () => {
      await client.refetchQueries();
    });

    expect(await screen.findByRole("alert")).toBeTruthy();
    // The rows were true when read; a failed re-read says so above them, it does not hide them.
    expect(screen.getByText("+91 98765 43210")).toBeTruthy();
  });
});

describe("where each call came from (D-1006)", () => {
  const CAMPAIGN = { id: "cmp-1", name: "Diwali offer" };
  const LINE = { id: "line-1", name: "Front desk" };

  it("leads to each call's campaign or Inbound line from the row's menu", async () => {
    await renderClientPage(
      page,
      routes([
        call({ lead_name: "Ravi", campaign: CAMPAIGN }),
        call({ id: "c2", lead_name: "Lakshmi", inbound_line: LINE }),
        call({ id: "c3", lead_name: "Priya" }),
      ]),
    );
    const open = async (name: string) => {
      fireEvent.click(await screen.findByRole("button", { name: `More actions for ${name}` }));
      return screen.findByRole("menu", { name: `Actions for ${name}` });
    };
    const campaign = within(await open("Ravi")).getByRole("menuitem", { name: "Open the campaign" });
    expect(campaign.getAttribute("href")).toBe("/c/acme/campaigns/cmp-1");
    expect(campaign.textContent).toContain("Diwali offer");
    fireEvent.keyDown(campaign, { key: "Escape" });
    const line = within(await open("Lakshmi")).getByRole("menuitem", { name: "Open the Inbound line" });
    expect(line.getAttribute("href")).toBe("/c/acme/inbound/line-1");
    expect(line.textContent).toContain("Front desk");
    fireEvent.keyDown(line, { key: "Escape" });
    // A call on neither has no such entry.
    expect(within(await open("Priya")).queryByRole("menuitem", { name: /^Open the/ })).toBeNull();
  });

  it("opens on one line's calls from its page and names the line in a removable chip", async () => {
    window.history.replaceState(null, "", "/c/acme/calls?inbound_line_id=line-1");
    try {
      const { calls } = await renderClientPage(
        page,
        routes([call()], {
          "/v1/inbound-lines": { lines: [LINE] },
          "/v1/calls?inbound_line_id=line-1&limit=100": [call({ inbound_line: LINE })],
        }),
      );
      const chip = await screen.findByRole("button", { name: "Remove the filter: Inbound line: Front desk" });
      expect(calls.some((c) => c.path === "/v1/calls?inbound_line_id=line-1&limit=100")).toBe(true);
      fireEvent.click(chip);
      await waitFor(() => expect(calls.some((c) => c.path === "/v1/calls?limit=100")).toBe(true));
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("filters by a campaign or a line from the From control", async () => {
    const { calls } = await renderClientPage(
      page,
      routes([call()], {
        "/v1/campaigns": [{ ...CAMPAIGN, archived_at: null }],
        "/v1/inbound-lines": { lines: [LINE] },
        "/v1/calls?campaign_id=cmp-1&limit=100": [call({ campaign: CAMPAIGN })],
        "/v1/calls?inbound_line_id=line-1&limit=100": [call({ inbound_line: LINE })],
      }),
    );
    await openFilters();
    const from = (await screen.findByLabelText("From a campaign or an Inbound line")) as HTMLSelectElement;
    await waitFor(() => expect(within(from).getByRole("option", { name: "Diwali offer" })).toBeTruthy());
    fireEvent.change(from, { target: { value: "campaign:cmp-1" } });
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/calls?campaign_id=cmp-1&limit=100")).toBe(true));
    fireEvent.change(from, { target: { value: "line:line-1" } });
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/calls?inbound_line_id=line-1&limit=100")).toBe(true));
    expect(screen.getByRole("button", { name: "Remove the filter: Inbound line: Front desk" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove the filter: Campaign/ })).toBeNull();
  });
});

describe("Pip filling the call log's filters", () => {
  const seen: { holder: SurfaceHolder | null } = { holder: null };
  function SurfaceProbe() {
    seen.holder = useCopilotSurfaceHolder();
    return null;
  }

  it("keeps the date and the From control apart, so each reaches its own filter", async () => {
    const LINE = { id: "line-1", name: "Front desk" };
    const { calls } = await renderClientPage(
      <>
        {page}
        <SurfaceProbe />
      </>,
      routes([call()], {
        "/v1/inbound-lines": { lines: [LINE] },
        "/v1/calls?inbound_line_id=line-1&since=2026-11-01T00%3A00%3A00%2B05%3A30&until=2026-11-02T00%3A00%3A00%2B05%3A30&limit=100":
          [call({ inbound_line: LINE })],
      }),
    );
    await screen.findAllByText("+91 98765 43210");
    await waitFor(() => expect(seen.holder?.read().fields.some((f) => f.label.startsWith("From (campaign"))).toBe(true));
    const ids = seen.holder!.read().fields.map((field) => field.id);
    expect(new Set(ids).size).toBe(ids.length);
    const source = seen.holder!.read().fields.find((f) => f.label.startsWith("From (campaign"))!;
    await act(async () => {
      seen.holder?.read().apply([
        { field_id: "calls-from", value: "2026-11-01" },
        { field_id: source.id, value: "line:line-1" },
      ]);
    });
    await waitFor(() =>
      expect(calls.some((c) => c.path.includes("inbound_line_id=line-1") && c.path.includes("since="))).toBe(true),
    );
  });
});

describe("an agent chosen by a link", () => {
  it("is named on its chip when none of its calls is on screen", async () => {
    window.history.replaceState(null, "", "/?agent_id=agent-out");
    await renderClientPage(page, {
      ...routes([]),
      "/v1/agents": [agentRow({ id: "agent-out", name: "Asha" })],
      "/v1/calls?agent_id=agent-out&limit=100": [],
    });
    try {
      expect(await screen.findByRole("button", { name: "Remove the filter: Agent: Asha" })).toBeTruthy();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("calling the unanswered again from one campaign's calls", () => {
  it("is not offered over a list with no calls in it", async () => {
    await renderClientPage(page, routes([call()], {
      "/v1/me": { ...ME, permissions: ["calls:read", "leads:read", "leads:dispatch", "calls:place"] },
      "/v1/agents": [agentRow({ id: "agent-out", direction: "outbound" })],
      "/v1/calls?outcome=missed&limit=100": [],
    }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Missed/ }));
    expect(await screen.findByText("No calls match these filters.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Call again" })).toBeNull();
  });

  it("is not offered when the list is narrowed to fewer than the unanswered", async () => {
    window.history.replaceState(null, "", "/?status=busy");
    await renderClientPage(page, {
      "/v1/me": { ...ME, permissions: ["calls:read", "leads:read", "leads:dispatch", "calls:place"] },
      "/v1/agents": [agentRow({ id: "agent-out", direction: "outbound" })],
      "/v1/calls/views": { items: [] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
      "/v1/calls?status=busy&limit=100": [call()],
      "/v1/calls?status=busy&outcome=missed&limit=100": [call({ outcome_tag: "missed" })],
    });
    try {
      fireEvent.click(await screen.findByRole("radio", { name: /^Missed/ }));
      expect(await screen.findByRole("button", { name: /Remove the filter: Only busy/ })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Call again" })).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("opens on one result of one campaign where a link names both, and on no result it does not know", async () => {
    const answers = {
      "/v1/me": { ...ME, permissions: ["calls:read", "leads:read"] },
      "/v1/agents": [], "/v1/calls/views": { items: [] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
      "/v1/campaigns/cmp-1": { status: "running", plays_message: false },
      "/v1/calls?campaign_id=cmp-1&outcome=needs_you&limit=100": [call({ outcome_tag: "needs_you" })],
      "/v1/calls?campaign_id=cmp-1&limit=100": [call()],
    };
    window.history.replaceState(null, "", "/?campaign_id=cmp-1&outcome=needs_you");
    const { calls, unmount } = await renderClientPage(page, answers);
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/calls?campaign_id=cmp-1&outcome=needs_you&limit=100")).toBe(true));
    unmount();
    window.history.replaceState(null, "", "/?campaign_id=cmp-1&outcome=anything");
    const other = await renderClientPage(page, answers);
    await waitFor(() => expect(other.calls.some((c) => c.path === "/v1/calls?campaign_id=cmp-1&limit=100")).toBe(true));
    expect(other.calls.some((c) => c.path.includes("outcome="))).toBe(false);
  });

  it("offers no agent's plan for a campaign that plays a message", async () => {
    window.history.replaceState(null, "", "/?campaign_id=cmp-1");
    await renderClientPage(page, {
      "/v1/me": { ...ME, permissions: ["calls:read", "leads:read", "leads:dispatch", "calls:place"] },
      "/v1/agents": [agentRow({ id: "agent-out", direction: "outbound" })],
      "/v1/calls/views": { items: [] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
      "/v1/campaigns/cmp-1": { status: "paused", plays_message: true },
      "/v1/calls?campaign_id=cmp-1&limit=100": [call()],
      "/v1/calls?campaign_id=cmp-1&outcome=missed&limit=100": [call({ outcome_tag: "missed" })],
    });
    fireEvent.click(await screen.findByRole("radio", { name: /^Missed/ }));
    expect(await screen.findByText("It plays a message. To play it again, call each one back.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Call again" })).toBeNull();
  });

  it("plans over that campaign's people, not every unanswered person on the account", async () => {
    window.history.replaceState(null, "", "/?campaign_id=cmp-1");
    const { calls } = await renderClientPage(page, {
      "/v1/me": { ...ME, permissions: ["calls:read", "leads:read", "leads:dispatch", "calls:place"] },
      "/v1/agents": [agentRow({ id: "agent-out", direction: "outbound" })],
      "/v1/calls/views": { items: [] }, "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] },
      "/v1/campaigns/cmp-1": { status: "paused", plays_message: false },
      "/v1/calls?campaign_id=cmp-1&limit=100": [call()],
      "/v1/calls?campaign_id=cmp-1&outcome=missed&limit=100": [call({ outcome_tag: "missed" })],
      "/v1/calls?campaign_id=cmp-1&outcome=missed&follow_up=not_done&limit=100": [call({ outcome_tag: "missed" })],
      ...dltRegistrationRoute(),
      "POST /v1/copilot/plans": planFixture({ tool: "calls_place_bulk" }),
      [`/v1/copilot/plans/${PLAN_ID}`]: planFixture({ tool: "calls_place_bulk" }),
    });

    fireEvent.click(await screen.findByRole("radio", { name: /^Missed/ }));
    await openFilters();
    fireEvent.change(screen.getByRole("combobox", { name: "Marked done" }), { target: { value: "not_done" } });
    fireEvent.click(await screen.findByRole("button", { name: "Call again" }));
    const dialog = await screen.findByRole("dialog", { name: "Call again" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Show me the plan" }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/copilot/plans")).toBe(true));
    const posted = calls.find((c) => c.method === "POST" && c.path === "/v1/copilot/plans");
    const body = JSON.parse(posted?.body ?? "{}") as { args: { lens: Record<string, unknown> } };
    expect(body.args.lens).toMatchObject({ last_outcome: "missed", campaign_id: "cmp-1", follow_up: "not_done" });
  });
});
