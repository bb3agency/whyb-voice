import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { InfoTip } from "@/components/console/infoTip";
import { ProgressBar } from "@/components/interior/progress-bar";
import { TaskSteps } from "@/components/interior/task-steps";

describe("ProgressBar", () => {
  it("prints the share, unless its label already counts", () => {
    const { container, rerender } = render(<ProgressBar label="Reading your file" value={40} />);
    expect(container.textContent).toContain("40%");
    rerender(<ProgressBar label="8 of 8 answered" value={8} max={8} />);
    expect(container.textContent).not.toContain("%");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("100%");
  });
});

describe("TaskSteps", () => {
  const steps = [
    { id: "read", label: "Read" },
    { id: "checked", label: "Checked by you" },
    { id: "live", label: "In use" },
  ];

  it("says a step is the reader's, and does not draw it as work of ours", () => {
    render(<TaskSteps steps={steps} current={1} hold="waiting" />);
    const items = screen.getAllByRole("listitem");
    expect(items[1]!.textContent).toBe("Checked by you, Waiting for you");
    expect(items[1]!.getAttribute("aria-current")).toBeNull();
  });
});

describe("InfoTip", () => {
  it("takes focus to the bubble, not to a word inside it that opens a bubble of its own", async () => {
    render(
      <InfoTip label="your data">
        <button type="button">data fiduciary</button>
      </InfoTip>,
    );
    fireEvent.click(screen.getByRole("button", { name: "About your data" }));
    const bubble = await screen.findByRole("dialog", { name: "your data" });
    expect(document.activeElement).toBe(bubble);
  });
});
