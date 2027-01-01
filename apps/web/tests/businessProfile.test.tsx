import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SetupWizard } from "@/app/c/[slug]/settings/business/SetupWizard";
import { SetupChecklist } from "@/app/c/[slug]/SetupChecklist";
import { BusinessProfileScreen } from "@/app/c/[slug]/settings/business/BusinessProfileScreen";
import {
  draftFromProfile,
  putOntoLatest,
  rebaseEdit,
  stepCopy,
  storedProfile,
  toPatch,
  type BusinessProfile,
} from "@/lib/api/businessProfile";

import { NEUTRAL_WORDING, profileDigests } from "./businessProfileFixture";
import { problem, renderClientPage } from "./harness";
import { everyRowOpen, openAnswer } from "./rows";

/**
 * The client's business profile (D-695): the setup wizard, the Business details screen
 * and the wire mapping between them. What matters is that a step saves only its own topic,
 * that "closed" and "not answered" stay different answers, that prices stay the digits
 * typed, and that every step can be skipped.
 */

everyRowOpen();

const OWNER = {
  realm: "client",
  user_id: "u1",
  tenant_id: "t1",
  org_slug: "acme",
  role: "owner",
  permissions: ["org:read", "org:manage", "agents:read"],
  impersonating: false,
  withheld_acts: [],
};

const STEPS = ["hours", "branches", "services", "faqs", "staff", "booking", "contacts", "languages"] as const;

function profile(over: Partial<BusinessProfile> = {}): BusinessProfile {
  return {
    business_name: "Sunrise Dental",
    legal_name: null,
    wording: NEUTRAL_WORDING,
    hours: [
      { day: "mon", opens: "09:30", closes: "18:00", closed: false },
      { day: "sun", opens: null, closes: null, closed: true },
    ],
    branches: [{ label: "Main", address: "12 MG Road, Hyderabad" }],
    services: [{ name: "Root canal", price_inr: "8000", notes: null }],
    faqs: [],
    staff: [],
    booking_rules: null,
    facts: [],
    fact_slots: [],
    contacts: [{ id: "c1", label: "Reception", phone_e164: "+919000000123", note: null }],
    languages: ["te-IN"],
    digests: profileDigests(),
    setup: {
      steps: STEPS.map((id) => ({ id, state: "todo" as const })),
      started: true,
      dismissed: false,
      complete: false,
      on_dashboard: true,
      nudges: [],
    },
    blockers: [],
    required_steps: ["hours", "branches", "services", "contacts"],
    updated_at: null,
    agents_updated: null,
    ...over,
  };
}

