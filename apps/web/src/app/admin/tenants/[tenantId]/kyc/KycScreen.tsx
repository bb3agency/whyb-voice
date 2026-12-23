"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";

import { Disclosure, ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack } from "@/components/console/panel";
import { useAdminAccess } from "@/app/admin/access";
import { Term } from "@/lib/glossary";
import { useRecordKyc, useTenant, useTenantKyc } from "@/lib/api/admin";
import {
  KYC_STATUS_COPY,
  documentKindLabel,
  entityTypeLabel,
  isKnownKycStatus,
  type KycRecord,
} from "@/lib/api/kyc";
import { useAdminTenantKyc } from "@/lib/api/kycReview";

import { SavedNote, StatusPill } from "@/components/admin/kit";
import { FactList, SubHeading } from "./FactList";
import { KycRecordForm } from "./KycRecordForm";
import { DigiLockerPanel, KycReviewPanel, ReviewPill, awaitsDecision } from "./KycReviewPanel";
import { RegulatedCallerPanel } from "./RegulatedCallerPanel";
import { recordStamp } from "./kycDraft";

/**
 * A business's identity verification: the record behind "may this business have a phone
 * connection?".
 *
 * Read through impersonation, written through the admin surface (D-22): there is no
 * admin-realm read of a tenant's KYC, because `org:read` keeps it visible in a read-only
 * session, and the write is `admin:tenants` with the tenant in the PATH.
 *
 * The client's submission and the decision on it are the page; our own record and the DigiLocker
 * switch stand beside it, each behind the fact it holds today.
 */
export function KycScreen({ tenantId }: { tenantId: string }) {
  const tenant = useTenant(tenantId).data;
  const slug = tenant?.slug ?? "";
  // Held here, not in the form: a successful write remounts the form by its key, and a
  // mutation held inside it would take the confirmation of the write down with it.
  const save = useRecordKyc(tenantId);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const record = useTenantKyc(slug);
  const review = useAdminTenantKyc(tenantId);
  const write = useAdminAccess("admin:tenants", "record an identity verification");

  // The tenant layout resolves this before mounting the page.
  if (!tenant) return null;

  return (
    <PageStack>
      <PageTop
        // The client's own submission only: our check says its state in its own card.
        status={review.data && <ReviewPill status={review.data.status} />}
        summary={
          <>
            {review.data && awaitsDecision(review.data) ? <b>Their papers wait for your decision. </b> : null}
            {record.data?.is_verified ? (
              // New papers can wait beside a check that already passed.
              review.data && awaitsDecision(review.data) ? (
                "They can already get a number."
              ) : (
                <>
                  <Term id="kyc" audience="operator" /> is done, so they can get a number.
                </>
              )
            ) : (
              <>
                <Term id="kyc" audience="operator" /> is needed before they get a number.
              </>
            )}
          </>
        }
      />

      <PageColumns
        side={
          <>
      <Section
        panel
        headingLevel={3}
        title="Our identity check"
        description="Verified unlocks numbers, and outgoing calls on self-serve and trial."
        info={
          <p>
            Saving replaces what is on file. Any status but Verified also clears who checked it
            and when.
          </p>
        }
      >
        <div className="space-y-4">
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
                  tenantName={tenant.name}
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
      </Section>
            <RegulatedCallerPanel tenantId={tenantId} access={write} />
            <DigiLockerPanel tenantId={tenantId} access={write} />
          </>
        }
      >
        <KycReviewPanel tenantId={tenantId} tenantName={tenant.name} access={write} />
      </PageColumns>
    </PageStack>
  );
}

/** Our verdict in a few words, on our own card. `is_verified` is the server's predicate, never recomputed. */
function OurPill({ record }: { record: KycRecord }) {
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
        <SubHeading>Nothing on file</SubHeading>
        <p className="text-body text-ink-muted">
          Normal for a new account. Calls treat it as unverified.
        </p>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3">
        <OurPill record={record} />
      </div>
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
