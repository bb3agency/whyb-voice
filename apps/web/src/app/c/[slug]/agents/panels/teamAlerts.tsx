"use client";

/**
 * ALERTS FROM AN AGENT (D-904, D-967, D-1040).
 *
 * Who hears is one list for the account, kept on Settings → Alerts. Which calls alert after
 * they end belongs to each campaign and Inbound line (`campaigns/JobAlerts`), because what a call
 * notes is its job's list (D-1028) and the same detail on two campaigns can mean two things. The
 * agent keeps only what is truly its own: whether it may message the team while a caller is on
 * the line, which every campaign's and line's calls in its voice carry (founder, 24 Nov 2026).
 * On Settings these are two rows, each one sentence: the message during a call with its switch, and
 * the jobs whose alerts come after one.
 *
 * Writes are the owner's (`org:manage`); the server's refusal is shown in its own words.
 */

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { Bell, Mail } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowInfo, SentenceRow, ValueChip, useOpenRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ANY_LENGTH_LABEL, FIELD_LABEL, ProblemNotice, Skeleton, ToggleSwitch } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import {
  useAgentTeamAlert,
  useSaveAgentTeamAlert,
  type AgentTeamAlert,
  type AlertJobKind,
} from "@/lib/api/teamAlerts";

type AlertAgent = Pick<Agent, "id" | "name">;

/** Where links to an agent's alerts land (`?section=settings#…`). */
export const TEAM_ALERTS_ANCHOR = "team-alerts";

/** The id of a campaign's or line's Alerts section on its own page. */
export function jobAlertsAnchor(kind: AlertJobKind): string {
  return kind === "campaign" ? "campaign-alerts" : "line-alerts";
}

/** A campaign's or line's own page, at its Alerts section. */
export function jobAlertsPath(slug: string, kind: AlertJobKind, jobId: string): string {
  const page = kind === "campaign" ? `/c/${slug}/campaigns/${jobId}` : `/c/${slug}/inbound/${jobId}`;
  return `${page}#${jobAlertsAnchor(kind)}`;
}

/** Who hears, and where that is changed. */
export function WhoHears({ team }: { team: number }) {
  const { session, href } = useClientRealm();
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-body text-ink-muted">
      <span>
        {team === 0 ? "Only you hear these. No one from your team yet." : `You and ${team} from your team hear these.`}
      </span>
      <Link href={href(`/c/${session.orgSlug}/settings/alerts`)} className={TEXT_ACTION}>
        Who hears
      </Link>
    </p>
  );
}

/** The two rows, inside a `SentenceList`. */
export function TeamAlertsPanel({ agent }: { agent: AlertAgent }) {
  const { session } = useClientRealm();
  const rule = useAgentTeamAlert(session, agent.id);
  const write = useWriteAccess(session, "org:manage", "change which calls you are alerted about");

  if (!rule.data) {
    return (
      <SentenceRow id={TEAM_ALERTS_ANCHOR} icon={Bell} place="festival" plain>
        {rule.isLoading ? (
          <Skeleton rows={2} label="Loading its alerts" />
        ) : (
          <ProblemNotice
            what="Its alerts did not load."
            error={rule.error ?? new Error("These settings could not be read just now.")}
            onRetry={() => void rule.refetch()}
          />
        )}
      </SentenceRow>
    );
  }
  return (
    <>
      <InCall agent={agent} rule={rule.data} canWrite={write.allowed} reason={write.reason} stale={<ReadAgainFailed what="Its alerts did not load again." read={rule} />} />
      <AfterCall jobs={rule.data.jobs} agentName={agent.name} />
    </>
  );
}

/**
 * One tick box. The whole row is the label, so the tap target is the row, not the 16px box;
 * every row has the same height so the list reads as one column, and the box sits on the
 * first line of text when a label wraps.
 */
