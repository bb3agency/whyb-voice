import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { ApiProblem } from "@/lib/api/client";

/**
 * Only the server's answer ends a session (the cookie is `HttpOnly`), so a sign-out that got
 * no answer must never read as one that worked: the next person at a shared computer would
 * still be signed in.
 */

const assign = vi.fn();
const refusal = (status: number, code: string) =>
  new ApiProblem(status, { type: `urn:whyb:auth/${code}`, title: "No", detail: "No." });

beforeEach(() => {
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  onlineManager.setOnline(true);
  assign.mockReset();
  vi.unstubAllGlobals();
});

function Control({ signOut, asToast }: { signOut: () => Promise<number>; asToast: boolean }) {
  const { refused, signOut: press } = useSignOut({ authn: { realm: "client", signOut }, signInPath: "/auth/sign-in", asToast });
  return (
    <>
      <button type="button" onClick={press}>
        Sign out
      </button>
      {refused && <p>Refused beside the button</p>}
    </>
  );
}
function strip(signOut: () => Promise<number>, asToast = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <Control signOut={signOut} asToast={asToast} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

describe("signing out from the menu", () => {
  it("goes to sign-in once the server has ended the session", async () => {
    strip(() => Promise.resolve(1));
    await press("Sign out");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/auth/sign-in"));
  });

  it("stays, says the person may still be signed in, and tries again", async () => {
    const signOut = vi.fn().mockRejectedValueOnce(refusal(0, "network")).mockResolvedValueOnce(1);
    strip(signOut);
    await press("Sign out");
    expect(await screen.findByText("You may still be signed in")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/signed out/i);
    expect(assign).not.toHaveBeenCalled();

    await press("Try again");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/auth/sign-in"));
    expect(signOut).toHaveBeenCalledTimes(2);
  });

  it("leaves the words to a caller that has room for them beside its button", async () => {
    strip(() => Promise.reject(refusal(503, "internal")), false);
    await press("Sign out");
    expect(await screen.findByText("Refused beside the button")).toBeTruthy();
    expect(screen.queryByText("You may still be signed in")).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("takes 'no session' for an answer: there is nothing left to end", async () => {
    strip(() => Promise.reject(refusal(401, "unauthorized")));
    await press("Sign out");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/auth/sign-in"));
  });

  it("asks at once while offline, rather than holding the sign-out for later", async () => {
    onlineManager.setOnline(false);
    const signOut = vi.fn().mockRejectedValue(refusal(0, "network"));
    strip(signOut);
    await press("Sign out");
    expect(await screen.findByText("You may still be signed in")).toBeTruthy();
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
