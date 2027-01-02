"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import type { ISODate } from "@/components/arc/ist-dates";
import type { Appointment } from "@/lib/api/appointments";

import { dayOf } from "../appointmentWords";
import { lengthOf, minuteOf } from "./blocks";

/** Where a booking is held, or was let go: nothing has changed yet. */
export interface Moving {
  item: Appointment;
  day: ISODate;
  minute: number;
}

/** A booking is put down on a quarter of an hour. */
const SNAP = 15;
/** A hand that shakes while pressing is not moving anything. */
const SLACK_PX = 6;
/** This near the top or the bottom of the grid, it scrolls. */
const EDGE_PX = 40;

/**
 * A booking taken by the mouse and carried to another time. Only the mouse or a pen: a finger scrolls
 * the day, and "Change time" on the booking's card moves it without carrying anything.
 */
export function useDrag({
  box,
  columns,
  hour,
  hours: [first, last],
  onDrop,
}: {
  box: RefObject<HTMLDivElement | null>;
  /** The element of each day, by its date. */
  columns: RefObject<Map<ISODate, HTMLElement>>;
  /** How tall an hour is drawn, in pixels. */
  hour: number;
  hours: readonly [number, number];
  onDrop: (moving: Moving) => void;
}) {
  const [held, setHeld] = useState<Moving | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const justDropped = useRef(false);
  useEffect(() => () => stop.current?.(), []);

  const take = (item: Appointment) => (down: ReactPointerEvent<HTMLElement>) => {
    if (down.button !== 0 || down.pointerType === "touch") return;
    justDropped.current = false;
    const began = { x: down.clientX, y: down.clientY };
    const grip = down.clientY - down.currentTarget.getBoundingClientRect().top;
    const was = { day: dayOf(item.starts_at), minute: minuteOf(item.starts_at) };
    let now: Moving | null = null;
    const move = (event: PointerEvent) => {
      if (!now && Math.hypot(event.clientX - began.x, event.clientY - began.y) < SLACK_PX) return;
      event.preventDefault();
      const view = box.current?.getBoundingClientRect();
      if (view && event.clientY > view.bottom - EDGE_PX) box.current!.scrollTop += 12;
      if (view && event.clientY < view.top + EDGE_PX) box.current!.scrollTop -= 12;
      const under = [...columns.current].map(([day, element]) => ({ day, at: element.getBoundingClientRect() }));
      const column = under.find(({ at }) => event.clientX >= at.left && event.clientX < at.right);
      const at = column ?? under.find(({ day }) => day === (now?.day ?? was.day));
      if (!at) return;
      const minute = first * 60 + Math.round(((event.clientY - grip - at.at.top) / hour) * (60 / SNAP)) * SNAP;
      now = { item, day: at.day, minute: Math.min(Math.max(minute, first * 60), last * 60 - Math.min(lengthOf(item), (last - first) * 60)) };
      setHeld(now);
    };
    const end = (drop: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      if (!now) return;
      // The press that carried it is followed by a click, which would open its card.
      justDropped.current = true;
      setHeld(null);
      if (drop && (now.day !== was.day || now.minute !== was.minute)) onDrop(now);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = cancel;
  };

  /** True once, for the click that ends a carry. */
  const wasCarried = () => {
    const carried = justDropped.current;
    justDropped.current = false;
    return carried;
  };
  return { held, take, wasCarried };
}
