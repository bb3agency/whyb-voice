import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { API_BASE, apiRequest, openEventStream, type Session } from "@/lib/api/client";
import { CONSOLE_MARK, EARLY_TAKEN_WITHIN_MS, dropEarly, settleEarly } from "@/lib/api/early";
import { PAGE_READS, SESSION_READS, SHELL_READS, earlyScript } from "@/lib/api/earlyScript";

import { WEB_ROOT } from "./copyScan";

const SESSION: Session = { orgSlug: "acme" };
const ID = "01a2b5c3-7945-7d33-b22f-8d4ea02b4bb8";

let asked: { url: string; init: RequestInit }[] = [];
let answer: (url: string) => Promise<Response>;

/** Run the script the way the HTML does, at `path`. */
function open(path: string): void {
  window.history.replaceState({}, "", path);
  new Function(earlyScript(API_BASE))();
}
const paths = () => asked.map((one) => one.url.slice(API_BASE.length));

beforeEach(() => {
  asked = [];
  answer = async (url) => new Response(JSON.stringify({ from: url }), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => (asked.push({ url, init }), answer(url))));
  window.localStorage.setItem(CONSOLE_MARK, "1");
});
afterEach(() => {
  dropEarly();
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the reads a console page asks for before its code is there", () => {
  it("are the session's, the frame's and the page's own, with the cookie and no header", () => {
    open(`/c/acme/calls/${ID}?tab=x`);
    const own = (PAGE_READS["/calls/{id}"] ?? []).map((path) => path.replace("{id}", ID));
    expect(own.length).toBeGreaterThan(0);
    expect(paths()).toEqual([
      ...SESSION_READS,
      ...[...SHELL_READS, ...own].map((path) => `${path}${path.includes("?") ? "&" : "?"}org=acme`),
    ]);
    for (const { init } of asked) {
      expect(init.credentials).toBe("include");
      expect(init.headers).toBeUndefined();
    }
  });

  it("are asked for only where a console has been open before, and never in a view-as session", () => {
    open("/c/acme?view=admin");
    open("/auth/sign-in");
    open("/c");
    window.localStorage.clear();
    open("/c/acme");
    expect(asked).toEqual([]);
  });

  it("stop once the session is refused", async () => {
    answer = async () => new Response("{}", { status: 401 });
    open("/c/acme");
    await vi.waitFor(() => expect(window.localStorage.getItem(CONSOLE_MARK)).toBeNull());
  });

  it("answer the page's own read once, and the next read goes out again", async () => {
    open("/c/acme");
    const before = asked.length;
    await expect(apiRequest(SESSION, "/v1/me")).resolves.toEqual({ from: `${API_BASE}/v1/me?org=acme` });
    expect(asked).toHaveLength(before);
    await apiRequest(SESSION, "/v1/me");
    expect(asked).toHaveLength(before + 1);
  });

  it("never answer for another account, nor a write", async () => {
    open("/c/acme");
    const before = asked.length;
    await apiRequest({ orgSlug: "other" }, "/v1/me");
    await apiRequest(SESSION, "/v1/me", { method: "POST" });
    expect(asked).toHaveLength(before + 2);
  });

  it("miss no change made while the code was on its way: the stream was open and kept it", async () => {
    answer = async (url) => new Response(url.includes("/v1/live") ? 'event: ready\ndata: {}\n\nevent: change\ndata: {"topic":"calls"}\n\n' : "{}");
    open("/c/acme");
    const before = asked.length;
    const heard: string[] = [];
    await openEventStream(SESSION, "/v1/live", { onEvent: (event) => void heard.push(`${event.event} ${event.data}`) });
    expect(heard).toEqual(["ready {}", 'change {"topic":"calls"}']);
    expect(asked).toHaveLength(before);
  });

  it("are sent again when the network lost them", async () => {
    answer = async () => Promise.reject(new TypeError("Failed to fetch"));
    open("/c/acme");
    answer = async () => new Response('{"ok":true}', { headers: { "content-type": "application/json" } });
    await expect(apiRequest(SESSION, "/v1/me")).resolves.toEqual({ ok: true });
  });

  it("are dropped when nobody took them in time, so a later screen gets a new answer", async () => {
    open("/c/acme");
    const before = asked.length;
    vi.useFakeTimers();
    const carried: Promise<unknown>[] = [];
    settleEarly((request) => (carried.push(request), request));
    expect(carried).toHaveLength(before);
    vi.advanceTimersByTime(EARLY_TAKEN_WITHIN_MS);
    vi.useRealTimers();
    expect(asked.every(({ init }) => init.signal?.aborted)).toBe(true);
    await apiRequest(SESSION, "/v1/me");
    expect(asked).toHaveLength(before + 1);
  });

  it("are all routes the API answers", () => {
    const api = JSON.parse(readFileSync(join(WEB_ROOT, "src/lib/api/openapi.json"), "utf8")) as { paths: Record<string, { get?: unknown }> };
    const routes = Object.entries(api.paths)
      .filter(([, verbs]) => verbs.get)
      .map(([path]) => new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`));
    const missing = [...SESSION_READS, ...SHELL_READS, ...Object.values(PAGE_READS).flat()].filter(
      (path) => !routes.some((route) => route.test(path.split("?")[0]!)),
    );
    expect(missing).toEqual([]);
  });
});
