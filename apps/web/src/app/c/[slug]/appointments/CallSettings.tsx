"use client";

import Link from "next/link";
import { Bell, Clock, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { PickChip } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { FormFoot } from "@/components/formFoot";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, RestrictionNote, Skeleton, ToggleSwitch } from "@/components/ui";
import {
  useAppointmentSettings,
  useSaveAppointmentSettings,
  type AppointmentChoices,
  type AppointmentSettings,
  type SettingsChange,
} from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import type { OwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { clockAsInstant } from "@/lib/clock";
import { openAssistant } from "@/lib/copilot/launcher";
import type { Place } from "@/lib/places";
import { say, sayWith } from "@/lib/words/say";

import { calendarProblem, minutesWords, timesWords } from "./appointmentWords";

/** A value stands in its line; the finger's 44px round it are the chip's own (`PickChip`). */
const LINE = "leading-9 text-body text-ink touch:leading-9.5";

/** The values in force with what this person has changed on top, until it is saved. */
type Draft = { now: AppointmentSettings; set: (change: SettingsChange) => void; locked: boolean };

/** What was changed, without what was put back to the value in force: that is no change. */
function changesOf(read: AppointmentSettings, change: SettingsChange): SettingsChange {
  const same = (key: string) =>
    key === "calendar"
      ? (change.calendar?.credential_id ?? null) === read.calendar.credential_id && (change.calendar?.calendar_id ?? null) === read.calendar.calendar_id
      : change[key as keyof AppointmentChoices] === read[key as keyof AppointmentChoices];
  return Object.fromEntries(Object.entries(change).filter(([key]) => !same(key))) as SettingsChange;
}

/** The settings as they will stand once `change` is saved. */
function withChange(read: AppointmentSettings, { calendar, ...values }: SettingsChange): AppointmentSettings {
  const now = { ...read, ...(values as Partial<AppointmentChoices>) };
  // How the calendar picked stands is not known until Google has been asked.
  if (calendar !== undefined) now.calendar = { ...read.calendar, credential_id: null, calendar_id: null, ...calendar, state: null, problem: null };
  return now;
}

/** The two calls a booking places, in sentences whose values are pressed (D-1332). */
export function CallSettings({ words, onLeave }: { words: OwnWords; onLeave?: () => void }) {
  const { session } = useClientRealm();
  const read = useAppointmentSettings(session);
  if (read.data) return <Settings read={read.data} words={words} onLeave={onLeave} again={<ReadAgainFailed what={say("These settings did not load again.")} read={read} />} />;
  return read.error ? (
    <ProblemNotice what={say("These settings did not load.")} error={read.error} onRetry={() => void read.refetch()} />
  ) : (
    <Skeleton rows={6} label={say("Loading the call settings")} />
  );
}

function Settings({ read, words, again, onLeave }: { read: AppointmentSettings; words: OwnWords; again: ReactNode; onLeave?: () => void }) {
  const { session } = useClientRealm();
  const formId = useId();
  const write = useWriteAccess(session, "org:manage", say("change these calls"));
  const save = useSaveAppointmentSettings(session);
  const saving = useActionFeedback(save, { errorDisplay: "inline" });
  const [change, setChange] = useState<SettingsChange>({});
  const pending = saving.status === "pending";
  const changed = Object.keys(change).length > 0;
  const draft: Draft = {
    now: withChange(read, change),
    locked: !write.allowed || pending,
    set: (next) => setChange((was) => changesOf(read, { ...was, ...next })),
  };
  return (
    <form
      id={formId}
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !draft.locked) save.mutate(change, { onSuccess: () => setChange({}) });
      }}
    >
      {again}
      <ReminderCall draft={draft} />
      <LateCall draft={draft} />
      <WhoCalls draft={draft} words={words} onLeave={onLeave} />
      <CalendarLine draft={draft} words={words} />
      {/* Not while it is unknown whether they may: the note would come and go. */}
      <RestrictionNote reason={write.reason} />
      {write.allowed && (changed || saving.status !== "idle" || onLeave) ? (
        <FormFoot problem={save.error ? <ProblemNotice error={save.error} /> : null} busy={pending}>
          <ActionButton
            type="submit"
            form={formId}
            className="max-sm:basis-full"
            status={saving.status}
            retryable={retryCanCure(save.error)}
            pendingLabel={say("Saving…")}
            successLabel={say("Saved")}
            disabled={!changed && !pending}
          >
            {say("Save")}
          </ActionButton>
        </FormFoot>
      ) : null}
    </form>
  );
}

