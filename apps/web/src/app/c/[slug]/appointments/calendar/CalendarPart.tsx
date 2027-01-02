"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { addDays, addMonths, formatDateRange, formatMonth, type ISODate } from "@/components/arc/ist-dates";
import { Panel } from "@/components/console/panel";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { FilterChip, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount } from "@/components/ui";
import { useAppointmentSpan, useChangeAppointment, type Appointment, type AppointmentSpan } from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { say } from "@/lib/words/say";

import { dayFirst, dayInside, dayOf, standingOf, timeOf, whoOf } from "../appointmentWords";
import { LOOKS, lookOf, minuteOf, weekOf, type Look } from "./blocks";
import { MonthGrid, weeksOf } from "./MonthGrid";
import { TimeGrid, movedTo, type CardActs } from "./TimeGrid";
import type { Moving } from "./useDrag";
import type { View } from "./useView";

/** Where the phone's layout begins (`sm`). */
const PHONE = "(max-width: 39.99rem)";

function ColourKey() {
  const key: readonly { look: Look; says: string }[] = [
    { look: "coming", says: say("Coming") },
    { look: "needs", says: say("Needs you") },
    { look: "waiting", says: say("No answer yet") },
    { look: "arrived", says: say("Arrived") },
  ];
  return (
    <ul data-place="sea" aria-label={say("What the colours mean")} className="flex flex-wrap gap-x-4 gap-y-1 px-0.5 text-meta text-ink-muted">
      {key.map(({ look, says }) => (
        <li key={look} className="flex items-center gap-1.5">
          <span aria-hidden className={`size-2.5 rounded-[0.1875rem] ${LOOKS[look].bar}`} />
          {says}
        </li>
      ))}
    </ul>
  );
}

/** How the page is looked at: the list as it always was, or a calendar. */
export function ViewSwitch({ view, onView }: { view: View; onView: (view: View) => void }) {
  const phone = useMediaQuery(PHONE);
  const options = [
    { value: "list", label: say("List") },
    { value: "day", label: say("Day") },
    // Seven days side by side do not fit a phone.
    ...(phone ? [] : [{ value: "week", label: say("Week") }]),
    { value: "month", label: say("Month") },
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="max-sm:basis-full">
        <SegmentedControl
          fill
          label={say("How to look at it")}
          value={phone && view === "week" ? "day" : view}
          onValueChange={(next) => onView(next as View)}
          options={options}
        />
      </div>
      {view === "list" ? null : (
        <div className="max-sm:hidden">
          <ColourKey />
        </div>
      )}
    </div>
  );
}

/** The days on screen, first and how many. */
function daysOf(view: View, day: ISODate): ISODate[] {
  if (view === "month") return weeksOf(day).flat();
  return view === "week" ? weekOf(day) : [day];
}

