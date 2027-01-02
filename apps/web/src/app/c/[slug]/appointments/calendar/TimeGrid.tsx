"use client";

import { Check } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type PointerEventHandler } from "react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import type { ISODate } from "@/components/arc/ist-dates";
import { Popover } from "@/components/arc/popover";
import { StatusPill } from "@/components/console/statusPill";
import type { Appointment, AppointmentSpan } from "@/lib/api/appointments";
import { istInputToInstant } from "@/lib/istTime";
import { say } from "@/lib/words/say";

import { dayFirst, dayOf, standingOf, timeOf, whoOf } from "../appointmentWords";
import { LOOKS, clockOf, hoursShown, lengthOf, lookOf, placed, shutParts, timeWords } from "./blocks";
import { useDrag, type Moving } from "./useDrag";

/** How tall an hour is, in pixels: half an hour holds a name and a line under it. */
const HOUR = 64;
/** Room above the first hour for its own name. */
const TOP = 12;
const DAY_NAME = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short" });
const shortDay = (day: ISODate) => DAY_NAME.format(new Date(`${day}T00:00:00Z`));
/** "9 am": a whole hour down the side needs no ":00". */
const hourName = (hour: number) => timeWords((hour % 24) * 60).replace(":00", "");

/** What can be done to a booking from its card. */
export interface CardActs {
  mayMark: boolean;
  mayWrite: boolean;
  onArrived: (item: Appointment) => void;
  onChangeTime: (item: Appointment) => void;
  onOpen: (item: Appointment) => void;
}

