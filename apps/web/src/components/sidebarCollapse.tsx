"use client";

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ChevronDown, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";

import { BrandIcon } from "@/components/brand";

/**
 * The desktop sidebar collapse — its state, its geometry, and its ANIMATION — for BOTH
 * shells (`app/admin/layout.tsx` and `app/c/[slug]/layout.tsx`).
 *
 * The two shells had the collapse written out twice, byte for byte, and it was
 * instantaneous in both: `className={isCollapsed ? "w-[255px] lg:w-[72px]" : "w-[255px]"}`
 * and nothing else. The founder asked for it to open and close smoothly. This file is
 * that, written once — `NavDrawer` owns the panel ELEMENT and its mobile behaviour, this
 * owns what the panel does when a desktop reader collapses it.
 *
 * ## The trap: a transition on `width` alone makes it WORSE
 *
 * Every label in both shells was conditionally UNMOUNTED (`{!isCollapsed && <span>…}`).
 * Add a width transition to that and the labels vanish in one frame and THEN the panel
 * slides — a pop followed by a slide, which reads as a rendering fault rather than as an
 * animation. So the labels stop being unmounted: `SidebarLabel` keeps them in the DOM
 * always, lets the flex layout squeeze them to zero as the panel narrows, and fades them
 * while it happens. Width, clip and fade are one gesture because they are one transition
 * driven by one property change.
 *
 * That also FIXES an accessibility defect rather than only a visual one. Unmounting took
 * every nav label, every group heading and the identity block out of the accessibility
 * tree when the rail was collapsed — a screen-reader user who collapsed the sidebar lost
 * the names of all 21 destinations. The admin shell's brand text already knew this and
 * used `sr-only` instead, with a comment saying why (`app/admin/layout.tsx`). Same
 * principle, one step further: opacity-0 and clipped-to-zero content stays in the
 * accessibility tree, so the labels are readable by a screen reader in both states.
 *
 * ## Why `width` and not the grid-template-columns trick
 *
 * `grid-template-columns: 1fr -> 0fr` exists to animate to a CONTENT-DERIVED size, which
 * `width` cannot do. Both of this panel's sizes are FIXED numbers, so plain `width` is the
 * correct tool and the grid trick would only add a wrapper element and an indirection.
 * (It IS used, once, where the size genuinely is content-derived: `SidebarGroupBody` below.)
 *
 * ## What was taken from the sidebar-performance literature, and what was left
 *
 * TAKEN: keep the work per frame small and bounded, and never animate a property on a
 * subtree that does not need it. The icons here do NOT move at all (see the geometry
 * note), the nav rows do not change padding, and only two properties animate anywhere in
 * the panel — the panel's own `width` and the labels' `opacity`.
 *
 * LEFT: "never animate width, animate `transform` instead" (the standard advice, and the
 * reason it is standard is real — width is a layout property and costs a layout pass per
 * frame). It does not apply here, and saying why is the point: this sidebar is a PUSH
 * layout — it is a flex sibling of `<main>`, so the main column must reflow as the panel
 * changes size. A `transform` on the panel would move the panel without moving anything
 * else, which is a different design (an overlay rail floating over the content), not a
 * cheaper version of this one. The layout pass is the feature. What is avoided instead is
 * layout work that buys nothing: no padding, margin, gap or font-size animates anywhere
 * in this file.
 *
 * Sources read for the timing below (September 2026): the round-up at
 * https://www.equal.design/blog/5-rules-for-motion-in-ui-transitions and
 * https://www.appypie.com/blog/mobile-app-animation-guide — UI transitions stay under
 * 300ms, 200ms is the baseline for a control like this, and ease-IN is wrong for a
 * user-initiated change because it delays the exact moment the person is looking. The
 * two links supplied in the brief (joshuawootonn.com, gitbook.com/blog/new-sidebar) are
 * EGRESS-BLOCKED from this container and were NOT read, so nothing here is attributed to
 * them.
 *
 * ## Duration and easing, chosen rather than guessed
 *
 * - **Width: 200ms, `ease-out`.** The panel travels 183px (255 -> 72). At 200ms that is
 *   ~915px/s, which reads as a deliberate movement rather than a jump; below ~100ms the
 *   eye registers a jump with no motion at all, and above ~300ms a control this large
 *   starts to feel like it is waiting on something. `ease-out` (Tailwind's
 *   `cubic-bezier(0,0,0.2,1)`, not the weaker CSS keyword of the same name) starts at
 *   full speed and settles, so the panel is visibly moving in the first frame after the
 *   click.
 * - **Labels: 100ms out with no delay, 150ms in after a 100ms delay.** Asymmetric on
 *   purpose. Collapsing, the text must be gone before the rail is narrow enough to clip
 *   it mid-word, so it leaves first. Expanding, text fading in while the panel is still
 *   moving looks like two things happening; waiting for the width to be most of the way
 *   there makes it one gesture that finishes with the words arriving.
 *
 * ## `prefers-reduced-motion` is a hard gate, not a softening
 *
 * Every transition here is behind Tailwind's `motion-safe:` variant, which compiles to
 * `@media (prefers-reduced-motion: no-preference)`. A reader who asked for less motion
 * gets `transition-property: none` — the collapse is instantaneous and the final state is
 * identical. This is done in CSS rather than by reading `matchMedia` in JS so there is no
 * state to hydrate, nothing to get wrong on the first paint, and the preference is honoured
 * even if the answer changes while the console is open.
 *
 * ## The geometry: why 72px, and why nothing moves sideways
 *
 * The collapsed rail is 72px and the numbers below are DERIVED from it rather than
 * eyeballed — each leading glyph is placed so that its centre sits at 36px, the rail's
 * centre line, which means it is exactly centred when collapsed AND does not move by a
 * single pixel during the transition. Only the labels' width changes.
 *
 *   nav padding 12 + row padding 16 + half a 16px icon    = 36   (nav rows)
 *   brand padding 18 + half a 36px mark                   = 36   (brand, in the top bar)
 *   footer padding 12 + identity row padding 6 + half 36  = 36   (avatar / shield)
 *   footer padding 12 + half the 48 left, centred        = 36   (sign out, under the avatar)
 *
 * A consequence worth having: expanded, every label in the panel starts at x=56 and the
 * two 36px glyphs' labels start at x=66, so the sidebar is properly aligned in the state
 * it spends most of its life in too.
 *
 * The 12px flex gap between a zero-width label and its icon still occupies space when the
 * rail is narrow, which is why every row here is `overflow-hidden`: the leftover gap and
 * any trailing badge are clipped away rather than pushing the icon off centre.
 */

