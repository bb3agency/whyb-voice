import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { HowTheySpeak } from "@/app/c/[slug]/knowledge/HowTheySpeak";
import { withOtherChanges } from "@/app/c/[slug]/knowledge/SaidNames";
import { AgentCallHandlingRows } from "@/app/c/[slug]/agents/panels/callHandling";
import { QuestionsToAnswer } from "@/components/improvement/QuestionsToAnswer";
import type { Me } from "@/lib/api/client";

import { businessProfileFixture } from "./businessProfileFixture";
import { agentCallHandling, organizationCallHandling } from "./fixtures/sharedReads";
import { problem, renderClientPage, stillLoading, type Routes } from "./harness";
import { SCRIPT_COUNTS, everyRowOpen, teachingOpen } from "./rows";

everyRowOpen();
teachingOpen();

/**
 * What somebody is typing on the knowledge and agent screens is never taken away by something
 * they did not ask for: the page's own search, a later read that lacks the row (answered or
 * removed in another tab) or that fails, or the answer to a save that was still on its way.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "calls:read", "kb:write", "org:read", "org:manage"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const fact = (id: string, text: string, pinned = false) => ({
  id,
  text,
  question: null,
  pinned,
  is_rule: false,
  created_at: "2026-12-01T10:00:00Z",
});

const FACTS = [fact("f1", "Parking is free."), fact("f2", "We close on Sunday.")];

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

async function knowledge(over: Routes = {}, shared = client()) {
  const page = await renderClientPage(
    <KnowledgePage />,
    {
      "/v1/me": OWNER,
      "/v1/agents": [],
      "/v1/kb/notes": { notes: [] },
      "/v1/kb/uploads": [],
      ...SCRIPT_COUNTS,
      "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
      "/v1/kb/knows": { facts: FACTS, facts_state: "live", items: [], pinned_not_yet_on: [] },
      "/v1/teach/questions": { items: [], open_count: 0 },
      "/v1/kb/teach/open": { teaching: null },
      "/v1/business-profile": businessProfileFixture({
        services: [
          { name: "Cleaning", price_inr: "900", notes: null },
          { name: "Cleaning", price_inr: "900", notes: null },
        ],
        faqs: [],
      }),
      ...over,
    },
    "acme",
    shared,
  );
  return { ...page, client: shared };
}

async function edit(words: string) {
  const row = (await screen.findByText(words)).closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: /^More actions for/ }));
  await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" })));
}

const search = (words: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Search what your agents know" }), { target: { value: words } });

describe("words typed on Knowledge", () => {
  it("stay when the search no longer matches the fact being rewritten", async () => {
    await knowledge();
    await edit("Parking is free.");
    fireEvent.change(screen.getByLabelText("The fact"), { target: { value: "Parking is free for two hours." } });
    search("sunday");
    expect(screen.getByDisplayValue("Parking is free for two hours.")).toBeTruthy();
    expect(screen.getByText("We close on Sunday.")).toBeTruthy();
    // Let go of, it follows the search like any other row.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Parking is free.")).toBeNull());
  });

  it("stay when a later read no longer has the fact", async () => {
    let facts = FACTS;
    const page = await knowledge({
      "/v1/kb/knows": () => ({ facts, facts_state: "live", items: [], pinned_not_yet_on: [] }),
    });
    await edit("Parking is free.");
    fireEvent.change(screen.getByLabelText("The fact"), { target: { value: "Parking costs ₹20." } });
    facts = [FACTS[1]!];
    await act(async () => page.client.invalidateQueries({ queryKey: ["kb-knows"] }));
    await waitFor(() => expect(screen.getByText("Facts and answers").textContent).toContain("1"));
    expect(screen.getByDisplayValue("Parking costs ₹20.")).toBeTruthy();
  });

  it("stay in the form that pins a fact when the search leaves no pinned one", async () => {
    await knowledge();
    fireEvent.click(await screen.findByRole("button", { name: "Pin a fact" }));
    fireEvent.change(screen.getByLabelText("The fact"), { target: { value: "Never promise a time." } });
    search("sunday");
    expect(screen.getByDisplayValue("Never promise a time.")).toBeTruthy();
  });

  it("removes a fact that another tab has removed already, without calling it a failure", async () => {
    await knowledge({ "DELETE /v1/kb/facts/f1": problem(404) });
    const row = (await screen.findByText("Parking is free.")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: /^More actions for/ }));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" })));
    fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("cannot be added to while the save that will close the form is on its way", async () => {
    await knowledge({ "PATCH /v1/kb/facts/f1": stillLoading() });
    await edit("Parking is free.");
    const box = screen.getByLabelText("The fact") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Parking is free for two hours." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(box.readOnly).toBe(true));
  });

  it("keeps the files, links and business details when only the facts did not load", async () => {
    await knowledge({ "/v1/kb/knows": problem(500) });
    expect(await screen.findByText("Pinned facts and facts did not load.")).toBeTruthy();
    expect(await screen.findAllByText("Cleaning")).toHaveLength(2);
    expect(screen.getByRole("heading", { name: /^Files/ })).toBeTruthy();
    expect(screen.queryByText("Nothing pinned yet.")).toBeNull();
  });

  it("takes a price the way people write one", async () => {
    const { calls } = await knowledge({
      "PATCH /v1/business-profile": businessProfileFixture({ services: [], faqs: [] }),
    });
    const list = await screen.findByRole("list", { name: "What you offer" });
    fireEvent.click(within(list).getAllByRole("button", { name: /^More actions for/ })[0]!);
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" })));
    fireEvent.change(within(list).getByLabelText(/\(₹\)$/), { target: { value: "₹1,500" } });
    fireEvent.click(within(list).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}");
    expect(sent.services[0].price_inr).toBe("1500");
  });
});

const QUESTION = {
  key: "delivery",
  question: "Do you deliver?",
  example: null,
  why: "callers",
  callers: 1234,
  latest_call_id: null,
  draft: null,
  draft_source_label: null,
  drafting: false,
  question_kept: true,
};

describe("an answer being typed", () => {
  it("stays when the question is answered in another tab, with the server's reason when it is sent", async () => {
    let open = true;
    const shared = client();
    await renderClientPage(
      <QuestionsToAnswer />,
      {
        "/v1/me": OWNER,
        "/v1/teach/questions": () => ({ items: open ? [QUESTION] : [], open_count: open ? 1 : 0 }),
        "POST /v1/teach/questions/delivery/answer": problem(409, { detail: "This question was already answered." }),
      },
      "acme",
      shared,
    );
    expect(await screen.findByText("1,234 callers asked")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Answer: Do you deliver?" }));
    fireEvent.change(screen.getByLabelText(/Your answer to/), { target: { value: "Yes, all of Guntur." } });
    open = false;
    await act(async () => shared.invalidateQueries({ queryKey: ["teach-questions"] }));
    await screen.findByText("All answered.");
    expect(screen.getByDisplayValue("Yes, all of Guntur.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByText(/already answered/)).toBeTruthy();
    expect(screen.getByDisplayValue("Yes, all of Guntur.")).toBeTruthy();
    // Given up, the row goes with its question.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Do you deliver?")).toBeNull());
  });
});

describe("a long list of questions", () => {
  const many = Array.from({ length: 24 }, (_, at) => ({ ...QUESTION, key: `q${at}`, question: `Question ${at}?` }));

  it("shows the most asked first, the one a link names, and the rest on asking", async () => {
    await renderClientPage(<QuestionsToAnswer focus="q20" />, {
      "/v1/me": OWNER,
      "/v1/teach/questions": { items: many, open_count: many.length },
    });
    expect(await screen.findByText("Question 9?")).toBeTruthy();
    expect(screen.queryByText("Question 10?")).toBeNull();
    expect(screen.getByLabelText("Your answer to: Question 20?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all 24" }));
    expect(screen.getByText("Question 23?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.queryByText("Question 23?")).toBeNull();
  });
});

describe("facts waiting to be checked", () => {
  const teaching = (id: string, text: string) => ({
    id,
    status: "ready",
    input_kind: "text",
    words: text,
    items: [{ kind: "fact", text, pinned: false }],
    agent_id: null,
    gap_id: null,
    note: null,
    error_code: null,
    created_at: "2026-12-10T10:00:00Z",
  });

  it("are the new ones, not the last ones, once another tab has sorted something else", async () => {
    let now = teaching("t1", "Chilli powder is 120 rupees.");
    const page = await knowledge({
      "/v1/kb/teach/open": () => ({ teaching: now }),
      "POST /v1/kb/teach/t2/save": { facts_added: 1 },
    });
    expect(await screen.findByText("Chilli powder is 120 rupees.")).toBeTruthy();
    now = teaching("t2", "Turmeric is 90 rupees.");
    await act(async () => page.client.invalidateQueries({ queryKey: ["kb-teaching-open"] }));
    expect(await screen.findByText("Turmeric is 90 rupees.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save 1 fact" }));
    await waitFor(() => expect(page.calls.some((c) => c.path === "/v1/kb/teach/t2/save")).toBe(true));
    expect(page.calls.find((c) => c.path === "/v1/kb/teach/t2/save")?.body).toContain("Turmeric");
  });
});

describe("a setting being changed on an agent", () => {
  it("stays open when its settings are read again and that fails", async () => {
    let up = true;
    const shared = client();
    await renderClientPage(
      <AgentCallHandlingRows agentId="agent-1" />,
      {
        "/v1/me": OWNER,
        "/v1/agents/agent-1/call-handling": () => (up ? agentCallHandling() : problem(500)),
        "/v1/organization/call-handling": organizationCallHandling(),
      },
      "acme",
      shared,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Fine-tune" }));
    fireEvent.click(screen.getByRole("button", { name: "Change: Pause before the agent replies" }));
    const save = () => screen.queryAllByRole("slider").length + screen.queryAllByRole("radio").length;
    const open = save();
    expect(open).toBeGreaterThan(0);
    up = false;
    await act(async () => shared.invalidateQueries({ queryKey: ["agent-call-handling"] }).catch(() => undefined));
    await act(async () => shared.invalidateQueries());
    expect(await screen.findByText("How it handles calls did not load again.")).toBeTruthy();
    expect(save()).toBe(open);
  });
});

describe("a list of names saved in two tabs", () => {
  const name = (word: string, say_as: string) => ({ word, say_as });

  it("keeps what the other tab added and lets go what it removed", () => {
    const began = [name("Guntur", "Goon-toor"), name("Ongole", "On-go-lu")];
    const now = [name("Guntur", "Goon-toor"), name("Nellore", "Nel-loo-ru")];
    const mine = [...began, name("Tenali", "Teh-naa-li")];
    expect(withOtherChanges(mine, began, now)).toEqual([
      name("Guntur", "Goon-toor"),
      name("Tenali", "Teh-naa-li"),
      name("Nellore", "Nel-loo-ru"),
    ]);
  });

  it("keeps a name corrected here though the other tab removed it", () => {
    const began = [name("Ongole", "On-go-lu")];
    expect(withOtherChanges([name("Ongole", "Vongo-lu")], began, [])).toEqual([name("Ongole", "Vongo-lu")]);
  });

  it("takes the other tab's correction of a name nobody touched here", () => {
    const began = [name("Ongole", "On-go-lu")];
    const now = [name("Ongole", "Vongo-lu")];
    expect(withOtherChanges(began, began, now)).toEqual(now);
    expect(withOtherChanges([name("Ongole", "Ongol")], began, now)).toEqual([name("Ongole", "Ongol")]);
  });
});

describe("About the business, written in two tabs", () => {
  it("says so before one replaces the other, and follows the other while nothing is typed", async () => {
    let overview = "We build flats.";
    const shared = client();
    await renderClientPage(
      <HowTheySpeak />,
      {
        "/v1/me": OWNER,
        "/v1/company-training": () => ({
          overview,
          training: "",
          version: 1,
          updated_at: null,
          proposal: null,
          last_write: null,
          owner_edited: false,
          said_names: [],
          said_names_max: 30,
          overview_max: 4000,
          training_max: 6000,
        }),
      },
      "acme",
      shared,
    );
    const readAgain = () => act(async () => shared.invalidateQueries({ queryKey: ["company-training"] }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const box = () => screen.getByRole("textbox", { name: "About the business" }) as HTMLTextAreaElement;
    overview = "We build flats in Kompally.";
    await readAgain();
    await waitFor(() => expect(box().value).toBe("We build flats in Kompally."));
    expect(screen.queryByText(/changed elsewhere/)).toBeNull();

    fireEvent.change(box(), { target: { value: "We build flats and villas." } });
    overview = "We build flats in Miyapur.";
    await readAgain();
    expect(await screen.findByText("This changed elsewhere while you were writing")).toBeTruthy();
    expect(box().value).toBe("We build flats and villas.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("We build flats in Miyapur.", { selector: "[data-fold-row] > div + div *" })).toBeTruthy();
  });
});
