import { AppHostLink } from "@/components/marketing/appHostLink";
import Link from "next/link";

import { ArrowRight } from "lucide-react";

import {
  CTA_LABEL,
  CTA_PRIMARY,
  CTA_SECONDARY,
  NUDGE_ARROW,
  SHELL,
} from "@/components/marketing/pageShell";

import { HeroCall } from "./mockups/heroCall";
import { HeroProduct } from "./mockups/heroProduct";

/**
 * The hero: what it does in five words, one sentence, one door, and then the product.
 *
 * The visitor is a shop or clinic owner on a phone, so the first screen has to SHOW a call
 * being answered, not describe it. A list of claims and a sentence naming trades stood here
 * before; they pushed the product below the fold, and the sections below say both.
 *
 * - **Phone:** the words stand at the left gutter and `HeroCall` starts on the first screen,
 *   edge to edge. The headline's two lines are authored: "calls in Telugu" is about 7.6em
 *   wide, so 11.2vw keeps it inside the 20px gutters from 320px.
 * - **From `sm`:** centred, with `HeroProduct` at full width underneath. Beside the words it
 *   got half the row, and its rows were a texture.
 *
 * The words carry no entrance: they are the first thing a slow phone paints, and an entrance
 * starts them invisible. The call is what moves (`mk-sim-step` in `globals.css`).
 */
export function Hero() {
  return (
    <section className="relative isolate overflow-hidden">
      {/*
        Decorative ground: the masked line grid, the marketing site's one texture. A SIBLING of the
        content at `z-below`, never an ancestor of it: a background image on an ancestor of
        text is what makes a contrast check unresolvable. `isolate` on the section is what
        keeps `z-below` inside it rather than behind the page's own background. Not on a phone,
        where the words fill the width and the lines would run between their letters.
      */}
      <div aria-hidden className="pointer-events-none absolute inset-0 z-below max-sm:hidden">
        <div className="mk-grid-lines absolute inset-0" />
      </div>

      <div className={`${SHELL} relative pt-7 pb-8 sm:pt-16 sm:pb-24 lg:pt-20`}>
        <div className="mx-auto flex max-w-5xl flex-col sm:items-center sm:text-center">
          <h1 className="text-[length:clamp(2.125rem,11.2vw,3.25rem)] leading-none font-semibold tracking-tight text-ink sm:text-6xl sm:leading-[1.02] lg:text-[5rem]">
            AI answers your <br />
            calls in Telugu
          </h1>
          <p className="mt-4 max-w-2xl text-lg leading-snug text-pretty text-ink sm:mt-6 sm:text-balance sm:text-2xl sm:leading-snug">
            Hindi and English too. It calls your new enquiries, and saves every lead.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3 sm:mt-9 sm:justify-center">
            <AppHostLink
              href="/signup"
              data-hero-door=""
              className={`${CTA_PRIMARY} max-sm:w-full max-sm:justify-center`}
            >
              {CTA_LABEL}
              <ArrowRight aria-hidden className={NUDGE_ARROW} />
            </AppHostLink>
            {/* On a phone the call right under the button is how it works. */}
            <Link href="#how" className={`${CTA_SECONDARY} max-sm:hidden`}>
              See how it works
            </Link>
          </div>
        </div>

        <div className="relative mx-auto mt-16 max-w-7xl max-sm:hidden">
          <HeroProduct />
        </div>
      </div>

      <HeroCall className="sm:hidden" />
    </section>
  );
}
