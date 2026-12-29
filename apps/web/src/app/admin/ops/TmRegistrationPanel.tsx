"use client";

import { useState, type Ref } from "react";
import { BadgeCheck } from "lucide-react";

import { WriteFailure } from "@/app/admin/writeFailure";
import { IstDateTimeField } from "@/components/admin/istDateTimeField";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SavedTick } from "@/components/console/savedTick";
import {
  FIELD,
  FIELD_LABEL,
  formatIST,
  formatISTInput,
  istInputToInstant,
} from "@/components/ui";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { useFormValidation } from "@/components/formValidation";
import {
  useSetTmRegistration,
  type TmRegistration,
  type TmStatus,
} from "@/lib/api/admin";
import { Term } from "@/lib/glossary";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "./FormFoot";
import type { OpsAccess } from "./opsAccess";
import { LockedReason, tmStatusCopy } from "./opsLanguage";
import { ToolFold } from "./ToolFold";
import { useInlineForm } from "./useInlineForm";

// The five statuses in the order they are offered. The human label and one-line
// explanation for each come from `tmStatusCopy` (opsLanguage), so the select and the fold's
// mark read the registration in one voice.
const TM_STATUSES: TmStatus[] = [
  "not_registered",
  "submitted",
  "active",
  "suspended",
  "revoked",
];

/**
 * `toLocalInput` WAS HERE AND IS GONE. It read `at.getHours()` — the BROWSER's wall clock
 * — while its own comment said the field held "the IST moment on the registrar's letter".
 * Those are the same number only on a machine set to India, and this is the admin console:
 * an operator reading it from another zone was shown, and would have posted back, a
 * different instant than the letter states. `formatISTInput`/`istInputToInstant`
 * (`components/ui.tsx`) are the pair that names the zone instead of assuming it, beside
 * the `formatIST` this screen already renders every other time through.
 */

/**
 * WHYB Voice's own DLT telemarketer registration. Under D-692 no outbound gate reads it.
 *
 * The symptom this fixes: the registration became a launch-gate input, and no surface
 * showed it. Every client's campaign could be refused with `tm_registration_missing`
 * while the ops console reported a healthy platform — outbound not halted, load-shed
 * normal, and nothing anywhere saying that WHYB Voice itself may not lawfully dial.
 *
 * `is_live` comes from the server and is rendered as-is. While it is false the mark says the
 * status instead: `submitted` is real progress to report to a colleague, and still not live.
 */
export function TmRegistrationPanel({
  registration,
  known,
  access,
}: {
  registration: TmRegistration;
  /** False while a later read has failed: `registration` is then from before, and is not said. */
  known: boolean;
  access: OpsAccess;
}) {
  const form = useInlineForm();
  const live = registration.is_live;
  const [recorded, setRecorded] = useState<string>(registration.status);

  return (
    // No gate reads it, so it is a record to look up rather than something to watch.
    <ToolFold
      id="registration"
      title="Our telemarketer registration"
      tone="add"
      icon={BadgeCheck}
      value={
        !known
          ? "Not known"
          : live
            ? "Live"
            : registration.status === "active"
              ? "Not live"
              : tmStatusCopy(registration.status).label
      }
      chip={known ? null : "Look"}
    >
      {/* Out of sight, not taken down, while its state cannot be read: a form may be half filled in. */}
      <div className="space-y-4" hidden={!known}>
        <p className="text-body text-ink-muted">
          WHYB Voice is the registered{" "}
          <Term id="tm" term="telemarketer (TM)" audience="operator" />
          ; each client is its own{" "}
          <Term id="pe" term="principal entity (PE)" audience="operator" />.{" "}
          {live
            ? "Kept on record: no outgoing call waits on it."
            : "Not required for outgoing calls: each client's verified KYC and no-cold-calls pledge are."}
        </p>

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Fact label="TM ID" value={registration.tm_id ?? "Not set"} mono={registration.tm_id !== null} />
          <Fact label="Registered" value={formatIST(registration.registered_at)} />
          <Fact label="Last verified" value={formatIST(registration.verified_at)} />
        </dl>

        {form.open ? (
          <RegistrationForm
            registration={registration}
            form={form.form}
            onCancel={form.cancel}
            onSaved={(status) => {
              setRecorded(status);
              form.saved();
            }}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton
              ref={form.opener}
              variant="secondary"
              onClick={form.show}
              disabled={!access.allowed}
              title={access.reason ?? undefined}
            >
              Record a change
            </ActionButton>
            <SavedTick at={form.savedAt} label={`Recorded as ${tmStatusCopy(recorded).label}`} />
          </div>
        )}
        {!access.allowed && <LockedReason reason={access.reason} />}
      </div>
    </ToolFold>
  );
}

