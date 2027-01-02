import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SourceScreen } from "@/app/c/[slug]/knowledge/[sourceId]/SourceScreen";
import { USED_WHERE } from "@/app/c/[slug]/knowledge/[sourceId]/UploadPage";
import type { Me } from "@/lib/api/client";
import type { KbUpload, KbUploadText } from "@/lib/api/kb";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, stillLoading, type Routes } from "./harness";

/**
 * ONE SOURCE'S OWN PAGE (D-893 L8): the words we hold for a file or link, a page at a time, whether the
 * agents use it, what we could not read of it, and Rename, Replace file and Remove.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "kb:write"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};
const STAFF: Me = { ...OWNER, role: "staff", permissions: ["agents:read"] };

const MENU: KbUpload = {
  id: "u1",
  source_id: "s1",
  facts_count: 0,
  name: "Menu.pdf",
  source_kind: "pdf",
  ingest_status: "processed",
  ingest_detail: null,
  review_state: "approved",
  is_live: true,
  version: 1,
  filename: "Menu.pdf",
  byte_size: 2048,
  source_url: null,
  text_provenance: null,
  change_detected_at: null,
  read_state: "ready",
  read_detail: null,
  page_count: 2,
  reaches_agents: true,
};

function page(n: number, words: string): KbUploadText {
  return {
    upload_id: "u1",
    name: "Menu.pdf",
    kind: "file",
    state: "in_use",
    reaches_agents: true,
    origin: "Menu.pdf",
    version: 1,
    page: n,
    pages: 2,
    sections: [{ label: `Page ${n}`, content: words }],
    note: "2 pages",
  };
}

async function openSource(me: Me = OWNER, over: Routes = {}, id = "u1") {
  return await renderClientPage(<SourceScreen sourceId={id} />, {
    "/v1/me": me,
    "/v1/kb/uploads": [MENU],
    "/v1/kb/uploads/u1/text?page=1": page(1, "Thali costs 180 rupees."),
    "/v1/kb/uploads/u1/text?page=2": page(2, "Open all seven days."),
    ...over,
  });
}

describe("one source's page", () => {
  it("shows the stored words a page at a time, under its name and the way back", async () => {
    await openSource();
    expect(await screen.findByText("Thali costs 180 rupees.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Menu.pdf" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "What they know" }).getAttribute("href")).toBe("/c/acme/knowledge");
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Open all seven days.")).toBeTruthy();
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  });

  it("says agents have it only once the server says its words reach them", async () => {
    const first = await openSource();
    expect(await screen.findByText("Every agent has it now.")).toBeTruthy();
    first.unmount();
    await openSource(OWNER, { "/v1/kb/uploads": [{ ...MENU, read_state: null, reaches_agents: false }] });
    expect(await screen.findByText("Not read yet")).toBeTruthy();
    expect(screen.queryByText("Every agent has it now.")).toBeNull();
  });

  it("says what is missing only where the server says a part was not read", async () => {
    const first = await openSource();
    expect(await screen.findByText("If it changes")).toBeTruthy();
    expect(screen.queryByText("What is missing")).toBeNull();
    first.unmount();
    await openSource(OWNER, { "/v1/kb/uploads": [{ ...MENU, read_detail: "We read 1 of 2 pages." }] });
    expect(await screen.findByText("What is missing")).toBeTruthy();
    expect(screen.getByText("We read 1 of 2 pages.")).toBeTruthy();
  });

  it("renames through the API, the same call Pip's rename makes", async () => {
    const { calls } = await openSource(OWNER, { "PATCH /v1/kb/uploads/u1": { ...MENU, name: "Lunch menu" } });
    fireEvent.click(await screen.findByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("New name"), { target: { value: "Lunch menu" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => {
      const patch = calls.find((c) => c.method === "PATCH" && c.path === "/v1/kb/uploads/u1");
      expect(patch?.body).toBe(JSON.stringify({ name: "Lunch menu" }));
    });
    // The form gives the focus back to the button it came from.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rename" })));
  });

  it("shows the new name of a file that was watched while it was read", async () => {
    // It polled itself while its PDF was read, so it holds its own copy; the rename re-reads the list,
    // and that copy must not keep the old name on screen.
    let listed: KbUpload = { ...MENU, read_state: "reading" };
    await openSource(OWNER, {
      "/v1/kb/uploads": () => [listed],
      "/v1/kb/uploads/u1": MENU,
      "PATCH /v1/kb/uploads/u1": () => {
        listed = { ...MENU, name: "Lunch menu" };
        return listed;
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("New name"), { target: { value: "Lunch menu" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Lunch menu" })).toBeTruthy();
  });

  it("offers to read a PDF again and asks the API to", async () => {
    const { calls } = await openSource(OWNER, { "POST /v1/kb/uploads/u1/read": { ...MENU, read_state: "reading" } });
    fireEvent.click(await screen.findByRole("button", { name: "Read again" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/kb/uploads/u1/read")).toBe(true));
  });

  it("keeps a file off calls, one nobody was asked about too", async () => {
    const { calls } = await openSource(OWNER, { "PUT /v1/kb/uploads/u1/use-on-calls": { ...MENU, calls_use: "no", is_live: false } });
    expect(await screen.findByRole("radio", { name: "Agents use it", checked: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Keep it off calls" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toBe(JSON.stringify({ use: false })));
  });

  it("asks before it removes", async () => {
    const { calls } = await openSource();
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("dialog", { name: "Remove Menu.pdf?" })).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("shows a reader who may not change knowledge the words and nothing to change them with", async () => {
    await openSource(STAFF);
    expect(await screen.findByText("Thali costs 180 rupees.")).toBeTruthy();
    for (const name of ["Rename", "Remove", "Read again"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByLabelText(/The new file for/)).toBeNull();
    expect((screen.getByRole("radio", { name: "Keep it off calls" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("says a source that is gone is gone, and one that could not be looked for did not load", async () => {
    const first = await openSource(OWNER, {}, "elsewhere");
    expect(await screen.findByText("It was removed, or a newer one took its place.")).toBeTruthy();
    first.unmount();
    await openSource(OWNER, { "/v1/kb/uploads": problem(503) });
    expect(await screen.findByText("Your files and websites did not load.")).toBeTruthy();
    expect(screen.queryByText(/It was removed/)).toBeNull();
  });

  it("calls nothing gone from a list read before it was added", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["kb-uploads", "acme"], [MENU]);
    client.setQueryData(["kb-sites", "acme"], []);
    await renderClientPage(<SourceScreen sourceId="just-added" />, { "/v1/me": OWNER, "/v1/kb/uploads": stillLoading(), "/v1/kb/sites": [] }, "acme", client);
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.queryByText(/It was removed/)).toBeNull();
  });

  it("offers to read again one we could not read, and no yes to words that are not there", async () => {
    const unread: KbUpload = { ...MENU, ingest_status: "received", review_state: "pending_approval", is_live: false, read_state: "failed", read_detail: "We could not read it just now." };
    await openSource(OWNER, { "/v1/kb/uploads": [unread] });
    expect(await screen.findByRole("button", { name: "Read again" })).toBeTruthy();
    expect(screen.getByLabelText("The new file for Menu.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Yes, this is right" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Progress of Menu.pdf" })).toBeNull();
  });

  it("lists every thing its figure counts", async () => {
    await openSource(OWNER, {
      "/v1/kb/uploads": [{ ...MENU, facts_count: 2 }],
      "/v1/kb/sources/s1/preview": ["Thali.", "Lassi."].map((body, idx) => ({ idx, content: body, body, section: null, chars: 6, gloss: null, gloss_model: null })),
    });
    expect((await screen.findByRole("link", { name: "2 things learned" })).getAttribute("href")).toBe("#what-agents-learned");
    fireEvent.click(screen.getByRole("button", { name: "Show: What agents learned" }));
    expect(within(await screen.findByRole("list", { name: "What it learned" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("is accessible", async () => {
    const { container } = await openSource();
    await screen.findByText("Thali costs 180 rupees.");
    await expectNoA11yViolations(container, "one source");
  });
});

describe("a photo beside what we read off it", () => {
  const BOARD: KbUpload = {
    ...MENU,
    name: "Counter board",
    source_kind: "image",
    filename: "board.jpg",
    ingest_status: "received",
    text_provenance: "ocr",
    review_state: "pending_approval",
    is_live: false,
    read_state: null,
    page_count: null,
  };
  const words = [{ idx: 0, content: "Nose pads 150\nWelding 350", body: "", section: null, chars: 9, gloss: null, gloss_model: null }];
  const open = (over: Partial<KbUpload>, photo: unknown = { picture: true }) =>
    openSource(OWNER, {
      "/v1/kb/uploads": [{ ...BOARD, ...over }],
      "/v1/kb/sources/s1/preview": words,
      "/v1/kb/uploads/u1/photo": photo,
    });

  afterEach(() => vi.unstubAllGlobals());

  it("is drawn from our own address, held in the page, and never from the file store", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:board", revokeObjectURL: () => undefined }));
    const { calls } = await open({});
    expect((await screen.findByRole("img", { name: "What you sent: Counter board" })).getAttribute("src")).toBe("blob:board");
    expect(calls.some((c) => c.path.endsWith("/original"))).toBe(false);
    expect(within(screen.getByRole("list", { name: "What we read" })).getAllByRole("listitem")).toHaveLength(2);
  });

  it("gives way to the file's own card where a browser cannot draw it or it does not come", async () => {
    const first = await open({ filename: "board.heic" });
    expect(await screen.findByText("Open it to compare the two.")).toBeTruthy();
    expect(first.calls.some((c) => c.path.endsWith("/photo"))).toBe(false);
    first.unmount();
    await open({}, problem(503));
    expect(await screen.findByText("Open it to compare the two.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open it" })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("a guide's call instructions", () => {
  const GUIDE: KbUpload = {
    ...MENU,
    source_kind: "txt",
    read_state: null,
    page_count: null,
    call_instructions: [{ section: "If he says he is busy", text: "Ask when to call back." }],
  };

  it("are listed apart from the facts, with where a script picks them up", async () => {
    await openSource(OWNER, { "/v1/kb/uploads": [GUIDE] });
    const list = await screen.findByRole("list", { name: "Call instructions in Menu.pdf" });
    expect(within(list).getByText("Ask when to call back.")).toBeTruthy();
    expect(screen.getByText(/so it is not kept as facts/)).toBeTruthy();
    expect(screen.getByText(USED_WHERE)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Inbound" }).getAttribute("href")).toBe("/c/acme/inbound");
    expect(screen.getByRole("link", { name: "Open Campaigns" }).getAttribute("href")).toBe("/c/acme/campaigns");
  });
});
