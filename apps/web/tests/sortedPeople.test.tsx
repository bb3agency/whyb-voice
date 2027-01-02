import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import { AfterTheCalls, PeopleOfGroup } from "@/app/c/[slug]/campaigns/SortedPeople";
import type { MyPerson, SortedPerson } from "@/lib/api/sortedPeople";

import { FIXTURE_CAMPAIGN_ID as CAMPAIGN, sortedFixture } from "./campaignFixtures";
import { problem, renderClientPage, type ApiCall, type Routes } from "./harness";

/** A campaign's people after its calls, and what is done with them (D-1413). */

const BASE = `/v1/campaigns/${CAMPAIGN}`;
const TEAM = [
  { id: "u1", name: "Meera Rao", doing: 0, you: true },
  { id: "u2", name: "Priya Nair", doing: 12, you: false },
  { id: "u3", name: "Kiran Teja", doing: 0, you: false },
];
const RESULTS = [
  { key: "booked", label: "Booked", does: "done" as const },
  { key: "call_later", label: "Call another day", does: "again" as const },
  { key: "not_coming", label: "Not coming", does: "stop" as const },
];
const person = (over: Partial<SortedPerson> = {}): SortedPerson => ({
  id: "p1",
  lead_id: "l1",
  name: "Lakshmi Devi",
  phone_e164: "+919000010021",
  why: "Wants to ask her son first",
  reason: "family",
  moved: false,
  tries: 1,
  call_on: null,
  with_id: null,
  with_name: null,
  result: null,
  result_id: null,
  call_id: "call-1",
  called_at: "2026-12-30T05:00:00Z",
  said: [{ words: "I have to ask my son first.", at_ms: 42_000 }],
  to_call: true,
  ...over,
});
const REASONS = [
  { key: "family", label: "Must ask family", count: 3, to_call: 2 },
  { key: "not_clear", label: "Not clear", count: 4, to_call: 0 },
];
const page = (group: string, reason = "") => `${BASE}/sorted/${group}?limit=50&offset=0${reason && `&reason=${reason}`}`;
const undecided = { count: 3, to_call: 2, given: 1, reasons: REASONS };
const me = (permissions: string[]) => ({
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "leads:read", "calls:read", ...permissions],
  impersonating: false,
  organization: { id: "t1", name: "Acme", slug: "acme" },
});
const OWNER = me(["leads:write", "leads:dispatch", "calls:read_raw"]);

const routes = (over: Routes = {}): Routes => ({
  "/v1/me": OWNER,
  [`${BASE}/sorted`]: sortedFixture({ called: 20, team: TEAM, results: RESULTS, groups: { undecided, interested: { count: 2, to_call: 2 } } }),
  [page("undecided")]: { items: [person()], total: 3 },
  ...over,
});
const sent = (calls: ApiCall[], path: string) => calls.filter((call) => call.path === path && call.body).map((call) => JSON.parse(String(call.body)) as Record<string, unknown>);
const open = (over: Routes = {}) => renderClientPage(
    <ToastProvider>
      <PeopleOfGroup slug="acme" campaignId={CAMPAIGN} group="undecided" />
    </ToastProvider>,
    routes(over),
  );

