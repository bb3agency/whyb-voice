/** A long list is drawn once: what happens around it, or to one row, leaves the other rows alone. */

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useMemo, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { forgetServerTime, noteServerTime } from "@/lib/serverClock";

type Person = { id: string; name: string };
const PEOPLE: Person[] = Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }));
const drawn: string[] = [];
const COLUMNS: DataColumn<Person>[] = [
  { id: "name", header: "Name", cell: (row) => { drawn.push(row.id); return row.name; }, sort: { value: (row) => row.name } },
  { id: "id", header: "Id", cell: (row) => row.id },
];
const names = () => [...new Set(drawn.splice(0))];

afterEach(() => {
  drawn.length = 0;
  forgetServerTime();
  vi.useRealTimers();
});

function Screen({ rows = PEOPLE }: { rows?: Person[] }) {
  const [typed, setTyped] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState<string | null>(null);
  const columns = useMemo(() => COLUMNS, []);
  return (
    <>
      <input aria-label="Find" value={typed} onChange={(event) => setTyped(event.target.value)} />
      <button type="button" onClick={() => setSaving("p7")}>Save</button>
      <DataTable
        rows={rows} columns={columns} getRowId={(row) => row.id} label="People"
        rowState={(row) => [saving === row.id]}
        selection={{ selected, onChange: setSelected, rowLabel: (row) => `Select ${row.name}` }}
      />
    </>
  );
}

it("draws no row for a letter typed beside it, and one for its own tick, edit or change", () => {
  const { rerender } = render(<Screen />);
  expect(names()).toHaveLength(100);
  fireEvent.change(screen.getByLabelText("Find"), { target: { value: "r" } });
  expect(names()).toEqual([]);

  fireEvent.click(screen.getByRole("checkbox", { name: "Select Person 3" }));
  expect(names()).toEqual(["p3"]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Person 5" }));
  expect(names()).toEqual(["p5"]);
  expect((screen.getByRole("checkbox", { name: "Select Person 3" }) as HTMLInputElement).checked).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(names()).toEqual(["p7"]);

  rerender(<Screen rows={PEOPLE.map((row) => (row.id === "p9" ? { ...row, name: "Ravi" } : row))} />);
  expect(names()).toEqual(["p9"]);
  expect(screen.getByText("Ravi")).toBeTruthy();
});

it("moves the one Tab stop of the ticks with the arrows", () => {
  render(<Screen />);
  const tick = (i: number) => screen.getByRole("checkbox", { name: `Select Person ${i}` }) as HTMLInputElement;
  expect(tick(0).tabIndex).toBe(0);
  act(() => tick(0).focus());
  fireEvent.keyDown(tick(0), { key: "ArrowDown" });
  expect(document.activeElement).toBe(tick(1));
  expect([tick(0).tabIndex, tick(1).tabIndex]).toEqual([-1, 0]);
  fireEvent.keyDown(tick(1), { key: "End" });
  expect(document.activeElement).toBe(tick(99));
});

it("draws the rows again in a new minute, so a time said in words keeps up", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-02T04:00:10Z"));
  noteServerTime(new Response(null));
  render(<Screen />);
  names();
  vi.setSystemTime(new Date("2027-01-02T04:01:10Z"));
  fireEvent.change(screen.getByLabelText("Find"), { target: { value: "r" } });
  expect(names()).toHaveLength(100);
});
