import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import type { BusinessProfile } from "@/lib/api/businessProfile";
import type { Me } from "@/lib/api/client";

import { NEUTRAL_WORDING, businessProfileFixture, profileDigests } from "./businessProfileFixture";
import { problem, renderClientPage, stillLoading, type Routes } from "./harness";
import { SCRIPT_COUNTS, everyRowOpen, teachingOpen } from "./rows";

everyRowOpen();
teachingOpen();

/**
 * What the business offers and its common questions on "Knowledge" (D-968).
 * They have one home, the business profile: each test names the failure it guards, a second
 * copy written beside the profile, a row written from a stale copy of the list, or a label
 * that is not the business's own.
 */

function me(permissions: string[]): Me {
  return {
    impersonating: false,
    withheld_acts: [],
    permissions,
    realm: "client",
    role: "owner",
    user_id: "user_1",
    organization: null,
  };
}

const OWNER = me(["agents:read", "calls:read", "kb:write", "org:read", "org:manage"]);

const PLANS: BusinessProfile = businessProfileFixture({
  wording: { ...NEUTRAL_WORDING, offer_label: "Plan", price_label: "Monthly fee", drafted: true },
  services: [{ name: "Gold plan", price_inr: "999", notes: "Two visits" }],
  faqs: [{ question: "Do you take UPI?", answer: "Yes." }],
});

async function renderKnowledge(profile: BusinessProfile, over: Routes = {}, who: Me = OWNER) {
  return await renderClientPage(<KnowledgePage />, {
    "/v1/me": who,
    "/v1/agents": [],
    "/v1/kb/notes": { notes: [] },
    "/v1/kb/uploads": [],
    ...SCRIPT_COUNTS,
    "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
    "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
    "/v1/teach/questions": { items: [], open_count: 0 },
    "/v1/kb/teach/open": { teaching: null },
    "/v1/business-profile": profile,
    ...over,
  });
}

function patched(calls: { method: string; path: string; body?: string | null }[]) {
  const patch = calls.find((c) => c.method === "PATCH" && c.path === "/v1/business-profile");
  return patch ? JSON.parse(patch.body ?? "{}") : null;
}

/** Opens the menu of the one row in a list and presses one of its items. */
async function fromMenu(list: HTMLElement, item: string) {
  fireEvent.click(within(list).getByRole("button", { name: /^More actions for/ }));
  await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: item })));
}

