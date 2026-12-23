import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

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
