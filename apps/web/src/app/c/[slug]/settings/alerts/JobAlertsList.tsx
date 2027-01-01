"use client";

import { ChevronRight, ListChecks, Megaphone, PhoneIncoming } from "lucide-react";
import { useState } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import { useCampaigns } from "@/lib/api/campaigns";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useClientSession } from "@/lib/api/session";
import type { AlertJobKind } from "@/lib/api/teamAlerts";

import { JobAlertsBody } from "../../campaigns/JobAlerts";

/** The most named at first: an account can have run dozens of campaigns. */
const FIRST = 12;

/**
 * "TELL ME WHEN AN ANSWER IS X", FOR EVERY CAMPAIGN AND LINE IN ONE PLACE (D-1048, W5.3). Each one's
 * rule reads its own "What it notes" list (`JobAlertsBody`, the same form its own page shows), so
 * the choices are exact answers, never free text. Pressing a name opens its rule under the names;
 * one never opened costs nothing, and one opened once keeps what is pressed in it.
 */
export function JobAlertsList() {
  const session = useClientSession();
  const campaigns = useCampaigns(session);
  const lines = useInboundLines(session);
  const failed = campaigns.error ?? lines.error;
  const jobs: { kind: AlertJobKind; id: string; name: string }[] = [
    ...(lines.data ?? []).map((l) => ({ kind: "line" as const, id: l.id, name: l.name })),
    ...(campaigns.data ?? [])
      .filter((c) => c.archived_at == null)
      .map((c) => ({ kind: "campaign" as const, id: c.id, name: c.name })),
  ];
  const [open, setOpen] = useState<string | null>(null);
  const [made, setMade] = useState<readonly string[]>([]);
  const [all, setAll] = useState(false);
  const shown = all ? jobs : jobs.slice(0, FIRST);
  return (
    <div id="alerts-on-answers" className="grid scroll-mt-24">
      <TintCard
        icon={ListChecks}
        place="sunrise"
        title="Also tell the team when a caller gives a chosen answer"
        end={
          <InfoTip label="alerts on answers" align="end">
            <p>Set per campaign or line, from the details it notes. The same choice is on its own page.</p>
          </InfoTip>
        }
      >
        <div className="mt-3.5 space-y-3">
          {failed != null ? (
            <ProblemNotice
              error={failed}
              what="Your campaigns and lines did not load."
              onRetry={() => {
                void campaigns.refetch();
                void lines.refetch();
              }}
            />
          ) : !campaigns.data || !lines.data ? (
            <Skeleton rows={2} label="Loading campaigns and lines" />
          ) : jobs.length === 0 ? (
            <p className="text-body text-ink-muted">No campaigns or lines yet.</p>
          ) : (
            <>
              <ul aria-label="Campaigns and lines" className="flex flex-wrap gap-2">
                {shown.map((job) => {
                  const key = `${job.kind}:${job.id}`;
                  const Icon = job.kind === "line" ? PhoneIncoming : Megaphone;
                  return (
                    <li key={key} className="max-w-full">
                      <button
                        type="button"
                        aria-expanded={open === key}
                        aria-controls={`alerts-of-${job.id}`}
                        onClick={() => {
                          setOpen(open === key ? null : key);
                          if (!made.includes(key)) setMade([...made, key]);
                        }}
                        className="press inline-flex min-h-9 max-w-full items-center gap-2 rounded-[1.125rem] bg-surface px-3.5 py-1.5 text-left text-body text-ink hover:bg-surface/70 aria-expanded:font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
                      >
                        <Icon aria-hidden className="size-4 shrink-0 text-(--place)" />
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {job.name}
                          <span className="sr-only">{job.kind === "line" ? ", inbound line" : ", campaign"}</span>
                        </span>
                        <ChevronRight aria-hidden className={`size-4 shrink-0 text-ink-muted transition-transform ${open === key ? "rotate-90" : ""}`} />
                      </button>
                    </li>
                  );
                })}
              </ul>
              {jobs.length > shown.length ? (
                <button type="button" className={`${TEXT_ACTION_SM} -mx-2`} onClick={() => setAll(true)}>
                  Show all {formatCount(jobs.length)}
                </button>
              ) : null}
              {jobs
                .filter((job) => made.includes(`${job.kind}:${job.id}`))
                .map((job) => (
                  <div
                    key={`${job.kind}:${job.id}`}
                    id={`alerts-of-${job.id}`}
                    role="group"
                    aria-label={job.name}
                    hidden={open !== `${job.kind}:${job.id}`}
                    className="rounded-card bg-surface p-3.5"
                  >
                    <JobAlertsBody kind={job.kind} jobId={job.id} inList />
                  </div>
                ))}
              {open === null ? <p className="text-meta text-ink-muted">Pick the answers on each.</p> : null}
            </>
          )}
        </div>
      </TintCard>
    </div>
  );
}
