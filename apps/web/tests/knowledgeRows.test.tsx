import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { cloneElement } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import ImprovePage from "@/app/c/[slug]/improve/page";
import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { BusinessProfileScreen } from "@/app/c/[slug]/settings/business/BusinessProfileScreen";
import { PaperworkProvider } from "@/components/paperwork/PaperworkProvider";
import type { Me } from "@/lib/api/client";
import type { KbUpload } from "@/lib/api/kb";
import { ClientRealmProvider } from "@/lib/api/session";

import { expectNoA11yViolations } from "./a11y";
import { businessProfileFixture } from "./businessProfileFixture";
import { FULL_ACCOUNT_IMPROVE, WEEKLY_SUMMARY } from "./fixtures/accountImprove";
import { problem, renderClientPage, type Routes } from "./harness";

/**
 * Knowledge, its Business details and Improve as rows (D-1205): what a folded row says, that a press,
 * a link and a search open it, and that nothing which waits or failed is folded out of sight.
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "kb:write", "org:read", "org:manage", "leads:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const upload = (over: Partial<KbUpload>): KbUpload => ({
  id: "u1",
  source_id: "s1",
  facts_count: 2,
  name: "Price list",
  source_kind: "docx",
  ingest_status: "processed",
  ingest_detail: null,
  review_state: "approved",
  is_live: true,
  version: 1,
  filename: "prices.docx",
  byte_size: 21_000,
  source_url: null,
  text_provenance: "parsed",
  change_detected_at: null,
  read_state: null,
  read_detail: null,
  page_count: null,
  reaches_agents: true,
  call_instructions: [],
  ...over,
});

const note = (id: string, state: string) => ({ id, name: `Note ${id}`, state, version: 1, chunks: 1, changed_at: "2026-12-10T06:00:00Z", restorable: true });

const FACT = { id: "f1", text: "We deliver in Kukatpally.", question: null, pinned: false, origin: "taught", created_at: "2026-10-10T10:00:00Z" };

function routes(over: Routes = {}): Routes {
  return {
    "/v1/me": ME,
    "/v1/agents": [],
    "/v1/inbound-lines": { lines: [{ id: "l1" }, { id: "l2" }, { id: "l3" }] },
    "/v1/campaigns": [{ id: "c1", archived_at: null }, { id: "c2", archived_at: "2026-11-01T00:00:00Z" }],
    "/v1/kb/notes": { notes: [note("1", "in_use"), note("2", "needs_attention")] },
    "/v1/kb/uploads": [upload({}), upload({ id: "u2", name: "Doctors and timings", ingest_status: "error" })],
    "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
    "/v1/kb/knows": { facts: [FACT], facts_state: "live", items: [], pinned_not_yet_on: [] },
    "/v1/teach/questions": { items: [], open_count: 0 },
    "/v1/kb/teach/open": { teaching: null },
    "/v1/business-profile": businessProfileFixture({ faqs: [{ question: "Do you take UPI?", answer: "Yes." }] }),
    ...over,
  };
}

/** A row by its name: what its folded line says, and whether it is open. */
async function row(name: string) {
  const button = await screen.findByRole("button", { name });
  const section = button.closest("section") as HTMLElement;
  return {
    button,
    line: () => (section.firstElementChild?.textContent ?? "").slice(name.length),
    open: () => button.getAttribute("aria-expanded") === "true",
  };
}

beforeEach(() => window.localStorage.clear());