describe("the wire mapping", () => {
  it("sends a contact's mobile as E.164 however it was typed (journey audit E10)", () => {
    const telugu = [..."9876543210"].map((d) => String.fromCodePoint(0x0c66 + Number(d))).join("");
    const draft = draftFromProfile(profile());
    for (const typed of ["98765 43210", telugu]) {
      const contacts = [{ ...draft.escalation_contacts[0], phone_e164: typed }];
      const patch = toPatch({ ...draft, escalation_contacts: contacts }, "contacts");
      expect(patch.contacts?.[0]?.phone_e164).toBe("+919876543210");
    }
  });

  it("brings untouched steps up to a newer profile and keeps the edited ones", () => {
    // The wizard left open while a contact is added elsewhere: saving the untouched Contacts
    // step from the first copy deleted that contact.
    const first = storedProfile(profile());
    const typing = { draft: { ...first.draft, booking_rules: "Call to book." }, began: first };
    const newer = storedProfile(
      profile({
        booking_rules: "Book on WhatsApp.",
        contacts: [
          { id: "c1", label: "Reception", phone_e164: "+919000000123", note: null },
          { id: "c2", label: "Owner", phone_e164: "+919000000124", note: null },
        ],
        digests: profileDigests("2"),
      }),
    );
    const { draft: rebased, began } = rebaseEdit(typing, newer);
    expect(toPatch(rebased, "contacts").contacts?.map((c) => c.id)).toEqual(["c1", "c2"]);
    // The part being typed in keeps the version it began from; the others move on.
    expect(began.digests.contacts).toBe("contacts-2");
    expect(began.digests.booking_rules).toBe("booking_rules-1");
    expect(rebased.booking_rules).toBe("Call to book.");
  });

  it("puts an edit onto the answers somebody else saved, whatever the part", () => {
    const began = storedProfile(profile({ booking_rules: "No refunds", languages: ["te-IN", "en-IN"] }));
    const [person] = began.draft.escalation_contacts;
    const mine = {
      began,
      draft: {
        ...began.draft,
        business_hours: began.draft.business_hours.map((day) => (day.day === "mon" ? { ...day, opens: "10:00" } : day)),
        booking_rules: "No refunds\nPay first",
        languages: ["te-IN" as const],
        escalation_contacts: [
          { ...person, hours: "Till 6" },
          { id: null, name: "Owner", phone_e164: "90000 00124", hours: "" },
        ],
      },
    };
    const latest = storedProfile(
      profile({
        hours: [{ day: "mon", opens: "09:30", closes: "20:00", closed: false }],
        booking_rules: "No refunds\nCarry your bill",
        languages: ["te-IN", "en-IN", "hi-IN"],
        contacts: [
          { id: "c2", label: "Boss", phone_e164: "+919000000124", note: null },
          { id: "c3", label: "Nurse", phone_e164: "+919000000125", note: null },
        ],
        digests: profileDigests("2"),
      }),
    );
    // A changed day is one answer: never one side's opening with the other's closing.
    expect(putOntoLatest(mine, latest, "hours").draft.business_hours[0]).toMatchObject({ opens: "10:00", closes: "18:00" });
    expect(putOntoLatest(mine, latest, "booking").draft.booking_rules).toBe("No refunds\nPay first\nCarry your bill");
    expect(putOntoLatest(mine, latest, "languages").draft.languages).toEqual(["te-IN", "hi-IN"]);
    const people = putOntoLatest(mine, latest, "contacts");
    expect(people.draft.escalation_contacts.map((row) => [row.id, row.name, row.hours])).toEqual([
      // Deleted there while being changed here: added again, as a new person.
      [null, "Reception", "Till 6"],
      ["c2", "Owner", ""],
      ["c3", "Nurse", ""],
    ]);
    expect(people.began.digests).toEqual({ ...profileDigests("1"), contacts: "contacts-2" });
  });

  it("keeps closed apart from not answered", () => {
    const draft = draftFromProfile(profile());
    const tue = draft.business_hours.find((day) => day.day === "tue");
    const sun = draft.business_hours.find((day) => day.day === "sun");
    expect(tue).toMatchObject({ opens: "", closes: "", closed: false });
    expect(sun?.closed).toBe(true);
    const patch = toPatch(draft, "hours");
    expect(patch.hours?.map((day) => day.day)).toEqual(["mon", "sun"]);
  });

  it("sends only the topic of the step being saved", () => {
    const draft = draftFromProfile(profile());
    expect(Object.keys(toPatch(draft, "services"))).toEqual(["services"]);
    expect(Object.keys(toPatch(draft, "contacts"))).toEqual(["contacts"]);
  });

  it("sends a price as the digits typed and keeps a contact's identity", () => {
    const draft = draftFromProfile(profile());
    draft.services[0].price_inr = "1500.50";
    expect(toPatch(draft, "services").services?.[0].price_inr).toBe("1500.50");
    expect(toPatch(draft, "contacts").contacts?.[0].id).toBe("c1");
  });

  it("takes a price as people write one, and leaves anything else for the server to refuse", () => {
    const draft = draftFromProfile(profile());
    const sent = (typed: string) => {
      draft.services[0].price_inr = typed;
      return toPatch(draft, "services").services?.[0].price_inr;
    };
    for (const typed of ["1,500", "₹1,500", "Rs. 1500/-", "1 500 only"]) expect(sent(typed)).toBe("1500");
    expect(sent("1500 to 2000")).toBe("1500 to 2000");
    expect(sent(" ")).toBeNull();
  });

  it("lets a business with one place leave its name out, and asks for it once there are two", () => {
    const draft = draftFromProfile(profile());
    draft.branches = [{ label: "", address: "12 MG Road" }];
    expect(toPatch(draft, "branches").branches?.[0].label).toBe("Main");
    draft.branches.push({ label: "Kukatpally", address: "4 Main Road" });
    expect(toPatch(draft, "branches").branches?.[0].label).toBe("");
  });

  it("says where a day off goes, beside the opening hours of either mode", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=hours");
    await renderClientPage(<SetupWizard />, { "/v1/me": OWNER, "/v1/business-profile": profile() });
    expect((await screen.findByRole("link", { name: "Add the day" })).getAttribute("href")).toContain(
      "/lead-sources#calling-hours",
    );
  });

  it("puts the typing in the row Add just gave", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=faqs");
    await renderClientPage(<SetupWizard />, { "/v1/me": OWNER, "/v1/business-profile": profile() });
    fireEvent.click(await screen.findByRole("button", { name: "Add a question" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Question"));
  });

  it("drops rows nobody typed in", () => {
    const draft = draftFromProfile(profile());
    draft.faqs.push({ question: "", answer: "" });
    expect(toPatch(draft, "faqs").faqs).toEqual([]);
  });

  it("asks the business type's facts and keeps the owner's own beside them", () => {
    const draft = draftFromProfile(
      profile({
        fact_slots: [
          { key: "delivery_areas", label: "Delivery areas", hint: "Where you deliver." },
          { key: "returns", label: "Returns and exchanges", hint: "Whether you take things back." },
        ],
        facts: [
          { slot: "delivery_areas", label: "Delivery areas", value: "Within 5 km" },
          { slot: null, label: "App link", value: "Search our name in the app store" },
        ],
      }),
    );
    expect(draft.facts.map((row) => [row.label, row.value, row.fixed])).toEqual([
      ["Delivery areas", "Within 5 km", true],
      ["Returns and exchanges", "", true],
      ["App link", "Search our name in the app store", false],
    ]);
    // An unanswered slot is not sent; only the facts section is.
    const patch = toPatch(draft, "facts");
    expect(Object.keys(patch)).toEqual(["facts"]);
    expect(patch.facts).toEqual([
      { slot: "delivery_areas", label: "Delivery areas", value: "Within 5 km" },
      { slot: null, label: "App link", value: "Search our name in the app store" },
    ]);
  });

  it("keeps a fact whose slot the business type no longer asks for", () => {
    const draft = draftFromProfile(
      profile({ facts: [{ slot: "batches", label: "Batch timings", value: "6 to 8 pm" }] }),
    );
    expect(draft.facts).toEqual([
      { slot: "batches", label: "Batch timings", value: "6 to 8 pm", fixed: false, hint: "" },
    ]);
  });

  it("says the languages are where new agents start, not a change to existing ones (D-815)", () => {
    const hint = stepCopy("languages").hint;
    expect(hint).toContain("New agents start out replying in these");
    expect(hint).toContain("Agents you already have keep theirs");
  });
});

describe("the setup wizard", () => {
  it("asks one topic at a time and lets a step be skipped", async () => {
    const { calls } = await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
      "/v1/business-profile/setup": profile(),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    fireEvent.click(await screen.findByRole("button", { name: /Skip/ }));
    await waitFor(() => {
      const skip = calls.find((call) => call.method === "POST" && call.path === "/v1/business-profile/setup");
      expect(skip).toBeTruthy();
      expect(JSON.parse(skip?.body ?? "{}")).toEqual({ action: "skip", step: "hours" });
    });
    await screen.findByRole("heading", { name: "Branches and address" });
  });

  it("saves only the step's own topic and moves on", async () => {
    const { calls } = await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
      "PATCH /v1/business-profile": profile(),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    const save = screen.getByRole("button", { name: "Save and continue" });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => {
      const patch = calls.find((call) => call.method === "PATCH");
      expect(patch).toBeTruthy();
      expect(Object.keys(JSON.parse(patch?.body ?? "{}"))).toEqual(["hours", "expected_digests"]);
    });
    await screen.findByRole("heading", { name: "Branches and address" });
  });

  it("lets go of the unsaved-changes guard once a step saves, though the server tidied it", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business/setup?step=services");
    const { calls } = await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
      // Stored trimmed, as the server stores every name.
      "PATCH /v1/business-profile": profile({ services: [{ name: "Scaling", price_inr: "8000", notes: null }] }),
    });
    await screen.findByRole("heading", { name: "What you offer" });
    const name = document.getElementById("profile-services-0-name") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Scaling " } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    await screen.findByRole("heading", { name: "Common questions" });
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });

  it("refuses a day with only one time before anything is sent", async () => {
    const { calls } = await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ hours: [] }),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    // Named with its day: seven boxes each called "Opens" say nothing to a screen reader.
    const opens = screen.getByLabelText("Tuesday, opens") as HTMLInputElement;
    fireEvent.change(opens, { target: { value: "09:00" } });
    // Half a day is not a mistake while it is being typed; asking to save it is.
    expect(screen.queryByText("Give both times, or tick Closed.")).toBeNull();
    // Nor on the way to the button: the message would push it from under the press.
    fireEvent.blur(opens, { relatedTarget: screen.getByRole("button", { name: "Save and continue" }) });
    expect(screen.queryByText("Give both times, or tick Closed.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findAllByText("Give both times, or tick Closed.")).toHaveLength(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("profile-business_hours-tue-closes")),
    );
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("marks the steps the server says an agent needs before it takes calls (D-838)", async () => {
    await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      // No agent answers calls or hands them over, so people who take calls are not needed.
      "/v1/business-profile": profile({ required_steps: ["hours", "branches", "services"] }),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    expect(screen.getByText("Needed for calls")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /People who take calls/ }));
    await screen.findByRole("heading", { name: "People who take calls" });
    expect(screen.queryByText("Needed for calls")).toBeNull();
  });
});

