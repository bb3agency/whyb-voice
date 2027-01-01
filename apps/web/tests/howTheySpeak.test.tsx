import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@/components/arc/toast";
import { describe, expect, it } from "vitest";

import { EMPTY_TRAINING, HowTheySpeak, TAB_LEAD, reasonWords } from "@/app/c/[slug]/knowledge/HowTheySpeak";
import { NAMES_HALF, NAMES_TWICE, nameProblems } from "@/app/c/[slug]/knowledge/SaidNames";
import { KnowledgeScreen } from "@/app/c/[slug]/knowledge/KnowledgeScreen";
import type { CompanyTraining } from "@/lib/api/companyTraining";

import { noReply, problem, renderClientPage } from "./harness";

/*
 * HOW THEY SPEAK (D-996): the one training every agent is given, a tab of What your agents
 * know. Pip writes it by itself in the background and saves it live (D-1034); the screen says
 * when and why, the owner can still edit it, and Rewrite now runs the same write.
 */

const PATH = "/v1/company-training";
const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["agents:read", "org:read", "org:manage", "kb:read", "kb:write"],
  impersonating: false,
};

function training(over: Partial<CompanyTraining> = {}): CompanyTraining {
  return {
    overview: "",
    overview_digest: "v1",
    training: "",
    version: 0,
    updated_at: null,
    proposal: null,
    last_write: null,
    owner_edited: false,
    said_names: [],
    said_names_digest: "s1",
    said_names_max: 30,
    overview_max: 4000,
    training_max: 6000,
    ...over,
  };
}

const QUEUED: CompanyTraining["proposal"] = {
  id: "p-1",
  status: "queued",
  requested_at: "2026-11-16T05:00:00Z",
  due_at: "2026-11-16T05:01:00Z",
  reasons: ["knowledge_changed", "profile_changed"],
  note: null,
  reason: null,
};

const changedElsewhere = (what: string, detail: string) =>
  problem(409, { type: `https://whybvoice.com/problems/${what}_changed_elsewhere`, title: "Conflict", status: 409, kind: "conflict", detail });

