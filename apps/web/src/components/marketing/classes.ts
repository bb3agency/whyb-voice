/**
 * The section scale and the call-to-action classes of the public site: ONE definition each. Apart
 * from `pageShell.tsx`, which holds the header and the footer, because a part of a page that runs in
 * the browser needs a class or two and would bring the whole shell with it.
 */

import { TITLE } from "@/components/marketing/home/frame";

/**
 * The content column, with the two hairlines it stands between: the same column the header,
 * the home page (`home/frame.tsx`) and the footer use, so the lines run the whole page. The
 * width leaves the gutter outside the lines.
 */
export const SHELL =
  "mx-auto w-[calc(100%-1.5rem)] max-w-[73.5rem] border-x border-line px-4 sm:w-[calc(100%-2.5rem)] sm:px-8";

/** A band's vertical rhythm, the same on every public page. It steps down on a phone. */
export const SECTION = "py-12 sm:py-16 lg:py-20 print:py-8";

/** The heading of a section: one size on every page. */
export const SECTION_TITLE = `max-w-xl ${TITLE}`;

/** The sentence or two under a section heading. */
export const SECTION_LEDE = "mt-3 max-w-xl text-base leading-6 text-pretty text-ink-muted";

/** A card on the white ground: the tray's tone, no shadow. */
export const CARD = "rounded-2xl border border-line bg-app p-5 sm:p-6";

/**
 * ONE DOOR, ONE NAME FOR IT.
 *
 * `/signup` used to be reached under four different labels, which is CLAUDE.md's "two ways
 * of doing one thing" defect on a surface where it also costs conversion: a reader cannot
 * tell whether four buttons are four things or one. The label is the founder's decision of
 * 5 Sep 2026 (it displaced the same morning's "See how it works", which survives as the
 * hero's secondary). "Create a workspace" is banned outright — it names a noun a
 * first-time visitor does not have and would not want. Sentence case follows GOV.UK's
 * button guidance, "write button text in sentence case, describing the action it performs"
 * (alphagov/govuk-design-system `main`, `src/components/button/index.md`, read 1 Sep 2026).
 */
export const CTA_LABEL = "Get started";

/**
 * 16px, not the console's 14px: body copy here is 18–20px, and the one thing a page asks for
 * must not be the smallest type in its block. Its border is clear so it stands exactly as
 * tall as `CTA_SECONDARY` beside it.
 */
export const CTA_PRIMARY =
  "group press inline-flex min-h-11 items-center gap-2 rounded-full border border-transparent bg-action px-5 py-2 text-base font-emphasis text-on-action hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app";

export const CTA_SECONDARY =
  "press inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-5 py-2 text-base font-emphasis text-ink hover:border-brand-strong/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app";

/**
 * The arrow inside a call to action or a card link, which nudges toward where the link
 * goes when its `group` is hovered. `transition-transform` alone, so the nudge never
 * inherits the colour timing of the control around it.
 */
export const NUDGE_ARROW =
  "h-4 w-4 shrink-0 transition-transform duration-(--duration-fast) ease-out group-hover:translate-x-0.5";

/**
 * A pill link in an "On this page" row or a list of documents. Its own tap-target floor,
 * because at `text-sm` with `py-2` the pill is 36px — short of the 44px a thumb needs.
 */
export const PILL_LINK =
  "press inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-base text-ink-muted hover:border-ink/40 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app touch:min-h-11";

/**
 * A whole card that is one link. No `press` scale: a card-sized surface shrinking reads as
 * the grid wobbling, so the press is a tint and the hover is a lift in shadow.
 */
export const CARD_LINK =
  "group flex h-full min-w-0 flex-col rounded-2xl border border-line bg-surface p-5 transition-[border-color,background-color] duration-(--duration-base) ease-out hover:border-ink/40 active:bg-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2 focus-visible:ring-offset-app";

/** An inline link in body copy, in one place so eight pages cannot spell it eight ways. */
/** Added to `INLINE_LINK` where the link stands alone, not in a sentence: a thumb tall on a touch screen. */
export const LONE_LINK = "touch:inline-flex touch:min-h-11 touch:items-center";

export const INLINE_LINK =
  "rounded-sm font-semibold text-brand-strong underline underline-offset-2 transition-colors duration-(--duration-fast) ease-out hover:text-brand-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong dark:text-brand-bright dark:hover:text-brand-bright";

/** A grid of cards whose last row would have an empty place: the last card takes it. */
export const FILL_ROW_2 = "sm:[&>*:last-child:nth-child(odd)]:col-span-2";
export const FILL_ROW_3 =
  "sm:max-lg:[&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(3n+2)]:col-span-2 lg:[&>*:last-child:nth-child(3n+1)]:col-span-3";