describe("the business profile screen", () => {
  it("says each missing fact once, on the card that is marked and answers it", async () => {
    const { container } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({
        services: [],
        blockers: [{ code: "service_missing", step: "services", message: "Add at least one thing you offer." }],
      }),
    });
    expect(await screen.findAllByText("Add at least one thing you offer.")).toHaveLength(1);
    const card = container.querySelector("#answers-services") as HTMLElement;
    expect(card.textContent).toContain("Add at least one thing you offer.");
    expect(within(card).getByText("Needed")).toBeTruthy();
    // Only what the server calls needed is marked, and the sign counts the same.
    expect(screen.getAllByText("Needed")).toHaveLength(1);
    expect(screen.getByText("Your agents need the one marked Needed to take calls.")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Add one: what you offer" }));
    expect(within(card).getByRole("button", { name: /^Add a/ })).toBeTruthy();
    expect(container.textContent).toContain("Sunrise Dental");
  });

  it("keeps what is being typed in one section while another section's save lands", async () => {
    const { container } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
      "PATCH /v1/business-profile": profile({
        branches: [{ label: "Main", address: "14 MG Road, Hyderabad" }],
      }),
    });
    await openAnswer("branches");
    await openAnswer("booking");
    const textboxesOf = (id: string) => within(container.querySelector(`#answers-${id} form`) as HTMLElement).getAllByRole("textbox");
    const address = textboxesOf("branches").find(
      (box) => (box as HTMLInputElement).value === "12 MG Road, Hyderabad",
    ) as HTMLInputElement;
    fireEvent.change(address, { target: { value: "14 MG Road, Hyderabad" } });
    fireEvent.submit(container.querySelector("#answers-branches form") as HTMLFormElement);
    // Before the save answers, the owner is already typing in another section.
    const other = textboxesOf("booking")[0] as HTMLInputElement | HTMLTextAreaElement;
    fireEvent.change(other, { target: { value: "Walk-ins before noon only" } });
    await screen.findByText("Saved. Your agents use this now.");
    expect((textboxesOf("booking")[0] as HTMLInputElement).value).toBe("Walk-ins before noon only");
  });

  it("marks the row a refusal is about when an empty row stood above it", async () => {
    const { container } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ services: [] }),
      "PATCH /v1/business-profile": problem(422, {
        title: "Check this",
        fields: [{ field: "services.0.price_inr", message: "Use digits only." }],
      }),
    });
    await openAnswer("services");
    const section = () => container.querySelector("#answers-services form") as HTMLFormElement;
    const button = within(section()).getByRole("button", { name: /^Add / });
    fireEvent.click(button);
    fireEvent.click(button);
    const names = within(section()).getAllByRole("textbox");
    fireEvent.change(names[names.length / 2], { target: { value: "Cleaning" } });
    fireEvent.submit(section());
    await screen.findByText("Use digits only.");
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true"));
    expect(within(section()).getAllByRole("textbox")).toHaveLength(names.length / 2);
    expect((within(section()).getAllByRole("textbox")[0] as HTMLTextAreaElement).value).toBe("Cleaning");
  });

  it("goes to the marked box however long the screen takes to draw the mark", async () => {
    // A frame that comes before the mark is drawn, as on a slow phone.
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
      frame(0);
      return 0;
    });
    const { container } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ services: [] }),
      "PATCH /v1/business-profile": problem(422, {
        title: "Check this",
        fields: [{ field: "services.0.price_inr", message: "Use digits only." }],
      }),
    });
    await openAnswer("services");
    const section = () => container.querySelector("#answers-services form") as HTMLFormElement;
    fireEvent.click(within(section()).getByRole("button", { name: /^Add / }));
    fireEvent.change(within(section()).getAllByRole("textbox")[0], { target: { value: "Cleaning" } });
    fireEvent.submit(section());
    await screen.findByText("Use digits only.");
    expect(document.activeElement).toBe(within(section()).getByLabelText(/₹/));
  });

  it("says a refused row in the box's own words, and each once", async () => {
    const { container } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ services: [] }),
      "PATCH /v1/business-profile": problem(422, {
        title: "Check what you entered",
        detail:
          "Services item 1 name needs to be at least 1 character. Services item 1 price inr is not in the form we can accept.",
        fields: [
          { field: "services.0.name", message: "Services item 1 name needs to be at least 1 character." },
          { field: "services.0.price_inr", message: "Services item 1 price inr is not in the form we can accept." },
        ],
      }),
    });
    await openAnswer("services");
    const section = () => container.querySelector("#answers-services form") as HTMLFormElement;
    fireEvent.click(within(section()).getByRole("button", { name: /^Add / }));
    fireEvent.change(within(section()).getByLabelText(/₹/), { target: { value: "four hundred" } });
    fireEvent.submit(section());
    expect(await screen.findByText("Use digits only, like 400 or 99.50.")).toBeTruthy();
    expect(screen.getByText("Fill this in, or remove the row.")).toBeTruthy();
    expect(screen.getByText("Fix what is marked, then try again.")).toBeTruthy();
    expect(container.textContent).not.toContain("item 1");
  });

  it("does not call an empty answer done", async () => {
    const done = profile();
    done.setup = { ...done.setup, steps: STEPS.map((id) => ({ id, state: "done" as const })) };
    const { container } = await renderClientPage(<BusinessProfileScreen />, { "/v1/me": OWNER, "/v1/business-profile": done });
    await screen.findByText("8 of 8 answers given");
    const card = (id: string) => container.querySelector(`#answers-${id}`) as HTMLElement;
    expect(within(card("booking")).queryByRole("img", { name: "Done" })).toBeNull();
    expect(within(card("booking")).getByRole("button", { name: /^Write them/ })).toBeTruthy();
    // Five days of the week have no answer, whatever the count says.
    expect(within(card("hours")).queryByRole("img", { name: "Done" })).toBeNull();
    expect(within(card("hours")).getAllByText("Not set")).toHaveLength(5);
    expect(within(card("branches")).getByRole("img", { name: "Done" })).toBeTruthy();
  });

  it("follows a newer profile where nothing was typed, so an old answer is never put back", async () => {
    let answer = profile();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(
      <BusinessProfileScreen />,
      { "/v1/me": OWNER, "/v1/business-profile": () => answer },
      "acme",
      client,
    );
    await openAnswer("branches");
    await screen.findByDisplayValue("12 MG Road, Hyderabad");
    answer = profile({ branches: [{ label: "Main", address: "14 MG Road, Hyderabad" }] });
    await act(() => client.invalidateQueries({ queryKey: ["business-profile"] }));
    await screen.findByDisplayValue("14 MG Road, Hyderabad");
    expect(screen.queryByText("Not saved yet.")).toBeNull();
  });

  it("shows the business type's facts under their own names, and saves only them", async () => {
    const { calls } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({
        fact_slots: [{ key: "batches", label: "Batch timings", hint: "When batches or classes run." }],
      }),
      "PATCH /v1/business-profile": profile({
        fact_slots: [{ key: "batches", label: "Batch timings", hint: "When batches or classes run." }],
        facts: [{ slot: "batches", label: "Batch timings", value: "Evenings, 6 to 8" }],
      }),
    });
    await openAnswer("facts");
    const box = await screen.findByLabelText("Batch timings");
    fireEvent.change(box, { target: { value: "Evenings, 6 to 8" } });
    const section = box.closest("form") as HTMLFormElement;
    fireEvent.submit(section);
    await waitFor(() => {
      const patch = calls.find((call) => call.method === "PATCH");
      expect(JSON.parse(patch?.body ?? "null")).toEqual({
        facts: [{ slot: "batches", label: "Batch timings", value: "Evenings, 6 to 8" }],
        expected_digests: { facts: "facts-1" },
      });
    });
  });

  it("asks the same facts one at a time, where the dashboard's next steps resume", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=hours");
    await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
    });
    expect(await screen.findByRole("heading", { name: "Opening hours" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "One at a time" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Your business")).toBeNull();
  });

  it("lets a shop that shuts in the afternoon give both its openings, and copy them", async () => {
    const { calls } = await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ hours: [{ day: "mon", opens: "10:00", closes: "13:00", closed: false }] }),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    // One small offer, on the first open day; the others get theirs once they are worked on.
    fireEvent.click(screen.getByRole("button", { name: /Add a second opening/ }));
    const again = screen.getByLabelText("Monday, opens again");
    const until = screen.getByLabelText("Monday, closes for the day");
    fireEvent.change(until, { target: { value: "21:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Give both times of the second opening, or remove it.")).toBeTruthy();
    fireEvent.change(again, { target: { value: "12:30" } });
    expect(await screen.findByText("The two openings overlap. The second starts after the first has closed.")).toBeTruthy();
    expect(again.getAttribute("aria-invalid")).toBe("true");
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    fireEvent.change(again, { target: { value: "17:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy Monday to every day" }));
    expect((screen.getByLabelText("Saturday, opens again") as HTMLInputElement).value).toBe("17:00");
    fireEvent.click(screen.getByRole("button", { name: /Remove the second opening\s*on Sunday/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    const sent = JSON.parse(calls.find((call) => call.method === "PATCH")!.body!).hours;
    expect(sent).toHaveLength(7);
    expect(sent[0]).toEqual({ day: "mon", closed: false, opens: "10:00", closes: "21:00", shut_from: "13:00", opens_again: "17:00" });
    expect(sent[6]).toEqual({ day: "sun", closed: false, opens: "10:00", closes: "13:00" });
  });

  it("says when a closing time is the next morning, which 07:00 chosen for 7pm is", async () => {
    await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ hours: [{ day: "mon", opens: "09:00", closes: "19:00", closed: false }] }),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    const closes = screen.getByLabelText("Monday, closes");
    expect(screen.queryByText(/past midnight/)).toBeNull();
    fireEvent.change(closes, { target: { value: "07:00" } });
    expect(screen.getByText("Open past midnight, until 7am the next day.")).toBeTruthy();
    fireEvent.change(closes, { target: { value: "00:00" } });
    expect(screen.queryByText(/past midnight/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open 24 hours, every day" }));
    expect(screen.queryByText(/past midnight/)).toBeNull();
  });

  it("offers a second opening to nobody without hours, and reads a saved one back", async () => {
    const day = { day: "tue", opens: "10:00", closes: "21:00", shut_from: "13:00", opens_again: "17:00", closed: false } as const;
    const draft = draftFromProfile(profile({ hours: [day] }) as never);
    expect(draft.business_hours[1]).toEqual({
      day: "tue",
      closed: false,
      opens: "10:00",
      closes: "13:00",
      again: { opens: "17:00", closes: "21:00" },
    });
    expect(toPatch(draft, "hours").hours).toEqual([day]);
    await renderClientPage(<SetupWizard />, { "/v1/me": OWNER, "/v1/business-profile": profile({ hours: [] }) });
    await screen.findByRole("heading", { name: "Opening hours" });
    expect(screen.queryByRole("button", { name: /second opening/ })).toBeNull();
  });

  it("lets a place that never closes answer its hours in one press", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=hours");
    await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({ hours: [{ day: "sun", opens: null, closes: null, closed: true }] }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Open 24 hours, every day" }));
    for (const day of ["Monday", "Sunday"]) {
      expect((screen.getByLabelText(`${day}, opens`) as HTMLInputElement).value).toBe("00:00");
      expect((screen.getByLabelText(`${day}, closes`) as HTMLInputElement).value).toBe("23:59");
    }
    expect((screen.getByLabelText(/Closed on Sunday/) as HTMLInputElement).checked).toBe(false);
  });

  it("is read-only for staff, with the reason on screen", async () => {
    const { container } = await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": { ...OWNER, role: "staff", permissions: ["org:read", "agents:read"] },
      "/v1/business-profile": profile({
        hours: [
          { day: "mon", opens: "09:00", closes: "18:00", closed: false },
          { day: "tue", opens: "00:00", closes: "23:59", closed: false },
          { day: "wed", opens: "10:00", closes: "21:00", shut_from: "13:00", opens_again: "17:00", closed: false },
        ],
      }),
    });
    await screen.findByText(/Only an account owner can change the business profile/);
    expect(screen.getByText("24 hours")).toBeTruthy();
    expect(screen.getByText("10am to 1pm and 5pm to 9pm")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    // The answers are words, not a form nobody here can fill in.
    expect(screen.getByText("9am to 6pm")).toBeTruthy();
    expect(screen.getByText("₹8,000")).toBeTruthy();
    expect(screen.getByText("12 MG Road, Hyderabad")).toBeTruthy();
    expect(container.querySelectorAll("form input, form textarea")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Copy Monday/ })).toBeNull();
    expect(screen.queryByText("Needed")).toBeNull();
  });
});