/** One day or seven, hour by hour. */
export function TimeGrid({
  span,
  days,
  today,
  now,
  acts,
  moving,
  onMoving,
  onMove,
  moveStatus,
  onDay,
  onAdd,
}: {
  span: AppointmentSpan;
  days: readonly ISODate[];
  today: ISODate;
  /** Minutes after midnight, for the line across today. */
  now: number;
  acts: CardActs;
  /** One let go at another time, until that is agreed. */
  moving: Moving | null;
  onMoving: (moving: Moving | null) => void;
  onMove: () => void;
  moveStatus: FeedbackStatus;
  onDay?: (day: ISODate) => void;
  /** Null where this person adds nobody. */
  onAdd: ((day: ISODate, time: string) => void) | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const columns = useRef(new Map<ISODate, HTMLElement>());
  const shown = span.days.filter((day) => days.includes(day.day));
  const items = span.items.filter((item) => days.includes(dayOf(item.starts_at)));
  const hours = hoursShown(shown, items);
  const [first, last] = hours;
  const rows = Array.from({ length: last - first }, (_, at) => first + at);
  const top = (minute: number) => ((minute - first * 60) / 60) * HOUR;
  const { held, take, wasCarried } = useDrag({ box, columns, hour: HOUR, hours, onDrop: onMoving });
  const ghost = held ?? moving;
  const wide = days.length > 1;

  // Two hours and a half before now, so that who is here and who is next are both seen.
  const start = days.includes(today) ? now - 150 : first * 60;
  useEffect(() => {
    box.current?.scrollTo?.({ top: Math.max(0, top(start)) });
    // Once, where it opens: a later read must not move the page under a hand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const grid = { gridTemplateColumns: `3.75rem repeat(${days.length}, minmax(0, 1fr))` };
  const passed = (day: ISODate, minute: number) => day < today || (day === today && minute <= now);
  return (
    <div data-place="sea" className="overflow-hidden rounded-card border border-line bg-surface">
      {wide ? (
        <div className="grid border-b border-line" style={grid}>
          <span />
          {days.map((day) => (
            <button
              key={day}
              type="button"
              aria-label={dayFirst(day, today)}
              onClick={() => onDay?.(day)}
              className="press flex flex-col items-center gap-0.5 border-l border-line py-2 hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset"
            >
              <span className={`text-meta ${day === today ? "font-semibold text-brand-strong" : "text-ink-muted"}`}>{shortDay(day)}</span>
              <span className={`grid size-8 place-items-center rounded-full text-heading tabular-nums ${day === today ? "bg-action text-on-action" : "text-ink"}`}>
                {Number(day.slice(8))}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <div ref={box} className="max-h-[38rem] overflow-y-auto overscroll-contain">
        <div className="grid" style={{ ...grid, height: rows.length * HOUR + TOP, paddingTop: TOP }}>
          <div aria-hidden className="relative">
            {rows.map((hour) => (
              <span key={hour} className="absolute right-2 -translate-y-1/2 text-meta whitespace-nowrap text-ink-muted tabular-nums" style={{ top: top(hour * 60) }}>
                {hourName(hour)}
              </span>
            ))}
          </div>
          {days.map((day) => {
            const about = shown.find((one) => one.day === day);
            return (
              <section
                key={day}
                aria-label={dayFirst(day, today)}
                ref={(element) => {
                  if (element) columns.current.set(day, element);
                  else columns.current.delete(day);
                }}
                className="relative border-l border-line"
              >
                {(about ? shutParts(about, hours) : []).map((part) => (
                  <span key={part.from} aria-hidden className="absolute inset-x-0 bg-ink/[0.035]" style={{ top: top(part.from), height: top(part.to) - top(part.from) }} />
                ))}
                {rows.map((hour) => (
                  // A quicker way for a pointer to what "Add" does; the keyboard and a reader have that button.
                  <button
                    key={hour}
                    type="button"
                    tabIndex={-1}
                    aria-hidden
                    data-slot-hour={hour}
                    disabled={!onAdd || passed(day, hour * 60 + 59)}
                    onClick={(event) => {
                      const half = event.nativeEvent.offsetY >= HOUR / 2 ? 30 : 0;
                      onAdd?.(day, clockOf(hour * 60 + (passed(day, hour * 60) ? 30 : half)));
                    }}
                    className="absolute inset-x-0 border-t border-line/80 enabled:hover:bg-brand/[0.05]"
                    style={{ top: top(hour * 60), height: HOUR }}
                  />
                ))}
                {about?.closed ? <p className="pointer-events-none absolute inset-x-0 top-3 text-center text-meta text-ink-muted">{say("Closed")}</p> : null}
                {placed(items.filter((item) => dayOf(item.starts_at) === day)).map((one) => (
                  <Block
                    key={one.item.id}
                    item={one.item}
                    today={today}
                    day={day}
                    acts={acts}
                    faded={ghost?.item.id === one.item.id}
                    wide={!wide}
                    tall={one.to - one.from >= 45}
                    style={{
                      top: top(one.from) + 1,
                      height: ((one.to - one.from) / 60) * HOUR - 2,
                      left: `calc(${(one.lane / one.lanes) * 100}% + 2px)`,
                      width: `calc(${100 / one.lanes}% - 4px)`,
                    }}
                    onTake={acts.mayWrite && mayMove(one.item) ? take(one.item) : undefined}
                    wasCarried={wasCarried}
                  />
                ))}
                {ghost?.day === day ? (
                  <Ghost
                    moving={ghost}
                    asks={held === null}
                    passed={passed(day, ghost.minute)}
                    today={today}
                    style={{ top: top(ghost.minute), height: (lengthOf(ghost.item) / 60) * HOUR }}
                    status={moveStatus}
                    onMove={onMove}
                    onKeep={() => onMoving(null)}
                  />
                ) : null}
                {day === today && now >= first * 60 && now < last * 60 ? (
                  <span aria-hidden className="pointer-events-none absolute inset-x-0 z-sticky h-0.5 bg-chart-danger" style={{ top: top(now) }}>
                    <span className="absolute -top-[5px] -left-[6px] size-3 rounded-full bg-chart-danger" />
                  </span>
                ) : null}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const mayMove = (item: Appointment) => item.state !== "arrived" && item.state !== "cancelled";

/** When `moving` puts it, for the server. */
export const movedTo = ({ day, minute }: Moving): string => istInputToInstant(`${day}T${clockOf(minute)}`)!;

function Block({
  item,
  day,
  today,
  acts,
  faded,
  wide,
  tall,
  style,
  onTake,
  wasCarried,
}: {
  item: Appointment;
  day: ISODate;
  today: ISODate;
  acts: CardActs;
  faded: boolean;
  /** One day is shown, so a booking has room for how it stands. */
  wide: boolean;
  tall: boolean;
  style: CSSProperties;
  onTake?: PointerEventHandler<HTMLElement>;
  wasCarried: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const look = LOOKS[lookOf(item)];
  const { tone, chip, note } = standingOf(item, day, today);
  const who = whoOf(item);
  const time = timeOf(item.starts_at);
  const then = (act: (item: Appointment) => void) => () => {
    setOpen(false);
    act(item);
  };
  return (
    <Popover
      label={who}
      open={open}
      onOpenChange={setOpen}
      side="right"
      align="start"
      toRead
      className="w-[min(22rem,calc(100vw-1.5rem))] p-4"
      trigger={
        <button
          type="button"
          aria-label={[who, `${dayFirst(day, today)}, ${time}`, item.with_whom, chip].filter(Boolean).join(". ")}
          onPointerDown={onTake}
          onClick={(event) => {
            if (wasCarried()) event.preventDefault();
          }}
          className={`press absolute z-raised flex overflow-hidden rounded-lg text-left text-meta leading-tight select-none hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong ${look.block} ${faded ? "opacity-45" : ""}`}
          style={style}
        >
          <span aria-hidden className={`w-1 shrink-0 ${look.bar}`} />
          <span className={`min-w-0 flex-1 px-1.5 ${tall ? "py-1" : "self-center"}`}>
            <span className="block truncate font-semibold">{who}</span>
            {tall || wide ? <span className="block truncate">{[[time, item.with_whom].filter(Boolean).join(", "), wide ? chip : null].filter(Boolean).join(". ")}</span> : null}
          </span>
        </button>
      }
    >
      <p className="text-heading text-ink [overflow-wrap:anywhere]">{who}</p>
      <p className="mt-0.5 text-body text-ink-muted tabular-nums">
        {`${dayFirst(day, today)}, ${time} – ${timeOf(item.ends_at)}`}
        {item.with_whom ? <span className="block [overflow-wrap:anywhere]">{item.with_whom}</span> : null}
      </p>
      <p className="mt-2.5 flex flex-wrap items-center gap-2 text-meta text-ink-muted">
        <StatusPill tone={tone} wrap>
          {chip}
        </StatusPill>
        {note}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {acts.mayMark && mayMove(item) && day <= today ? (
          <ActionButton variant="primary-sm" onClick={then(acts.onArrived)}>
            <Check aria-hidden className="size-4" />
            {say("Arrived")}
          </ActionButton>
        ) : null}
        {acts.mayWrite && mayMove(item) ? (
          <ActionButton variant="secondary-sm" onClick={then(acts.onChangeTime)}>
            {say("Change time")}
          </ActionButton>
        ) : null}
        <ActionButton variant="secondary-sm" onClick={then(acts.onOpen)}>
          {say("Open")}
        </ActionButton>
      </div>
    </Popover>
  );
}

/** Where it is held, and then the question: nothing changes until the owner says so, because the
 *  reminders they get follow the new time. */
function Ghost({
  moving,
  asks,
  passed,
  today,
  style,
  status,
  onMove,
  onKeep,
}: {
  moving: Moving;
  asks: boolean;
  passed: boolean;
  today: ISODate;
  style: CSSProperties;
  status: FeedbackStatus;
  onMove: () => void;
  onKeep: () => void;
}) {
  const who = whoOf(moving.item);
  const face = (
    <button
      type="button"
      aria-label={`${who}, ${dayFirst(moving.day, today)}, ${timeWords(moving.minute)}`}
      className={`absolute inset-x-0.5 z-sticky flex flex-col justify-center overflow-hidden rounded-lg border-2 border-brand-strong bg-surface px-2 text-left text-meta leading-tight text-brand-strong shadow-raised ${asks ? "" : "pointer-events-none"}`}
      style={style}
    >
      <span className="truncate font-semibold">{who}</span>
      <span className="truncate tabular-nums">{timeWords(moving.minute)}</span>
    </button>
  );
  if (!asks) return face;
  const from = moving.item.starts_at;
  return (
    <Popover
      label={say("Move {who}?", { who })}
      open
      onOpenChange={(open) => !open && status !== "pending" && onKeep()}
      side="left"
      align="start"
      className="w-[min(18rem,calc(100vw-1.5rem))] p-4"
      trigger={face}
    >
      <p className="text-heading text-ink [overflow-wrap:anywhere]">{say("Move {who}?", { who })}</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body tabular-nums">
        <dt className="text-ink-muted">{say("From")}</dt>
        <dd className="text-ink-muted line-through">{`${dayFirst(dayOf(from), today)}, ${timeOf(from)}`}</dd>
        <dt className="text-ink-muted">{say("To")}</dt>
        <dd className="font-semibold text-ink">{`${dayFirst(moving.day, today)}, ${timeWords(moving.minute)}`}</dd>
      </dl>
      {passed ? <p className="mt-2 text-body text-warn">{say("Its time has passed.")}</p> : null}
      <div className="mt-4 flex gap-2">
        {passed ? null : (
          <ActionButton variant="primary-sm" status={status} pendingLabel={say("Moving…")} onClick={onMove}>
            {say("Move")}
          </ActionButton>
        )}
        <ActionButton variant="secondary-sm" disabled={status === "pending"} onClick={onKeep}>
          {say("Keep it")}
        </ActionButton>
      </div>
    </Popover>
  );
}
