/**
 * FREE TIMES KEPT IN THE OWNER'S GOOGLE SHEET (D-1427): the one booking form over a sheet, what it
 * saves, and how such a booking reads wherever integrations are listed.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  accountFix,
  columnsProblem,
  readSheetBooking,
  sheetBookingTools,
  toolLogo,
  type SheetBooking,
} from "@/app/c/[slug]/agents/actions/jobs";
import { asIntegrations, changedWords, integrationLine, integrationSummary } from "@/app/c/[slug]/agents/actions/rows";
import { SharedSetups } from "@/app/c/[slug]/integrations/SharedSetups";
import type { ActionSetup, SheetTimes } from "@/lib/api/actions";
import { useClientSession } from "@/lib/api/session";

import { unusedSetup } from "./fixtures/actions";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

const FILE = "1AbcdefGhijklmnopQrstuvwxyz0123456789";
const SHEETS = `/v1/integrations/google-sheets/cred-s/spreadsheets/${FILE}`;
const asking = (name: string) => `${SHEETS}/times?worksheet=Site+visits&day_heading=Date&time_heading=Time&name_heading=${name}&phone_heading=Mobile`;
const BOOKING: SheetBooking = {
  credentialId: "cred-s",
  spreadsheetId: FILE,
  spreadsheetName: "Villa visit times",
  worksheet: "Site visits",
  columns: { day: "Date", time: "Time", name: "Visitor", phone: "Mobile" },
};
const bodies = sheetBookingTools(BOOKING, { check: "find_free_times", book: "book_the_time" });
const kept = (half: "check" | "book"): ActionSetup => {
  const { name, description, config, credential_id = null, params = [] } = bodies[half];
  return { ...unusedSetup, id: `setup-${half}`, kind: "calendar", provider: "sheet", name, description, config, credential_id, params: [...params] };
};
const stored = [kept("check"), kept("book")];

const TIMES: SheetTimes = {
  headings: ["Date", "Time", "Villa", "Visitor", "Mobile", "Remarks"],
  columns: { ...BOOKING.columns },
  free: 5,
  days: [
    { day: "2027-01-03", times: [{ at: "10:00", free: false }, { at: "15:00", free: true }, { at: "15:00", free: true }] },
    { day: "2027-01-04", times: [{ at: "10:00", free: true }] },
    { day: "2027-01-05", times: [{ at: "10:00", free: true }] },
    { day: "2027-01-07", times: [{ at: "16:30", free: true }] },
  ],
  unread: [
    { row: 14, holds: "evening" },
    { row: 15, holds: "" },
  ],
  unread_rows: 2,
  made: false,
};

function Shared() {
  return <SharedSetups session={useClientSession()} canWrite />;
}

async function open(times: unknown, over: Record<string, unknown> = {}) {
  const page = await renderClientPage(<Shared />, {
    "/v1/me": OWNER_ME,
    "/v1/integrations/credentials": [
      { id: "cred-s", kind: "google_sheets", label: "visits@example.in", last_four: "1234", version: 1, non_secret: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" },
    ],
    "/v1/agents": [],
    "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
    "/v1/action-setups": stored,
    [`${SHEETS}/tabs`]: { tabs: ["Site visits", "Leads"] },
    [asking("Visitor")]: times,
    ...over,
  } as Parameters<typeof renderClientPage>[1]);
  fireEvent.click(await screen.findByRole("button", { name: /^Open/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Change" }));
  return page;
}

describe("a booking kept in a sheet, in words", () => {
  it("is one integration with the sheet's own name, logo and account", () => {
    expect(asIntegrations(stored)).toHaveLength(1);
    expect(integrationSummary(stored, [])).toBe("Villa visit times · Site visits");
    expect(toolLogo(stored[0]!)).toBe("google_sheets");
    expect(integrationLine(stored, { bookingJobLine: "Checks your calendar." })).not.toContain("calendar");
    expect(readSheetBooking(stored[1])).toEqual(BOOKING);
    const gone = { ...stored[0]!, credential_id: null };
    expect(accountFix(gone, [])).toEqual({ label: "Connect", signInTo: "google_sheets" });
  });

  it("carries no English line for the agent to speak, and asks for a name and nothing more", () => {
    expect([bodies.check.pre_call_message, bodies.book.pre_call_message]).toEqual([null, null]);
    expect(bodies.book.params?.map((p) => p.name)).toEqual(["start", "name"]);
    expect(bodies.book.config).toMatchObject({ summary_param: "name", name_header: "Visitor", phone_header: "Mobile" });
  });

  it("says what a campaign changed", () => {
    expect(changedWords(["config.worksheet", "config.day_header"], "calendar")).toBe("sheet and columns");
    expect(changedWords(["provider", "credential_id", "config.hours"], "calendar")).toBe("where the free times are kept");
  });

  it("wants four columns, and the name and the number each in one of their own", () => {
    expect(columnsProblem(BOOKING.columns)).toBeNull();
    expect(columnsProblem({ ...BOOKING.columns, phone: "" })).toBe("Choose all four columns.");
    expect(columnsProblem({ ...BOOKING.columns, name: "Date" })).toContain("their own column");
    // A day and a time may share one.
    expect(columnsProblem({ ...BOOKING.columns, time: "Date" })).toBeNull();
  });
});

describe("the form over a sheet", () => {
  it("shows what is free, what is taken and what could not be read", async () => {
    await open(TIMES);
    expect(await screen.findByText("Free now: 5 times")).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Google Sheet/ }) as HTMLInputElement).checked).toBe(true);
    const sunday = screen.getByText(/^Sun 3 Jan/).closest("li")!;
    expect(within(sunday).getAllByText("3:00 PM")).toHaveLength(2);
    expect(within(sunday).getByText("10:00 AM").textContent).toContain("taken");
    expect(screen.queryByText(/^Thu 7 Jan/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 more day" }));
    expect(screen.getByText(/^Thu 7 Jan/)).toBeTruthy();
    expect(screen.getByText("2 rows could not be read")).toBeTruthy();
    expect(screen.getByText(/Row 14: “evening”\. Write a day and a time, like 5 Jan and 4:30 PM\./)).toBeTruthy();
    expect(screen.getByText("Row 15.")).toBeTruthy();
  });

  it("reads again with the column the owner picks, and saves it in both halves", async () => {
    const { calls } = await open(TIMES, {
      [asking("Remarks")]: { ...TIMES, columns: { ...TIMES.columns, name: "Remarks" }, free: 2 },
      "PUT /v1/action-setups/setup-check": { ...stored[0], changed_agents: 0, kept: [], switched_off: [] },
      "PUT /v1/action-setups/setup-book": { ...stored[1], changed_agents: 0, kept: [], switched_off: [] },
    });
    await screen.findByText("Free now: 5 times");
    fireEvent.change(screen.getByLabelText("Caller's name"), { target: { value: "Remarks" } });
    expect(await screen.findByText("Free now: 2 times")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    for (const call of calls.filter((c) => c.method === "PUT")) {
      const sent = JSON.parse(call.body ?? "{}");
      expect(sent).toMatchObject({ kind: "calendar", provider: "sheet", credential_id: "cred-s" });
      expect(sent.config).toMatchObject({ spreadsheet_id: FILE, worksheet: "Site visits", name_header: "Remarks" });
    }
  });

  it("says what a tab with no headings needs, and does not save it", async () => {
    await open({ ...TIMES, headings: [], columns: { day: null, time: null, name: null, phone: null }, days: [], unread: [], unread_rows: 0, free: 0 });
    expect(await screen.findByText("The first row has no headings")).toBeTruthy();
    expect(screen.queryByLabelText("Caller's name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose all four columns.")).toBeTruthy();
  });

  it("asks a sheet we made for its hours, and keeps them with it", async () => {
    const { calls } = await open(
      { ...TIMES, made: true },
      {
        "PUT /v1/action-setups/setup-check": { ...stored[0], changed_agents: 0, kept: [], switched_off: [] },
        "PUT /v1/action-setups/setup-book": { ...stored[1], changed_agents: 0, kept: [], switched_off: [] },
      },
    );
    fireEvent.change(await screen.findByLabelText("Bookings from"), { target: { value: "11" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    const sent = JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}");
    expect(sent.config.hours.mon.opens).toBe("11:00");
    expect(sent.config.duration_min).toBe(60);
  });

  it("offers to read again when Google did not answer", async () => {
    await open(problem(503, { title: "Google Sheets did not answer", detail: "Try again in a minute.", retryable: true }));
    expect(await screen.findByText("Try again in a minute.")).toBeTruthy();
  });
});

describe("a new sheet", () => {
  const MAKE = "POST /v1/integrations/google-sheets/cred-s/times-sheets";
  const routes = (over: Record<string, unknown>) =>
    ({
      "/v1/me": OWNER_ME,
      "/v1/integrations/credentials": [
        { id: "cred-s", kind: "google_sheets", label: "visits@example.in", last_four: "1234", version: 1, non_secret: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" },
      ],
      "/v1/agents": [],
      "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
      "/v1/action-setups": [],
      "/v1/business-profile": { hours: [{ day: "mon", opens: "10:00", closes: "19:00", closed: false }] },
      [MAKE]: { spreadsheet_id: FILE, url: "https://x", worksheet: "Times", columns: { day: "Day", time: "Time", name: "Name", phone: "Phone" } },
      [`${SHEETS}/times?worksheet=Times&day_heading=Day&time_heading=Time&name_heading=Name&phone_heading=Phone`]: { ...TIMES, made: true },
      ...over,
    }) as Parameters<typeof renderClientPage>[1];

  async function chooseNew() {
    fireEvent.click(await screen.findByRole("button", { name: "Add an integration" }));
    fireEvent.click(await screen.findByRole("button", { name: /Take bookings/ }));
    fireEvent.click(await screen.findByRole("radio", { name: /Google Sheet/ }));
    fireEvent.click(await screen.findByRole("radio", { name: /Make a new one/ }));
    await waitFor(() => expect(screen.getByLabelText("Bookings from")).toHaveProperty("value", "10"));
  }

  it("is made on Save at the business's hours, and booked into", async () => {
    const { calls } = await renderClientPage(<Shared />, routes({ "POST /v1/action-setups": stored[0] }));
    await chooseNew();
    fireEvent.change(screen.getByLabelText("Name of the new spreadsheet"), { target: { value: " Visit times " } });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(3));
    const [made, check, book] = calls.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body ?? "{}"));
    const hours = { mon: { opens: "10:00", closes: "19:00" } };
    expect(made).toEqual({ title: "Visit times", hours, duration_min: 60 });
    for (const half of [check, book]) {
      expect(half.config).toMatchObject({ spreadsheet_id: FILE, worksheet: "Times", name_header: "Name", hours, duration_min: 60 });
    }
  });

  it("is made once, however often the save after it fails", async () => {
    const { calls } = await renderClientPage(
      <Shared />,
      routes({ "POST /v1/action-setups": problem(503, { title: "Try again", detail: "We could not save it just now.", retryable: true }) }),
    );
    await chooseNew();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("We could not save it just now.")).toBeTruthy();
    await screen.findByText("Free now: 5 times");
    fireEvent.click(screen.getByRole("button", { name: /Save|Try again/ }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.path === "/v1/action-setups").length).toBeGreaterThan(1));
    expect(calls.filter((c) => c.path.endsWith("/times-sheets"))).toHaveLength(1);
  });
});
