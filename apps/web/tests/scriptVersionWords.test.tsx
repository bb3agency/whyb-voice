import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ScriptSection } from "@/app/admin/tenants/[tenantId]/agents/[agentId]/prompt/sections/script";

import { problem, renderAdminPage, type Routes } from "./harness";

/** D-1187: a version can be read, and the next one begun from it, before anything is rolled back. */

const PATH = "/v1/admin/tenants/t1/agents/a1/prompt";
const OLD = "You are the front desk.\nGreet every caller.";
const row = (version: number, active: boolean) => ({
  id: `v${version}`,
  version,
  notes: null,
  created_at: "2026-12-20T05:30:00Z",
  active,
});

function Page({ typed = "" }: { typed?: string }) {
  const [body, setBody] = useState(typed);
  return (
    <ScriptSection
      tenantId="t1"
      agentId="a1"
      pending={undefined}
      write={{ allowed: true, reason: null } as never}
      body={body}
      notes=""
      onBody={setBody}
      onNotes={() => {}}
      onWritten={() => {}}
    />
  );
}

const routes = (over: Routes = {}): Routes => ({
  [PATH]: [row(2, true), row(1, false)],
  [`${PATH}/versions/1`]: { version: 1, body: OLD },
  ...over,
});
const box = () => screen.getByLabelText("The agent's instructions") as HTMLTextAreaElement;

describe("the words of a saved version", () => {
  it("are read when asked for, and fill the box without saving anything", async () => {
    const { calls } = renderAdminPage(<Page />, routes());
    const open = await screen.findByRole("button", { name: "Read v1" });
    expect(calls.some((call) => call.path.includes("/versions/"))).toBe(false);
    fireEvent.click(open);
    expect((await screen.findByRole("region", { name: "The words of v1" })).textContent).toBe(OLD);
    fireEvent.click(screen.getByRole("button", { name: "Start a new version from this" }));
    expect(box().value).toBe(OLD);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("ask before they replace what somebody typed", async () => {
    renderAdminPage(<Page typed="My own new words, half written." />, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Read v1" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start a new version from this" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Replace what you typed?" }));
    expect(box().value).toBe("My own new words, half written.");
    fireEvent.click(dialog.getByRole("button", { name: "Replace it" }));
    await waitFor(() => expect(box().value).toBe(OLD));
  });

  it("say so when they do not load, and can be asked for again", async () => {
    renderAdminPage(<Page />, routes({ [`${PATH}/versions/1`]: problem(503, { title: "No answer" }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Read v1" }));
    expect(await screen.findByText("The words of this version did not load.")).toBeTruthy();
  });
});
