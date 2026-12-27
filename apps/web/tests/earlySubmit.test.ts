import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EARLY_SUBMIT_SCRIPT } from "@/components/earlySubmit";

/** On a slow line a form can be pressed seconds before the page's code is there to send it. */

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

beforeAll(() => {
  new Function(EARLY_SUBMIT_SCRIPT)();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function form(method = "post") {
  document.body.innerHTML = `<form method="${method}" novalidate><input name="email" /><button type="submit">Send</button></form>`;
  return document.querySelector("form") as HTMLFormElement;
}

/** What the browser would have done with the press, had nobody stopped it. */
function pressed(target: HTMLFormElement): SubmitEvent[] {
  const seen: SubmitEvent[] = [];
  target.addEventListener("submit", (event) => seen.push(event));
  return seen;
}

describe("a form pressed before the page's own code is there", () => {
  it("is not sent by the browser, and is sent once by our code when that arrives", () => {
    vi.useFakeTimers();
    const target = form();
    const seen = pressed(target);
    target.querySelector("button")!.click();
    vi.advanceTimersByTime(1_000);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((event) => event.defaultPrevented)).toBe(true);
    expect(target.querySelector("button")!.style.opacity).toBe("0.6");

    const sent = vi.fn((event: Event) => event.preventDefault());
    document.addEventListener("submit", sent);
    vi.advanceTimersByTime(5_000);
    document.removeEventListener("submit", sent);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(target.querySelector("button")!.style.opacity).toBe("");
  });

  it("is let go when the form leaves the page", () => {
    vi.useFakeTimers();
    const target = form();
    const seen = pressed(target);
    target.querySelector("button")!.click();
    target.remove();
    vi.advanceTimersByTime(5_000);
    expect(seen).toHaveLength(1);
  });

  it("leaves a dialog's own form alone", () => {
    vi.useFakeTimers();
    const target = form("dialog");
    const seen = pressed(target);
    target.querySelector("button")!.click();
    expect(seen[0]?.defaultPrevented).toBe(false);
  });
});
