/**
 * ONE CAMPAIGN'S OR LINE'S INTEGRATIONS (D-1178): on or off here, changed for this one alone and
 * put back in one press, and its results in a spreadsheet of its own.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FoldGroup } from "@/app/c/[slug]/campaigns/FoldSection";
import { JobIntegrations } from "@/app/c/[slug]/campaigns/JobIntegrations";
import type { JobAction, JobIntegrations as Page, ResultDestination } from "@/lib/api/jobIntegrations";

import { chooseIn } from "./campaignFixtures";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage, stillLoading } from "./harness";

type RouteTable = Parameters<typeof renderClientPage>[1];

const JOB = "/v1/job-integrations/campaign/camp-1";
const SHEETS = "/v1/integrations/endpoints/sheets";
const account = (id: string, kind: string, label: string) => ({
  id,
  kind,
  label,
  last_four: "e.in",
  non_secret: null,
  version: 1,
  created_at: "2026-09-01T04:00:00Z",
  updated_at: "2026-09-01T04:00:00Z",
});
const CREDS = [
  account("cred-g", "google_calendar", "shop@example.in"),
  account("cred-s", "google_sheets", "shop@example.in"),
];

const half = (operation: "check" | "book", over: Partial<JobAction> = {}): JobAction => ({
  tool_id: `tool-${operation}`,
  kind: "calendar",
  provider: "google",
  name: operation === "check" ? "find_free_times" : "book_the_time",
  description: "Only offer and book times between 9 am and 6 pm India time on Mon to Sat.",
  trigger: "during_call",
  pre_call_message: null,
  credential_id: "cred-g",
  params: [],
  config: {
    operation,
    calendar_id: "primary",
    duration_min: 30,
    start_param: "start",
    opens: "09:00",
    closes: "18:00",
    open_days: [1, 2, 3, 4, 5, 6],
  },
  enabled: true,
  allowed: true,
  changed_here: [],
  stopped: null,
  ...over,
});

const ORDER: JobAction = {
  ...half("check"),
  tool_id: "tool-order",
  kind: "custom_api",
  provider: null,
  name: "look_up_an_order",
  credential_id: null,
  config: { method: "GET", url: "https://api.shop.in/orders" },
};

const ALL_CALLS: ResultDestination = {
  id: "end-1",
  kind: "google_sheets",
  url: "1SharedSharedSharedShared",
  worksheet: "Calls",
  name: "All calls",
  credential_id: "cred-s",
  events: ["call.completed"],
  enabled: true,
  every_call: true,
  shared: true,
};

const page = (over: Partial<Page> = {}): Page => ({
  agent_id: "agent-1",
  agent_name: "Varsha",
  actions: [half("check"), half("book")],
  results: [ALL_CALLS],
  columns: [
    { field: "fields.name", heading: "Name" },
    { field: "fields.village", heading: "Village" },
    { field: "summary", heading: "Summary" },
    { field: "call_id", heading: "Call ID" },
  ],
  ...over,
});

/** What the server holds: a write's answer is what the next read gives. */
const holds = (first: Page) => {
  let now = first;
  return { read: () => now, write: (next: Page) => () => (now = next) };
};

const render = (over: RouteTable = {}) =>
  renderClientPage(<JobIntegrations kind="campaign" jobId="camp-1" jobName="Diwali offer" />, {
    "/v1/me": OWNER_ME,
    "/v1/integrations/credentials": CREDS,
    "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
    [JOB]: page(),
    ...over,
  });

const sent = (calls: { method: string; path: string; body?: string | null }[]) =>
  calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, JSON.parse(c.body || "null")]);

