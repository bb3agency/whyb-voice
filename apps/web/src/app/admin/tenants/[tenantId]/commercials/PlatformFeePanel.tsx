"use client";

import { useState } from "react";
import { CalendarDays } from "lucide-react";

import { StatusPill } from "@/components/admin/kit";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  FIELD,
  FIELD_LABEL,
  Disclosure,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatINRExact,
  formatISTDate,
} from "@/components/ui";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { FormEnd } from "@/components/admin/writeEnd";
import { ConfirmDialog } from "@/components/confirmDialog";
import { useAdminAccess } from "@/app/admin/access";
import { adminSession } from "@/lib/api/admin";
import { istDateStamp } from "@/lib/istTime";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import {
  feeMonth,
  feeStatusCopy,
  oldestUnpaid,
  useAdminPlatformFee,
  useRecordFeePayment,
  useSetFeeWaiver,
  type AdminPlatformFee,
  type PlatformFeeCharge,
} from "@/lib/api/platformFee";
import { formatPayableINR } from "@/lib/numberDisplay";

import { ClientRow, useClientName } from "../clientRows";
import { ROW } from "../tenantSections";

/**
 * The monthly platform fee for ONE client (D-707).
 *
 * The fee itself is a platform-wide switch in the ops console — never per client — so
 * this panel does not set an amount. What an operator does here is the per-client half:
 * waive the fee with a reason (audited), withdraw a waiver, and record a fee the client
 * paid by bank transfer (audited). Every status is the server's word.
 */
export function PlatformFeeRow({ tenantId }: { tenantId: string }) {
  const fee = useAdminPlatformFee(adminSession(), tenantId);
  const data = fee.data;
  const newest = data?.charges[0];
  const owed = data ? oldestUnpaid(data) : null;
  return (
    <ClientRow
      id={ROW.fee}
      title="Monthly fee"
      tone="results"
      icon={CalendarDays}
      failed={fee.isError && !data}
      value={data ? feeLine(data) : null}
      chip={data?.outbound_paused ? "Outgoing calls paused" : owed ? `${monthName(owed.period)} not paid` : undefined}
      chipTone={data?.outbound_paused ? "stop" : "warn"}
      done={newest?.status === "paid" && owed === null}
      info="Set for all clients in Billing, Prices. Paid apart from calling credit. Unpaid past its grace period, outgoing calls pause; incoming calls carry on."
    >
      {fee.isLoading ? (
        <Skeleton rows={3} />
      ) : !fee.data ? (
        <ProblemNotice what="The platform fee did not load." error={fee.error ?? new Error("No answer came back.")} onRetry={() => void fee.refetch()} />
      ) : (
        <FeeDetail tenantId={tenantId} fee={fee.data} />
      )}
    </ClientRow>
  );
}

/** "December" from "2026-12". */
function monthName(period: string): string {
  return feeMonth(period).replace(/ \d{4}$/, "");
}

/** "₹999, December paid", or why nothing is charged. */
function feeLine(fee: AdminPlatformFee): string {
  if (fee.waiver) return "Waived for this client";
  if (!fee.enabled) return "Off for every client";
  if (!fee.amount_inr) return "No amount set, so nobody is charged";
  if (fee.exemption === "trial") return "Not charged on a free trial";
  const newest = fee.charges[0];
  return [
    formatPayableINR(fee.amount_inr),
    newest && `${monthName(newest.period)} ${newest.status === "overdue" ? "overdue" : feeStatusCopy(newest.status).label.toLowerCase()}`,
  ]
    .filter(Boolean)
    .join(", ");
}