export function Tick({
  checked,
  disabled,
  onChange,
  children,
  hint,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  hint?: ReactNode;
}) {
  const hintId = useId();
  return (
    <div>
      <label className="flex items-start gap-3 py-1.5 text-body text-ink touch:min-h-11 touch:py-3">
        <input
          type="checkbox"
          className="mt-0.5 touch:-mt-0.5"
          disabled={disabled}
          checked={checked}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="min-w-0">{children}</span>
      </label>
      {hint ? (
        <p id={hintId} className="-mt-1 max-w-prose pb-1.5 pl-7 text-meta text-ink-muted touch:-mt-2 touch:pl-9">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Group({ legend, children }: { legend: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 [overflow-wrap:anywhere]">
      <legend className={`${FIELD_LABEL} mb-1`}>{legend}</legend>
      {children}
    </fieldset>
  );
}

function InCall({
  agent,
  rule,
  canWrite,
  reason,
  stale,
}: {
  agent: AlertAgent;
  rule: AgentTeamAlert;
  canWrite: boolean;
  reason: string | null;
  /** Said where a later read of the same failed. */
  stale: ReactNode;
}) {
  const { session } = useClientRealm();
  const save = useSaveAgentTeamAlert(session, agent.id);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  // The page's own links and its address scroll to the row; it opens nothing by itself.
  const [open, setOpen] = useState(false);
  const team = rule.team_addresses;
  return (
    <SentenceRow
      id={TEAM_ALERTS_ANCHOR}
      icon={Bell}
      place="festival"
      end={
        <div title={reason ?? undefined}>
          <ToggleSwitch
            checked={rule.in_call}
            disabled={!canWrite}
            status={feedback.status}
            onChange={(next) => save.mutate({ in_call: next })}
            label={<span className="sr-only">Message my team while the caller is on the line</span>}
          />
        </div>
      }
    >
      {stale}
      Messages{" "}
      <ValueChip name="Who hears" verb="Open" open={open} onPress={() => setOpen(!open)}>
        {team === 0 ? "only you" : `you and ${team} ${team === 1 ? "other" : "others"}`}
      </ValueChip>{" "}
      while a caller waits for help
      <RowInfo about={`alerts from ${agent.name}`}>
        <p>
          {`If ${agent.name} cannot help, your team gets the caller's details.`}{" "}
          {`${agent.name} tells the caller someone will contact them.`}
        </p>
        <p>Who hears is set in Settings, Alerts. Which calls alert you afterwards is set on each campaign and Inbound line.</p>
      </RowInfo>
      {rule.in_call && !rule.in_call_live ? (
        <span className="block text-meta leading-snug text-warn">Off until someone on your team confirms.</span>
      ) : null}
      <OpenUnder open={open}>
        <WhoHears team={team} />
      </OpenUnder>
      <OpenUnder open={save.error != null}>
        <ProblemNotice error={save.error} />
      </OpenUnder>
    </SentenceRow>
  );
}

/** One link per campaign and line: their after-call alerts are set on their own pages. */
function AfterCall({ jobs, agentName }: { jobs: AgentTeamAlert["jobs"]; agentName: string }) {
  const { session, href } = useClientRealm();
  const [open, setOpen, row] = useOpenRow("after-call-alerts");
  if (jobs.length === 0) {
    return (
      <SentenceRow icon={Mail} place="rose" plain>
        After a call, alerts are set on each campaign and line
        <span className="mt-0.5 block text-meta text-ink-muted">{`None uses ${agentName} yet.`}</span>
      </SentenceRow>
    );
  }
  return (
    <SentenceRow ref={row} id="after-call-alerts" icon={Mail} place="rose">
      After a call, alerts are set on{" "}
      <ValueChip name="Alerts after a call" verb="Open" open={open} onPress={() => setOpen(!open)}>
        {jobs.length === 1 ? "its one job" : `its ${jobs.length} jobs`}
      </ValueChip>
      <OpenUnder open={open}>
        <ul>
          {jobs.map((job) => (
            <li key={`${job.kind}:${job.id}`}>
              <Link href={href(jobAlertsPath(session.orgSlug, job.kind, job.id))} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
                {job.name}{" "}
                <span className="font-normal text-ink-muted">{job.kind === "campaign" ? "Campaign" : "Inbound line"}</span>
              </Link>
            </li>
          ))}
        </ul>
      </OpenUnder>
    </SentenceRow>
  );
}
