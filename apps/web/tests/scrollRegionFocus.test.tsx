import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cueNext } from "@/components/scrollRegion";
import { ScrollRegion } from "@/components/ui";

afterEach(() => vi.restoreAllMocks());

it("a link half past the edge of a scrolling row slides in when the keyboard reaches it", () => {
  const moved = vi.fn();
  Element.prototype.scrollIntoView = moved;
  render(
    <ScrollRegion label="Client sections">
      <a href="/account">Account</a>
      <input aria-label="Search" />
    </ScrollRegion>,
  );
  const link = screen.getByRole("link", { name: "Account" });
  const matches = link.matches.bind(link);
  vi.spyOn(link, "matches").mockImplementation((selector) =>
    selector.includes(":focus-visible") ? true : matches(selector),
  );
  act(() => link.focus());
  expect(moved).toHaveBeenCalledWith({ inline: "nearest", block: "nearest" });

  moved.mockClear();
  act(() => link.blur());
  vi.mocked(link.matches).mockImplementation((selector) =>
    selector.includes(":focus-visible") ? false : matches(selector),
  );
  // Under a mouse press it stays where it was pressed.
  act(() => link.focus());
  expect(moved).not.toHaveBeenCalled();
});

describe("a row of tabs cut where a tab ends", () => {
  /** Boxes `widths` wide and 8px apart in a row `shown` wide: jsdom has no layout of its own. */
  function rowOf(widths: number[], shown: number): HTMLElement {
    const row = document.createElement("div");
    let at = 0;
    for (const width of widths) {
      const box = row.appendChild(document.createElement("button"));
      const left = at;
      box.getBoundingClientRect = () => ({ left, right: left + width }) as DOMRect;
      at += width + 8;
    }
    Object.defineProperty(row, "scrollWidth", { value: at - 8 });
    Object.defineProperty(row, "clientWidth", { value: shown });
    row.getBoundingClientRect = () => ({ left: 0, right: shown }) as DOMRect;
    cueNext(row);
    return row;
  }
  const TABS = [81, 121, 56, 62, 72, 78];

  it("draws the boxes closer when none of the next one would show", () => {
    expect(rowOf(TABS, 358).hasAttribute("data-snug")).toBe(true);
  });

  it("leaves a row whose next box shows, and one that fits", () => {
    expect(rowOf(TABS, 328).hasAttribute("data-snug")).toBe(false);
    expect(rowOf(TABS, 700).hasAttribute("data-snug")).toBe(false);
  });
});
