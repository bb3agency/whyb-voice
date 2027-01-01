import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import ReplySpeedPage from "@/app/admin/ops/reply-speed/page";

import { weekSpeed } from "./fixtures/proof";
import { renderAdminPage, type Routes } from "./harness";
import { askedFor } from "./fixtures/dates";

const OPERATOR: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-00000000ad10",
  role: "superadmin",
  permissions: ["org:read", "ops:manage"],
};
const path = (days: number) => `/v1/ops/reply-speed-by-language?${askedFor(days)}`;
const REPORT = {
  clients: 18,
  complete: true,
  public_page_enabled: false,
  whole: [],
  weeks: [weekSpeed("2026-10-26", { language: "te-IN", calls: 8, answered: 6, answered_share: 0.75, reply_typical_ms: 1300 })],
};

const routes = (over: Routes = {}): Routes => ({
  [ADMIN_ME_PATH]: OPERATOR,
  [path(28)]: REPORT,
  [path(90)]: { ...REPORT, complete: false },
  ...over,
});

function phone() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 639px)",
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

describe("Reply speed (D-944)", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
  });

  it("shows the table, says whose calls it counts, and asks for another span", async () => {
    const { calls } = renderAdminPage(<ReplySpeedPage />, routes());
    const table = await screen.findByRole("table", { name: "Reply speed by week and language" });
    expect(within(table).getByText("1.3 s")).toBeTruthy();
    expect(screen.getByText(/18 clients had calls/)).toBeTruthy();
    expect(screen.getByText("Not public")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "About These figures" }));
    expect(await screen.findByText(/by week and language\. Test calls are left out/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    fireEvent.click(screen.getByRole("button", { name: "Last 90 days" }));
    await waitFor(() => expect(calls.some((call) => call.path === path(90))).toBe(true));
    expect(await screen.findByText(/Only the newest 100,000 calls were read/)).toBeTruthy();
  });

  it("says every figure with its name on a phone", async () => {
    phone();
    renderAdminPage(<ReplySpeedPage />, routes());
    const list = await screen.findByRole("list", { name: "Reply speed by week and language" });
    expect(list.textContent).toContain("Usual wait 1.3 s, slow not known, too few calls");
    expect(list.textContent).toContain("8 calls, 75% answered");
    expect(screen.queryByRole("table")).toBeNull();
  });
});
