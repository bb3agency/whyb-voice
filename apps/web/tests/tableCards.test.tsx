import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Metric } from "@/components/console/metric";

type Row = { id: string; name: string; cost: string; when: string };
const COLUMNS: DataColumn<Row>[] = [
  { id: "name", header: "Name", cell: (row) => row.name },
  { id: "cost", header: "Cost", cell: (row) => row.cost, hideBelow: "lg" },
  { id: "when", header: "When", cell: (row) => row.when, hideBelow: "md", card: "none" },
];

describe("a table's columns on a phone", () => {
  it("brings back a column the table had no room for, unless another cell carries it", () => {
    render(
      <DataTable
        label="Calls"
        columns={COLUMNS}
        rows={[{ id: "1", name: "Asha", cost: "₹4", when: "Today" }]}
        getRowId={(row) => row.id}
      />,
    );
    const classes = (text: string) => screen.getByText(text).className.split(/\s+/);
    // Hidden only between the phone card and the width the table has room at.
    expect(classes("₹4")).toContain("sm:max-lg:hidden");
    expect(classes("₹4")).not.toContain("hidden");
    expect(classes("₹4")).not.toContain("max-sm:hidden");
    expect(classes("Today")).toContain("max-sm:hidden");
  });
});

describe("a figure", () => {
  it("is never broken over two lines, and shrinks to its tile instead", () => {
    render(<Metric label="Margin" value="−₹12,74,808.93" />);
    const figure = screen.getByText("−₹12,74,808.93");
    expect(figure.className).toContain("whitespace-nowrap");
  });

  it("leaves words free to wrap", () => {
    render(<Metric label="Left" value="About 171 to 240 minutes" />);
    expect(screen.getByText("About 171 to 240 minutes").className).not.toContain("whitespace-nowrap");
  });
});
