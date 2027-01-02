import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { asksFrom } from "@/app/c/[slug]/knowledge/AskLikeCaller";
import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { needsLook } from "@/app/c/[slug]/knowledge/uploadCopy";
import { QuestionsPage } from "@/components/improvement/QuestionsPage";
import type { Me } from "@/lib/api/client";
import type { KbUpload } from "@/lib/api/kb";

import { expectNoA11yViolations } from "./a11y";
import { businessProfileFixture } from "./businessProfileFixture";
import { problem, renderClientPage, type Routes } from "./harness";
import { SCRIPT_COUNTS } from "./rows";

/**
 * KNOWLEDGE AS PICTURED CARDS: each test fails if something the page says could be untrue, a figure
 * that is not what can be opened under it, an answer nobody gave, or a state passed over in silence.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "agents:write", "calls:read", "kb:write", "org:read", "org:manage"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const upload = (id: string, over: Partial<KbUpload> = {}): KbUpload => ({
  id,
  source_id: `s-${id}`,
  facts_count: 1,
  name: id,
  source_kind: "docx",
  ingest_status: "processed",
  ingest_detail: null,
  review_state: "approved",
  is_live: true,
  version: 1,
  filename: `${id}.docx`,
  byte_size: 2048,
  source_url: null,
  text_provenance: "parsed",
  change_detected_at: null,
  read_state: null,
  read_detail: null,
  page_count: null,
  reaches_agents: true,
  ...over,
});

const PHOTO = upload("Board", { source_kind: "image", ingest_status: "received", text_provenance: "ocr", review_state: "pending_approval", is_live: false });
const ASKED = upload("Handbook", { calls_use: "asked" });
const BROKEN = upload("Brochure", { ingest_status: "conversion_failed", is_live: false });
const OURS = upload("Ours", { review_state: "pending_approval", is_live: false, ingest_status: "processed" });
const MOVING = upload("Moving", { ingest_status: "converting", is_live: false });

const base: Routes = {
  "/v1/me": OWNER,
  "/v1/agents": [{ id: "a1", name: "Front desk" }],
  "/v1/kb/notes": { notes: [] },
  "/v1/kb/uploads": [],
  ...SCRIPT_COUNTS,
  "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
  "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
  "/v1/teach/questions": { items: [], open_count: 0 },
  "/v1/kb/teach/open": { teaching: null },
  "/v1/business-profile": businessProfileFixture(),
};
const open = (over: Routes = {}) => renderClientPage(<KnowledgePage />, { ...base, ...over });
const tile = async (name: string) => (await screen.findByRole("heading", { name })).closest("[class*=rounded]") as HTMLElement;

beforeEach(() => window.history.replaceState(null, "", "/"));

describe("what needs a look", () => {
  const files = [PHOTO, ASKED, BROKEN, OURS, MOVING, upload("Fine")];

  it("counts only what waits for the owner, and opens each on its own page", async () => {
    await open({ "/v1/kb/uploads": files, ...Object.fromEntries(files.map((one) => [`/v1/kb/uploads/${one.id}`, one])) });
    const list = await screen.findByRole("list", { name: "Needs a look" });
    expect(screen.getByText("3 things")).toBeTruthy();
    expect(within(list).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["BoardCheck what we read", "/c/acme/knowledge/Board"],
      ["HandbookUse it on calls?", "/c/acme/knowledge/Handbook"],
      ["BrochureCould not be read", "/c/acme/knowledge/Brochure"],
    ]);
  });

  it("shows every one of them when there are more than its card names", async () => {
    const five = Array.from({ length: 5 }, (_, at) => upload(`F${at}`, { calls_use: "asked" }));
    await open({ "/v1/kb/uploads": five });
    const list = await screen.findByRole("list", { name: "Needs a look" });
    expect(within(list).getAllByRole("link")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "See all 5" }));
    expect(within(list).getAllByRole("link")).toHaveLength(5);
  });

  it("does not put what waits for us, or is on its way, on the owner", () => {
    expect([PHOTO, ASKED, BROKEN].map(needsLook)).toEqual([true, true, true]);
    expect([OURS, MOVING, upload("Fine"), upload("Off", { calls_use: "no", is_live: false })].map(needsLook)).toEqual([false, false, false, false]);
  });

  it("says nothing waits only once everything was read", async () => {
    await open({ "/v1/kb/uploads": [upload("Fine")] });
    expect(await screen.findByText("No file or page waits for you.")).toBeTruthy();
    cleanup();
    await open({ "/v1/kb/uploads": [upload("Fine")], "/v1/kb/sites": problem(503) });
    expect(await screen.findByText("Some of your files did not load.")).toBeTruthy();
    expect(screen.queryByText("No file or page waits for you.")).toBeNull();
  });
});

describe("ask like a caller", () => {
  const reply = (over: object = {}) => ({ session: "s1", reply: "We open at nine.", looked_up_knowledge: false, cut_short: false, stayed_quiet: false, cost_note: "Replies here are not charged.", ...over });

  it("is empty before the first question, and offers only what the business has told", async () => {
    await open();
    const card = await tile("Ask like a caller");
    const asks = await within(card).findByRole("list", { name: "Questions to try" });
    expect(within(asks).getAllByRole("button").map((ask) => ask.textContent)).toEqual(["When are you open?", "Where are you?", "How much is Consultation?"]);
    expect(within(card).queryByText(/^Agent:/)).toBeNull();
    expect(asksFrom(businessProfileFixture({ hours: [], branches: [], services: [{ name: "Polish", price_inr: null, notes: null }], faqs: [] }))).toEqual([]);
  });

  it("asks the server as the agent page's chat does, and credits what was taught only when it was used", async () => {
    let looked = false;
    const { calls } = await open({ "POST /v1/agents/a1/try-chat": () => reply({ looked_up_knowledge: looked }) });
    fireEvent.click(await screen.findByRole("button", { name: "When are you open?" }));
    expect(await screen.findByText("We open at nine.")).toBeTruthy();
    expect(screen.queryByText("Found it in what you taught")).toBeNull();
    expect(JSON.parse(calls.find((c) => c.path === "/v1/agents/a1/try-chat")!.body!)).toEqual({ message: "When are you open?", session: null, business: true });
    looked = true;
    fireEvent.click(screen.getByRole("button", { name: "Where are you?" }));
    expect(await screen.findByText("Found it in what you taught")).toBeTruthy();
  });

  it("names the agent that answers, and lets another be chosen", async () => {
    const { calls } = await open({ "/v1/agents": [{ id: "a1", name: "Front desk" }, { id: "a2", name: "Orders" }], "POST /v1/agents/a2/try-chat": reply() });
    fireEvent.change(await screen.findByRole("combobox", { name: "Which agent answers" }), { target: { value: "a2" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Where are you?" })));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/agents/a2/try-chat")).toBe(true));
  });

  it("says so when there is no agent, when one may not try it, and when the month's AI help is used up", async () => {
    await open({ "/v1/agents": [] });
    expect(await screen.findByText("You have no agent yet. Add one, and ask it here.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Type a question")).toBeNull();
    cleanup();
    await open({ "/v1/me": { ...OWNER, permissions: ["agents:read", "org:read"] } });
    expect(await screen.findByText("Only an account owner can try your agents.")).toBeTruthy();
    cleanup();
    await open({ "POST /v1/agents/a1/try-chat": problem(422, { title: "AI help is used up", detail: "This month's AI help is used up." }) });
    fireEvent.click(await screen.findByRole("button", { name: "Where are you?" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This month's AI help is used up.");
    // What was asked is not lost, and no answer is shown for it.
    expect(screen.getByDisplayValue("Where are you?")).toBeTruthy();
  });
});

describe("the questions waiting", () => {
  const question = (key: string, over: object = {}) => ({ key, question: `Question ${key}?`, topic: key, why: "callers", callers: 7, times: 7, agent_ids: [], latest_call_id: null, latest_at: null, example: null, draft: null, draft_source_kind: null, draft_source_label: null, drafting: false, question_kept: true, ...over });
  const items = [question("a", { draft: "Yes.", draft_source_label: "Menu" }), question("b", { callers: 1 }), question("c", { why: "likely" })];
  const waiting = { "/v1/teach/questions": { items, open_count: 3 } };

  it("says the tab's own count, and opens them", async () => {
    await open(waiting);
    expect(await screen.findByText("3 questions")).toBeTruthy();
    expect(screen.getByText("Asked on 7 calls. Pip has a draft")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Questions 3" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Answer them" }));
    expect(await screen.findByLabelText("Your answer to: Question a?")).toBeTruthy();
    // The first one and the next ones are all of them.
    expect(within(screen.getByRole("list", { name: "Questions to answer" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("calls a question the most asked only when callers asked it and it stands first", async () => {
    await renderClientPage(<QuestionsPage />, { ...base, ...waiting });
    expect(await screen.findByText("Asked most")).toBeTruthy();
    cleanup();
    await renderClientPage(<QuestionsPage focus="b" />, { ...base, ...waiting });
    expect(await screen.findByLabelText("Your answer to: Question b?")).toBeTruthy();
    expect(screen.queryByText("Asked most")).toBeNull();
    cleanup();
    await renderClientPage(<QuestionsPage />, { ...base, "/v1/teach/questions": { items: [items[2]], open_count: 1 } });
    expect(await screen.findAllByText("Callers are likely to ask this")).toHaveLength(1);
    expect(screen.queryByText("Asked most")).toBeNull();
    cleanup();
    // Each asked once, and two asked as often as each other.
    for (const callers of [1, 4]) {
      await renderClientPage(<QuestionsPage />, { ...base, "/v1/teach/questions": { items: [question("x", { callers }), question("y", { callers })], open_count: 2 } });
      expect(await screen.findByLabelText("Your answer to: Question x?")).toBeTruthy();
      expect(screen.queryByText("Asked most")).toBeNull();
      cleanup();
    }
  });

  it("keeps an answer typed on a card where it is when the one before it is settled", async () => {
    let list = items;
    await renderClientPage(<QuestionsPage />, {
      ...base,
      "/v1/teach/questions": () => ({ items: list, open_count: list.length }),
      "POST /v1/teach/questions/a/answer": () => {
        list = items.slice(1);
        return { key: "a", fact_id: "f", gaps_closed: 1 };
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Answer: Question b?" }));
    fireEvent.change(screen.getByLabelText("Your answer to: Question b?"), { target: { value: "On Mondays." } });
    fireEvent.click(screen.getByRole("button", { name: "Yes, use this" }));
    await waitFor(() => expect(screen.queryByText("Question a?")).toBeNull());
    expect(screen.getByDisplayValue("On Mondays.")).toBeTruthy();
    // The next one nobody is answering takes the first place.
    expect(screen.getByLabelText("Your answer to: Question c?")).toBeTruthy();
  });

  it("passes axe, and shows the questions and no form to who may not answer", async () => {
    const { container } = await renderClientPage(<QuestionsPage />, { ...base, ...waiting });
    await screen.findByText("Asked most");
    await expectNoA11yViolations(container, "The questions");
    cleanup();
    await renderClientPage(<QuestionsPage />, { ...base, ...waiting, "/v1/me": { ...OWNER, permissions: ["agents:read"] } });
    expect(await screen.findByText("Question a?")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("the first day", () => {
  const nothing = businessProfileFixture({ hours: [], branches: [], services: [], faqs: [], staff: [] });

  it("counts the answers told, and calls needed only what the server holds calls back for", async () => {
    await open({ "/v1/business-profile": { ...nothing, blockers: [{ code: "no_hours", step: "hours", message: "x" }] } });
    expect(await screen.findByText("0 of 6 answered")).toBeTruthy();
    const card = (name: string) => screen.getByRole("region", { name });
    expect(within(card("When are you open?")).getAllByText("Needed for calls").length).toBeGreaterThan(0);
    expect(within(card("Where are you?")).queryByText("Needed for calls")).toBeNull();
    expect(within(card("Where are you?")).getByRole("link", { name: "Add an address" }).getAttribute("href")).toBe("/c/acme/settings/business#answers-branches");
  });

  it("is over as soon as anything is there, and is not declared while a read is out", async () => {
    await open({ "/v1/business-profile": nothing, "/v1/kb/uploads": [upload("Menu")] });
    expect(await screen.findByRole("link", { name: "Menu" })).toBeTruthy();
    expect(screen.queryByText(/^Nothing is here yet/)).toBeNull();
    cleanup();
    await open({ "/v1/business-profile": nothing, "/v1/kb/notes": problem(503) });
    expect(await screen.findByText("Your notes did not load.")).toBeTruthy();
    expect(screen.queryByText(/^Nothing is here yet/)).toBeNull();
  });

  it("goes from Type it to the card with every way in on it, ready to type", async () => {
    await open({ "/v1/business-profile": nothing });
    fireEvent.click(await screen.findByRole("button", { name: "Type it" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "What should your agents know?" })));
    expect(screen.queryByRole("button", { name: "Type it" })).toBeNull();
  });
});

describe("the page", () => {
  it("says hours that differ by day as they are, and days nobody told as not told", async () => {
    const day = (name: string, opens: string, closes: string) => ({ day: name, opens, closes, closed: false });
    await open({ "/v1/business-profile": businessProfileFixture({ hours: [day("mon", "09:00", "18:00"), day("tue", "09:00", "18:00"), day("sat", "10:00", "14:00"), { day: "sun", opens: null, closes: null, closed: true }] as never }) });
    const card = await screen.findByRole("region", { name: "When are you open?" });
    for (const words of ["Monday and Tuesday", "9am to 6pm", "Saturday", "10am to 2pm", "Closed on Sunday", "Wednesday to Friday are not told yet"]) {
      expect(within(card).getByText(words), words).toBeTruthy();
    }
  });

  it("names a fact's place in the order, and links the ones kept in Business details", async () => {
    const fact = (id: string, text: string, pinned: boolean) => ({ id, text, question: null, pinned, is_rule: false, origin: "taught", created_at: "2026-10-10T10:00:00Z" });
    await open({
      "/v1/kb/knows": { facts: [fact("p", "Closed on Diwali.", true), ...Array.from({ length: 6 }, (_, at) => fact(`f${at}`, `Fact ${at}.`, false))], facts_state: "live", items: [], pinned_not_yet_on: [] },
      "/v1/business-profile": businessProfileFixture({ facts: [{ slot: null, label: "Parking", value: "Free" }] }),
    });
    const card = await screen.findByRole("region", { name: "Facts you wrote" });
    expect(within(card).getAllByRole("listitem")).toHaveLength(4);
    fireEvent.click(within(card).getByRole("button", { name: "See all 6" }));
    expect(within(card).getAllByRole("listitem")).toHaveLength(6);
    expect(within(card).getByRole("link", { name: "1 more in Business details" }).getAttribute("href")).toBe("/c/acme/settings/business#answers-facts");
  });

  it("changes who can add with one press, and chooses neither before it knows", async () => {
    const { calls } = await open({ "PUT /v1/kb/staff-curation": { staff_may_curate_knowledge: true } });
    const only = await screen.findByRole("radio", { name: "Owners only" });
    expect((only as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Owners and staff" }));
    await waitFor(() => expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toEqual({ staff_may_curate_knowledge: true }));
    cleanup();
    await open({ "/v1/kb/staff-curation": problem(503) });
    expect(await screen.findByText("We could not check who may add here.")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "Owners only" })).toBeNull();
  });

  it("passes axe with something of everything on it", async () => {
    const { container } = await open({
      "/v1/kb/uploads": [PHOTO, ASKED, BROKEN, upload("Fine")],
      "/v1/kb/notes": { notes: [{ id: "n", name: "Parking", state: "in_use", version: 1, chunks: 1, changed_at: "2026-12-10T06:00:00Z", restorable: true }] },
    });
    await screen.findByRole("link", { name: "Fine" });
    await expectNoA11yViolations(container, "Knowledge");
  });
});
