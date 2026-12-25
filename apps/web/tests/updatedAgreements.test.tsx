import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UpdatedAgreements } from "@/components/paperwork/UpdatedAgreements";
import type { LegalReadiness } from "@/lib/api/agreements";

import { LEGAL_READY } from "./fixtures/sharedReads";
import { renderClientPage, type ApiCall } from "./harness";

/**
 * When the agreements change, the owner is asked to accept them as they open their account, with
 * the button in the message (D-1207). A refused call is not how they find out.
 */

const TITLE = "We have updated our terms";

function due(state: "reacceptance_required" | "never_accepted", over: Partial<LegalReadiness> = {}) {
  return {
    ...LEGAL_READY,
    may_operate: false,
    outstanding_documents: 1,
    documents: LEGAL_READY.documents.map((doc, at) => (at === 0 ? { ...doc, state } : doc)),
    ...over,
  } satisfies LegalReadiness;
}

const page = (readiness: LegalReadiness) =>
  renderClientPage(<UpdatedAgreements />, {
    "/v1/legal/readiness": readiness,
    "POST /v1/legal/acceptances": LEGAL_READY,
  });

const settled = (calls: ApiCall[]) =>
  waitFor(() => expect(calls.some((call) => call.path.startsWith("/v1/legal/readiness"))).toBe(true));

beforeEach(() => window.sessionStorage.clear());
afterEach(cleanup);

describe("agreements that changed", () => {
  it("asks the owner on opening the account, and accepts in place", async () => {
    const { calls } = await page(due("reacceptance_required"));
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    expect(dialog.textContent).toContain("A campaign that is already running carries on.");
    fireEvent.click(await within(dialog).findByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = calls.filter((call) => call.method === "POST");
    expect(sent.map((call) => (JSON.parse(call.body ?? "{}") as { slug: string }).slug)).toEqual([LEGAL_READY.documents[0].slug]);
  });

  it("leaves them alone for this visit after Not now, and asks again on the next", async () => {
    await page(due("reacceptance_required"));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    const again = await page(due("reacceptance_required"));
    await settled(again.calls);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    window.sessionStorage.clear();
    await page(due("reacceptance_required"));
    expect(await screen.findByRole("dialog", { name: TITLE })).toBeTruthy();
  });

  it.each([
    ["an account that never accepted", due("never_accepted")],
    ["somebody who may not accept", due("reacceptance_required", { can_accept: false, can_accept_reason: "Only an owner can." })],
    ["an account with nothing to accept", LEGAL_READY],
  ])("does not interrupt %s", async (_who, readiness) => {
    const { calls } = await page(readiness);
    await settled(calls);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
