import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { DEAD_PAGE_SCRIPT } from "@/components/deadPage";

/** One file that does not arrive must not leave a page on "Checking…" for ever. */

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

let reload: Mock<() => void>;
let replace: Mock<(to: string) => void>;
let place: { href: string; reload: () => void; replace: (to: string) => void };

/** Runs the page's first script as a new page would. */
function openPage(href = "https://app.example/auth/sign-in") {
  place = { href, reload, replace };
  vi.stubGlobal("location", place);
  new Function("location", DEAD_PAGE_SCRIPT)(place);
}

function fails(tag: "script" | "link" | "img", file: string) {
  const el = document.createElement(tag);
  if (tag === "link") {
    (el as HTMLLinkElement).rel = "stylesheet";
    // Set without asking jsdom to fetch it.
    Object.defineProperty(el, "href", { value: file });
  } else Object.defineProperty(el, "src", { value: file });
  Object.defineProperty(el, "isConnected", { value: true });
  document.body.appendChild(el);
  el.dispatchEvent(new Event("error"));
  vi.advanceTimersByTime(1_000);
}

const CHUNK = "https://app.example/_next/static/chunks/812.js";
const bar = () => document.querySelector("[role=alert]");

beforeEach(() => {
  vi.useFakeTimers();
  reload = vi.fn<() => void>();
  replace = vi.fn<(to: string) => void>();
  sessionStorage.clear();
  document.body.innerHTML = "";
});

afterEach(() => {
  // Ends the listening of the page the test opened.
  window.dispatchEvent(new Event("load"));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a page one of whose files did not arrive", () => {
  it("is loaded once more, then says so with a way to load it again", () => {
    openPage();
    fails("script", CHUNK);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(bar()).toBeNull();

    window.dispatchEvent(new Event("load"));
    openPage();
    fails("script", CHUNK);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(bar()?.textContent).toContain("This page did not load fully.");
    bar()?.querySelector("button")?.click();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  /** The browser's record of what arrived, for a failure nobody was listening for. */
  function recorded(...files: { name: string; responseStatus: number; decodedBodySize: number }[]) {
    vi.spyOn(performance, "getEntriesByType").mockReturnValue(files as never);
    vi.spyOn(performance, "getEntriesByName").mockImplementation(
      (name) => files.filter((file) => file.name === name) as never,
    );
  }
  function pageWith(file: string) {
    const script = document.createElement("script");
    Object.defineProperty(script, "src", { value: file });
    script.setAttribute("src", "");
    const main = document.createElement("main");
    main.append(document.createElement("p"));
    document.body.append(script, main);
    return main.firstElementChild as Element;
  }

  it("sees a file that failed before it could listen", () => {
    recorded({ name: CHUNK, responseStatus: 404, decodedBodySize: 9 });
    pageWith(CHUNK);
    openPage();
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(3_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("leaves a page be whose files all came, and one that is running although a file did not", () => {
    recorded({ name: CHUNK, responseStatus: 200, decodedBodySize: 900 });
    const part = pageWith(CHUNK);
    openPage();
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(3_000);
    recorded({ name: CHUNK, responseStatus: 404, decodedBodySize: 9 });
    Object.assign(part, { __reactFiber$x: {} });
    openPage();
    fails("script", CHUNK);
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(3_000);
    expect(reload).not.toHaveBeenCalled();
    expect(bar()).toBeNull();
  });

  it("does the same for a missing style sheet, and nothing for a missing picture", () => {
    openPage();
    fails("img", "https://app.example/_next/static/media/a.png");
    expect(reload).not.toHaveBeenCalled();
    fails("link", "https://app.example/_next/static/css/a.css");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("opens an emailed link again with its code, which has left the address by then", () => {
    openPage("https://app.example/auth/reset-password?token=abc");
    place.href = "https://app.example/auth/reset-password";
    fails("script", CHUNK);
    expect(replace).toHaveBeenCalledWith("https://app.example/auth/reset-password?token=abc");
  });

  it("waits for the connection rather than leaving the page for the browser's own error", () => {
    vi.stubGlobal("navigator", { onLine: false });
    openPage();
    fails("script", CHUNK);
    expect(reload).not.toHaveBeenCalled();
    expect(bar()).not.toBeNull();
    window.dispatchEvent(new Event("online"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lays nothing over a page of the website, which reads whole without its script", () => {
    openPage();
    fails("script", CHUNK);
    window.dispatchEvent(new Event("load"));
    document.body.innerHTML = "<div data-marketing-root></div>";
    openPage();
    fails("script", CHUNK);
    expect(bar()).toBeNull();
  });
});
