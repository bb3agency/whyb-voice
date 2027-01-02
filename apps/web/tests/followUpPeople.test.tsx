import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import FollowUpsPage from "@/app/c/[slug]/follow-ups/page";
import { newFollowUpPrompt } from "@/app/c/[slug]/follow-ups/Starters";
import { whyLine } from "@/app/c/[slug]/follow-ups/peopleCopy";
import { ToastProvider } from "@/components/arc/toast";
import type { Me } from "@/lib/api/client";
import type { FollowUpListOut, FollowUpStartersOut } from "@/lib/api/followUps";
import { useAssistantRequests, type AssistantRequest } from "@/lib/copilot/launcher";
import { pageMemory } from "@/lib/pageMemory";
import { ownWordsOf } from "@/lib/ownWords";

import { expectNoA11yViolations } from "./a11y";
import { BOOKINGS_SETTINGS } from "./fixtures/appointments";
import {
  COUNTS,
  JOSEPH,
  LATHA,
  NEEDS,
  NEEDS_PAGE,
  NEXT_PAGE,
  NO_COUNTS,
  OFF,
  RAVI,
  TODAY,
  TOMORROW,
  at,
  next,
  peoplePage,
  person,
  plan,
  situation,
  situations,
  step,
} from "./fixtures/followUpPeople";
import { LEAD_CALLING_DEFAULT } from "./fixtures/leadCalling";
import { ownWordsRead, problem, renderClientPage, stillLoading, type Routes } from "./harness";

/**
 * The page of Follow-ups (D-1418): who needs the owner, who is next, and what runs by itself. Each
 * test holds one statement of the page to the state that could make it untrue.
 */

const me = (role: "owner" | "staff", permissions: string[]): Me => ({
  user_id: "u1",
  realm: "client",
  role,
  permissions,
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Homes", slug: "acme", status: "active" },
});
const OWNER = me("owner", ["leads:read", "leads:dispatch", "calls:place", "org:manage", "org:read"]);
const STAFF = me("staff", ["leads:read", "leads:write"]);

const BUYERS = ownWordsRead({ person: "buyer", people: "buyers", booking: "site visit", bookings: "site visits", takes_bookings: true });
const SETTINGS = { again: "never", goal: null, max_days: 14, starts_per_hour: null, stop_on_reply: true, stop_on_won_lost: true } as const;
const MISSED_STEPS: FollowUpStartersOut["items"][number]["steps"] = [
  { id: "s1", kind: "wait", summary: "Wait 5 minutes", minutes: 5, hours: null, days: null, until_field: null, at: null, offset_days: 0, next: "s2" },
  { id: "s2", kind: "call", summary: "Call", agent_id: "agent-1", wait_minutes: 0, retries: 0, retry_minutes: 60, next: { answered: null, not_reached: null } },
];
const STARTERS: FollowUpStartersOut = {
  items: [
    { key: "qualify_new_leads", name: "Ask new buyers your questions", description: "Call them.", starts_when: "Somebody new is saved", trigger: { kind: "new_lead", source_ids: null }, steps: MISSED_STEPS, settings: SETTINGS, available: true, needs: [] },
    { key: "missed_call_callback", name: "Call back missed calls", description: "Ring them back.", starts_when: "A call is missed", trigger: { kind: "call_ended", agent_ids: null, calls: "inbound", outcomes: ["missed"] }, steps: MISSED_STEPS, settings: SETTINGS, available: true, needs: [] },
    { key: "appointment_reminder", name: "Visit reminder", description: "Message them the day before.", starts_when: "1 day before the date", trigger: { kind: "lead_date", field: "visit_date", offset_days: -1, at: "10:00" }, steps: [MISSED_STEPS[0]!], settings: SETTINGS, available: false, needs: ["whatsapp_template"] },
  ],
};
const WIN_BACK = { id: "fu-win", name: "Win back", status: "paused", starter: null, starts_when: "You start it for people", situation: null } as const;
const LIST: FollowUpListOut = {
  items: [
    { id: "fu-win", name: "Win back", status: "paused", starter: null, starts_when: "You start it for people", trigger: { kind: "manual" }, has_unpublished_changes: true, counts: { running: 2, waiting: 3, done_30d: 1, goal_30d: 0 }, updated_at: "2026-10-30T05:00:00Z" },
  ],
};