describe("the setup checklist on Business details (founder, 22 Oct 2026)", () => {
  it("shows even when the dashboard does not", async () => {
    const off = profile({ setup: { ...profile().setup, dismissed: true, on_dashboard: false } });
    await renderClientPage(<SetupChecklist />, {
      "/v1/me": OWNER,
      "/v1/business-profile": off,
    });
    expect(await screen.findByText("Your setup")).toBeTruthy();
  });
});

describe("what stops calls comes first", () => {
  const blocked = () =>
    profile({
      setup: { ...profile().setup, steps: STEPS.map((id) => ({ id, state: "skipped" as const })) },
      blockers: [{ code: "contact_missing", step: "contacts", message: "Add someone who can take a call." }],
    });

  it("is the setup list's next step, before an answer that only helps", async () => {
    const { container } = await renderClientPage(<SetupChecklist />, { "/v1/me": OWNER, "/v1/business-profile": blocked() });
    await screen.findByText("Add someone who can take a call.");
    expect(container.querySelector("li")?.textContent).toContain("People who take calls");
  });

  it("is the filled button at the end of the questions, and opens its step", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps");
    await renderClientPage(<SetupWizard />, { "/v1/me": OWNER, "/v1/business-profile": blocked(), "/v1/agents": [] });
    fireEvent.click(await screen.findByRole("button", { name: "Answer what is needed" }));
    expect(await screen.findByRole("heading", { name: "People who take calls" })).toBeTruthy();
  });
});

