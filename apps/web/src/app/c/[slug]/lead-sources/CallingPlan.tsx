"use client";

import { CalendarOff, Lock, Moon, PhoneForwarded, Voicemail } from "lucide-react";
import Link from "next/link";

import { ActionButton } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { FloatBar } from "@/components/console/floatBar";
import { InfoTip } from "@/components/console/infoTip";
import { TintCard } from "@/components/console/lightCards";
import { PressPill } from "@/components/console/pressPill";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { FIELD_INLINE, NoticeBox, ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import type { LeadCalling } from "@/lib/api/leadCalling";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { withSaved } from "@/lib/withSaved";

import { CALLING_PLAN_ID } from "./hoursAnchors";
import { HolidayDays } from "./Holidays";
import type { CallingDraft, Plan } from "./useCallingDraft";

type AfterHours = NonNullable<Plan["after_hours"]>;

const afterHours = (people: string): { value: AfterHours; label: string; hint: string }[] => [
  { value: "next_open", label: "Call when you open", hint: "The first minute of your next calling hours." },
  { value: "open_plus_3h", label: "3 hours after you open", hint: `Your first 3 hours stay free for new ${people}.` },
  { value: "next_day", label: "The next day", hint: "At opening on your next calling day." },
  { value: "hold", label: "Hold them for me", hint: "They wait for you to choose." },
];

const MACHINES = [
  { hangUp: false, label: "Keep talking", hint: "On every call your agents make, they talk to voicemail." },
  { hangUp: true, label: "Hang up", hint: "On every call your agents make, they hang up on a machine." },
] as const;

/** How long a call-back that could not go out at its time is still tried, in minutes. */
const GRACE_CHOICES = [30, 60, 90, 120, 180, 240, 360] as const;
/** How many days later a caller who named no time is rung back. */
const DEFAULT_DAY_CHOICES = [1, 2, 3, 4, 5, 6, 7] as const;

function graceWords(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

const laterWords = (days: number) => (days === 1 ? "the next day" : `${days} days later`);

/** What stops new people being called whatever the plan says: it stands before the hours it qualifies. */
export function CallingNotices({ plan }: { plan: LeadCalling }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const followUp = plan.new_leads_follow_up;
  return (
    <>
      {plan.trial_notice ? (
        <NoticeBox tone="warn" title="Free trial: test calls only">
          {plan.trial_notice} Calling starts when you go live.
        </NoticeBox>
      ) : null}
      {followUp && followUp.status !== "live" ? (
        <NoticeBox
          tone="warn"
          title={`${followUp.name} is ${followUp.status === "paused" ? "paused" : "off"}`}
          action={
            <Link href={href(`/c/${session.orgSlug}/follow-ups/${followUp.id}`)} className={SECONDARY_BUTTON_SM}>
              Switch it back on
            </Link>
          }
        >
          New {own.people} are saved but not called.
        </NoticeBox>
      ) : null}
    </>
  );
}

/**
 * How new people are called, for the whole business (founder decision 10, D-716): after hours,
 * call-backs, holidays and machines, one card each, with one Save that stands in reach once something
 * changed. The hours and days are `HoursDrawer`'s. Which agent calls, the wait and the tries are the
 * "Call new leads" Follow-up's (D-940). The rules nobody can switch off follow in the server's words.
 */
export function CallingPlan({
  plan,
  failure,
  savedAgents,
  hoursOpen,
  onHours,
}: {
  plan: CallingDraft | null;
  /** The plan's own read, where it failed. */
  failure: { error: unknown; retry: () => void } | null;
  savedAgents: number | null;
  /** The drawer with its own Save is open, so this one's stands back. */
  hoursOpen: boolean;
  onHours: () => void;
}) {
  const own = useOwnWords();
  return (
    <div id={CALLING_PLAN_ID} className="mt-2 scroll-mt-24 empty:hidden">
      {plan ? (
        <Section title={`How new ${own.people} are called`}>
          <PlanForm plan={plan} savedAgents={savedAgents} hoursOpen={hoursOpen} onHours={onHours} />
        </Section>
      ) : failure ? (
        <Section title={`How new ${own.people} are called`}>
          <ProblemNotice what="Your calling plan did not load." error={failure.error} onRetry={failure.retry} />
        </Section>
      ) : null}
    </div>
  );
}

function PlanForm({
  plan,
  savedAgents,
  hoursOpen,
  onHours,
}: {
  plan: CallingDraft;
  savedAgents: number | null;
  hoursOpen: boolean;
  onHours: () => void;
}) {
  const own = useOwnWords();
  const { draft, dirty, problem, canWrite, set, saveStatus, saveError } = plan;
  const choices = afterHours(own.people);
  const machine = MACHINES.find((each) => each.hangUp === Boolean(draft.detect_machines))!;
  const lateDays = draft.callback_default_days ?? plan.saved.callback_default_days;
  const grace = draft.callback_grace_minutes ?? plan.saved.callback_grace_minutes;
  // A refused save that was then discarded leaves nothing to say.
  const saving = dirty || saveStatus === "pending" || saveStatus === "success";
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        plan.submit();
      }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <TintCard
          icon={Moon}
          place="rose"
          title={`${own.People} who come after hours`}
          end={
            <InfoTip label="each choice" align="end">
              {choices.map((choice) => (
                <p key={choice.value}>
                  <span className="font-semibold text-ink">{choice.label}:</span> {choice.hint}
                </p>
              ))}
            </InfoTip>
          }
        >
          <fieldset className="mt-3.5 flex min-w-0 flex-wrap gap-2">
            <legend className="sr-only">{`${own.People} who come after hours`}</legend>
            {choices.map((choice) => (
              <PressPill
                key={choice.value}
                type="radio"
                name="after-hours"
                title={choice.hint}
                pressed={draft.after_hours === choice.value}
                disabled={!canWrite}
                onPress={() => set({ after_hours: choice.value })}
              >
                {choice.label}
              </PressPill>
            ))}
          </fieldset>
          <p className="mt-3 text-meta text-ink-muted">{choices.find((choice) => choice.value === draft.after_hours)?.hint}</p>
        </TintCard>

        <TintCard
          icon={PhoneForwarded}
          place="evening"
          title="Call-backs"
          end={
            <InfoTip label="call-backs" align="end">
              <p>Somebody who names no time is called around the hour they answered, inside your hours.</p>
              <p>One that runs out of time stays under Call-backs, with the reason.</p>
            </InfoTip>
          }
        >
          <div className="mt-3.5 space-y-2.5 text-body text-ink">
            <label className="flex flex-wrap items-center gap-x-2 gap-y-1">
              If they name no time, call
              <select
                className={`${FIELD_INLINE} font-semibold`}
                value={lateDays}
                disabled={!canWrite}
                onChange={(event) => set({ callback_default_days: Number(event.target.value) })}
              >
                {withSaved(DEFAULT_DAY_CHOICES, lateDays).map((days) => (
                  <option key={days} value={days}>
                    {laterWords(days)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-wrap items-center gap-x-2 gap-y-1">
              If we cannot call on time, keep trying for
              <select
                className={`${FIELD_INLINE} font-semibold`}
                value={grace}
                disabled={!canWrite}
                onChange={(event) => set({ callback_grace_minutes: Number(event.target.value) })}
              >
                {withSaved(GRACE_CHOICES, grace).map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {graceWords(minutes)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </TintCard>

        <TintCard icon={CalendarOff} place="festival" title="Holidays">
          <HolidayDays plan={plan} />
        </TintCard>

        <TintCard icon={Voicemail} place="sunrise" title="If a machine answers">
          <fieldset className="mt-3.5 flex min-w-0 flex-wrap gap-2">
            <legend className="sr-only">If a machine answers</legend>
            {MACHINES.map((each) => (
              <PressPill
                key={each.label}
                type="radio"
                name="machine-answers"
                title={each.hint}
                pressed={each === machine}
                disabled={!canWrite}
                onPress={() => set({ detect_machines: each.hangUp })}
              >
                {each.label}
              </PressPill>
            ))}
          </fieldset>
          <p className="mt-3 text-meta text-ink-muted">{machine.hint}</p>
        </TintCard>
      </div>

      <div className="flex items-start gap-2.5 pt-1 text-meta text-ink-muted">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <h3 className="text-meta font-semibold text-ink">Always on</h3>
          <ul className="mt-0.5 space-y-0.5" aria-label="Always on">
            {plan.saved.always_applied.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </div>
      </div>

      <p role="status" className="text-meta text-ink-muted empty:hidden">
        {!dirty && savedAgents !== null && savedAgents > 0
          ? `Updating ${savedAgents === 1 ? "1 live agent" : `${savedAgents} live agents`}.`
          : ""}
      </p>

      {!hoursOpen && saving ? (
        <FloatBar>
          {dirty && saveError != null ? <ProblemNotice error={saveError} /> : null}
          {dirty && isChangedElsewhere(saveError) ? <LoadTheLatest onLoad={plan.loadLatest} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              type="submit"
              status={saveStatus}
              successLabel="Saved"
              disabled={!canWrite || (!dirty && saveStatus !== "success") || problem !== null}
              title={plan.refusal ?? undefined}
            >
              Save
            </ActionButton>
            {dirty && saveStatus !== "pending" ? (
              <ActionButton variant="secondary" onClick={plan.discard}>
                Discard changes
              </ActionButton>
            ) : null}
            {problem ? (
              <button type="button" className={`${TEXT_ACTION} ml-0 text-danger!`} onClick={onHours}>
                Check the calling hours
              </button>
            ) : null}
          </div>
        </FloatBar>
      ) : null}
    </form>
  );
}
