import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { YourWordsScreen } from "@/app/c/[slug]/settings/your-words/YourWordsScreen";

import { OWNER_ME } from "./fixtures/sharedReads";
import { PLATFORM_LEAD_STAGES, ownWordsRead, problem, renderClientPage, type Routes } from "./harness";

/** Settings, Your words (D-1334): what the business calls its people, its bookings and their stages. */

const CLINIC = ownWordsRead({
  person: "patient",
  people: "patients",
  booking: "appointment",
  bookings: "appointments",
  suggested: { person: "patient", people: "patients", booking: "appointment", bookings: "appointments" },
  takes_bookings: true,
});

const CLINIC_STAGES: Record<string, string> = {
  contacted: "Spoken to",
  interested: "Wants a visit",
  hot: "Booked",
  won: "Visited",
  lost: "Not coming",
};

function stages(named: Record<string, string> = {}, digest = "stages-1") {
  return {
    digest,
    stages: PLATFORM_LEAD_STAGES.stages.map((stage) => {
      const suggested = CLINIC_STAGES[stage.key];
      const usual = suggested ?? stage.label;
      return { key: stage.key, label: named[stage.key] ?? usual, default_label: usual, named: Object.hasOwn(named, stage.key), suggested: suggested !== undefined };
    }),
  };
}

const open = (routes: Routes = {}, client?: QueryClient) =>
  renderClientPage(<YourWordsScreen />, { "/v1/me": OWNER_ME, "/v1/own-words": CLINIC, "/v1/lead-stages": stages(), ...routes }, "acme", client);

const sent = (calls: { method: string; path: string; body?: string | null }[], path: string) =>
  calls.filter((call) => call.method === "PUT" && call.path === path).map((call) => JSON.parse(call.body ?? "{}"));

/** What is set now, as the button says it after its own name. */
const setNow = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent;