function FeeDetail({ tenantId, fee }: { tenantId: string; fee: AdminPlatformFee }) {
  // In view: this month's charge and every one still owed. A settled older month is looked up.
  const current = fee.charges.filter((charge, index) => index === 0 || isOwed(charge));
  const earlier = fee.charges.filter((charge) => !current.includes(charge));
  return (
    <div className="space-y-5">
      {fee.outbound_paused && (
        <NoticeBox tone="stop" title="Outgoing calls are paused for an unpaid fee">
          Incoming calls are unaffected. Record the payment or waive the fee to lift it.
        </NoticeBox>
      )}
      <p className="text-body text-ink-muted">
        {fee.enabled && fee.amount_inr
          ? `On for the platform: ${formatINRExact(fee.amount_inr)} a month, ${fee.grace_days} days to pay.`
          : fee.enabled
            ? "On, but no amount set, so nobody is charged."
            : "Off for every client."}
        {fee.exemption === "trial" && " Not charged: on a free trial."}
      </p>
      {fee.waiver && <WaiverForm tenantId={tenantId} fee={fee} />}
      {current.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {current.map((charge) => (
            <ChargeRow key={charge.id} tenantId={tenantId} charge={charge} />
          ))}
        </ul>
      )}
      <div className={fee.moved_to_credits_at ? "border-y border-line empty:hidden" : "border-t border-line empty:hidden"}>
        {earlier.length > 0 && (
          <Disclosure
            variant="inline"
            headingLevel={4}
            title={earlier.length === 1 ? "1 earlier month" : `${earlier.length} earlier months`}
          >
            <ul className="divide-y divide-line">
              {earlier.map((charge) => (
                <ChargeRow key={charge.id} tenantId={tenantId} charge={charge} />
              ))}
            </ul>
          </Disclosure>
        )}
        {!fee.waiver && (
          <Disclosure variant="inline" headingLevel={4} title="Waive the fee">
            <WaiverForm tenantId={tenantId} fee={fee} />
          </Disclosure>
        )}
      </div>
      {/* History, so it stands last: it changes nothing about what is owed today. */}
      {fee.moved_to_credits_at && (
        <NoticeBox tone="neutral" title="Moved from an invoiced retainer to credits">
          On {formatISTDate(fee.moved_to_credits_at)}. Earlier invoices still stand; no new ones
          are raised.
        </NoticeBox>
      )}
    </div>
  );
}

/** Not paid yet, so the row carries the form that records it. */
function isOwed(charge: PlatformFeeCharge): boolean {
  return charge.status === "due" || charge.status === "overdue";
}

function WaiverForm({ tenantId, fee }: { tenantId: string; fee: AdminPlatformFee }) {
  const clientName = useClientName(tenantId);
  const waiver = useSetFeeWaiver(adminSession(), tenantId);
  const waiverFeedback = useActionFeedback(waiver, {
    errorDisplay: "inline",
    successToast: (_, reason) => (reason === null ? "Fee waiver withdrawn" : "Platform fee waived"),
  });
  const write = useAdminAccess("admin:tenants", "waive this client's platform fee");
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const tooShort = reason.trim().length < 3;
  useUnsavedGuard(reason.trim() !== "");

  if (fee.waiver) {
    return (
      <div className="space-y-2">
        <NoticeBox tone="ok" title="Waived for this client">
          {fee.waiver.reason}, since {formatISTDate(fee.waiver.waived_at)}.
        </NoticeBox>
        <ActionButton
          type="button"
          variant="secondary"
          disabled={!write.allowed}
          onClick={() => setAsking(true)}
        >
          Withdraw the waiver
        </ActionButton>
        <RestrictionNote reason={write.reason} />
        {asking && (
          <ConfirmDialog
            title="Charge this client the platform fee again?"
            confirmLabel="Withdraw the waiver"
            pendingLabel="Withdrawing…"
            successLabel="Withdrawn"
            status={waiverFeedback.status}
            error={waiver.error}
            onCancel={() => setAsking(false)}
            onConfirm={() => waiver.mutate(null, { onSuccess: () => setAsking(false) })}
          >
            <p>
              The fee is raised for {clientName} again, like for every other client. What was waived until now stays
              waived. You can waive it again later, with a new reason.
            </p>
          </ConfirmDialog>
        )}
      </div>
    );
  }
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        waiver.mutate(reason.trim(), { onSuccess: () => setReason("") });
      }}
    >
      <div>
        <label htmlFor="fee-waiver-reason" className={FIELD_LABEL}>
          Why waive the fee for this client (required)
        </label>
        <textarea
          id="fee-waiver-reason"
          rows={2}
          maxLength={280}
          value={reason}
          disabled={!write.allowed}
          onChange={(event) => {
            setReason(event.target.value);
            resetIfSettled(waiver);
          }}
          className={FIELD}
        />
      </div>
      <FormEnd error={waiver.error}>
        <ActionButton
          type="submit"
          variant="secondary"
          status={waiverFeedback.status}
          pendingLabel="Waiving…"
          successLabel="Waived"
          disabled={tooShort || !write.allowed}
          waitingFor={write.allowed && tooShort ? "Say why." : null}
        >
          Waive the platform fee
        </ActionButton>
        <RestrictionNote reason={write.reason} />
      </FormEnd>
    </form>
  );
}

