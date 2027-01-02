import { cleanup, act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import PersonPlanPage from "@/app/c/[slug]/follow-ups/people/[leadId]/page";
import { afterWords, happenedWords, nextHeadline } from "@/app/c/[slug]/follow-ups/people/[leadId]/planCopy";
import { ToastProvider } from "@/components/arc/toast";
import type { Me } from "@/lib/api/client";
import type { FollowUpPlan, PlanEvent } from "@/lib/api/followUpPeople";
import { ownWordsOf } from "@/lib/ownWords";

import { expectNoA11yViolations } from "./a11y";
import { JOSEPH, LATHA, NEEDS, RAVI, TODAY, TOMORROW, at, line, next, person, plan } from "./fixtures/followUpPeople";
import { LEAD_CALLING_DEFAULT } from "./fixtures/leadCalling";
import { ownWordsRead, problem, renderClientPage, type Routes } from "./harness";

/** One person's plan (D-1418): the one next thing, what has happened, what comes after, and the three
 *  changes made to it by hand. */

const me = (permissions: string[]): Me => ({
  user_id: "u1",
  realm: "client",
  role: permissions.length > 1 ? "owner" : "staff",
  permissions,
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Homes", slug: "acme", status: "active" },
});
const OWNER = me(["leads:read", "leads:dispatch", "calls:place"]);
const PATH = "/v1/follow-ups/people/lead-ravi";
const WORDS = { person: "buyer", people: "buyers", booking: "site visit", bookings: "site visits", takes_bookings: true };

const open = (read: unknown, over: Routes = {}) =>
  renderClientPage(
    <ToastProvider>
      <PersonPlanPage params={Promise.resolve({ slug: "acme", leadId: "lead-ravi" })} />
    </ToastProvider>,
    {
      "/v1/me": OWNER,
      "/v1/own-words": ownWordsRead(WORDS),
      "/v1/leads/lead-ravi/captured": { fields: [] },
      [`GET ${PATH}`]: read,
      ...over,
    },
  );

describe("the one next thing", () => {
  it("says who calls and when, in their own words, and is accessible", async () => {
    const { container } = await open(plan({ held: [JOSEPH.next!] }));
    expect(await screen.findByText("Asha calls Ravi Teja tomorrow at 5pm")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Call me tomorrow at five/ }).getAttribute("href")).toBe("/c/acme/calls/call-1");
    expect(screen.getByRole("region", { name: "Also planned" }).textContent).toContain("New floor plan on Tuesday, 10am");
    expect(screen.getByRole("link", { name: "Open their page" }).getAttribute("href")).toBe("/c/acme/leads/lead-ravi");
    // Their gender is not known, and nobody here is a lead.
    expect(container.textContent).not.toMatch(/\b(he|she|his|her|him|leads?)\b/i);
    await expectNoA11yViolations(container, "follow-up-plan");
  });

  it("reads right at the minute it goes, for a message, and with nobody named to call", () => {
    const now = Date.parse(at(TODAY, "12:00"));
    expect(nextHeadline(next({ at: at(TODAY, "12:00") }), "Ravi", now)).toBe("Asha calls Ravi any moment now");
    expect(nextHeadline(next({ agent_name: null }), "Ravi", now)).toBe("Your agent calls Ravi today at 4:15pm");
    expect(nextHeadline(JOSEPH.next!, "Joseph", now)).toBe("Joseph gets “New floor plan” on WhatsApp on Tuesday at 10am");
    expect(nextHeadline(LATHA.next!, "Latha", now)).toBe("Latha gets a reminder on WhatsApp tomorrow at 6pm");
  });

  it("says that nothing is planned, and offers no change and no stop for it", async () => {
    await open(plan({ person: null, next: null, said: null, after: [], happened: [] }));
    expect(await screen.findByText("Nothing is planned")).toBeTruthy();
    expect(screen.getByText("Nothing yet.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "What comes after that call" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByRole("button", { name: "Call now" })).toBeTruthy();
  });

  it("names the campaign that has still to call them, which may come first", async () => {
    const first_call_from = { id: "c1", name: "Diwali offer" };
    await open(plan({ first_call_from }));
    expect(await screen.findByText("“Diwali offer” has still to call them, and may come first.")).toBeTruthy();
    cleanup();
    await open(plan({ person: null, next: null, said: null, after: [], happened: [], first_call_from }));
    expect(await screen.findByText(`“Diwali offer” calls ${RAVI.name} when their turn comes`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("leaves a booking's word to its booking", async () => {
    await open(plan({ person: LATHA, name: LATHA.name, next: LATHA.next, said: null, after: [] }));
    expect(await screen.findByRole("link", { name: "Change it with the site visit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });

  it("shows who needs the owner, and takes them off", async () => {
    const { calls } = await open(plan({ person: NEEDS, name: NEEDS.name, next: null, said: null, after: [] }), {
      [`POST ${PATH}/handled`]: plan({ person: null, next: null }),
    });
    expect(await screen.findByText("Ring them yourself")).toBeTruthy();
    expect(screen.getByText("Wants to ask about a loan")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done with them" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/handled`)).toBe(true));
  });

  it("leaves a booking that needs the owner to the bookings, and offers no Done that would not hold", async () => {
    const needs = { ...NEEDS.needs!, kind: "booking" as const, words: null, call_id: null, appointment_id: "appt-1" };
    await open(plan({ person: { ...NEEDS, needs }, name: NEEDS.name, next: null, said: null, after: [] }));
    expect((await screen.findByRole("link", { name: "Open site visits" })).getAttribute("href")).toBe("/c/acme/appointments");
    expect(screen.queryByRole("button", { name: "Done with them" })).toBeNull();
  });

  it("lets somebody who may only look see it all and change nothing", async () => {
    await open(plan(), { "/v1/me": me(["leads:read"]) });
    expect(await screen.findByText("Asha calls Ravi Teja tomorrow at 5pm")).toBeTruthy();
    for (const name of ["Call now", "Change", "Stop"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByText(/Only an account owner can change what comes next/)).toBeTruthy();
  });

  it("says on a free trial that what is next waits for going live", async () => {
    await open(plan(), { "/v1/lead-calling": { ...LEAD_CALLING_DEFAULT, trial_notice: "On a free trial, agents only place test calls." } });
    expect(await screen.findByText(/only place test calls\. Follow-ups start when you go live\./)).toBeTruthy();
  });

  it("says that the plan did not load, and not that nothing is planned", async () => {
    await open(problem(500, { title: "Down", detail: "We could not load that." }));
    expect(await screen.findByText(/What comes next for them did not load/)).toBeTruthy();
    expect(screen.queryByText("Nothing is planned")).toBeNull();
  });
});

describe("Call now", () => {
  it.each([
    [{ status: "moved", reason: null, call_id: null }, "Moved to now. The phone rings within a minute."],
    [{ status: "queued", reason: null, call_id: "call-44" }, "Calling them now."],
  ] as const)("is pressed once, with a key and what was next, and says %o", async (answer, said) => {
    const { calls } = await open(plan(), { [`POST ${PATH}/call-now`]: answer });
    const button = await screen.findByRole("button", { name: "Call now" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText((_, element) => element?.tagName === "P" && element.textContent!.startsWith(said))).toBeTruthy();
    const sent = calls.filter((call) => call.path === `${PATH}/call-now`);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.body!)).toEqual({ token: "token-ravi" });
    expect(sent[0]!.headers["Idempotency-Key"]).toBeTruthy();
    // The phone is ringing: there is nothing to press a second time.
    expect(screen.queryByRole("button", { name: "Call now" })).toBeNull();
    if (answer.call_id) expect(screen.getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/c/acme/calls/call-44");
  });

  it("says why nobody was called, and can be pressed again", async () => {
    await open(plan(), { [`POST ${PATH}/call-now`]: { status: "blocked", reason: "Calls can be made from 9 AM.", call_id: null } });
    fireEvent.click(await screen.findByRole("button", { name: "Call now" }));
    expect(await screen.findByText(/Not called\. Calls can be made from 9 AM\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Call now" })).toBeTruthy();
  });

  it("explains that what was next has changed, and reads the page again", async () => {
    const { calls } = await open(plan(), {
      [`POST ${PATH}/call-now`]: problem(409, { type: "https://whybvoice.com/problems/next_changed", title: "Changed", detail: "What comes next for them has changed since you opened this." }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Call now" }));
    expect(await screen.findByText(/What comes next changed while you looked\. Nobody was called\./)).toBeTruthy();
    await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.path === PATH).length).toBeGreaterThan(1));
  });
});

describe("Change", () => {
  it("moves the call to another time, naming what was next", async () => {
    const moved = plan({ next: next({ at: at(TOMORROW, "18:00"), token: "token-2" }) });
    const { calls } = await open(plan(), { [`POST ${PATH}/next`]: moved });
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the call" });
    expect(dialog.textContent).toContain("Now tomorrow at 5pm.");
    // A call is a call already.
    expect(within(dialog).queryByRole("radio")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Time (India time)"), { target: { value: String(18 * 60) } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(calls.find((call) => call.path === `${PATH}/next`)!.body!)).toEqual({ token: "token-ravi", at: `${TOMORROW}T18:00:00+05:30` });
  });

  it("offers a call in place of a message only where the server takes one", async () => {
    const { calls } = await open(plan({ person: JOSEPH, name: JOSEPH.name, next: JOSEPH.next, said: null, after: [] }), { [`POST ${PATH}/next`]: plan() });
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the message" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Call them instead" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Set up the call" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/next`)).toBe(true));
    expect(JSON.parse(calls.find((call) => call.path === `${PATH}/next`)!.body!)).toMatchObject({ token: "token-joseph", by: "call" });
  });

  it("closes and says so when something else came next meanwhile", async () => {
    const { calls } = await open(plan(), {
      [`POST ${PATH}/next`]: problem(409, { type: "https://whybvoice.com/problems/next_changed", title: "Changed", detail: "What comes next for them has changed since you opened this." }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Move it" }));
    expect(await screen.findByText("This changed while you looked")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(calls.filter((call) => call.method === "GET" && call.path === PATH).length).toBeGreaterThan(1));
  });

  it("keeps the dialog and the reason when the time is not allowed", async () => {
    await open(plan(), {
      [`POST ${PATH}/next`]: problem(422, { type: "https://whybvoice.com/problems/next_time_fixed", title: "This one cannot be changed here", detail: "The follow-up is over by then. Choose an earlier time." }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Move it" }));
    });
    expect(await within(dialog).findByText(/The follow-up is over by then/)).toBeTruthy();
  });
});

describe("the words of each row", () => {
  const own = ownWordsOf(WORDS);
  const now = Date.parse(at(TODAY, "12:00"));
  const event = (over: Partial<PlanEvent> & Pick<PlanEvent, "kind">): PlanEvent => ({
    at: at(TODAY, "10:00"), call_id: null, by_name: null, reached: null, seconds: null, words: null, message: null, for_at: null, what: null, follow_up: null, ...over,
  });
  const told = (over: Partial<PlanEvent> & Pick<PlanEvent, "kind">) => {
    const { title, line: under } = happenedWords(event(over), own, now);
    return under ? `${title} | ${under}` : title;
  };

  it("says only what each thing came to", () => {
    expect(told({ kind: "called", by_name: "Asha", reached: false, seconds: 20, words: "x" })).toBe("Asha called and did not reach them");
    expect(told({ kind: "called", by_name: "Asha", reached: true, seconds: 20 })).toBe("Asha called and they talked | Under a minute");
    expect(told({ kind: "rang", by_name: "Asha", reached: false })).toBe("They rang and talked to nobody");
    // Sent, and never "read": WhatsApp's read reports are not kept.
    expect(told({ kind: "message", message: "price_list", reached: true })).toBe("“Price list” went on WhatsApp | Sent");
    expect(told({ kind: "message", message: "price_list", reached: false, what: "whatsapp_recipient_not_opted_in" })).toBe(
      "“Price list” did not go | Not sent: they have not agreed to WhatsApp",
    );
    expect(told({ kind: "message", reached: true, what: "booking_reminder" })).toBe("Reminded of their site visit on WhatsApp | Sent");
    expect(told({ kind: "booking", what: "booked", for_at: at("2027-01-02", "11:00") })).toBe("Booked a site visit, on Saturday at 11am");
    // "booked" is a call put in the diary among the results of a step, and not here.
    expect(told({ kind: "ended", follow_up: "Still deciding", what: "booked" })).toBe("“Still deciding” ended | They booked a site visit");
    expect(told({ kind: "ended", follow_up: "Still deciding", what: "said_no" })).toBe("“Still deciding” ended | They said no");
  });

  it("writes what comes after from the rules in force, and says when there is none", () => {
    const after = (when: FollowUpPlan["after"][number]["when"], ...does: FollowUpPlan["after"][number]["does"]) => afterWords({ when, does }, own, "Asha", now).line;
    expect(after("books", line({ does: "message", address: true }), line({ does: "remind", by: "call", minutes: 1440 }), line({ does: "stop" }))).toBe(
      "Confirmed on WhatsApp at once, with the address. Reminded the day before, by a call. Nothing else goes out until then.",
    );
    expect(after("books", line({ does: "message" }), line({ does: "stop" }))).toBe("Confirmed on WhatsApp at once. Nothing else goes out until then.");
    expect(after("undecided", line({ does: "nothing" }))).toBe("Nothing by itself. “Still deciding” is off.");
    expect(after("no_answer", line({ does: "nothing" }))).toBe("Not called again by itself.");
    expect(after("no_answer", line({ does: "try_again", at: at(TODAY, "19:00") }), line({ does: "try_again", at: at(TOMORROW, "11:00") }))).toBe("Tried again today at 7pm and tomorrow at 11am.");
    expect(after("wants_person", line({ does: "tell_you" }), line({ does: "stop" }))).toBe("You are told at once, and Asha stops calling.");
  });

  it("names somebody with no name by their number", async () => {
    const unnamed = person({ ...RAVI, name: null });
    await open(plan({ person: unnamed, name: null }));
    expect(await screen.findByText("Asha calls +91 98000 00201 tomorrow at 5pm")).toBeTruthy();
  });
});
