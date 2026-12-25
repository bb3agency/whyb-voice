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

import { Bell } from "lucide-react";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useJobTeamAlert, useSaveJobTeamAlert, type AlertJobKind, type JobTeamAlert } from "@/lib/api/teamAlerts";
import { rowsOntoLatest } from "@/lib/ontoLatest";

import { Group, Tick, WhoHears, jobAlertsAnchor } from "../agents/panels/teamAlerts";
import { FoldSection, NOT_LOADED } from "./FoldSection";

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
      value={chosen === undefined ? (read.error ? NOT_LOADED : undefined) : chosen > 0 ? `${chosen} on` : "None on"}
    >
      <JobAlertsBody kind={kind} jobId={jobId} />
    </FoldSection>
  );
}

/**
 * The rule itself, without the fold: the campaign and line pages put it in their Alerts
 * fold, and Settings, Alerts lists every campaign's and line's under one heading (D-1048,
 * W5.3) so the owner can set "tell me when an answer is X" in one place.
 */
export function JobAlertsBody({
  kind,
  jobId,
  showWhoHears = true,
}: {
  kind: AlertJobKind;
  jobId: string;
  showWhoHears?: boolean;
}) {
  const { session } = useClientRealm();
  const rule = useJobTeamAlert(session, kind, jobId);
  const write = useWriteAccess(session, "org:manage", "change which calls you are alerted about");
  return (
    <>
      {rule.error != null && <ProblemNotice what="These alerts did not load." error={rule.error} onRetry={() => void rule.refetch()} />}
      {!rule.data && rule.error == null && <Skeleton rows={3} label="Loading alerts" />}
      {rule.data && (
        <div className="space-y-6">
          {showWhoHears ? <WhoHears team={rule.data.team_addresses} /> : null}
          <AlertsForm
            kind={kind}
            jobId={jobId}
            rule={rule.data}
            canWrite={write.allowed}
            reason={write.reason}
            reload={async () => {
              const latest = await rule.refetch();
              if (latest.data === undefined || latest.error != null) throw latest.error;
              return latest.data;
            }}
          />
        </div>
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
  canWrite,
  reason,
  reload,
}: {
  kind: AlertJobKind;
  jobId: string;
  rule: JobTeamAlert;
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
  const us = rule.team_addresses === 0 ? "me" : "us";

  if (rule.outcomes.length === 0 && rule.fields.length === 0) {
    return <p className="text-sm text-ink-muted">Nothing to choose yet. Add outcomes or details first.</p>;
  }
  return (
    <form
      noValidate
      className="space-y-6"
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
      {rule.outcomes.length > 0 ? (
        <Group legend={`Tell ${us} after a call that ends with`}>
          {rule.outcomes.map((o) => (
            <Tick
              key={o.key}
              disabled={!canWrite}
              checked={outcomes.includes(o.key)}
              onChange={(on) => setOutcomes(toggle(outcomes, o.key, on))}
            >
              {o.label}
              {o.goal ? <span className="ml-2 text-meta leading-none text-ink-faint">Goal</span> : null}
            </Tick>
          ))}
        </Group>
      ) : null}

      {rule.fields.map((field) => (
        <Group key={field.key} legend={<>Tell {us} after a call where &ldquo;{field.label}&rdquo; is</>}>
          {field.values.map((value) => (
            <Tick
              key={value}
              disabled={!canWrite}
              checked={(fields[field.key] ?? []).includes(value)}
              onChange={(on) => setFields({ ...fields, [field.key]: toggle(fields[field.key] ?? [], value, on) })}
            >
              {value}
            </Tick>
          ))}
        </Group>
      ))}

      {save.error ? <ProblemNotice error={save.error} /> : null}
      {isChangedElsewhere(save.error) ? <LoadTheLatest onLoad={loadLatest} /> : null}
      {/* In its own box: the button is followed by its spoken state, so the form's spacing would
          be added under it. */}
      <div>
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
      </div>
    </form>
  );
}
