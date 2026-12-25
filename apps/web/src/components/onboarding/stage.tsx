"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";

import { BrandWordmark } from "@/components/brand";
import { LightField } from "@/components/light/lightField";
import type { LightName } from "@/lib/light/palettes";

import { StageLight } from "./stageLight";

/** Where a step puts its own card on the light (`StageSide`). */
const SideSlot = createContext<HTMLElement | null>(null);

/** The column everything beside the light stands in, one width from the logo to the button. */
export const STAGE_COLUMN = "mx-auto w-full max-w-[36rem] px-5 lg:px-4";

/** The home page's section title: large and light, so the question is the screen. */
export const QUESTION =
  "text-[1.75rem] leading-[1.15] font-normal tracking-[-0.015em] text-balance text-ink [overflow-wrap:anywhere] focus:outline-none sm:text-[2.125rem] sm:leading-[1.12]";

/** The name over a field or a part of a step. */
export const PART = "text-base! leading-6! font-emphasis! text-ink";
/** What is said under it, or under the question. */
export const SAID = "text-base leading-6 text-pretty text-ink-muted";

/** A box to type or choose in, round and a size up, as on the sign-in page. */
export const STAGE_FIELD = "min-h-12! rounded-full! px-5! text-base! border-(--button-line)!";

/** A list of plain rows between hairlines, those that open among them. */
export const STAGE_ROWS =
  "border-t border-line [&_details]:my-0 [&_summary]:min-h-14 [&_summary]:items-center [&_summary_:is(h3,h4)]:text-base! [&_summary_:is(h3,h4)]:leading-6! [&_summary_:is(h3,h4)]:font-normal!";

/** The one filled button at the foot. */
export const STAGE_PRIMARY = "min-h-12 px-7! text-base! max-sm:w-full";

/**
 * SETTING UP, FROM THE BUSINESS'S NAME TO GOING LIVE, on one stage: the light of the sign-in page
 * stays in one place and the white call card on it slowly becomes the owner's own agent, while the
 * questions change beside it. On a phone the light is a band over the question.
 *
 * It fills the box it is given and scrolls inside itself: on a phone the whole of it, from `lg` the
 * two halves apart. `data-onboarding` is what `look.css` rounds the buttons by.
 */
export function OnboardingStage({
  title,
  home = false,
  light,
  way,
  side = null,
  narrow = null,
  sideLabel,
  rail,
  children,
}: {
  /** The page's name for a screen reader, where each step's question is the visible heading. */
  title?: string;
  /** The logo leads to the website. Not inside an account, where it would leave the console. */
  home?: boolean;
  /** The colours of this step's light; from one step to the next they melt into each other. */
  light: LightName;
  /** The way out, at the right of the logo. */
  way?: ReactNode;
  /** The card on the light, unless the step brings its own (`StageSide`). */
  side?: ReactNode;
  /** What stands for `side` on a phone: one line of it, so the question stays high. */
  narrow?: ReactNode;
  sideLabel: string;
  /** Where the owner is among the steps. */
  rail?: ReactNode;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Inside an account the console's own `<main>` is round this.
  const Head = home ? "header" : "div";
  const Column = home ? "main" : "div";
  const logo = <BrandWordmark height={44} className="-ml-3 lg:h-12 lg:w-36" />;
  return (
    <StageLight.Provider value={light}>
    <div
      data-onboarding=""
      data-stage-scroll=""
      className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-surface font-sans text-ink focus-visible:outline-none lg:grid lg:grid-cols-[minmax(0,47fr)_minmax(0,53fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:overflow-clip"
    >
      {title ? <h1 className="sr-only">{title}</h1> : null}
      <Head className={`${STAGE_COLUMN} flex min-h-16 max-w-none! shrink-0 items-center justify-between gap-4 lg:col-start-2 lg:row-start-1 lg:max-w-[36rem]! lg:pt-6`}>
        {home ? (
          <Link
            href="/"
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            {logo}
          </Link>
        ) : (
          logo
        )}
        {way}
      </Head>
      <aside aria-label={sideLabel} className="shrink-0 px-2 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:min-h-0 lg:p-3">
        <div className="relative isolate overflow-hidden rounded-2xl bg-brand-soft lg:h-full lg:rounded-3xl">
          <LightField light={light} className="z-below" />
          <div className="flex lg:h-full lg:overflow-y-auto">
            <div className={`m-auto flex w-full min-w-0 flex-col items-center px-3 py-4 lg:p-8 ${narrow ? "" : "has-[[data-stage-card]]:max-lg:py-7"}`}>
              {narrow ? (
                <>
                  <div className="w-full max-w-[34rem] lg:hidden">{narrow}</div>
                  <div className="hidden w-full justify-center lg:flex">{side}</div>
                </>
              ) : (
                side
              )}
              <div ref={setSlot} className="contents" />
            </div>
          </div>
        </div>
      </aside>
      <Column
        data-stage-scroll=""
        // `relative`, so what is only for a screen reader (`sr-only` is absolute) scrolls with it.
        className="relative flex min-w-0 grow flex-col lg:col-start-2 lg:row-start-2 lg:min-h-0 lg:overflow-y-auto lg:[scrollbar-gutter:stable_both-edges]"
      >
        {rail ? <div className={`${STAGE_COLUMN} shrink-0 pt-6 lg:pt-7`}>{rail}</div> : null}
        <SideSlot.Provider value={slot}>{children}</SideSlot.Provider>
      </Column>
    </div>
    </StageLight.Provider>
  );
}

/** The step's own card on the light, in place of the one the stage was given. */
export function StageSide({ children }: { children: ReactNode }) {
  const slot = useContext(SideSlot);
  return slot ? createPortal(children, slot) : null;
}

/**
 * The foot of a step: the way back, the one filled button, and what else can be done. It stays in
 * the thumb's reach while the step scrolls under it, except in a window with no height to spare.
 */
export function StageBar({ onBack, primary, children }: { onBack?: () => void; primary?: ReactNode; children?: ReactNode }) {
  return (
    <div data-stage-bar="" className="sticky bottom-0 z-sticky shrink-0 border-line bg-surface max-lg:border-t [@media(max-height:500px)]:static">
      <div className={STAGE_COLUMN}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-line pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:border-t lg:py-5">
          {onBack || primary ? (
            <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Back"
                  className="press grid size-12 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                >
                  <ArrowLeft aria-hidden className="size-5" />
                </button>
              ) : null}
              {primary ? (
                // The reason a button waits comes after it, on a line of its own.
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 max-sm:grow">{primary}</div>
              ) : null}
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}

/** A new step is read from its top, wherever the one before it was left. */
export function toStageTop(from: HTMLElement | null) {
  for (let box = from?.closest<HTMLElement>("[data-stage-scroll]"); box; box = box.parentElement?.closest("[data-stage-scroll]")) {
    box.scrollTop = 0;
  }
}
