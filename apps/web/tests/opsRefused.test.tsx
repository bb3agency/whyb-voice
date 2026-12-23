import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ReadFailure } from "@/components/admin/readFailure";
import { ApiProblem } from "@/lib/api/client";

function failure(status: number, detail: string) {
  render(
    <ReadFailure
      error={new ApiProblem(status, { title: detail, detail })}
      what="The scores could not be read"
      onRetry={vi.fn()}
    />,
  );
}

describe("a page or list an operator could not be shown", () => {
  it("says a missing permission as a notice, with nothing to try again", () => {
    failure(403, "Only a super admin can see this.");
    const said = screen.getByText("Only a super admin can see this.");
    expect(said.closest("[data-notice]")?.hasAttribute("data-restriction")).toBe(false);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("offers another try after a failure", () => {
    failure(500, "Down.");
    expect(screen.getByText("The scores could not be read")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