/** A bank transfer typed in on a later day than it was paid. */
function recordedLater(charge: PlatformFeeCharge): boolean {
  return charge.payment_method === "manual" && Boolean(charge.paid_at && charge.recorded_at) && formatISTDate(charge.paid_at) !== formatISTDate(charge.recorded_at);
}

function ChargeRow({ tenantId, charge }: { tenantId: string; charge: PlatformFeeCharge }) {
  const record = useRecordFeePayment(adminSession(), tenantId);
  const recordFeedback = useActionFeedback(record, {
    errorDisplay: "inline",
    successToast: `${feeMonth(charge.period)} fee recorded as paid`,
  });
  const write = useAdminAccess("admin:tenants", "record a platform fee payment");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState<string | null>(null);
  useUnsavedGuard(reference.trim() !== "" || paidOn !== null);
  const copy = feeStatusCopy(charge.status);
  const open = isOwed(charge);
  const inputId = `fee-ref-${charge.id}`;

  return (
    <li className="space-y-2 py-3 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-ink">
          {feeMonth(charge.period)} · <span className="tabular-nums">{formatINRExact(charge.amount_inr)}</span>
        </span>
        <StatusPill tone={copy.tone}>
          {copy.label}
        </StatusPill>
      </div>
      <p className="text-meta text-ink-muted">
        {`Raised ${formatISTDate(charge.issued_at)}. Grace ends ${formatISTDate(charge.grace_ends_at)}.`}
        {charge.paid_at
          ? ` Paid ${formatISTDate(charge.paid_at)}${charge.payment_method === "manual" ? " by bank transfer" : " online"}.`
          : null}
        {recordedLater(charge) ? ` Recorded ${formatISTDate(charge.recorded_at)}.` : null}
      </p>
      {open && (
        <form
          className="flex flex-wrap items-end gap-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            record.mutate(
              { chargeId: charge.id, reference: reference.trim(), paidOn },
              {
                onSuccess: () => {
                  setReference("");
                  setPaidOn(null);
                },
              },
            );
          }}
        >
          {/* Above the row and as wide as the panel: beside the button it was a narrow column. */}
          {record.error != null && (
            <div className="basis-full">
              <ProblemNotice error={record.error} />
            </div>
          )}
          <div className="min-w-0 flex-1 basis-40">
            <label htmlFor={inputId} className={FIELD_LABEL}>
              Bank transfer reference
            </label>
            <input
              id={inputId}
              value={reference}
              disabled={!write.allowed}
              maxLength={120}
              onChange={(event) => {
                setReference(event.target.value);
                resetIfSettled(record);
              }}
              className={FIELD}
            />
          </div>
          <DatePicker
            label="Paid on (optional)"
            max={istDateStamp()}
            value={paidOn}
            onChange={(day) => {
              setPaidOn(day);
              resetIfSettled(record);
            }}
            disabled={!write.allowed}
            clearable
          />
          <ActionButton
            type="submit"
            variant="secondary"
            status={recordFeedback.status}
            pendingLabel="Recording…"
            successLabel="Recorded"
            disabled={reference.trim().length < 3 || !write.allowed}
          >
            Record bank transfer
          </ActionButton>
        </form>
      )}
    </li>
  );
}
