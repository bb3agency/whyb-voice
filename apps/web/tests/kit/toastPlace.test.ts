import { describe, expect, it } from "vitest";

import { toastPlace, type ToastScene } from "@/components/arc/toast-place";

/** Where the toast stack stands on a computer: the page's middle, clear of what is being used. */

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const DESK: ToastScene = {
  window: { width: 1440, height: 900 },
  content: box(255, 95, 1440, 900),
  beside: [],
  over: [],
  bars: [],
  height: 66,
};

describe("where the toasts stand on a computer", () => {
  it("is the middle of the page, not of the window with its menu", () => {
    const { left, foot, width } = toastPlace(DESK);
    expect(width).toBe(360);
    expect(left + width / 2).toBeCloseTo((255 + 1440) / 2, -0.5);
    expect(foot).toBe(16);
  });

  it("stands over a bar at the foot, and comes down once the bar lets go of it", () => {
    const bar = box(287, 836, 1408, 900);
    expect(toastPlace({ ...DESK, bars: [bar] }).foot).toBe(64 + 16);
    expect(toastPlace({ ...DESK, bars: [box(287, 400, 1408, 464)] }).foot).toBe(16);
  });

  it("takes the middle of what an open drawer or Pip leaves of the page, narrower where it must be", () => {
    const wide = toastPlace({ ...DESK, beside: [box(1024, 0, 1440, 900)] });
    expect(wide.left + wide.width / 2).toBeCloseTo((255 + 1024) / 2, -0.5);

    const small = toastPlace({ ...DESK, window: { width: 1024, height: 900 }, content: box(255, 95, 1024, 900), beside: [box(608, 0, 1024, 900)] });
    expect(small.left).toBeGreaterThanOrEqual(255 + 16);
    expect(small.left + small.width).toBeLessThanOrEqual(608 - 16);
  });

  it("goes to the left edge beside a drawer that leaves the page no room", () => {
    const { left } = toastPlace({ ...DESK, window: { width: 1024, height: 900 }, content: box(255, 95, 1024, 900), beside: [box(400, 0, 1024, 900)] });
    expect(left).toBe(16);
  });

  it("leaves the middle to a menu or a dialog that holds it", () => {
    expect(toastPlace({ ...DESK, over: [box(700, 700, 950, 890)] }).left).toBe(16);
    // One that stands higher up is not in its way.
    expect(toastPlace({ ...DESK, over: [box(700, 300, 950, 500)] }).left).toBe(toastPlace(DESK).left);
  });

  it("lies over as little as it can where nothing is clear", () => {
    const dialog = box(100, 20, 924, 640);
    const { left } = toastPlace({ ...DESK, window: { width: 1024, height: 650 }, content: box(0, 95, 1024, 650), over: [dialog] });
    expect(left).toBe(16);
  });
});