describe("the setup steps say where they stand", () => {
  const steps = (state: (id: string) => "done" | "skipped" | "todo") =>
    STEPS.map((id) => ({ id, state: state(id) }));

  it("counts only answered steps, and names the skipped ones apart", async () => {
    await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile({
        setup: { ...profile().setup, steps: steps((id) => (id === "hours" ? "done" : id === "staff" ? "skipped" : "todo")) },
      }),
    });
    expect(await screen.findByText("1 of 8 answered")).toBeTruthy();
    expect(screen.getByText("1 skipped")).toBeTruthy();
  });

  it("never ticks a skipped step on the last page, and puts focus on its heading", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=languages");
    const skipped = profile({
      setup: { ...profile().setup, steps: steps((id) => (id === "hours" ? "done" : "skipped")) },
      blockers: [{ code: "branch_missing", step: "branches", message: "Add your address." }],
    });
    await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": skipped,
      "/v1/business-profile/setup": skipped,
    });
    await screen.findByRole("heading", { name: /languages/i });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    const heading = await screen.findByRole("heading", { name: "Almost there" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText("1 of 8 done")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Setup steps" })).toBeNull();
    // Seven buttons read "Answer now": each one's name says which step it opens.
    const names = screen.getAllByRole("button", { name: /^Answer now/ }).map((button) => button.getAttribute("aria-label"));
    expect(names).toHaveLength(7);
    expect(new Set(names).size).toBe(7);
  });

  it("clears a refused save when Skip is pressed, so one refusal is said at a time", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=hours");
    const refusal = (detail: string) => problem(409, { detail });
    await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
      "PATCH /v1/business-profile": refusal("The save was refused."),
      "/v1/business-profile/setup": refusal("The skip was refused."),
    });
    await screen.findByRole("heading", { name: "Opening hours" });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await screen.findByText("The save was refused.");
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByText("The skip was refused.");
    expect(screen.queryByText("The save was refused.")).toBeNull();
  });

  it("shows a long address whole, still as one line of text", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business?mode=steps&step=branches");
    const { calls } = await renderClientPage(<SetupWizard />, {
      "/v1/me": OWNER,
      "/v1/business-profile": profile(),
      "PATCH /v1/business-profile": profile(),
    });
    const address = await screen.findByLabelText("Address");
    expect(address.tagName).toBe("TEXTAREA");
    fireEvent.change(address, { target: { value: "1-8-303, Sindhi Colony,\nSecunderabad" } });
    fireEvent.keyDown(address, { key: "Enter" });
    await waitFor(() => {
      const patch = calls.find((call) => call.method === "PATCH");
      expect(JSON.parse(patch?.body ?? "{}").branches[0].address).toBe("1-8-303, Sindhi Colony, Secunderabad");
    });
  });
});

