/** The answer keeps its place when the run ends and what stood above it goes (D-1316). */

import { render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ANSWER, useSteadyAnswer } from "../src/components/copilot/useSteadyAnswer";

/** The answer's place in the page: `offset` below the scroller's top, less what is scrolled. */
let offset = 0;

function Panel({ writing, hold = true, reduced = false }: { writing: boolean; hold?: boolean; reduced?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useSteadyAnswer(box, writing, hold, reduced);
  return (
    <div ref={box} data-testid="box">
      <div {...{ [ANSWER]: writing ? "live" : "latest" }} />
    </div>
  );
}

function place(room: number) {
  let scrolled = 0;
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => scrolled);
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((to) => {
    scrolled = Math.max(0, Math.min(room, to));
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ top: offset - scrolled }) as DOMRect,
  );
  const glide = vi.fn();
  Element.prototype.animate = glide;
  return { glide, to: (value: number) => (scrolled = value), at: () => scrolled };
}

afterEach(() => vi.restoreAllMocks());

describe("the finished answer", () => {
  it("stays under the reader's eye by scrolling back what went from above it", () => {
    const page = place(500);
    offset = 400;
    page.to(200);
    const { rerender } = render(<Panel writing />);
    offset = 250;
    rerender(<Panel writing={false} />);
    expect(page.at()).toBe(50);
    expect(page.glide).not.toHaveBeenCalled();
  });

  it("glides where there is nothing to scroll, and simply moves under reduced motion", () => {
    for (const reduced of [false, true]) {
      const page = place(0);
      offset = 323;
      const { rerender, unmount } = render(<Panel writing reduced={reduced} />);
      offset = 170;
      rerender(<Panel writing={false} reduced={reduced} />);
      if (reduced) expect(page.glide).not.toHaveBeenCalled();
      else expect(page.glide.mock.calls[0]![0]).toEqual([{ transform: "translateY(153px)" }, { transform: "none" }]);
      unmount();
      vi.restoreAllMocks();
    }
  });

  it("leaves the ending to the panel when a card or receipt is waiting below", () => {
    const page = place(500);
    offset = 400;
    page.to(200);
    const { rerender } = render(<Panel writing hold={false} />);
    offset = 250;
    rerender(<Panel writing={false} hold={false} />);
    expect(page.at()).toBe(200);
  });
});