describe("the closed row", () => {
  it("names what is on as its rows do, never by the name the agent calls it by", async () => {
    const { container } = await renderClientPage(
      <FoldGroup rows>
        <JobIntegrations kind="campaign" jobId="camp-1" jobName="Diwali offer" />
      </FoldGroup>,
      { "/v1/me": OWNER_ME, "/v1/integrations/credentials": CREDS, "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true }, [JOB]: page({ actions: [half("check"), half("book"), ORDER] }) },
    );
    expect(await screen.findByText("Take bookings, Look up an order")).toBeTruthy();
    expect(container.textContent).not.toMatch(/find_free_times|book_the_time/);
  });
});

describe("during the call", () => {
  it("moves only the pressed switch while it saves, and leaves the others free", async () => {
    await render({
      [JOB]: page({ actions: [half("check"), half("book"), ORDER] }),
      [`PUT ${JOB}/actions/tool-order/enabled`]: stillLoading(),
    });
    const pressed = (await screen.findByRole("switch", { name: "Look up an order" })) as HTMLInputElement;
    await waitFor(() => expect(pressed.disabled).toBe(false));
    fireEvent.click(pressed);
    await waitFor(() => expect(pressed.checked).toBe(false));
    expect(within(pressed.closest("li") as HTMLElement).getByText("Saving…")).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Take bookings" }) as HTMLInputElement).disabled).toBe(false);
  });

  it("puts a refused switch back and says why in its own row", async () => {
    await render({
      [JOB]: page({ actions: [half("check"), half("book"), ORDER] }),
      [`PUT ${JOB}/actions/tool-order/enabled`]: problem(409, { title: "Not now", detail: "It is in use on a call." }),
    });
    const pressed = (await screen.findByRole("switch", { name: "Look up an order" })) as HTMLInputElement;
    await waitFor(() => expect(pressed.disabled).toBe(false));
    fireEvent.click(pressed);
    const said = await screen.findByText("It is in use on a call.");
    expect(said.closest("li")).toBe(pressed.closest("li"));
    expect(pressed.checked).toBe(true);
  });

  it("starts on the shared settings, and switches booking's two halves together", async () => {
    const off = page({ actions: [half("check", { enabled: false }), half("book", { enabled: false })] });
    const { calls } = await render({
      [`PUT ${JOB}/actions/tool-check/enabled`]: off,
      [`PUT ${JOB}/actions/tool-book/enabled`]: off,
    });
    const toggle = (await screen.findByRole("switch", { name: "Take bookings" })) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(screen.getByText(/^Shared settings/)).toBeTruthy();
    await waitFor(() => expect(toggle.disabled).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(sent(calls)).toEqual([
        ["PUT", `${JOB}/actions/tool-check/enabled`, { enabled: false }],
        ["PUT", `${JOB}/actions/tool-book/enabled`, { enabled: false }],
      ]),
    );
  });

  it("saves a change for this campaign only, then says what differs", async () => {
    const changed = page({
      actions: [
        half("check", { changed_here: ["config.duration_min", "description"] }),
        half("book", { changed_here: ["config.duration_min", "description"] }),
      ],
    });
    const held = holds(page());
    const { calls } = await render({
      [JOB]: held.read,
      [`PUT ${JOB}/actions/tool-check`]: held.write(changed),
      [`PUT ${JOB}/actions/tool-book`]: held.write(changed),
    });
    await chooseIn("More actions for Take bookings", "Customise Take bookings");
    const drawer = await screen.findByRole("dialog", { name: "Take bookings, for Diwali offer" });
    fireEvent.change(within(drawer).getByLabelText("Length of each booking"), { target: { value: "60" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save for this campaign only" }));
    expect(await screen.findByText(/^Changed here: length/)).toBeTruthy();
    expect(sent(calls).map(([method, path, body]) => [method, path, body.config.duration_min])).toEqual([
      ["PUT", `${JOB}/actions/tool-check`, 60],
      ["PUT", `${JOB}/actions/tool-book`, 60],
    ]);
  });

  it("puts only what was changed back to the shared settings", async () => {
    const held = holds(page({ actions: [half("check"), half("book", { changed_here: ["config.hours"] })] }));
    const { calls } = await render({
      [JOB]: held.read,
      [`POST ${JOB}/actions/tool-book/use-shared`]: held.write(page()),
    });
    await waitFor(() => expect((screen.getByRole("switch", { name: "Take bookings" }) as HTMLInputElement).disabled).toBe(false));
    await chooseIn("More actions for Take bookings", "Use the shared settings for Take bookings");
    // Its own settings go with the press, so it asks first.
    const ask = await screen.findByRole("dialog", { name: "Use the shared settings for Take bookings?" });
    expect(sent(calls)).toEqual([]);
    fireEvent.click(within(ask).getByRole("button", { name: "Use the shared settings" }));
    expect(await screen.findByText(/^Shared settings/)).toBeTruthy();
    expect(sent(calls).map(([, path]) => path)).toEqual([`${JOB}/actions/tool-book/use-shared`]);
  });

  it("names what the agent may not use, with the way to change that, and no switch for it", async () => {
    await render({ [JOB]: page({ actions: [half("check"), half("book"), { ...ORDER, allowed: false, enabled: false }] }) });
    expect(await screen.findByText(/Switched off for Varsha: Look up an order\./)).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Look up an order" })).toBeNull();
    expect(screen.getByRole("link", { name: "Change what Varsha may use" }).getAttribute("href")).toContain(
      "/agents/agent-1?section=actions",
    );
  });

  it("does not call one that is switched off here broken", async () => {
    await render({
      [JOB]: page({ actions: [half("check", { enabled: false, credential_id: null }), half("book", { enabled: false, credential_id: null })] }),
    });
    await screen.findByRole("switch", { name: "Take bookings" });
    expect(screen.queryByText("Not connected")).toBeNull();
  });
});

describe("after the call", () => {
  it("says a place switched off here is not used, and always links to where places are kept", async () => {
    await render({ [JOB]: page({ results: [{ ...ALL_CALLS, enabled: false }] }) });
    expect(await screen.findByText("Not used for this campaign")).toBeTruthy();
    expect(screen.queryByText("All campaigns and lines")).toBeNull();
    expect(screen.getByRole("link", { name: "Change these on Integrations" }).getAttribute("href")).toContain(
      "/integrations#send-results",
    );
  });

  it("makes this campaign its own spreadsheet and stops the shared one for it", async () => {
    const { calls } = await render({
      "POST /v1/integrations/google-sheets/cred-s/spreadsheets": { spreadsheet_id: "1New", url: "u", worksheet: "Calls" },
      [`POST ${SHEETS}`]: {},
    });
    fireEvent.click(await screen.findByRole("button", { name: "Give this campaign its own spreadsheet" }));
    const drawer = await screen.findByRole("dialog", { name: "A spreadsheet for Diwali offer" });
    expect((within(drawer).getByLabelText("Name of the new spreadsheet") as HTMLInputElement).value).toBe("Diwali offer");
    expect((within(drawer).getByRole("checkbox", { name: "Call ID" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(drawer).getByRole("checkbox", { name: "Village" }));
    expect((within(drawer).getByRole("checkbox", { name: /Stop sending this campaign.s calls to All calls/ }) as HTMLInputElement).checked).toBe(true);
    // The one connected account is taken by itself.
    await waitFor(() => expect(within(drawer).queryByText("Connect Google Sheets first.")).toBeNull());
    fireEvent.click(within(drawer).getByRole("button", { name: "Make the spreadsheet" }));
    await waitFor(() => expect(calls.some((c) => c.path === SHEETS)).toBe(true));
    expect(sent(calls)).toEqual([
      ["POST", "/v1/integrations/google-sheets/cred-s/spreadsheets", { title: "Diwali offer", worksheet: "Calls" }],
      [
        "POST",
        SHEETS,
        {
          spreadsheet: "1New",
          credential_id: "cred-s",
          worksheet: "Calls",
          name: "Diwali offer",
          events: ["call.completed"],
          columns: [
            { field: "fields.name", heading: "Name" },
            { field: "summary", heading: "Summary" },
          ],
          every_call: false,
          for_job: { kind: "campaign", id: "camp-1", instead_of: "end-1" },
        },
      ],
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the file it made when the last step fails, so trying again makes no second one", async () => {
    const { calls } = await render({
      "POST /v1/integrations/google-sheets/cred-s/spreadsheets": { spreadsheet_id: "1New", url: "u", worksheet: "Calls" },
      [`POST ${SHEETS}`]: problem(503, { title: "Try again", detail: "We could not save it just now.", retryable: true }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Give this campaign its own spreadsheet" }));
    fireEvent.click(await screen.findByRole("button", { name: "Make the spreadsheet" }));
    await screen.findByText("We could not save it just now.");
    fireEvent.click(await screen.findByRole("button", { name: "Use this spreadsheet" }));
    await waitFor(() => expect(calls.filter((c) => c.path === SHEETS)).toHaveLength(2));
    expect(calls.filter((c) => c.path.endsWith("/spreadsheets"))).toHaveLength(1);
  });

  it("stops one place for this campaign alone", async () => {
    const held = holds(page());
    const { calls } = await render({
      [JOB]: held.read,
      [`PUT ${JOB}/results/end-1`]: held.write(page({ results: [{ ...ALL_CALLS, enabled: false }] })),
    });
    const toggle = (await screen.findByRole("switch", { name: "All calls, Calls tab" })) as HTMLInputElement;
    await waitFor(() => expect(toggle.disabled).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() => expect(sent(calls)).toEqual([["PUT", `${JOB}/results/end-1`, { enabled: false }]]));
    await waitFor(() => expect((screen.getByRole("switch", { name: "All calls, Calls tab" }) as HTMLInputElement).checked).toBe(false));
  });

  it("says a sheet whose Google account was disconnected is written by nothing", async () => {
    await render({ [JOB]: page({ results: [{ ...ALL_CALLS, credential_id: null }] }) });
    expect(await screen.findByText("Not connected")).toBeTruthy();
  });

  it("says in its own words what stopped working", async () => {
    await render({ [JOB]: page({ actions: [{ ...ORDER, enabled: true, stopped: "WhatsApp stopped working" }] }) });
    expect(await screen.findByText("WhatsApp stopped working")).toBeTruthy();
  });

  it("offers no spreadsheet where the deployment cannot write to one", async () => {
    await render({
      [JOB]: page({ results: [] }),
      "/v1/integrations/events": { events: ["call.completed"], sheets_delivery_available: false },
    });
    expect(await screen.findByRole("link", { name: "Choose where on Integrations" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /its own spreadsheet/ })).toBeNull();
  });
});
