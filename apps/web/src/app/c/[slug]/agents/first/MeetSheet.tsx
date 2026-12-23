"use client";

import type { ComponentProps, ReactNode } from "react";

import { useMediaQuery } from "@/lib/useMediaQuery";

import { StepScreen } from "./shell";

/** Two halves from here up (`lg`); one column under it. */
const WIDE = "(min-width: 64rem)";

/** True where the two halves stand side by side. */
export function useTwoHalves(): boolean {
  return useMediaQuery(WIDE);
}

/**
 * ONE SHEET, TWO HALVES: what the owner reads and does on white, and the agent itself (talking, on a
 * call, or what the call left) on the tinted half. The earlier steps stand on the same surface
 * (`GuideSheet`), which hides its side on a phone; here the side is the step's own subject, so on a
 * phone it is a tinted band across the step, drawn once, never twice.
 */
export function MeetSheet({
  side,
  sideLabel,
  foot = null,
  sideLast = false,
  children,
  ...step
}: Omit<ComponentProps<typeof StepScreen>, "onCanvas" | "children"> & {
  side: ReactNode;
  sideLabel: string;
  /** Closes the white half, under the band on a phone. */
  foot?: ReactNode;
  /** On a phone the band comes after the step's own words instead of before them. */
  sideLast?: boolean;
  children?: ReactNode;
}) {
  const wide = useTwoHalves();
  const band = wide ? null : (
    <section
      aria-label={sideLabel}
      className="-mx-(--panel-x) border-y border-line bg-brand-soft/50 px-(--panel-x) py-5 sm:-mx-6 sm:px-6"
    >
      {side}
    </section>
  );
  return (
    <div className="overflow-clip rounded-card border border-line bg-surface lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
      <div className="min-w-0 px-(--panel-x) py-(--panel-y) sm:p-6 xl:px-10 xl:py-6 [&_h2]:sm:text-page">
        <StepScreen {...step} onCanvas>
          {sideLast ? null : band}
          {children}
          {sideLast ? band : null}
          {foot}
        </StepScreen>
      </div>
      {wide ? (
        <aside aria-label={sideLabel} className="min-w-0 border-l border-line bg-brand-soft/50">
          <div className="sticky top-4 p-5 xl:p-7">{side}</div>
        </aside>
      ) : null}
    </div>
  );
}
