"use client";

/* eslint-disable @next/next/no-img-element -- argued in `components/brand.tsx`: no `sharp` in this lockfile. */
import { useEffect, useRef } from "react";

import { LIGHT_GRAIN, lightStill, lightStops, type LightName } from "@/lib/light/palettes";
import { LIGHT_SIZE, lightPainter } from "@/lib/light/painter";

/** Slow enough to be felt rather than watched. */
const SPEED = 0.075;
const FRAME_MS = 1000 / 30;
/** How long one light takes to become the next. */
const BLEND_MS = 1800;

/**
 * Our light, flowing, filling the box it stands in. When `light` changes, the colours melt into the
 * new ones where they are.
 *
 * The server sends the light's first moment as a picture, and the canvas starts from that same
 * moment, so nothing jumps when it takes over. The picture is all there is without WebGL and for a
 * reader who asked for less motion. It moves only on screen, in the tab that is open.
 *
 * Decoration: hidden from assistive technology, and nothing reads differently without it.
 */
export function LightField({ light, paused = false, className = "" }: { light: LightName; paused?: boolean; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wanted = useRef({ light, paused });
  const wake = useRef<() => void>(() => undefined);

  useEffect(() => {
    wanted.current = { light, paused };
    wake.current();
  }, [light, paused]);

  useEffect(() => {
    const field = box.current;
    const screen = canvas.current;
    if (!field || !screen || typeof IntersectionObserver === "undefined") return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let paint: ReturnType<typeof lightPainter> = null;
    let lost = false;
    let frame = 0;
    let last = 0;
    let at = 0;
    let onScreen = false;
    let shown = wanted.current.light;
    const stops = lightStops(shown);
    let from: Float32Array = stops.slice();
    let to: Float32Array = stops.slice();
    let blended = 1;

    const moving = () => onScreen && !still.matches && !lost && document.visibilityState === "visible";
    const step = (now: number) => {
      frame = 0;
      if (!moving()) return;
      const passed = Math.min(now - last, 100);
      if (passed >= FRAME_MS) {
        last = now;
        if (wanted.current.light !== shown) {
          shown = wanted.current.light;
          from = stops.slice();
          to = lightStops(shown);
          blended = 0;
        }
        if (blended < 1) {
          blended = Math.min(1, blended + passed / BLEND_MS);
          const eased = blended * blended * (3 - 2 * blended);
          for (let i = 0; i < stops.length; i++) stops[i] = from[i]! + (to[i]! - from[i]!) * eased;
        }
        if (!wanted.current.paused) at += (passed / 1000) * SPEED;
        paint?.(stops, at);
        screen.dataset.on = "";
      }
      if (!wanted.current.paused || blended < 1) frame = requestAnimationFrame(step);
    };
    const start = () => {
      if (frame !== 0 || !moving()) return;
      paint ??= lightPainter(screen);
      if (paint === null) return;
      last = performance.now() - FRAME_MS;
      frame = requestAnimationFrame(step);
    };
    const stop = () => {
      lost = true;
      delete screen.dataset.on;
    };
    // Someone who turns motion off while it runs gets the picture back.
    const settle = () => {
      if (still.matches) delete screen.dataset.on;
      start();
    };
    const watch = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? false;
      start();
    });
    wake.current = start;
    watch.observe(field);
    screen.addEventListener("webglcontextlost", stop);
    document.addEventListener("visibilitychange", start);
    still.addEventListener?.("change", settle);
    return () => {
      cancelAnimationFrame(frame);
      wake.current = () => undefined;
      watch.disconnect();
      screen.removeEventListener("webglcontextlost", stop);
      document.removeEventListener("visibilitychange", start);
      still.removeEventListener?.("change", settle);
    };
  }, []);

  return (
    <span ref={box} aria-hidden data-light={light} className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      <img src={lightStill(light)} alt="" width={256} height={256} className="absolute inset-0 size-full object-cover" />
      <canvas
        ref={canvas}
        width={LIGHT_SIZE}
        height={LIGHT_SIZE}
        className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-500 data-on:opacity-100"
      />
      <span className="absolute inset-0 bg-[length:8rem]" style={{ backgroundImage: `url(${LIGHT_GRAIN})` }} />
    </span>
  );
}

/** The bubble of our logo with a light in it, for an agent's mark. */
export function LightMark({ light, className = "" }: { light: LightName; className?: string }) {
  return <img src={lightStill(light)} alt="" width={256} height={256} className={`size-full max-w-none scale-150 object-cover ${className}`} />;
}