function CallBox({
  icon: Icon,
  place,
  title,
  on,
  locked,
  onSwitch,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  title: string;
  on: boolean;
  locked: boolean;
  onSwitch: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="rounded-[0.875rem] border border-line p-3.5">
      <div className="flex items-center gap-3">
        <span aria-hidden data-place={place} className="grid size-9.5 shrink-0 place-items-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)">
          <Icon className="size-4.5" />
        </span>
        <h3 className="min-w-0 flex-1 text-heading text-ink">{title}</h3>
        <ToggleSwitch label={<span className="sr-only">{title}</span>} checked={on} disabled={locked} onChange={onSwitch} />
      </div>
      <div className={on ? "mt-1.5" : "mt-1.5 opacity-60"}>{children}</div>
    </section>
  );
}

function ReminderCall({ draft: { now, set, locked } }: { draft: Draft }) {
  const { choices } = now;
  const held = locked || !now.reminder_on;
  const tries = (
    <Pick
      label={say("How many more times to call")}
      value={now.tries}
      values={choices.tries}
      words={(n) => (n === 0 ? say("Do not call again") : timesWords(n))}
      disabled={held}
      onChange={(value) => set({ tries: value })}
    />
  );
  return (
    <CallBox icon={Bell} place="sea" title={say("Reminder call")} on={now.reminder_on} locked={locked} onSwitch={(on) => set({ reminder_on: on })}>
      <p className={LINE}>
        {sayWith("Call {time} before the time", {
          time: (
            <Pick
              label={say("How long before the time")}
              value={now.reminder_minutes}
              values={choices.reminder_minutes}
              words={minutesWords}
              disabled={held}
              onChange={(value) => set({ reminder_minutes: value })}
            />
          ),
        })}
      </p>
      <p className={LINE}>
        {sayWith("Too early to call? The evening before, at {time}", {
          time: (
            <PickChip
              label={say("When on the evening before")}
              value={hourMinute(now.evening_at)}
              disabled={held}
              options={choices.evening_at.map(hourMinute).map((value) => ({ value, label: clockAsInstant(value) }))}
              onChange={(value) => set({ evening_at: choices.evening_at.find((each) => hourMinute(each) === value) })}
            />
          ),
        })}
      </p>
      <p className={LINE}>
        {now.tries === 0
          ? sayWith("No answer? {tries}", { tries })
          : sayWith("No answer? Try {tries} more, after {gap}", {
              tries,
              gap: (
                <Pick
                  label={say("How long to wait before calling again")}
                  value={now.retry_minutes}
                  values={choices.retry_minutes}
                  words={minutesWords}
                  disabled={held}
                  onChange={(value) => set({ retry_minutes: value })}
                />
              ),
            })}
      </p>
      <Says words={now.says.reminder} />
    </CallBox>
  );
}

function LateCall({ draft: { now, set, locked } }: { draft: Draft }) {
  return (
    <CallBox icon={Clock} place="festival" title={say("Late call")} on={now.late_on} locked={locked} onSwitch={(on) => set({ late_on: on })}>
      <p className={LINE}>
        {sayWith("Call {time} after the time, unless marked Arrived", {
          time: (
            <Pick
              label={say("How long after the time")}
              value={now.late_minutes}
              values={now.choices.late_minutes}
              words={minutesWords}
              disabled={locked || !now.late_on}
              onChange={(value) => set({ late_minutes: value })}
            />
          ),
        })}
      </p>
      <p className="mt-1 text-meta text-ink-muted">{say("Starts off. Turn it on only if your front desk marks who arrives.")}</p>
      {now.late_on ? <Says words={now.says.late} /> : null}
    </CallBox>
  );
}

/** The agent's own words, as a call says them. */
function Says({ words }: { words: string | null }) {
  if (!words) return null;
  return (
    <blockquote data-place="evening" className="mt-2 rounded-[0.875rem] rounded-tl-[0.25rem] bg-(--place-tint) px-3.5 py-2.5 text-body text-[color-mix(in_srgb,var(--place)_50%,var(--text))]">
      <span className="sr-only">{say("What the agent says:")} </span>
      {`“${words.replace(/^[“"]|[”"]$/g, "")}”`}
    </blockquote>
  );
}

