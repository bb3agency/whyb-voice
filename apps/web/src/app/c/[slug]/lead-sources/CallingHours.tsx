"use client";

import { Clock, Pencil } from "lucide-react";
import { useId } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { todayIST } from "@/components/arc/ist-dates";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { Drawer } from "@/components/console/drawer";
import { CardName, LightTile, TileFigure } from "@/components/console/lightCards";
import { PressPill } from "@/components/console/pressPill";
import { StatusPill } from "@/components/console/statusPill";
import { FIELD_HINT, FIELD_INLINE, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import type { LeadCalling } from "@/lib/api/leadCalling";
import { clockRange, clockWords } from "@/lib/clock";

import { DayLine, WeekDots } from "../campaigns/CallingPictures";
import { NOT_LOADED } from "../campaigns/FoldSection";
import { CALLING_DAYS, daysWords, inWeekOrder, minutesOf } from "../campaigns/callingWindow";

import { CALLING_HOURS_ANCHOR } from "./callingHours";
import { HolidayDays } from "./Holidays";
import { hhmm, type CallingDraft } from "./useCallingDraft";

/** When the saved plan calls. What is changed and not saved calls nobody yet, so it is only named. */
export function HoursTile({
  plan,
  failed,
  changed,
  refusal,
  onChange,
}: {
  plan: LeadCalling | undefined;
  failed: boolean;
  /** The hours, days or holidays are changed and not saved. */
  changed: boolean;
  refusal: string | null;
  onChange: () => void;
}) {
  const today = todayIST();
  return (
    <LightTile id={CALLING_HOURS_ANCHOR}>
      <CardName icon={Clock} place="green" heading="h2">
        When we call them
      </CardName>
      {plan ? (
        <>
          <TileFigure
            under={`${daysWords(plan.days) ?? "Every day"}${plan.holidays.some((day) => day >= today) ? " but your holidays" : ""}, India time`}
          >
            {clockRange(hhmm(plan.hours_start), hhmm(plan.hours_end))}
          </TileFigure>
          <div className="mt-4 space-y-3">
            <DayLine start={hhmm(plan.hours_start)} end={hhmm(plan.hours_end)} />
            <WeekDots days={plan.days} />
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-3 pt-4">
            <button
              type="button"
              className={`${SECONDARY_BUTTON} max-sm:w-full`}
              disabled={refusal !== null}
              title={refusal ?? undefined}
              aria-label="Change when we call"
              onClick={onChange}
            >
              <Pencil aria-hidden className="size-4" />
              Change
            </button>
            {changed ? <StatusPill tone="warn">Changes not saved</StatusPill> : null}
          </div>
        </>
      ) : failed ? (
        <TileFigure>{NOT_LOADED()}</TileFigure>
      ) : (
        <div className="mt-4">
          <Skeleton rows={4} />
        </div>
      )}
    </LightTile>
  );
}

/**
 * Every quarter hour the window allows, and the saved time when it is another one. A list and not
 * a time box, which the browser writes as "09:00 AM" beside our own "9am".
 */
function timeChoices(from: string, to: string, saved: string): string[] {
  const times = [saved];
  for (let at = minutesOf(from); at <= minutesOf(to); at += 15)
    times.push(`${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`);
  return [...new Set(times)].sort();
}

/**
 * The hours, days and holidays of the one calling plan. Its Save saves the whole plan, as the page's
 * does, and closing it keeps what was changed for that one.
 */
export function HoursDrawer({ plan, open, onClose }: { plan: CallingDraft; open: boolean; onClose: () => void }) {
  const hintId = useId();
  const labelId = useId();
  const { saved, draft, problem, canWrite, set } = plan;
  const [windowStart, windowEnd] = [hhmm(saved.window_start), hhmm(saved.window_end)];
  const days = draft.days ?? [];
  const time = (key: "hours_start" | "hours_end", label: string) => (
    <select
      aria-label={label}
      className={FIELD_INLINE}
      value={draft[key] ?? ""}
      disabled={!canWrite}
      aria-invalid={problem ? true : undefined}
      aria-describedby={hintId}
      onChange={(event) => set({ [key]: event.target.value })}
    >
      {timeChoices(windowStart, windowEnd, draft[key] ?? "").map((each) => (
        <option key={each} value={each}>
          {clockWords(each)}
        </option>
      ))}
    </select>
  );
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="When we call"
      description="Campaigns use these too, unless one sets its own."
      dirty={false}
      busy={plan.saveStatus === "pending"}
      footer={
        <>
          {plan.dirty && plan.saveStatus !== "pending" ? (
            <ActionButton variant="secondary" onClick={plan.discard}>
              Discard changes
            </ActionButton>
          ) : null}
          <ActionButton
            status={plan.saveStatus}
            successLabel="Saved"
            disabled={!canWrite || (!plan.dirty && plan.saveStatus !== "success") || problem !== null}
            onClick={() => plan.submit(onClose)}
          >
            Save
          </ActionButton>
        </>
      }
    >
      <div className="space-y-6">
        {plan.dirty && plan.saveError != null ? (
          <div className="space-y-3">
            <ProblemNotice error={plan.saveError} />
            {isChangedElsewhere(plan.saveError) ? <LoadTheLatest onLoad={plan.loadLatest} /> : null}
          </div>
        ) : null}
        <div role="group" aria-labelledby={labelId}>
          <span className={FIELD_LABEL} id={labelId}>
            Calling hours (Indian time)
          </span>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {time("hours_start", "Start calling at")}
            <span className="text-body text-ink-muted">to</span>
            {time("hours_end", "Stop calling at")}
          </div>
          <span id={hintId} className={problem ? "mt-1 block text-meta text-danger" : FIELD_HINT}>
            {problem ?? `Between ${clockWords(windowStart)} and ${clockWords(windowEnd)} only.`}
          </span>
        </div>
        <fieldset>
          <legend className={FIELD_LABEL}>Calling days</legend>
          <div data-place="green" className="mt-2 flex flex-wrap gap-2 rounded-card bg-(--place-tint) p-3.5">
            {CALLING_DAYS.map((day) => {
              const on = days.includes(day.key);
              return (
                <PressPill
                  key={day.key}
                  label={day.long}
                  pressed={on}
                  disabled={!canWrite || (on && days.length === 1)}
                  onPress={(next) => set({ days: next ? inWeekOrder([...days, day.key]) : days.filter((each) => each !== day.key) })}
                >
                  {day.short}
                </PressPill>
              );
            })}
          </div>
          <span className={FIELD_HINT}>At least one day stays on.</span>
        </fieldset>
        <div>
          <h3 className={FIELD_LABEL}>Holidays</h3>
          <div data-place="festival" className="mt-2 rounded-card bg-(--place-tint) px-3.5 pb-3.5 pt-px">
            <HolidayDays plan={plan} />
          </div>
        </div>
      </div>
    </Drawer>
  );
}
