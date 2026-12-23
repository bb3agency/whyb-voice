import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Pagination } from "@/components/interior/pagination";

/**
 * A page number is a tap target on a phone, so on a coarse pointer each one is at least
 * 44 px wide as well as 44 px tall; on a mouse it keeps its compact 32 px slot.
 */

const realMatchMedia = window.matchMedia;

function pointer(coarse: boolean) {
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes("pointer: coarse") ? coarse : query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
}

afterEach(() => {
  window.matchMedia = realMatchMedia;
});

function slotWidth(name: string): string {
  const li = screen.getByRole("button", { name }).closest("li");
  return li?.style.width ?? "";
}

describe("Pagination tap targets", () => {
  it("gives each page number a 44 px slot on a touch screen", () => {
    pointer(true);
    render(<Pagination count={9} defaultPage={1} />);
    expect(slotWidth("Page 1")).toBe("44px");
    expect(slotWidth("Page 2")).toBe("44px");
  });

  it("is one choice between the arrows on a phone, where more pages than fit were cut", () => {
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes("max-width: 639.98px") || query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    const onPageChange = vi.fn();
    const { rerender } = render(<Pagination count={12} page={4} onPageChange={onPageChange} />);
    const choice = screen.getByRole("combobox", { name: "Page" }) as HTMLSelectElement;
    expect(choice.selectedOptions[0].textContent).toBe("4 of 12");
    fireEvent.change(choice, { target: { value: "9" } });
    expect(onPageChange).toHaveBeenCalledWith(9);
    rerender(<Pagination count={5} page={4} onPageChange={onPageChange} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("button", { name: "Page 4" })).toBeTruthy();
  });

  it("keeps the compact 32 px slot under a mouse", () => {
    pointer(false);
    render(<Pagination count={9} defaultPage={1} />);
    expect(slotWidth("Page 1")).toBe("32px");
  });
});
