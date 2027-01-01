"use client";

import type { UseMutationResult } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";

import { WriteFailure } from "@/app/admin/writeFailure";
import { StatusPill } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useFormValidation } from "@/components/formValidation";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { FIELD, FIELD_HINT, FIELD_LABEL, Skeleton, formatIST } from "@/components/ui";
import { Why } from "@/components/why";
import { providerLabel } from "@/lib/providerLabels";
import type { AttestDataUseInput, DashboardDataUse } from "@/lib/api/opsDashboardDataUse";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { Facts } from "./Facts";
import { FormFoot } from "./FormFoot";
import { MonoValue } from "./opsLanguage";
import { RecordRow, type InlineForm } from "./RecordRow";

/** What the dashboard's record (D-477) and the calls' record (D-839) both hold about a company. */
export type DataUseRecord = Pick<
  DashboardDataUse,
  | "provider"
  | "vendor_account_ref"
  | "paid_tier_confirmed"
  | "no_training_opt_in_confirmed"
  | "attested_at"
  | "attested_by"
  | "source_note"
>;

/** The write a form sends: `useAttestDashboardDataUse` or `useAttestInCallDataUse`. */
export type DataUseSave = UseMutationResult<unknown, Error, AttestDataUseInput>;

const yesNo = (value: boolean | null): string => (value ? "Yes" : "No");

/** One company, whether our data may go to it, and what was read in its console to say so. */
export function DataUseRow({
  record,
  verdict,
  reason,
  statement,
  useSave,
  access,
  past = false,
}: {
  record: DataUseRecord;
  verdict: { tone: "ok" | "warn" | "neutral"; label: string };
  /** Why it may not, in one or two sentences. */
  reason: string | null;
  statement: string;
  /** The hook of the record being written; the same one on every render. */
  useSave: () => DataUseSave;
  access: { allowed: boolean; reason: string | null };
  /** A company we no longer use: its record is read and takes no new answer. */
  past?: boolean;
}) {
  const recorded = record.attested_at !== null;
  return (
    <RecordRow
      name={`${providerLabel(record.provider)} data use`}
      recorded={recorded}
      access={access}
      form={
        past
          ? undefined
          : (inline) => <DataUseForm record={record} statement={statement} useSave={useSave} inline={inline} />
      }
    >
      <div className="space-y-1.5">
        <p className="text-body font-emphasis text-ink">{providerLabel(record.provider)}</p>
        <StatusPill tone={verdict.tone}>{verdict.label}</StatusPill>
        {reason && <p className="max-w-prose text-meta break-words text-ink-muted">{reason}</p>}
        {recorded && (
          <Why label="Details">
            <Facts
              rows={[
                ["Project or account", <MonoValue key="ref">{record.vendor_account_ref}</MonoValue>],
                ["On its paid plan", yesNo(record.paid_tier_confirmed)],
                ["Our content kept out", yesNo(record.no_training_opt_in_confirmed)],
                ["Confirmed", [formatIST(record.attested_at), record.attested_by].filter(Boolean).join(", ")],
                ["Read from", record.source_note],
              ]}
            />
          </Why>
        )}
      </div>
    </RecordRow>
  );
}

function DataUseForm({
  record,
  statement,
  useSave,
  inline,
}: {
  record: DataUseRecord;
  statement: string;
  useSave: () => DataUseSave;
  inline: InlineForm;
}) {
  const save = useSave();
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const valid = useFormValidation();
  // Filled from the last record, so a change is an edit and not a retype.
  const was = {
    account: record.vendor_account_ref ?? "",
    paid: record.paid_tier_confirmed ?? false,
    keptOut: record.no_training_opt_in_confirmed ?? false,
  };
  const [account, setAccount] = useState(was.account);
  const [paid, setPaid] = useState(was.paid);
  const [keptOut, setKeptOut] = useState(was.keptOut);
  const [source, setSource] = useState("");
  const [confirm, setConfirm] = useState("");
  const formId = useId();
  useUnsavedGuard(
    account !== was.account || paid !== was.paid || keptOut !== was.keptOut || source.trim() !== "" || confirm !== "",
  );
  // A short word for the hand. The confirmation string the API checks is set inside each save
  // hook, so changing this word can never change what is sent.
  const ready = confirmationMatches(confirm, "CONFIRM", "exact");

  return (
    <form
      ref={inline.form}
      className="space-y-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (!ready || save.isPending) return;
        save.mutate(
          {
            provider: record.provider,
            vendorAccountRef: account.trim(),
            paidTierConfirmed: paid,
            noTrainingOptInConfirmed: keptOut,
            sourceNote: source.trim(),
          },
          { onSuccess: inline.saved },
        );
      })}
    >
      {/* The server's own sentence, word for word: it is what the record says was agreed to. */}
      <div className="border-l-2 border-line py-1 pl-3">
        <p className="text-meta font-semibold text-ink">What you confirm</p>
        <p className="mt-1 max-w-prose text-meta text-ink-muted">{statement}</p>
      </div>

      <label className="block">
        <span className={FIELD_LABEL}>Project or account</span>
        <input
          {...valid.field("vendorAccountRef", "Name the project or account our key belongs to.")}
          required
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          className={`${FIELD} font-mono`}
        />
        {valid.error("vendorAccountRef")}
        <span className={FIELD_HINT}>The one our key belongs to. For Google: AI Studio, Projects.</span>
      </label>

      {/* Neither tick is required: a "no" is a true answer and worth recording. */}
      <Tick checked={paid} onChange={setPaid} hint="For Google: the Billing Tier column in AI Studio, Projects.">
        This project is on the company&apos;s paid plan
      </Tick>
      <Tick
        checked={keptOut}
        onChange={setKeptOut}
        hint="For Google: sharing of Logs and Datasets is off. If it is on, leave this empty."
      >
        Nothing on this project shares our content under the company&apos;s free-plan terms
      </Tick>

      <label className="block">
        <span className={FIELD_LABEL}>Read from</span>
        <input
          {...valid.field("sourceNote", "Say where you read this (at least 3 characters).")}
          required
          minLength={3}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className={FIELD}
        />
        {valid.error("sourceNote")}
        <span className={FIELD_HINT}>The page you read, and the day.</span>
      </label>

      <TypedConfirmation
        match="exact"
        id={`confirm-data-use-${record.provider}-${formId}`}
        phrase="CONFIRM"
        value={confirm}
        onChange={setConfirm}
        hint="A correction is a new entry. Nothing is overwritten."
      />

      <FormFoot
        problem={save.error ? <WriteFailure error={save.error} actionLabel="Record the answer" /> : null}
        note={ready ? null : "Type CONFIRM to go on."}
        onCancel={inline.cancel}
      >
        <ActionButton
          type="submit"
          disabled={!ready}
          status={feedback.status}
          pendingLabel="Recording…"
          successLabel="Recorded"
        >
          Record the answer
        </ActionButton>
      </FormFoot>
    </form>
  );
}

function Tick({
  checked,
  onChange,
  hint,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint: string;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 touch:min-h-11">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0"
      />
      <span className="min-w-0 text-body text-ink">
        {children}
        <span className={`${FIELD_HINT} block`}>{hint}</span>
      </span>
    </label>
  );
}

/** The rows' own shape while they load. */
export function DataUseLoading() {
  return <Skeleton rows={3} label="Reading the data-use records" />;
}
