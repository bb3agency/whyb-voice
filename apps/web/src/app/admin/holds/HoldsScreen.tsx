"use client";

import Link from "next/link";

import { NAME_LINK, QueueList, QueueRow } from "@/app/admin/QueueRow";
import { StatusPill } from "@/components/admin/kit";
import { NoticeBox, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatIST } from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { planLabel, useHeldTenants } from "@/lib/api/admin";
import {
  WAIT_BREACH_HOURS,
  holdRule,
  hoursWaiting,
  waitBand,
  waitedFor,
  waitsOnUs,
  type HeldTenant,
} from "@/lib/api/holds";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

/**
 * THE OPS WORK QUEUE: accounts that cannot dial until someone here acts, oldest first.
 *
 * Subscriber KYC holds tenants, and without this queue an operator found a held account
 * when the client emailed to ask why nothing
 * worked, which is worst for the accounts that never complain and simply churn.
 *
 * - **The wait is on every row**, as a banded DURATION, never a date to subtract.
 * - **Every row ends in a control**: each rule names the screen that clears it, deduped by
 *   destination, and a rule this build does not know still sends the operator somewhere real.
 * - **Empty is the GOOD state**, and is said only when the server answered. A failed or
 *   PAUSED read (TanStack parks a query while the browser is offline: `isLoading` false,
 *   `error` null) gets its own branch: "nobody is waiting" is a claim about the world.
 *
 * The server's order is kept (oldest signup first is triage). Hard rule 6 is a property of
 * the payload: no phone, no document reference, no reviewer prose — and nothing here
 * fetches any of it back.
 */
export function HoldsScreen() {
  const queue = useHeldTenants();
  const every = queue.data ?? [];
  const rows = every.filter(waitsOnUs);
  const theirs = every.filter((row) => !waitsOnUs(row));
  // One clock for the whole render, so rows cannot land in different bands.
  const now = Date.now();
  const breaching = rows.filter((row) => hoursWaiting(row.signed_up_at, now) >= WAIT_BREACH_HOURS);

  /*
   * DEPTH AND AGE, NOT THE ROSTER: every row names a business that cannot dial, so counts go
   * and names do not. The longest wait is a DURATION from the same `now` as the rows.
   */
  useCopilotSurface({
    route: "/admin/holds",
    title: "Waiting on us",
    realm: "admin",
    fields: [],
    facts: queue.data
      ? [
          { key: "waiting", label: "Accounts waiting on us", value: String(rows.length) },
          { key: "waiting_on_them", label: "Accounts waiting on the client's own step", value: String(theirs.length) },
          {
            key: "breaching",
            label: `Waiting longer than ${WAIT_BREACH_HOURS / 24} days`,
            value: String(breaching.length),
          },
          {
            key: "longest_wait",
            label: "Longest anyone has waited",
            value: rows.length === 0 ? "nobody is waiting" : waitedFor(longestWait(rows), now),
          },
          {
            key: "rules",
            label: "Which gates are holding accounts",
            value:
              [...new Set(every.flatMap((row) => row.holds))]
                .map((rule) => holdRule(rule)?.label ?? rule)
                .sort()
                .join(", ") || "none",
          },
        ]
      : [
          {
            key: "queue",
            label: "The hold queue",
            value: queue.error ? "could not be read" : "still loading",
          },
        ],
    apply: noFill,
  });

  return (
    <PageStack>
      <PageTop
        status={
          <InfoTip label="held accounts" align="start">
            These clients cannot call out until we act. The longest wait comes first. A row leaves when its hold is cleared.
          </InfoTip>
        }
      />
      {queue.isLoading || queue.error || queue.data === undefined || rows.length === 0 ? (
        <Panel>
          {queue.isLoading ? (
            <Skeleton rows={4} />
          ) : queue.error ? (
            <ProblemNotice
              error={queue.error}
              what="Held accounts did not load."
              note="Someone may still be waiting."
              onRetry={() => void queue.refetch()}
            />
          ) : queue.data === undefined ? (
            <NoticeBox tone="warn" title="Held accounts did not load">
              <p>Someone may still be waiting.</p>
            </NoticeBox>
          ) : (
            <EmptyState message="Nobody is waiting on us." />
          )}
        </Panel>
      ) : (
        <QueueList label="Accounts held on us">
          {rows.map((row) => (
            <HoldRow key={row.tenant_id} row={row} now={now} sameName={every.some((other) => other !== row && other.name === row.name)} />
          ))}
        </QueueList>
      )}
      {theirs.length > 0 ? (
        <QueueList
          label="Waiting on the client"
          before={
            <>
              <h2 className="text-heading text-ink">Waiting on the client</h2>
              <p className="text-body text-ink-muted">Their own step, on Verify your business. Remind them if they are slow.</p>
            </>
          }
        >
          {theirs.map((row) => (
            <HoldRow key={row.tenant_id} row={row} now={now} sameName={every.some((other) => other !== row && other.name === row.name)} />
          ))}
        </QueueList>
      ) : null}
    </PageStack>
  );
}

/** The earliest signup on the list — only called with a non-empty list. */
function longestWait(rows: HeldTenant[]): string {
  return rows.reduce((oldest, row) =>
    new Date(row.signed_up_at) < new Date(oldest.signed_up_at) ? row : oldest,
  ).signed_up_at;
}

function HoldRow({ row, now, sameName }: { row: HeldTenant; now: number; sameName: boolean }) {
  // Two rules can share a remedy (`kyc_missing` and `kyc_not_verified`), so destinations
  // are deduped by href rather than offering the same page twice.
  const remedies = new Map<string, string>();
  for (const rule of row.holds) {
    const copy = holdRule(rule);
    if (copy) remedies.set(copy.screen(row.tenant_id), copy.cta);
  }
  // A rule this build cannot name still has an account behind it: send the operator somewhere real
  // rather than inventing a remedy.
  const unknown = row.holds.some((rule) => holdRule(rule) === null);
  if (unknown) remedies.set(`/admin/tenants/${row.tenant_id}`, "Open the account");
  const signedUp = `Signed up ${formatIST(row.signed_up_at, { year: true })} IST, ${planLabel(row.plan_tier)}`;

  return (
    <QueueRow
      name={
        <>
          <Link href={`/admin/tenants/${row.tenant_id}`} className={NAME_LINK}>
            {row.name}
          </Link>
          {/* Two branches with one name are told apart by their address, or the wrong one is opened. */}
          {sameName ? <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">/c/{row.slug}</span> : null}
        </>
      }
      about={`${row.holds.map((rule) => holdRule(rule)?.label ?? rule).join(", ")}${unknown ? ". Unknown hold. Open the account." : ""}`}
      state={
        <span title={signedUp}>
          <span className="sr-only">Waiting </span>
          <StatusPill tone={waitBand(row.signed_up_at, now)}>{waitedFor(row.signed_up_at, now)}</StatusPill>
          <span className="sr-only">. {signedUp}</span>
        </span>
      }
      action={
        <span className="flex flex-wrap justify-end gap-2">
          {[...remedies].map(([href, cta]) => (
            <Link key={href} href={href} aria-label={`${cta}: ${row.name}`} className={SECONDARY_BUTTON_SM}>
              {cta}
            </Link>
          ))}
        </span>
      }
    />
  );
}
