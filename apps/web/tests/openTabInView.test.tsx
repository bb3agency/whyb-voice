import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Tabs } from "@/components/interior/tabs";

const ITEMS = ["One", "Two", "Three"].map((label) => ({ value: label.toLowerCase(), label }));

/** jsdom lays nothing out: a 200px row whose tabs are 150px each, scrolled by `scrollLeft`. */
function layOut() {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("role") !== "tab") return new DOMRect(0, 0, 200, 40);
    const at = [...this.parentElement!.children].indexOf(this) * 150;
    return new DOMRect(at - this.closest<HTMLElement>("[role=region]")!.scrollLeft, 0, 150, 40);
  });
}

afterEach(() => vi.restoreAllMocks());

describe("a row of tabs too wide for the screen", () => {
  it("opens with the open tab in view", () => {
    layOut();
    render(<Tabs items={ITEMS} defaultValue="three" renderPanel={(value) => <p>{value}</p>} />);
    // The third tab ends at 450 in a 200px row, and it stands 32px clear of the faded edge.
    expect(screen.getByRole("region", { name: "Tabs" }).scrollLeft).toBe(282);
  });

  it("stays where it is when the open tab is already in view", () => {
    layOut();
    render(<Tabs items={ITEMS} defaultValue="one" renderPanel={(value) => <p>{value}</p>} />);
    expect(screen.getByRole("region", { name: "Tabs" }).scrollLeft).toBe(0);
  });
});