describe("the undecided of a campaign", () => {
  beforeEach(() => vi.useRealTimers());

  it("counts only who is left to call, and keeps the not clear last and out of it", async () => {
    await open();
    expect(await screen.findByRole("heading", { name: "3 people are undecided" })).toBeTruthy();
    expect(screen.getByText("1 with your team. 2 are left to call.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Agent calls these 2/ })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Why" })).getAllByRole("button").at(-1)?.textContent).toContain("Not clear 4");
  });

  it("says where everybody is who is not left to call, so the numbers add up", async () => {
    await open({
      [`${BASE}/sorted`]: sortedFixture({
        called: 12,
        team: TEAM,
        groups: { undecided: { count: 12, given: 1, waiting: 3, never: 2, off: 1, to_call: 4, left_out: { label: "App installed successfully", count: 1 } } },
      }),
    });
    expect(
      await screen.findByText(
        "1 already done (App installed successfully), 1 with your team, 3 waiting for the agent's call, 2 on your do-not-call list, 1 taken off this campaign. 4 are left to call.",
      ),
    ).toBeTruthy();
  });

  it("offers nothing in bulk for the not clear, only one to hear and place", async () => {
    const { calls } = await open({
      [page("undecided", "not_clear")]: { items: [person({ reason: "not_clear", why: "Somebody else picked up" })], total: 4 },
      [`POST ${BASE}/sorted/people/p1/move`]: { mark_id: "m1" },
      [`POST ${BASE}/sorted/marks/m1/undo`]: {},
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Not clear/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Agent calls/ })).toBeNull());
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Lakshmi Devi" }));
    fireEvent.click(await screen.findByRole("button", { name: "Interested" }));
    await waitFor(() => expect(sent(calls, `${BASE}/sorted/people/p1/move`)).toEqual([{ to: "interested" }]));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${BASE}/sorted/marks/m1/undo`)).toBe(true));
  });

  it("has the agent call them with the suggestion as the owner changed it", async () => {
    const { calls } = await open({
      [`POST ${BASE}/sorted/aim`]: { state: "ready", aim: "Ask what they decided.", examples: [{ contact_id: "p1", name: "Lakshmi Devi", said: "I have to ask my son first.", said_on: "2026-12-30T05:00:00Z", opens: "Did you both get a chance to talk?" }] },
      [`POST ${BASE}/sorted/again`]: { people: 2, left_out: 0, first_day: "2027-01-02", last_day: "2027-01-04" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Agent calls these 2/ }));
    const box = await screen.findByDisplayValue("Ask what they decided.");
    expect(screen.getByText("Did you both get a chance to talk?")).toBeTruthy();
    fireEvent.change(box, { target: { value: "Ask if her son agreed." } });
    fireEvent.click(screen.getByRole("button", { name: /Call 2 people/ }));
    await waitFor(() => expect(sent(calls, `${BASE}/sorted/again`)).toEqual([{ group: "undecided", aim: "Ask if her son agreed.", when: "asked", day: null }]));
    expect(sent(calls, `${BASE}/sorted/aim`)[0]).toEqual({ group: "undecided" });
  });

  it("opens for the next people once these are booked, with nobody picked any more", async () => {
    const { calls } = await open({
      [`POST ${BASE}/sorted/aim`]: { state: "ready", aim: "Ask what they decided.", examples: [] },
      [`POST ${BASE}/sorted/again`]: { people: 1, left_out: 6, first_day: "2027-01-02", last_day: "2027-01-02" },
    });
    const tick = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Pick Lakshmi Devi" });
    fireEvent.click(tick);
    fireEvent.click(screen.getByRole("button", { name: /Agent calls these 1/ }));
    const dialog = await screen.findByRole("dialog");
    // The group's days are not those of the one who was ticked.
    expect(within(dialog).getByText("On the day they gave, or as soon as your calling hours allow.")).toBeTruthy();
    await within(dialog).findByDisplayValue("Ask what they decided.");
    fireEvent.click(within(dialog).getByRole("button", { name: /Call them/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls, `${BASE}/sorted/again`)).toHaveLength(1);
    expect(tick.checked).toBe(false);
    expect(screen.queryByText(/left out/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Agent calls these 2/ }));
    expect(await screen.findByRole("dialog", { name: /calls 2 people again/ })).toBeTruthy();
  });

  it("offers no call with somebody the server would leave out, and no tick", async () => {
    await open({ [page("undecided")]: { items: [person({ to_call: false })], total: 3 } });
    expect((await screen.findByRole<HTMLInputElement>("checkbox", { name: "Pick Lakshmi Devi" })).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Lakshmi Devi" }));
    const dialog = await screen.findByRole("dialog", { name: "Lakshmi Devi" });
    expect(within(dialog).queryByRole("button", { name: /Agent calls|My team calls/ })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Interested" })).toBeTruthy();
  });

  it("says who is reminded, when a colleague has them", async () => {
    await open({ [page("undecided")]: { items: [person({ with_id: "u3", with_name: "Kiran Teja", to_call: false })], total: 3 } });
    fireEvent.click(await screen.findByRole("button", { name: "Add result" }));
    fireEvent.click(await screen.findByRole("button", { name: /Call another day/ }));
    expect(await screen.findByText(/^Kiran is reminded on /)).toBeTruthy();
  });

  it("shows only what is under it for a campaign that plays a message, and no failure", async () => {
    const { container } = await renderClientPage(
      <PeopleOfGroup slug="acme" campaignId={CAMPAIGN} group="interested">
        <p>The list</p>
      </PeopleOfGroup>,
      { ...routes(), [`${BASE}/sorted`]: problem(422, { type: "https://whybvoice.com/problems/campaign_plays_a_message", kind: "business_rule", title: "No", detail: "This campaign plays a message, so nobody was asked anything." }) },
    );
    expect(await screen.findByText("The list")).toBeTruthy();
    await waitFor(() => expect(container.textContent).toBe("The list"));
  });

  it("leaves the box to the owner when there is nothing to suggest, and calls nobody without words", async () => {
    await open({ [`POST ${BASE}/sorted/aim`]: { state: "none", aim: null, examples: [] } });
    fireEvent.click(await screen.findByRole("button", { name: /Agent calls these 2/ }));
    await screen.findByText("In a line or two, in your own words.");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Call 2 people/ }).disabled).toBe(true);
  });

  it("shares them evenly among the team, the owner only if ticked", async () => {
    const { calls } = await open({ [`POST ${BASE}/sorted/share`]: { people: 2, left_out: 0, each: { u2: 1, u3: 1 } } });
    fireEvent.click(await screen.findByRole("button", { name: /My team calls these 2/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("1 person")).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: /Share 2 people/ }));
    await waitFor(() => expect(sent(calls, `${BASE}/sorted/share`)).toEqual([{ group: "undecided", user_ids: ["u2", "u3"] }]));
  });

  it("gives one person to somebody else, or to nobody", async () => {
    const { calls } = await open({
      [page("undecided")]: { items: [person({ with_id: "u3", with_name: "Kiran Teja" })], total: 3 },
      "PUT /v1/leads/l1/with": { lead_id: "l1", with_id: "u2" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Lakshmi Devi" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reassign" }));
    expect(screen.getByRole("button", { name: "Nobody" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Priya Nair" }));
    await waitFor(() => expect(sent(calls, "/v1/leads/l1/with")).toEqual([{ user_id: "u2" }]));
  });

  it("shows a member without the right to call people the list and nothing to press in bulk", async () => {
    await open({ "/v1/me": me(["leads:write"]) });
    await screen.findByRole("button", { name: "Lakshmi Devi" });
    expect(screen.queryByRole("button", { name: /calls these/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lakshmi Devi" }));
    await screen.findByText("I have to ask my son first.");
    expect(screen.queryByText(/Wrong place/)).toBeNull();
    // Hearing a recording is a right of its own.
    expect(screen.queryByRole("button", { name: /^Hear it at/ })).toBeNull();
  });
});

describe("an owner with nobody else on the account", () => {
  const mine = (over: Partial<MyPerson>): MyPerson => ({
    id: "p1",
    lead_id: "l1",
    name: "Ramesh Babu",
    phone_e164: "+919000020222",
    place: "asked",
    call_on: "2027-01-01",
    call_at: "2027-01-01T09:00:00Z",
    question: "Is there a slot on Sunday?",
    points: ["Wants the full check-up."],
    call_id: "call-1",
    called_at: "2026-12-30T05:00:00Z",
    ...over,
  });
  const alone: Routes = {
    [`${BASE}/sorted`]: sortedFixture({ called: 20, results: RESULTS, groups: { undecided: { ...undecided, given: 0, to_call: 3 } } }),
    [`POST ${BASE}/sorted/share`]: { people: 3, left_out: 0, each: { u1: 3 } },
    [`${BASE}/my-calls`]: { done: 1, waiting: 2, left_out: 0, people: [mine({}), mine({ id: "p2", name: "Sunitha Rao", place: "question", call_on: null, call_at: null })] },
  };

  it("puts them on their own list and never speaks of a team", async () => {
    const { calls, container } = await open(alone);
    fireEvent.click(await screen.findByRole("button", { name: /I call all 3/ }));
    const dialog = await screen.findByRole("dialog", { name: "My calls" });
    expect(sent(calls, `${BASE}/sorted/share`)).toEqual([{ group: "undecided", user_ids: ["u1"] }]);
    expect(await within(dialog).findByText("Ramesh Babu")).toBeTruthy();
    expect(within(dialog).getByText(/Asked for 2:30.pm today/i)).toBeTruthy();
    expect(within(dialog).getByText(/1 of 3 done/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/team/i);
  });

  it("goes on to the next person when one did not pick up, and says who was never reached", async () => {
    const results = [...RESULTS, { key: "no_answer", label: "No answer", does: "no_reply" as const }];
    const { calls } = await open({
      ...alone,
      [`${BASE}/sorted`]: sortedFixture({ called: 20, results, groups: { undecided: { ...undecided, given: 0, to_call: 3 } } }),
      [`${BASE}/my-calls`]: { done: 0, waiting: 2, left_out: 0, people: [mine({}), mine({ id: "p2", name: "Sunitha Rao", place: "not_reached", call_on: null, call_at: null, called_at: null })] },
      [`POST ${BASE}/sorted/people/p1/result`]: { mark_id: "m3", does: "no_reply", call_on: null },
    });
    fireEvent.click(await screen.findByRole("button", { name: /I call all 3/ }));
    const dialog = await screen.findByRole("dialog", { name: "My calls" });
    fireEvent.click(await within(dialog).findByRole("button", { name: /No answer/ }));
    expect(await within(dialog).findByText("Sunitha Rao")).toBeTruthy();
    expect(within(dialog).getByText("Not reached yet")).toBeTruthy();
    await waitFor(() => expect(sent(calls, `${BASE}/sorted/people/p1/result`)).toHaveLength(1));
  });

  it("saves a result with one press, asks for the day first when there is another call, and can take it back", async () => {
    const { calls } = await open({ ...alone, [`POST ${BASE}/sorted/people/p1/result`]: { mark_id: "m2", does: "done", call_on: null }, [`POST ${BASE}/sorted/marks/m2/undo`]: {} });
    fireEvent.click(await screen.findByRole("button", { name: /I call all 3/ }));
    const dialog = await screen.findByRole("dialog", { name: "My calls" });
    fireEvent.click(await within(dialog).findByRole("button", { name: /Call another day/ }));
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save, next person" }).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Booked/ }));
    await waitFor(() => expect(sent(calls, `${BASE}/sorted/people/p1/result`)).toEqual([{ key: "booked", call_on: null }]));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${BASE}/sorted/marks/m2/undo`)).toBe(true));
  });
});

