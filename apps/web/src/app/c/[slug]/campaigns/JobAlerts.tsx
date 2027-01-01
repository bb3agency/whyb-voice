"use client";

/**
 * ALERTS ON A CAMPAIGN OR AN INBOUND LINE (D-1040): which of its calls tell you and your team
 * after they end. Exactly what is ticked: no outcome is fixed on, because a business's best
 * outcome is not always a sale ("App installed"). Until the owner saves, the server sends every
 * positive outcome of the agent ticked (`saved` false). The answers are the job's own "What it
 * notes" details, so they sit beside that card on the same page, and Settings → Alerts lists
 * every job's rule again (`JobAlertsBody`, D-1048). Who hears is Settings → Alerts;
 * messaging the team during a call is the agent's own switch.
 */

import Link from "next/link";
import { Bell, BellRing, Check, UserPlus, Users } from "lucide-react";
import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { LightBand, LightTile, TintCard, turnOf } from "@/components/console/lightCards";
import { ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatCount } from "@/components/ui";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useJobTeamAlert, useSaveJobTeamAlert, type AlertJobKind, type JobTeamAlert } from "@/lib/api/teamAlerts";
import { rowsOntoLatest } from "@/lib/ontoLatest";

import { jobAlertsAnchor } from "../agents/panels/teamAlerts";
import { FoldSection, NOT_LOADED } from "./FoldSection";
import { ABOUT_ICON } from "./OutcomeCards";

const NOUN: Record<AlertJobKind, string> = { campaign: "campaign", line: "line" };

export function JobAlerts({ kind, jobId }: { kind: AlertJobKind; jobId: string }) {
  const read = useJobTeamAlert(useClientRealm().session, kind, jobId);
  const rule = read.data;
  const chosen = rule && rule.on_outcomes.length + rule.on_fields.reduce((n, field) => n + field.values.length, 0);
  return (
    <FoldSection
      id={jobAlertsAnchor(kind)}
      title="Alerts"
      tone="materials"
      icon={Bell}
      hint="Which calls you and your team hear about."
      info={`Only this ${NOUN[kind]}'s calls. Who hears is set once, on Settings, Alerts.`}
      value={chosen === undefined ? (read.error ? NOT_LOADED() : undefined) : chosen > 0 ? `${chosen} on` : "None on"}
    >
      <JobAlertsBody kind={kind} jobId={jobId} />
    </FoldSection>
  );
}

/**
 * The rule itself, without the fold, one card for each thing a call can end or answer with, in the
 * colour its card has in Outcomes, and every answer on it to press:
 * the campaign and line pages put it in their Alerts fold, and Settings, Alerts lists every
 * campaign's and line's under one heading (D-1048, W5.3) so the owner can set "tell me when an
 * answer is X" in one place.
 */
export function JobAlertsBody({
  kind,
  jobId,
  inList = false,
}: {
  kind: AlertJobKind;
  jobId: string;
  /** In Settings' list, which is a card already and says who hears over it. */
  inList?: boolean;
}) {
  const { session } = useClientRealm();
  const rule = useJobTeamAlert(session, kind, jobId);
  const write = useWriteAccess(session, "org:manage", "change these alerts");
  return (
    <>
      {rule.error != null && <ProblemNotice what="These alerts did not load." error={rule.error} onRetry={() => void rule.refetch()} />}
      {!rule.data && rule.error == null && <Skeleton rows={3} label="Loading alerts" />}
      {rule.data && (
        <AlertsForm
          kind={kind}
          jobId={jobId}
          rule={rule.data}
          inList={inList}
          canWrite={write.allowed}
          reason={write.reason}
          reload={async () => {
            const latest = await rule.refetch();
            if (latest.data === undefined || latest.error != null) throw latest.error;
            return latest.data;
          }}
        />
      )}
    </>
  );
}

/** The answers ticked, per detail, as the form holds them. */
const answersOf = (rule: JobTeamAlert): Record<string, string[]> =>
  Object.fromEntries(rule.on_fields.map((f) => [f.key, f.values]));

/** The same ticks in any order read the same. */
const settled = (keys: string[], values: Record<string, string[]>) =>
  JSON.stringify([
    [...keys].sort(),
    Object.entries(values)
      .filter(([, picked]) => picked.length > 0)
      .map(([key, picked]) => [key, [...picked].sort()])
      .sort(),
  ]);

