import { describe, expect, it } from "vitest";

import { toastPlace, type Control, type ToastScene } from "@/components/arc/toast-place";

/** Where the toast stack stands: clear of what the person needs next, on a computer and on a phone. */

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const DESK: ToastScene = {
  window: { width: 1440, height: 900 },
  content: box(255, 95, 1440, 900),
  beside: [],
  over: [],
  bars: [],
  controls: [],
  layer: null,
  free: { top: 95, bottom: 900 },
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

/** A client's phone: the bar over the page ends at 56, the bar at its foot begins at 684. */
const PHONE: ToastScene = {
  window: { width: 360, height: 740 },
  content: box(0, 56, 360, 684),
  beside: [],
  over: [],
  bars: [],
  controls: [],
  layer: null,
  free: { top: 56, bottom: 684 },
  height: 70,
};
const control = (at: ReturnType<typeof box>, more: Partial<Control> = {}): Control => ({ ...at, inUse: false, up: 0, down: 0, ...more });
/** The stack as it is drawn, from the window's top. */
const span = (scene: ToastScene) => {
  const { foot } = toastPlace(scene);
  return { top: scene.window.height - foot - scene.height, bottom: scene.window.height - foot };
};

describe("where a toast stands on a phone", () => {
  it("is over the bar at the foot, the width of the page, and not on the page's own title row", () => {
    const add = control(box(290, 140, 344, 184));
    const row = control(box(16, 600, 344, 660), { up: 900 });
    expect(toastPlace({ ...PHONE, controls: [add, row] })).toEqual({ left: 12, width: 336, foot: 740 - 684 + 12 });
  });

  it("leaves a control at the page's end, which no scroll can bring out from under it", () => {
    const last = control(box(16, 620, 344, 664), { down: 900 });
    const at = span({ ...PHONE, controls: [last] });
    expect(at.bottom <= 620 || at.top >= 664).toBe(true);
  });

  it("leaves what was just pressed, though it could be scrolled clear", () => {
    const again = control(box(200, 610, 344, 654), { up: 900, inUse: true });
    expect(span({ ...PHONE, controls: [again] }).bottom).toBeLessThanOrEqual(610);
  });

  it("stands over a save bar", () => {
    expect(span({ ...PHONE, bars: [box(0, 610, 360, 684)] }).bottom).toBe(610 - 12);
  });

  it("stands over a question asked from the foot, and never on its buttons", () => {
    const layer = { ...box(0, 480, 360, 740), headEnd: 480 };
    const buttons = [control(box(16, 676, 176, 720)), control(box(184, 676, 344, 720))];
    expect(span({ ...PHONE, layer, controls: buttons, free: { top: 56, bottom: 740 } }).bottom).toBe(480 - 12);
  });

  it("finds a clear place in a sheet that fills the screen", () => {
    const layer = { ...box(0, 12, 360, 740), headEnd: 72 };
    const controls = [control(box(300, 16, 344, 60)), control(box(16, 80, 344, 124)), control(box(16, 676, 344, 720))];
    const at = span({ ...PHONE, layer, controls, free: { top: 56, bottom: 740 } });
    for (const { top, bottom } of controls) expect(at.bottom <= top || at.top >= bottom).toBe(true);
  });

  it("stays over the keyboard", () => {
    expect(span({ ...PHONE, free: { top: 56, bottom: 420 } }).bottom).toBe(420 - 12);
  });
});

describe("on a computer too", () => {
  it("gives way to a button at the page's end in the middle of its foot", () => {
    const { left, width } = toastPlace(DESK);
    const save = control(box(left + 20, 850, left + width - 20, 890), { down: 500 });
    expect(toastPlace({ ...DESK, controls: [save] }).left).not.toBe(left);
    expect(toastPlace({ ...DESK, controls: [{ ...save, up: 500 }] }).left).toBe(left);
  });

  it("goes under the top bar when the foot holds what was pressed and, beside it, Pip's ask box", () => {
    const short = { ...DESK, window: { width: 812, height: 375 }, content: box(0, 56, 812, 375), free: { top: 56, bottom: 375 }, height: 90, beside: [box(430, 56, 812, 375)] };
    const pressed = control(box(20, 280, 420, 324), { inUse: true });
    const ask = control(box(440, 280, 800, 360));
    const { left, foot, width } = toastPlace({ ...short, controls: [pressed, ask] });
    expect(left + width).toBeLessThanOrEqual(430);
    expect(375 - foot).toBeLessThanOrEqual(280);
  });
});
