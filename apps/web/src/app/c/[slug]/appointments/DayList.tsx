"use client";

import { Check } from "lucide-react";
import type { ReactNode } from "react";

import type { ISODate } from "@/components/arc/ist-dates";
import { StatusPill } from "@/components/console/statusPill";
import { useEnterClass } from "@/components/live/arrivals";
import type { Appointment } from "@/lib/api/appointments";
import { say, sayWith } from "@/lib/words/say";

import { standingOf, timeParts, whoOf } from "./appointmentWords";

/** On a phone each part is a card under its own heading; from 640px both are rows of one card. */
const CARDS = "space-y-4 sm:space-y-0 sm:divide-y sm:divide-line sm:rounded-card sm:border sm:border-line sm:bg-surface";
const HEAD = "flex items-baseline justify-between gap-3 px-0.5 max-sm:pb-2 sm:border-b sm:border-line sm:px-4 sm:py-3";
const ROWS = "divide-y divide-line max-sm:rounded-card max-sm:border max-sm:border-line max-sm:bg-surface";

/**
 * The people of one day: who the owner has to do something about, then everyone else by time. Those
 * who came go under those still expected, except one just marked, which keeps its place until the page
 * is opened again: a row that jumps from under the finger takes the next press with it.
 */
export function DayList({
  items,
  day,
  today,
  justMarked,
  mayMark,
  onOpen,
  onArrived,
}: {
  items: readonly Appointment[];
  day: ISODate;
  today: ISODate;
  justMarked: ReadonlySet<string>;
  /** Whether this person marks arrivals; a day still to come has none. */
  mayMark: boolean;
  onOpen: (item: Appointment) => void;
  onArrived: (item: Appointment, arrived: boolean) => void;
}) {
  const enter = useEnterClass(items.map((item) => item.id));
  const needs = items.filter((item) => item.needs_you);
  const rank = (item: Appointment) => (justMarked.has(item.id) ? 0 : item.state === "cancelled" ? 2 : item.state === "arrived" ? 1 : 0);
  // The server gives them by time, and the sort keeps that order inside each rank.
  const rest = items.filter((item) => !item.needs_you).sort((a, b) => rank(a) - rank(b));
  const marks = mayMark && day <= today;
  const row = (item: Appointment) => (
    <Row
      key={item.id}
      item={item}
      day={day}
      today={today}
      className={enter(item.id)}
      onOpen={() => onOpen(item)}
      onArrived={marks && item.state !== "cancelled" ? (arrived) => onArrived(item, arrived) : null}
    />
  );
  return (
    <div className={CARDS}>
      {needs.length > 0 ? (
        <Part title={say("Need you")}>{needs.map(row)}</Part>
      ) : null}
      {rest.length > 0 ? (
        <Part
          title={say("By time")}
          end={
            marks ? (
              <span className="text-meta text-ink-muted">
                <span className="sm:hidden">{sayWith("Tap {tick} when they arrive", { tick: TICK() })}</span>
                <span className="max-sm:hidden">{sayWith("Press {tick} when they arrive", { tick: TICK() })}</span>
              </span>
            ) : null
          }
        >
          {rest.map(row)}
        </Part>
      ) : null}
    </div>
  );
}

const TICK = () => <Check role="img" aria-label={say("the tick")} className="inline size-3.5 align-[-0.15em]" strokeWidth={2.5} />;

function Part({ title, end, children }: { title: string; end?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className={HEAD}>
        <h2 className="text-body font-semibold text-ink">{title}</h2>
        {end}
      </div>
      <ul className={ROWS}>{children}</ul>
    </section>
  );
}

function Row({
  item,
  day,
  today,
  className,
  onOpen,
  onArrived,
}: {
  item: Appointment;
  day: ISODate;
  today: ISODate;
  className: string;
  onOpen: () => void;
  /** Null where this row cannot be marked. */
  onArrived: ((arrived: boolean) => void) | null;
}) {
  const [clock, half] = timeParts(item.starts_at);
  const { tone, chip, note } = standingOf(item, day, today);
  const who = whoOf(item);
  const arrived = item.state === "arrived";
  return (
    <li className={`relative flex items-center gap-3 px-4 py-2.5 hover:bg-ink/[0.02] ${className}`}>
      <p className="w-12 shrink-0 text-heading leading-tight text-ink tabular-nums">
        {clock} <span className="block text-meta leading-snug font-normal text-ink-muted">{half}</span>
      </p>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={onOpen}
          // The whole row opens them, except the round button over it.
          className={`text-left text-body font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-brand-strong focus-visible:after:ring-inset max-sm:text-[1rem] ${
            item.state === "cancelled" ? "text-ink-muted" : "text-ink"
          }`}
        >
          {who}
        </button>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
          <span data-place="sea" className="contents">
            {/* A yes stands in the page's own colour. */}
            <StatusPill tone={tone} wrap className={tone === "info" ? "bg-(--place-tint)! text-(--place)!" : ""}>
              {chip}
            </StatusPill>
          </span>
          {note ? <span className="tabular-nums">{note}</span> : null}
        </p>
      </div>
      {onArrived ? <ArrivedButton who={who} arrived={arrived} onPress={() => onArrived(!arrived)} /> : null}
    </li>
  );
}

/** The round tick: pressed when they come, and pressed again to take that back. */
function ArrivedButton({ who, arrived, onPress }: { who: string; arrived: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={arrived}
      aria-label={say("Arrived: {who}", { who })}
      title={arrived ? say("Take it back") : say("They are here")}
      onClick={onPress}
      className={`press relative grid size-10 shrink-0 place-items-center rounded-full border-[1.5px] transition-colors duration-(--duration-fast) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11 ${
        arrived ? "border-transparent bg-action text-on-action" : "border-ink-faint/50 text-ink-faint hover:border-brand hover:text-brand-strong"
      }`}
    >
      <Check aria-hidden className="size-4.5" strokeWidth={2.25} />
    </button>
  );
}