/**
 * The panel's own classes — width in both states, plus the width transition.
 *
 * 255px at the usual text size, in `rem` so that the names still fit when the browser's text is set
 * larger, and never the whole width of a phone.
 *
 * That width is UNPREFIXED in both arms and the rail width is `lg:`-only, which is a
 * correctness requirement rather than a style: `isCollapsed` is a desktop control (its
 * button is `lg:flex`) but it is component state that SURVIVES A RESIZE, so a bare
 * `lg:w-[4.5rem]` left the mobile overlay drawer with no width of its own and it
 * shrink-wrapped its content instead of being a 255px drawer. Both shells had that bug;
 * `tests/responsive.test.ts` pins it, and pins it here now that there is one expression
 * instead of two.
 *
 * The transition is `lg:`-gated for the same reason: below `lg` this element's width never
 * changes, and `NavDrawer` owns a `transition-transform` on it for the drawer slide. At
 * `lg` and up the panel is `lg:static lg:translate-x-0` — the transform is constant there
 * — so replacing the transition property with `width` at that breakpoint costs nothing and
 * keeps ONE transition declaration in play at any given width.
 */
export function sidebarPanelClass(isCollapsed: boolean): string {
  return [
    "w-[min(15.9375rem,85vw)]",
    "lg:motion-safe:transition-[width]",
    "lg:motion-safe:duration-200",
    "lg:motion-safe:ease-out",
    isCollapsed ? "lg:w-[4.5rem]" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The fade half of the gesture, for anything that leaves the screen with the labels — a
 * label, a count badge, a lock glyph.
 *
 * `lg:`-only throughout: below `lg` the panel is the 255px drawer and everything in it is
 * fully visible whatever `isCollapsed` happens to be holding.
 */
export function sidebarFadeClass(isCollapsed: boolean): string {
  return isCollapsed
    ? "lg:motion-safe:transition-opacity lg:opacity-0 lg:motion-safe:delay-0 lg:motion-safe:duration-100"
    : "lg:motion-safe:transition-opacity lg:opacity-100 lg:motion-safe:delay-100 lg:motion-safe:duration-150";
}

/**
 * A label that collapses with the panel instead of being unmounted by it.
 *
 * `flex-1 min-w-0` is what makes the single width transition do all the work: the label is
 * the only flexible thing in the row, so it absorbs the whole 183px the panel loses and
 * clips itself to nothing, while the icon beside it (`shrink-0`) never moves.
 */
export function SidebarLabel({
  isCollapsed,
  children,
}: {
  isCollapsed: boolean;
  children: ReactNode;
}) {
  return (
    <span className={`min-w-0 flex-1 truncate text-left ${sidebarFadeClass(isCollapsed)}`}>
      {children}
    </span>
  );
}

/**
 * Geometry for one nav row, shared by every entry in both shells.
 *
 * `overflow-hidden` is load-bearing rather than defensive: see the gap note in the header.
 * `touch:min-h-11` keeps these at the 44px finger target — they are the console's
 * most-tapped controls. With a mouse they are 32px, so the whole list of destinations fits a
 * laptop screen without scrolling; a longer list tightens them with `--row-y`.
 */
export const SIDEBAR_ROW_CLASS =
  "mb-px flex items-center gap-3.5 overflow-hidden rounded-lg px-4 py-(--row-y,0.375rem) text-[0.875rem] leading-5 [:root:has([data-look=whyb])_&]:text-body touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand";

/** An icon button at the end of the identity strip: switch business, sign out. */
export const SIDEBAR_STRIP_BUTTON_CLASS =
  "press flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted motion-safe:transition-colors hover:bg-ink/[0.04] hover:text-ink aria-disabled:cursor-progress focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:h-11 touch:w-11 dark:hover:bg-white/5";

/**
 * The footer that holds the identity strip.
 *
 * `px-3` matches the `<nav>` above it, so every hover pill in the panel — nav row,
 * identity row, sign-out — starts at the same x. It used to be `p-4`, which put the
 * footer's rows 4px in from the nav's.
 */
export const SIDEBAR_FOOTER_CLASS = "border-t border-line px-3 py-2";

/**
 * The identity row inside that footer. `p-1.5` inside the footer's `px-3` puts its 36px
 * glyph's centre on 36px — the rail's centre line, the same one the brand mark and every
 * nav icon sit on.
 */
export const SIDEBAR_IDENTITY_ROW_CLASS =
  "flex items-center gap-3 overflow-hidden rounded-lg p-1.5";

/**
 * The scrolling nav column, shared by both shells.
 *
 * HOISTED rather than typed twice (6 Sep 2026). The client layout and the admin layout
 * each carried this exact class string, so tightening the top padding in one and not the
 * other would have left the two shells subtly different — the drift CLAUDE.md's "one way
 * per problem" rule exists to stop, and the reason the brand and toggle spacing already
 * live in this file.
 *
 * `pt-1` in the drawer, where the brand block's own `pb-3` is directly above it; `lg:pt-4` beside
 * the page, where the first entry sits under the top bar.
 */
export const sidebarNavClass = "custom-scrollbar relative flex-1 overflow-y-auto overscroll-contain px-3 pt-1 pb-4 lg:pt-4";

/**
 * The mark and the two lines beside it, in the top bar and at the top of the phone drawer.
 *
 * The title shrinks to fit rather than truncating: the block is a fixed 255px, so beside the mark
 * and the button the words have ~130px, and "WHYB Voice admin" at 17px bold needs ~148px. The size
 * is the label's width (`cqi`) shared out over the title's characters at the face's average advance
 * (~0.55em per character in bold, plus a little room for a fallback face), capped at 17px.
 */
function BrandWords({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <span className="min-w-0 flex-1 text-left">
      <span className="@container block">
        <span
          className="block whitespace-nowrap text-[length:min(17px,calc(100cqi/var(--title-ems)))] font-bold leading-none tracking-tight text-ink"
          style={{ "--title-ems": (title.length * 0.57).toFixed(2) } as CSSProperties}
        >
          {title}
        </span>
      </span>
      <span className="block text-[0.6875rem] text-ink-muted [:root:has([data-look=whyb])_&]:text-meta">{subtitle}</span>
    </span>
  );
}

/**
 * The product's name at the left of both top bars, over the sidebar.
 *
 * In the bar rather than in the panel (founder, 19 Dec 2026), so it stays in view and in place
 * whatever the panel does. Its width is the open panel's, and `px-[18px]` puts the mark's centre on
 * the rail's 36px line.
 *
 * Below `lg` the panel is a drawer with its own copy (`SidebarBrand`): there only the mark shows,
 * and not on a phone, whose bar has no room for it.
 */
export function HeaderBrand({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <>
      <span className="hidden shrink-0 pl-4 sm:flex lg:hidden">
        <BrandIcon size={32} />
      </span>
      <div data-header-brand className="hidden w-[15.9375rem] shrink-0 items-center gap-3 px-[1.125rem] lg:flex">
        <BrandIcon size={36} />
        <BrandWords title={title} subtitle={subtitle} />
      </div>
    </>
  );
}

/**
 * The last line of the footer: the version, and the button that closes and opens the panel.
 *
 * Here rather than above the menu, where it needs a row of its own (the open panel's version line
 * is already there, half empty) and would push every destination down when the panel closes. One
 * button in both states; `aria-expanded` says which way it is. `lg` only: below it the panel is a
 * drawer, which closes.
 */
export function SidebarCollapseRow({
  isCollapsed,
  onToggle,
  children,
}: {
  isCollapsed: boolean;
  onToggle: () => void;
  /** The version, dropped on the collapsed rail. */
  children: ReactNode;
}) {
  const label = isCollapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <div className={`mt-1 flex items-center justify-between gap-2 pl-2 ${isCollapsed ? "lg:justify-center lg:pl-0" : ""}`}>
      {isCollapsed ? null : children}
      <button
        type="button"
        data-sidebar-collapse-toggle
        onClick={onToggle}
        aria-expanded={!isCollapsed}
        aria-label={label}
        title={label}
        className={`${SIDEBAR_STRIP_BUTTON_CLASS} max-lg:hidden`}
      >
        {isCollapsed ? <PanelLeftOpen aria-hidden className="h-4 w-4" /> : <PanelLeftClose aria-hidden className="h-4 w-4" />}
      </button>
    </div>
  );
}

/** The top of the phone drawer: the name, since the drawer covers the bar, and its close button. */
export function SidebarBrand({
  onClose,
  title,
  subtitle,
}: {
  onClose: () => void;
  title: string;
  subtitle: string;
}) {
  return (
    <div data-sidebar-brand className="flex items-center gap-3 overflow-hidden px-[18px] pt-5 pb-3 lg:hidden">
      <BrandIcon size={36} />
      <BrandWords title={title} subtitle={subtitle} />
      <button
        type="button"
        onClick={onClose}
        aria-label="Close navigation"
        className="flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-faint hover:bg-black/5 touch:-mr-2.5 touch:h-11 touch:w-11 dark:hover:bg-white/5"
      >
        <X className="h-5 w-5" />
      </button>
    </div>
  );
}

/**
 * Brings the current page's row to the middle of the menu when a deep link or the palette lands on
 * one that is out of sight. Moves the list's own `scrollTop` rather than calling `scrollIntoView`,
 * which would also scroll the page sideways to reach a drawer that is closed.
 *
 * Asked again whenever the list or what it holds changes height: a group that had to open for the
 * page, entries that wait for a read, a strip arriving over the bar. That ends when the reader
 * touches the list, which is then theirs to place.
 *
 * `nav` is the scrolling `<nav>`; its one child holds the groups, so their height can be watched.
 */
export function useCurrentRowInView(nav: RefObject<HTMLElement | null>, href: string | undefined): void {
  useEffect(() => {
    const list = nav.current;
    if (!list) return;
    const show = () => {
      const row = list.querySelector('[aria-current="page"]');
      if (!row) return;
      const box = list.getBoundingClientRect();
      const at = row.getBoundingClientRect();
      if (at.top >= box.top && at.bottom <= box.bottom - 8) return;
      list.scrollTop += (at.top + at.bottom) / 2 - (box.top + box.bottom) / 2;
    };
    show();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(show);
    sizes.observe(list);
    if (list.firstElementChild) sizes.observe(list.firstElementChild);
    const stop = () => sizes.disconnect();
    const touches = ["pointerdown", "wheel", "keydown"] as const;
    touches.forEach((name) => list.addEventListener(name, stop, { passive: true, once: true }));
    return () => {
      stop();
      touches.forEach((name) => list.removeEventListener(name, stop));
    };
  }, [nav, href]);
}

/** Why the group of the page on screen cannot be closed (`toggle.held`). */
export const HELD_OPEN = "Open while you are on one of its pages";

/**
 * A nav group's heading, and the rule that replaces it on the rail.
 *
 * Both shells swapped the `<h3>` for a hairline divider when collapsed, which changed the
 * group's height by 12px — 6 groups' worth of vertical jump, in the same frame the panel
 * started sliding. The two now cross-fade inside a slot of FIXED height, so nothing above
 * or below moves at all, and the heading stays in the accessibility tree in both states
 * rather than being deleted from it.
 */
export function SidebarGroupHeading({
  isCollapsed,
  children,
  toggle,
}: {
  isCollapsed: boolean;
  children: ReactNode;
  /**
   * Makes the heading the button that opens and closes its group. Not offered on the
   * collapsed rail, where the heading is a hairline and every group's icons stay shown.
   *
   * `held`: the group cannot be closed just now, and why. The arrow stays, switched off, so one
   * heading does not differ from the others for no reason a person can see.
   */
  toggle?: { open: boolean; onToggle: () => void; controls: string; held?: string };
}) {
  const label = `absolute inset-0 truncate px-4 text-[0.75rem] text-ink-faint leading-7 [:root:has([data-look=whyb])_&]:text-meta ${sidebarFadeClass(
    isCollapsed,
  )}`;
  return (
    // One height for every group, folding or not and on the closed rail too, or the entries under it
    // would move as the page changes.
    <div className={`relative mb-1 h-7 ${toggle && !isCollapsed ? "touch:h-11" : ""}`}>
      {/* Sentence case, quiet weight: a group label orients, it does not shout. A label,
          not a heading: the sidebar comes before the page's h1, and the group it names
          carries it as its accessible name (`role="group"` at the call site). */}
      {toggle && !isCollapsed ? (
        <button
          type="button"
          onClick={toggle.held ? undefined : toggle.onToggle}
          aria-disabled={toggle.held ? true : undefined}
          title={toggle.held}
          aria-expanded={toggle.open}
          aria-controls={toggle.controls}
          className={`${label} flex items-center justify-between gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${toggle.held ? "cursor-default" : "hover:text-ink-muted"}`}
        >
          <span className="truncate">{children}</span>
          <ChevronDown
            aria-hidden
            className={`h-3.5 w-3.5 shrink-0 motion-safe:transition-transform motion-safe:duration-200 ${
              toggle.open ? "" : "-rotate-90"
            } ${toggle.held ? "opacity-40" : ""}`}
          />
        </button>
      ) : (
        <p className={label}>{children}</p>
      )}
      {/* Decorative: it says the same thing the heading above it says, for a reader who
          can see the rail but not read 11px of text on it. */}
      {/* `pointer-events-none`: it sits over the heading, which is a button when the group
          folds, and a transparent layer would otherwise take that button's clicks. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-x-2 top-1/2 h-px bg-line opacity-0 ${sidebarFadeClass(
          !isCollapsed,
        )}`}
      />
    </div>
  );
}

/**
 * A nav group's entries, closing VERTICALLY when its heading is pressed — a
 * grid row from `1fr` to `0fr`, because `height` cannot animate to or from `auto` and a group is as
 * tall as its entries.
 *
 * `inert` while closed, not `hidden`: `hidden` would end the transition on its first frame,
 * and `inert` still takes the clipped links out of the tab order and the accessibility tree.
 */
export function SidebarGroupBody({ id, open, children }: { id?: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={`grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out ${
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
      }`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * The collapse state itself.
 *
 * Deliberately NOT persisted. Reading a stored value on mount would either need a
 * `useEffect` (so the panel visibly collapses one frame after the page paints — the exact
 * "appearing twice" glitch `components/marketing/motion.tsx` documents) or a synchronous
 * `localStorage` read during render, which is a hydration mismatch. Neither is worth it
 * for a preference that costs one click to restate, and no one has asked for it.
 */
export function useSidebarCollapse(): { isCollapsed: boolean; toggle: () => void } {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const toggle = useCallback(() => setIsCollapsed((was) => !was), []);
  return { isCollapsed, toggle };
}
