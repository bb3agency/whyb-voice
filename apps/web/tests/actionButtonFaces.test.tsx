import { act, render, renderHook, screen } from "@testing-library/react";
import type { UseMutationResult } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActionButton, SUCCESS_HOLD_MS, useActionFeedback } from "@/components/arc/feedback";
import { ApiProblem } from "@/lib/api/client";

/** A mutation in one state, as TanStack reports it. */
function mutation(state: { status: "idle" | "success" | "error"; submittedAt: number; error?: unknown }) {
  return { ...state, mutate: vi.fn(), mutateAsync: vi.fn(), reset: vi.fn() } as unknown as UseMutationResult<
    unknown,
    unknown,
    void
  >;
}
const statusOf = (first: Parameters<typeof mutation>[0]) =>
  renderHook((state: typeof first) => useActionFeedback(mutation(state), { errorDisplay: "inline" }), {
    initialProps: first,
  });

describe("the tick on a button", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("ends with a reset, so the next action does not open already saying Done", () => {
    const { result, rerender } = statusOf({ status: "success", submittedAt: 1 });
    expect(result.current.status).toBe("success");
    rerender({ status: "idle", submittedAt: 0 });
    expect(result.current.status).toBe("idle");
    rerender({ status: "success", submittedAt: 2 });
    expect(result.current.status).toBe("success");
    act(() => vi.advanceTimersByTime(SUCCESS_HOLD_MS));
    expect(result.current.status).toBe("idle");
  });
});

describe("a button after a failure", () => {
  const refusal = (retryable: boolean) => new ApiProblem(409, { kind: "conflict", detail: "No.", retryable });

  it("keeps its own label when pressing again could not help, without the screen saying so", () => {
    const { result } = statusOf({ status: "error", submittedAt: 1, error: refusal(false) });
    render(<ActionButton status={result.current.status}>Save name</ActionButton>);
    expect(screen.getByRole("button").textContent).not.toContain("Try again");
    expect(screen.getByRole("status").textContent).toBe("Did not work");
  });

  it("offers Try again when it could", () => {
    const { result } = statusOf({ status: "error", submittedAt: 1, error: refusal(true) });
    render(<ActionButton status={result.current.status}>Save name</ActionButton>);
    expect(screen.getByRole("button").textContent).toContain("Try again");
  });

  it("leaves no room for faces it can never show", () => {
    render(<ActionButton variant="secondary">Cancel</ActionButton>);
    expect(screen.getByRole("button").textContent).toBe("Cancel");
  });

  it("takes no room for the words of its other states, so nothing beside it moves", () => {
    render(
      <ActionButton status="pending" pendingLabel="Switching it off…">
        Switch it off
      </ActionButton>,
    );
    const label = screen.getByText("Switch it off");
    for (const words of ["Switching it off…", "Done", "Try again"]) {
      const face = screen.getByText(words).parentElement;
      expect(face?.className).toMatch(/\babsolute\b/);
      expect(face?.className).toMatch(/\boverflow-hidden\b/);
      expect(face?.parentElement).toBe(label.parentElement);
    }
    expect(label.className).toContain("opacity-0");
    expect(screen.getByRole("status").textContent).toBe("Working");
  });

  it("stays an icon when its label is one", () => {
    render(
      <ActionButton status="error" aria-label="Move up">
        <svg aria-hidden />
      </ActionButton>,
    );
    expect(screen.getByRole("button", { name: "Move up" }).textContent).toBe("");
    expect(screen.getByRole("status").textContent).toBe("Did not work");
  });

  it("ends a word for what is under way in three dots, and leaves a time alone", () => {
    const { rerender } = render(
      <ActionButton status="pending" pendingLabel="Stopping">
        Stop the campaign
      </ActionButton>,
    );
    expect(screen.getByText("Stopping…")).toBeTruthy();
    rerender(
      <ActionButton status="pending" pendingLabel="About 2 min">
        Stop the campaign
      </ActionButton>,
    );
    expect(screen.getByText("About 2 min")).toBeTruthy();
  });

  it("says its own verb under way when the screen gives no words for it", () => {
    render(<ActionButton status="pending">Send invite</ActionButton>);
    expect(screen.getByText("Sending…")).toBeTruthy();
  });

  it("keeps its label beside the spinner when its first word is not a verb it knows", () => {
    render(<ActionButton status="pending">Yes, all of them</ActionButton>);
    expect(screen.getAllByText("Yes, all of them")).toHaveLength(2);
  });
});
