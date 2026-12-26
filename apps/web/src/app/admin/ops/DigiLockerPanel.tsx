"use client";

import Link from "next/link";

import { configHref } from "@/app/admin/ops/config/configSections";
import { WithheldPanel } from "@/app/admin/withheld";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { CopyButton } from "@/components/interior/copy-button";
import { MonoValue, NoticeBox, ProblemNotice, Skeleton } from "@/components/ui";
import { useCheckDigiLocker, useDigiLockerSetup } from "@/lib/api/digilockerSetup";

import type { OpsAccess } from "./opsAccess";

/**
 * Setting DigiLocker up, under the settings it reads: the address to register, what is still
 * missing, and whether DigiLocker takes the ID and secret (D-1213, `runbooks/digilocker.md`).
 */
export function DigiLockerPanel({ access }: { access: OpsAccess }) {
  const setup = useDigiLockerSetup(access.allowed);
  const check = useCheckDigiLocker();
  const feedback = useActionFeedback(check, { errorDisplay: "inline" });
  if (!access.allowed) {
    return (
      <WithheldPanel
        title="DigiLocker"
        reason={access.reason ?? "Your admin account cannot change platform configuration."}
        subject="The address to register, and what is still missing."
      />
    );
  }
  const data = setup.data;
  return (
    <Section
      title="DigiLocker"
      action={
        data ? (
          <StatusPill tone={data.offered ? "ok" : "neutral"}>{data.offered ? "Offered to clients" : "Off"}</StatusPill>
        ) : null
      }
    >
      {setup.error ? <ProblemNotice error={setup.error} onRetry={() => void setup.refetch()} /> : null}
      {!data && !setup.error ? <Skeleton rows={3} /> : null}
      {data ? (
        <div className="space-y-4">
          <div>
            <h3 className="text-body font-semibold text-ink">Return address</h3>
            <p className="text-meta text-ink-muted">Register it with DigiLocker exactly as it is.</p>
            <div className="mt-1 flex items-center gap-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <MonoValue>{data.return_address}</MonoValue>
              </span>
              <CopyButton value={data.return_address} label="Copy the return address" />
            </div>
          </div>
          {data.missing.length > 0 ? (
            <NoticeBox tone="warn" title="Still missing">
              <ul className="list-disc pl-5">
                {data.missing.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
              <Link href={configHref("credentials")} className={TEXT_ACTION}>
                Credentials and keys
              </Link>
            </NoticeBox>
          ) : !data.offered ? (
            <p className="max-w-prose text-body text-ink">
              Saved. Clients see it once Owners verify through is set to DigiLocker. Before that, the
              privacy notice must name DigiLocker.
            </p>
          ) : null}
          {check.error ? <ProblemNotice error={check.error} what="The check did not run." /> : null}
          <div role="status" className="empty:hidden">
            {check.data ? (
              <NoticeBox tone={check.data.ok ? "ok" : "warn"} title={check.data.ok ? "Accepted" : "Not accepted yet"}>
                {check.data.said}
              </NoticeBox>
            ) : null}
          </div>
          <ActionButton
            variant="secondary"
            status={feedback.status}
            pendingLabel="Asking DigiLocker…"
            onClick={() => check.mutate()}
          >
            {check.data ? "Check again" : "Check now"}
          </ActionButton>
        </div>
      ) : null}
    </Section>
  );
}
