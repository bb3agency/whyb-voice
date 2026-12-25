import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LightField } from "@/components/light/lightField";
import { LIGHTS, LIGHT_GRAIN, LIGHT_NAMES, lightStill, lightStops } from "@/lib/light/palettes";

/** Our light (25 Dec 2026): one mix of colours for each place, flowing. */

const onDisk = (path: string) => existsSync(resolve(process.cwd(), `public${path}`));

describe("the lights", () => {
  it("each has six colours and its first moment as a picture", () => {
    for (const name of LIGHT_NAMES) {
      expect(LIGHTS[name], name).toHaveLength(6);
      for (const colour of LIGHTS[name]) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(onDisk(lightStill(name)), `${name}: run scripts/light-stills.mjs`).toBe(true);
    }
    expect(onDisk(LIGHT_GRAIN)).toBe(true);
  });

  it("hands the shader finite numbers, lightest where the colour is white", () => {
    const stops = lightStops("green");
    expect(stops).toHaveLength(18);
    expect([...stops].every(Number.isFinite)).toBe(true);
    // The last stop is the light laid over the others, so it is the brightest.
    expect(stops[15]).toBeGreaterThan(stops[0]!);
  });
});

describe("<LightField />", () => {
  let frames: FrameRequestCallback[] = [];
  let seen: ((entries: { isIntersecting: boolean }[]) => void) | null = null;
  let quiet = false;
  const drawn: number[][] = [];

  beforeEach(() => {
    frames = [];
    drawn.length = 0;
    quiet = false;
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    vi.stubGlobal("matchMedia", () => ({
      get matches() {
        return quiet;
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(tell: typeof seen) {
          seen = tell;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** A WebGL that says yes to everything and keeps the colours it is given. */
  const webgl = () =>
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      new Proxy({}, {
        get: (_, name) =>
          name === "uniform3fv" ? (_at: unknown, stops: Float32Array) => drawn.push([...stops]) : typeof name === "string" && /^[A-Z_]+$/.test(name) ? 1 : () => ({}),
      }) as never,
    );
  const run = (at: number) => act(() => frames.splice(0).forEach((frame) => frame(at)));

  it("is decoration, and a picture alone where nothing can be painted", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { container } = render(<LightField light="sea" />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/brand/light/sea.webp");
    act(() => seen?.([{ isIntersecting: true }]));
    expect(frames).toHaveLength(0);
    expect(container.querySelector("canvas")?.dataset.on).toBeUndefined();
  });

  it("stands still for a reader who asked for less motion, and while it is off the screen", () => {
    webgl();
    quiet = true;
    render(<LightField light="sea" />);
    act(() => seen?.([{ isIntersecting: true }]));
    expect(frames).toHaveLength(0);
    quiet = false;
    act(() => seen?.([{ isIntersecting: false }]));
    expect(frames).toHaveLength(0);
    act(() => seen?.([{ isIntersecting: true }]));
    expect(frames).toHaveLength(1);
  });

  it("melts from one light into the next instead of jumping", () => {
    webgl();
    const { container, rerender } = render(<LightField light="sunrise" />);
    act(() => seen?.([{ isIntersecting: true }]));
    const start = performance.now();
    run(start + 50);
    expect(drawn.at(-1)).toEqual([...lightStops("sunrise")]);
    expect(container.querySelector("canvas")?.dataset.on).toBe("");
    rerender(<LightField light="green" />);
    run(start + 150);
    const [before, between, after] = [lightStops("sunrise")[1]!, drawn.at(-1)![1]!, lightStops("green")[1]!];
    expect(between).toBeLessThan(before);
    expect(between).toBeGreaterThan(after);
    for (let at = 250; at <= 2500; at += 100) run(start + at);
    drawn.at(-1)!.forEach((value, i) => expect(value).toBeCloseTo(lightStops("green")[i]!, 5));
  });

  it("holds where it is while paused", () => {
    webgl();
    const { rerender } = render(<LightField light="sunrise" />);
    act(() => seen?.([{ isIntersecting: true }]));
    run(performance.now() + 50);
    rerender(<LightField light="sunrise" paused />);
    run(performance.now() + 150);
    expect(frames).toHaveLength(0);
    rerender(<LightField light="sunrise" />);
    expect(frames).toHaveLength(1);
  });
});
