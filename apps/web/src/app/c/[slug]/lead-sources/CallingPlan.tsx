"use client";

import { Lock, PhoneOutgoing, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { todayIST } from "@/components/arc/ist-dates";
import { RadioGroup } from "@/components/arc/radio-group";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { TEXT_ACTION } from "@/components/console/section";
import { WholeFigures } from "@/components/console/rowValue";
import {
  Disclosure,
  FIELD_HINT,
  FIELD_INLINE,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  istDateToInstant,
} from "@/components/ui";
import type { LeadCalling, LeadCallingInput } from "@/lib/api/leadCalling";
import { useClientRealm } from "@/lib/api/session";
import { clockRange, clockWords } from "@/lib/clock";
import { fieldsOntoLatest, rowsOntoLatest } from "@/lib/ontoLatest";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { withSaved } from "@/lib/withSaved";
import { useOwnWords } from "@/lib/api/ownWords";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

import { CALLING_HOURS_ANCHOR, CALLING_PLAN_ID, openCallingHours } from "./callingHours";

type Plan = LeadCallingInput;
type Weekday = NonNullable<Plan["days"]>[number];
type AfterHours = NonNullable<Plan["after_hours"]>;

const DAYS: { key: Weekday; short: string; long: string }[] = [
  { key: "mon", short: "Mon", long: "Monday" },
  { key: "tue", short: "Tue", long: "Tuesday" },
  { key: "wed", short: "Wed", long: "Wednesday" },
  { key: "thu", short: "Thu", long: "Thursday" },
  { key: "fri", short: "Fri", long: "Friday" },
  { key: "sat", short: "Sat", long: "Saturday" },
  { key: "sun", short: "Sun", long: "Sunday" },
];

/** A holiday is a calendar day in India (D-709), read the same whatever zone the viewer's laptop is in. */
function holidayLabel(day: string): string {
  const instant = istDateToInstant(day);
  if (!instant) return day;
  return new Date(instant).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const AFTER_HOURS: { value: AfterHours; label: string; hint: string }[] = [
  { value: "next_open", label: "Call when you open", hint: "The first minute of your next calling hours." },
  { value: "open_plus_3h", label: "Call 3 hours after you open", hint: "Mornings stay free for new people." },
  { value: "next_day", label: "Call the next day", hint: "At opening on your next calling day." },
  { value: "hold", label: "Hold them for me", hint: "They wait for you to choose." },
];

/** How long a call-back that could not go out at its time is still tried, in minutes. */
const GRACE_CHOICES = [30, 60, 90, 120, 180, 240, 360] as const;
/** How many days later a caller who named no time is rung back. */
const DEFAULT_DAY_CHOICES = [1, 2, 3, 4, 5, 6, 7] as const;

function graceWords(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

function laterWords(days: number): string {
  return days === 1 ? "The next day" : `${days} days later`;
}

/** `LeadCallingIn.holidays`' limit. */
const HOLIDAYS_MAX = 60;

/** `09:00:00` (the API) as `09:00` (the time input), and back. */
const hhmm = (value: string | undefined) => (value ?? "").slice(0, 5);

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
    days: days.length === 0 ? mine.days : DAYS.map((day) => day.key).filter((day) => days.includes(day)),
    holidays: rowsOntoLatest(base.holidays ?? [], mine.holidays ?? [], latest.holidays ?? [], itself).sort(),
  };
}

/**
 * Every quarter hour the window allows, and the saved time when it is another one. A list and not
 * a time box, which the browser writes as "09:00 AM" beside our own "9am".
 */
function timeChoices(from: string, to: string, saved: string): string[] {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const times = [saved];
  for (let at = minutes(from); at <= minutes(to); at += 15)
    times.push(`${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`);
  return [...new Set(times)].sort();
}

/** "9am to 7pm · Mon to Sat": the days only when some are off, or a closed row hides that nobody calls on Sunday. */
function whenWords(plan: Plan): string {
  const hours = clockRange(plan.hours_start ?? "", plan.hours_end ?? "");
  const on = DAYS.filter((day) => (plan.days ?? []).includes(day.key));
  if (on.length === 0 || on.length === DAYS.length) return hours;
  const first = DAYS.indexOf(on[0]);
  const inARow = on.length > 2 && on.every((day, index) => DAYS[first + index] === day);
  return `${hours} · ${inARow ? `${on[0].short} to ${on[on.length - 1].short}` : on.map((day) => day.short).join(", ")}`;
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

/**
 * One part of the plan as a folded row whose closed face says what it is set to
 * ("When to call · Straight away · 9am to 7pm"). Five open groups made this card the whole
 * phone screen, burying the lead sources under it (critique-information-density:
 * progressive disclosure). Native `<details>`, so every field stays mounted and a
 * half-made change survives folding.
 */
function Group({
  title,
  status,
  hint,
  open = false,
  children,
}: {
  title: string;
  status: ReactNode;
  hint?: string;
  open?: boolean;
  children: ReactNode;
}) {
  // Read once at mount: following `open` afterwards would fold the row shut under the
  // person's cursor the moment they fixed the problem that opened it.
  const [startOpen] = useState(open);
  return (
    <Disclosure variant="row" headingLevel={3} title={title} status={status} defaultOpen={startOpen}>
      <fieldset>
        <legend className="sr-only">{title}</legend>
        {hint && <p className="mb-3 text-meta text-ink-muted">{hint}</p>}
        <div className="space-y-3">{children}</div>
      </fieldset>
    </Disclosure>
  );
}

const ROW = { id: CALLING_PLAN_ID, tone: "test", icon: PhoneOutgoing } as const;
const rowTitle = (people: string) => `How new ${people} are called`;

/**
 * The account's calling hours, for the whole business (founder decision 10, D-716). New
 * leads and every campaign that sets none of its own call inside them.
 *
 * When to call, what happens after hours, call-backs, and machines. Which agent calls a new lead, the
 * wait and the retries are the "Call new leads" Follow-up's (D-940). The rules nobody can
 * switch off close the card in the server's own words.
 */
export function CallingPlan({
  plan,
  shown,
  canWrite,
  refusal,
  saveStatus,
  saveError,
  savedAgents,
  onSave,
  onReload,
}: {
  plan: { data?: LeadCalling; isLoading: boolean; error: unknown; refetch: () => unknown };
  /** False while the page holds its panels back behind one waiting box. */
  shown: boolean;
  canWrite: boolean;
  refusal: string | null;
  /** The save's state from the screen's `useActionFeedback`. */
  saveStatus: FeedbackStatus;
  saveError: unknown;
  savedAgents: number | null;
  /** Save the plan; `onSaved` hears the plan as it was stored. */
  onSave: (next: Plan, onSaved: (stored: LeadCalling) => void) => void;
  /** Read the plan again and drop the refusal: what "Load the latest" puts the changes onto.
   *  Rejects when it cannot be read. */
  onReload: () => Promise<LeadCalling>;
}) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const [draft, setDraft] = useState<Plan | null>(null);
  // The saved plan the draft began from. A save names its digest, so it moves only when the draft
  // takes in a newer plan: never under a half-made change, or saving that would write over
  // somebody else's as if it had been seen.
  const [began, setBegan] = useState<LeadCalling | null>(null);

  /* The draft follows the saved plan only while nothing in it is unsaved. The plan's own read
     changes for other reasons too (a Follow-up paused, a save made in another tab), and each of
     them once put back the hours somebody was in the middle of changing. */
  useEffect(() => {
    if (!plan.data || plan.data === began) return;
    const next = toInput(plan.data);
    const untouched = draft === null || began === null || same(draft, toInput(began));
    if (!untouched && !same(draft, next)) return;
    setBegan(plan.data);
    setDraft(next);
  }, [plan.data, began, draft]);

  const saved = plan.data ? toInput(plan.data) : null;
  const dirty = draft !== null && saved !== null && JSON.stringify(draft) !== JSON.stringify(saved);
  useUnsavedGuard(dirty);

  // Sent here to change the hours (`CALLING_HOURS_ANCHOR`).
  const drawn = shown && draft !== null;
  useEffect(() => {
    if (drawn && window.location.hash === `#${CALLING_HOURS_ANCHOR}`) openCallingHours();
  }, [drawn]);

  if (plan.isLoading || (!draft && !plan.error)) {
    return (
      <FoldSection {...ROW} title={rowTitle(own.people)}>
        <Skeleton rows={8} />
      </FoldSection>
    );
  }
  if (!plan.data || !draft) {
    return (
      <FoldSection {...ROW} title={rowTitle(own.people)} value={NOT_LOADED()}>
        <ProblemNotice what="Your calling plan did not load." error={plan.error} onRetry={() => void plan.refetch()} />
      </FoldSection>
    );
  }

  const windowStart = hhmm(plan.data.window_start);
  const windowEnd = hhmm(plan.data.window_end);
  const problem = problemOf(draft, windowStart, windowEnd);
  const set = (patch: Partial<Plan>) => setDraft({ ...draft, ...patch });
  const submit = () =>
    onSave({ ...draft, expected_digest: began?.digest }, (stored) => {
      setBegan(stored);
      // Changed again while it saved: that is still to be saved, from the plan just stored.
      setDraft((now) => (now === null || same(now, draft) ? toInput(stored) : now));
    });
  const discard = () => {
    setBegan(plan.data!);
    setDraft(toInput(plan.data!));
  };
  const loadLatest = async () => {
    const latest = await onReload();
    setDraft((now) => (now && began ? ontoLatest(toInput(began), now, toInput(latest)) : now));
    setBegan(latest);
  };
  const days = draft.days ?? [];
  const holidays = draft.holidays ?? [];
  const afterHoursLabel = AFTER_HOURS.find((o) => o.value === draft.after_hours)?.label ?? "";
  const newLeads = plan.data.new_leads_follow_up;

  // Folded, the row still says what is wrong or not finished inside it, the most pressing first.
  const waits = problem
    ? "Check the hours"
    : dirty
      ? "Not saved"
      : newLeads && newLeads.status !== "live"
        ? `New ${own.people} not called`
        : plan.data.trial_notice
          ? "Test calls only"
          : undefined;

  return (
    <FoldSection {...ROW} title={rowTitle(own.people)} value={<WholeFigures>{`${whenWords(draft)}, ${afterHoursLabel.toLowerCase()}`}</WholeFigures>} aside={waits}>
      <form
        className="space-y-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!problem && canWrite) submit();
        }}
      >
        {plan.data.trial_notice && (
          <NoticeBox tone="warn" title="Free trial: test calls only">
            {plan.data.trial_notice} Calling starts when you go live.
          </NoticeBox>
        )}

        {newLeads && newLeads.status !== "live" && (
          <NoticeBox
            tone="warn"
            title={`${newLeads.name} is ${newLeads.status === "paused" ? "paused" : "off"}`}
            action={
              <Link href={href(`/c/${session.orgSlug}/follow-ups/${newLeads.id}`)} className={SECONDARY_BUTTON_SM}>
                Switch it back on
              </Link>
            }
          >
            New {own.people} are saved but not called.
          </NoticeBox>
        )}

        {/* Each row is as wide as the panel and keeps its own padding, so its words stand on the
            heading's edge. */}
        <div className="-mx-(--panel-x,1.25rem) divide-y divide-line border-y border-line">
        <Group
          title="When to call"
          status={whenWords(draft)}
          hint="Campaigns use these too, unless one sets its own."
          open={problem !== null}
        >
          <div>
            <span className={FIELD_LABEL} id="calling-hours-label">
              Calling hours (Indian time)
            </span>
            <div className="mt-1 flex flex-wrap items-center gap-2" aria-labelledby="calling-hours-label">
              <select
                id={CALLING_HOURS_ANCHOR}
                aria-label="Start calling at"
                className={FIELD_INLINE}
                value={draft.hours_start ?? ""}
                disabled={!canWrite}
                aria-invalid={problem ? true : undefined}
                aria-describedby="calling-hours-hint"
                onChange={(event) => set({ hours_start: event.target.value })}
              >
                {timeChoices(windowStart, windowEnd, draft.hours_start ?? "").map((time) => (
                  <option key={time} value={time}>
                    {clockWords(time)}
                  </option>
                ))}
              </select>
              <span className="text-body text-ink-muted">to</span>
              <select
                aria-label="Stop calling at"
                className={FIELD_INLINE}
                value={draft.hours_end ?? ""}
                disabled={!canWrite}
                aria-invalid={problem ? true : undefined}
                aria-describedby="calling-hours-hint"
                onChange={(event) => set({ hours_end: event.target.value })}
              >
                {timeChoices(windowStart, windowEnd, draft.hours_end ?? "").map((time) => (
                  <option key={time} value={time}>
                    {clockWords(time)}
                  </option>
                ))}
              </select>
            </div>
            <span id="calling-hours-hint" className={problem ? "mt-1 block text-meta text-danger" : FIELD_HINT}>
              {problem ?? `Between ${clockWords(windowStart)} and ${clockWords(windowEnd)} only.`}
            </span>
          </div>

          <fieldset>
            <legend className={FIELD_LABEL}>Calling days</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {DAYS.map((day) => {
                const on = days.includes(day.key);
                return (
                  <label
                    key={day.key}
                    className={`press flex cursor-pointer items-center rounded-md border px-2.5 py-1 text-sm touch:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-app ${
                      on ? "border-brand bg-brand-soft text-brand-strong" : "border-line text-ink-muted"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={on}
                      disabled={!canWrite || (on && days.length === 1)}
                      aria-label={day.long}
                      onChange={() =>
                        set({
                          days: on
                            ? days.filter((d) => d !== day.key)
                            : DAYS.map((d) => d.key).filter((d) => d === day.key || days.includes(d)),
                        })
                      }
                    />
                    {day.short}
                  </label>
                );
              })}
            </div>
            <span className={FIELD_HINT}>At least one day stays on.</span>
          </fieldset>

          <div>
            {/* The day pressed is the day added: a second button left a chosen day out of the save. */}
            <DatePicker
              label="Holidays (no calls)"
              placeholder="Add a holiday"
              value={null}
              onChange={(day) => {
                if (!day || holidays.includes(day)) return;
                // Most businesses are shut on a holiday, so the first one ticks the box under it,
                // where it is seen before the save.
                set({
                  holidays: [...holidays, day].sort(),
                  ...(holidays.length === 0 ? { tell_callers_closed: true } : {}),
                });
              }}
              min={todayIST()}
              isDisabled={(day) => holidays.includes(day)}
              disabled={!canWrite || holidays.length >= HOLIDAYS_MAX}
            />
            {holidays.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Holidays">
                {holidays.map((day) => (
                  <li
                    key={day}
                    className="flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-meta text-ink"
                  >
                    {holidayLabel(day)}
                    <button
                      type="button"
                      aria-label={`Remove ${holidayLabel(day)}`}
                      disabled={!canWrite}
                      className="rounded p-0.5 text-ink-faint hover:text-ink disabled:cursor-not-allowed disabled:hover:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 touch:min-w-11"
                      onClick={() => set({ holidays: holidays.filter((d) => d !== day) })}
                    >
                      <X aria-hidden className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <span className={FIELD_HINT}>None added.</span>
            )}
            {holidays.length > 0 ? (
              <label className="mt-3 flex items-start gap-2.5 text-body text-ink">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-brand-strong touch:h-5 touch:w-5"
                  checked={draft.tell_callers_closed ?? false}
                  disabled={!canWrite}
                  onChange={(event) => set({ tell_callers_closed: event.target.checked })}
                />
                <span>
                  We are closed on these days
                  <span className="block text-meta text-ink-muted">
                    Your agents tell callers so, and put nobody through to you.
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        </Group>

        <Group title={`${own.People} who come after hours`} status={afterHoursLabel}>
          <RadioGroup
            label={<span className="sr-only">{`${own.People} who come after hours`}</span>}
            name="after-hours"
            options={AFTER_HOURS}
            value={draft.after_hours ?? null}
            disabled={!canWrite}
            onChange={(next) => {
              const choice = AFTER_HOURS.find((option) => option.value === next);
              if (choice) set({ after_hours: choice.value });
            }}
          />
        </Group>

        <Group
          title="Call-backs"
          status={`${laterWords(draft.callback_default_days ?? 1)} · ${graceWords(draft.callback_grace_minutes ?? 120)}`}
        >
          <label className="block">
            <span className={FIELD_LABEL}>When someone asks to talk again but names no time</span>
            <select
              className={`${FIELD_INLINE} mt-1 block`}
              value={draft.callback_default_days ?? 1}
              disabled={!canWrite}
              onChange={(event) => set({ callback_default_days: Number(event.target.value) })}
            >
              {withSaved(DEFAULT_DAY_CHOICES, draft.callback_default_days ?? 1).map((days) => (
                <option key={days} value={days}>
                  {laterWords(days)}
                </option>
              ))}
            </select>
            <span className={FIELD_HINT}>At the hour they answered, inside your hours.</span>
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>If a call-back cannot go out on time, keep trying for</span>
            <select
              className={`${FIELD_INLINE} mt-1 block`}
              value={draft.callback_grace_minutes ?? 120}
              disabled={!canWrite}
              onChange={(event) => set({ callback_grace_minutes: Number(event.target.value) })}
            >
              {withSaved(GRACE_CHOICES, draft.callback_grace_minutes ?? 120).map((minutes) => (
                <option key={minutes} value={minutes}>
                  {graceWords(minutes)}
                </option>
              ))}
            </select>
            <span className={FIELD_HINT}>After that Call-backs says it ran out of time, and why.</span>
          </label>
        </Group>

        <Group title="Answering machines" status={draft.detect_machines ? "Hang up" : "Keep talking"}>
          <ToggleSwitch
            label="Hang up if a machine answers"
            hint="For every call. Off: it talks to voicemail."
            checked={Boolean(draft.detect_machines)}
            disabled={!canWrite}
            onChange={(next) => set({ detect_machines: next })}
          />
        </Group>

        <Disclosure
          variant="row"
          headingLevel={3}
          title="Always applied"
          // Beside the title: the state goes under it on a phone, and a lock alone there says nothing.
          subtitle={<Lock role="img" aria-label="Cannot be changed" className="inline h-3.5 w-3.5 align-[-0.125em]" />}
        >
          <ul className="list-disc space-y-0.5 pl-5 text-meta text-ink-muted">
            {plan.data.always_applied.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </Disclosure>
        </div>

        {dirty && saveError != null && <ProblemNotice error={saveError} />}
        {dirty && isChangedElsewhere(saveError) && <LoadTheLatest onLoad={loadLatest} />}
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton
            type="submit"
            status={saveStatus}
            successLabel="Saved"
            disabled={!canWrite || (!dirty && saveStatus !== "success") || problem !== null}
            title={refusal ?? undefined}
          >
            Save
          </ActionButton>
          {dirty && saveStatus !== "pending" ? (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={discard}>
              Discard changes
            </button>
          ) : null}
          {problem ? (
            <button type="button" className={`${TEXT_ACTION} text-danger!`} onClick={openCallingHours}>
              Check the calling hours
            </button>
          ) : null}
          <span role="status" className="text-meta text-ink-muted">
            {!dirty && savedAgents !== null
              ? savedAgents > 0
                ? `Updating ${savedAgents === 1 ? "1 live agent" : `${savedAgents} live agents`}.`
                : ""
              : ""}
          </span>
        </div>
      </form>
    </FoldSection>
  );
}
