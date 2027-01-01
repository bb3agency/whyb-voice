import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SETTINGS_PAGES, SettingsScreen } from "@/app/c/[slug]/settings/SettingsScreen";
import { hoursLine } from "@/app/c/[slug]/settings/openingHours";
import type { DayHours, Weekday } from "@/lib/api/businessProfile";
import { clientNavigation } from "@/lib/clientNav";

import { expectNoA11yViolations } from "./a11y";
import { businessProfileFixture } from "./businessProfileFixture";
import { NO_BOOKINGS_PAGE } from "./fixtures/appointments";
import { ALL_FINE, NOT_BEGUN, NO_REQUESTS, PLEDGED, VERIFIED, complaint, rightsRequest } from "./fixtures/settingsReads";
import { BILLING_ADDRESS, LEGAL_READY, OWNER_ME } from "./fixtures/sharedReads";
import { ownWordsRead, problem, renderClientPage, stillLoading, type Routes } from "./harness";

/**
 * SETTINGS, AS PICTURED CARDS (founder, 1 Jan 2027). "Nothing needs you" is said only once every check
 * behind it has answered, the number in the heading is the rows under it, and a card shows what its
 * page holds or says that it could not be read: never a "0" or an all-clear in its place.
 */

const DESK = "/v1/compliance/rights-requests?limit=100";
const READY = "/v1/legal/readiness";
const KYC = "/v1/compliance/kyc";
const PLEDGE = "/v1/compliance/outbound-pledge";
const STAFF_ME = { ...OWNER_ME, user_id: "u2", role: "staff", permissions: ["org:read", "leads:read", "calls:read", "agents:read"] };
const AGREEMENTS = { rule: "agreements_not_accepted", title: "Agreements not accepted", reason: "r", actor: "client", next_step: "n" } as const;
const OWED = { ...LEGAL_READY, may_operate: false, verdict: "Not yet.", outstanding_documents: 2, blockers: [AGREEMENTS] };
const UNPLEDGED = { ...PLEDGED, accepted_version: null, accepted_at: null, is_current: false };

const CERTIFICATE = { id: "d1", slot: "business", kind: "gst", filename: "gst.pdf", content_type: "application/pdf", size_bytes: 1200, uploaded_at: "2026-02-01T06:00:00Z", held: true };

const show = (over: Routes = {}) => renderClientPage(<SettingsScreen />, { ...ALL_FINE, ...over } as Routes);
const card = (title: string) => screen.getAllByRole("link").find((link) => within(link).queryByRole("heading", { name: title }));
const NOTHING = "Nothing needs you";
/** The rows under the heading that counts them, by their own titles. */
const needs = async (heading: string) => {
  const list = (await screen.findByRole("heading", { name: heading })).parentElement!.querySelector("ul")!;
  return within(list).getAllByRole("heading").map((each) => each.textContent);
};

