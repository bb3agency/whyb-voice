"use client";

/**
 * The small set of primitives every client screen is built from.
 *
 * Deliberately hand-rolled rather than pulled from shadcn/ui for M1: these are five
 * components, and the ones that matter (`ProblemNotice`, `StatusBadge`) encode OUR
 * rules — problem+json has `remediation` and `retryable` fields that a generic alert
 * component would throw away, and the lead status set is a fixed enum (D-21) that
 * should not be stringly-typed at every call site. shadcn lands with the design pass.
 */

import clsx from "clsx";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { stageLabel } from "@/lib/goalStage";
import { lookup } from "@/lib/lookup";
import { FIELD_NOTE } from "@/components/controls";
import { InfoTip } from "@/components/console/infoTip";
import { NOTICE_BAR, PlainNotice, type NoticeTone } from "@/components/notice";
import { initialsOf } from "@/components/small";
import { NOTICE_DOT, STATE_DOT, StatusPill } from "@/components/console/statusPill";

import { MAIN_CONTENT_ID } from "@/lib/mainContent";
import { plainWords } from "@/lib/plainWords";
import { say, sayCount, sayGiven } from "@/lib/words/say";

/**
 * The card every panel on every screen is made of.
 *
 * Restyled to the dashboard design rather than joined by a second card component:
 * `rounded-card` (14px), a 1px `--line` border and a shadow so faint it reads as a
 * lift rather than a drop. Because the twenty-odd screens already built import THIS,
 * they inherit the new language without being touched — which is the whole reason the
 * design tokens went into `globals.css` instead of into the dashboard page.
 *
 * `bodyClassName` exists for the one shape the design needs and a fixed `p-4` cannot
 * give: a table that runs edge to edge under a padded header.
 */