function RegistrationForm({
  registration,
  form,
  onCancel,
  onSaved,
}: {
  registration: TmRegistration;
  form: Ref<HTMLFormElement>;
  onCancel: () => void;
  onSaved: (status: TmStatus) => void;
}) {
  const record = useSetTmRegistration();
  const feedback = useActionFeedback(record, { errorDisplay: "inline" });
  // Seeded from the current registration so re-recording after a re-verification is an
  // edit, not a retype: a blank `tm_id` posted by habit would erase the one we hold.
  // Deliberately NOT re-synced on the 30s refetch: clobbering a half-typed form with a
  // poll result is worse than a stale default an operator can see and change.
  const [status, setStatus] = useState<TmStatus>(
    TM_STATUSES.includes(registration.status as TmStatus)
      ? (registration.status as TmStatus)
      : "not_registered",
  );
  const [tmId, setTmId] = useState(registration.tm_id ?? "");
  const [registeredAt, setRegisteredAt] = useState(formatISTInput(registration.registered_at));
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const makingLive = status === "active";
  // The word a person types says what they are doing: only leaving a live registration withdraws one.
  const confirmWord = registration.is_live && !makingLive ? "WITHDRAW" : "RECORD";
  const action = `Record as ${tmStatusCopy(status).label}`;
  const valid = useFormValidation();
  const [opened] = useState({ status, registeredAt });
  useUnsavedGuard(
    reason.trim() !== "" ||
      confirm !== "" ||
      tmId !== (registration.tm_id ?? "") ||
      status !== opened.status ||
      registeredAt !== opened.registeredAt,
  );

  return (
    <form
      ref={form}
      className="space-y-4 border-t border-line pt-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (record.isPending) return;
        record.mutate(
          {
            status,
            tm_id: tmId.trim() || null,
            registered_at: istInputToInstant(registeredAt),
            reason: reason.trim(),
          },
          { onSuccess: () => onSaved(status) },
        );
      })}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={FIELD_LABEL}>Registration status</span>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as TmStatus);
              // The confirmation word changes with the direction, so a word typed for
              // the other direction must not survive the switch and submit silently.
              setConfirm("");
            }}
            className={FIELD}
          >
            {TM_STATUSES.map((value) => (
              <option key={value} value={value}>
                {tmStatusCopy(value).label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={FIELD_LABEL}>TM id from the registrar</span>
          {/* Smaller than other boxes with a mouse: the registrar's 19 digits must fit half a panel.
              Never by touch, where an iPhone zooms into anything under 16px. */}
          <input
            value={tmId}
            onChange={(e) => setTmId(e.target.value)}
            className={`${FIELD} px-2.5! font-mono tracking-tight pointer-fine:text-meta!`}
          />
        </label>
      </div>

      {/* The moment printed on the registrar's letter, which is IST wherever the
          operator is sitting; the field says so, so nobody converts the digits. */}
      <IstDateTimeField
        label="Registered on"
        hint="The date and time on the registrar's letter, as printed, wherever you are."
        value={registeredAt}
        onChange={setRegisteredAt}
        clearable
      />

      <label className="block">
        <span className={FIELD_LABEL}>Why</span>
        <input
          {...valid.field("reason", "Say why you are making this change.")}
          required
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="The registrar's letter of 4 August"
          className={FIELD}
        />
        {valid.error("reason")}
      </label>

      <TypedConfirmation
        match="exact"
        phrase={confirmWord}
        value={confirm}
        onChange={setConfirm}
        hint="Kept for the record. It starts and stops no call."
      />

      <FormFoot
        problem={record.error ? <WriteFailure error={record.error} actionLabel={action} /> : null}
        note={confirm === confirmWord ? null : `Type ${confirmWord} to go on.`}
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          disabled={confirm !== confirmWord}
          status={feedback.status}
          pendingLabel="Recording…"
          successLabel="Recorded"
        >
          {action}
        </ActionButton>
      </FormFoot>
    </form>
  );
}

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className={`mt-0.5 text-body text-ink [overflow-wrap:anywhere] ${mono ? "font-mono" : ""}`}>
        {value}
      </dd>
    </div>
  );
}
