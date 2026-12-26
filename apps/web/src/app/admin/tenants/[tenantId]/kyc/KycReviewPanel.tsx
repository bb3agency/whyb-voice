"use client";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PanelSections } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmDialog } from "@/components/confirmDialog";
import {
  ANY_LENGTH_LABEL,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  Fact,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatIST,
} from "@/components/ui";
import type { AdminAccess } from "@/app/admin/access";
import { KYC_STATUS_COPY, isKnownKycStatus } from "@/lib/api/kyc";
import { lookup } from "@/lib/lookup";
import {
  KycViewerBlockedError,
  openKycDocument,
  useAdminTenantKyc,
  useKycReviewQueue,
  useReviewKyc,
  useSetDigiLockerRequirement,
  type AdminKyc,
} from "@/lib/api/kycReview";
import { wordsFor } from "@/lib/plainWords";
import { useLanded } from "@/app/admin/useLanded";
import { useToast } from "@/components/arc/toast";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FoldedPanel } from "../FoldedPanel";

/** Said under the two buttons and again in the question each one asks. */
const FILE_GOES = "Either decision deletes the owner's ID file.";

const ID_TYPE_LABEL: Record<string, string> = { aadhaar: "Aadhaar", pan: "PAN" };
const KIND_LABEL: Record<string, string> = {
  gst: "GST certificate",
  incorporation: "Certificate of Incorporation",
  udyam: "Udyam certificate",
  aadhaar: "Aadhaar copy (no longer accepted)",
  pan_card: "PAN card",
};

/** The Income Tax Department's free "Verify Your PAN" service (D-696). */
export const VERIFY_PAN_URL = "https://eportal.incometax.gov.in/iec/foservices/#/pre-login/verifyYourPAN";

/**
 * D-692 review: the client's declared details, the files on record, approve or reject, and
 * "require DigiLocker". A document review is approved only after the reviewer has matched the
 * PAN, name and date of birth at Income Tax and ticked that it matched (D-696). The owner's ID file is deleted by the server the moment a decision
 * is recorded, so the reviewer opens it before deciding.
 */
export function KycReviewPanel({
  tenantId,
  tenantName,
  access,
}: {
  tenantId: string;
  tenantName: string;
  access: AdminAccess;
}) {
  const kyc = useAdminTenantKyc(tenantId);
  // A re-read that failed over an answer we have keeps the review and the reason typed in it.
  if (kyc.error && !kyc.data)
    return (
      <ProblemNotice what="The client's documents did not load." error={kyc.error} onRetry={() => void kyc.refetch()} />
    );
  if (!kyc.data)
    return (
      <Skeleton rows={6} label="Loading the verification review" />
    );
  return <ReviewCard tenantId={tenantId} tenantName={tenantName} record={kyc.data} access={access} />;
}

/**
 * "Require DigiLocker", beside the review. Says nothing while unread: the review says why. Left
 * out while no client could finish one here, unless it is already required and can be lifted.
 */
export function DigiLockerPanel({ tenantId, access }: { tenantId: string; access: AdminAccess }) {
  const kyc = useAdminTenantKyc(tenantId);
  if (!kyc.data || !(kyc.data.digilocker_offered || kyc.data.digilocker_required)) return null;
  return <DigiLockerCard tenantId={tenantId} record={kyc.data} access={access} />;
}

/** The client has sent their papers and nobody here has answered. */
export function awaitsDecision(record: AdminKyc): boolean {
  return record.status === "submitted" || record.status === "in_review";
}

/** The status as the KYC page's own pill names it; a status this build does not know, as itself. */
export function kycStatusLabel(status: string | null): string {
  if (status === null) return "Nothing on file";
  return isKnownKycStatus(status) ? KYC_STATUS_COPY[status].label : status;
}