describe("the groups on the progress page", () => {
  it("opens the quiet groups in place and the other two on their own tabs", async () => {
    const onOpen = vi.fn();
    await renderClientPage(<AfterTheCalls slug="acme" campaignId={CAMPAIGN} onOpen={onOpen} />, {
      ...routes(),
      [`${BASE}/sorted`]: sortedFixture({ called: 20, team: TEAM, groups: { interested: { count: 2 }, undecided, not_reached: { count: 9, to_call: 7, reasons: [{ key: "busy", label: "Busy", count: 9, to_call: 7 }] } } }),
      [page("not_reached")]: { items: [person({ why: "Busy", said: [], call_id: null })], total: 9 },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Undecided/ }));
    expect(onOpen).toHaveBeenCalledWith("undecided");
    fireEvent.click(screen.getByRole("button", { name: /^Not reached/ }));
    expect(await screen.findByRole("button", { name: /Try 7 once more/ })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Lakshmi Devi" })).toBeTruthy();
  });

  it("calls one who was never reached with the campaign's own script", async () => {
    const { calls } = await renderClientPage(
      <ToastProvider>
        <AfterTheCalls slug="acme" campaignId={CAMPAIGN} onOpen={() => {}} />
      </ToastProvider>,
      {
        ...routes(),
        [`${BASE}/sorted`]: sortedFixture({ called: 9, team: TEAM, groups: { not_reached: { count: 9, to_call: 7 } } }),
        [page("not_reached")]: { items: [person({ why: "Busy", reason: "busy", said: [], call_id: null })], total: 9 },
        [`POST ${BASE}/sorted/again`]: { people: 1, left_out: 0, first_day: "2027-01-03", last_day: "2027-01-03" },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Not reached/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Lakshmi Devi" }));
    fireEvent.click(await screen.findByRole("button", { name: "Agent calls" }));
    fireEvent.click(await screen.findByRole("button", { name: "Call them" }));
    await waitFor(() => expect(sent(calls, `${BASE}/sorted/again`)[0]).toMatchObject({ contact_ids: ["p1"], aim: null, when: "day" }));
  });

  it("says nothing where nobody was called", async () => {
    const { container } = await renderClientPage(<AfterTheCalls slug="acme" campaignId={CAMPAIGN} onOpen={() => {}} />, { ...routes(), [`${BASE}/sorted`]: sortedFixture() });
    await waitFor(() => expect(container.textContent).not.toContain("sorted"));
  });
});
