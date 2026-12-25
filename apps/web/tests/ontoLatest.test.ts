import { describe, expect, it } from "vitest";

import { fieldsOntoLatest, rowsOntoLatest } from "@/lib/ontoLatest";

const byName = (row: { name: string }) => row.name;
const own = (word: string) => word;

describe("an edit put onto a newer copy", () => {
  it("keeps each field changed here and takes the rest from the latest", () => {
    expect(fieldsOntoLatest({ a: 1, b: 1, c: 1 }, { a: 2, b: 1, c: 1 }, { a: 1, b: 3, c: 1 })).toEqual({ a: 2, b: 3, c: 1 });
  });

  it("keeps rows added on both sides, and merges a row both changed field by field", () => {
    const base = [{ name: "Haircut", price: "300", notes: "" }];
    const mine = [{ name: "Haircut", price: "350", notes: "" }, { name: "Shave", price: "100", notes: "" }];
    const latest = [{ name: "Haircut", price: "300", notes: "Wash free" }, { name: "Colour", price: "900", notes: "" }];
    expect(rowsOntoLatest(base, mine, latest, byName, fieldsOntoLatest)).toEqual([
      { name: "Haircut", price: "350", notes: "Wash free" },
      { name: "Shave", price: "100", notes: "" },
      { name: "Colour", price: "900", notes: "" },
    ]);
  });

  it("drops a row one side removed, unless the other was changing it", () => {
    const rows = (...prices: string[]) => prices.map((price, i) => ({ name: "ABC"[i], price }));
    // B removed here, untouched there: gone. C removed there, changed here: kept.
    expect(rowsOntoLatest(rows("1", "2", "3"), [rows("1")[0], { name: "C", price: "9" }], rows("1", "2"), byName)).toEqual([
      { name: "A", price: "1" },
      { name: "C", price: "9" },
    ]);
    // B removed here while somebody was changing it: kept.
    expect(rowsOntoLatest(rows("1", "2"), rows("1"), rows("1", "5"), byName)).toEqual(rows("1", "5"));
  });

  it("keeps two rows of one name apart", () => {
    const row = (price: string) => ({ name: "", price });
    expect(rowsOntoLatest([row("1"), row("2")], [row("1"), row("3")], [row("1"), row("2"), row("4")], byName)).toEqual([
      row("1"),
      row("3"),
      row("4"),
    ]);
  });

  it("keeps both wordings of a line both sides rewrote", () => {
    expect(rowsOntoLatest(["No refunds", "Pay first"], ["Refund in 7 days", "Pay first"], ["No cash", "Pay first"], own)).toEqual([
      "Refund in 7 days",
      "No cash",
      "Pay first",
    ]);
  });
});
