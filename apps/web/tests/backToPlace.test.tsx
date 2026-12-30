import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MainFocus } from "@/lib/mainFocus";
import { MAIN_CONTENT_ID } from "@/lib/mainContent";

let path = "/c/acme/leads";
vi.mock("next/navigation", () => ({ usePathname: () => path }));

/** The console's frame: `<main>` scrolls, and the page in it is as tall as `height` says. */
let height = 5000;
const LIST = "/c/acme/leads";
const Frame = () => (
  <main id={MAIN_CONTENT_ID} tabIndex={-1}>
    <a href={LIST} data-way-back="">
      All leads
    </a>
    <MainFocus />
  </main>
);
const main = () => document.getElementById(MAIN_CONTENT_ID)!;
const frames = () => act(() => new Promise((done) => setTimeout(done, 80)));

/** As the router does: the address first, then the new page. */
function goTo(next: string, back: boolean, rerender: (ui: React.ReactNode) => void) {
  window.history.replaceState(null, "", next);
  if (back) window.dispatchEvent(new PopStateEvent("popstate"));
  // The page being left lets go of its height, and the browser scrolls to where that ends.
  main().scrollTop = 0;
  main().dispatchEvent(new Event("scroll"));
  path = next;
  act(() => rerender(<Frame />));
}

function scrollBy(top: number) {
  main().scrollTop = top;
  main().dispatchEvent(new Event("scroll"));
}

describe("a page a person comes back to", () => {
  beforeEach(() => {
    path = "/c/acme/leads";
    height = 5000;
    window.history.replaceState(null, "", path);
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  });
  afterEach(() => {
    cleanup();
    delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
    delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  });

  it("opens where it was left after the browser's Back, once its rows are there", async () => {
    const { rerender } = render(<Frame />);
    scrollBy(1800);
    goTo("/c/acme/leads/1", false, rerender);
    height = 900;
    goTo("/c/acme/leads", true, rerender);
    await frames();
    expect(main().scrollTop).toBe(0);
    height = 5000;
    await frames();
    expect(main().scrollTop).toBe(1800);
  });

  it("does so for the line that leads back too, and not for a link of the menu", async () => {
    const { rerender, getByText } = render(<Frame />);
    scrollBy(1800);
    goTo("/c/acme/leads/1", false, rerender);
    getByText("All leads").addEventListener("click", (event) => event.preventDefault());
    getByText("All leads").click();
    goTo("/c/acme/leads", false, rerender);
    await frames();
    expect(main().scrollTop).toBe(1800);
    goTo("/c/acme/calls", false, rerender);
    goTo("/c/acme/leads", false, rerender);
    await frames();
    expect(main().scrollTop).toBe(0);
  });

  it("opens a page at its top when a press low in a list leads there, but not over the part a link names", async () => {
    const { rerender } = render(<Frame />);
    const follow = (next: string) => {
      scrollBy(1800);
      window.history.replaceState(null, "", next);
      path = next.split("#")[0]!;
      act(() => rerender(<Frame />));
    };
    follow("/c/acme/make-a-call");
    await frames();
    expect(main().scrollTop).toBe(0);
    follow("/c/acme/knowledge#links");
    await frames();
    expect(main().scrollTop).toBe(1800);
  });

  it("lets go once the person moves the page themselves", async () => {
    const { rerender } = render(<Frame />);
    scrollBy(1800);
    goTo("/c/acme/leads/1", false, rerender);
    height = 900;
    goTo("/c/acme/leads", true, rerender);
    await frames();
    window.dispatchEvent(new Event("wheel"));
    height = 5000;
    await frames();
    expect(main().scrollTop).toBe(0);
  });
});