describe("what the agents know, as rows", () => {
  it("folds every kind to its name and what it holds, and says on the row what is not in use", async () => {
    await renderClientPage(<KnowledgePage />, routes());
    expect((await row("Your business")).line()).toBe("Hours, 1 branch");
    expect((await row("Prices and services")).line()).toBe("Consultation");
    // The common questions and the facts together.
    expect((await row("Questions and answers")).line()).toBe("2 answers");
    expect((await row("Files")).line()).toBe("Price list, Doctors and timings1 not working");
    expect((await row("Notes")).line()).toBe("2 notes1 not accepted");
    expect((await row("Pinned facts")).line()).toBe("None yet");
    await waitFor(async () => expect((await row("Scripts")).line()).toBe("3 lines, 1 campaign"));
    expect((await row("Files")).open()).toBe(false);
    fireEvent.click((await row("Files")).button);
    expect(screen.getByRole("button", { name: "More actions for Price list" })).toBeTruthy();
  });

  it("names what it offers in general words where the business quotes no prices", async () => {
    const profile = businessProfileFixture();
    await renderClientPage(<KnowledgePage />, routes({ "/v1/business-profile": { ...profile, wording: { ...profile.wording, price_label: null } } }));
    expect(await row("What you offer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prices and services" })).toBeNull();
  });

  it("opens the row a link names, from the line under them and from the address", async () => {
    await renderClientPage(<KnowledgePage />, routes());
    fireEvent.click(await screen.findByRole("link", { name: "1 note" }));
    expect((await row("Notes")).open()).toBe(true);
    act(() => {
      window.history.replaceState(null, "", "/#knows-facts");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect((await row("Questions and answers")).open()).toBe(true);
  });

  it("opens what a search finds for as long as it lasts, and not for the next visit", async () => {
    const first = await renderClientPage(<KnowledgePage />, routes());
    const search = await screen.findByRole("searchbox", { name: "Search what your agents know" });
    fireEvent.change(search, { target: { value: "kukatpally" } });
    await waitFor(async () => expect((await row("Questions and answers")).open()).toBe(true));
    fireEvent.change(search, { target: { value: "" } });
    await waitFor(async () => expect((await row("Questions and answers")).open()).toBe(false));
    fireEvent.change(search, { target: { value: "kukatpally" } });
    await waitFor(async () => expect((await row("Questions and answers")).open()).toBe(true));
    expect(screen.queryByRole("button", { name: "Files" })).toBeNull();
    first.unmount();
    await renderClientPage(<KnowledgePage />, routes());
    expect((await row("Questions and answers")).open()).toBe(false);
  });

  it("keeps who may add things in reach, and says how it stands", async () => {
    await renderClientPage(<KnowledgePage />, routes({ "/v1/kb/staff-curation": { staff_may_curate_knowledge: true } }));
    await waitFor(async () => expect((await row("Who can add")).line()).toBe("Staff can add too"));
    fireEvent.click((await row("Who can add")).button);
    expect(await screen.findByRole("switch", { name: /Let staff add/ })).toBeTruthy();
  });

  it("draws a failed read as a notice between the rows, never inside a folded one", async () => {
    await renderClientPage(<KnowledgePage />, routes({ "/v1/kb/uploads": problem(503) }));
    const notice = (await screen.findByText("Your files and links did not load.")).closest("[role=alert]") as HTMLElement;
    expect(notice.closest("[data-fold-row]")).toBeNull();
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("counts no answers while one of their two lists did not load", async () => {
    await renderClientPage(<KnowledgePage />, routes({ "/v1/business-profile": problem(503) }));
    await screen.findAllByText("Your business profile did not load.");
    expect((await row("Questions and answers")).line()).toBe("Some did not load");
  });

  it("passes axe with every row open", async () => {
    const { container } = await renderClientPage(<KnowledgePage />, routes());
    await row("Files");
    fireEvent.click(await screen.findByRole("button", { name: "Open all" }));
    await expectNoA11yViolations(container, "Knowledge, every row open");
  });
});

describe("a link followed while Knowledge is open", () => {
  async function mounted(at: string, over: Routes = {}) {
    window.history.replaceState(null, "", at);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = <KnowledgePage />;
    const { rerender } = await renderClientPage(page, routes(over), "acme", client);
    const follow = async (to: string) =>
      act(async () => {
        window.history.replaceState(null, "", to);
        rerender(
          <QueryClientProvider client={client}>
            <ClientRealmProvider slug="acme">
              {/* The same tree the harness drew, or the page would be mounted anew. */}
              <PaperworkProvider>{cloneElement(page)}</PaperworkProvider>
            </ClientRealmProvider>
          </QueryClientProvider>,
        );
      });
    return { follow };
  }
  const card = () => screen.queryByRole("heading", { name: "Teach your agents" });

  it("opens the teaching card, and again once it was closed", async () => {
    const { follow } = await mounted("/c/acme/knowledge?tab=training", { "/v1/company-training": problem(503) });
    expect(await screen.findByRole("button", { name: "Teach your agents" })).toBeTruthy();
    expect(card()).toBeNull();
    await follow("/c/acme/knowledge?teach=1");
    expect(card()).toBeTruthy();
    // The link names no view, so the one on show stays, in the address too.
    expect(screen.getByRole("tab", { name: "Training", selected: true })).toBeTruthy();
    expect(window.location.search).toBe("?teach=1&tab=training");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(card()).toBeNull();
    expect(window.location.search).toBe("?tab=training");
    await follow("/c/acme/knowledge?teach=1");
    expect(card()).toBeTruthy();
  });

  it("opens by itself while a teaching waits to be checked, and cannot be closed over it", async () => {
    await mounted("/c/acme/knowledge", {
      "/v1/kb/teach/open": {
        teaching: { id: "t1", status: "ready", input_kind: "text", words: "We close at 8.", items: [{ kind: "fact", text: "We close at 8.", pinned: false }], agent_id: null, gap_id: null, note: null, error_code: null },
      },
    });
    expect(await screen.findByRole("button", { name: "Save 1 fact" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("opens the teaching card on arrival", async () => {
    await mounted("/c/acme/knowledge?teach=1");
    expect(await screen.findByRole("heading", { name: "Teach your agents" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Teach your agents" })).toBeNull();
  });

  it("asks before the view it leads to takes a half-written fact away, and keeps what is typed in the card", async () => {
    const { follow } = await mounted("/c/acme/knowledge?teach=1");
    fireEvent.change(await screen.findByRole("textbox", { name: "What should your agents know?" }), { target: { value: "We close at 8." } });
    fireEvent.click((await row("Pinned facts")).button);
    fireEvent.click(screen.getByRole("button", { name: "Pin a fact" }));
    fireEvent.change(screen.getByRole("textbox", { name: "The fact" }), { target: { value: "Closed on Diwali." } });

    await follow("/c/acme/knowledge?tab=questions");
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("textbox", { name: "The fact" })).toHaveProperty("value", "Closed on Diwali.");
    expect(window.location.search).toBe("");

    await follow("/c/acme/knowledge?tab=questions");
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("tab", { name: /^Questions/, selected: true })).toBeTruthy();
    expect(window.location.search).toBe("?tab=questions");
    expect(screen.getByRole("textbox", { name: "What should your agents know?" })).toHaveProperty("value", "We close at 8.");
  });
});

describe("Training, as rows", () => {
  it("says what each holds, and opens the row that a missing part is written in", async () => {
    window.history.replaceState(null, "", "/?tab=training");
    await renderClientPage(<KnowledgePage />, routes({
      "/v1/company-training": {
        overview: "We build villas.",
        overview_digest: "v1",
        overview_max: 4000,
        training: "Be short.",
        training_max: 6000,
        version: 3,
        updated_at: null,
        proposal: null,
        last_write: { at: "2026-12-20T06:00:00Z", reasons: [], owner_edits_kept: 0, disclosure: null, missing: ["customers"], superseded: [] },
        owner_edited: false,
        said_names: [{ word: "Kompally", say_as: "Kom-palli" }],
        said_names_digest: "s1",
        said_names_max: 30,
      },
    }));
    const about = async () => (await screen.findByRole("button", { name: "About the business" })).getAttribute("aria-expanded");
    const training = (await screen.findAllByRole("button", { name: "Training" }))[0]!;
    expect(training.closest("section")?.firstElementChild?.textContent).toBe("TrainingVersion 31 part missing");
    expect((await row("How to say names")).line()).toBe("Kompally");
    expect(await about()).toBe("false");
    fireEvent.click(training);
    fireEvent.click(screen.getByRole("link", { name: "Write about the business" }));
    expect(await about()).toBe("true");
  });
});

describe("Business details, as rows", () => {
  const screenAt = (over: Parameters<typeof businessProfileFixture>[0] = {}) =>
    renderClientPage(<BusinessProfileScreen />, { "/v1/me": ME, "/v1/business-profile": businessProfileFixture(over), "/v1/agents": [] });

  it("says each answer on its line, and what one still lacks", async () => {
    await screenAt();
    expect((await row("Opening hours")).line()).toBe("6 days not set");
    expect((await row("What you offer")).line()).toBe("Consultation");
    expect((await row("Common questions")).line()).toBe("None yet");
    expect((await row("Business name")).line()).toBe("Sri ClinicNo legal name yet");
    fireEvent.click((await row("Business name")).button);
    expect(screen.getByRole("link", { name: "Verify your business" }).getAttribute("href")).toBe("/c/acme/verify-business");
  });

  it("marks the answer an agent needs before it takes calls", async () => {
    await screenAt({ contacts: [], blockers: [{ code: "no_contact", step: "contacts", message: "Add somebody callers can reach." }] });
    expect((await row("People who take calls")).line()).toBe("None yetNeeded");
  });

  it("says on a folded row that what is typed in it is not saved", async () => {
    const { container } = await screenAt();
    const branches = await row("Branches and address");
    fireEvent.click(branches.button);
    fireEvent.change(await screen.findByDisplayValue("1 Test Road, Hyderabad"), { target: { value: "2 Test Road, Hyderabad" } });
    fireEvent.click(branches.button);
    expect(branches.open()).toBe(false);
    expect(branches.line()).toBe("MainNot saved");
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await expectNoA11yViolations(container, "Business details, every row open");
  });
});

describe("Improve, as rows", () => {
  it("answers on each line, with what to fix as a chip, and keeps the people waiting in sight", async () => {
    await renderClientPage(<ImprovePage params={Promise.resolve({ slug: "acme" })} />, {
      "/v1/me": ME,
      "/v1/improve": FULL_ACCOUNT_IMPROVE,
      "/v1/improve/weekly-summaries?limit=2": [WEEKLY_SUMMARY],
      "/v1/teach/questions": { items: [], open_count: 0 },
    });
    expect(await screen.findByRole("list", { name: "People waiting on you" })).toBeTruthy();
    expect((await row("Number health")).line()).toBe("2 numbers1 answered less");
    expect((await row("Shared mistakes")).line()).toBe("Said the same line again1 to fix");
    expect((await row("Compare campaigns")).line()).toBe("Best: Rytu Khata installs, 50% reach the goal");
    expect((await row("Cost per result")).line()).toBe("₹17 per goal");
    expect((await row("Open questions")).line()).toBe("None open");
    fireEvent.click((await row("Compare campaigns")).button);
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("says a read that failed on the row itself", async () => {
    await renderClientPage(<ImprovePage params={Promise.resolve({ slug: "acme" })} />, {
      "/v1/me": ME,
      "/v1/improve": FULL_ACCOUNT_IMPROVE,
      "/v1/improve/weekly-summaries?limit=2": [WEEKLY_SUMMARY],
      "/v1/teach/questions": problem(503),
    });
    await waitFor(async () => expect((await row("Open questions")).line()).toBe("Did not load"));
  });
});
