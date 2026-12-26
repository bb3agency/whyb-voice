"use client";

import { PhoneForwarded } from "lucide-react";

import { StatusPill } from "@/components/console/statusPill";
import {
  CARRIER_LABEL,
  LINE_KIND_LABEL,
  OPERATOR_COPY,
  STATUS_COPY,
} from "@/components/forwarding/copy";
import { Fact, ProblemNotice, Skeleton, formatIST, formatPhone } from "@/components/ui";
import { useAdminForwarding, type ForwardedLine } from "@/lib/api/forwarding";
import { lookup } from "@/lib/lookup";

import { ClientRow } from "../clientRows";
import { ROW } from "../tenantSections";

/**
 * THE CLIENT'S EXISTING NUMBER, as an operator sees it (D-746): the published number, how it
 * forwards, whether the last test found it working, and the two findings a test records.
 * Read-only; the client runs the test from their own account. The folded row says its verdict.
 */
/** A line's state in words; one this page does not know reads as not checked rather than ending the page. */
function statusOf(status: ForwardedLine["status"]) {
  return lookup(STATUS_COPY, status) ?? { text: "Not known", tone: "neutral" as const };
}

/** Label over a short value, two to a row on a phone and four beside the page's side column. */
const FACT_GRID = "grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0";

/** Their own number as a row: what the last test found, and a chip where callers may not get through. */
export function ForwardingRow({ tenantId }: { tenantId: string }) {
  const forwarding = useAdminForwarding(tenantId);
  const lines = forwarding.data?.lines ?? null;
  // The worst of them: one number that does not ring is not hidden behind one that does.
  const broken = lines?.find((line) => line.status === "not_working");
  const quiet = lines?.find((line) => line.quiet_since);
  const first = broken ?? quiet ?? lines?.[0];
  return (
    <ClientRow
      id={ROW.ownNumber}
      title="Their own number"
      tone="agent"
      icon={PhoneForwarded}
      failed={forwarding.isError && !forwarding.data}
      value={
        first && lines
          ? `${statusOf(first.status).text}${lines.length > 1 ? `, and ${lines.length - 1} more` : ""}`
          : lines
            ? "None set up"
            : null
      }
      chip={broken ? statusOf(broken.status).text : quiet ? "No calls lately" : undefined}
      chipTone={broken ? statusOf(broken.status).tone : "warn"}
      hint="The number the client already publishes, forwarded to their WHYB Voice number."
      info="The client sets the forward on their own phone. The test call rings it from our side and records which number arrived and whether two calls at once got through."
    >
      <ForwardingCard tenantId={tenantId} />
    </ClientRow>
  );
}

export function ForwardingCard({ tenantId }: { tenantId: string }) {
  const forwarding = useAdminForwarding(tenantId);
  const data = forwarding.data;
  return (
    <>
      {forwarding.isLoading ? (
        <Skeleton rows={3} label="Loading the client's existing number" />
      ) : forwarding.error || !data ? (
        <ProblemNotice what="The client's existing number did not load." error={forwarding.error ?? new Error("No answer came back.")} onRetry={() => void forwarding.refetch()} />
      ) : (
        <div className="divide-y divide-line">
          {data.lines.length === 0 ? (
            <p className="pb-3 text-body text-ink-muted">No existing number set up.</p>
          ) : (
            data.lines.map((line) => {
              const status = statusOf(line.status);
              return (
                <dl key={line.id} className={FACT_GRID}>
                  <Fact label="Published number">
                    <span className="whitespace-nowrap tabular-nums">{formatPhone(line.e164)}</span>
                  </Fact>
                  <Fact label="Line">
                    {line.line_kind === "mobile"
                      ? `${LINE_KIND_LABEL.mobile} · ${CARRIER_LABEL[line.carrier]}`
                      : LINE_KIND_LABEL[line.line_kind]}
                  </Fact>
                  <Fact label="Forwards to">
                    {line.whyb_number_e164 ? (
                      <span className="whitespace-nowrap tabular-nums">{formatPhone(line.whyb_number_e164)}</span>
                    ) : (
                      "Not set yet"
                    )}
                  </Fact>
                  {/* With one number the row already says this. */}
                  {data.lines.length > 1 && (
                    <Fact label="Forwarding">
                      <StatusPill tone={status.tone}>{status.text}</StatusPill>
                    </Fact>
                  )}
                  <Fact label="Mode">{OPERATOR_COPY.mode(line.mode, line.ring_seconds)}</Fact>
                  <Fact label="Last test">
                    {line.last_tested_at
                      ? `${formatIST(line.last_tested_at)}${line.last_test_outcome ? ` · ${OPERATOR_COPY.outcome[line.last_test_outcome]}` : ""}`
                      : "Never tested"}
                  </Fact>
                  <Fact label="Caller ID">
                    {line.caller_id_finding ? OPERATOR_COPY.callerId[line.caller_id_finding] : "Not known yet"}
                  </Fact>
                  <Fact label="Two calls at once">
                    {line.concurrency_finding ? OPERATOR_COPY.concurrency[line.concurrency_finding] : "Not known yet"}
                  </Fact>
                  {line.quiet_since && <Fact label="Quiet since">{formatIST(line.quiet_since)}</Fact>}
                </dl>
              );
            })
          )}
          {/* One fact, so it has the whole row. */}
          <dl className="py-4 first:pt-0 last:pb-0">
            <Fact label="Save-our-number message">
              {data.save_number_enabled ? `On · ${data.save_number_sent} sent` : "Off"}
            </Fact>
          </dl>
        </div>
      )}
    </>
  );
}
