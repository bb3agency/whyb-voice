import { afterEach, describe, expect, it, vi } from "vitest";

import { API_BASE, apiRequest, openEventStream, type Session } from "@/lib/api/client";

/**
 * A client's read is sent at once. A header of ours on a GET makes the browser ask the API first
 * (a CORS preflight per address), which was a second request and a second wait for every read of
 * every page.
 */

const SESSION: Session = { orgSlug: "sunrise-homes" };

function sent(): { url: string; headers: Record<string, string> }[] {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url: url.slice(API_BASE.length), headers: { ...(init.headers as Record<string, string>) } });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  return seen;
}

/** The request headers a browser sends without asking first (Fetch Standard, CORS-safelisted). */
const SAFELISTED = new Set(["accept", "accept-language", "content-language"]);

describe("a read of the client console", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names its account in the address and carries no header that makes the browser ask first", async () => {
    const seen = sent();
    await apiRequest(SESSION, "/v1/me");
    await apiRequest(SESSION, "/v1/calls?limit=6");
    await openEventStream(SESSION, "/v1/live", { onEvent: () => {} });
    expect(seen.map((one) => one.url)).toEqual([
      "/v1/me?org=sunrise-homes",
      "/v1/calls?limit=6&org=sunrise-homes",
      "/v1/live?org=sunrise-homes",
    ]);
    for (const { headers } of seen) {
      expect(Object.keys(headers).filter((name) => !SAFELISTED.has(name.toLowerCase()))).toEqual([]);
    }
  });

  it("names no account when the session has none", async () => {
    const seen = sent();
    await apiRequest({ orgSlug: "" }, "/v1/me");
    expect(seen).toEqual([{ url: "/v1/me", headers: {} }]);
  });

  it("leaves the account in the header of a write, a confirmed read, a local session and a view-as session", async () => {
    const seen = sent();
    await apiRequest(SESSION, "/v1/leads", { method: "POST", body: {} });
    await apiRequest(SESSION, "/v1/leads/export", { confirmAction: "leads.export:sunrise-homes" });
    await apiRequest({ ...SESSION, token: () => "dev:client:x" }, "/v1/me");
    await apiRequest({ ...SESSION, impersonateOrg: "sunrise-homes", impersonationGrant: () => "grant" }, "/v1/me");
    expect(seen.map((one) => one.url)).toEqual(["/v1/leads", "/v1/leads/export", "/v1/me", "/v1/me"]);
    for (const { headers } of seen) expect(headers["X-Org-Slug"]).toBe("sunrise-homes");
  });
});