export function Card({
  title,
  action,
  info,
  density = "default",
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  action?: ReactNode;
  /**
   * Help prose behind an ⓘ beside the title (`components/console/infoTip.tsx`). Never a
   * compliance sentence or an error: those stay visible (UX-DOCTRINE §3, §8.7).
   */
  info?: ReactNode;
  /**
   * `compact` is the console's denser panel: a 15px title with no divider under it and
   * 16px of padding — for side columns and dense screens where the default's document-
   * like header is too heavy. Same element and the same `h2` either way.
   */
  density?: "default" | "compact";
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const compact = density === "compact";
  return (
    <section
      data-slot="card"
      className={clsx(
        "rounded-card border border-line bg-surface",
        className,
      )}
    >
      {/* `flex-wrap`: the header is a title beside an action, and on a 320px screen the
          pair does not fit on one line — unwrapped, the action was what got squeezed. */}
      {(title || action) && (
        <header
          data-slot="card-header"
          className={
            compact
              ? "flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-3.5"
              : "flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-6"
          }
        >
          {title && (
            <div className={`min-w-0 ${compact ? "text-[0.9375rem]" : "text-[1.0625rem]"}`}>
              <h2 className="inline font-semibold text-ink">{title}</h2>
              {info && (
                <InfoTip label={title} afterWords>
                  {info}
                </InfoTip>
              )}
            </div>
          )}
          {action}
        </header>
      )}
      {/* 16px of padding on a phone, 24px from `sm` up. At 320px the old flat `p-6` spent
          48px of a 288px content strip — a sixth of the screen — on whitespace, and it is
          what pushed `/admin/tenants/[tenantId]`'s inner grid past the viewport (its
          single column's min-content is 288px and the padded box left it 238px). */}
      {/* A compact card's header supplies the top padding; without one the body needs its
          own, or the first line sits on the border. */}
      <div
        data-slot={bodyClassName === undefined ? "card-body" : undefined}
        className={
          bodyClassName ?? (compact ? (title || action ? "px-4 pb-4" : "p-4") : "p-4 sm:p-6")
        }
      >
        {children}
      </div>
    </section>
  );
}

/**
 * One labelled fact. `dt`/`dd` because that is exactly what these are.
 *
 * The GOV.UK Design System's Summary list makes the same call and states the constraint
 * this component is held to: the summary list "uses the description list (`<dl>`) HTML
 * element, so only use it to present information that has a key and at least one value",
 * and not for tabular data or a plain list
 * (github.com/alphagov/govuk-design-system `src/components/summary-list/index.md`, read
 * 25 Aug 2026). Every caller here pairs one key with one value, so the element is the
 * honest one — and a `<dl>` is what tells a screen reader the pairing exists at all.
 *
 * Hoisted from `agents/panels.tsx` when a second route needed it (UX-DOCTRINE §7).
 */
export function Fact({
  label,
  hint,
  icon,
  children,
}: {
  label: string;
  hint?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-meta text-ink-muted">
        {icon && (
          <span aria-hidden className="shrink-0 text-brand">
            {icon}
          </span>
        )}
        {label}
      </dt>
      {/* `anywhere`: an email or a GSTIN is one unbroken token, and in a two-column grid
          on a phone it would otherwise push past the card. */}
      <dd className="mt-0.5 text-body text-ink [overflow-wrap:anywhere]">{children}</dd>
      {hint && <dd className="mt-0.5 text-xs text-ink-muted">{hint}</dd>}
    </div>
  );
}

/**
 * A switch, and the sentence that says what it moves.
 *
 * ## Why this is one component and not six copies of a class string
 *
 * The identical 400-character `peer-checked:` expression was written out three times in
 * this codebase — the two opening-notice switches, every extraction variable's "Required",
 * and the Actions master switch — and the copies had already diverged: two carried
 * `peer-disabled:opacity-50` and the third did not, so a switch mid-request looked live.
 * "One way per problem, and migrate rather than accumulate" (CLAUDE.md); all three callers
 * moved onto this in the same change.
 *
 * ## Why a native checkbox with `role="switch"` and not a styled `<div>`
 *
 * It is keyboard-operable with no JS, it announces its own state, and it is reachable by
 * the a11y sweep. The painted switch is drawn entirely from the input's own `peer` state,
 * so what is on screen and what is checked cannot disagree. The label WRAPS the input
 * (implicit association) rather than carrying an `id`: two editors of two agents on one
 * screen would collide on any id scheme, and the wrapping label is what keeps the axe
 * sweep green without one.
 *
 * `note` is rendered under the switch and is where a caller says what OFF does not do —
 * the sentence that turns a setting into an honest one rather than a trap.
 */
export function ToggleSwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
  children,
  className,
  describedBy,
  status = "idle",
  held = false,
}: {
  /** A function where the words name the position: it is given the one the switch stands in. */
  label: ReactNode | ((on: boolean) => ReactNode);
  hint?: ReactNode | ((on: boolean) => ReactNode);
  checked: boolean;
  disabled?: boolean;
  /**
   * How its save is going (`useActionFeedback(...).status`). The switch moves as it is pressed and
   * back if the save is refused; its knob turns, then shows a tick, and the word stands beside the
   * label where there is room for it.
   */
  status?: "idle" | "pending" | "success" | "error" | "refused";
  /** Takes no press for a moment, while something beside it saves. Not greyed: it is not switched off. */
  held?: boolean;
  onChange: (next: boolean) => void;
  /** Anything shown under the control — a quoted sentence, a warning about OFF. */
  children?: ReactNode;
  className?: string;
  /** The id of text in `children` that is read with the switch, as its description. */
  describedBy?: string;
}) {
  const [focused, setFocused] = useState(false);
  const off = disabled || held || status === "pending";
  // The position asked for, drawn until the save is answered. Kept after a refusal, so that a second
  // try moves the switch again, and forgotten once the save is over.
  const [asked, setAsked] = useState<boolean | null>(null);
  const saving = status === "pending" || status === "success";
  const on = asked !== null && saving ? asked : checked;
  const was = useRef(status);
  useEffect(() => {
    if (status === "idle" && was.current !== "idle") setAsked(null);
    was.current = status;
  }, [status]);
  // The word takes no room of its own, so nothing moves for it; where it would run past the switch's
  // own row the knob says it alone, and the word is left to a screen reader.
  const row = useRef<HTMLLabelElement>(null);
  const word = useRef<HTMLSpanElement>(null);
  const [cramped, setCramped] = useState(false);
  useLayoutEffect(() => {
    if (!saving) {
      setCramped(false);
      return;
    }
    if (!row.current || !word.current) return;
    setCramped(word.current.getBoundingClientRect().right > row.current.getBoundingClientRect().right + 1);
  }, [saving]);
  return (
    <div className={className}>
      <label
        ref={row}
        className={clsx(
          "relative flex cursor-pointer items-start gap-3 touch:min-h-11 touch:py-2.5 has-[>[data-words]>span>.sr-only:first-child:not([role=status])]:gap-0 touch:has-[>[data-words]>span>.sr-only:first-child:not([role=status])]:-mx-1 touch:has-[>[data-words]>span>.sr-only:first-child:not([role=status])]:px-1",
          // What explains the switch stands at its name, over the foot of the touch target.
          children && "touch:-mb-2.5",
        )}
      >
        <input
          type="checkbox"
          role="switch"
          className="peer sr-only"
          aria-describedby={describedBy}
          checked={on}
          aria-busy={status === "pending" || undefined}
          // Turning `disabled` while it holds focus would drop a keyboard user at the top of
          // the page, so it is greyed for assistive technology only until focus moves on.
          disabled={off && !focused}
          aria-disabled={off || undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          // `disabled` stops a person, not a dispatched click (jsdom delivers one, and so
          // does any script), so the handler refuses too: a greyed switch that still
          // writes is a refusal on screen and a request on the wire.
          onChange={(event) => {
            if (off) return;
            setAsked(event.target.checked);
            onChange(event.target.checked);
          }}
        />
        <span aria-hidden data-switch className={clsx(SWITCH_TRACK, disabled && "opacity-50")}>
          {saving ? (
            <span
              className={clsx(
                "absolute left-0.5 top-0.5 z-raised grid h-3.5 w-3.5 place-items-center text-surface transition-transform [:root[data-look=whyb]_&]:text-ink",
                on && "translate-x-4 text-ink",
              )}
            >
              {status === "pending" ? (
                <LoaderCircle className="h-3 w-3 motion-safe:animate-spin" />
              ) : (
                <Check strokeWidth={3} className="h-2.5 w-2.5" />
              )}
            </span>
          ) : null}
        </span>
        <span data-words className="min-w-0">
          <span className="block text-sm font-emphasis text-ink">
            {typeof label === "function" ? label(on) : label}
            <span
              ref={word}
              role="status"
              className={cramped ? "sr-only" : "absolute ml-2 whitespace-nowrap text-meta leading-[inherit]! font-normal text-ink-muted"}
            >
              {status === "pending" ? say("Saving") : status === "success" ? say("Saved") : null}
            </span>
          </span>
          {hint && <span className="block text-meta text-ink-muted">{typeof hint === "function" ? hint(on) : hint}</span>}
        </span>
      </label>
      {children}
    </div>
  );
}

/**
 * The painted track and knob. A constant rather than inline so the one place it is
 * written is beside the component that owns it — and so a caller that genuinely needs a
 * bare switch (no label block) still gets the same pixels rather than a fourth copy.
 */
const SWITCH_TRACK =
  "relative h-5 w-9 shrink-0 rounded-full border border-line bg-surface transition-colors peer-checked:border-brand peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand peer-focus-visible:ring-offset-2 after:absolute after:left-0.5 after:top-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-ink-faint after:transition-transform peer-checked:after:translate-x-4 peer-checked:after:bg-white";

/**
 * `defaultOpen` as an opener, never a closer. Handed to `<details open>` directly it was
 * controlled: React re-applies a changed value, so a caller passing a condition
 * (`inUse > 0`) shut the panel in the reader's hands when it went false. The attribute is
 * set once, at mount; after that a rise to true opens the panel and nothing closes it.
 */
function useOpenedBy(defaultOpen: boolean) {
  const ref = useRef<HTMLDetailsElement>(null);
  const initial = useRef(defaultOpen).current;
  const was = useRef(defaultOpen);
  useEffect(() => {
    if (defaultOpen && !was.current && ref.current) ref.current.open = true;
    was.current = defaultOpen;
  }, [defaultOpen]);
  // In a drawer the opened part can land under the pinned foot, and the press then seems to do nothing.
  useEffect(() => {
    const details = ref.current;
    const summary = details?.querySelector(":scope > summary");
    if (!details || !summary) return;
    const onPress = () =>
      requestAnimationFrame(() => {
        if (details.open && details.closest("[data-drawer]")) details.scrollIntoView?.({ block: "nearest" });
      });
    summary.addEventListener("click", onPress);
    return () => summary.removeEventListener("click", onPress);
  }, []);
  return { ref, initial };
}

/**
 * A section a reader opens when they want it — the console's ONE disclosure mechanism.
 *
 * ## Why native `<details>` and not a built accordion
 *
 * It is keyboard-operable, it announces its expanded state, it survives a JavaScript
 * failure open-able, and it needs no focus management of our own. The marketing FAQ, the
 * leads column chooser, the admin lifecycle screen and the data-rights screen had each
 * already reached for `<details>` independently; this is that shape hoisted so the fifth
 * caller does not restyle it. (`components/marketing/faq.tsx` argues the same case.)
 *
 * ## When a caller may use it — this is a rule, not a taste
 *
 * The GOV.UK Design System is explicit and this component is held to it: "Do not use the
 * details component to hide information that the majority of your users will need", and
 * its own research records "evidence that some users avoid clicking the link to show more
 * details" (github.com/alphagov/govuk-design-system `src/components/details/index.md`,
 * read 25 Aug 2026). So a disclosure is for the rare and the reference — never for a
 * compliance obligation, never for the screen's primary job, and never for something a
 * first-time owner has to find. UX-DOCTRINE §3 carries the decision test.
 *
 * `summary` is the whole control, so it carries `touch:min-h-11` for SC 2.5.8's target
 * size; `subtitle` lets the closed state say what is inside without the reader opening it,
 * which is the "information scent" that makes a disclosure findable at all.
 *
 * ## `variant="inline"` — the same mechanism at strip size
 *
 * A card-shaped panel is the right container for a section. It is the wrong one for a
 * LIST of one-line facts, each of which has a longer sentence behind it: five bordered
 * cards inside a card is a stack of chrome around ten words apiece, and the doc comment
 * above says outright that a disclosed panel is a peer of a card and never nested in one.
 * `variant="inline"` drops the border, the shadow and the padding and keeps everything
 * that makes this component the console's one disclosure: the native `<details>`, the
 * announced state, the Show/Hide affordance in words, and the touch target.
 *
 * It is a VARIANT rather than a second component because the alternative on offer was a
 * hand-rolled `<details>` beside `WhatCallsCost`, which is the thing UX-DOCTRINE §3
 * forbids ("do not hand-roll a second").
 *
 * Two contract differences, both deliberate:
 *
 * - **`headingLevel`.** The card variant's `h2` is a peer of `Card`'s own `h2`. An inline
 *   disclosure sits INSIDE a card's body, under that `h2`, so it takes `3` there —
 *   otherwise the heading list reads as two peers where one contains the other.
 *   `4` is for a disclosure inside one row of a list that sits under an `h3` (a setting's
 *   technical details on the ops configuration screen).
 * - **`subtitle` is not expected.** §3 requires the closed state to carry the FACT rather
 *   than a tease; in the inline variant the TITLE is the fact ("No GST, and no tax
 *   invoice") and the body is only the elaboration, so a subtitle would
 *   be a third line of text on a strip that exists to remove text.
 *
 * ## `variant="row"` — one row of a stacked list of panels
 *
 * For several disclosed sections stacked as one list (`DISCLOSURE_LIST` is the frame: one
 * border, a rule between rows). The subtitle (the FACT, §3) shows at every width: on a phone it
 * is the only thing the closed row says. There are no words "Show"/"Hide", because the row is
 * visibly one of a list of openable items and the native `summary`
 * announces its state.
 *
 * ## One look for every fold
 *
 * All three, and `FoldPanel`, have the title, the hint beside it (under it where there is no room)
 * and the body on ONE left edge, and the arrow at the right. In the WHYB look the arrow stands
 * without "Show"/"Hide"; a caller's own words ("Change", "Open") stay, because they say more.
 */
export function Disclosure({
  title,
  subtitle,
  status,
  icon,
  defaultOpen = false,
  variant = "card",
  headingLevel = 2,
  children,
  className,
  onToggle,
  name,
  showLabel = say("Show"),
  hideLabel = say("Hide"),
  narrow = false,
  tag,
}: {
  title: string;
  /** Beside the title of a `row`. */
  tag?: ReactNode;
  subtitle?: ReactNode;
  /** It stands in a page's side column: the status goes under the title at every width. */
  narrow?: boolean;
  /**
   * A short state beside the affordance ("Off", "Below ₹500"), shown open or closed and at
   * every width — unlike `subtitle`, which a phone hides while the panel is closed. For a
   * setting whose closed row must still say what it is set to.
   */
  status?: ReactNode;
  icon?: ReactNode;
  defaultOpen?: boolean;
  variant?: "card" | "inline" | "row";
  headingLevel?: 2 | 3 | 4;
  children: ReactNode;
  className?: string;
  /** Told when the reader opens or closes it, for content that should act only while open. */
  onToggle?: (open: boolean) => void;
  /**
   * Disclosures sharing a `name` form an exclusive group: opening one closes the others
   * (the native `<details name>` behaviour, so no script decides it). `Accordion` in
   * `components/arc/accordion.tsx` sets it for a list.
   */
  name?: string;
  showLabel?: string;
  hideLabel?: string;
}) {
  const details = useOpenedBy(defaultOpen);
  const inline = variant === "inline";
  const Heading = headingLevel === 4 ? "h4" : headingLevel === 3 ? "h3" : "h2";
  if (variant === "row") {
    return (
      <details
        ref={details.ref}
        name={name}
        open={details.initial}
        onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
        data-slot="disclosure-row"
        className={clsx("group", className)}
      >
        <summary className={clsx("flex cursor-pointer list-none gap-x-3 gap-y-0.5 rounded-card max-sm:flex-wrap px-4", icon ? "items-center" : "items-baseline", " py-3.5 touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:px-5 [&::-webkit-details-marker]:hidden")}>
          {icon}
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <Heading className="text-[0.9375rem] font-semibold leading-5 text-ink">{title}</Heading>
            {tag}
            {subtitle && <span className={clsx("min-w-0 text-meta text-ink-muted", icon && "basis-full")}>{subtitle}</span>}
          </span>
          {/* Under the title on a phone, where the two on one line left the title a word a line. */}
          {status !== undefined && status !== null && (
            <span className="text-meta tabular-nums text-ink-muted max-sm:order-last max-sm:basis-full sm:max-w-[45%] sm:text-right">{status}</span>
          )}
          <ChevronDown
            aria-hidden
            className={clsx("h-4 w-4 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none [details[open]>summary>&]:rotate-180 [summary:hover>&]:text-ink", icon ? "self-center" : "mt-0.5 self-start")}
          />
        </summary>
        <div className="px-4 pb-4 pt-1 sm:px-5">{children}</div>
      </details>
    );
  }
  return (
    <details
      ref={details.ref}
      name={name}
      open={details.initial}
      onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
      data-slot={inline ? undefined : "disclosure"}
      className={clsx(
        "group",
        inline
          ? "border-b border-line/60 last:border-b-0"
          : "rounded-card border border-line bg-surface",
        className,
      )}
    >
      {/* The title is a REAL `h2` inside the `summary`, which the HTML spec allows and
          which is what GOV.UK's accordion does with its section headings. It costs nothing
          visually and it is the difference between a disclosed panel a screen-reader user
          can jump to from the heading list and one they can only find by tabbing. WCAG 2.2
          1.3.1 / 2.4.6 — the level is fixed at 2 for `Disclosure`'s reason above `Card`:
          a disclosed panel is a peer of a card, never nested inside one. */}
      <summary
        className={clsx(
          "flex cursor-pointer list-none items-center gap-3 touch:min-h-11 [&::-webkit-details-marker]:hidden",
          inline ? "py-2" : "px-4 py-4 sm:px-6",
        )}
      >
        {icon && (
          <span
            aria-hidden
            className={clsx(
              "flex shrink-0 items-center justify-center",
              inline
                ? "text-brand"
                : "h-8 w-8 rounded-full bg-brand-soft text-brand-strong",
            )}
          >
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <Heading
            className={clsx(
              "text-ink",
              inline ? "text-body font-emphasis" : "text-[0.9375rem] font-semibold",
            )}
          >
            {title}
          </Heading>
          {/* On a phone a closed panel is its title alone: the subtitle wrapped to three
              lines there and turned a stack of collapsed panels back into a wall of text. */}
          {subtitle && (
            <span className="block text-xs text-ink-muted max-sm:hidden max-sm:[details[open]>summary_&]:block">{subtitle}</span>
          )}
          {/* The status goes UNDER the title on a phone and beside it from `sm`: at 375px a
              title, a status and the affordance on one line squeezed the title to a word a
              line. Only one of the two is displayed, so a screen reader hears it once. */}
          {status !== undefined && status !== null && (
            <span className={clsx("block text-meta tabular-nums text-ink-muted", narrow ? "mt-1.5" : "sm:hidden")}>
              {status}
            </span>
          )}
        </span>
        {status !== undefined && status !== null && !narrow && (
          <span className="shrink-0 text-meta tabular-nums text-ink-muted max-sm:hidden">{status}</span>
        )}
        {/* The affordance, in words as well as a chevron: an icon alone is what GOV.UK's
            research says people fail to notice. Its OWN details' open state swaps the pair:
            `group-open:` matches any open ancestor, so a disclosure nested in an open one
            read "Hide" while closed. Muted ink,
            not brand green: green is the console's colour for the one action on a screen,
            and a stack of closed panels each wearing it read as a column of calls to act. */}
        <span
          data-fold-words={showLabel === "Show" ? "usual" : undefined}
          className="shrink-0 text-meta font-emphasis text-ink-muted [summary:hover_&]:text-ink"
        >
          <span className="[details[open]>summary_&]:hidden">{showLabel}</span>
          <span className="hidden [details[open]>summary_&]:inline">{hideLabel}</span>
        </span>
        <ChevronDown
          aria-hidden
          className="h-4 w-4 shrink-0 text-ink-faint transition-transform [details[open]>summary>&]:rotate-180"
        />
      </summary>
      <div
        className={clsx(
          inline
            ? "pb-3 text-body text-ink-muted"
            : "border-t border-line p-4 sm:p-6",
        )}
      >
        {children}
      </div>
    </details>
  );
}

/** The frame for a stack of `Disclosure variant="row"`: one border and a rule between rows. */
export const DISCLOSURE_LIST = "divide-y divide-line rounded-card border border-line bg-surface";

/**
 * One number, and what it is a number OF.
 *
 * `icon` is optional so the plain tiles on the older screens are unchanged; the
 * dashboard passes one and gets the medallion from the design.
 *
 * THERE IS NO `delta` PROP, and its absence is deliberate. The design shows a
 * "+18.4% vs Apr 28 – May 4" line under every figure, and the API cannot answer it:
 * nothing serves a previous-period comparison. A trend arrow is the most trusted
 * pixel on a dashboard — it is what an owner acts on — so a hardcoded one is worse
 * than none at all. `hint` carries what we can actually say, and the prop arrives
 * when the endpoint does.
 */
/** A StatTile medallion per status: the tone's soft ground under its text-token glyph. */
const STAT_MEDALLION: Record<NoticeTone, string> = {
  ok: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  warn: "bg-warn-soft text-warn",
  stop: "bg-danger-soft text-danger",
  neutral: "bg-surface-muted text-ink-muted",
};

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = "soft",
  status,
}: {
  label: string;
  value: string | number | null | undefined;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: "soft" | "strong";
  /**
   * What the figure means for the reader, when it means something: the medallion takes the
   * tone's colour, and the caller's `hint` says the same thing in words (WCAG 1.4.1).
   * Without it the medallion stays brand, so a row of neutral figures is not a rainbow.
   */
  status?: NoticeTone;
}) {
  return (
    <div className="@container flex items-start gap-3 rounded-card border border-line bg-surface p-4 sm:gap-4 sm:p-5">
      {icon && (
        <div
          data-tone={status}
          className={clsx(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
            status
              ? STAT_MEDALLION[status]
              : tone === "strong"
                ? "bg-brand-strong text-white"
                : "bg-brand-soft text-brand-strong",
          )}
        >
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <p className="text-meta text-ink-muted">{label}</p>
        {/* `tabular-nums` so a polling number does not make the card twitch as digits
            change width (D-24: this screen refetches on an interval). Never truncated and
            never broken inside a figure — "₹9,19,87,65,4" over "3,210" reads as two numbers —
            so a long figure steps down a size and wraps only between words. */}
        <p
          className={clsx(
            "mt-1 font-bold tracking-tight tabular-nums text-ink [overflow-wrap:normal]",
            String(value ?? "").length > 12 ? "text-base @[13rem]:text-xl" : "text-xl @[13rem]:text-2xl",
          )}
        >
          {value ?? "—"}
        </p>
        {hint && <div className={`mt-1 ${FIELD_NOTE} text-ink-muted`}>{hint}</div>}
      </div>
    </div>
  );
}

/**
 * A person's initials in a circle.
 *
 * Replaces the design's `api.dicebear.com` avatars. Three reasons, in the order they
 * would have hurt: it ships a request PER AVATAR to a third party carrying the user's
 * name in the query string, which is exactly the sort of quiet leak SEC-COMP §4 is
 * about; it puts the console's first paint behind a network the client's office may
 * not reach; and it renders nothing if that host is down. Initials need no network.
 */
export function Avatar({
  name,
  className,
}: {
  name: string | null | undefined;
  className?: string;
}) {
  const initials = initialsOf(name ?? "");
  return (
    <span
      aria-hidden
      className={clsx(
        "flex shrink-0 items-center justify-center rounded-full bg-brand-soft [:where(&)]:text-[0.75rem] max-[18rem]:text-[0.625rem]! font-bold text-brand-strong",
        className ?? "h-9 w-9",
      )}
    >
      {initials || "?"}
    </span>
  );
}

// Lead and call states on the four tones (D-771). Colour only where the owner acts: a hot
// lead or a missed connection is warn, a done or won thing is ok, a failure is stop, and
// everything still moving or closed is neutral.
const LEAD_STATUS_TONES: Record<string, NoticeTone> = {
  new: "neutral",
  contacted: "neutral",
  interested: "ok",
  hot: "warn",
  won: "ok",
  lost: "neutral",
};

/**
 * One dot per lead stage, so a column of stages reads at a glance (founder, Nov 2026: colour
 * that helps). The colours are the call log's outcome dots where the meaning is the same
 * (`calls/callColumns.OUTCOME_DOT`): hot is the green of "Goal reached", interested the
 * blue of an interested caller, lost the orange of "said no". A new lead nobody has worked
 * is a hollow ring, and a won one the success green. The word still carries the stage.
 */
export const LEAD_STAGE_DOT: Record<string, string> = {
  new: STATE_DOT.draft,
  contacted: "bg-ink-faint",
  interested: "bg-series-2",
  hot: NOTICE_DOT.ok,
  won: STATE_DOT.done,
  lost: "bg-series-3",
};

/** A lead's stage as its dot alone, for a control that already says the stage in words. */
export function StageDot({ stage }: { stage: string }) {
  return (
    <span
      aria-hidden
      data-stage={stage}
      className={clsx("size-1.5 shrink-0 rounded-full", lookup(LEAD_STAGE_DOT, stage) ?? NOTICE_DOT.neutral)}
    />
  );
}

const CALL_STATUS_TONES: Record<string, NoticeTone> = {
  completed: "ok",
  in_progress: "neutral",
  queued: "neutral",
  ringing: "neutral",
  no_answer: "warn",
  busy: "warn",
  voicemail: "warn",
  failed: "stop",
};

/**
 * The most-reached of the wire lookups: every leads table and every calls table.
 *
 * `LeadOut.status` is a generated union and `CallSummaryOut.status` is a bare `string`,
 * and the difference does not matter here — both are runtime strings the server chooses,
 * and a union is a claim this build makes, not one the server is bound by. `lookup`
 * rather than `styles[value]`, because a status naming an `Object.prototype` member
 * resolved to the `Object` FUNCTION, which `??` does not treat as missing: `clsx`
 * stringified it and the badge rendered `function Object() { [native code] }` as its
 * class list. Fails VISIBLE: the neutral tone, and `value` is still printed, because a
 * status we have no colour for is exactly the one worth reading.
 */
export function StatusBadge({
  value,
  kind = "lead",
  label,
}: {
  value: string;
  kind?: "lead" | "call";
  /** The stage by the business's own name (`useStageLabel`); the platform's name without. */
  label?: string;
}) {
  const tones = kind === "lead" ? LEAD_STATUS_TONES : CALL_STATUS_TONES;
  return (
    <StatusPill tone={lookup(tones, value) ?? "neutral"} dot={kind === "lead" ? lookup(LEAD_STAGE_DOT, value) : undefined}>
      {kind === "lead" ? (label ?? stageLabel(value)) : plainWords(value)}
    </StatusPill>
  );
}

/**
 * A technical or legal term kept verbatim and explained in place.
 *
 * Plain-language guidance (GOV.UK) allows an unavoidable technical term when it is
 * glossed where it is used — this is that mechanism, and the ONLY sanctioned way to put a
 * compliance term (DLT, PE, TM, DND, DPDP, the 140/160 number series) on screen.
 *
 * Prefer `<Term id="dlt" />` (`@/lib/glossary`) to writing the words here: the map is what
 * keeps one term from being explained two ways on two screens. This component is the
 * mechanism; the glossary is the vocabulary.
 *
 * ## Why the gloss is a styled box, not the native `title`
 *
 * The term shows its meaning in a small box on HOVER, on keyboard FOCUS, and on TAP — the
 * three input modes a `title` tooltip fails: `title` is mouse-only, delayed, unstyled, and
 * shows nothing on a touch screen. The `<abbr>` is `tabIndex={0}` so a keyboard user reaches
 * it and a touch user taps it into focus.
 *
 * ## Why the gloss lives in `data-gloss`, NOT as a child text node
 *
 * The box is drawn by `::after { content: attr(data-gloss) }`, so the gloss is a CSS
 * pseudo-element — NOT a DOM text node. That is deliberate and load-bearing: a hidden child
 * `<span>{children}</span>` would still be in the DOM, and because tests run under jsdom
 * (which applies no Tailwind CSS, so `hidden` does not hide) every `getByText`/`textContent`
 * assertion on a screen that uses a term would suddenly also see the gloss. Keeping the gloss
 * in an attribute means the rendered TEXT is exactly the term, on screen and in tests.
 *
 * The gloss is ALSO the accessible name (`aria-label`) so a screen reader announces it, and a
 * `::after` pseudo-element is not part of the accessibility tree — so the meaning is not read
 * twice. No native `title`: it would double the visible tooltip under the styled one.
 *
 * ## TWO DEFECTS A BROWSER FOUND, BOTH INVISIBLE TO jsdom
 *
 * Measured in Chromium against the production Tailwind bundle (the instrument
 * `tests/responsive.test.ts` describes), because jsdom applies no CSS and this component is
 * ENTIRELY CSS. The founder photographed a gloss box that looked "cut off"; it was both of
 * these at once.
 *
 * **1. The box was empty — the gloss text never rendered, on any screen, in any browser.**
 * The class was the arbitrary PROPERTY form of `after:` + `[content: attr(...)]` (spelled
 * without the space, which is why it is not spelled that way here: Tailwind scans comments
 * too, and naming the class in prose is enough to emit a rule for it). Tailwind emits
 * `content: var(--tw-content)` into EVERY `after:` rule it generates, and `--tw-content`
 * defaults to `""` — so `.hover\:after\:block:hover::after` and
 * `.focus\:after\:block:focus::after`, which sort later in the sheet and carry a higher
 * specificity, blanked the content in exactly the two states that reveal the box. Measured:
 * `getComputedStyle(el, "::after").content === '""'`, an 18×10px empty white rectangle.
 * The fix is the `content-[…]` UTILITY, which sets `--tw-content` itself, so every later
 * `content: var(--tw-content)` resolves to the gloss instead of over-writing it.
 *
 * **2. The box was clipped by the shell.** It was `after:absolute after:bottom-full`, whose
 * containing block is the `<abbr>` — inside `<main class="overflow-y-auto">` (a scroll
 * container: `overflow-y: auto` forces the `visible` x-axis to `auto`, so it clips
 * horizontally too) and inside every `ScrollRegion`. Measured at 1280×800: a term in the
 * right-hand column had 106px of a 192px box cut off by `main`'s right edge, and a term in a
 * table inside a `ScrollRegion` lost 16.5px of its 26.5px height off the region's top edge.
 *
 * So the box is now `position: fixed` — which escapes ancestor overflow entirely — with its
 * coordinates written as custom properties by `placeGloss` when the term is hovered, focused
 * or tapped, and kept in step while it is showing. What that buys over the alternatives:
 *
 * - **CSS anchor positioning** (`anchor-name` + `position-area` + `position-try-fallbacks`)
 *   is the pure-CSS answer and needs no listener, but it is not in every browser we serve,
 *   so it would need the clipped `absolute` rules kept underneath as an `@supports`
 *   fallback — two positioning mechanisms in one component, and the fallback is the broken
 *   one. Take it when support is universal; it deletes `placeGloss` and nothing else.
 * - **A portal / the native `popover` attribute** puts a real element in the top layer,
 *   which also solves it — and costs the property the section above is about: the gloss
 *   becomes a DOM text node that every `getByText` on every screen using a term would then
 *   match. Rejected for that, not for the DOM weight.
 *
 * The one place `fixed` does NOT escape is inside an ancestor that carries a transform,
 * filter or `contain`, which becomes the containing block for fixed descendants — an
 * identity `translate-x-0` counts. Nothing glossed today sits in one; the shells' sidebar
 * panel does (`sidebarCollapse.tsx` animates `transform`), so a gloss put INSIDE the
 * sidebar would be placed relative to the panel rather than the viewport.
 *
 * With JS unavailable (a hydration failure, a blocked bundle) the vars are unset, `top`,
 * `left` and `bottom` all resolve to `auto`, and a fixed box at its static position lands
 * beside the term — unclipped, unflipped, still readable. It degrades, it does not vanish.
 *
 *   <TermGloss term="DLT">India&apos;s telecom message registry</TermGloss>
 */

/** `after:max-w-[16rem]`, in px — the widest the box can be, so the flip can be decided
 *  without measuring a pseudo-element (which cannot be read with `getBoundingClientRect`
 *  and whose computed width is only resolvable while it is displayed). */
const GLOSS_MAX_WIDTH = 256;
/** Enough for the longest gloss in `@/lib/glossary` at that width — three 12px lines plus
 *  padding. Used only to decide above-or-below, never to size the box. */
const GLOSS_MAX_HEIGHT = 76;
/** The gap between term and box, and the margin the box keeps off a viewport edge. */
const GLOSS_GAP = 6;
const GLOSS_EDGE = 8;

/**
 * Writes the fixed coordinates of one term's gloss box.
 *
 * Exported for the test: the geometry is the part that was broken, and asserting it through
 * a real hover would need a browser. Given the term's viewport rect and the viewport size,
 * this is the whole positioning decision — clamp inside the right edge, and flip below when
 * there is not room above.
 */
export function glossPosition(
  rect: { top: number; bottom: number; left: number },
  viewport: { width: number; height: number },
): { left: string; top: string; bottom: string } {
  const left = Math.max(
    GLOSS_EDGE,
    Math.min(rect.left, viewport.width - GLOSS_MAX_WIDTH - GLOSS_EDGE),
  );
  // Above by default (it covers the sentence the reader has already read rather than the
  // one they have not); below only when the term sits too near the top for the box to fit,
  // which is every term in the first row of the first panel on a screen.
  const fitsAbove = rect.top >= GLOSS_MAX_HEIGHT + GLOSS_GAP + GLOSS_EDGE;
  return {
    left: `${Math.round(left)}px`,
    top: fitsAbove ? "auto" : `${Math.round(rect.bottom + GLOSS_GAP)}px`,
    bottom: fitsAbove
      ? `${Math.round(viewport.height - rect.top + GLOSS_GAP)}px`
      : "auto",
  };
}

export function TermGloss({
  term,
  children,
}: {
  term: string;
  children: string;
}) {
  const ref = useRef<HTMLElement>(null);
  // The listener is attached only while a gloss is showing, and detached when it hides:
  // a `scroll` handler per glossed term on a screen that has a dozen of them would run on
  // every frame of every scroll for boxes nobody is looking at.
  const detach = useRef<(() => void) | null>(null);

  const place = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const at = glossPosition(r, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    el.style.setProperty("--gloss-left", at.left);
    el.style.setProperty("--gloss-top", at.top);
    el.style.setProperty("--gloss-bottom", at.bottom);
  }, []);

  const show = useCallback(() => {
    place();
    if (detach.current) return;
    // `capture`, because the thing that moves the term is `<main>` scrolling, not the
    // window: a scroll event on an inner element does not bubble to `window` in the
    // bubbling phase but is seen in the capture phase.
    const onMove = () => place();
    window.addEventListener("scroll", onMove, { capture: true, passive: true });
    window.addEventListener("resize", onMove, { passive: true });
    detach.current = () => {
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
      detach.current = null;
    };
  }, [place]);

  const hide = useCallback(() => {
    detach.current?.();
  }, []);

  useEffect(() => hide, [hide]);

  // tabIndex on a non-interactive <abbr> so the box reveals on keyboard FOCUS and on TAP,
  // not mouse-hover alone (the WAI-ARIA tooltip pattern needs a focusable trigger). <abbr>
  // is kept rather than <button> because TermGloss renders inside <label>/<legend>, where a
  // nested interactive control would hijack the label.
  return (
    <abbr
      ref={ref}
      aria-label={`${term}: ${children}`}
      data-gloss={children}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      // The handlers only POSITION the box; CSS is still what reveals it, so a gloss that
      // never gets a pointer or focus event costs nothing and one whose JS failed still
      // shows (see the docstring's last paragraph).
      onPointerEnter={show}
      onPointerLeave={hide}
      onFocus={show}
      onBlur={hide}
      className={clsx(
        "relative cursor-help rounded-sm underline decoration-dotted underline-offset-2",
        "outline-none focus-visible:ring-2 focus-visible:ring-brand-strong",
        // The gloss box, drawn from `data-gloss` (see docstring). `normal-case`/`font-normal`
        // so it reads plainly even when the term sits inside an uppercase or bold label;
        // `whitespace-normal` + a max width so a long gloss wraps instead of running off-screen.
        // `fixed` + the three custom properties are the anti-clipping mechanism, also above.
        "after:pointer-events-none after:fixed after:z-dropdown",
        "after:[left:var(--gloss-left,auto)] after:[top:var(--gloss-top,auto)]",
        "after:[bottom:var(--gloss-bottom,auto)]",
        "after:hidden after:w-max after:max-w-[16rem] after:whitespace-normal after:rounded-md",
        "after:border after:border-line after:bg-surface after:px-2 after:py-1 after:text-left",
        "after:text-xs after:font-normal after:normal-case after:not-italic after:leading-snug",
        "after:text-ink after:shadow-raised after:content-[attr(data-gloss)]",
        "hover:after:block focus:after:block",
      )}
    >
      {term}
    </abbr>
  );
}

/**
 * Why the controls on this screen are disabled, said once at the top of it.
 *
 * The D-22 counterpart to `ProblemNotice`: that one renders a refusal we already
 * received, this one renders the refusal we can see coming. A control that explains
 * itself before the click beats a 403 after it — and it is deliberately quiet (slate,
 * not rose), because "you are looking at someone else's account read-only" is a normal
 * state of the world, not a fault.
 *
 * Renders nothing when there is nothing to say, so a caller can pass the reason
 * straight through while `/v1/me` is still in flight.
 */
export function RestrictionNote({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return (
    <p data-notice="neutral" data-restriction className={clsx("border-l-2 bg-surface py-1 pl-3 text-body text-ink-muted", NOTICE_BAR.neutral)}>
      {reason}
    </p>
  );
}

/** The matching status dot, for a caller that wants one beside a title. Defined beside
 *  `StatusPill`, which server components import, and a "use client" module cannot hand a
 *  server component a plain value. */
export { NOTICE_DOT };
export * from "@/components/controls";
export { ScrollRegion } from "@/components/scrollRegion";
export { SkipLink } from "@/components/skipLink";
export { MonoValue, Skeleton, initialsOf } from "@/components/small";
export {
  NOTICE_BAR,
  NOTICE_BASE,
  PlainNotice,
  ProblemNotice,
  REFERENCE_KINDS,
  SITE_STRIP,
  TONE_INK,
  sameSentence,
  type NoticeTone,
} from "@/components/notice";
export * from "@/lib/istTime";

/**
 * ONE MESSAGE, said quietly: a tone rule on the left, the title in ink, the detail in
 * muted ink, and the one action inline at the end.
 *
 * Not a tinted card. The old box (cream or rose fill, border, icon medallion, bold
 * coloured title, every line in the tone colour) made every notice look equally urgent
 * and read as generated (founder, 11 Oct 2026). Colour now marks only the rule, the
 * optional dot and whatever the caller makes actionable.
 *
 * - `title`: the one line. Short, plain, no em dash, no "This account is…".
 * - `children`: at most a line of detail. Anything longer goes in `info` (an ⓘ).
 * - `action`: a button or link, rendered inline at the end of the bar.
 * - Several blockers or steps are not one message: use `ChecklistRows`.
 * - `icon` is accepted for old callers and NOT rendered: the medallion was the slop.
 */
export function NoticeBox({
  info,
  infoLabel,
  ...line
}: Omit<Parameters<typeof PlainNotice>[0], "tip"> & {
  /** Accepted and ignored. See the docstring. */
  icon?: ReactNode;
  info?: ReactNode;
  /** What the ⓘ is about ("About <infoLabel>"); defaults to the title when it is text. */
  infoLabel?: string;
}) {
  const label = infoLabel ?? (typeof line.title === "string" ? line.title : say("this notice"));
  const tip = (afterWords: boolean) => (
    <InfoTip label={label} afterWords={afterWords}>
      {info}
    </InfoTip>
  );
  return <PlainNotice {...line} tip={info ? tip : undefined} />;
}


export { MAIN_CONTENT_ID };

/**
 * THE CONTENT RAIL — the one width both consoles lay their content out on.
 *
 * `<main>` has always capped its content at 1280px and centred it, and the two shells'
 * page headers had no cap at all: they sat flush against the viewport's own `px-8`. On
 * anything wider than about 1600px that put the page title and the notification bell
 * OUTSIDE the column of content they belong to — the title several centimetres to the
 * left of the first card under it, the bell the same distance to the right of that card's
 * right edge — which reads as a header with the wrong padding and is really a header on
 * the wrong rail. Nothing is visible below ~1600px, which is why it survived: at 1280 the
 * cap is not reached and the two agree exactly.
 *
 * A shared constant rather than a fourth copy of the literal: the number is the property
 * that has to match across four elements in two shells, and a width that has to agree in
 * four places is the one that drifts.
 *
 * The width is the CSS variable `--shell-rail` (`globals.css`), set on the shell root, so
 * the header and the content always read the same number. It is the same on every page:
 * a wider rail on one tab moved the header and the page sideways whenever the tab changed
 * (founder, 22 Oct 2026), and a per-page `max-w-*` on the content alone would put the
 * header back on a different rail from the page under it.
 */
export const SHELL_RAIL_CLASS = "mx-auto w-full max-w-(--shell-rail)";

/** The shells' `<main>`: the one scroll container and its gutters. */
export const SHELL_MAIN_CLASS =
  // The scroll padding keeps a field reached by Tab clear of what stands at the foot of the window
  // (the phone's bar, Pip's button, a selection bar).
  "relative flex-1 overflow-y-auto break-words bg-(--page) px-4 py-4 scroll-pt-4 scroll-pb-24 outline-none lg:px-8 lg:py-8";

/**
 * A one-of-N filter, as a pill.
 *
 * Extracted rather than copied a third time: the calls log and the leads table had
 * grown byte-similar copies of this, and the second copy is where a design language
 * starts to drift — one screen gets the new active colour and the other keeps the old
 * one, and nobody notices because neither is wrong on its own screen.
 *
 * `aria-pressed` rather than a `role="tab"`: these are toggles over one list, not
 * panels, and a screen reader should hear the state of the control rather than be told
 * to expect a tabpanel that does not exist.
 */
export function FilterChip({
  label,
  mark,
  count,
  active,
  onClick,
}: {
  /** In sentence case, as written: the chip does not change its case. */
  label: string;
  /** Before the label: an agent's mark (`AgentMark`) where the chip names one. */
  mark?: ReactNode;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-slot="filter-chip"
      className={clsx(
        "press rounded-full px-3 py-1.5 text-xs touch:min-h-11 touch:min-w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2",
        active
          ? "border border-ink bg-ink/[0.06] font-emphasis text-ink"
          : "border border-line bg-surface text-ink-muted hover:bg-ink/[0.05] dark:hover:bg-white/5",
        mark && "inline-flex items-center gap-2 py-1! pl-2!",
      )}
    >
      {mark}
      {label}
      {count !== undefined ? <span className="tabular-nums"> {formatCount(count)}</span> : null}
    </button>
  );
}

/** `137` -> `2:17`, `3730` -> `1:02:10`: a stopwatch, with hours only when there are hours. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const s = String(whole % 60).padStart(2, "0");
  const m = Math.floor(whole / 60) % 60;
  const h = Math.floor(whole / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** How long a call ran, on the same clock as the recording player; "—" when unknown. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  return formatClock(seconds);
}

/**
 * "10 minutes", "5 min 30 s", "45 seconds" — a call CAP, in the units an owner thinks in.
 *
 * `formatDuration` above is for how long a call ACTUALLY ran and reads as a stopwatch
 * (`10:00`); a ceiling reads as a sentence. Two formats because they answer two different
 * questions, not because one was forgotten.
 *
 * IT LIVES HERE BECAUSE BOTH REALMS ASK IT. The client's agents screen and the admin
 * prompt screen each had their own — `formatCallCap` and `minutesReading` — describing
 * the SAME number (`effective_call_cap_s`) and disagreeing about it: one said "15
 * minutes" and "5 min 30 s", the other "15 min" and "5 min 30s". Nothing was broken by
 * that, which is the point: two ways of doing one thing is a defect even when both work,
 * and an operator and a client discussing the same cap were reading two spellings of it.
 *
 * The non-finite guard comes from the admin twin and is load-bearing there: its caller
 * passes `Number(<what the operator has typed>)`, which is `NaN` for a half-typed field,
 * and the client version would have rendered "NaN min NaN s".
 */
export function formatCallCap(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return sayCount(rest, "{rest} second", "{rest} seconds", { rest });
  if (rest === 0) return sayCount(minutes, "{minutes} minute", "{minutes} minutes", { minutes });
  return say("{minutes} min {rest} s", { minutes, rest });
}

const METRO_LANDLINE = /^\+91(11|20|22|33|40|44)(\d{4})(\d{4})$/;
const OTHER_LANDLINE = /^\+91((?!1[46]0)[1-5]\d{9})$/;

/**
 * A phone number for READING: "+91 98765 43210" from the E.164 "+919876543210".
 *
 * Display only. The E.164 string stays the value everywhere else — in request bodies, in
 * what a copy button puts on the clipboard, in what a test or a CSV compares — and it is
 * never put in a URL (hard rule 6). An Indian mobile (+91 and ten digits) is grouped 5-5,
 * the way it is written on a business card, and a landline of a two-digit area code by that
 * code; every other shape is returned unchanged rather than guessed at, because a wrongly
 * grouped number reads as a different number.
 *
 * Landlines are told from mobiles by their first digit: Indian mobiles begin 6 to 9. That
 * leaves out Ahmedabad (79) and Bengaluru (80), whose codes mobiles share, and the 140 and 160
 * numbers businesses call from, which keep the 5-5 grouping.
 */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "—";
  const metro = METRO_LANDLINE.exec(e164);
  if (metro) return `+91 ${metro[1]} ${metro[2]} ${metro[3]}`;
  const landline = OTHER_LANDLINE.exec(e164);
  if (landline) return `+91 ${landline[1]}`;
  const india = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return india ? `+91 ${india[1]} ${india[2]}` : e164;
}

/** A count, grouped the way an Indian reader groups one (1,20,000 — not 120,000). */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("en-IN");
}

/**
 * A count with its noun agreeing: "1 day", "3 days", never "3 day(s)". `plural` defaults
 * to `singular + "s"`; pass it for nouns that do not take a plain "s" ("entries").
 */
export function formatCountOf(
  value: number | null | undefined,
  singular: string,
  plural: string = `${singular}s`,
): string {
  return `${formatCount(value)} ${sayGiven(value === 1 ? singular : plural)}`;
}

// Rupees and other figures: the display rule, its exceptions and why live in
// lib/numberDisplay.ts. Re-exported here because every screen already imports its
// formatters from this module.
export {
  formatDecimal,
  formatINR,
  formatINRExact,
  formatPercent,
  formatRupeeRateExact,
  shareText,
} from "@/lib/numberDisplay";

/**
 * A WHOLE COUNT as the server sent it, grouped for reading — not `formatINR`.
 *
 * Two callers, both money's shadow: a monthly call-minute VOLUME and the CHARACTER count
 * behind it. `billing/rates.py` multiplies each by a rupee figure to price a subscription,
 * so both cross the wire as exact decimal strings and neither is parsed here (hard rule 7).
 * The name is deliberately not `formatMinutes`: it is one rule about counts, and a
 * minute-shaped name on the function printing characters is how the next reader is misled
 * about a unit.
 *
 * What a count needs that a rupee figure does not is a DROPPED fraction: "2314.814814…" is
 * a real answer from an exact division and "2,314 min/mo" is what an operator acts on,
 * while `formatINR`'s two forced decimals would print "₹2,314.81" of minutes — a unit error
 * on the face of a screen.
 *
 * The digits are the server's: split on the point, discard the fraction, group the integer
 * part Indian-style exactly as `formatINR` does. No `Number()`, no rounding decision —
 * truncation is stated rather than implied, because a volume is a threshold an operator
 * compares against and rounding 2,314.8 up to 2,315 would make the screen disagree with the
 * break-even the server computed.
 */
export function formatWholeCount(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const negative = value.startsWith("-");
  const [whole = "0"] = value.replace(/^[-+]/, "").split(".");
  const head = whole.length > 3 ? whole.slice(0, -3) : "";
  const tail = whole.slice(-3);
  const grouped = head
    ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${tail}`
    : tail;
  return `${negative ? "-" : ""}${grouped}`;
}

/**
 * Does this decimal STRING carry a value above zero?
 *
 * The question `Number(value) > 0` used to answer, without the parse. "0", "0.00" and
 * "0.0000" are all zero and no string comparison spots that; a single digit other than
 * zero anywhere in the string is exactly the condition, and it holds for every decimal
 * form the server can send. It usually picks a HINT rather than a figure — which is
 * precisely how the habit hard rule 7 is about survives to the line where it does matter.
 *
 * Here rather than beside a caller because it now has two: the usage screen asks it of
 * overage minutes and of the model surcharge, and the credit-pack table asks it of a
 * bonus percentage. Two spellings of one rule is where the drift starts.
 */
export function hasNonZeroDigit(value: string): boolean {
  return /[1-9]/.test(value);
}