describe("what needs this person", () => {
  it("is nothing once every check has answered, and says so of the calls in the server's words", async () => {
    const { container } = await show();
    expect(await screen.findByRole("heading", { name: NOTHING })).toBeTruthy();
    expect(screen.getByText(LEGAL_READY.verdict)).toBeTruthy();
    for (const line of ["Agreements accepted", "Business verified", "No data requests open"]) {
      expect(screen.getByRole("link", { name: line })).toBeTruthy();
    }
    await expectNoA11yViolations(container, "settings, nothing to do");
  });

  const CHECKS = ["/v1/business-profile", READY, KYC, PLEDGE, DESK, "/v1/compliance/deletion-requests?limit=100", "/v1/call-complaints", "/v1/billing-address"];
  it.each(CHECKS)("is not said to be nothing while %s is on its way, or has failed", async (path) => {
    const { unmount } = await show({ [path]: stillLoading });
    await waitFor(() => expect(card("Do not call")?.textContent).toContain("No numbers"));
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText("Checking what needs you")).toBeTruthy();
    unmount();

    await show({ [path]: problem(500) });
    expect(await screen.findByRole("heading", { name: "We could not check everything" })).toBeTruthy();
    expect(screen.getByText(/^We could not check (your|the) /)).toBeTruthy();
    expect(screen.queryByText(NOTHING)).toBeNull();
  });

  it("counts a row for each thing, and each opens the thing", async () => {
    const { container } = await show({
      [READY]: OWED,
      [KYC]: { ...NOT_BEGUN, recorded: true, status: "not_started", entity_type: "llp", legal_business_name: "Saptak LLP", gst_registered: true },
      [PLEDGE]: UNPLEDGED,
      [DESK]: { ...NO_REQUESTS, items: [rightsRequest()], open: 1, overdue: 1 },
      "/v1/call-complaints": [complaint(), complaint({ id: "c2", status: "accepted" })],
      "/v1/billing-address": { ...BILLING_ADDRESS, problem: "bounced" },
    });
    expect(await needs("5 things need you")).toEqual([
      "2 agreements to accept",
      "3 steps left to verify",
      "1 data request is overdue",
      "1 complaint about your calls",
      "Billing emails do not arrive",
    ]);
    for (const line of ["No outgoing calls until you accept them", "Next: upload the business certificate", "Its 90 days ended 12 days ago", "Send proof by 9 Jan 2099"]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    const opens = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
    expect(opens("Read them: 2 agreements to accept")).toBe("/c/acme/agreements#accept");
    expect(opens("Go on: 3 steps left to verify")).toBe("/c/acme/verify-business#step-certificate");
    expect(opens("Answer it: 1 data request is overdue")).toBe("/c/acme/data-rights");
    expect(opens("Send proof: 1 complaint about your calls")).toBe("/c/acme/do-not-call");
    expect(opens("See it: Billing emails do not arrive")).toBe("#billing-address");
    expect(screen.queryByText(LEGAL_READY.verdict)).toBeNull();
    await expectNoA11yViolations(container, "settings, five things to do");
  });

  it("does not say calls wait for a new version whose notice still runs", async () => {
    const [terms, ...others] = LEGAL_READY.documents;
    await show({
      [READY]: { ...LEGAL_READY, outstanding_documents: 1, documents: [{ ...terms, state: "reacceptance_required", accept_by: "2027-01-20" }, ...others] },
    });
    expect(await needs("1 thing needs you")).toEqual(["1 agreement to accept"]);
    expect(screen.getByText("Accept it by 20 Jan 2027")).toBeTruthy();
    expect(screen.queryByText(/No outgoing calls until/)).toBeNull();
  });

  it("lists what else stops the calls and is the business's to put right, and not what is ours", async () => {
    const row = (rule: string, title: string, actor: "client" | "whyb") => ({ rule, title, reason: "r", actor, next_step: "Add credit on the Billing screen." });
    const { unmount } = await show({ [READY]: { ...LEGAL_READY, may_operate: false, verdict: "No.", blockers: [row("no_credits", "No calling credit left", "client")] } });
    expect(await needs("1 thing needs you")).toEqual(["No calling credit left"]);
    expect(screen.getByRole("link", { name: /^Open: No calling credit left/ }).getAttribute("href")).toBe("/c/acme/billing");
    unmount();

    await show({ [READY]: { ...LEGAL_READY, may_operate: false, verdict: "No.", blockers: [row("big_red_switch", "Outgoing calls are halted for every client", "whyb")] } });
    expect(await screen.findByRole("heading", { name: NOTHING })).toBeTruthy();
    expect(screen.getByText("Outgoing calls are halted for every client")).toBeTruthy();
    expect(screen.queryByText(LEGAL_READY.verdict)).toBeNull();
  });

  it("leaves out a request whose erasure is running: the server answers that one", async () => {
    const erasure = rightsRequest({ kind: "erasure" });
    await show({
      [DESK]: { ...NO_REQUESTS, items: [erasure], open: 1, overdue: 1 },
      "/v1/compliance/deletion-requests?limit=100": [{ id: "d1", status: "pending", subject_ref: erasure.subject_ref }],
    });
    expect(await screen.findByRole("heading", { name: NOTHING })).toBeTruthy();
    expect(screen.getByRole("link", { name: "1 data request open" })).toBeTruthy();
  });

  it("has nothing for staff to do that only an owner may, and says how each stands", async () => {
    await show({
      "/v1/me": STAFF_ME,
      [READY]: { ...OWED, can_accept: false },
      [KYC]: NOT_BEGUN,
      [PLEDGE]: UNPLEDGED,
      [DESK]: { ...NO_REQUESTS, items: [rightsRequest()], open: 1, overdue: 1 },
      "/v1/call-complaints": [complaint()],
      "/v1/copilot/consent": { status: "accepted", can_accept: false, can_withdraw: false, accepted_at: null, withdrawn_at: null },
    });
    expect(await screen.findByRole("heading", { name: NOTHING })).toBeTruthy();
    for (const line of ["2 agreements wait for the owner", "0 of 4 verification steps done", "1 data request open"]) {
      expect(screen.getByRole("link", { name: line })).toBeTruthy();
    }
    expect(screen.queryByText("Agreements accepted")).toBeNull();
    expect(screen.queryByRole("region", { name: "Billing address" })).toBeNull();
    expect(screen.getByText("Only an account owner can turn it off.")).toBeTruthy();
  });

  it("starts a business that has answered nothing with its details", async () => {
    const empty = businessProfileFixture();
    const { container } = await show({
      "/v1/business-profile": {
        ...empty,
        hours: [],
        branches: [],
        services: [],
        languages: [],
        setup: { ...empty.setup, steps: empty.setup.steps.map((step) => ({ ...step, state: "todo" as const })) },
      },
      [READY]: OWED,
      [KYC]: NOT_BEGUN,
      [PLEDGE]: UNPLEDGED,
      "/v1/appointments/settings": NO_BOOKINGS_PAGE,
      "/v1/own-words": ownWordsRead({ person: "person", people: "people" }),
      "/v1/billing-address": { ...BILLING_ADDRESS, address: null },
    });
    expect(await needs("Start with these 3")).toEqual(["Tell us about your business", "2 agreements to accept", "Verify your business"]);
    const missing = screen.getByRole("list", { name: "Not given yet" });
    expect(within(missing).getAllByRole("listitem").map((each) => each.textContent)).toEqual(["Opening hours", "Address", "What you offer", "Languages"]);
    expect(screen.getByText("0 of 8 answers given")).toBeTruthy();
    expect(card("Your words")?.textContent).toContain("People, bookings");
    await expectNoA11yViolations(container, "settings, the first day");
  });
});

