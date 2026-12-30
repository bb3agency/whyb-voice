import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Providers } from "@/app/providers";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem, AuthProblem, TimeoutProblem, TransportProblem, apiRequest, type Session } from "@/lib/api/client";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { UNASKED, leavesDoubt, outcomeUnknown } from "@/lib/api/afterWrite";
import { useGetReadyForTestCall } from "@/lib/api/callService";
import { useOwnNumberCheck } from "@/lib/api/trialCalls";

import { browserOffline } from "./harness";
import { requestPath } from "./requestPath";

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
    const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => requestPath(url) === "/v1/state").length;
    await waitFor(() => expect(reads()).toBe(2));
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(screen.getByText("Status open")).toBeTruthy();
    expect((screen.getByLabelText("Why") as HTMLInputElement).value).toBe("Moved away");
  });

  it("reads nothing again for a write the page made by itself", async () => {
    network([async () => json({ status: "open" })], async () => json({ title: "Down", retryable: false }, 500));
    function Marks() {
      const seen = useMutation({ meta: UNASKED, mutationFn: () => apiRequest(SESSION, "/v1/seen", { method: "POST" }) });
      return <button onClick={() => seen.mutate()}>{seen.isError ? "Refused" : "Mark"}</button>;
    }
    render(<Providers><Screen /><Marks /></Providers>);
    await screen.findByText("Status open");
    fireEvent.click(screen.getByText("Mark"));
    await screen.findByText("Refused");
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => requestPath(url) === "/v1/state")).toHaveLength(1);
  });

  it("reads nothing again when a page with a number typed cannot get a test call ready", async () => {
    network([async () => json({ status: "open" })], async () => json({ title: "Down", retryable: false }, 409));
    function TestCallBox() {
      const check = useOwnNumberCheck(SESSION);
      const ready = useGetReadyForTestCall(SESSION);
      return (
        <button onClick={() => { check.mutate("+910000000000"); ready.mutate(); }}>
          {check.isError && ready.isError ? "Both refused" : "Typed"}
        </button>
      );
    }
    render(<Providers><Screen /><TestCallBox /></Providers>);
    await screen.findByText("Status open");
    fireEvent.click(screen.getByText("Typed"));
    await screen.findByText("Both refused");
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => requestPath(url) === "/v1/state")).toHaveLength(1);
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
    expect(screen.getByRole("alert").textContent).not.toContain("Error code");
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

describe("a button whose write may have been done", () => {
  function Pay({ answer }: { answer: () => Promise<never> }) {
    const pay = useMutation({ mutationFn: answer });
    const feedback = useActionFeedback(pay, { errorDisplay: "inline" });
    return <ActionButton status={feedback.status} onClick={() => feedback.run()}>Record payment</ActionButton>;
  }
  const lost = new TransportProblem(new TypeError(), { method: "POST", path: "/v1/x", correlationId: "c" });

  it("keeps its own words, and offers Try again only where nothing was done", async () => {
    const { unmount } = render(<Providers><Pay answer={() => Promise.reject(lost)} /></Providers>);
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByRole("button").getAttribute("data-status")).toBe("refused"));
    expect(screen.queryByText("Try again")).toBeNull();
    unmount();
    render(<Providers><Pay answer={() => Promise.reject(new ApiProblem(503, { retryable: true }))} /></Providers>);
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByText("Try again")).toBeTruthy();
  });

  it("is not in doubt about a question, or about what never left", () => {
    expect(outcomeUnknown(lost)).toBe(true);
    expect(outcomeUnknown(new TimeoutProblem(70_000))).toBe(true);
    expect(outcomeUnknown(new TransportProblem(new TypeError(), { method: "GET", path: "/v1/x", correlationId: "c" }))).toBe(false);
    expect(outcomeUnknown(new TransportProblem(new TypeError(), { method: "POST", path: "/v1/x", correlationId: "c" }, "offline"))).toBe(false);
    expect(outcomeUnknown(new ApiProblem(500, {}))).toBe(false);
  });
});

describe("a notice under a write", () => {
  const lost = new TransportProblem(new TypeError("Failed to fetch"), { method: "POST", path: "/x", correlationId: "c1" });

  it("does not say it did not happen when nobody knows", () => {
    render(<ProblemNotice error={lost} what="Nothing was switched" />);
    expect(screen.queryByText("Nothing was switched")).toBeNull();
    expect(screen.getByText("We could not confirm that went through.")).toBeTruthy();
  });

  it("says so when the server refused it, and names a read that ran out of time", () => {
    render(<ProblemNotice error={new ApiProblem(409, { detail: "Agents are moving." })} what="Nothing was switched" />);
    expect(screen.getByText("Nothing was switched")).toBeTruthy();
    render(<ProblemNotice error={new TimeoutProblem(1000)} what="The engines did not load." onRetry={() => undefined} />);
    expect(screen.getByText("The engines did not load.")).toBeTruthy();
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
