import { render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Home from "@/app/page";
import WhyWhybPage from "@/app/why-whyb-voice/page";
import { SmoothScroll } from "@/components/marketing/motion";

/**
 * THE FIRST VIEWPORT IS NEVER ANIMATED BY SCRIPT.
 *
 * The server paints the hero before the bundle runs. An entrance played on it at hydration
 * snapped the painted hero back to opacity 0 and played it in again, which the founder saw
 * as the page loading twice (15 Oct 2026). The hero's entrance is a CSS keyframe carried by
 * the server markup.
 *
 * `tests/setup.ts` reports reduced motion, under which nothing animates at all, so these
 * tests switch the query to `no-preference`: the branch that replayed the hero.
 */

const made = vi.hoisted(() => ({ lenis: 0 }));
vi.mock("lenis", () => ({
  default: class {
    constructor() {
      made.lenis += 1;
    }
    destroy() {}
  },
}));

const reducedMotionQuery = window.matchMedia;

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    ...reducedMotionQuery(query),
    matches: false,
  })) as typeof window.matchMedia;
});

afterEach(() => {
  window.matchMedia = reducedMotionQuery;
  vi.restoreAllMocks();
});

describe("the hero's entrance", () => {
  it("leaves the home hero's words painted at once, and moves only its pictures", async () => {
    const html = renderToStaticMarkup(await Home());
    const doc = new DOMParser().parseFromString(html, "text/html");
    const blocks = [...(doc.querySelector("h1")?.parentElement?.children ?? [])];
    expect(blocks.length).toBeGreaterThan(1);
    // An entrance starts at opacity 0: on a slow phone the page's first paint had no words.
    for (const block of blocks) expect(block.className).not.toMatch(/mk-(hero-in|sim-step|rise)/);
    // The call beside them arrives with its greeting written, and the script goes on from there.
    const greeting = (root: ParentNode) => [...(root.querySelector('section [role="img"] .mk-line')?.querySelectorAll("[data-said]") ?? [])];
    expect(greeting(doc).length).toBeGreaterThan(1);
    for (const word of greeting(doc)) expect(word.getAttribute("data-said")).toBe("yes");
    const { container } = render(<SmoothScroll>{await Home()}</SmoothScroll>);
    expect(greeting(container).map((word) => word.outerHTML)).toEqual(greeting(doc).map((word) => word.outerHTML));
  });

  it("paints an interior hero's words at once, and draws its picture whole from the server", async () => {
    const html = renderToStaticMarkup(await WhyWhybPage());
    const doc = new DOMParser().parseFromString(html, "text/html");
    const hero = doc.querySelector("h1")?.closest("section");
    for (const block of hero?.querySelectorAll("h1, p") ?? []) expect(block.className).not.toMatch(/\b(mk|sc)-/);
    const scene = hero?.querySelector('[role="img"]');
    expect(scene?.textContent).toContain("Answered");
    expect(scene?.hasAttribute("data-scene")).toBe(false);
  });

  it("is left as the server painted it", async () => {
    const { container } = render(await Home());
    const h1 = container.querySelector("h1");
    expect(h1).not.toBeNull();
    expect(h1?.getAttribute("style")).toBeNull();
    for (const part of h1?.parentElement?.children ?? []) expect((part as HTMLElement).style.opacity).toBe("");
  });
});

describe("the smoothed mouse wheel", () => {
  const asks = (pointer: boolean) => {
    window.matchMedia = ((query: string) => ({
      ...reducedMotionQuery(query),
      matches: query.includes("pointer") ? pointer : false,
    })) as typeof window.matchMedia;
  };

  it("is not fetched where there is no mouse, so a phone never downloads or runs it", async () => {
    made.lenis = 0;
    asks(false);
    render(<SmoothScroll>words</SmoothScroll>);
    await new Promise((done) => setTimeout(done, 50));
    expect(made.lenis).toBe(0);
  });

  it("runs where there is one", async () => {
    made.lenis = 0;
    asks(true);
    render(<SmoothScroll>words</SmoothScroll>);
    await vi.waitFor(() => expect(made.lenis).toBe(1));
  });
});