describe("the cards", () => {
  it("open every page under Settings in the menu, and Business details", async () => {
    await show({ "/v1/appointments/settings": NO_BOOKINGS_PAGE });
    await screen.findByRole("heading", { name: NOTHING });
    const hrefs = new Set(screen.getAllByRole("link").map((link) => link.getAttribute("href")));
    const under = clientNavigation("acme").find((group) => group.heading === "Settings")!.items.slice(1).map((item) => item.href);
    for (const href of [...under, "/c/acme/settings/business"]) expect(hrefs).toContain(href);
    expect(under.map((href) => href.split("/").pop()).sort()).toEqual(SETTINGS_PAGES.filter((page) => page !== "business").sort());
  });

  it("say what each page holds now", async () => {
    await show({
      "/v1/invitations": [{ id: "i1", email: "a@example.com", role: "staff", expires_at: "2027-01-04T05:50:00Z" }],
      "/v1/team-alerts/contacts": {
        contacts: [
          { id: "a", channel: "email", address: "a@example.com", verified: true, whatsapp_account_id: null },
          { id: "b", channel: "email", address: "b@example.com", verified: false, whatsapp_account_id: null },
          // Confirmed, and its WhatsApp was disconnected since: it gets nothing.
          { id: "c", channel: "whatsapp", address: "+919000000111", verified: true, whatsapp_account_id: null },
        ],
        max_contacts: 10,
        whatsapp_accounts: [],
      },
    });
    await waitFor(() => expect(card("Team")?.textContent).toContain("2 people1 invited"));
    await waitFor(() => expect(card("Alerts")?.textContent).toContain("You and your team1 email address"));
    expect(card("Call notices")?.textContent).toBe("Call noticesAI noticeOnRecording noticeOff");
    expect(card("Do not call")?.textContent).toContain("No numbers");
    expect(card("Your words")?.textContent).toBe("Your wordsStudentsa studenttrial classes");
  });

  it("do not call the owner you where somebody else is reading, or there are two", async () => {
    const { unmount } = await show({ "/v1/me": STAFF_ME, "/v1/copilot/consent": { status: "accepted", can_accept: false, can_withdraw: false, accepted_at: null, withdrawn_at: null } });
    await waitFor(() => expect(card("Alerts")?.textContent).toContain("Only the owner hears"));
    unmount();
    await show({ "/v1/members": [{ id: "u1", name: "Kavya", role: "owner" }, { id: "u2", name: "Farah", role: "owner" }] });
    await waitFor(() => expect(card("Alerts")?.textContent).toContain("Only the owner hears"));
  });

  it("name no bookings for a business that takes none", async () => {
    await show({ "/v1/own-words": ownWordsRead({ person: "farmer", people: "farmers", takes_bookings: false }) });
    await waitFor(() => expect(card("Your words")?.textContent).toBe("Your wordsFarmersa farmer"));
  });

  it("show no figure for a read that failed, and say nothing of one this person may not see", async () => {
    await show({ "/v1/members": problem(403, { title: "Not allowed" }), "/v1/invitations": problem(403, { title: "Not allowed" }), "/v1/dnc?limit=500": problem(500), [KYC]: problem(500) });
    await waitFor(() => expect(card("Do not call")?.textContent).toBe("Do not callDid not load"));
    expect(card("Team")?.textContent).toBe("Team");
    expect(card("Verify your business")?.textContent).toBe("Verify your businessSo your agents can call people");
  });

  it("say how the papers stand, and that ours to check is not a step left", async () => {
    const { unmount } = await show({ [READY]: OWED, [DESK]: { ...NO_REQUESTS, open: 3 } });
    await waitFor(() => expect(card("Agreements")?.textContent).toContain("2 to accept"));
    expect(card("Data requests")?.textContent).toContain("3 open");
    expect(card("Verify your business")?.textContent).toContain("Verified");
    unmount();
    await show({ [KYC]: { ...VERIFIED, status: "in_review", is_verified: false, documents: [CERTIFICATE] } });
    await waitFor(() => expect(card("Verify your business")?.textContent).toContain("In review"));
    expect(await screen.findByRole("link", { name: "We are checking your business" })).toBeTruthy();
  });
});

