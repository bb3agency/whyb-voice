import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import FirstAgentPage from "@/app/c/[slug]/agents/first/page";
import type { FirstRun } from "@/lib/api/firstRun";
import type { SiteOut } from "@/lib/api/knowledgeReading";

import { businessProfileFixture } from "./businessProfileFixture";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage, type Routes } from "./harness";

vi.mock("next/navigation", () => ({
  usePathname: () => "/c/acme/agents/first",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => sessionStorage.clear());

/** "Tell it more about your business" on the first card, and what we understood above the questions (D-1350, D-1351). */

function run(over: Partial<FirstRun> = {}): FirstRun {
  return {
    due: true,
    jobs: ["answer_calls"],
    language_primary: "en-IN",
    languages_extra: [],
    brief: null,
    documents: [],
    documents_left: 3,
    agent_id: null,
    questions: { status: "idle", items: [], disclosure: null },
    build: { status: "idle", steps: [], disclosure: null, builds_left: 3 },
    recordings_left: 3,
    finished_at: null,
    dismissed_at: null,
    line_id: null,
    campaign_id: null,
    default_agent: { name: "Anjali", voice_id: null, gender: "female" },
    understood: null,
    websites: [],
    ...over,
  };
}

const site = (over: Partial<SiteOut> = {}): SiteOut => ({
  id: "w1",
  home_url: "https://lotusbakes.example/",
  host: "lotusbakes.example",
  state: "ready",
  detail: null,
  pages_read: 12,
  pages_found: 12,
  can_read_more: false,
  pages: [],
  digest: null,
  digest_state: null,
  read_at: null,
  created_at: "2026-12-30T05:00:00Z",
  ...over,
});

const NO_FACTS = { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] };

function open(first: FirstRun, over: Routes = {}) {
  return renderClientPage(<FirstAgentPage params={Promise.resolve({ slug: "acme" })} />, {
    "/v1/me": OWNER_ME,
    "/v1/first-run": first,
    "/v1/agents": [],
    "/v1/business-profile": businessProfileFixture(),
    "/v1/copilot/consent": { status: "accepted", can_accept: true, can_withdraw: true, text: "", text_sha256: "a", version: 1, accepted_at: null, withdrawn_at: null },
    "/v1/agents/engine-catalogue": { available: true, voices: [], models: [] },
    "/v1/kb/knows": NO_FACTS,
    ...over,
  });
}

const posted = (calls: { method: string; path: string; body: string | null }[], path: string) =>
  calls.filter((call) => call.method === "POST" && call.path === path).map((call) => JSON.parse(call.body ?? "null") as unknown);

describe("what it should know, on the first card", () => {
  it("is optional, offers three ways, and opens nothing by itself", async () => {
    await open(run());
    const part = await screen.findByRole("region", { name: "Tell it more about your business" });
    expect(within(part).getByText("Optional")).toBeTruthy();
    expect(within(part).getAllByRole("button").map((button) => button.textContent)).toEqual(["Website", "File or photo", "Type it"]);
    expect(within(part).queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a file" })).toBeNull();
  });

  it("reads a website by Enter without sending the step, and shows it being read", async () => {
    const reading = site({ state: "reading", pages_read: 3 });
    const table: Routes = { "POST /v1/kb/sites": reading };
    const { calls } = await open(run({ websites: [] }), table);
    fireEvent.click(await screen.findByRole("button", { name: "Website" }));
    const box = screen.getByLabelText("Your website address");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "lotus" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.getByText("Enter a web address, like yourshop.in.")).toBeTruthy();
    expect(posted(calls, "/v1/kb/sites")).toEqual([]);
    fireEvent.change(box, { target: { value: "lotusbakes.example" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(posted(calls, "/v1/kb/sites")).toEqual([{ url: "https://lotusbakes.example" }]));
    expect(calls.some((call) => call.path === "/v1/first-run/brief")).toBe(false);
  });

  it("shows each website with its pages, and never holds Continue for one", async () => {
    await open(run({ websites: [site({ state: "reading", pages_read: 3 }), site({ id: "w2", host: "lotuscafe.example" })] }));
    expect(await screen.findByText("Reading it… 3 pages read")).toBeTruthy();
    expect(screen.getByText("12 pages read")).toBeTruthy();
    expect(screen.getByText("Still reading your website. Used when ready.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("gives a website that could not be read its reason and another try", async () => {
    const failed = site({ state: "failed", pages_read: 0, detail: "The site refused us." });
    const { calls } = await open(run({ websites: [failed] }), { "POST /v1/kb/sites/w1/read": { ...failed, state: "reading" } });
    expect(await screen.findByText("Could not read this website.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    await waitFor(() => expect(posted(calls, "/v1/kb/sites/w1/read")).toEqual([{ more: false }]));
  });

  it("saves a typed note as a fact, and Continue sends one that was not saved", async () => {
    const after = run({ brief: "", questions: { status: "writing", items: [], disclosure: null } });
    const { calls } = await open(run(), {
      "POST /v1/kb/facts": { id: "f1", text: "Parking is free.", question: null, pinned: false, origin: "quick_fact", is_rule: false },
      "PUT /v1/first-run/brief": after,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Type it" }));
    fireEvent.change(screen.getByLabelText("Your note"), { target: { value: " Parking is free. " } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(posted(calls, "/v1/kb/facts")).toEqual([{ text: "Parking is free.", question: null, pinned: false }]));
  });

  it("shows the notes already given, and says when they did not load", async () => {
    const fact = { id: "f1", text: "Parking is free.", question: null, pinned: false, origin: "quick_fact", is_rule: false };
    const { unmount } = await open(run(), { "/v1/kb/knows": { ...NO_FACTS, facts: [fact, { ...fact, id: "f2", text: "Never discount.", is_rule: true }] } });
    expect(await screen.findByText("Parking is free.")).toBeTruthy();
    expect(screen.queryByText("Never discount.")).toBeNull();
    unmount();
    await open(run(), { "/v1/kb/knows": () => problem(500, { detail: "Something went wrong." }) });
    expect(await screen.findByText("Your notes did not load.")).toBeTruthy();
  });
});

describe("what we understood, above the questions", () => {
  const asking = {
    brief: "We bake cakes.",
    questions: { status: "ready" as const, disclosure: null, items: [{ id: "q1", prompt: "Which cakes do you make?", hint: "", kind: "text" as const, options: [], maps_to: "facts" as const }] },
  };

  it("says who the calls are with and what for, and goes back to the first card", async () => {
    await open(run({ ...asking, understood: { people: "cafe owners", task: "Offer a weekly cake order." } }));
    expect(await screen.findByText(/We understood: calls with cafe owners\. Offer a weekly cake order\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(await screen.findByRole("heading", { name: "What should your agent do?" })).toBeTruthy();
  });

  it("says nothing before the description was read, and does not count to one", async () => {
    await open(run(asking));
    await screen.findByRole("heading", { name: "Which cakes do you make?" });
    expect(screen.queryByText(/Question 1/)).toBeNull();
    expect(screen.getByRole("button", { name: "Skip this question" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip the rest" })).toBeNull();
    expect(screen.queryByText(/We understood/)).toBeNull();
  });
});
