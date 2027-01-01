import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { cloneElement } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { PaperworkProvider } from "@/components/paperwork/PaperworkProvider";
import type { Me } from "@/lib/api/client";
import type { KbUpload } from "@/lib/api/kb";
import { ClientRealmProvider } from "@/lib/api/session";

import { businessProfileFixture } from "./businessProfileFixture";
import { problem, renderClientPage, type Routes } from "./harness";

/**
 * A link followed while Knowledge is open opens what it names.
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

beforeEach(() => window.localStorage.clear());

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
  const card = () => screen.queryByRole("heading", { name: "What should your agents know?" });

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
    expect(await screen.findByRole("heading", { name: "What should your agents know?" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Teach your agents" })).toBeNull();
  });

  it("asks before the view it leads to takes a half-written fact away, and keeps what is typed in the card", async () => {
    const { follow } = await mounted("/c/acme/knowledge?teach=1");
    fireEvent.change(await screen.findByRole("textbox", { name: "What should your agents know?" }), { target: { value: "We close at 8." } });
    fireEvent.click(await screen.findByRole("button", { name: "Pin a fact" }));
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

