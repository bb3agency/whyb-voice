"use client";

import { useState } from "react";
import { ListChecks } from "lucide-react";

import { Disclosure, ProblemNotice, Skeleton } from "@/components/ui";
import { useCampaigns } from "@/lib/api/campaigns";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useClientSession } from "@/lib/api/session";
import type { AlertJobKind } from "@/lib/api/teamAlerts";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../../campaigns/FoldSection";
import { JobAlertsBody } from "../../campaigns/JobAlerts";

/**
 * "TELL ME WHEN AN ANSWER IS X", FOR EVERY CAMPAIGN AND LINE IN ONE PLACE (D-1048, W5.3).
 * Each job's rule reads that job's own "What it notes" list (`JobAlertsBody`, the same form
 * its own page shows), so the choices are exact answers, never free text. Opening a row
 * loads its rule; a closed row costs nothing.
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

  return (
    <FoldSection
      id="alerts-on-answers"
      title="Alerts on answers"
      tone="test"
      icon={ListChecks}
      value={
        <RowValue>
          {failed != null && !(campaigns.data && lines.data)
            ? NOT_LOADED
            : !campaigns.data || !lines.data
              ? null
              : jobs.length === 0
                ? "No campaigns or lines yet"
                : `${jobs.length} ${jobs.length === 1 ? "campaign or line" : "campaigns and lines"}`}
        </RowValue>
      }
      hint="Hear about calls where a detail has the answer you pick."
      info={<p>Set per campaign or line, from the details it notes. The same choice is on its own page.</p>}
    >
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
        <Skeleton rows={10} label="Loading campaigns and lines" />
      ) : jobs.length === 0 ? (
        <p className="text-body text-ink-muted">No campaigns or lines yet.</p>
      ) : (
        // A row's own sides are the section's, so the list reaches the edges and its names still
        // begin under the name of the section.
        <div className="-mx-(--panel-x) -my-(--panel-y) divide-y divide-line">
          {jobs.map((job) => (
            <JobRow key={`${job.kind}:${job.id}`} kind={job.kind} id={job.id} name={job.name} />
          ))}
        </div>
      )}
    </FoldSection>
  );
}

function JobRow({ kind, id, name }: { kind: AlertJobKind; id: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Disclosure
      variant="row"
      headingLevel={3}
      title={name}
      subtitle={kind === "line" ? "Inbound line" : "Campaign"}
      onToggle={setOpen}
    >
      {open ? <JobAlertsBody kind={kind} jobId={id} showWhoHears={false} /> : null}
    </Disclosure>
  );
}
