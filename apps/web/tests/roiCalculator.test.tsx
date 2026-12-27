import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RoiCalculator } from "@/components/marketing/roiCalculator";

import { RATE_CARD } from "./fixtures/rateCard";

/** What the calculator does with whatever a stranger types into it. */
function typed(label: string, value: string) {
  const box = screen.getByRole("spinbutton", { name: label }) as HTMLInputElement;
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
  return { shown: box.value, counted: box.getAttribute("aria-valuenow") };
}

describe("a box of the cost calculator", () => {
  it.each([
    ["3.75", "3.8", "3.8"],
    ["३", "3", "3"],
    ["1e3", "2", "2"],
  ])("counts with the figure it shows: %s minutes", (value, shown, counted) => {
    render(<RoiCalculator rateCard={RATE_CARD} />);
    expect(typed("Average call length", value)).toEqual({ shown, counted });
  });

  it("counts whole calls", () => {
    render(<RoiCalculator rateCard={RATE_CARD} />);
    expect(typed("Calls a day", "150.6")).toEqual({ shown: "151", counted: "151" });
  });

  it("says why words changed nothing", () => {
    render(<RoiCalculator rateCard={RATE_CARD} />);
    expect(typed("Calls a day", "about ten")).toEqual({ shown: "200", counted: "200" });
    expect(screen.getByText("Use numbers only.")).toBeTruthy();
  });

  it("reads a rupee sign and commas", () => {
    render(<RoiCalculator rateCard={RATE_CARD} />);
    expect(typed("What one telecaller costs you a month", "₹ 28,500")).toEqual({ shown: "28,500", counted: "28500" });
  });
});

describe("the calculator's choices", () => {
  it("are one Tab stop each, and the arrows move the choice", () => {
    render(<RoiCalculator rateCard={RATE_CARD} />);
    const [group] = screen.getAllByRole("radiogroup");
    const radios = within(group!).getAllByRole("radio");
    const at = () => radios.findIndex((radio) => radio.getAttribute("aria-checked") === "true");
    expect(radios.map((radio) => radio.tabIndex)).toEqual(radios.map((_, i) => (i === at() ? 0 : -1)));
    const start = at();
    radios[start]!.focus();
    fireEvent.keyDown(radios[start]!, { key: "ArrowRight" });
    expect(at()).toBe((start + 1) % radios.length);
    expect(document.activeElement).toBe(radios[at()]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(at()).toBe(start);
    // From the first, back goes round to the last.
    fireEvent.keyDown(radios[at()]!, { key: "ArrowUp" });
    expect(at()).toBe((start - 1 + radios.length) % radios.length);
  });
});
