import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Providers } from "@/app/providers";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem, AuthProblem, TimeoutProblem, TransportProblem, apiRequest, type Session } from "@/lib/api/client";
import { leavesDoubt } from "@/lib/api/afterWrite";

import { browserOffline } from "./harness";

/**
 * A write whose answer never came back: the app's own client (`Providers`) asks the screen's
 * reads again, says what is not known, and never sends the write twice or later by itself.
 */
const SESSION: Session = { orgSlug: "acme" };

function Screen() {
  const [typed, setTyped] = useState("");
  const state = useQuery({ queryKey: ["state"], retry: false, queryFn: () => apiRequest<{ status: string }>(SESSION, "/v1/state") });
  const close = useMutation({ mutationFn: () => apiRequest(SESSION, "/v1/close", { method: "POST", body: {} }) });
  if (state.error) return <p>The state did not load.</p>;
  return (
    <div>
      <p>Status {state.data?.status}</p>
      <input aria-label="Why" value={typed} onChange={(event) => setTyped(event.target.value)} />
      <button onClick={() => close.mutate()}>Close</button>
      <p>{close.isPending ? "Closing" : "At rest"}</p>
      <ProblemNotice error={close.error} />
    </div>
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The reads answer in turn; every write gets `write`. */
function network(reads: (() => Promise<Response>)[], write: () => Promise<Response>) {
  const writes = vi.fn(write);
  let at = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) =>
      init?.method === "POST" ? writes() : (reads[Math.min(at++, reads.length - 1)] as () => Promise<Response>)(),
    ),
  );
  return writes;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a write whose answer never came", () => {
  it("reads the screen again, so it shows what really happened", async () => {
    network(
      [async () => json({ status: "open" }), async () => json({ status: "closed" })],
      () => Promise.reject(new TypeError("Failed to fetch")),
    );
    render(<Providers><Screen /></Providers>);
    await screen.findByText("Status open");
    fireEvent.click(screen.getByText("Close"));
    await screen.findByText("Status closed");
    expect(screen.getByRole("alert").textContent).toContain("could not confirm");
  });

  it("keeps the screen and what was typed when that read fails too", async () => {
    network(
      [async () => json({ status: "open" }), async () => json({ title: "Down", retryable: false }, 500)],
      () => Promise.reject(new TypeError("Failed to fetch")),
    );
    render(<Providers><Screen /></Providers>);
    await screen.findByText("Status open");
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Moved away" } });
    fireEvent.click(screen.getByText("Close"));
    await screen.findByRole("alert");
    const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/v1/state")).length;
    await waitFor(() => expect(reads()).toBe(2));
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(screen.getByText("Status open")).toBeTruthy();
    expect((screen.getByLabelText("Why") as HTMLInputElement).value).toBe("Moved away");
  });

  it.each([
    ["a gateway's own page", async () => new Response("<html>504 Gateway Time-out</html>", { status: 504 })],
    ["a yes that broke off", async () => new Response('{"status":"clo', { status: 200, headers: { "content-type": "application/json" } })],
  ])("says to look before trying again after %s", async (_, answer) => {
    network([async () => json({ status: "open" })], answer);
    render(<Providers><Screen /></Providers>);
    await screen.findByText("Status open");
    fireEvent.click(screen.getByText("Close"));
    expect((await screen.findByRole("alert")).textContent).toContain("Check whether it did before you try again");
  });

  it("pressed offline, it fails at once and is not sent later", async () => {
    const writes = network([async () => json({ status: "open" })], () => Promise.reject(new TypeError("Failed to fetch")));
    render(<Providers><Screen /></Providers>);
    await screen.findByText("Status open");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    browserOffline();
    fireEvent.click(screen.getByText("Close"));
    expect((await screen.findByRole("alert")).textContent).toContain("You are offline, so nothing was sent.");
    expect(screen.getByText("At rest")).toBeTruthy();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("a dialog asked offline can still be left", async () => {
    network([], () => Promise.reject(new TypeError("Failed to fetch")));
    const cancelled = vi.fn();
    function Ask() {
      const close = useMutation({ mutationFn: () => apiRequest(SESSION, "/v1/close", { method: "POST" }) });
      return (
        <ConfirmDialog title="Close?" confirmLabel="Close it" pendingLabel="Closing…" pending={close.isPending} error={close.error} onCancel={cancelled} onConfirm={() => close.mutate()}>
          Ends it.
        </ConfirmDialog>
      );
    }
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    browserOffline();
    render(<Providers><Ask /></Providers>);
    fireEvent.click(screen.getByRole("button", { name: "Close it" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancelled).toHaveBeenCalled();
  });
});

describe("leavesDoubt", () => {
  const sent = { method: "POST", path: "/v1/x", correlationId: "c" };
  it("asks again where the record may not be what the screen shows", () => {
    for (const status of [404, 409, 412, 500, 502, 504]) expect(leavesDoubt(new ApiProblem(status, {}))).toBe(true);
    expect(leavesDoubt(new TransportProblem(new TypeError(), sent))).toBe(true);
    expect(leavesDoubt(new TimeoutProblem(70_000))).toBe(true);
  });
  it("leaves the screen alone where nothing was done", () => {
    for (const status of [400, 401, 403, 422, 429]) expect(leavesDoubt(new ApiProblem(status, {}))).toBe(false);
    expect(leavesDoubt(new TransportProblem(new TypeError(), sent, "offline"))).toBe(false);
    expect(leavesDoubt(new AuthProblem("x", "y", "z"))).toBe(false);
    expect(leavesDoubt(new Error("ours"))).toBe(false);
  });
});
