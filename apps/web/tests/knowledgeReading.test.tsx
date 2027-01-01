import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { SourceScreen } from "@/app/c/[slug]/knowledge/[sourceId]/SourceScreen";
import { siteState } from "@/app/c/[slug]/knowledge/SourceCards";
import { digestLine, shownDigest, writtenForLine } from "@/app/c/[slug]/knowledge/SourceDigest";
import { uploadState, uploadTone } from "@/app/c/[slug]/knowledge/uploadCopy";
import type { Me } from "@/lib/api/client";
import { useKbUploads, type KbUpload } from "@/lib/api/kb";
import { useClientSession } from "@/lib/api/session";
import { namesWholeSite, webAddress, type Digest, type SiteOut } from "@/lib/api/knowledgeReading";

import { businessProfileFixture } from "./businessProfileFixture";
import { problem, renderClientPage, type Routes } from "./harness";
import { SCRIPT_COUNTS, teachingOpen } from "./rows";

teachingOpen();

/** Whole websites, and what a source says before its full words (D-1348, D-1349). */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "kb:write", "org:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};
const SITE = "0192f0aa-5555-7000-8000-000000000001";

function upload(over: Partial<KbUpload> = {}): KbUpload {
  return {
    id: "u1",
    source_id: "s1",
    facts_count: 4,
    name: "Rate card.pdf",
    source_kind: "pdf",
    ingest_status: "processed",
    review_state: "approved",
    is_live: true,
    version: 1,
    read_state: "ready",
    reaches_agents: true,
    ...over,
  };
}

const page = (id: string, name: string, over: Partial<KbUpload> = {}) =>
  upload({ id, source_id: `s-${id}`, name, source_kind: "url", source_url: `https://lotusbakes.example/${id}`, site_id: SITE, ...over });

const digest = (over: Partial<Digest> = {}): Digest => ({
  about: "Lotus Bakes makes cakes to order and delivers in the city.",
  written_for: "callers",
  private: false,
  points: [
    { topic: "price", text: "A 1 kg cake starts at 900 rupees." },
    { topic: "offer", text: "Birthday and wedding cakes." },
    { topic: "price", text: "Delivery is 60 rupees." },
  ],
  ...over,
});

function site(over: Partial<SiteOut> = {}): SiteOut {
  return {
    id: SITE,
    home_url: "https://lotusbakes.example/",
    host: "lotusbakes.example",
    state: "ready",
    detail: null,
    pages_read: 2,
    pages_found: 9,
    can_read_more: true,
    pages: ["home", "prices"].map((id) => ({
      upload_id: id,
      source_id: `s-${id}`,
      name: id === "home" ? "Lotus Bakes" : "Prices",
      url: `https://lotusbakes.example/${id}`,
      read_state: "ready",
      digest_state: null,
    })),
    digest: digest(),
    digest_state: "ready",
    read_at: "2026-12-30T05:00:00Z",
    created_at: "2026-12-30T04:58:00Z",
    ...over,
  };
}

const PAGES = [page("home", "Lotus Bakes"), page("prices", "Prices")];

/** One source on its own page. */
const openSource = (sourceId: string, routes: Routes) => renderClientPage(<SourceScreen sourceId={sourceId} />, { "/v1/me": OWNER, "/v1/kb/uploads": [], ...routes });

function open(routes: Routes = {}) {
  return renderClientPage(<KnowledgePage />, {
    "/v1/me": OWNER,
    "/v1/agents": [],
    "/v1/kb/notes": { notes: [] },
    "/v1/kb/uploads": [],
    ...SCRIPT_COUNTS,
    "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
    "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
    "/v1/teach/questions": { items: [], open_count: 0 },
    "/v1/kb/teach/open": { teaching: null },
    "/v1/business-profile": businessProfileFixture(),
    ...routes,
  });
}

const row = (name: string) => screen.getByRole("link", { name }).closest("li")!;
const sent = (calls: { method: string; path: string; body: string | null }[], method: string, path: string) =>
  calls.filter((call) => call.method === method && call.path === path).map((call) => JSON.parse(call.body ?? "null") as unknown);

