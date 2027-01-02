import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PipMended } from "@/app/c/[slug]/campaigns/PipMended";
import type { ScriptVersions } from "@/lib/api/scriptVersions";

const VERSIONS: ScriptVersions = {
  current_version_id: "now",
  put_back: { version: null, unavailable: "no_owner_version" },
  versions: [],
  mended: {
    at: "2027-01-02T09:54:00Z",
    before_version_id: "before",
    lines: [
      { step: "Budget", part: "stages", was: "May I know what budget range you have?", now: "What is your budget?", why: "too long to say; keep it under ten words" },
      { step: null, part: "qa", was: "We open at nine.", now: "We open at 9 am.", why: "" },
    ],
  },
};
const undo = () => ({ status: "idle" as const, run: vi.fn(), error: null, retryable: false, reset: vi.fn() });

describe("what Pip changed by itself", () => {
  it("says how many lines, shows each as it was and is, and undoes them in one press", () => {
    const press = undo();
    render(<PipMended versions={VERSIONS} canUndo undo={press} />);
    expect(screen.getByText("Pip changed 2 of its lines")).toBeTruthy();
    expect(screen.queryByText("What is your budget?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See what changed" }));
    for (const shown of ["Budget", "Too long to say", "May I know what budget range you have?", "What is your budget?", "Facts"]) {
      expect(screen.getByText(shown)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(press.run).toHaveBeenCalledWith({ versionId: "before", expectedVersionId: "now", label: "the lines as they were" });
  });

  it("is not there when Pip changed nothing, and offers no undo to somebody who may only read", () => {
    const { container, rerender } = render(<PipMended versions={{ ...VERSIONS, mended: null }} canUndo undo={undo()} />);
    expect(container.textContent).toBe("");
    rerender(<PipMended versions={VERSIONS} canUndo={false} undo={undo()} />);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.getByRole("button", { name: "See what changed" })).toBeTruthy();
  });
});
