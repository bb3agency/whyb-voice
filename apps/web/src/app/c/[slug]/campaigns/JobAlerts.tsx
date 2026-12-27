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

import { Bell, ListChecks, Phone, Users } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowCards, SentenceList, SentenceRow, ValueChip } from "@/components/callSentence";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useJobTeamAlert, useSaveJobTeamAlert, type AlertJobKind, type JobTeamAlert } from "@/lib/api/teamAlerts";
import { rowsOntoLatest } from "@/lib/ontoLatest";

import { Tick, WhoHears, jobAlertsAnchor } from "../agents/panels/teamAlerts";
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
      value={chosen === undefined ? (read.error ? NOT_LOADED() : undefined) : chosen > 0 ? `${chosen} on` : "None on"}
    >
      <RowCards>
        <JobAlertsBody kind={kind} jobId={jobId} />
      </RowCards>
    </FoldSection>
  );
}

/**
 * The rule itself, without the fold, one sentence for each thing a call can end or answer with:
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
  const write = useWriteAccess(session, "org:manage", "change which calls you are alerted about");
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

/** What is ticked, as the end of its sentence: "Ready to buy, Booked or 2 more". */
function chosenWords(labels: string[]): string {
  if (labels.length === 0) return "not used";
  const said = labels.length > 3 ? [...labels.slice(0, 2), `${labels.length - 2} more`] : labels;
  return said.length === 1 ? said[0]! : `${said.slice(0, -1).join(", ")} or ${said.at(-1)}`;
}

const ENDINGS = "endings";
const TEAM = "team";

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
  // One at a time: the row that is open holds the one Save for all of them.
  const [open, setOpen] = useState<string | null>(null);
  const flip = (key: string) => setOpen(open === key ? null : key);
  const team = rule.team_addresses;

  const nothing = rule.outcomes.length === 0 && rule.fields.length === 0;
  const saveBar =
    changed || feedback.status !== "idle" || save.error ? (
      <div className="space-y-3">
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
    ) : null;
  /** A row's value and, under the row, the ticks it is made of. */
  const picks = (key: string, name: string, words: string, ticks: ReactNode) => (
    <>
      <ValueChip name={name} verb={canWrite ? "Change" : "Open"} open={open === key} onPress={() => flip(key)}>
        {words}
      </ValueChip>
      <OpenUnder open={open === key}>
        <div className="space-y-3">
          <fieldset className="min-w-0 [overflow-wrap:anywhere]">
            <legend className="sr-only">{name}</legend>
            {ticks}
          </fieldset>
          {open === key ? saveBar : null}
        </div>
      </OpenUnder>
    </>
  );
  return (
    <form
      noValidate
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
      <SentenceList
        bare={inList}
        label="Which calls tell you"
        foot={open === null || open === TEAM ? (saveBar ? <div className="border-t border-line py-3">{saveBar}</div> : null) : null}
      >
        {inList ? null : (
          <SentenceRow icon={Users} place="sunrise">
            Tell{" "}
            <ValueChip name="Who hears" verb="Open" open={open === TEAM} onPress={() => flip(TEAM)}>
              {team === 0 ? "only you" : `you and ${team} ${team === 1 ? "other" : "others"}`}
            </ValueChip>
            <OpenUnder open={open === TEAM}>
              <WhoHears team={team} />
            </OpenUnder>
          </SentenceRow>
        )}
        {rule.outcomes.length > 0 ? (
          <SentenceRow icon={Phone} place="green">
            After a call that ends with{" "}
            {picks(
              ENDINGS,
              "After a call that ends with",
              chosenWords(rule.outcomes.filter((o) => outcomes.includes(o.key)).map((o) => o.label)),
              rule.outcomes.map((o) => (
                <Tick
                  key={o.key}
                  disabled={!canWrite}
                  checked={outcomes.includes(o.key)}
                  onChange={(on) => setOutcomes(toggle(outcomes, o.key, on))}
                >
                  {o.label}
                  {o.goal ? <span className="ml-2 text-meta leading-none text-ink-faint">Goal</span> : null}
                </Tick>
              )),
            )}
          </SentenceRow>
        ) : null}
        {rule.fields.map((field) => {
          const chosen = fields[field.key] ?? [];
          return (
            <SentenceRow key={field.key} icon={ListChecks} place="festival">
              After a call where <b className="font-semibold">{field.label}</b> is{" "}
              {picks(
                `field:${field.key}`,
                `After a call where ${field.label} is`,
                chosenWords(field.values.filter((value) => chosen.includes(value))),
                field.values.map((value) => (
                  <Tick
                    key={value}
                    disabled={!canWrite}
                    checked={chosen.includes(value)}
                    onChange={(on) => setFields({ ...fields, [field.key]: toggle(chosen, value, on) })}
                  >
                    {value}
                  </Tick>
                )),
              )}
            </SentenceRow>
          );
        })}
        {nothing ? (
          <li className="py-3 text-body text-ink-muted">Nothing to choose yet. Add outcomes or details first.</li>
        ) : null}
      </SentenceList>
    </form>
  );
}
