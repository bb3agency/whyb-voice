import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CallHearingCard } from "@/app/c/[slug]/calls/[callId]/CallHearingCard";
import { ToastProvider } from "@/components/arc/toast";
import type { Session } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

/** A recorded call heard again, on the operator's call page. */

type Hearing = components["schemas"]["CallHearingOut"];
type Words = components["schemas"]["CallHearingWordsOut"];

const SESSION = { orgSlug: "acme" } as unknown as Session;
const READY: Hearing = {
  state: "ready",
  why_not: null,
  cost_inr: "0.54",
  failure: null,
  transcript_by: ["Sarvam"],
  second_by: "Mayna",
};
const WORDS: Words = {
  caller: {
    words: 3,
    same: 2,
    rows: [
      {
        start_ms: 65_000,
        transcript: [
          { text: "naa peru", same: true },
          { text: "Raju", same: false },
        ],
        second: [
          { text: "naa peru", same: true },
          { text: "Ravi", same: false },
        ],
      },
      { start_ms: 70_000, transcript: [], second: [{ text: "hello", same: false }] },
    ],
  },
  agent: { words: 0, same: 0, rows: [] },
};

function show(answers: Record<string, unknown>) {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(url instanceof Request ? url.url : String(url), "http://x").pathname;
      const key = `${init?.method ?? "GET"} ${path.split("/hearing")[1] ?? ""}`.trim();
      asked.push(key);
      const answer = answers[key];
      return new Response(JSON.stringify(answer ?? { title: "No", status: 500, kind: "internal", retryable: true }), {
        status: answer ? 200 : 500,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ToastProvider>
        <CallHearingCard session={SESSION} callId="c1" />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return asked;
}

describe("CallHearingCard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says what it costs, asks once pressed, then waits", async () => {
    const asked = show({ GET: READY, POST: { ...READY, state: "waiting" } });
    expect(await screen.findByText(/Costs us about ₹0\.54/)).toBeTruthy();
    expect(asked).toEqual(["GET"]);
    fireEvent.click(screen.getByRole("button", { name: "Hear it again" }));
    expect(await screen.findByText(/^Listening/)).toBeTruthy();
    expect(asked.filter((key) => key === "POST")).toHaveLength(1);
  });

  it("opens both hearings only when asked, marks what differs, and drops them when hidden", async () => {
    const asked = show({ GET: { ...READY, state: "heard" }, "GET /words": WORDS });
    fireEvent.click(await screen.findByRole("button", { name: "Compare" }));
    const caller = await screen.findByRole("list", { name: "The caller, heard twice" });
    expect(screen.getByText("2 of the caller's 3 words are the same in both.")).toBeTruthy();
    expect(within(caller).getAllByText("Sarvam, on the call")).toHaveLength(2);
    expect(within(caller).getAllByText("Mayna, from the recording")).toHaveLength(2);
    expect(screen.queryByText(/same mistake/)).toBeNull();
    expect(within(caller).getByText("Raju").tagName).toBe("MARK");
    expect(within(caller).getByText("Ravi").tagName).toBe("MARK");
    expect(within(caller).getAllByText("naa peru")[0]?.tagName).not.toBe("MARK");
    expect(within(caller).getByText("1:05")).toBeTruthy();
    expect(within(caller).getByText("Nothing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show the agent's side" }));
    expect(screen.getByText("Nothing was said.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => expect(screen.queryByText("Raju")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    await screen.findByRole("list", { name: "The caller, heard twice" });
    expect(asked.filter((key) => key === "GET /words")).toHaveLength(2);
  });

  it.each([
    [["Mayna"], /^Mayna heard the call too/, "Mayna, on the call"],
    [["Mayna", "Sarvam"], /^Mayna heard part of the call too/, "Mayna, then Sarvam, on the call"],
    [[], /does not say who heard it/, "On the call"],
  ])("names who heard the call itself: %j", async (transcript_by, note, column) => {
    show({ GET: { ...READY, state: "heard", transcript_by }, "GET /words": WORDS });
    fireEvent.click(await screen.findByRole("button", { name: "Compare" }));
    const caller = await screen.findByRole("list", { name: "The caller, heard twice" });
    expect(screen.getByText(note)).toBeTruthy();
    expect(within(caller).getAllByText(column)).toHaveLength(2);
  });

  it("says why it cannot be asked, with no button", async () => {
    show({ GET: { ...READY, state: "off", why_not: "account_not_allowed" } });
    expect(await screen.findByText(/test list in Ops/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hear it again" })).toBeNull();
  });

  it("says what went wrong and offers it again", async () => {
    show({ GET: { ...READY, state: "failed", failure: "no_answer" } });
    expect(await screen.findByText(/never answered/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hear it again" }));
    expect(await screen.findByText("No")).toBeTruthy();
  });

  it("offers another try where it could not be read", async () => {
    show({});
    expect(await screen.findByRole("button", { name: /try again/i })).toBeTruthy();
  });
});