describe("How to say names", () => {
  const NAMES = [{ word: "Kompally", say_as: "Kom pally" }];

  it("saves the list for every agent", async () => {
    const page = await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ said_names: NAMES }),
      [`PUT ${PATH}/names`]: training({ said_names: [...NAMES, { word: "Asha", say_as: "Aasha" }] }),
    });
    expect(await screen.findByDisplayValue("Kom pally")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save for every agent" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a name" }));
    const save = screen.getByRole("button", { name: "Save for every agent" });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.change(screen.getAllByLabelText("Name")[1], { target: { value: " Asha " } });
    fireEvent.click(save);
    expect(await screen.findByText(NAMES_HALF)).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText("Say it as")[1], { target: { value: "Aasha" } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(JSON.parse(page.calls.find((c) => c.method === "PUT")?.body ?? "{}")).toEqual({
        names: [...NAMES, { word: "Asha", say_as: "Aasha" }],
        expected_digest: "s1",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save for every agent" })).toBeNull());
  });

  it("says somebody else changed the list, then saves what was typed onto the latest", async () => {
    const theirs = training({ said_names: [...NAMES, { word: "Ongole", say_as: "Vongolu" }], said_names_digest: "s2" });
    let elsewhere = false;
    const page = await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: () => (elsewhere ? theirs : training({ said_names: NAMES })),
      [`PUT ${PATH}/names`]: () => {
        if (elsewhere) return theirs;
        elsewhere = true;
        return changedElsewhere("said_names", "Someone else changed these names while you were editing.");
      },
    });
    fireEvent.change(await screen.findByDisplayValue("Kom pally"), { target: { value: "Kompalli" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for every agent" }));
    expect(await screen.findByText(/Someone else changed these names/)).toBeTruthy();
    expect(screen.getByDisplayValue("Kompalli")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    expect(await screen.findByDisplayValue("Vongolu")).toBeTruthy();
    expect(screen.getByDisplayValue("Kompalli")).toBeTruthy();
    expect(screen.queryByText(/Someone else changed these names/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save for every agent" }));
    await waitFor(() => {
      const puts = page.calls.filter((c) => c.method === "PUT").map((c) => JSON.parse(c.body ?? "{}"));
      expect(puts[1]).toEqual({
        names: [{ word: "Kompally", say_as: "Kompalli" }, { word: "Ongole", say_as: "Vongolu" }],
        expected_digest: "s2",
      });
    });
  });

  it("names a name that is there twice, and Cancel puts the list back", async () => {
    await renderClientPage(<HowTheySpeak />, { "/v1/me": OWNER, [PATH]: training({ said_names: NAMES }) });
    expect(await screen.findByDisplayValue("Kompally")).toBeTruthy();
    expect(nameProblems([...NAMES, { word: "KOMPALLY ", say_as: "x" }, { word: "", say_as: "" }])).toEqual([
      undefined,
      NAMES_TWICE,
      undefined,
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Kompally" }));
    expect(screen.queryByDisplayValue("Kompally")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByDisplayValue("Kompally")).toBeTruthy();
  });
});

describe("About the business, saved over somebody else's words", () => {
  it("is refused, keeps what was typed, and replaces them only once it has said so", async () => {
    const theirs = training({ overview: "We build flats in Miyapur.", overview_digest: "v2" });
    let elsewhere = false;
    const page = await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: () => (elsewhere ? theirs : training({ overview: "We build flats." })),
      [`PUT ${PATH}/overview`]: () => {
        if (elsewhere) return theirs;
        elsewhere = true;
        return changedElsewhere("overview", "Someone else changed this while you were writing.");
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit: your business, in your words" }));
    const box = screen.getByRole("textbox", { name: "Your business, in your words" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "We build villas." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Someone else changed this while/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    expect(await screen.findByText("This changed elsewhere while you were writing")).toBeTruthy();
    expect(box.value).toBe("We build villas.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      const puts = page.calls.filter((c) => c.method === "PUT").map((c) => JSON.parse(c.body ?? "{}"));
      expect(puts).toEqual([
        { overview: "We build villas.", expected_digest: "v1" },
        { overview: "We build villas.", expected_digest: "v2" },
      ]);
    });
  });
});

describe("Company training", () => {
  it("asks before another tab takes a training being edited away", async () => {
    window.history.replaceState(null, "", "/c/acme/knowledge?tab=training");
    try {
      await renderClientPage(<KnowledgeScreen />, {
        "/v1/me": OWNER,
        [PATH]: training({ training: "Be short.", version: 1 }),
        "/v1/kb/notes": { notes: [] },
        "/v1/teach/questions": { items: [], open_count: 0 },
        "/v1/kb/teach/open": { teaching: null },
        "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
        "/v1/business-profile": noReply(),
      });
      fireEvent.click(await screen.findByRole("button", { name: "Edit training" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Training" }), { target: { value: "Be short and kind." } });
      fireEvent.click(screen.getByRole("tab", { name: "What they know" }));
      fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
      expect(screen.getByRole("textbox", { name: "Training" })).toHaveProperty("value", "Be short and kind.");
      expect(window.location.search).toBe("?tab=training");
      fireEvent.click(screen.getByRole("tab", { name: "Questions" }));
      fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
      expect(screen.getByRole("tab", { name: "Questions", selected: true })).toBeTruthy();
      // The address follows, so a reload opens the same tab.
      expect(window.location.search).toBe("?tab=questions");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it.each(["training", "speak"])("is the Company training tab, opened by ?tab=%s", async (tab) => {
    window.history.replaceState(null, "", `/c/acme/knowledge?tab=${tab}`);
    try {
      await renderClientPage(<KnowledgeScreen />, {
        "/v1/me": OWNER,
        [PATH]: training(),
        "/v1/kb/notes": { notes: [] },
        "/v1/teach/questions": { items: [], open_count: 0 },
        "/v1/kb/teach/open": { teaching: null },
        "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
        "/v1/business-profile": noReply(),
      });
      expect(await screen.findByRole("tab", { name: "Training", selected: true })).toBeTruthy();
      expect(await screen.findByText(TAB_LEAD)).toBeTruthy();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("says Pip writes the training by itself, with no Generate step", async () => {
    await renderClientPage(<HowTheySpeak />, { "/v1/me": OWNER, [PATH]: training() });
    expect(await screen.findByText(TAB_LEAD)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Your business, in your words" })).toBeTruthy();
    expect(screen.getByText(EMPTY_TRAINING)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Generate" })).toBeNull();
    expect(screen.getByRole("button", { name: "Write it myself" })).toBeTruthy();
  });

  it("shows Pip about to rewrite it, and why", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ training: "Address people as sir or madam.", version: 2, proposal: QUEUED }),
    });
    expect(await screen.findByText("Pip rewrites it shortly")).toBeTruthy();
    expect(screen.getByText("when your knowledge changed and when your business details changed")).toBeTruthy();
    expect(reasonWords(["knowledge_changed", "knowledge_changed"])).toBe("when your knowledge changed");
    expect(screen.getByText("Address people as sir or madam.")).toBeTruthy();
  });

  it("says when Pip last wrote it, what it kept, and what newer knowledge replaced", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({
        training: "Address people as sir or madam.",
        version: 4,
        last_write: {
          at: "2026-11-16T05:00:00Z",
          reasons: ["knowledge_changed"],
          owner_edits_kept: 2,
          superseded: ["Delivery is 50 rupees."],
          disclosure: null,
        },
      }),
    });
    expect(await screen.findByText(/^Pip wrote it .+, when your knowledge changed\. It kept 2 of your edits\.$/)).toBeTruthy();
    expect(screen.getByText("Newer knowledge replaced 1")).toBeTruthy();
    expect(screen.getByText("Delivery is 50 rupees.")).toBeTruthy();
    expect(screen.queryByText(/^Pip needs/)).toBeNull();
  });

  it("asks for what the knowledge does not say about the business", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({
        training: "Address people as sir or madam.",
        version: 4,
        last_write: {
          at: "2026-11-16T05:00:00Z",
          reasons: ["knowledge_changed"],
          owner_edits_kept: 0,
          superseded: [],
          disclosure: null,
          missing: ["business", "customers"],
        },
      }),
    });
    const card = await screen.findByRole("region", { name: "Pip needs 2 things more" });
    expect(card.textContent).toContain("Your knowledge does not say what your business does and who your customers are.");
    fireEvent.click(within(card).getByRole("button", { name: "Write it" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your business, in your words" })));
    // Nobody who may not add a file is offered to.
    expect(within(card).queryByRole("button", { name: "Add a file" })).toBeNull();
  });

  it("Rewrite now starts Pip's write", async () => {
    const page = await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ training: "Address people as sir or madam.", version: 2 }),
      [`POST ${PATH}/proposal`]: { ...QUEUED, reasons: ["owner_asked"] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Rewrite now" }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "POST" && c.path === `${PATH}/proposal`)).toBe(true));
  });

  it("keeps Pip's writing from an operator viewing the account, whose words they may still edit", async () => {
    window.history.replaceState(null, "", "/c/acme/knowledge?view=admin");
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": { ...OWNER, impersonating: true, withheld_acts: ["billing.ai_assist"] },
      [PATH]: training({ training: "Address people as sir or madam.", version: 2 }),
    });
    const rewrite = await screen.findByRole("button", { name: "Rewrite now" });
    await waitFor(() => expect(rewrite.getAttribute("title")).toMatch(/^AI help here spends the client's own allowance/));
    expect(rewrite.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Edit training" }).hasAttribute("disabled")).toBe(false);
    window.history.replaceState(null, "", "/");
  });

  it("holds Rewrite now back while Pip is writing", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ training: "Address people as sir or madam.", proposal: { ...QUEUED, status: "drafting" } }),
    });
    expect(await screen.findByText("Pip is rewriting it")).toBeTruthy();
    // It shows it is working (the spinner) and ignores presses, rather than greying out.
    const button = screen.getByRole("button", { name: "Rewrite now" });
    expect(button.getAttribute("data-status")).toBe("pending");
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps Rewrite now spinning while the rewrite waits its turn", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ training: "Address people as sir or madam.", proposal: QUEUED }),
    });
    expect(await screen.findByText("Pip rewrites it shortly")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rewrite now" }).getAttribute("data-status")).toBe("pending");
  });

  it("saves the owner's words about the business", async () => {
    const page = await renderClientPage(<ToastProvider><HowTheySpeak /></ToastProvider>, {
      "/v1/me": OWNER,
      [PATH]: training(),
      [`PUT ${PATH}/overview`]: training({ overview: "We build flats in Kompally." }),
    });
    fireEvent.change(await screen.findByRole("textbox", { name: "Your business, in your words" }), {
      target: { value: "We build flats in Kompally." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(page.calls.some((c) => c.method === "PUT")).toBe(true));
    const sent = page.calls.find((c) => c.method === "PUT");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({ overview: "We build flats in Kompally.", expected_digest: "v1" });
    // Agents never read these words: Pip writes the training from them, a minute later.
    expect(await screen.findByText("Saved. Pip updates the training from it.")).toBeTruthy();
  });

  it("saves the owner's edit of the training as their own words", async () => {
    const page = await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ training: "Address people as sir or madam.", version: 1 }),
      [`PUT ${PATH}/training`]: training({ training: "Call people sir.", version: 2, owner_edited: true }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit training" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Training" }), { target: { value: "Call people sir." } });
    fireEvent.click(screen.getByRole("button", { name: "Save for every agent" }));
    await waitFor(() => expect(page.calls.some((c) => c.path === `${PATH}/training`)).toBe(true));
    const sent = page.calls.find((c) => c.path === `${PATH}/training`);
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({ training: "Call people sir.", version: 1 });
    expect(await screen.findByText(/It has your edits\./)).toBeTruthy();
  });

  it("shows the saved training with its version and an Edit", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({
        overview: "We build flats.",
        training: "Address people as sir or madam.",
        version: 3,
        updated_at: "2026-11-16T05:00:00Z",
      }),
    });
    expect(await screen.findByText("Address people as sir or madam.")).toBeTruthy();
    expect(screen.getByText("Version 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit training" }));
    expect((screen.getByRole("textbox", { name: "Training" }) as HTMLTextAreaElement).value).toBe(
      "Address people as sir or madam.",
    );
    expect(screen.getByRole("button", { name: "Save for every agent" })).toBeTruthy();
  });

  it("asks before a reload throws away what is typed, in either box", async () => {
    const asksToStay = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ training: "Address people as sir or madam.", version: 3 }),
    });
    const overview = await screen.findByRole("textbox", { name: "Your business, in your words" });
    expect(asksToStay()).toBe(false);
    fireEvent.change(overview, { target: { value: "We build flats." } });
    expect(asksToStay()).toBe(true);
    fireEvent.change(overview, { target: { value: "" } });
    expect(asksToStay()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Edit training" }));
    expect(asksToStay()).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Training" }), { target: { value: "Be warm." } });
    expect(asksToStay()).toBe(true);
  });

  it("offers no way out for a refusal that is not about a script's length", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ overview: "We build flats.", training: "Address people as sir or madam.", version: 3 }),
      [`PUT ${PATH}/training`]: problem(409, {
        type: "https://whybvoice.com/problems/company_training_changed",
        title: "Changed elsewhere",
        status: 409,
        kind: "conflict",
        detail: "Someone else saved the training.",
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit training" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for every agent" }));
    expect(await screen.findByText("Someone else saved the training.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open Campaigns" })).toBeNull();
  });

  it("says a script belongs to a line or campaign, never to an agent (D-1005)", async () => {
    await renderClientPage(<HowTheySpeak />, {
      "/v1/me": OWNER,
      [PATH]: training({ overview: "We build flats.", training: "Address people as sir or madam.", version: 3 }),
    });
    const said = await screen.findByText(TAB_LEAD);
    expect(said.textContent).toMatch(/script wins on its own line or campaign/);
    expect(said.textContent).not.toMatch(/agent/i);
  });
});