/** Ticks made here, put onto a newer list: what was ticked or cleared here wins, the rest is the newer list's. */
const ticksOnto = (base: string[], mine: string[], latest: string[]) => rowsOntoLatest(base, mine, latest, (value) => value);

function AlertsForm({
  kind,
  jobId,
  rule,
  inList,
  canWrite,
  reason,
  reload,
}: {
  kind: AlertJobKind;
  jobId: string;
  rule: JobTeamAlert;
  inList: boolean;
  canWrite: boolean;
  reason: string | null;
  /** Read the rule again now. Rejects when it cannot. */
  reload: () => Promise<JobTeamAlert>;
}) {
  const { session } = useClientRealm();
  const save = useSaveJobTeamAlert(session, kind, jobId);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: "Alerts saved" });
  const [outcomes, setOutcomes] = useState<string[]>(rule.on_outcomes);
  const [fields, setFields] = useState<Record<string, string[]>>(answersOf(rule));
  // The rule these ticks began from, which a save says it is changing.
  const [began, setBegan] = useState(rule);
  const startFrom = (from: JobTeamAlert) => {
    setBegan(from);
    setOutcomes(from.on_outcomes);
    setFields(answersOf(from));
  };
  const changed = settled(outcomes, fields) !== settled(began.on_outcomes, answersOf(began));
  // A newer rule is taken in place while nothing here is unsaved: a form rebuilt for it would take
  // the pressed button, its tick and the keyboard's place with it. Over unsaved ticks it waits, and
  // the save says somebody else changed it.
  if (!changed && began.digest !== rule.digest) startFrom(rule);
  const loadLatest = async () => {
    const latest = await reload();
    const [was, there] = [answersOf(began), answersOf(latest)];
    setOutcomes((mine) => ticksOnto(began.on_outcomes, mine, latest.on_outcomes));
    setFields((mine) =>
      Object.fromEntries(
        [...new Set([...Object.keys(there), ...Object.keys(mine)])].map((key) => [
          key,
          ticksOnto(was[key] ?? [], mine[key] ?? [], there[key] ?? []),
        ]),
      ),
    );
    setBegan(latest);
    save.reset();
  };
  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value);
  const nothing = rule.outcomes.length === 0 && rule.fields.length === 0;
  const questions: Question[] = [
    ...(rule.outcomes.length > 0
      ? [
          {
            key: "endings",
            title: "How it ended",
            about: "ending" as const,
            answers: rule.outcomes.map((o) => ({ value: o.key, label: o.label, goal: o.goal })),
            chosen: outcomes,
            onChange: (value: string, on: boolean) => setOutcomes(toggle(outcomes, value, on)),
          },
        ]
      : []),
    ...rule.fields.map((field) => ({
      key: `field:${field.key}`,
      title: field.label,
      about: "answer" as const,
      answers: field.values.map((value) => ({ value, label: value, goal: false })),
      chosen: fields[field.key] ?? [],
      onChange: (value: string, on: boolean) => setFields({ ...fields, [field.key]: toggle(fields[field.key] ?? [], value, on) }),
    })),
  ];
  return (
    <form
      noValidate
      className={`space-y-4 ${inList ? "py-3" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          on_outcomes: outcomes,
          on_fields: Object.entries(fields)
            .filter(([, values]) => values.length > 0)
            .map(([key, values]) => ({ key, values })),
          expected_digest: began.digest,
        }, { onSuccess: setBegan });
      }}
    >
      {inList ? null : <WhoIsTold team={rule.team_addresses} anyOn={began.on_outcomes.length + began.on_fields.length > 0} />}
      <RestrictionNote reason={reason} />
      {nothing ? (
        <p className="text-body text-ink-muted">Nothing to choose yet. Add outcomes or details first.</p>
      ) : (
        <div>
          <h3 className="mb-3 text-heading text-ink">Tell me after a call like this</h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {questions.map((question, at) => (
              <QuestionCard key={question.key} question={question} at={at} disabled={!canWrite} />
            ))}
          </div>
        </div>
      )}
      {changed || feedback.status !== "idle" || save.error ? (
        // In reach from every card: an answer pressed at the top is saved without going to the end.
        <div className="sticky bottom-3 z-raised space-y-3 rounded-card border border-line bg-surface p-3 shadow-raised">
          {save.error ? <ProblemNotice error={save.error} /> : null}
          {isChangedElsewhere(save.error) ? <LoadTheLatest onLoad={loadLatest} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              type="submit"
              variant="primary-sm"
              status={feedback.status}
              pendingLabel="Saving…"
              successLabel="Saved"
              disabled={!canWrite || !changed}
              title={reason ?? undefined}
            >
              Save alerts
            </ActionButton>
            {changed && !save.isPending ? (
              <ActionButton
                variant="secondary-sm"
                onClick={() => {
                  save.reset();
                  startFrom(rule);
                }}
              >
                Cancel
              </ActionButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </form>
  );
}

/** Who hears, which is set once for the whole business, and the owner always does. */
function WhoIsTold({ team, anyOn }: { team: number; anyOn: boolean }) {
  const { session, href } = useClientRealm();
  const owner = useMe(session).data?.role === "owner" ? "you" : "the owner";
  const alone = team === 0;
  const Icon = alone ? UserPlus : Users;
  return (
    <LightBand light="sea">
      <LightTile className="gap-x-4 gap-y-4 sm:flex-row! sm:items-center">
        <div data-place="sea" className="flex min-w-0 flex-1 items-center gap-3.5">
          <span aria-hidden className="grid size-11.5 shrink-0 place-items-center rounded-full bg-(--place) text-surface">
            <BellRing className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[1.25rem] leading-[1.6875rem] font-semibold text-ink">
              {alone
                ? `Only ${owner} ${owner === "you" ? "are" : "is"} told`
                : `${owner.charAt(0).toUpperCase()}${owner.slice(1)} and ${formatCount(team)} ${team === 1 ? "other" : "others"} are told`}
            </p>
            <p className="text-body text-ink-muted">
              {anyOn ? "When a call ends in a way you turn on below" : "Once you turn on an answer below"}
            </p>
          </div>
        </div>
        <Link href={href(`/c/${session.orgSlug}/settings/alerts`)} className={`${SECONDARY_BUTTON} max-sm:w-full`}>
          <Icon aria-hidden className="size-4" />
          {alone ? "Add your team" : "Who hears"}
        </Link>
      </LightTile>
    </LightBand>
  );
}

interface Question {
  key: string;
  title: string;
  about: keyof typeof ABOUT_ICON;
  answers: { value: string; label: string; goal: boolean }[];
  chosen: readonly string[];
  onChange: (value: string, on: boolean) => void;
}

/** One question with every answer on it: a pressed one tells you, the rest do not. */
function QuestionCard({ question, at, disabled }: { question: Question; at: number; disabled: boolean }) {
  const id = useId();
  const on = question.answers.filter(({ value }) => question.chosen.includes(value)).length;
  return (
    <TintCard
      icon={ABOUT_ICON[question.about]}
      place={turnOf(at)}
      title={question.title}
      heading="h4"
      end={
        <span id={id} className={`shrink-0 text-meta ${on > 0 ? "font-semibold text-(--place)" : "text-ink-muted"}`}>
          {on > 0 ? `${formatCount(on)} on` : "None on"}
        </span>
      }
    >
      <fieldset aria-describedby={id} className="mt-3.5 flex min-w-0 flex-wrap gap-2">
        <legend className="sr-only">{question.title}</legend>
        {question.answers.map((answer) => {
          const pressed = question.chosen.includes(answer.value);
          return (
            <label
              key={answer.value}
              className={`press inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-[1.125rem] px-3.5 py-1.5 text-body touch:min-h-11 has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${
                pressed ? "bg-(--place) font-semibold text-surface" : "bg-surface text-ink [&:not(:has(:disabled))]:hover:bg-surface/70"
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={pressed}
                disabled={disabled}
                onChange={(event) => question.onChange(answer.value, event.target.checked)}
              />
              {pressed ? <Check aria-hidden className="-ml-0.5 size-4 shrink-0" /> : null}
              <span className="min-w-0 [overflow-wrap:anywhere]">{answer.label}</span>
              {answer.goal ? <span className={`text-meta font-normal ${pressed ? "" : "text-ink-muted"}`}>Goal</span> : null}
            </label>
          );
        })}
      </fieldset>
    </TintCard>
  );
}
