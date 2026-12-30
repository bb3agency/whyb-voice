import { useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/UpdateWatcher", () => ({ UpdateWatcher: () => null }));

import { QueryProvider } from "@/app/queryProvider";
import { ApiProblem } from "@/lib/api/client";

/** The server is away until `up` is set; a few reads are refused whatever it does. */
let up: Set<string>;
const asked = new Map<string, number>();
const refusals: Record<string, ApiProblem> = {
  forbidden: new ApiProblem(403, { kind: "permission", detail: "Not yours to see.", retryable: false }),
};

function Box({ name }: { name: string }) {
  const read = useQuery({
    queryKey: [name],
    queryFn: async () => {
      asked.set(name, (asked.get(name) ?? 0) + 1);
      if (refusals[name]) throw refusals[name];
      if (!up.has(name)) throw new ApiProblem(500, { kind: "internal", detail: "It broke.", retryable: false });
      return `${name} is here`;
    },
  });
  return (
    <section aria-label={name}>
      {read.data ?? (read.error ? `${name} failed` : "…")}
      <button onClick={() => void read.refetch()}>{`Again: ${name}`}</button>
    </section>
  );
}

const show = async (names: string[]) => {
  render(<QueryProvider>{names.map((name) => <Box key={name} name={name} />)}</QueryProvider>);
  for (const name of names) await screen.findByText(`${name} failed`);
  asked.clear();
};

describe("when the server comes back", () => {
  beforeEach(() => {
    up = new Set();
    asked.clear();
  });

  it("one Try again brings back everything on the page that failed with it", async () => {
    await show(["calls", "credit", "agents"]);
    up = new Set(["calls", "credit", "agents"]);
    fireEvent.click(screen.getByRole("button", { name: "Again: calls" }));
    for (const name of ["calls", "credit", "agents"]) expect(await screen.findByText(`${name} is here`)).toBeTruthy();
    expect([...asked.values()]).toEqual([1, 1, 1]);
  });

  it("asks once for a read that still fails, however many of its neighbours recover, and never for a refusal", async () => {
    await show(["calls", "credit", "agents", "broken", "forbidden"]);
    up = new Set(["calls", "credit", "agents"]);
    fireEvent.click(screen.getByRole("button", { name: "Again: calls" }));
    await screen.findByText("agents is here");
    await waitFor(() => expect(asked.get("broken")).toBe(1));
    await new Promise((settled) => setTimeout(settled, 50));
    expect(asked.get("broken")).toBe(1);
    expect(asked.get("forbidden")).toBeUndefined();
    expect(screen.getByText("broken failed")).toBeTruthy();
  });

  it("asks for nothing more while the pressed read still fails", async () => {
    await show(["calls", "credit"]);
    fireEvent.click(screen.getByRole("button", { name: "Again: calls" }));
    await waitFor(() => expect(asked.get("calls")).toBe(1));
    await new Promise((settled) => setTimeout(settled, 50));
    expect(asked.get("credit")).toBeUndefined();
  });
});
