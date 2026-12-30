import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import { KnowledgeQueue } from "@/app/admin/tenants/[tenantId]/KnowledgeQueue";
import { ToastProvider } from "@/components/arc/toast";
import type { KbSource, KbVersion } from "@/lib/api/admin";


import { expectNoA11yViolations } from "./a11y";
import { problem, renderAdminPage, type Routes } from "./harness";

/** An operator puts back what a client's agents said before: the list, its words, the choice. */

const TENANT = "0192f0aa-1111-7000-8000-000000000001";
const SLUG = "sri-clinic";
const LIVE = "0192f0aa-9999-7000-8000-0000000000c3";
const OLD = "0192f0aa-9999-7000-8000-0000000000c1";
const KB = `/v1/admin/tenants/${TENANT}/kb`;
const OPERATOR = { role: "operator", permissions: ["org:read", "admin:tenants", "agents:write"] };

const source = (over: Partial<KbSource> = {}): KbSource => ({
  id: LIVE,
  name: "Fees",
  kind: "text",
  status: "approved",
  version: 3,
  is_active: true,
  published_at: "2026-12-20T05:00:00Z",
  chunks: 1,
  earlier_versions: 2,
  kept_off_calls: false,
  ...over,
});
const version = (over: Partial<KbVersion> = {}): KbVersion => ({
  source_id: OLD,
  version: 1,
  live_from: "2026-12-03T05:00:00Z",
  made_by: "client",
  person: "Priya",
  chunks: 4,
  ...over,
});
const VERSIONS = [version({ source_id: "v2", version: 2, made_by: "operator", person: "Asha", chunks: 1 }), version()];

function open(live: KbSource[], over: Routes = {}) {
  return renderAdminPage(
    <ToastProvider>
      <KnowledgeQueue tenantId={TENANT} slug={SLUG} />
    </ToastProvider>,
    {
      [ADMIN_ME_PATH]: OPERATOR,
      "/v1/kb/sources?status=pending_approval": [],
      "/v1/kb/sources?status=approved": live,
      [`${KB}/${LIVE}/versions`]: { versions: VERSIONS, cut: false },
      ...over,
    },
  );
}
const press = (name: string) => act(async () => void fireEvent.click(await screen.findByRole("button", { name })));

describe("earlier versions of a client's knowledge", () => {
  it("lists each version with its day, who made it and its size, and reads one out", async () => {
    const { container } = open([source()], {
      [`/v1/kb/sources/${OLD}/preview`]: [{ idx: 0, content: "The visit fee is 500 rupees.", chars: 28, body: "" }],
    });
    await press("Earlier versions of Fees");
    expect(await screen.findByText(/^Live from 3 Dec.* · Added by Priya · 4 parts$/)).toBeTruthy();
    expect(screen.getByText(/ · Added by us \(Asha\) · 1 part$/)).toBeTruthy();
    expect(screen.queryByText(/There are older ones/)).toBeNull();
    await press("Read version 1 of Fees");
    expect(await screen.findByText("The visit fee is 500 rupees.")).toBeTruthy();
    await expectNoA11yViolations(container, "earlier versions");
  });

  it("says what callers will hear, puts it back and reads the lists again", async () => {
    const { calls } = open([source()], { [`POST ${KB}/${OLD}/publish`]: { source_id: OLD, version: 1, status: "live" } });
    await press("Earlier versions of Fees");
    await press("Use version 1 of Fees");
    const box = await screen.findByRole("dialog", { name: "Use version 1 of Fees?" });
    expect(box.textContent).toContain("From their next call, every agent of this client answers from version 1 and no longer from version 3.");
    expect(box.textContent).toContain("If the client changes this note later");
    const reads = () => calls.filter((call) => call.path === "/v1/kb/sources?status=approved").length;
    const before = reads();
    await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Use this version" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.filter((call) => call.method === "POST" && call.path.includes("/kb/")).map((call) => call.path)).toEqual([`${KB}/${OLD}/publish`]);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(await screen.findByText("Fees: version 1 is in use again")).toBeTruthy();
  });

  it.each([
    ["url", /We read this page every day\. The version you choose stays until the page changes again/],
    ["file", /If the client replaces this file later, the new file takes over/],
  ])("says what can take its place afterwards for a %s", async (kind, words) => {
    open([source({ kind })]);
    await press("Earlier versions of Fees");
    await press("Use version 1 of Fees");
    expect((await screen.findByRole("dialog")).textContent).toMatch(words);
  });

  it("keeps a refusal in the box", async () => {
    open([source()], {
      [`POST ${KB}/${OLD}/publish`]: problem(422, {
        type: "https://whybvoice.com/problems/kb_item_removed",
        title: "That cannot be done",
        detail: "The client removed this, so no version of it can be put back from here.",
        remediation: "It is put back, or added again, on the client's Knowledge page.",
        kind: "business_rule",
      }),
    });
    await press("Earlier versions of Fees");
    await press("Use version 1 of Fees");
    const box = await screen.findByRole("dialog");
    await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Use this version" })));
    expect(await within(box).findByText(/The client removed this/)).toBeTruthy();
  });

  it("says when the list is cut", async () => {
    open([source()], { [`${KB}/${LIVE}/versions`]: { versions: VERSIONS, cut: true } });
    await press("Earlier versions of Fees");
    expect(await screen.findByText("The newest 2 are shown. There are older ones.")).toBeTruthy();
  });

  it("is not there where no version can be put back", async () => {
    open([source({ earlier_versions: 0 })]);
    await screen.findByText("Nothing awaiting approval.");
    expect(screen.queryByText("Earlier versions")).toBeNull();
  });
});
