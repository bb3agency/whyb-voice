"use client";

import { WithheldPanel } from "@/app/admin/withheld";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { NoticeBox, ProblemNotice, Skeleton, formatCount, formatINRExact } from "@/components/ui";
import { usePublicLookupsState } from "@/lib/api/publicLookups";
import { formatBillingMonth } from "@/lib/billingMonth";

import type { OpsAccess } from "./opsAccess";

/** What is ready, what is missing, and what lookups on calls have cost this month (D-1164). */
export function PublicLookupsPanel({ access }: { access: OpsAccess }) {
  const state = usePublicLookupsState(access.allowed);
  if (!access.allowed) {
    return (
      <WithheldPanel
        title="Live information on calls"
        reason={access.reason ?? "Your admin account cannot change platform configuration."}
        subject="What is ready, and this month's use and cost."
      />
    );
  }
  const data = state.data;
  return (
    <Section
      title="This month"
      action={
        data ? (
          <StatusPill tone={data.cap_reached ? "stop" : data.enabled ? "ok" : "neutral"}>
            {data.cap_reached
              ? "Stopped at the limit"
              : data.enabled
                ? "On for every client"
                : data.test_accounts > 0
                  ? `On for ${data.test_accounts} test ${data.test_accounts === 1 ? "account" : "accounts"}`
                  : "Off"}
          </StatusPill>
        ) : null
      }
    >
      {state.error ? <ProblemNotice error={state.error} onRetry={() => void state.refetch()} /> : null}
      {!data && !state.error ? <Skeleton rows={3} /> : null}
      {data ? (
        <div className="space-y-4">
          {!data.engine_offers_it ? (
            <NoticeBox tone="info" title="Not used on the present voice engine">
              Only our own call loop can offer it.
            </NoticeBox>
          ) : null}
          {data.missing.length > 0 ? (
            <NoticeBox tone="warn" title="Before it can be on for every client">
              <ul className="list-disc pl-5">
                {data.missing.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
            </NoticeBox>
          ) : null}
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Figure
              label="Web lookups"
              value={formatCount(data.web_lookups)}
              note={data.web_ready ? "Key and price saved" : "Not set up"}
            />
            <Figure
              label="Cost of web lookups"
              value={formatINRExact(data.web_cost_inr)}
              note={`Stops at ${formatINRExact(data.month_cap_inr)} in ${formatBillingMonth(data.month)}`}
            />
            <Figure
              label="Weather lookups"
              value={formatCount(data.weather_lookups)}
              note={
                data.weather_plan_inr && data.weather_ready
                  ? `Plan ${formatINRExact(data.weather_plan_inr)} a month`
                  : "Not set up"
              }
            />
          </dl>
        </div>
      ) : null}
    </Section>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div>
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-heading text-ink tabular-nums">{value}</dd>
      <dd className="text-meta text-ink-muted">{note}</dd>
    </div>
  );
}
