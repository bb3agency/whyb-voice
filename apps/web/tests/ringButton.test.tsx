import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RingButton } from "@/components/ringButton";

/** "Ring Suresh now" with nothing on the page to ring him with: "Call now" sends the agent. */
describe("ringing somebody from the owner's own phone", () => {
  it("is a press for a finger, with the number in no address and no markup", () => {
    const { container } = render(<RingButton phone="+919876543210" />);
    const button = screen.getByRole("button", { name: "Ring from your own phone" });
    expect(button.textContent).toBe("Ring yourself");
    expect(button.className).toContain("hidden");
    expect(button.className).toContain("touch:inline-flex");
    expect(container.innerHTML).not.toContain("9876543210");
    expect(container.querySelector("a")).toBeNull();
  });
});