function ReviewCard({
  tenantId,
  tenantName,
  record,
  access,
}: {
  tenantId: string;
  tenantName: string;
  record: AdminKyc;
  access: AdminAccess;
}) {
  const review = useReviewKyc(tenantId);
  // The controls go with the decision, so what happened is said in a toast.
  const reviewFeedback = useActionFeedback(review, {
    errorDisplay: "inline",
    successToast: (_data, vars) =>
      vars.decision === "approve" ? `${tenantName} approved` : `${tenantName} rejected. The client is told why.`,
  });
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const [documentRef, setDocumentRef] = useState("");
  const [reason, setReason] = useState("");
  // The tick is about the files it was made for: a client that sends others while this page is open
  // must be checked again.
  const papers = record.documents.map((document) => document.id).join();
  const [checkedPapers, setCheckedPapers] = useState<string | null>(null);
  const panChecked = checkedPapers === papers;
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<unknown>(null);
  useUnsavedGuard(`${documentRef}${reason}`.trim() !== "");
  const waiting = awaitsDecision(record);
  const [decided, setDecided] = useState(false);
  const { toast } = useToast();
  useLanded(review.error, deciding !== null && !waiting, () => {
    toast({ kind: "success", title: `${tenantName}: ${kycStatusLabel(record.status).toLowerCase()}` });
    review.reset();
    setDeciding(null);
    setDecided(true);
  });
  const business = record.documents.find((document) => document.slot === "business");
  const documentReview = record.kyc_path === "manual";

  return (
    <>
      <PanelSections>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body sm:grid-cols-4">
        <Fact label="Business">{record.legal_business_name ?? "—"}</Fact>
        <Fact label="Owner">{record.owner_name ?? "—"}</Fact>
        <Fact label="Owner ID">
          {record.owner_id_type ? `${lookup(ID_TYPE_LABEL, record.owner_id_type) ?? record.owner_id_type} ${record.owner_id_masked ?? ""}` : "—"}
        </Fact>
        {record.verified_name && (
          <Fact label="DigiLocker name">
            <span className={record.name_match === false ? "font-semibold text-danger" : undefined}>
              {record.verified_name}
              {record.name_match === false ? ". Does not match the owner" : record.name_match ? ". Matches" : ""}
            </span>
          </Fact>
        )}
        <Fact label="GST">{record.gst_registered === null ? "—" : record.gst_registered ? `Yes, ${record.gstin ?? ""}` : "No"}</Fact>
        <Fact label="Checked by">
          {record.kyc_path === "digilocker" ? "DigiLocker" : record.kyc_path === "manual" ? "Document review" : "—"}
        </Fact>
        {record.owner_pan_checked && (
          <Fact label="PAN check">
            {[
              "PAN details matched at Income Tax",
              record.owner_pan_checked_by && `checked by ${record.owner_pan_checked_by}`,
              record.owner_pan_checked_at && `on ${formatIST(record.owner_pan_checked_at, { year: true })}`,
            ]
              .filter(Boolean)
              .join(", ")}
          </Fact>
        )}
        {(record.verified_name || (record.digilocker_verified_at && record.name_match !== null)) && (
          // A check asked of a business already verified leaves its record as it was, so the name
          // is not on it; whether it matched is.
          <Fact label="DigiLocker name">
            <span className={record.name_match === false ? "font-semibold text-danger" : undefined}>
              {[
                record.verified_name,
                record.name_match === false ? "Does not match the owner" : record.name_match ? "Matches" : null,
              ]
                .filter(Boolean)
                .join(". ")}
            </span>
          </Fact>
        )}
        {record.digilocker_verified_at && (
          <Fact label="DigiLocker check">Done on {formatIST(record.digilocker_verified_at, { year: true })}</Fact>
        )}
        {record.verification_provider === "digilocker" && record.verification_reference && (
          <Fact label="DigiLocker reference">{record.verification_reference}</Fact>
        )}
        <Fact label="Pledge">
          {record.pledge_accepted_version === null
              ? "Not accepted"
              : record.pledge_accepted_version === record.pledge_current_version
                ? `Accepted (version ${record.pledge_accepted_version})`
                : `Outdated (version ${record.pledge_accepted_version} of ${record.pledge_current_version})`}
        </Fact>
      </dl>

      <div>
      <h3 className="text-body font-semibold text-ink">Files</h3>
      {record.documents.length === 0 ? (
        <p className="text-body text-ink-muted">No files on record.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line text-body">
          {record.documents.map((document) => (
            <li key={document.id} className="flex items-center justify-between gap-3 py-2 last:pb-0">
              <span className="min-w-0 [overflow-wrap:anywhere]">{wordsFor(KIND_LABEL, document.kind)}</span>
              {document.held ? (
                <button
                  type="button"
                  className={`${SECONDARY_BUTTON} shrink-0`}
                  disabled={opening === document.id}
                  onClick={() => {
                    setOpening(document.id);
                    setOpenError(null);
                    openKycDocument(tenantId, document.id)
                      .catch((error: unknown) => setOpenError(error))
                      .finally(() => setOpening(null));
                  }}
                >
                  Open
                </button>
              ) : (
                <span className="shrink-0 text-ink-muted">Deleted after review</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {openError instanceof KycViewerBlockedError ? (
        <p role="alert" className="mt-2 text-body text-danger">
          {openError.message}
        </p>
      ) : (
        <ProblemNotice error={openError} />
      )}
      </div>

      {waiting && (
        <div className="space-y-3">
          <RestrictionNote reason={access.reason} />
          {documentReview && (
            <NoticeBox tone="neutral" title="Check the PAN at Income Tax before approving">
              <ol className="mt-1 list-decimal space-y-1 pl-5">
                <li>Open the PAN card file and read the PAN, the full name and the date of birth.</li>
                <li>
                  Enter them at{" "}
                  <a href={VERIFY_PAN_URL} target="_blank" rel="noopener noreferrer" className="underline">
                    Income Tax: Verify Your PAN
                  </a>{" "}
                  with your own mobile number, and type the OTP it sends. One mobile can check at most 5 PANs a day.
                </li>
                <li>Approve only if it says the details match. If they do not, reject and say which detail differs.</li>
              </ol>
              <p className="mt-1">We store only that the details matched, who checked and when; never the date of birth.</p>
            </NoticeBox>
          )}
          {business && business.kind !== "gst" && (
            <label className="block">
              <span className={FIELD_LABEL}>Registry number checked (CIN, LLPIN or Udyam)</span>
              {/* A registry identifier, not a word: a phone keyboard would autocorrect and
                  lower-case it, and autofill would offer unrelated history. */}
              <input
                className={FIELD}
                value={documentRef}
                disabled={!access.allowed}
                onChange={(event) => setDocumentRef(event.target.value)}
                maxLength={64}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
          )}
          {documentReview && (
            <label className="flex items-start gap-2 text-body text-ink">
              <input
                type="checkbox"
                className="mt-1"
                checked={panChecked}
                disabled={!access.allowed}
                onChange={(event) => setCheckedPapers(event.target.checked ? papers : null)}
              />
              <span>PAN details matched at Income Tax (PAN, full name and date of birth)</span>
            </label>
          )}
          <div className="flex flex-wrap items-end gap-x-2 gap-y-3">
            <label className="block min-w-0 flex-1 basis-80">
              <span className={FIELD_LABEL}>Reason (required to reject; shown to the client)</span>
              <textarea className={`${FIELD} block`} value={reason} disabled={!access.allowed} onChange={(event) => setReason(event.target.value)} rows={1} maxLength={500} />
            </label>
            <ActionButton
              variant="secondary"
              disabled={!access.allowed || !reason.trim()}
              onClick={() => setDeciding("reject")}
            >
              Reject
            </ActionButton>
            <ActionButton
              disabled={!access.allowed || (documentReview && !panChecked)}
              onClick={() => setDeciding("approve")}
            >
              <Check aria-hidden className="h-4 w-4" />
              Approve
            </ActionButton>
          </div>
          {access.allowed && documentReview && !panChecked && (
            <p className="text-meta text-ink-muted">Tick the PAN check before you approve.</p>
          )}
          <p className={FIELD_HINT}>{FILE_GOES}</p>
        </div>
      )}
      {decided && !waiting && <NextReview after={tenantId} />}
      </PanelSections>
      {deciding && (
        <ConfirmDialog
          title={deciding === "approve" ? `Approve ${tenantName}?` : `Reject ${tenantName}?`}
          confirmLabel={deciding === "approve" ? "Approve" : "Reject"}
          pendingLabel={deciding === "approve" ? "Approving…" : "Rejecting…"}
          tone={deciding === "approve" ? "primary" : "danger"}
          status={reviewFeedback.status}
          error={review.error}
          onCancel={() => setDeciding(null)}
          onConfirm={() =>
            review.mutate(
              deciding === "approve"
                ? {
                    decision: "approve",
                    document_ref: documentRef.trim() || null,
                    reason: null,
                    pan_checked: documentReview && panChecked,
                  }
                : { decision: "reject", document_ref: null, reason: reason.trim(), pan_checked: false },
              {
                onSuccess: () => {
                  setDeciding(null);
                  setDecided(true);
                  // A client that was turned down sends its papers again, to the same open page.
                  setDocumentRef("");
                  setReason("");
                  setCheckedPapers(null);
                },
              },
            )
          }
        >
          {deciding === "reject" && <p className="mb-2">The client reads: “{reason.trim()}”</p>}
          <p>{FILE_GOES}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** After a decision, the next client in the queue: the reviewer went back to the list for each one. */
function NextReview({ after }: { after: string }) {
  const rest = useKycReviewQueue().data?.filter((item) => item.tenant_id !== after);
  if (!rest) return null;
  const next = rest[0];
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-body text-ink">
      <span className="text-ink-muted">
        {next ? `${rest.length} more to review.` : "Nobody else is waiting for review."}
      </span>
      {next && (
        <Link href={`/admin/tenants/${next.tenant_id}/kyc`} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
          Next: {next.name}
        </Link>
      )}
    </p>
  );
}

function DigiLockerCard({ tenantId, record, access }: { tenantId: string; record: AdminKyc; access: AdminAccess }) {
  const set = useSetDigiLockerRequirement(tenantId);
  // One button takes the other's place as the save lands, so what happened is said in a toast.
  const setFeedback = useActionFeedback(set, {
    errorDisplay: "inline",
    successToast: (_data, vars) =>
      vars.required ? "DigiLocker required. Outgoing calls pause until they finish it." : "DigiLocker no longer required.",
  });
  const [reason, setReason] = useState("");
  const [stopping, setStopping] = useState(false);
  useUnsavedGuard(!record.digilocker_required && reason.trim() !== "");
  useLanded(set.error, stopping && !record.digilocker_required, () => {
    set.reset();
    setStopping(false);
  });
  return (
    <FoldedPanel
      title="Require DigiLocker"
      subtitle={!record.digilocker_required ? "Off" : record.digilocker_outstanding ? "On, waiting for the client" : "On, done"}
      defaultOpen={record.digilocker_required && record.digilocker_outstanding}
    >
      <p className="text-body text-ink">
        Pauses outgoing calls until they finish DigiLocker. Incoming calls carry on.
      </p>
      {record.digilocker_required ? (
        <div className="mt-3 space-y-2">
          <p className="text-body text-ink">
            {record.digilocker_outstanding ? "Not done yet. Outgoing calls paused." : "Completed."}
          </p>
          {record.digilocker_required_reason && (
            <p className="text-body text-ink-muted">Why: {record.digilocker_required_reason}</p>
          )}
          <ActionButton
            variant="secondary"
            disabled={!access.allowed}
            onClick={() => setStopping(true)}
          >
            Stop requiring DigiLocker
          </ActionButton>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <label className="block">
            <span className={FIELD_LABEL}>Why</span>
            <input className={FIELD} value={reason} disabled={!access.allowed} onChange={(event) => setReason(event.target.value)} maxLength={500} />
          </label>
          <ActionButton
            variant="secondary"
            status={set.variables?.required ? setFeedback.status : "idle"}
            disabled={!access.allowed || !reason.trim()}
            waitingFor={access.allowed && !reason.trim() ? "Say why." : null}
            onClick={() =>
              set.mutate({ required: true, reason: reason.trim() }, { onSuccess: () => setReason("") })
            }
          >
            Require DigiLocker
          </ActionButton>
        </div>
      )}
      {!stopping && <ProblemNotice error={set.error} />}
      {stopping && (
        <ConfirmDialog
          title="Stop requiring DigiLocker?"
          confirmLabel="Stop requiring it"
          pendingLabel="Stopping…"
          tone="primary"
          status={setFeedback.status}
          error={set.error}
          onCancel={() => setStopping(false)}
          onConfirm={() =>
            set.mutate({ required: false, reason: null }, { onSuccess: () => setStopping(false) })
          }
        >
          {record.digilocker_outstanding
            ? "Their outgoing calls are paused until they finish it. This lets them call again."
            : "They have already finished it. Their calls do not change."}
        </ConfirmDialog>
      )}
    </FoldedPanel>
  );
}
