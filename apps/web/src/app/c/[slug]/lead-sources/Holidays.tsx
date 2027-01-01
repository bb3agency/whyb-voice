"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";

import { Calendar } from "@/components/arc/calendar";
import { todayIST } from "@/components/arc/ist-dates";
import { Popover } from "@/components/arc/popover";
import { TEXT_ACTION } from "@/components/console/section";
import { istDateToInstant } from "@/components/ui";
import { useOwnWords } from "@/lib/api/ownWords";
import { ofAnotherYear } from "@/lib/istTime";

import type { CallingDraft } from "./useCallingDraft";

/** `LeadCallingIn.holidays`' limit. */
const HOLIDAYS_MAX = 60;

/** A holiday is a calendar day in India (D-709), read the same whatever zone the viewer's laptop is in. */
function dayWords(day: string, options: Intl.DateTimeFormatOptions): string {
  const instant = istDateToInstant(day);
  if (!instant) return day;
  return new Date(instant).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", ...options });
}

/**
 * The days nobody is called, to take away and add to, and whether the business is shut on them. They
 * stand on a card of their own and in the calling hours' drawer, and both change the one list.
 */
export function HolidayDays({ plan }: { plan: CallingDraft }) {
  const own = useOwnWords();
  const [open, setOpen] = useState(false);
  const { draft, canWrite, set } = plan;
  const holidays = draft.holidays ?? [];
  const closed = draft.tell_callers_closed ?? false;
  const add = (day: string) => {
    setOpen(false);
    if (holidays.includes(day)) return;
    // Most businesses are shut on a holiday, so the first one ticks the box under it, where it is seen
    // before the save.
    set({ holidays: [...holidays, day].sort(), ...(holidays.length === 0 ? { tell_callers_closed: true } : {}) });
  };
  return (
    <div className="mt-3.5 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {holidays.length > 0 ? (
          <ul className="contents" aria-label="Holidays">
            {holidays.map((day) => (
              <li key={day} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-surface pl-3.5 pr-1.5 text-body text-ink touch:min-h-11 touch:pr-0">
                {dayWords(day, ofAnotherYear(day) ? { year: "numeric" } : {})}
                <button
                  type="button"
                  aria-label={`Remove ${dayWords(day, { weekday: "short", year: "numeric" })}`}
                  disabled={!canWrite}
                  className="grid size-7 place-items-center rounded-full text-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:size-11"
                  onClick={() => set({ holidays: holidays.filter((each) => each !== day) })}
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-body text-ink-muted">None added.</span>
        )}
        <Popover
          label="Add a holiday"
          open={open}
          onOpenChange={setOpen}
          align="start"
          className="w-[min(20rem,calc(100vw-1rem))]"
          trigger={
            <button type="button" className={TEXT_ACTION} disabled={!canWrite || holidays.length >= HOLIDAYS_MAX}>
              <Plus aria-hidden className="size-4" />
              Add a day
            </button>
          }
        >
          <Calendar
            label="Add a holiday"
            selected={null}
            min={todayIST()}
            isDisabled={(day) => holidays.includes(day)}
            focusOnMount
            onSelect={add}
          />
        </Popover>
      </div>
      {holidays.length > 0 ? (
        <>
          <label className="flex items-start gap-2.5 text-body text-ink touch:min-h-11">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5"
              checked={closed}
              disabled={!canWrite}
              onChange={(event) => set({ tell_callers_closed: event.target.checked })}
            />
            We are closed on these days
          </label>
          {/* A call-back promised for one of these days still goes out, so this does not say "nobody". */}
          <p className="text-meta text-ink-muted">
            <span>{`No calls to new ${own.people}, and none from campaigns.`}</span>{" "}
            <span>
              {closed ? "Callers hear you are closed, and nobody is put through." : "Callers are not told you are closed."}
            </span>
          </p>
        </>
      ) : null}
    </div>
  );
}
