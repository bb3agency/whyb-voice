import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { addDays, todayIST } from "@/components/arc/ist-dates";
import {
  DatePick,
  MOST_DAYS,
  dateFields,
  datesPicked,
  fillDates,
  lastDays,
  useDateChoice,
} from "@/components/console/dateChoice";
import { pageMemory } from "@/lib/pageMemory";

import { keptFrom } from "./fixtures/dates";

const TODAY = todayIST();

function Pick({ kept }: { kept?: string }) {
  const choice = useDateChoice("test", 7);
  return (
    <>
      <DatePick choice={choice} keptFrom={kept} />
      <output>{`${choice.range.start} ${choice.range.end} ${choice.picked}`}</output>
    </>
  );
}

const shown = () => screen.getByRole("status", { name: "" }).textContent;
const fill = (from: string | null, to: string | null) => [
  { field_id: "x-from", value: from },
  { field_id: "x-to", value: to },
];

describe("the one date choice (D-1412)", () => {
  beforeEach(() => pageMemory.removeItem("test"));

  it("takes the usual dates picked by hand as the usual, and cuts more than a year to its last", () => {
    const usual = lastDays(TODAY, 30);
    expect(datesPicked({ ...usual }, usual)).toBeNull();
    expect(datesPicked({ start: "2024-01-01", end: "2026-10-26" }, usual)).toEqual(lastDays("2026-10-26", MOST_DAYS));
  });

  it("offers nothing from before the records it is told of", () => {
    render(<Pick kept={keptFrom(90)} />);
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    expect(screen.getByRole("button", { name: "Last 90 days" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Last 12 months" })).toBeNull();
  });

  it("moves dates picked over longer records up to the first day these have", () => {
    const { rerender } = render(<Pick />);
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    fireEvent.click(screen.getByRole("button", { name: "Last 12 months" }));
    expect(shown()).toBe(`${addDays(TODAY, -364)} ${TODAY} true`);
    rerender(<Pick kept={keptFrom(90)} />);
    expect(shown()).toBe(`${addDays(TODAY, -89)} ${TODAY} true`);
  });

  it("gives Pip a first and a last day, held to the calendar", () => {
    const { result } = renderHook(() => useDateChoice("test", 7));
    expect(dateFields("x", result.current).map((field) => [field.id, field.value])).toEqual([
      ["x-from", addDays(TODAY, -6)],
      ["x-to", TODAY],
    ]);
    const put = (from: string | null, to: string | null, kept?: string) => {
      act(() => fillDates("x", result.current, fill(from, to), kept));
      return [result.current.range.start, result.current.range.end];
    };
    expect(put(addDays(TODAY, -20), addDays(TODAY, -10))).toEqual([addDays(TODAY, -20), addDays(TODAY, -10)]);
    expect(put(addDays(TODAY, -3), addDays(TODAY, 5))).toEqual([addDays(TODAY, -3), TODAY]);
    expect(put(addDays(TODAY, -300), TODAY, keptFrom(90))).toEqual([keptFrom(90), TODAY]);
    // Neither a day that is none nor a stretch that ends before it begins moves the calendar.
    expect(put("soon", null)).toEqual([keptFrom(90), TODAY]);
    expect(put(TODAY, addDays(TODAY, -4))).toEqual([keptFrom(90), TODAY]);
  });
});