describe("Your words", () => {
  beforeEach(() => window.localStorage.clear());

  it("shows each word and each stage as the business reads them, filled in from its details", async () => {
    await open();
    const words = await screen.findByRole("region", { name: "What you call them" });
    for (const [word, reads] of [["Everyone", "Patients"], ["One person", "A patient"], ["A booking", "Appointment"]] as const) {
      expect(setNow(within(words).getByRole("button", { name: `Change: ${word}` })), word).toBe(reads);
    }
    expect(words.textContent).toContain("Add a patient");
    expect(words.textContent).toContain("Add an appointment");
    const theirs = screen.getByRole("region", { name: "Their stages" });
    const read = ["First call or message", "You have talked", "Shows interest", "Has a booking", "Came", "Said no"].map(
      (meaning) => within(theirs).getByRole("button", { name: `Change: ${meaning}` }).textContent,
    );
    expect(read).toEqual(["New", "Spoken to", "Wants a visit", "Booked", "Visited", "Not coming"]);
    expect(screen.getByText(/Filled in from your business details/)).toBeTruthy();
  });

  it("changes one and many together, sends only what changed, and says how it will read", async () => {
    const theirs = ownWordsRead({ ...CLINIC, person: "guest", people: "guests", owner_set: ["person", "people"] });
    const { calls } = await open({ "PUT /v1/own-words": theirs });
    fireEvent.click(await screen.findByRole("button", { name: "Change: Everyone" }));
    const form = screen.getByRole("form", { name: "Everyone" });
    expect(document.activeElement).toBe(within(form).getByLabelText("Everyone"));
    fireEvent.change(within(form).getByLabelText("Everyone"), { target: { value: "Guests" } });
    fireEvent.change(within(form).getByLabelText("One person"), { target: { value: "Guest" } });
    expect(within(form).getByText("It will read: “Guests”, “Choose guests”, “Add a guest”.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent(calls, "/v1/own-words")).toEqual([{ person: "guest", people: "guests" }]));
    await waitFor(() => expect(setNow(screen.getByRole("button", { name: "Change: Everyone" }))).toBe("Guests"));
    expect(screen.queryByRole("form", { name: "Everyone" })).toBeNull();
    expect(screen.queryByText(/Filled in from your business details/)).toBeNull();
  });

  it("puts the suggested word back", async () => {
    const theirs = ownWordsRead({ ...CLINIC, booking: "slot", bookings: "slots", owner_set: ["booking", "bookings"] });
    const { calls } = await open({ "/v1/own-words": theirs, "PUT /v1/own-words": CLINIC });
    fireEvent.click(await screen.findByRole("button", { name: "Change: A booking" }));
    fireEvent.click(screen.getByRole("button", { name: "Use “Appointment” again" }));
    await waitFor(() => expect(sent(calls, "/v1/own-words")).toEqual([{ booking: null, bookings: null }]));
    await waitFor(() => expect(setNow(screen.getByRole("button", { name: "Change: A booking" }))).toBe("Appointment"));
  });

  it("keeps what was typed beside a refusal", async () => {
    await open({
      "PUT /v1/own-words": problem(422, {
        type: "https://whybvoice.com/problems/own_word_refused",
        title: "This word cannot be used",
        status: 422,
        kind: "validation",
        detail: "Use letters only, like the word you say every day.",
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change: One person" }));
    fireEvent.change(within(screen.getByRole("form", { name: "One person" })).getByLabelText("One person"), { target: { value: "p4tient" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Use letters only/)).toBeTruthy();
    expect(screen.getByDisplayValue("p4tient")).toBeTruthy();
  });

  it("names a stage from the business's own results, and sends the others as they are", async () => {
    const { calls } = await open({
      "/v1/lead-stages": stages({ won: "Treated" }),
      "/v1/lead-stages/suggestions": { suggestions: [{ key: "hot", names: ["Slot given"] }] },
      "PUT /v1/lead-stages": stages({ hot: "Slot given", won: "Treated" }, "stages-2"),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change: Has a booking" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Slot given" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sent(calls, "/v1/lead-stages")).toEqual([
        { labels: { new: "", contacted: "", interested: "", hot: "Slot given", won: "Treated", lost: "" }, expected_digest: "stages-1" },
      ]),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Change: Has a booking" }).textContent).toBe("Slot given"));
  });

  it("puts what was typed onto names somebody else changed meanwhile", async () => {
    let elsewhere = false;
    let refused = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { calls } = await open(
      {
        "/v1/lead-stages": () => (elsewhere ? stages({ won: "Treated" }, "stages-2") : stages()),
        "PUT /v1/lead-stages": () => {
          if (refused) return stages({ hot: "Fixed", won: "Treated" }, "stages-3");
          refused = true;
          return problem(409, {
            type: "https://whybvoice.com/problems/stage_names_changed_elsewhere",
            title: "Conflict",
            status: 409,
            kind: "conflict",
            detail: "Someone else changed these stage names while you were editing.",
          });
        },
      },
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change: Has a booking" }));
    fireEvent.change(screen.getByLabelText("Name of this stage"), { target: { value: "Fixed" } });
    elsewhere = true;
    await act(async () => void (await client.invalidateQueries({ queryKey: ["lead-stages"] })));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Someone else changed these stage names/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    await waitFor(() => expect(screen.queryByText(/Someone else changed these stage names/)).toBeNull());
    expect(screen.getByDisplayValue("Fixed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent(calls, "/v1/lead-stages")).toHaveLength(2));
    expect(sent(calls, "/v1/lead-stages")[1]).toEqual({
      labels: { new: "", contacted: "", interested: "", hot: "Fixed", won: "Treated", lost: "" },
      expected_digest: "stages-2",
    });
  });

  it("does not say it filled anything in for a business it knows nothing of", async () => {
    const neutral = { person: "person", people: "people", booking: "booking", bookings: "bookings" };
    await open({ "/v1/own-words": ownWordsRead({ ...neutral, suggested: neutral }), "/v1/lead-stages": PLATFORM_LEAD_STAGES });
    await screen.findByRole("button", { name: "Change: You have talked" });
    expect(screen.queryByText(/Filled in from your business details/)).toBeNull();
  });

  it("is read only for staff, and asks for no suggestions", async () => {
    const { calls } = await open({ "/v1/me": { ...OWNER_ME, permissions: ["org:read", "leads:read"] } });
    const words = await screen.findByRole("region", { name: "What you call them" });
    expect(within(words).getAllByText("Patients").length).toBeGreaterThan(0);
    expect(within(words).queryByRole("button", { name: /^Change/ })).toBeNull();
    expect(calls.some((call) => call.path === "/v1/lead-stages/suggestions")).toBe(false);
  });

  it("speaks of a goal where the business books nobody in", async () => {
    await open({ "/v1/own-words": ownWordsRead(), "/v1/lead-stages": PLATFORM_LEAD_STAGES });
    expect((await screen.findByRole("button", { name: "Change: A call reached your goal" })).textContent).toBe("Goal reached");
    expect(screen.getByRole("button", { name: "Change: All done" }).textContent).toBe("Won");
  });
});
