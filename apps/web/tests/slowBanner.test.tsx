import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SLOW_READ_MS, SlowBanner } from "@/components/offline";

/** A page whose first read has no answer says so after ten seconds, and stops saying so with one. */

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function Box({ read }: { read: () => Promise<string> }) {
  const { data } = useQuery({ queryKey: ["leads", "acme"], queryFn: read, retry: false });
  return <p>{data ?? "Loading…"}</p>;
}

it("speaks after ten seconds without an answer, and only until there is one", async () => {
  let answer: (words: string) => void = () => {};
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <SlowBanner />
      <Box read={() => new Promise((resolve) => (answer = resolve))} />
    </QueryClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(SLOW_READ_MS - 2_000));
  expect(screen.queryByRole("status")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(4_000));
  expect(screen.getByRole("status").textContent).toContain("Taking longer than usual");

  await act(async () => answer("Three leads"));
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(screen.getByText("Three leads")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();

  // Read again with its old figures on screen: nobody is waiting on an empty box.
  void client.refetchQueries({ queryKey: ["leads", "acme"] });
  await act(() => vi.advanceTimersByTimeAsync(2 * SLOW_READ_MS));
  expect(screen.queryByRole("status")).toBeNull();
});