function WhoCalls({ draft: { now, set, locked }, words, onLeave }: { draft: Draft; words: OwnWords; onLeave?: () => void }) {
  const { session, href } = useClientRealm();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5">
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-muted">
        {say("Who calls")}
        {now.agents.length === 0 ? (
          <Link href={href(`/c/${session.orgSlug}/agents`)} className={`${TEXT_ACTION} mx-0`}>
            {say("Set up an agent")}
          </Link>
        ) : (
          <PickChip
            label={say("Who calls")}
            value={now.agent_id ?? ""}
            disabled={locked}
            options={[
              ...(now.agent_id === null ? [{ value: "", label: say("Choose an agent") }] : []),
              ...now.agents.map((agent) => ({ value: agent.id, label: agent.name })),
            ]}
            onChange={(id) => set({ agent_id: id || null })}
          />
        )}
      </p>
      <button
        type="button"
        className={`${TEXT_ACTION} mx-0 -mr-2`}
        onClick={() => {
          onLeave?.();
          openAssistant({ prompt: say("Change what the agent says when it calls to remind people of their {booking}: ", { booking: words.booking }) });
        }}
      >
        {say("Change the words")}
      </button>
    </div>
  );
}

const CALENDAR_STATE = {
  in_step: { tone: "ok", says: () => say("In step") },
  checking: { tone: "neutral", says: () => say("Checking") },
  problem: { tone: "stop", says: () => say("Needs fixing") },
} as const;

/** The calendar these are kept in, and how long each takes in it. */
function CalendarLine({ draft: { now, set, locked }, words }: { draft: Draft; words: OwnWords }) {
  const { session, href } = useClientRealm();
  const { state, problem, credential_id: credential, calendar_id: calendar } = now.calendar;
  const link = (label: string) => (
    <Link href={href(`/c/${session.orgSlug}/integrations`)} className={`${TEXT_ACTION} mx-0 -mr-2`}>
      {label}
    </Link>
  );
  const standing = state === null ? null : CALENDAR_STATE[state];
  const keyOf = (one: { credential_id: string; calendar_id: string }) => `${one.credential_id} ${one.calendar_id}`;
  return (
    <div className="border-t border-line px-0.5 pt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-muted">
          {say("Google Calendar")}
          {now.calendars.length > 0 ? (
            <PickChip
              label={say("Which calendar")}
              value={credential && calendar ? keyOf({ credential_id: credential, calendar_id: calendar }) : ""}
              disabled={locked}
              options={[
                // One the agents book in is in use without being chosen here, and cannot be put to none.
                ...(credential === null || now.own.includes("credential_id") ? [{ value: "", label: say("None") }] : []),
                ...now.calendars.map((each) => ({ value: keyOf(each), label: each.label })),
              ]}
              onChange={(value) => {
                const picked = now.calendars.find((each) => keyOf(each) === value);
                set({ calendar: picked ? { credential_id: picked.credential_id, calendar_id: picked.calendar_id } : null });
              }}
            />
          ) : null}
          {standing ? <StatusPill tone={standing.tone}>{standing.says()}</StatusPill> : null}
        </p>
        {now.calendars.length === 0 ? link(say("Connect it")) : state === "problem" ? link(say("Fix it")) : null}
      </div>
      {problem ? <p className="mt-1 text-meta text-danger">{calendarProblem(problem)}</p> : null}
      <p className={LINE}>
        {sayWith("One {booking} takes {time}", {
          booking: words.booking,
          time: (
            <Pick
              label={say("How long one takes")}
              value={now.duration_minutes}
              values={now.choices.duration_minutes}
              words={minutesWords}
              disabled={locked}
              onChange={(value) => set({ duration_minutes: value })}
            />
          ),
        })}
      </p>
    </div>
  );
}

/** One of the figures the server offers. */
function Pick({
  label,
  value,
  values,
  words,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  values: readonly number[];
  words: (value: number) => string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <PickChip
      label={label}
      value={String(value)}
      disabled={disabled}
      options={values.map((each) => ({ value: String(each), label: words(each) }))}
      onChange={(next) => onChange(Number(next))}
    />
  );
}

/** "19:00" of "19:00:00". */
const hourMinute = (value: string) => value.slice(0, 5);
