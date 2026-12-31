"use client";

import { DataUseLoading, DataUseRow } from "@/app/admin/ops/DataUseRow";
import { PanelFrame } from "@/app/admin/ops/PanelFrame";
import { LockedReason } from "@/app/admin/ops/opsLanguage";
import { WithheldPanel, forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { ProblemNotice } from "@/components/ui";
import { useAttestInCallDataUse, useInCallDataUse, type InCallDataUse } from "@/lib/api/opsInCallDataUse";

type Access = { allowed: boolean; reason: string | null };

/**
 * Whether what callers say may go through our key to a provider, when calls answer on our own
 * model (D-839). Its own record, statement and step-up, apart from the dashboard's beside it:
 * our own model's checklist reads this one.
 */
export function InCallDataUsePanel({
  access,
  titled = true,
}: {
  access: Access;
  /** False where the step around it already says what it is. */
  titled?: boolean;
}) {
  const query = useInCallDataUse();

  if (isForbidden(query.error)) {
    return (
      <WithheldPanel
        title="What AI companies do with calls"
        reason={forbiddenReason(query.error) ?? "Your admin role cannot manage platform configuration."}
        subject="Whether callers' speech may go through our own model's key, and the latest record for it."
      />
    );
  }

  return (
    <PanelFrame
      title={titled ? "What AI companies do with calls" : null}
      description="Our own model stays off until its company's terms are recorded here."
      info={
        <p>
          When our own model answers calls, what every caller says goes through our key on every
          turn. Read the account&apos;s plan and its log-sharing setting in the company&apos;s own
          console and record them here. Our own model cannot be switched on until this is
          recorded.
        </p>
      }
    >
      {query.error != null && !query.data && (
        <ProblemNotice
          error={query.error}
          what="The in-call data-use record did not load."
          onRetry={() => void query.refetch()}
        />
      )}
      {query.error == null && !query.data && <DataUseLoading />}
      {!access.allowed && query.data && <LockedReason reason={access.reason} />}
      {query.data && (
        <ul className="divide-y divide-line">
          {query.data.providers.map((row) => (
            <li key={row.provider} className="py-3 first:pt-0 last:pb-0">
              <DataUseRow
                record={row}
                verdict={
                  row.permits
                    ? { tone: "ok", label: "Callers' speech may go here" }
                    : { tone: "warn", label: "Not confirmed for calls" }
                }
                reason={whyNot(row)}
                statement={query.data.statement}
                useSave={useAttestInCallDataUse}
                access={access}
              />
            </li>
          ))}
        </ul>
      )}
    </PanelFrame>
  );
}

function whyNot(row: InCallDataUse): string | null {
  if (row.permits) return null;
  if (row.attested_at === null) return "Nobody has recorded it yet. The dashboard's record does not count here.";
  return "The answers on record do not allow callers' speech: it needs the paid plan, and our content kept out. Our own model stays off.";
}
