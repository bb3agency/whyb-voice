import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CallbacksPage from "@/app/c/[slug]/callbacks/page";
import { SwipeActions } from "@/components/arc/swipe-actions";
import { ToastProvider } from "@/components/arc/toast";
import type { ScheduledCallback } from "@/lib/api/callbacks";
import type { Me } from "@/lib/api/client";

import { expectNoA11yViolations } from "./a11y";
import { renderClientPage } from "./harness";

/**
 * The people lists on a phone: one shape a row, one control at its end, and everything else a pull or a press
 * away. Calls and Leads have theirs in their own files.
 */

const real = window.matchMedia;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({ ...real?.(query), matches: query.includes("max-width: 639px"), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = real;
});

describe("a row that ends in its main action", () => {
  const actions = {
    primary: { id: "call", label: "Call now", onSelect: vi.fn() },
    secondary: [{ id: "mark", label: "Mark", onSelect: vi.fn() }],
  };

  it("has one button in sight, and its ⋯ still holds every action", async () => {
    render(
      <ToastProvider>
        <SwipeActions label="Ravi" {...actions} ends="primary">
          Ravi
        </SwipeActions>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Call now: Ravi" }));
    expect(actions.primary.onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "More actions for Ravi" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Call now", "Mark"]);
  });

  it("says why it cannot be used when pressed", async () => {
    const onSelect = vi.fn();
    render(
      <ToastProvider>
        <SwipeActions label="Ravi" primary={{ id: "call", label: "Call now", onSelect, disabled: true, hint: "No agent makes calls yet." }} ends="primary">
          Ravi
        </SwipeActions>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Call now: Ravi" }));
    expect(await screen.findByText("No agent makes calls yet.")).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("call-backs on a phone", () => {
  const OWNER: Me = {
    user_id: "u1",
    realm: "client",
    role: "owner",
    permissions: ["leads:read", "leads:dispatch", "calls:place"],
    impersonating: false,
    withheld_acts: [],
    organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
  };
  const row = (n: number, over: Partial<ScheduledCallback> = {}): ScheduledCallback => ({
    id: `0192f0aa-3333-7000-8000-00000000000${n}`,
    agent_id: "0192f0aa-2222-7000-8000-000000000002",
    lead_id: "0192f0aa-4444-7000-8000-000000000001",
    name: `Person ${n}`,
    phone_e164: "+919800000001",
    requested_at: `2099-09-2${n}T10:30:00Z`,
    status: "scheduled",
    attempts: 0,
    explanation: "Booked for the time the caller asked for.",
    last_call_id: null,
    settled_at: null,
    held: false,
    plays_message: false,
    note: "Wants the price",
    follow_up: null,
    ...over,
  });
  const show = (rows: ScheduledCallback[]) =>
    renderClientPage(<CallbacksPage />, { "/v1/me": OWNER, "/v1/callbacks?limit=200&open_only=false": rows });

  it("opens the rest of a call-back, with every button, in a sheet", async () => {
    await show([row(1)]);
    fireEvent.click(await screen.findByRole("button", { name: "Person 1" }));
    const sheet = await screen.findByRole("dialog", { name: "Person 1" });
    for (const words of ["Waiting", "+91 98000 00001", "Booked for the time the caller asked for.", "Wants the price"])
      expect(sheet.textContent).toContain(words);
    expect(within(sheet).getByRole("button", { name: "Call now" })).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: "Open their page" })).toBeTruthy();
    await expectNoA11yViolations(sheet, "A call-back's sheet");
    fireEvent.click(within(sheet).getByRole("button", { name: "Move" }));
    expect(await screen.findByRole("dialog", { name: "Move this call-back" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Person 1" })).toBeNull();
  });

  it("cuts a long result before it can run under the hour", async () => {
    // jsdom has no widths: at 320 px a chip that may not shrink was printed over the time.
    await show([row(1, { status: "failed" })]);
    await screen.findByRole("button", { name: "Person 1" });
    const chip = document.querySelector("li [data-result]");
    expect(chip?.classList.contains("shrink-0")).toBe(false);
    expect(chip?.classList.contains("min-w-0")).toBe(true);
    expect(chip?.querySelector(".truncate")?.textContent).toBe("Could not be placed");
    // Nor cut while the note beside it still has words to give: at a smaller factor the chip gave up
    // half a pixel with it, enough to draw "Overd…".
    expect(screen.getByText("Wants the price").className).toContain("shrink-[99999]");
  });

  it("asks before it cancels, from the sheet too", async () => {
    await show([row(1)]);
    fireEvent.click(await screen.findByRole("button", { name: "Person 1" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: /^Yes, cancel/ })).toBeTruthy();
  });

  it("leaves a finished one its ways on, and nothing to move", async () => {
    await show([row(1, { status: "completed", last_call_id: "c1" })]);
    fireEvent.click(await screen.findByRole("button", { name: "More actions for the call-back to Person 1" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Open their page", "Open the call"]);
    expect(screen.queryByRole("button", { name: "Call now: the call-back to Person 1" })).toBeNull();
  });

  it("chooses only the waiting ones, orders the rows, and keeps the checks in sight", async () => {
    await show([row(2), row(1), row(3, { status: "completed" })]);
    const names = () => screen.getAllByRole("button", { name: /^Person \d$/ }).map((button) => button.textContent);
    expect(await screen.findByText(/Checked first: do-not-call, calling hours, credit/)).toBeTruthy();
    expect(names()).toEqual(["Person 2", "Person 1", "Person 3"]);
    fireEvent.click(screen.getByRole("button", { name: "Order: As listed" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Oldest first/ }));
    expect(names()).toEqual(["Person 1", "Person 2", "Person 3"]);
    fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose every waiting call-back" }));
    const ticked = screen.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked);
    expect(ticked).toEqual([true, true, false]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryAllByRole("checkbox")).toHaveLength(0));
  });
});
