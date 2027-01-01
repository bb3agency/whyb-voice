"use client";

import { DataUseLoading, DataUseRow } from "@/app/admin/ops/DataUseRow";
import { LockedReason } from "@/app/admin/ops/opsLanguage";
import { WithheldPanel, forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { Section } from "@/components/console/section";
import { ProblemNotice } from "@/components/ui";
import {
  useAttestDashboardDataUse,
  useDashboardDataUse,
  type DashboardDataUse,
} from "@/lib/api/opsDashboardDataUse";

/**
 * Whether each provider's terms for OUR account let the dashboard's AI run on it (D-477).
 *
 * No page the server can reach answers that, so an operator reads it in the provider's console
 * and puts their name to it, with the account it is about, so it can be checked again.
 *
 * `blocked_reason` is the server's own word on what is still missing, printed as sent, also after a
 * good record: somebody who recorded the answer and saw nothing change would think the save was lost.
 *
 * What callers say on calls has its own record (`InCallDataUsePanel`, D-839).
 */
export function DashboardDataUsePanel({
  access,
}: {
  access: { allowed: boolean; reason: string | null };
}) {
  const query = useDashboardDataUse();

  if (isForbidden(query.error)) {
    return (
      <WithheldPanel
        title="What AI companies do with our data"
        reason={forbiddenReason(query.error) ?? "Your admin role cannot manage platform configuration."}
        subject="Every provider Pip, the in-app AI assistant, could run on, whether it may today, and the latest record for each."
      />
    );
  }

  return (
    <Section
      title="What AI companies do with our data"
      description="Record whether each company may train on our dashboard data."
      info={
        <p>
          Gemini is the main model for Pip and every dashboard assist (reading photos,
          summaries, suggestions, drafts), and the standby answers last. Until Google is recorded here as not training on our data,
          all of those answer on a backup or stop. Whether a company may is a question about
          its terms for our account, so you read it in its own console and record it here.
          What callers say on calls that answer on our own model has its own record, What AI
          companies do with calls, which is the one our own model needs.
        </p>
      }
    >
      <div className="space-y-4">
        {/* No rows from a failed read: they would show what may run where, made up. */}
        {query.error && !query.data && (
          <ProblemNotice
            error={query.error}
            what="The data-use records did not load."
            onRetry={() => query.refetch()}
          />
        )}
        {!query.error && !query.data && <DataUseLoading />}
        {!access.allowed && query.data && <LockedReason reason={access.reason} />}
        {query.data && (
          <ul className="divide-y divide-line">
            {query.data.providers.map((row) => (
              <li key={row.provider} className="py-3 first:pt-0 last:pb-0">
                <DataUseRow
                  record={row}
                  verdict={
                    row.removed
                      ? { tone: "neutral", label: "No longer used" }
                      : row.eligible
                        ? { tone: "ok", label: "Pip may run here" }
                        : { tone: "warn", label: "Pip cannot run here" }
                  }
                  reason={whyNot(row)}
                  statement={query.data.statement}
                  useSave={useAttestDashboardDataUse}
                  access={access}
                  past={row.removed}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function whyNot(row: DashboardDataUse): string | null {
  if (row.eligible) return null;
  if (row.removed) return "Nothing is sent to it. What was recorded stays here.";
  if (row.attested_at !== null) {
    return `Recorded, but it still cannot run here. ${row.blocked_reason ?? ""}`.trim();
  }
  return `${row.blocked_reason ?? "Nobody has recorded it yet."} A "no" is worth recording too.`;
}