describe("business profile answers", () => {
  it("offers Save only once an answer has changed, and brings back a removed row", async () => {
    window.history.replaceState(null, "", "/c/acme/settings/business");
    const held = profile();
    await renderClientPage(<BusinessProfileScreen />, {
      "/v1/me": OWNER,
      "/v1/business-profile": { ...held, faqs: [{ question: "Is there parking?", answer: "Yes, behind the shop." }] },
    });
    await openAnswer("faqs");
    const question = (await screen.findByDisplayValue("Is there parking?")) as HTMLTextAreaElement;
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove question 1" }));
    expect(question.isConnected).toBe(false);
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByDisplayValue("Is there parking?")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("business details somebody else changed meanwhile", () => {
  const refusal = () =>
    problem(409, {
      type: "https://whybvoice.com/problems/business_profile_changed_elsewhere",
      title: "Conflict",
      status: 409,
      kind: "conflict",
      detail: "Someone else changed these business details while you were editing.",
    });
  const theirs = profile({
    services: [
      { name: "Root canal", price_inr: "8000", notes: "Two visits" },
      { name: "Scaling", price_inr: "900", notes: null },
    ],
    digests: { ...profileDigests("1"), services: "services-2" },
  });
  const mineOnTheirs = [
    { name: "Root canal", price_inr: "8500", notes: "Two visits" },
    { name: "Scaling", price_inr: "900", notes: null },
  ];

  it.each([
    ["on one page", "/c/acme/settings/business", <BusinessProfileScreen key="all" />, "Save"],
    ["one at a time", "/c/acme/settings/business?mode=steps&step=services", <SetupWizard key="steps" />, "Save and continue"],
  ])("are kept with what was typed on top, %s", async (_way, address, screenOf, save) => {
    window.history.replaceState(null, "", address);
    let answer = profile();
    let refused = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { calls } = await renderClientPage(
      screenOf,
      {
        "/v1/me": OWNER,
        "/v1/business-profile": () => answer,
        "PATCH /v1/business-profile": () => {
          if (refused) return { ...theirs, services: mineOnTheirs, digests: profileDigests("3") };
          refused = true;
          return refusal();
        },
      },
      "acme",
      client,
    );
    const patches = () => calls.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.body ?? "{}"));
    if (save === "Save") await openAnswer("services");
    const price = (await screen.findByDisplayValue("8000")) as HTMLInputElement;
    fireEvent.change(price, { target: { value: "8500" } });
    // Somebody else saves, and this screen reads the profile again behind the typing.
    answer = theirs;
    await act(() => client.invalidateQueries({ queryKey: ["business-profile"] }));
    fireEvent.click(screen.getByRole("button", { name: save }));
    expect(await screen.findByText(/Someone else changed these business details/)).toBeTruthy();
    expect(patches()[0].expected_digests).toEqual({ services: "services-1" });

    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    expect(await screen.findByDisplayValue("Scaling")).toBeTruthy();
    expect(screen.getByDisplayValue("8500")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: save }));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]).toEqual({ services: mineOnTheirs, expected_digests: { services: "services-2" } });
  });
});
