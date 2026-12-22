"use client";

import { useState } from "react";

import { adminAccess, useAdminMe } from "@/app/admin/access";
import { WithheldPanel, forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SavedTick } from "@/components/console/savedTick";
import { Section } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  NoticeBox,
  ProblemNotice,
  Skeleton,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import { useAttestNumberPrice, useNumberPrice } from "@/lib/api/numberPricing";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "./FormFoot";
import type { InlineForm } from "./RecordRow";
import { LockedReason } from "./opsLanguage";
import { useInlineForm } from "./useInlineForm";

/**
 * Rupees with at most two decimals, greater than zero. The server's own bound is
 * `0 < inr_per_month <= 100000` (`NumberPriceIn`); the ceiling is checked below because a
 * pattern cannot express it, and the server re-checks both.
 */
const RUPEES = "^(?:0*[1-9]\\d*(?:\\.\\d{1,2})?|0*\\.(?:0[1-9]|[1-9]\\d?))$";
const MAX_INR = "100000";

/** Above the server's ceiling, compared on the digits so a typed figure is never rounded. */
export function exceedsCeiling(amount: string): boolean {
  const [whole = "", fraction = ""] = amount.trim().split(".");
  const digits = whole.replace(/^0+/, "");
  if (digits.length !== MAX_INR.length) return digits.length > MAX_INR.length;
  return digits > MAX_INR || (digits === MAX_INR && /[1-9]/.test(fraction));
}

/**
 * The monthly price a client pays for a phone number, and the document it was read from.
 *
 * The API refuses every client number purchase until this has been recorded once
 * (hard rule 7), so this panel is the switch that opens self-serve buying on the client's
 * Phone number screen. Recording a new figure is a new attestation: numbers already bought
 * keep the price they were sold at.
 */
export function NumberPricePanel() {
  const price = useNumberPrice();
  const me = useAdminMe();
  const access = adminAccess(me, "admin:tenants", "record what a phone number costs a client");
  const form = useInlineForm();

  if (isForbidden(price.error)) {
    return (
      <WithheldPanel
        title="Phone number price"
        reason={
          forbiddenReason(price.error) ??
          "Your admin role cannot manage client pricing."
        }
        subject="What a client pays a month for a number."
      />
    );
  }

  const current = price.data;
  return (
    <Section
      title="Phone number price"
      description="What a client pays a month for each number."
      action={
        form.open || !current ? undefined : (
          <div className="flex items-center gap-3">
            <SavedTick at={form.savedAt} />
            <ActionButton
              ref={form.opener}
              variant="secondary-sm"
              aria-label={`${current.attested ? "Change" : "Record"}: phone number price`}
              onClick={form.show}
              disabled={!access.allowed}
              title={access.reason ?? undefined}
            >
              {current.attested ? "Change" : "Record"}
            </ActionButton>
          </div>
        )
      }
    >
      <div className="space-y-4">
        {price.error && (
          <ProblemNotice
            error={price.error}
            what="We could not load the phone number price"
            onRetry={() => price.refetch()}
          />
        )}
        {price.isLoading && <Skeleton rows={2} />}

        {current && !current.attested && (
          <NoticeBox tone="warn" title="No price recorded. Clients cannot buy a number">
            <p className="mt-1">Record the carrier&apos;s price to turn on Buy.</p>
          </NoticeBox>
        )}

        {current?.attested && (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-meta text-ink-muted">Per number, per month</dt>
              <dd className="mt-0.5 text-body font-semibold text-ink">
                {formatINRExact(current.inr_per_month)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-meta text-ink-muted">Read from</dt>
              <dd className="mt-0.5 text-body break-words text-ink">{current.source ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-meta text-ink-muted">Recorded</dt>
              <dd className="mt-0.5 text-body text-ink">{formatIST(current.attested_at)}</dd>
            </div>
          </dl>
        )}

        {!access.allowed && <LockedReason reason={access.reason} />}

        {form.open && <NumberPriceForm inline={form} />}
      </div>
    </Section>
  );
}

function NumberPriceForm({ inline }: { inline: InlineForm }) {
  const attest = useAttestNumberPrice();
  const feedback = useActionFeedback(attest, { errorDisplay: "inline" });
  const valid = useFormValidation();
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("");
  const [overCeiling, setOverCeiling] = useState(false);
  useUnsavedGuard(amount.trim() !== "" || source.trim() !== "");
  return (
    <form
      ref={inline.form}
      className="space-y-4 border-t border-line pt-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        const tooLarge = exceedsCeiling(amount);
        setOverCeiling(tooLarge);
        if (tooLarge || attest.isPending) return;
        attest.mutate(
          { inr_per_month: amount.trim(), source: source.trim() },
          { onSuccess: inline.saved },
        );
      })}
    >
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-3">
        <label className="block">
          <span className={FIELD_LABEL}>Rupees per number, per month</span>
          <input
            {...valid.field("inr_per_month", "Enter the monthly price in rupees, like 499 or 499.50.")}
            required
            inputMode="decimal"
            pattern={RUPEES}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setOverCeiling(false);
            }}
            className={`${FIELD} font-mono`}
          />
          {valid.error("inr_per_month")}
          {overCeiling && (
            <span role="alert" className="mt-1 block text-meta text-danger">
              That is more than ₹1,00,000 a month. Check the figure on the document.
            </span>
          )}
        </label>
        <label className="block sm:col-span-2">
          <span className={FIELD_LABEL}>Read from</span>
          <input
            {...valid.field("source", "Name the document the price was read from (at least 4 characters).")}
            required
            minLength={4}
            maxLength={400}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className={FIELD}
          />
          {valid.error("source")}
          <span className={FIELD_HINT}>The carrier&apos;s order form, invoice or quote, and its date.</span>
        </label>
      </div>

      <p className="text-meta text-ink-muted">
        Taken from calling credit at purchase and each month. Not on trial or after closure. Numbers
        already bought keep their price.
      </p>

      <FormFoot
        problem={attest.error ? <WriteFailure error={attest.error} actionLabel="Record the price" /> : null}
        onCancel={inline.cancel}
      >
        <ActionButton
          type="submit"
          status={feedback.status}
          pendingLabel="Recording…"
          successLabel="Recorded"
        >
          Record the price
        </ActionButton>
      </FormFoot>
    </form>
  );
}
