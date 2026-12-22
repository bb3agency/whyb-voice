"use client";

import { useId, type ReactNode } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { FIELD_HINT, FIELD_INLINE, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { FormFoot } from "@/components/formFoot";
import { useFormValidation } from "@/components/formValidation";
import { CONSENT_SOURCES, type ConsentSource, type ConsentStatus } from "@/lib/api/messagingConsent";

import { CallPicker } from "./CallPicker";
import { Verdict } from "./Verdict";
import { NO_STATUSES, STATUS_COPY } from "./statusCopy";
import { type ConsentForm } from "./consentForm";
import { CONSENT_COPY as COPY } from "./copy";

/**
 * Recording what a customer said — the append-only write behind this screen.
 *
 * Four things the schema encodes that a generic form would quietly break:
 *
 * 1. **The answer comes first, and it decides the rest of the form.** "They said yes" and
 *    "They said no" are not two values of one dropdown, because they have different rules:
 *    a yes must be evidenced and cannot come from your own staff, a no needs nothing at
 *    all and may come from anywhere. Asking the question first is what lets the form offer
 *    only the sources that can carry the answer given.
 * 2. **Evidence changes shape with the source**, because each source evidences itself
 *    differently (call → the call and the moment in it; web form → the form and the
 *    wording version; paper → the document; WhatsApp → the message id). One free-text
 *    "notes" box would satisfy the CHECK constraint and evidence nothing.
 * 3. **There is no "assumed" and no "implied".** Not in the source list, and not reachable
 *    by submitting a yes with the evidence fields left empty — the submit button says why
 *    it is disabled instead (`grantBlockReason`).
 * 4. **No delete control exists anywhere.** The ledger is append-only (hard rule 4) and a
 *    withdrawal is a new record that supersedes the grant before it.
 */
export function RecordConsent({ form }: { form: ConsentForm }) {
  /* Its own `useFormValidation` instance — see the note in `ConsentLookup`. */
  const valid = useFormValidation();
  const formId = useId();
  const { record, spec } = form;
  const refusing = form.answer === "no";

  // In the form's place: under it, the answer would start below the foot of a phone's sheet.
  if (record.data) {
    return (
      <div role="status">
        <p className="mb-2 text-body font-semibold text-ink">{COPY.nowStands}</p>
        <Verdict state={record.data} />
        <FormFoot>
          <button type="button" onClick={form.startAgain} className={SECONDARY_BUTTON}>
            {COPY.recordAnother}
          </button>
        </FormFoot>
      </div>
    );
  }

  return (
    <div>
      <p className="text-body text-ink-muted">{COPY.recordIntro}</p>

      <form id={formId} className="mt-4 space-y-4" noValidate onSubmit={valid.onSubmit(form.submit)}>
        <Field label={COPY.numberLabel} htmlFor="consent-phone">
          <input
            {...valid.field("phone", COPY.numberMissing)}
            id="consent-phone"
            required
            value={form.phone}
            onChange={(e) => {
              form.setPhone(e.target.value);
              // A call belongs to the number it was made with.
              form.setCallId("");
              record.reset();
            }}
            minLength={8}
            maxLength={20}
            inputMode="tel"
            autoComplete="off"
            placeholder={COPY.phoneExample}
            className={`${FIELD_INLINE} w-full tabular-nums`}
          />
          {valid.error("phone")}
        </Field>

        {/* The answer first: it is what decides which sources may carry it. Native radios,
            so the focused answer is always visible (this record is the client's evidence
            that a real person agreed). */}
        <RadioGroup
          name="answer"
          label={COPY.saidLabel}
          value={form.answer}
          onChange={(next) => form.chooseAnswer(next === "yes" ? "yes" : "no")}
          options={[
            { value: "yes", label: COPY.saidYes, hint: STATUS_COPY.granted.hint },
            { value: "no", label: COPY.saidNo, hint: COPY.saidNoHint },
          ]}
        />

        {refusing && (
          // Two answers whose words must be read whole; a drop-down cuts them on a phone.
          <RadioGroup
            name="which-no"
            label={COPY.whichNo}
            value={form.status}
            onChange={(next) => form.setStatus(next as ConsentStatus)}
            options={NO_STATUSES.map((value) => ({ value, ...STATUS_COPY[value] }))}
          />
        )}

        <Field label={COPY.howKnow} htmlFor="consent-source">
          <select
            id="consent-source"
            value={form.source}
            onChange={(e) => form.chooseSource(e.target.value as ConsentSource)}
            className={`${FIELD_INLINE} w-full`}
          >
            {form.sourceOptions.map((value) => (
              <option key={value} value={value}>
                {CONSENT_SOURCES[value].label}
              </option>
            ))}
          </select>
          {/* These explain a yes; under a refusal they would describe the wrong answer. The
              second is where someone would otherwise look for the missing option: your own staff
              cannot assert an opt-in on a customer's behalf. */}
          {refusing ? null : (
            <>
              <p className={FIELD_HINT}>{spec.hint}</p>
              <p className={FIELD_HINT}>{COPY.notOnBehalf}</p>
            </>
          )}
        </Field>

        {spec.requiresCallId && (
          <Field label={COPY.whichCall} htmlFor="consent-call">
            <CallPicker
              id="consent-call"
              phone={form.phone}
              value={form.callId}
              onChange={form.setCallId}
            />
            <p className={FIELD_HINT}>{refusing ? COPY.callOptional : COPY.callRequired}</p>
          </Field>
        )}

        {spec.evidence.map((field) => (
          <Field key={field.key} label={field.label} htmlFor={`evidence-${field.key}`}>
            <input
              id={`evidence-${field.key}`}
              value={form.evidence[field.key] ?? ""}
              onChange={(e) =>
                form.setEvidence((prev) => ({ ...prev, [field.key]: e.target.value }))
              }
              placeholder={refusing ? undefined : field.placeholder}
              className={`${FIELD_INLINE} w-full`}
            />
            <p className={FIELD_HINT}>{refusing ? COPY.optionalHere : field.hint}</p>
          </Field>
        ))}

        <FormFoot>
          {/* `blocked` holds the button: it is a rule about WHAT may be recorded, said before
              the click rather than as a 422 after it. The length rule is answered at the field. */}
          <ActionButton
            type="submit"
            form={formId}
            status={form.recordFeedback.status}
            waitingFor={form.blocked}
            successLabel={COPY.recorded}
          >
            {refusing ? COPY.recordNo : COPY.recordYes}
          </ActionButton>
        </FormFoot>
      </form>

      {/* `form.recordError`, not `record.error`: the module that FIRES the write is the
          one that hands its refusal on (see `consentForm.ts`). */}
      {form.recordError != null && (
        <div className="mt-3">
          <ProblemNotice error={form.recordError} />
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className={FIELD_LABEL}>
        {label}
      </label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

