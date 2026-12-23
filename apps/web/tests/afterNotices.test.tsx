import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AfterNotices, answered } from "@/app/c/[slug]/_ui/afterNotices";

const page = (ready: boolean) => (
  <AfterNotices ready={ready} label="Loading your alerts">
    <p>The panels</p>
  </AfterNotices>
);

describe("a page whose first notice only some accounts have", () => {
  it("keeps its panels out of sight, but mounted, until the notice is known", () => {
    const { rerender } = render(page(false));
    const panels = screen.getByText("The panels");
    expect(panels.parentElement?.className).toBe("hidden");
    expect(screen.getByRole("status").textContent).toBe("Loading your alerts");

    rerender(page(true));
    // The same element, not a second mount: its own reads did not start again.
    expect(screen.getByText("The panels")).toBe(panels);
    expect(panels.parentElement?.className).toBe("contents");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows them after a few seconds when the notice's read hangs", () => {
    vi.useFakeTimers();
    try {
      render(page(false));
      act(() => void vi.advanceTimersByTime(4_100));
      expect(screen.getByText("The panels").parentElement?.className).toBe("contents");
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for one answer, never for the retries of a read that fails", () => {
    expect(answered({ isLoading: true, failureCount: 0 })).toBe(false);
    expect(answered({ isLoading: true, failureCount: 1 })).toBe(true);
    expect(answered({ isLoading: false, failureCount: 0 })).toBe(true);
  });
});
