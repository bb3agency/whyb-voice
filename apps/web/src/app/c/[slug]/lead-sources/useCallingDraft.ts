"use client";

import { useEffect, useState } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import type { LeadCalling, LeadCallingInput } from "@/lib/api/leadCalling";
import { clockWords } from "@/lib/clock";
import { fieldsOntoLatest, rowsOntoLatest } from "@/lib/ontoLatest";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { inWeekOrder } from "../campaigns/callingWindow";

export type Plan = LeadCallingInput;

/** `09:00:00` (the API) as `09:00` (what the pickers hold). */
export const hhmm = (value: string | undefined) => (value ?? "").slice(0, 5);

function toInput(plan: LeadCalling): Plan {
  return {
    hours_start: hhmm(plan.hours_start),
    hours_end: hhmm(plan.hours_end),
    days: plan.days,
    holidays: plan.holidays,
    tell_callers_closed: plan.tell_callers_closed,
    after_hours: plan.after_hours,
    detect_machines: plan.detect_machines,
    callback_grace_minutes: plan.callback_grace_minutes,
    callback_default_days: plan.callback_default_days,
  };
}

const same = (a: Plan, b: Plan) => JSON.stringify(a) === JSON.stringify(b);

/** What was changed here put onto a plan somebody else saved: a day or a holiday each by itself. */
function ontoLatest(base: Plan, mine: Plan, latest: Plan): Plan {
  const itself = <T extends string>(day: T) => day;
  const days = rowsOntoLatest(base.days ?? [], mine.days ?? [], latest.days ?? [], itself);
  return {
    ...fieldsOntoLatest(base, mine, latest),
    // Each side may have switched off the days the other kept; a plan calls on one at least.
    days: days.length === 0 ? mine.days : inWeekOrder(days),
    holidays: rowsOntoLatest(base.holidays ?? [], mine.holidays ?? [], latest.holidays ?? [], itself).sort(),
  };
}

function problemOf(plan: Plan, windowStart: string, windowEnd: string): string | null {
  const start = plan.hours_start ?? "";
  const end = plan.hours_end ?? "";
  if (!start || !end) return "Enter both times.";
  if (start < windowStart || end > windowEnd) {
    return `Use times between ${clockWords(windowStart)} and ${clockWords(windowEnd)}.`;
  }
  if (start >= end) return "The end time must be after the start time.";
  return null;
}

export interface CallingDraft {
  /** The plan as it is saved. */
  saved: LeadCalling;
  /** The plan as it stands on the screen. */
  draft: Plan;
  dirty: boolean;
  /** Of what is not saved, some is the hours, days or holidays. */
  hoursChanged: boolean;
  /** What is wrong with the hours, if anything is. */
  problem: string | null;
  canWrite: boolean;
  /** Why this person cannot save, if they cannot. */
  refusal: string | null;
  saveStatus: FeedbackStatus;
  saveError: unknown;
  set: (patch: Partial<Plan>) => void;
  submit: (onSaved?: () => void) => void;
  discard: () => void;
  /** Puts what was changed here onto the newest plan. Rejects when that cannot be read. */
  loadLatest: () => Promise<void>;
}

/**
 * The one calling plan being edited, held over the page because its parts stand apart: hours, days and
 * holidays in a drawer, the rest on cards, and one Save for all of it. Null until the plan is read.
 */
export function useCallingDraft({
  plan,
  canWrite,
  refusal,
  saveStatus,
  saveError,
  onSave,
  onReload,
}: {
  plan: LeadCalling | undefined;
  canWrite: boolean;
  refusal: string | null;
  /** The save's state from the screen's `useActionFeedback`. */
  saveStatus: FeedbackStatus;
  saveError: unknown;
  /** Save the plan; `onSaved` hears the plan as it was stored. */
  onSave: (next: Plan, onSaved: (stored: LeadCalling) => void) => void;
  /** Read the plan again and drop the refusal. Rejects when it cannot be read. */
  onReload: () => Promise<LeadCalling>;
}): CallingDraft | null {
  const [draft, setDraft] = useState<Plan | null>(null);
  // The saved plan the draft began from. A save names its digest, so it moves only when the draft
  // takes in a newer plan: never under a half-made change, or saving that would write over
  // somebody else's as if it had been seen.
  const [began, setBegan] = useState<LeadCalling | null>(null);

  /* The draft follows the saved plan only while nothing in it is unsaved. The plan's own read
     changes for other reasons too (a Follow-up paused, a save made in another tab), and each of
     them once put back the hours somebody was in the middle of changing. */
  useEffect(() => {
    if (!plan || plan === began) return;
    const next = toInput(plan);
    const untouched = draft === null || began === null || same(draft, toInput(began));
    if (!untouched && !same(draft, next)) return;
    setBegan(plan);
    setDraft(next);
  }, [plan, began, draft]);

  const dirty = draft !== null && plan !== undefined && !same(draft, toInput(plan));
  useUnsavedGuard(dirty);

  if (!plan || !draft) return null;
  const problem = problemOf(draft, hhmm(plan.window_start), hhmm(plan.window_end));
  return {
    saved: plan,
    draft,
    dirty,
    hoursChanged: (["hours_start", "hours_end", "days", "holidays"] as const).some(
      (key) => JSON.stringify(draft[key]) !== JSON.stringify(toInput(plan)[key]),
    ),
    problem,
    canWrite,
    refusal,
    saveStatus,
    saveError,
    set: (patch) => setDraft({ ...draft, ...patch }),
    submit: (onSaved) => {
      if (problem || !canWrite) return;
      onSave({ ...draft, expected_digest: began?.digest }, (stored) => {
        setBegan(stored);
        // Changed again while it saved: that is still to be saved, from the plan just stored.
        setDraft((now) => (now === null || same(now, draft) ? toInput(stored) : now));
        onSaved?.();
      });
    },
    discard: () => {
      setBegan(plan);
      setDraft(toInput(plan));
    },
    loadLatest: async () => {
      const latest = await onReload();
      setDraft((now) => (now && began ? ontoLatest(toInput(began), now, toInput(latest)) : now));
      setBegan(latest);
    },
  };
}
