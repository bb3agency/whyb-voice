import type { ReactNode } from "react";
import { StatusPill as ConsoleStatusPill } from "@/components/console/statusPill";
import type { NoticeTone } from "@/components/notice";
import { stageLabel } from "@/lib/goalStage";

/**
 * THE PARTS EVERY HOMEPAGE MOCKUP IS DRAWN FROM.
 *
 * The mockups are the product's own screens, re-drawn at marketing scale and filled with
 * ILLUSTRATIVE sample data: the labels, statuses and colours are the console's real ones
 * (each mockup names the screen it is drawn from), and the people, places and counts are
 * made up for several trades — a coaching centre, a dental clinic, a property office, a
 * school and an appliance shop — so no one line of work reads as the product's only buyer.
 *
 * Honesty rules the sample data follows, because every word here is text on a public page
 * (`publicLanding` scans `textContent`, which includes `aria-hidden` subtrees):
 * - no phone number that could be real — the mask `+91 98XXX XX123` cannot be dialled;
 * - no percentage, rate, price or score, and no count presented as a result we achieved;
 *   the section captions say these are illustrations;
 * - no snake_case wire values: where the console prints a raw enum we print the words.
 *
 * Nothing here is `<p>`/`<li>`/`<h*>`: a mockup's words are not the page's prose or its
 * heading outline.
 */

/** A person's initials in a soft disc, as the console's own `Avatar` draws them. */
export function Avatar({
  name,
  className = "h-7 w-7",
  tone = "base",
}: {
  name?: string;
  className?: string;
  tone?: "base" | "brand";
}) {
  const initials = (name ?? "")
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
        tone === "brand" ? "bg-brand-soft dark:bg-brand-strong/20 text-brand-strong dark:text-brand-bright" : "bg-surface-muted text-ink-muted"
      } ${className}`}
    >
      {initials}
    </span>
  );
}

/**
 * The six lead stages in the console's own words and casing (`lib/goalStage`). The goal stage
 * is named by the business, and every trade drawn here sells something, so it reads "Hot".
 */
export type LeadStatus = "new" | "contacted" | "interested" | "hot" | "won" | "lost";

/** The state mark at the drawings' scale: nothing drawn is smaller than 13px. */
const DRAWN_PILL = "text-[13px]! leading-4! gap-1!";

// The console's result colours: the goal reached is green, interested blue, lost red,
// everything still open grey.
const LEAD_TONE: Record<LeadStatus, NoticeTone> = {
  new: "neutral",
  contacted: "neutral",
  interested: "info",
  hot: "ok",
  won: "ok",
  lost: "stop",
};

const SALES_STAGES = { hot: "Hot" } as const;

/** A stage as the drawings print it. */
export function stageWord(status: LeadStatus): string {
  return stageLabel(status, SALES_STAGES);
}

export function StatusPill({ status, className = "" }: { status: LeadStatus; className?: string }) {
  return (
    <ConsoleStatusPill tone={LEAD_TONE[status]} className={`${DRAWN_PILL} ${className}`}>
      {stageWord(status)}
    </ConsoleStatusPill>
  );
}

const TAG_TONE = {
  slate: "neutral",
  sky: "neutral",
  violet: "neutral",
  emerald: "ok",
  brand: "ok",
  amber: "warn",
} as const satisfies Record<string, NoticeTone>;

/** A call's status or outcome, the console's state mark at mockup scale. */
export function Tag({
  children,
  tone = "slate",
  className = "",
}: {
  children: ReactNode;
  tone?: keyof typeof TAG_TONE;
  className?: string;
}) {
  return (
    <ConsoleStatusPill tone={TAG_TONE[tone]} className={`${DRAWN_PILL} ${className}`}>
      {children}
    </ConsoleStatusPill>
  );
}

/** A masked caller number. The X's are deliberate: no sample number can be dialled. */
export function MaskedPhone({ tail = "123", className = "" }: { tail?: string; className?: string }) {
  return (
    <span className={`text-[13px] whitespace-nowrap tabular-nums text-ink-muted ${className}`}>
      +91 98XXX XX{tail}
    </span>
  );
}

/** A small label chip: a language, a field type, a filter. */
export function Chip({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "brand";
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[13px] leading-5 font-emphasis whitespace-nowrap ${
        tone === "brand"
          ? "bg-brand-soft dark:bg-brand-strong/20 text-brand-strong dark:text-brand-bright"
          : "bg-surface text-ink-muted ring-1 ring-line"
      } ${className}`}
    >
      {children}
    </span>
  );
}

/** A filled button as the console draws one: its own corner, never a pill. */
export function DrawnButton({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-action px-3.5 py-1.5 text-[13px] font-semibold text-on-action">
      {children}
    </span>
  );
}

/** A panel of product UI, as the console draws one: white, one line, no shadow at rest. */
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-line bg-surface ${className}`}>{children}</div>
  );
}

/**
 * An app window: a title strip and a body. The strip names the SCREEN ("Leads",
 * "Campaign") because that is the one word that tells a stranger which part of the
 * product they are looking at; everything else in it is skeleton. It is drawn as the
 * console draws a panel (white, one line, no shadow), not as a browser with three dots.
 */
export function Window({
  title,
  children,
  className = "",
  actions,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-line bg-surface ${className}`}
    >
      <div className="flex h-10 items-center gap-3 border-b border-line px-4">
        <span className="text-[13px] font-semibold text-ink">{title}</span>
        {actions && <span className="ml-auto flex items-center gap-2">{actions}</span>}
      </div>
      {children}
    </div>
  );
}

/*
 * A voice level, drawn rather than sampled. The heights are a fixed shape (louder in the
 * middle of a phrase, quieter at its edges) so the server and the client draw the same
 * thing and nothing is random at render time.
 */
const LEVELS = [
  3, 5, 8, 6, 10, 14, 9, 12, 16, 11, 7, 13, 18, 12, 9, 15, 10, 6, 11, 8, 5, 9, 6, 4,
] as const;
const PHASES = ["", "mk-eq--b", "mk-eq--c", "mk-eq--d"] as const;

export function Waveform({
  bars = LEVELS.length,
  live = false,
  size = "lg",
  tone = "brand",
  className = "",
}: {
  bars?: number;
  /** Breathes while on screen. Off for a recording, which is a fixed shape. */
  live?: boolean;
  size?: "sm" | "lg";
  tone?: "brand" | "muted" | "inverse";
  className?: string;
}) {
  const colour = { brand: "bg-brand", muted: "bg-ink/20", inverse: "bg-white/80" }[tone];
  const steps = HEIGHT[size];
  return (
    <span className={`flex items-center gap-[3px] ${size === "lg" ? "h-10" : "h-5"} ${className}`}>
      {LEVELS.slice(0, bars).map((level, i) => (
        <span
          // Index keys are correct here: the list is a fixed literal that never reorders.
          key={i}
          className={`block w-[3px] shrink-0 rounded-full ${colour} ${
            steps[Math.min(4, Math.floor(level / 4))]
          } ${live ? `mk-eq ${PHASES[i % PHASES.length]}` : ""}`}
        />
      ))}
    </span>
  );
}

/** Five steps of bar height per size. A class per step keeps every bar on the scale. */
const HEIGHT = {
  sm: ["h-1", "h-2", "h-3", "h-4", "h-5"],
  lg: ["h-2", "h-4", "h-6", "h-8", "h-10"],
} as const;
