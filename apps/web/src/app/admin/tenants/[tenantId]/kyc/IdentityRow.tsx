"use client";

import { BadgeCheck } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { Disclosure, ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { useAdminAccess } from "@/app/admin/access";
import { Term } from "@/lib/glossary";
import { useRecordKyc, useTenantKyc } from "@/lib/api/admin";
import {
  KYC_STATUS_COPY,
  documentKindLabel,
  entityTypeLabel,
  isKnownKycStatus,
  type KycRecord,
} from "@/lib/api/kyc";
import { useAdminTenantKyc } from "@/lib/api/kycReview";
import { useRegulatedCaller } from "@/lib/api/regulatedCaller";

import { SavedNote, StatusPill } from "@/components/admin/kit";
import { ClientRow, RowParts } from "../clientRows";
import { FoldedPanel } from "../FoldedPanel";
import { ROW } from "../tenantSections";
import { FactList } from "./FactList";
import { KycRecordForm } from "./KycRecordForm";
import { DigiLockerPanel, KycReviewPanel, awaitsDecision, kycStatusLabel } from "./KycReviewPanel";
import { RegulatedCallerPanel, owesACheck } from "./RegulatedCallerPanel";
import { recordStamp } from "./kycDraft";

/**
 * A business's identity verification: the record behind "may this business have a phone
 * connection?".
 *
 * Read through impersonation, written through the admin surface (D-22): there is no
 * admin-realm read of a tenant's KYC, because `org:read` keeps it visible in a read-only
 * session, and the write is `admin:tenants` with the tenant in the PATH.
 *
 * The client's submission and the decision on it come first; our own record, the finance licence and
 * the DigiLocker switch are under it, each behind the fact it holds today.
 */
export function IdentityRow({ tenantId, tenantName, slug }: { tenantId: string; tenantName: string; slug: string }) {
  // Held here, not in the form: a successful write remounts the form by its key, and a
  // mutation held inside it would take the confirmation of the write down with it.
  const save = useRecordKyc(tenantId);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const record = useTenantKyc(slug);
  const review = useAdminTenantKyc(tenantId);
  const licenceRead = useRegulatedCaller(tenantId);
  const licence = licenceRead.data;
  const write = useAdminAccess("admin:tenants", "record an identity verification");
  const sent = review.data;
  const waits = sent !== undefined && awaitsDecision(sent);
  const verified = record.data?.is_verified === true;
  // What stops their calls and is not the decision itself: said while folded, one at a time.
  const also =
    licence && owesACheck(licence)
      ? "Licence to check"
      : licenceRead.isError && !licence
        ? "Licence did not load"
        : sent?.digilocker_required && sent.digilocker_outstanding
          ? "Waits for DigiLocker"
          : undefined;

  return (
    <ClientRow
      id={ROW.identity}
      title="Identity"
      tone="progress"
      icon={BadgeCheck}
      failed={(review.isError && !sent) || (record.isError && !record.data)}
      value={
        sent === undefined || record.data === undefined
          ? null
          : waits
            ? `Papers wait for your decision${verified ? ". They can already get a number" : ""}`
            : verified
              ? "Done, so they can get a number"
              : `${kycStatusLabel(sent.status)}. Needed before they get a number`
      }
      chip={waits ? "Decide" : also}
      chipTone="warn"
      done={verified && !waits && also === undefined}
      owed={waits}
      hint={
        <>
          <Term id="kyc" audience="operator" /> is needed before they get a number.
        </>
      }
    >
      <RowParts>
        <KycReviewPanel tenantId={tenantId} tenantName={tenantName} access={write} />
        <FoldedPanel
          title="Our identity check"
          subtitle={record.data ? <OurPill record={record.data} /> : undefined}
          defaultOpen={record.isError && !record.data}
        >
          <div className="space-y-4">
            <p className="text-body text-ink-muted">
              Verified unlocks numbers, and outgoing calls on self-serve and trial.{" "}
              <InfoTip label="our identity check">
                Saving replaces what is on file. Any status but Verified also clears who checked it
                and when.
              </InfoTip>
            </p>
          {record.isLoading ? (
            <Skeleton rows={4} />
          ) : !record.data ? (
            /* Withheld, not merely unpopulated: `status` is assigned outright by the upsert,
               so recording while the state is unreadable is a blind write that could close
               a telecom gate nobody saw open. A retry is the cheaper failure. */
            <ProblemNotice
              what="Our identity check did not load."
              error={record.error ?? new Error("No answer came back.")}
              onRetry={() => record.refetch()}
              note="You can record a check once it loads: saving blind could close a gate that is open."
            />
          ) : (
            <>
              <OnFile record={record.data} />
              <Disclosure
                // A new record folds the form away: its receipt stands under it.
                key={recordStamp(record.data)}
                variant="inline"
                headingLevel={4}
                title="Record a verification"
                defaultOpen={!record.data.recorded}
                className="border-t border-line pt-1 last:-mb-2"
              >
                {/* Remounted only when the STORED record changes, so an identical refetch
                    leaves a half-typed form alone (react.dev, "you might not need an
                    effect"). */}
                <KycRecordForm
                  key={recordStamp(record.data)}
                  save={save}
                  status={saveFeedback.status}
                  tenantName={tenantName}
                  record={record.data}
                  write={write}
                />
              </Disclosure>
              {save.error != null && <ProblemNotice error={save.error} />}
              {save.data && (
                <SavedNote>
                  {/* `status` is a plain string on the wire, so an unnameable member prints as
                      sent rather than blanking the confirmation. */}
                  Recorded as{" "}
                  {isKnownKycStatus(save.data.status)
                    ? KYC_STATUS_COPY[save.data.status].label
                    : save.data.status}
                  .
                </SavedNote>
              )}
            </>
          )}
        </div>
        </FoldedPanel>
        <RegulatedCallerPanel tenantId={tenantId} access={write} />
        <DigiLockerPanel tenantId={tenantId} access={write} />
      </RowParts>
    </ClientRow>
  );
}

/** Our verdict in a few words, on our own part. `is_verified` is the server's predicate, never recomputed. */
function OurPill({ record }: { record: KycRecord }) {
  if (!record.recorded) return <>Nothing on file</>;
  const status = record.status;
  const copy = status !== null && isKnownKycStatus(status) ? KYC_STATUS_COPY[status] : null;
  return (
    <StatusPill wrap tone={record.is_verified ? "ok" : (copy?.tone ?? "warn")}>
      {copy?.label ?? status ?? "Unknown"} · {record.is_verified ? "numbers allowed" : "numbers held"}
    </StatusPill>
  );
}

/**
 * What is filed right now — read from the server rather than echoed from the last write,
 * because `record_kyc` COALESCEs blank optional fields against the stored row.
 */
function OnFile({ record }: { record: KycRecord }) {
  if (!record.recorded) {
    return (
      <div>
        <p className="text-body text-ink-muted">
          Normal for a new account. Calls treat it as unverified.
        </p>
      </div>
    );
  }
  return (
    <div>
      <FactList
        rows={[
          { label: "Entity type", value: entityTypeLabel(record.entity_type) },
          { label: "Document", value: documentKindLabel(record.document_kind) },
          { label: "Reference", value: record.document_ref },
          { label: "Signatory", value: record.signatory_name },
          { label: "Evidence filed at", value: record.evidence_ref },
          { label: "Rejection reason", value: record.rejection_reason },
          { label: "Submitted", value: record.submitted_at ? formatIST(record.submitted_at, { year: true }) : null },
          { label: "Verified", value: record.verified_at ? formatIST(record.verified_at, { year: true }) : null },
        ]}
      />
    </div>
  );
}
