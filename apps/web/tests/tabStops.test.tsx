import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";

import { DataTable } from "@/components/console/dataTable";

type Person = { id: string; name: string };
const PEOPLE: Person[] = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }));

function People({ canSelect }: { canSelect?: (row: Person) => boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  return (
    <>
      <DataTable
        rows={PEOPLE}
        columns={[
          { id: "name", header: "Name", cell: (row) => <a href={`/${row.id}`}>{row.name}</a> },
          { id: "call", header: "Actions", cell: (row) => <button type="button">Call {row.name}</button> },
        ]}
        getRowId={(row) => row.id}
        label="People"
        selection={{ selected, onChange: setSelected, rowLabel: (row) => `Select ${row.name}`, canSelect }}
      />
      <a href="/after">After the list</a>
    </>
  );
}
const tick = (n: number) => screen.getByRole("checkbox", { name: `Select Person ${n}` });
const stops = () => PEOPLE.filter((_, i) => tick(i).tabIndex === 0).map((p) => p.id);

/** jsdom lays nothing out, so the observer is told by hand that the size is known. */
let measure: () => void;
beforeEach(() => {
  const all: (() => void)[] = [];
  measure = () => act(() => all.forEach((run) => run()));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(run: () => void) {
        all.push(run);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it("the ticks of a list are one stop for Tab, moved with the arrows", () => {
  render(<People />);
  expect(stops()).toEqual(["p0"]);
  act(() => tick(0).focus());
  fireEvent.keyDown(tick(0), { key: "ArrowDown" });
  expect(document.activeElement).toBe(tick(1));
  expect(stops()).toEqual(["p1"]);
  fireEvent.keyDown(tick(1), { key: "End" });
  expect(document.activeElement).toBe(tick(5));
  fireEvent.keyDown(tick(5), { key: "ArrowDown" });
  expect(document.activeElement).toBe(tick(5));
  fireEvent.keyDown(tick(5), { key: "Home" });
  expect(document.activeElement).toBe(tick(0));
});

it("a row that has the focus has the stop, so its own tick is one Shift+Tab away", () => {
  render(<People />);
  act(() => screen.getByRole("link", { name: "Person 3" }).focus());
  expect(stops()).toEqual(["p3"]);
});

it("the arrows pass over a row that cannot be chosen", () => {
  render(<People canSelect={(row) => row.id !== "p1"} />);
  act(() => tick(0).focus());
  fireEvent.keyDown(tick(0), { key: "ArrowDown" });
  expect(document.activeElement).toBe(tick(2));
});

it("a long list can be passed in one press", () => {
  render(<People />);
  measure();
  const skip = screen.getByRole("button", { name: "Skip People" });
  fireEvent.click(skip);
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "After the list" }));
});