export function CalendarPart({
  view: wanted,
  day,
  today,
  words,
  acts,
  onView,
  onDay,
  onAdd,
}: {
  view: Exclude<View, "list">;
  day: ISODate;
  today: ISODate;
  words: OwnWords;
  acts: CardActs;
  onView: (view: View) => void;
  onDay: (day: ISODate) => void;
  /** Null where this person adds nobody. */
  onAdd: ((day: ISODate, time: string) => void) | null;
}) {
  const { session } = useClientRealm();
  const phone = useMediaQuery(PHONE);
  const view = phone && wanted === "week" ? "day" : wanted;
  const days = daysOf(view, day);
  const [who, setWho] = useState<string | null>(null);
  const read = useAppointmentSpan(session, days[0]!, days.length, { withWhom: who, live: days.includes(today) });
  const span = read.data;
  const now = useNow();

  const [moving, setMoving] = useState<Moving | null>(null);
  const change = useChangeAppointment(session);
  const was = useRef("");
  const moved = useActionFeedback(change, {
    errorTitle: say("That was not saved"),
    successToast: (saved) => say("Moved to {day} at {time}", { day: dayInside(dayOf(saved.starts_at), today), time: timeOf(saved.starts_at) }),
    undo: (saved) => change.mutate({ id: saved.id, change: { expected_updated_at: saved.updated_at, starts_at: was.current } }),
    undoLabel: say("Undo"),
  });
  const move = () => {
    if (!moving) return;
    was.current = moving.item.starts_at;
    const { id, updated_at } = moving.item;
    void change
      .mutateAsync({ id, change: { expected_updated_at: updated_at, starts_at: movedTo(moving) } })
      .then(() => setMoving(null), () => undefined);
  };

  const step = (by: number) => {
    setMoving(null);
    onDay(view === "month" ? addMonths(day, by) : addDays(day, view === "week" ? 7 * by : by));
  };
  const title = view === "month" ? formatMonth(day) : formatDateRange(days[0]!, days.at(-1)!);
  const standing = span?.days.filter((one) => days.includes(one.day) && (view !== "month" || one.day.slice(0, 7) === day.slice(0, 7))).reduce((sum, one) => sum + one.total, 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* A phone's day is picked from the days above it. */}
        <div className={`flex items-center gap-1.5 ${view === "day" ? "max-sm:hidden" : ""}`}>
          <button type="button" className={SECONDARY_BUTTON} onClick={() => onDay(today)} disabled={days.includes(today) && view !== "month" ? true : day === today}>
            {say("Today")}
          </button>
          <button type="button" aria-label={say("Previous")} className={`${SECONDARY_BUTTON} px-2!`} onClick={() => step(-1)}>
            <ChevronLeft aria-hidden className="size-4" />
          </button>
          <button type="button" aria-label={say("Next")} className={`${SECONDARY_BUTTON} px-2!`} onClick={() => step(1)}>
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </div>
        <h2 aria-live="polite" className={`text-heading text-ink tabular-nums ${view === "day" ? "max-sm:sr-only" : ""}`}>
          {title}
        </h2>
        {standing === undefined || read.isPlaceholderData ? null : (
          <p className="text-body text-ink-muted max-sm:hidden">{`${formatCount(standing)} ${standing === 1 ? words.booking : words.bookings}`}</p>
        )}
        {span && (span.with_whom.length > 1 || who !== null) ? (
          <div role="group" aria-label={say("With whom")} className="flex flex-wrap gap-1.5 sm:ml-auto">
            <FilterChip label={say("Everyone")} active={who === null} onClick={() => setWho(null)} />
            {/* One chosen stays to be unchosen on days they have nobody. */}
            {[...new Set([...span.with_whom, ...(who === null ? [] : [who])])].map((name) => (
              <FilterChip key={name} label={name} active={who === name} onClick={() => setWho(name)} />
            ))}
          </div>
        ) : null}
      </div>
      {!span ? (
        <Panel>
          {read.error ? (
            <ProblemNotice what={say("{named} did not load.", { named: words.Bookings })} error={read.error} onRetry={() => void read.refetch()} />
          ) : (
            <Skeleton rows={7} label={say("Loading {bookings}", { bookings: words.bookings })} />
          )}
        </Panel>
      ) : (
        <div aria-busy={read.isPlaceholderData} className={`space-y-3 ${read.isPlaceholderData ? "opacity-60" : ""}`}>
          <ReadAgainFailed what={say("{named} did not load.", { named: words.Bookings })} read={read} />
          {view === "month" ? (
            <>
              <MonthGrid
                span={span}
                month={day}
                today={today}
                onDay={(next) => {
                  onDay(next);
                  if (!phone) onView("day");
                }}
              />
              {phone ? <DayUnder {...{ span, day, today, words }} onOpen={acts.onOpen} onAll={() => onView("day")} /> : null}
            </>
          ) : (
            <TimeGrid
              // Drawn anew once its own days are read, so that it opens at their hours.
              key={`${view}:${days[0]}:${read.isPlaceholderData}`}
              {...{ span, days, today, now, acts, moving }}
              onMoving={setMoving}
              onMove={move}
              moveStatus={moved.status}
              onDay={(next) => {
                onDay(next);
                onView("day");
              }}
              onAdd={onAdd}
            />
          )}
        </div>
      )}
      <div className="sm:hidden">
        <ColourKey />
      </div>
    </div>
  );
}

/** The day pressed on a phone's month. */
function DayUnder({
  span,
  day,
  today,
  words,
  onOpen,
  onAll,
}: {
  span: AppointmentSpan;
  day: ISODate;
  today: ISODate;
  words: OwnWords;
  onOpen: (item: Appointment) => void;
  onAll: () => void;
}) {
  const items = span.items.filter((item) => dayOf(item.starts_at) === day);
  const about = span.days.find((one) => one.day === day);
  const total = about?.total ?? 0;
  const rest = total + (about?.cancelled ?? 0) - items.length;
  if (items.length === 0) return <p className="px-0.5 text-body text-ink-muted">{say("No {bookings} {day}", { bookings: words.bookings, day: dayInside(day, today) })}</p>;
  return (
    <section aria-label={dayFirst(day, today)}>
      <h3 className="px-0.5 pb-2 text-body font-semibold text-ink">{`${dayFirst(day, today)}: ${formatCount(total)} ${total === 1 ? words.booking : words.bookings}`}</h3>
      <ul data-place="sea" className="divide-y divide-line rounded-card border border-line bg-surface">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => onOpen(item)}
              className="press flex w-full items-center gap-3 px-4 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset"
            >
              <span aria-hidden className={`h-9 w-1 shrink-0 rounded-full ${LOOKS[lookOf(item)].bar}`} />
              <span className="w-18 shrink-0 text-body text-ink tabular-nums">{timeOf(item.starts_at)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-semibold text-ink">{whoOf(item)}</span>
                <span className="block truncate text-meta text-ink-muted">{[item.with_whom, standingOf(item, day, today).chip].filter(Boolean).join(". ")}</span>
              </span>
            </button>
          </li>
        ))}
        {rest > 0 ? (
          <li className="px-4 py-2.5">
            <button type="button" onClick={onAll} className="text-body font-semibold text-brand-strong">
              {say("{rest} more", { rest })}
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** Minutes after midnight in India, kept up to date. */
function useNow(): number {
  const read = () => minuteOf(new Date().toISOString());
  const [now, setNow] = useState(read);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(read()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