describe("the card that teaches", () => {
  it("closes again with what was typed kept, and gives the focus back to its button", async () => {
    await renderKnowledge(PLANS);
    // Open already, by the address; the button stands in its place while it is closed.
    expect(screen.queryByRole("button", { name: "Teach your agents" })).toBeNull();
    const box = screen.getByRole("textbox", { name: "What should your agents know?" });
    fireEvent.change(box, { target: { value: "We close at 8." } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const again = screen.getByRole("button", { name: "Teach your agents" });
    expect(document.activeElement).toBe(again);
    fireEvent.click(again);
    expect(screen.getByRole("textbox", { name: "What should your agents know?" })).toHaveProperty("value", "We close at 8.");
  });
});

describe("the name of the offer choice", () => {
  it("is not guessed while the business's own word is being read, and general when it cannot be", async () => {
    await renderKnowledge(PLANS, { "/v1/business-profile": stillLoading() });
    expect(await screen.findByRole("radio", { name: "Loading" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "What you offer" })).toBeNull();
  });

  it("is the general one when the read fails", async () => {
    await renderKnowledge(PLANS, { "/v1/business-profile": problem(404) });
    expect(await screen.findByRole("radio", { name: "What you offer" })).toBeTruthy();
  });
});

describe("the business profile on Knowledge", () => {
  it("shows what it offers and its questions in the business's own words", async () => {
    await renderKnowledge(PLANS);
    const offers = await screen.findByRole("list", { name: "What you offer" });
    expect(within(offers).getByText("Gold plan")).toBeTruthy();
    expect(within(offers).getByText("₹999")).toBeTruthy();
    const questions = screen.getByRole("list", { name: "Common questions" });
    expect(within(questions).getByText("Do you take UPI?")).toBeTruthy();
    // The add choice is named by the business's labels, never "Service" or "Price".
    expect(screen.getByRole("radio", { name: "Plan and monthly fee" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Service/ })).toBeNull();
  });

  it("adds a plan to the profile as it is now, and writes no fact beside it", async () => {
    // The screen loaded one plan; another tab added a second since. The add must keep both.
    let reads = 0;
    const newer = { ...PLANS, services: [...PLANS.services, { name: "Silver plan", price_inr: "499", notes: null }] };
    const { calls } = await renderKnowledge(PLANS, {
      "/v1/business-profile": () => (reads++ === 0 ? PLANS : newer),
      "PATCH /v1/business-profile": newer,
    });
    fireEvent.click(await screen.findByRole("radio", { name: "Plan and monthly fee" }));
    fireEvent.change(await screen.findByLabelText("Plan"), { target: { value: "Family plan" } });
    fireEvent.change(screen.getByLabelText("Monthly fee (₹)"), { target: { value: "1499" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(patched(calls)).not.toBeNull());
    expect(patched(calls)).toEqual({
      services: [
        { name: "Gold plan", price_inr: "999", notes: "Two visits" },
        { name: "Silver plan", price_inr: "499", notes: null },
        { name: "Family plan", price_inr: "1499", notes: null },
      ],
      expected_digests: { services: "services-1" },
    });
    expect(calls.some((c) => c.path.startsWith("/v1/kb/facts"))).toBe(false);
  });

  it("adds it again to the newer list when somebody saves between its read and its save", async () => {
    const silver = { name: "Silver plan", price_inr: "499", notes: null };
    const newer = { ...PLANS, services: [...PLANS.services, silver], digests: profileDigests("2") };
    let saved: BusinessProfile = PLANS;
    let refused = false;
    const { calls } = await renderKnowledge(PLANS, {
      "/v1/business-profile": () => saved,
      "PATCH /v1/business-profile": () => {
        if (refused) return newer;
        refused = true;
        saved = newer;
        return problem(409, {
          type: "https://whybvoice.com/problems/business_profile_changed_elsewhere",
          title: "Conflict",
          status: 409,
          kind: "conflict",
          detail: "Someone else changed these business details while you were editing.",
        });
      },
    });
    fireEvent.click(await screen.findByRole("radio", { name: "Plan and monthly fee" }));
    fireEvent.change(await screen.findByLabelText("Plan"), { target: { value: "Family plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const patches = () => calls.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.body ?? "{}"));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[0].expected_digests).toEqual({ services: "services-1" });
    expect(patches()[1]).toEqual({
      services: [...PLANS.services, silver, { name: "Family plan", price_inr: null, notes: null }],
      expected_digests: { services: "services-2" },
    });
    expect(screen.queryByText(/Someone else changed/)).toBeNull();
  });

  it("asks a business that quotes no price for no price", async () => {
    const free = businessProfileFixture({
      wording: { ...NEUTRAL_WORDING, offer_label: "Course", price_label: null, drafted: true },
      services: [],
    });
    await renderKnowledge(free);
    fireEvent.click(await screen.findByRole("radio", { name: "Course" }));
    expect(await screen.findByRole("textbox", { name: "Course" })).toBeTruthy();
    expect(screen.queryByLabelText(/₹/)).toBeNull();
  });

  it("adds a question and its answer to the profile's common questions", async () => {
    const { calls } = await renderKnowledge(PLANS, { "PATCH /v1/business-profile": PLANS });
    fireEvent.click(await screen.findByRole("radio", { name: "Question and answer" }));
    fireEvent.change(await screen.findByLabelText("What callers ask"), { target: { value: "Is there parking?" } });
    fireEvent.change(screen.getByLabelText("The answer"), { target: { value: "Yes, behind the shop." } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(patched(calls)).not.toBeNull());
    expect(patched(calls)).toEqual({
      faqs: [
        { question: "Do you take UPI?", answer: "Yes." },
        { question: "Is there parking?", answer: "Yes, behind the shop." },
      ],
      expected_digests: { faqs: "faqs-1" },
    });
  });

  it("edits a row, and removes one only after asking, through the profile", async () => {
    const { calls } = await renderKnowledge(PLANS, { "PATCH /v1/business-profile": PLANS });
    const questions = await screen.findByRole("list", { name: "Common questions" });
    await fromMenu(questions, "Edit");
    fireEvent.change(within(questions).getByLabelText("The answer"), { target: { value: "Yes, and cards." } });
    fireEvent.click(within(questions).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched(calls)?.faqs).toEqual([{ question: "Do you take UPI?", answer: "Yes, and cards." }]));

    const offers = screen.getByRole("list", { name: "What you offer" });
    await fromMenu(offers, "Remove");
    const question = await screen.findByRole("dialog", { name: "Remove this plan?" });
    const removed = () =>
      calls.some((c) => c.method === "PATCH" && JSON.parse(c.body ?? "{}").services?.length === 0);
    expect(removed()).toBe(false);
    await act(async () => fireEvent.click(within(question).getByRole("button", { name: /^Remove/ })));
    await waitFor(() => expect(removed()).toBe(true));
  });

  it("says what is missing under the box when Add is pressed too early", async () => {
    const { calls } = await renderKnowledge(PLANS);
    fireEvent.click(await screen.findByRole("radio", { name: "Question and answer" }));
    await screen.findByLabelText("What callers ask");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(screen.getByLabelText("What callers ask").getAttribute("aria-invalid")).toBe("true");
    expect(patched(calls)).toBeNull();
  });

  it("shows the rows but no way to change them without the right to change business details", async () => {
    await renderKnowledge(PLANS, {}, me(["agents:read", "calls:read", "kb:write", "org:read"]));
    const offers = await screen.findByRole("list", { name: "What you offer" });
    expect(within(offers).queryByRole("button")).toBeNull();
    // The form is not drawn dead: the reason stands in its place.
    fireEvent.click(await screen.findByRole("radio", { name: "Plan and monthly fee" }));
    expect(screen.queryByLabelText("Plan")).toBeNull();
    expect(screen.getAllByText(/change your business profile/).length).toBeGreaterThan(0);
  });
});
