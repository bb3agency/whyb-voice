"use client";

import { formatBillingMonth } from "@/lib/billingMonth";
import { Section } from "@/components/console/section";
import { MonthField } from "@/components/monthField";
import { useState } from "react";

import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import {
  useAttestTtsPlanFee,
  useTtsPlanFees,
  type TtsPlanFeeSlot,
} from "@/app/admin/ops/ttsPlanFee";
import { WithheldPanel, forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useFormValidation } from "@/components/formValidation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  Skeleton,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import { providerLabel } from "@/lib/api/llmModels";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "./FormFoot";
import { RecordRow, type InlineForm } from "./RecordRow";
import { LockedReason } from "./opsLanguage";

type Access = { allowed: boolean; reason: string | null };

/** Rupees with at most two decimals, greater than zero. The server re-checks both. */
const RUPEES = "^(?:0*[1-9]\\d*(?:\\.\\d{1,2})?|0*\\.(?:0[1-9]|[1-9]\\d?))$";

/**
 * What a voice vendor on a monthly plan billed us for one month, read off the invoice.
 *
 * The spend board's voice cost model sets this against what our own meter attributed; until
 * a month's fee is recorded the board shows no plan row for that month. It is never an input
 * to what a call is metered at. A correction is a new attestation for the same month.
 */
export function TtsPlanFeePanel({ access }: { access: Access }) {
  const [month, setMonth] = useState<string | null>(null);
  const fees = useTtsPlanFees(month);

  if (isForbidden(fees.error)) {
    return (
      <WithheldPanel
        title="Voice plan fee"
        reason={
          forbiddenReason(fees.error) ??
          "Your admin role cannot change platform pricing."
        }
        subject="Monthly plan bills from voice vendors."
      />
    );
  }

  const shown = fees.data?.month ?? month ?? "";

  return (
    <Section
      title="Voice plan fee"
      description="A voice vendor's monthly plan bill, from its invoice."
      info={
        <p>
          The spend board compares this bill with what our calls used.
        </p>
      }
    >
      <div className="space-y-4">

        <label className="block max-w-xs">
          <span className={FIELD_LABEL}>Billing month</span>
          <input
            type="month"
            value={shown}
            onChange={(e) => setMonth(e.target.value || null)}
            className={FIELD}
          />
        </label>

        {fees.error && <ProblemNotice error={fees.error} what="We could not load the plan fees" onRetry={() => fees.refetch()} />}
        {fees.isLoading && <Skeleton rows={2} />}

        {!access.allowed && <LockedReason reason={access.reason} />}

        {fees.data &&
          fees.data.fees.map((slot) => (
            <PlanFeeSlot key={slot.provider} slot={slot} month={shown} access={access} />
          ))}
      </div>
    </Section>
  );
}

function PlanFeeSlot({
  slot,
  month,
  access,
}: {
  slot: TtsPlanFeeSlot;
  month: string;
  access: Access;
}) {
  const current = slot.attested;
  const vendor = `${slot.tier_label} voice (${providerLabel(slot.provider)})`;
  return (
    <section className="border-t border-line pt-4" aria-label={vendor}>
      <RecordRow
        // A form belongs to the month it was opened for.
        key={month}
        name={`${vendor}, ${formatBillingMonth(month)}`}
        recorded={current !== null}
        access={access}
        form={(inline) => <PlanFeeForm slot={slot} month={month} inline={inline} />}
      >
        <h3 className="text-body font-semibold text-ink">{vendor}</h3>
        {current ? (
          <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-meta text-ink-muted">Billed for {formatBillingMonth(current.month)}</dt>
              <dd className="mt-0.5 text-body font-semibold text-ink">{formatINRExact(current.plan_inr)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-meta text-ink-muted">Read from</dt>
              <dd className="mt-0.5 text-body break-words text-ink">{current.source_note}</dd>
            </div>
            <div>
              <dt className="text-meta text-ink-muted">Recorded</dt>
              <dd className="mt-0.5 text-body text-ink">{formatIST(current.attested_at)}</dd>
            </div>
          </dl>
        ) : (
          <p className="mt-0.5 text-meta font-semibold text-warn">
            No fee recorded for {formatBillingMonth(month)}, so the spend board has no plan row for it.
          </p>
        )}
      </RecordRow>
    </section>
  );
}

function PlanFeeForm({
  slot,
  month,
  inline,
}: {
  slot: TtsPlanFeeSlot;
  month: string;
  inline: InlineForm;
}) {
  const attest = useAttestTtsPlanFee();
  const feedback = useActionFeedback(attest, { errorDisplay: "inline" });
  const valid = useFormValidation();
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("");
  const [confirm, setConfirm] = useState("");
  useUnsavedGuard(amount.trim() !== "" || source.trim() !== "" || confirm !== "");
  const ready = confirmationMatches(confirm, month);
  return (
    <form
      ref={inline.form}
      className="space-y-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (!ready || attest.isPending) return;
        attest.mutate(
          {
            provider: slot.provider,
            month,
            // The exact string typed: no Number(), no rounding (hard rule 7).
            planInr: amount.trim(),
            sourceNote: source.trim(),
          },
          { onSuccess: inline.saved },
        );
      })}
    >
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-3">
        <label className="block">
          <span className={FIELD_LABEL}>Rupees for the whole month</span>
          <input
            {...valid.field("plan_inr", "Enter the invoice total in rupees, like 440.00.")}
            required
            inputMode="decimal"
            pattern={RUPEES}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={`${FIELD} font-mono`}
          />
          {valid.error("plan_inr")}
          <span className={FIELD_HINT}>
            We estimated {formatINRExact(slot.reference_plan_inr)}. Type what the invoice says.
          </span>
        </label>
        <label className="block sm:col-span-2">
          <span className={FIELD_LABEL}>Read from</span>
          <input
            {...valid.field("source_note", "Name the plan and the invoice (at least 3 characters).")}
            required
            minLength={3}
            maxLength={500}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className={FIELD}
          />
          {valid.error("source_note")}
          <span className={FIELD_HINT}>The plan, the invoice number and its date.</span>
        </label>
      </div>

      {/* The month, because it is what the fee is filed under and what the step-up
          header binds; a fixed word would be typed by reflex. */}
      <TypedConfirmation
        id={`confirm-plan-fee-${slot.provider}`}
        phrase={month}
        value={confirm}
        onChange={setConfirm}
        hint="A correction is a new entry. Nothing is overwritten."
      />

      <FormFoot
        problem={attest.error ? <WriteFailure error={attest.error} actionLabel="Record the fee" /> : null}
        note={ready ? null : `Type ${month} to go on.`}
        onCancel={inline.cancel}
      >
        <ActionButton
          type="submit"
          disabled={!ready}
          status={feedback.status}
          pendingLabel="Recording…"
          successLabel="Recorded"
        >
          Record the fee
        </ActionButton>
      </FormFoot>
    </form>
  );
}
