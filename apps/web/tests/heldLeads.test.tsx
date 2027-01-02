import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { HeldLeads } from "@/app/c/[slug]/lead-sources/HeldLeads";
import { ApiProblem } from "@/lib/api/client";

const NOOP = () => undefined;

function renderHeld(held: Parameters<typeof HeldLeads>[0]["held"], holding: boolean) {
  return render(
    <HeldLeads
      held={held}
      holding={holding}
      canWrite
      statusOf={() => "idle"}
      failure={null}
      leadHref={(id) => `/c/acme/leads/${id}`}
      onRelease={NOOP}
      onDrop={NOOP}
    />,
  );
}

describe("leads held after hours", () => {
  it("shows a failed read even when the account no longer holds leads", () => {
    renderHeld({ isLoading: false, error: new Error("The held leads did not load."), refetch: NOOP }, false);
    expect(screen.getByText("Waiting for you")).toBeTruthy();
    expect(screen.getByText(/did not load/)).toBeTruthy();
    expect(screen.queryByText(/Nobody is waiting/)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("stays out of the way when nothing is held and the account does not hold leads", () => {
    const { container } = renderHeld({ isLoading: false, error: null, data: { items: [] }, refetch: NOOP }, false);
    expect(container.textContent).toBe("");
  });

  const LEADS = ["Anjali", "Ravi"].map((name, i) => ({
    id: `held-${i}`,
    lead_id: `lead-${i}`,
    lead_name: name,
    source: "website",
    agent_id: "agent-1",
    agent_name: "Asha",
    held_at: "2026-12-01T16:00:00Z",
  }));
  const list = (items: typeof LEADS, failure: { id: string; error: unknown } | null = null, onDrop: (id: string) => void = NOOP) => (
    <HeldLeads
      held={{ isLoading: false, error: null, data: { items }, refetch: NOOP }}
      holding
      canWrite
      statusOf={() => "idle"}
      failure={failure}
      leadHref={(id) => `/c/acme/leads/${id}`}
      onRelease={NOOP}
      onDrop={onDrop}
    />
  );

  it("says both reasons somebody waits here: after hours, and a form's most people for a day", () => {
    render(list(LEADS));
    fireEvent.click(screen.getByRole("button", { name: /about waiting for you/i }));
    expect(screen.getByText(/after hours, or after their form had brought its most people for that day/)).toBeTruthy();
  });

  it("opens each lead's own page, which has the number of one who gave no name", () => {
    render(list([{ ...LEADS[0], lead_name: "" }]));
    expect(screen.getByRole("link", { name: "No name given" }).getAttribute("href")).toBe("/c/acme/leads/lead-0");
  });

  it("keeps an answered lead in its place, so the next one does not slide under the pointer", () => {
    const dropped = vi.fn();
    const { rerender } = render(list(LEADS, null, dropped));
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: /Don.t call/ }));
    expect(dropped).toHaveBeenCalledWith("held-0");
    rerender(list(LEADS.slice(1), null, dropped));
    const rows = screen.getAllByRole("listitem");
    expect(rows[0].textContent).toContain("Anjali");
    expect(rows[0].textContent).toContain("Not calling");
    expect(within(rows[0]).queryByRole("button")).toBeNull();
  });

  it("says why an answer was refused under the lead it was for", () => {
    const { rerender } = render(list(LEADS));
    fireEvent.click(within(screen.getAllByRole("listitem")[1]).getByRole("button", { name: /^Call now/ }));
    rerender(list(LEADS, { id: "held-1", error: new ApiProblem(409, { kind: "conflict", detail: "Calling hours are over." }) }));
    const rows = screen.getAllByRole("listitem");
    expect(rows[1].textContent).toContain("Calling hours are over.");
    expect(rows[0].textContent).not.toContain("Calling hours are over.");
  });
});