const PEOPLE = "/v1/follow-ups/people?view=";
function routes(over: Routes = {}): Routes {
  return {
    "/v1/me": OWNER,
    "/v1/own-words": BUYERS,
    "/v1/appointments/settings": BOOKINGS_SETTINGS,
    "/v1/follow-ups": LIST,
    "/v1/follow-ups/starters": STARTERS,
    [`${PEOPLE}next`]: NEXT_PAGE,
    [`${PEOPLE}needs_you`]: NEEDS_PAGE,
    "/v1/follow-ups/situations": situations({}, [WIN_BACK]),
    ...over,
  };
}
const open = (over: Routes = {}) =>
  renderClientPage(
    <ToastProvider>
      <FollowUpsPage />
    </ToastProvider>,
    routes(over),
  );

const press = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const card = (name: string) => screen.findByRole("region", { name });

beforeEach(() => pageMemory.removeItem("follow-ups:acme"));
afterEach(() => vi.useRealTimers());

describe("who is next", () => {
  it("shows the server's counts, the words of each next thing, and is accessible", async () => {
    const { container } = await open();
    const list = await screen.findByRole("list", { name: "Next" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("a")?.textContent)).toEqual(["Ravi Teja", "Latha Menon", "Joseph Mathew"]);
    expect(rows[0]!.textContent).toContain("Call today, 4:15pm");
    expect(rows[0]!.textContent).toContain("Free after 4, wants a call then");
    // A booking is why she is here, in the business's own word for it.
    expect(rows[1]!.textContent).toContain("Site visit on Saturday, 11am");
    expect(rows[1]!.textContent).toContain("Reminder tomorrow, 6pm");
    expect(rows[2]!.textContent).toContain("New floor plan on Tuesday, 10am");
    expect(rows[2]!.textContent).toContain("Last talked on Tuesday");
    expect(screen.getByText("1 call")).toBeTruthy();
    expect(screen.getByText("The next is tomorrow, 6pm")).toBeTruthy();
    expect(screen.getByText(/^Next at/).textContent).toBe("Next at 4:15pm, Ravi Teja");
    expect(container.textContent).not.toMatch(/\bleads?\b/i);
    await expectNoA11yViolations(container, "follow-ups");
  });

  it("puts who needs the owner in a short list of their own, and never counts them in See all", async () => {
    await open({ [`${PEOPLE}next`]: { ...NEXT_PAGE, total: 49 } });
    const needs = await screen.findByRole("list", { name: "Needs you" });
    expect(needs.textContent).toContain("Farida Begum");
    expect(needs.textContent).toContain("Wants to ask about a loan");
    expect(needs.textContent).toContain("Ring them yourself");
    expect(await screen.findByRole("button", { name: "See all 49" })).toBeTruthy();
  });

  it("opens exactly the people each count counts", async () => {
    const { calls } = await open({
      [`${PEOPLE}next&when=today`]: peoplePage([RAVI], { counts: COUNTS }),
      [`${PEOPLE}next&when=later`]: peoplePage([LATHA, JOSEPH], { counts: COUNTS }),
      [`${PEOPLE}finished&how=booked`]: peoplePage([person({ view: "finished", next: null, name: "Booked One", ended: { how: "booked", at: at("2026-12-20", "10:00"), follow_up: null, situation: null } })], { counts: COUNTS }),
      [`${PEOPLE}next&situation=deciding`]: peoplePage([JOSEPH], { counts: COUNTS }),
      [`${PEOPLE}waiting&situation=deciding`]: peoplePage([person({ view: "waiting", next: null, name: "Waiting One", waits: { kind: "paused", at: null, by_name: null, follow_up: { id: "fu-deciding", name: "Still deciding" } } })], { counts: COUNTS }),
    });
    await press(await screen.findByRole("button", { name: "See the 1 of today" }));
    expect((await screen.findByRole("list", { name: "Next" })).textContent).toContain("Ravi Teja");
    expect(screen.queryByText("Latha Menon")).toBeNull();
    await press(screen.getByRole("button", { name: "See the 2 of later" }));
    await waitFor(() => expect(screen.getByText("2 buyers")).toBeTruthy());
    await press(screen.getByRole("button", { name: "2 booked a site visit in 30 days" }));
    expect(await screen.findByText("Booked One")).toBeTruthy();
    // A card counts who is next in it and who is waited for, so both are shown.
    await press(screen.getByRole("button", { name: "Still deciding: see 34 buyers" }));
    expect(await screen.findByText("Waiting One")).toBeTruthy();
    expect(screen.getByText("Joseph Mathew")).toBeTruthy();
    expect(calls.some((call) => call.path === `${PEOPLE}waiting&situation=deciding`)).toBe(true);
    await press(screen.getByRole("button", { name: "Only: Still deciding. Show all" }));
    expect((screen.getByRole("radio", { name: "Next" }) as HTMLInputElement).checked).toBe(true);
  });

  it("pages through a thousand people with the server's own place in the list", async () => {
    const many = Array.from({ length: 50 }, () => person({}));
    const more = person({ name: "Fifty First" });
    const { calls } = await open({
      [`${PEOPLE}next`]: peoplePage(many, { counts: { ...COUNTS, later: 999 }, total: 1000, next_cursor: "c|2" }),
      [`${PEOPLE}next&cursor=c%7C2`]: peoplePage([more], { total: 1000 }),
    });
    const list = await screen.findByRole("list", { name: "Next" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    await press(screen.getByRole("button", { name: "See all 1,000" }));
    await press(await screen.findByRole("button", { name: "Show more of 1,000" }));
    expect(await screen.findByText("Fifty First")).toBeTruthy();
    expect(calls.filter((call) => call.path.includes("cursor=")).length).toBe(1);
  });

  it("sends somebody whose booking needs the owner to the bookings, where alone it is settled", async () => {
    const wants = person({ lead_id: "lead-wants", name: "Wants Time", view: "needs_you", next: null, needs: { kind: "booking", at: at(TODAY, "09:00"), words: null, call_id: null, appointment_id: "appt-1" } });
    await open({ [`${PEOPLE}needs_you`]: peoplePage([wants], { counts: COUNTS }) });
    const row = within(await screen.findByRole("list", { name: "Needs you" })).getByRole("listitem");
    expect(within(row).getByRole("link", { name: "Open site visits" }).getAttribute("href")).toBe("/c/acme/appointments");
    expect(within(row).queryByRole("button", { name: /^Done with/ })).toBeNull();
  });

  it("names somebody with no name by their number, and opens no plan for somebody not saved yet", async () => {
    const unnamed = person({ lead_id: null, name: null, phone_e164: "+919800000299", view: "needs_you", next: null, needs: { kind: "call", at: at(TODAY, "09:00"), words: null, call_id: "call-9", appointment_id: null } });
    await open({ [`${PEOPLE}needs_you`]: peoplePage([unnamed], { counts: COUNTS }) });
    const row = within(await screen.findByRole("list", { name: "Needs you" })).getByRole("listitem");
    expect(row.textContent).toContain("+91 98000 00299");
    expect(within(row).queryByRole("link")).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: /^More actions for/ }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Open the call"]);
  });

  it("moves its words on when India's midnight passes and when the next thing goes out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.parse(at(TODAY, "23:59")) });
    await open({ [`${PEOPLE}next`]: peoplePage([person({ name: "Early One", next: next({ at: at(TOMORROW, "09:00") }) })], { counts: { ...NO_COUNTS, later: 1 } }) });
    expect(await screen.findByText("Call tomorrow, 9am")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(await screen.findByText("Call today, 9am")).toBeTruthy();
    vi.setSystemTime(Date.parse(at(TOMORROW, "08:59")) + 30_000);
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect(await screen.findByText("Call, any moment")).toBeTruthy();
  });

  it("says each part's own loading and failure, and never an empty list for a failed one", async () => {
    await open({ [`${PEOPLE}next`]: problem(500, { title: "Down", detail: "We could not load that." }), "/v1/follow-ups/situations": stillLoading() });
    expect(await screen.findByText(/Who is next did not load/)).toBeTruthy();
    expect(screen.getByText("Loading what runs by itself")).toBeTruthy();
    expect(screen.queryByText("Nobody is forgotten")).toBeNull();
    expect(screen.queryByText("Nobody is next now.")).toBeNull();
  });

  it("keeps the people when what runs by itself fails", async () => {
    await open({ "/v1/follow-ups/situations": problem(500, { title: "Down", detail: "We could not load that." }) });
    expect(await screen.findByText("Ravi Teja")).toBeTruthy();
    expect(screen.getByText(/What runs by itself did not load/)).toBeTruthy();
  });

  it("takes somebody off Needs you, and asks before stopping everything, naming what will not go out", async () => {
    const { calls } = await open({
      "POST /v1/follow-ups/people/lead-needs/handled": plan({ person: null, next: null }),
      "/v1/follow-ups/people/lead-ravi": plan({
        held: [
          JOSEPH.next!,
          next({ source: "campaign", purpose: "campaign", at: at("2027-01-06", "10:00"), token: "campaign" }),
        ],
      }),
      "POST /v1/follow-ups/people/lead-ravi/stop": { follow_ups: 1, calls: 1, bookings: 1, campaigns: 2 },
    });
    await press(await screen.findByRole("button", { name: "Done with Farida Begum" }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith("/handled"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "More actions for Ravi Teja" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop everything" }));
    const dialog = await screen.findByRole("dialog", { name: "Stop everything for Ravi Teja?" });
    expect(await within(dialog).findByText("3 things are planned, and none will go out:")).toBeTruthy();
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Call tomorrow, 5pm",
      "New floor plan on Tuesday, 10am",
      "Call on Wednesday, 10am",
    ]);
    expect(
      within(dialog).getByText("They leave every Follow-up, and every campaign still to call them. You can put them back on the campaign’s page."),
    ).toBeTruthy();
    expect(calls.some((call) => call.path.endsWith("/stop"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop it all" }));
    expect(await screen.findByText("Stopped 1 Follow-up and 1 call")).toBeTruthy();
    expect(screen.getByText("Left out of 2 campaigns. Their site visit stays.")).toBeTruthy();
  });
});

describe("why somebody is on the list", () => {
  const own = ownWordsOf({ person: "buyer", people: "buyers", booking: "site visit", bookings: "site visits", takes_bookings: true });
  const now = Date.parse(at(TODAY, "12:00"));

  it("says what was noted of them, and without a note only what their place says", () => {
    const say = (over: Parameters<typeof person>[0]) => whyLine(person(over), own, now);
    expect(say({ next: next({ purpose: "asked" }) })).toBe("Asked for a call then");
    expect(say({ next: next({ purpose: "first_call", situation: "new" }) })).toBe("New buyer");
    // Somebody who came back is not new.
    expect(say({ talked_at: at("2026-12-20", "10:00"), next: next({ purpose: "first_call", situation: "new" }) })).toBe("Last talked on 20 Dec");
    expect(say({ next: next({ purpose: "first_call", situation: "missed" }) })).toBe("You missed their call");
    expect(say({ next: next({ purpose: "try_again" }) })).toBe("Did not pick up");
    expect(say({ next: next({ purpose: "campaign", source: "campaign" }) })).toBe("Your campaign calls them");
    // A first call of a campaign has no time, and may come before what has one.
    expect(say({ words: "Wants a corner plot", next: next({ purpose: "step" }), first_call_from: { id: "c1", name: "Diwali offer" } })).toBe("“Diwali offer” may call them before this");
    expect(say({ next: next({ purpose: "arranged", situation: null }) })).toBe("A call your team set up");
    expect(say({ next: null, view: "waiting", waits: { kind: "paused", at: null, by_name: null, follow_up: null } })).toBe("Their campaign is paused");
  });
});

describe("what runs by itself", () => {
  it("writes each card from the steps the server says are in force", async () => {
    await open();
    expect((await card("Somebody new")).textContent).toContain("Called at once. If nobody picks up, twice more, 1 hour apart. Not those a campaign calls.");
    expect((await card("You missed their call")).textContent).toContain("Called back after 5 minutes.");
    expect((await card("A site visit is booked")).textContent).toContain("Confirmed on WhatsApp at once. Reminded 2 hours before, by a call.");
    expect((await card("After the site visit")).textContent).toContain("Came: a WhatsApp the next day. Did not come: called after 10 minutes.");
    expect((await card("Still deciding")).textContent).toContain("A WhatsApp after 3 days, 1 week and 2 weeks. Then you are told.");
    // A promised call has no switch.
    const asked = await card("They asked for something");
    expect(within(asked).queryByRole("switch")).toBeNull();
    expect(within(asked).getByText("Always on")).toBeTruthy();
    expect(asked.textContent).not.toContain("What they ask to be sent");
  });

  it("speaks of sending something they ask for only where an agent can", async () => {
    await open({ "/v1/follow-ups/situations": situations({ asked: { steps: [step({ when: "now", by: "whatsapp" }), step({ when: "their_time" })] } }) });
    expect((await card("They asked for something")).textContent).toContain("What they ask to be sent goes at once.");
  });

  it("tells a business that takes no bookings of none, anywhere", async () => {
    const { container } = await open({
      "/v1/own-words": ownWordsRead({ person: "student", people: "students", takes_bookings: false }),
      "/v1/follow-ups/situations": situations({ booked: { state: "not_offered", on: false }, after: { state: "not_offered", on: false } }),
      [`${PEOPLE}next`]: peoplePage([RAVI, JOSEPH], { counts: { ...COUNTS, finished_booked: 0 } }),
      "/v1/follow-ups/starters": { items: [] },
    });
    expect(await card("Still deciding")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /booked|After the/ })).toBeNull();
    expect(screen.getByText("Follow-ups stop for a student the moment they say no or ask for you.")).toBeTruthy();
    expect(container.textContent).not.toMatch(/book|visit/i);
  });

  it("puts a refused switch back and says why, with the way to put it right", async () => {
    await open({
      "/v1/follow-ups/situations": situations({ deciding: { ...OFF } }),
      "PUT /v1/follow-ups/situations/deciding": problem(422, {
        type: "https://whybvoice.com/problems/whatsapp_not_connected",
        title: "Not connected",
        detail: "Connect your WhatsApp first. These messages go from your own number.",
      }),
    });
    const toggle = within(await card("Still deciding")).getByRole("switch") as HTMLInputElement;
    await press(toggle);
    expect(await within(await card("Still deciding")).findByText(/Connect your WhatsApp first/)).toBeTruthy();
    expect(toggle.checked).toBe(false);
    expect(within(await card("Still deciding")).getByRole("link", { name: "Open WhatsApp" }).getAttribute("href")).toBe("/c/acme/integrations#whatsapp");
  });

  it("asks before switching off, names the others that go off with it, and sends only that", async () => {
    const { calls } = await open({
      "/v1/follow-ups/situations": situations({}, [{ ...WIN_BACK, id: "fu-line", name: "Missed on the Kompally line", status: "live", situation: "missed" }]),
      "PUT /v1/follow-ups/situations/missed": situation("missed", OFF),
    });
    await press(within(await card("You missed their call")).getByRole("switch"));
    const dialog = await screen.findByRole("dialog", { name: "Switch off “You missed their call”?" });
    expect(dialog.textContent).toContain("It stops for everyone in it now.");
    expect(dialog.textContent).toContain("This also switches off “Missed on the Kompally line”.");
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    await press(within(dialog).getByRole("button", { name: "Switch it off" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toBe(JSON.stringify({ on: false })));
  });

  it("says of one that is on and cannot run that it cannot, and never that it runs", async () => {
    await open({ "/v1/follow-ups/situations": situations({ new: { state: "needs", needs: ["outbound_agent"] }, deciding: { ...OFF, needs: ["whatsapp_message"] } }) });
    const broken = await card("Somebody new");
    expect(broken.textContent).toContain("On, but it cannot run. No agent of yours can make this call.");
    expect(within(broken).getByRole("link", { name: "Set up an agent that calls" }).getAttribute("href")).toBe("/c/acme/agents/new");
    // Off, and it lacks a message: the switch waits, and the card says for what.
    const waiting = await card("Still deciding");
    expect((within(waiting).getByRole("switch") as HTMLInputElement).disabled).toBe(true);
    expect(waiting.textContent).toContain("It needs an approved WhatsApp message.");
  });

  it("offers no switch where there is nothing for it to turn on, and promises no reminder", async () => {
    await open({ "/v1/follow-ups/situations": situations({ booked: { ...OFF, steps: [], can_switch: false, follow_up: null } }), "/v1/appointments/settings": { ...BOOKINGS_SETTINGS, offered: { ...BOOKINGS_SETTINGS.offered, reminder: false } } });
    const booked = await card("A site visit is booked");
    await waitFor(() => expect(booked.textContent).toContain("The message at once is turned on with the bookings."));
    expect(within(booked).queryByRole("switch")).toBeNull();
    expect(booked.textContent).not.toContain("is reminded of");
  });

  it("lists every other Follow-up under its own name, with its state and who is in it", async () => {
    await open();
    const others = await screen.findByRole("list", { name: "Your other Follow-ups" });
    expect(within(others).getByRole("link", { name: "Win back" }).getAttribute("href")).toBe("/c/acme/follow-ups/fu-win");
    expect(others.textContent).toContain("Paused");
    expect(others.textContent).toContain("Changes not published");
    expect(within(others).getByRole("link", { name: "5 buyers now" }).getAttribute("href")).toBe("/c/acme/follow-ups/fu-win?people=now");
  });

  it("leads each card to where its choices are kept", async () => {
    await open({ "/v1/follow-ups/situations": situations({ missed: { ...OFF, follow_up: null } }) });
    const to = async (name: string) => within(await card(name)).getByRole("link", { name: `Change: ${name}` }).getAttribute("href");
    expect(await to("Still deciding")).toBe("/c/acme/follow-ups/fu-deciding");
    // Nothing is made by looking: it opens under its own word.
    expect(await to("You missed their call")).toBe("/c/acme/follow-ups/missed");
    expect(await to("A site visit is booked")).toBe("/c/acme/appointments/messages");
    expect(await to("They asked for something")).toBe("/c/acme/lead-sources");
  });

  it("shows a role that may only look no switch it can press and no button that would be refused", async () => {
    const { calls } = await open({ "/v1/me": STAFF });
    const toggle = within(await card("Somebody new")).getByRole("switch") as HTMLInputElement;
    expect(toggle.disabled).toBe(true);
    expect(within(await card("Somebody new")).getByRole("link", { name: "See: Somebody new" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Tell Pip/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Done with/ })).toBeNull();
    expect(screen.queryByText("Ready-made")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Ravi Teja" }));
    expect(screen.queryByRole("menuitem", { name: "Stop everything" })).toBeNull();
    expect(calls.some((call) => call.method !== "GET")).toBe(false);
  });
});

describe("the first day", () => {
  const FIRST: Routes = {
    [`${PEOPLE}next`]: peoplePage([]),
    [`${PEOPLE}needs_you`]: peoplePage([]),
    "/v1/follow-ups": { items: [] },
    "/v1/follow-ups/situations": situations({
      new: { people: 0 },
      asked: { people: 0 },
      missed: { ...OFF, follow_up: null, steps: [] },
      booked: { ...OFF, steps: [] },
      after: { ...OFF, steps: [] },
      deciding: { ...OFF, follow_up: null, needs: ["whatsapp"] },
    }),
  };

  it("switches on only what can run now, and says which by name", async () => {
    const { container, calls } = await open({
      ...FIRST,
      "PUT /v1/follow-ups/situations/missed": situation("missed"),
      "PUT /v1/follow-ups/situations/booked": situation("booked"),
    });
    expect(await screen.findByText("The next two: “You missed their call” and “A site visit is booked”.")).toBeTruthy();
    expect(screen.getByText("On now: “Somebody new” and “They asked for something”. Nobody is in a Follow-up yet.")).toBeTruthy();
    // What it will do is said before it is switched on, from the settings it will use.
    expect((await card("A site visit is booked")).textContent).toContain("Reminded 2 hours before, by a call.");
    expect((await card("You missed their call")).textContent).toContain("Called back after 5 minutes.");
    await expectNoA11yViolations(container, "follow-ups-first-day");
    await press(screen.getByRole("button", { name: "Turn on the next two" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.method === "PUT").map((call) => [call.path, call.body])).toEqual([
        ["/v1/follow-ups/situations/missed", '{"on":true}'],
        ["/v1/follow-ups/situations/booked", '{"on":true}'],
      ]),
    );
  });

  it("leaves out what would not run, and offers no button when nothing would", async () => {
    await open({
      ...FIRST,
      "/v1/appointments/settings": { ...BOOKINGS_SETTINGS, agent_id: null },
      "/v1/follow-ups/starters": { items: STARTERS.items.map((starter) => ({ ...starter, needs: ["outbound_agent"] })) },
    });
    expect((await card("You missed their call")).textContent).toContain("No agent of yours can make this call.");
    expect((await card("A site visit is booked")).textContent).toContain("No agent is chosen to call.");
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("does not switch on somebody's unfinished draft", async () => {
    await open({
      ...FIRST,
      "/v1/follow-ups": { items: [{ ...LIST.items[0]!, id: "fu-missed", status: "draft", has_unpublished_changes: true }] },
      "/v1/follow-ups/situations": situations({ new: { people: 0 }, asked: { people: 0 }, missed: OFF, booked: { state: "not_offered" }, after: { state: "not_offered" }, deciding: { ...OFF, needs: ["whatsapp"] } }),
    });
    expect(await screen.findByText("It has changes not published yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("offers nothing as running on a free trial", async () => {
    await open({ ...FIRST, "/v1/lead-calling": { ...LEAD_CALLING_DEFAULT, trial_notice: "On a free trial, agents only place test calls." } });
    expect(await screen.findByText(/On a free trial, agents only place test calls\./)).toBeTruthy();
    expect(await screen.findByText("Nobody is forgotten")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("is over as soon as one person is in any list", async () => {
    await open({ ...FIRST, [`${PEOPLE}next`]: peoplePage([], { counts: { ...NO_COUNTS, finished: 1 } }) });
    expect(await screen.findByText("Nobody is next now.")).toBeTruthy();
    expect(screen.queryByText("Nobody is forgotten")).toBeNull();
  });
});

describe("making one", () => {
  it("opens Pip with the request written, and sends nothing", async () => {
    const asked: AssistantRequest[] = [];
    function Listener() {
      useAssistantRequests((request) => asked.push(request));
      return null;
    }
    render(<Listener />);
    const { calls } = await open();
    fireEvent.click(await screen.findByRole("button", { name: "Tell Pip what you want" }));
    expect(asked).toEqual([{ prompt: newFollowUpPrompt("a buyer") }]);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("offers the ready-made ones that are no card, makes a draft from one, and only once", async () => {
    const { calls } = await open({ "POST /v1/follow-ups": { id: "new-1" } });
    const starter = await screen.findByRole("button", { name: "Use ready-made: Ask new buyers your questions" });
    // Calling missed callers back is a card above, so it is not offered twice.
    expect(screen.queryByText("Call back missed calls")).toBeNull();
    await press(starter);
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}");
    expect(sent.starter).toBe("qualify_new_leads");
    // The server refuses a step that carries its display line back.
    expect(sent.steps.length).toBeGreaterThan(0);
    expect(sent.steps.some((one: Record<string, unknown>) => "summary" in one)).toBe(false);
    await waitFor(() => expect(starter.getAttribute("aria-disabled")).toBe("true"));
    await press(starter);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("offers one the account cannot use yet only as the fix for what it needs", async () => {
    await open();
    expect(await screen.findByText("Visit reminder")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use ready-made: Visit reminder" })).toBeNull();
    expect(screen.getByRole("link", { name: "Connect WhatsApp" }).getAttribute("href")).toBe("/c/acme/integrations#whatsapp");
  });

  it("shows nothing of people to a role that may not see them", async () => {
    const { calls } = await open({ "/v1/me": me("staff", []) });
    expect(await screen.findByText(/Follow-ups are for those who may see/)).toBeTruthy();
    expect(screen.queryByText(NEEDS.name!)).toBeNull();
    expect(calls.some((call) => call.path.includes("handled"))).toBe(false);
  });
});
