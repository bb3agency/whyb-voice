"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { LoaderCircle, type LucideIcon } from "lucide-react";

import type { LightName } from "@/lib/light/palettes";
import { LightField } from "./lightField";

/** `--ease-out-strong` (globals.css). */
const EASE = [0.23, 1, 0.32, 1] as const;

/**
 * Something the owner did coming to its end: a white card on our light. The light's colours melt
 * into the next ones as it moves on, so the wait and the result are one picture and not two screens.
 *
 * `children` stand in the card under its mark. The card has the shape of our logo's bubble.
 */
export function LightScene({
  light,
  mark,
  short = false,
  children,
}: {
  light: LightName;
  mark: ReactNode;
  /** Something to read stands under it, which must be on the screen as well. */
  short?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`${short ? "min-h-72" : "min-h-[max(20rem,56dvh)]"} relative isolate flex w-full items-center justify-center overflow-hidden rounded-3xl p-5`}>
      <LightField light={light} className="z-below" />
      <div className="settings-enter w-full max-w-80 rounded-[2.25rem] rounded-br-lg bg-surface px-6 pb-9 pt-7 text-center shadow-[0_1px_2px_rgb(0_0_0/0.06),0_24px_48px_-20px_rgb(0_0_0/0.28)]">
        <div className="mx-auto grid size-20 place-items-center">{mark}</div>
        {children}
      </div>
    </div>
  );
}

/** What is under way or needs a look. `busy` turns a line round it. */
export function SceneMark({ icon: Icon, busy = false, warn = false }: { icon: LucideIcon; busy?: boolean; warn?: boolean }) {
  return (
    <span aria-hidden className="relative grid size-20 place-items-center">
      {busy ? (
        <LoaderCircle strokeWidth={0.9} className="absolute inset-0 size-full animate-spin text-brand motion-reduce:animate-none" />
      ) : null}
      <span className={`grid size-14 place-items-center rounded-full ${warn ? "bg-warn/10 text-warn" : "bg-brand-soft text-brand-strong dark:text-brand-bright"}`}>
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
    </span>
  );
}

/** It is done: the disc settles, the check is drawn in it, and one ring leaves. Once, not in a loop. */
export function DoneMark() {
  const still = useReducedMotion();
  return (
    <svg aria-hidden focusable="false" viewBox="0 0 80 80" className="size-20 overflow-visible">
      {still ? null : (
        <motion.circle
          cx={40}
          cy={40}
          r={30}
          fill="none"
          stroke="var(--brand)"
          strokeWidth={1.5}
          style={{ transformBox: "fill-box", transformOrigin: "center" }}
          initial={{ scale: 0.9, opacity: 0.6 }}
          animate={{ scale: 1.7, opacity: 0 }}
          transition={{ duration: 0.9, delay: 0.25, ease: EASE }}
        />
      )}
      <motion.circle
        cx={40}
        cy={40}
        r={30}
        fill="var(--brand)"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        initial={still ? false : { scale: 0.7, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", duration: 0.5, bounce: 0.25 }}
      />
      <motion.path
        d="M28 41.5 L36.5 50 L53 32.5"
        fill="none"
        stroke="var(--surface)"
        strokeWidth={5}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={still ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.35, delay: 0.2, ease: EASE }}
      />
    </svg>
  );
}