describe("an account with more files than one answer holds", () => {
  const files = Array.from({ length: 200 }, (_, at) => upload({ id: `f${at}`, source_id: `sf${at}`, name: `Price list ${at}.pdf` }));

  /** The website from the list as the screens read it, and how many rows that list has. */
  function Website() {
    const uploads = useKbUploads(useClientSession()).data;
    return uploads ? <p>{`${siteState(site(), uploads.filter((one) => one.site_id === SITE)).label}, ${uploads.length}`}</p> : null;
  }

  it("still has a website's pages, which stand after the files", async () => {
    await renderClientPage(<Website />, {
      "/v1/me": OWNER,
      "/v1/kb/uploads": files,
      // A file added meanwhile moves the last one onto the second page too.
      "/v1/kb/uploads?offset=200": [files[199]!, ...PAGES],
    });
    expect(await screen.findByText("In use, 202")).toBeTruthy();
  });
});

describe("adding a whole website", () => {
  it("takes an address with no page in it for the whole website, and the owner can say otherwise", async () => {
    const { calls } = await open({ "POST /v1/kb/sites": site({ state: "reading", pages: [], pages_read: 0 }), "POST /v1/kb/links": PAGES[0] });
    fireEvent.click(await screen.findByRole("radio", { name: "A website" }));
    const box = screen.getByLabelText("Web address");
    const choice = screen.getByRole("group", { name: "How much of it to read" });
    const chosen = () => within(choice).getByRole("radio", { checked: true }).closest("label")?.textContent;
    // Nothing typed yet: the choice it opens on is the one most people want.
    expect(chosen()).toBe("Whole website");
    fireEvent.change(box, { target: { value: "https://lotusbakes.example/prices" } });
    expect(chosen()).toBe("Only this page");
    expect(screen.getByText("Your agents read that one page.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read page" })).toBeTruthy();
    fireEvent.change(box, { target: { value: "lotusbakes.example" } });
    expect(chosen()).toBe("Whole website");
    expect(screen.queryByText("Your agents read that one page.")).toBeNull();
    fireEvent.change(box, { target: { value: "https://lotusbakes.example/prices" } });
    fireEvent.click(within(choice).getByRole("radio", { name: "Whole website" }));
    fireEvent.click(screen.getByRole("button", { name: "Read website" }));
    await waitFor(() => expect(sent(calls, "POST", "/v1/kb/sites")).toEqual([{ url: "https://lotusbakes.example/prices" }]));
    expect(sent(calls, "POST", "/v1/kb/links")).toEqual([]);
  });

  it("adds the https:// people leave out, and refuses what is no address", () => {
    expect(webAddress("lotusbakes.example")).toBe("https://lotusbakes.example");
    expect(webAddress(" http://lotusbakes.example/a ")).toBe("http://lotusbakes.example/a");
    for (const typed of ["", "lotus", "lotus bakes.example", "ftp://lotusbakes.example"]) expect(webAddress(typed), typed).toBeNull();
    expect(namesWholeSite("https://lotusbakes.example/")).toBe(true);
    expect(namesWholeSite("lotusbakes.example/?a=1")).toBe(false);
  });
});

