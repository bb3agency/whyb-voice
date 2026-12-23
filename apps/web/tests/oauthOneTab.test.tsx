import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { OAUTH_RETURN_KEY, beginOAuthReturn, noteOAuthReturn } from "@/app/c/[slug]/integrations/oauthReturn";
import { useAccountSignIn } from "@/app/c/[slug]/integrations/useAccountSignIn";
import type { Session } from "@/lib/api/client";

import { stubApi } from "./harness";

const SESSION = { orgSlug: "acme" } as Session;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

it("finishes a sign-in in one tab, and keeps the others waiting until they have seen the note go", async () => {
  vi.useFakeTimers();
  stubApi({ "POST /v1/integrations/oauth/zoho_crm/callback": { id: "cred-1", kind: "zoho_crm", label: "Zoho" } });
  let held: unknown;
  const request = vi.fn((_name: string, take: () => unknown) => {
    held = take();
    return Promise.resolve(held);
  });
  vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { locks: { request } }));
  beginOAuthReturn("acme", "zoho_crm", true);
  noteOAuthReturn("zoho", { code: "c", state: "s", accountsServer: null });

  renderHook(() => useAccountSignIn(SESSION), { wrapper });
  await act(async () => vi.advanceTimersByTimeAsync(0));

  expect(request).toHaveBeenCalledWith(OAUTH_RETURN_KEY, expect.any(Function));
  // Taken once: the note is gone for whoever looks next.
  expect(window.localStorage.getItem(OAUTH_RETURN_KEY)).toBeNull();
  const released = vi.fn();
  void Promise.resolve(held).then(released);
  await act(async () => vi.advanceTimersByTimeAsync(900));
  expect(released).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(released).toHaveBeenCalled();
});