describe("Pip's card", () => {
  const CONSENT = "/v1/copilot/consent";
  const ON = { status: "accepted", can_accept: false, can_withdraw: true, accepted_at: "2026-12-01T06:00:00Z", withdrawn_at: null };
  const OFF = { status: "withdrawn", can_accept: true, can_withdraw: false, accepted_at: null, withdrawn_at: "2026-12-30T06:00:00Z" };
  const pip = () => screen.findByRole("region", { name: "Pip" });

  it("turns it off where our Terms say, after saying what that means, and on again", async () => {
    const { calls } = await show({ [CONSENT]: ON, [`POST ${CONSENT}/withdraw`]: OFF });
    expect((await pip()).textContent).toMatch(/^PipOnFor everyone on this account, since 1 Dec/);
    const press = screen.getByRole("button", { name: "Turn Pip off" });
    fireEvent.click(press);
    const question = screen.getByRole("group", { name: "Turn Pip off for everyone?" });
    expect(document.activeElement).toBe(question);
    expect(question.textContent).toContain("nobody here can ask it anything and no new task or routine runs. What it already did stays.");
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Turn Pip off" })));
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Turn Pip off" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn Pip off" }));
    expect(await screen.findByRole("button", { name: "Turn Pip on" })).toBeTruthy();
    expect((await pip()).textContent).toMatch(/^PipOff/);
  });

  it("says a refusal in the card, and leaves Pip on", async () => {
    await show({ [CONSENT]: ON, [`POST ${CONSENT}/withdraw`]: problem(503, { title: "Try again in a moment" }) });
    await pip();
    fireEvent.click(screen.getByRole("button", { name: "Turn Pip off" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn Pip off" }));
    expect(await screen.findByText("Try again in a moment")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Turn Pip off for everyone?" })).toBeTruthy();
  });

  it("leads an owner to the terms it waits for", async () => {
    await show({ [CONSENT]: { ...OFF, status: "terms_due", withdrawn_at: null } });
    expect((await pip()).textContent).toContain("Accept our terms to use Pip.");
    expect(screen.getByRole("link", { name: "Read and accept" }).getAttribute("href")).toBe("/c/acme/agreements");
  });
});

describe("the hours on the sign", () => {
  const WEEK: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const open = (opens: string, closes: string, ...days: Weekday[]): DayHours[] => days.map((day) => ({ day, opens, closes, closed: false }));
  const shut = (...days: Weekday[]): DayHours[] => days.map((day) => ({ day, closed: true }));

  it.each<[string | null, DayHours[]]>([
    [null, []],
    ["10am to 8pm, every day", open("10:00", "20:00", ...WEEK)],
    ["24 hours, every day", open("00:00", "23:59", ...WEEK)],
    ["10am to 8pm, closed on Sunday", [...open("10:00", "20:00", ...WEEK.slice(0, 6)), ...shut("sun")]],
    ["9am to 5pm, closed on Sat and Sun", [...open("09:00", "17:00", ...WEEK.slice(0, 5)), ...shut("sat", "sun")]],
    ["Mon to Fri 9am to 6pm, Sat 9am to 1pm, closed on Sunday", [...open("09:00", "18:00", ...WEEK.slice(0, 5)), ...open("09:00", "13:00", "sat"), ...shut("sun")]],
    ["Closed every day", shut(...WEEK)],
    // A day without an answer is not a closed day.
    ["9am to 6pm, 6 days not set", open("09:00", "18:00", "mon")],
    ["Different hours on different days", WEEK.flatMap((day, at) => open(`0${at + 1}:00`, "20:00", day))],
  ])("read %s", (line, hours) => expect(hoursLine(hours)).toBe(line));
});