describe("a website in the list", () => {
  it("is one card that says what it holds in short, with its pages on its own page and each removable", async () => {
    const lists = { "/v1/kb/sites": [site()], "/v1/kb/uploads": [...PAGES, page("alone", "Offers page", { site_id: null })] };
    const first = await open(lists);
    await screen.findByRole("link", { name: "lotusbakes.example" });
    const own = row("lotusbakes.example");
    expect(within(own).getByText("In use")).toBeTruthy();
    expect(within(own).getByText("Website, 2 pages")).toBeTruthy();
    expect(within(own).getByText(digest().about)).toBeTruthy();
    // Its pages are not cards of their own; the page given alone is.
    expect(screen.queryByRole("link", { name: "Prices" })).toBeNull();
    expect(screen.getByRole("link", { name: "Offers page" })).toBeTruthy();
    expect(within(own).getByRole("link", { name: "lotusbakes.example" }).getAttribute("href")).toBe(`/c/acme/knowledge/${SITE}`);
    first.unmount();

    const { calls } = await openSource(SITE, { ...lists, "DELETE /v1/kb/uploads/prices": { still_in_scripts: [] } });
    const pages = await screen.findByRole("list", { name: "Pages of lotusbakes.example" });
    expect(within(pages).getAllByRole("listitem")).toHaveLength(2);
    expect(within(pages).getByRole("link", { name: "Prices" }).getAttribute("href")).toBe("/c/acme/knowledge/prices");
    fireEvent.click(within(pages).getByRole("button", { name: "More actions for Prices" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    await waitFor(() => expect(sent(calls, "DELETE", "/v1/kb/uploads/prices")).toHaveLength(1));
  });

  it("leads a page of it back to the website, not to the list", async () => {
    await openSource("prices", { "/v1/kb/sites": [site()], "/v1/kb/uploads": PAGES, "/v1/kb/uploads/prices/text?page=1": problem(404) });
    expect((await screen.findByRole("link", { name: "lotusbakes.example" })).getAttribute("href")).toBe(`/c/acme/knowledge/${SITE}`);
  });

  it("reads further only when there is more, and goes only after it is asked", async () => {
    const { calls } = await openSource(SITE, {
      "/v1/kb/sites": [site()],
      "/v1/kb/uploads": PAGES,
      [`POST /v1/kb/sites/${SITE}/read`]: site(),
      [`DELETE /v1/kb/sites/${SITE}`]: null,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Read more pages" }));
    await waitFor(() => expect(sent(calls, "POST", `/v1/kb/sites/${SITE}/read`)).toEqual([{ more: true }]));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    const asked = await screen.findByRole("dialog", { name: "Remove lotusbakes.example?" });
    expect(within(asked).getByText("Its 2 pages go too.")).toBeTruthy();
    expect(sent(calls, "DELETE", `/v1/kb/sites/${SITE}`)).toHaveLength(0);
    fireEvent.click(within(asked).getByRole("button", { name: "Remove it" }));
    await waitFor(() => expect(sent(calls, "DELETE", `/v1/kb/sites/${SITE}`)).toHaveLength(1));
  });

  it("does not offer to read further where every page found was read", async () => {
    await openSource(SITE, { "/v1/kb/sites": [site({ can_read_more: false })], "/v1/kb/uploads": PAGES });
    expect(await screen.findByRole("button", { name: "Read again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Read more pages" })).toBeNull();
  });

  it("says a failed read of the websites, and still shows their pages", async () => {
    await open({ "/v1/kb/sites": () => problem(500, { detail: "Something went wrong." }), "/v1/kb/uploads": PAGES });
    expect(await screen.findByText("Your websites did not load.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Prices" })).toBeTruthy();
  });

  it("does not call an account with a website still being read empty", async () => {
    await open({
      "/v1/business-profile": businessProfileFixture({ services: [], faqs: [] }),
      "/v1/kb/sites": [site({ state: "reading", pages: [], pages_read: 0, digest: null, digest_state: null, can_read_more: false })],
    });
    expect(await screen.findByText("lotusbakes.example")).toBeTruthy();
    expect(screen.getByText("Website, Finding its pages")).toBeTruthy();
    expect(screen.queryByText(/Nothing is here yet/)).toBeNull();
  });

  it("claims it is in use only for the pages that are", () => {
    expect(siteState(site(), PAGES).label).toBe("In use");
    expect(siteState(site(), [PAGES[0]!, page("prices", "Prices", { is_live: false, review_state: "pending_approval" })]).label).toBe("1 of 2 in use");
    expect(siteState(site({ state: "failed", detail: "The site refused us." }), []).meaning).toBe("The site refused us.");
  });
});

describe("what a source says, in short", () => {
  it("shows the short version first, each point under the question it answers, and the full text behind its button", async () => {
    const { calls } = await openSource("u1", {
      "/v1/kb/uploads": [upload({ digest: digest(), digest_state: "ready" })],
      "/v1/kb/uploads/u1/text?page=1": { upload_id: "u1", name: "x", kind: "file", state: "in_use", reaches_agents: true, origin: "x", version: 1, page: 1, pages: 1, sections: [{ label: "", content: "Full words." }], note: null },
    });
    expect(await screen.findByText(digest().about)).toBeTruthy();
    const cost = screen.getByRole("region", { name: "What does it cost?" });
    expect(within(cost).getAllByRole("listitem").map((point) => point.textContent)).toEqual(["A 1 kg cake starts at 900 rupees.", "Delivery is 60 rupees."]);
    expect(screen.getByRole("region", { name: "What do you offer?" })).toBeTruthy();
    expect(calls.some((call) => call.path.includes("/text"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show: Every word on it" }));
    expect(await screen.findByText("Full words.")).toBeTruthy();
  });

  it("says each reason there is no short version, and never shows one of words that changed", () => {
    const full = "The full text is below.";
    expect(digestLine({ digest_state: "writing" }, full)).toBe("Writing it in short…");
    expect(digestLine({ digest_state: "failed" }, full)).toBe("Could not write it in short. The full text is below.");
    expect(digestLine({ digest_state: "no_allowance" }, full)).toBe("This month's AI help is used up. The full text is below.");
    expect(digestLine({ digest_state: null }, full)).toBeNull();
    expect(shownDigest({ digest: digest(), digest_state: "failed" })).toBeNull();
  });
});

describe("a source that was not written for callers", () => {
  const deck = upload({ name: "Plan 2027.pdf", digest: digest({ written_for: "investors" }), digest_state: "ready", calls_use: "asked" });

  it("asks whether agents should use it, and keeps it off calls when told to", async () => {
    const { calls } = await open({
      "/v1/kb/uploads": [deck],
      "PUT /v1/kb/uploads/u1/use-on-calls": { ...deck, calls_use: "no", is_live: false },
    });
    const ask = await screen.findByRole("group", { name: "Use Plan 2027.pdf on calls?" });
    expect(row("Plan 2027.pdf").textContent).toContain("Use it on calls?");
    expect(row("Plan 2027.pdf").textContent).toContain("This looks like it is for investors.");
    fireEvent.click(within(ask).getByRole("button", { name: "No, keep it off" }));
    await waitFor(() => expect(sent(calls, "PUT", "/v1/kb/uploads/u1/use-on-calls")).toEqual([{ use: false }]));
  });

  it("stays on the page once it is off calls, with the way back", async () => {
    const off: KbUpload = { ...deck, calls_use: "no", is_live: false };
    const { calls } = await open({ "/v1/kb/uploads": [off], "PUT /v1/kb/uploads/u1/use-on-calls": { ...deck, calls_use: "yes" } });
    await screen.findByRole("link", { name: "Plan 2027.pdf" });
    expect(within(row("Plan 2027.pdf")).getByText("Off calls")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use it on calls" }));
    await waitFor(() => expect(sent(calls, "PUT", "/v1/kb/uploads/u1/use-on-calls")).toEqual([{ use: true }]));
  });

  it("counts as waiting for the owner, and off calls is never called in use", () => {
    expect(uploadTone(deck)).toBe("warn");
    // "Approved, not live" is on its way to the agents on any other row.
    expect(uploadState({ ...deck, calls_use: "no", is_live: false }).label).toBe("Off calls");
    expect(uploadState({ ...deck, calls_use: null, is_live: false }).label).toBe("Approved, not in use yet");
  });

  it("words it by who it is for", () => {
    expect(writtenForLine(digest({ written_for: "staff" }))).toBe("This looks like it is for your staff.");
    expect(writtenForLine(digest({ private: true }))).toBe("This looks private.");
  });
});
