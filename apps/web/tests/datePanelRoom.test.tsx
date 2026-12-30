import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DateRangePicker } from "@/components/arc/calendar";

/** On a phone a panel of dates opens whole, the month's last week included. */

const PAGE = { top: 72 };

function openDates({ width, top }: { width: number; top: number }) {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", 700);
  render(
    <div data-testid="page" style={{ overflowY: "auto" }}>
      <DateRangePicker label="Dates" value={null} onChange={() => undefined} />
    </div>,
  );
  const page = screen.getByTestId("page");
  Object.defineProperties(page, { scrollHeight: { value: 3000 }, clientHeight: { value: 580 } });
  page.getBoundingClientRect = () => ({ ...new DOMRect(0, PAGE.top, width, 580), top: PAGE.top }) as DOMRect;
  const field = screen.getByRole("button", { name: /Dates/ });
  field.getBoundingClientRect = () => ({ top, bottom: top + 44 }) as DOMRect;
  fireEvent.click(field);
  return page;
}

describe("the panel of dates on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("brings its field to the top of the page where neither side has room", () => {
    expect(openDates({ width: 390, top: 392 }).scrollTop).toBe(392 - PAGE.top - 12);
  });

  it("leaves the page where it is when the panel fits", () => {
    expect(openDates({ width: 390, top: 134 }).scrollTop).toBe(0);
  });

  it("does not move a computer's page", () => {
    expect(openDates({ width: 1280, top: 392 }).scrollTop).toBe(0);
  });
});
