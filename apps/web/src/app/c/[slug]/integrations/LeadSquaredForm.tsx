"use client";

import { useId, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { PasswordInput } from "@/components/passwordInput";
import {
  Disclosure,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
} from "@/components/ui";
import type { Session } from "@/lib/api/client";
import type { WriteAccess } from "@/lib/api/hooks";
import { useCreateLeadSquaredEndpoint } from "@/lib/api/integrations";
import { capturedDetails, useLeadFields, type LeadFields } from "@/lib/api/leadFields";

import type { AddedDestination } from "./DestinationAdded";
import { INPUT } from "./EventChoices";
import { EveryCallChoice } from "./EveryCallChoice";
import { FormFoot } from "@/components/formFoot";

/**
 * SEND LEADS AND CALL RESULTS TO LEADSQUARED (D-942) — one form, three things to paste from
 * one LeadSquared screen, and an optional field for call results.
 *
 * Its primary job is connecting: the keys are sealed on save and never shown again. A
 * call result needs a LeadSquared field to land in, so the call box is offered only once
 * one is named, and the server refuses the combination anyway.
 *
 * Beyond the result, the owner may send any detail their agents capture: the list is the
 * business's own lead details (`/v1/lead-fields`), never a fixed set, and each is sent as
 * `fields.<key>` (docs/WEBHOOKS.md §1.2).
 */

/** The business outcome a call came to, as the owner named it. */
const BUSINESS_OUTCOME = "business_outcome_label";

interface DetailChoice {
  readonly value: string;
  readonly label: string;
}

/** Every detail this business's agents capture, once each, core first. */
export function detailChoices(fields: LeadFields | undefined): DetailChoice[] {
  return [
    { value: BUSINESS_OUTCOME, label: "What the call came to" },
    ...capturedDetails(fields).map((field) => ({ value: `fields.${field.key}`, label: field.label })),
  ];
}

interface ExtraField {
  readonly attribute: string;
  readonly detail: string;
}

export function LeadSquaredForm({
  session,
  write,
  onAdded,
  onClose,
}: {
  session: Session;
  write: WriteAccess;
  /** Connected: the drawer shows its ending in place of this form. */
  onAdded: (added: AddedDestination) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const create = useCreateLeadSquaredEndpoint(session);
  const feedback = useActionFeedback(create, { errorDisplay: "inline" });
  const valid = useFormValidation();
  const [host, setHost] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [outcomeField, setOutcomeField] = useState("");
  const [everyCall, setEveryCall] = useState(true);
  const [extras, setExtras] = useState<ExtraField[]>([]);
  const choices = detailChoices(useLeadFields(session).data);
  const accessTrack = valid.track("accessKey", "Paste the access key.");
  const secretTrack = valid.track("secretKey", "Paste the secret key.");

  const field = outcomeField.trim();
  const chosen: Record<string, string> = Object.fromEntries(
    extras
      .map((extra) => [extra.attribute.trim(), extra.detail] as const)
      .filter(([attribute, detail]) => attribute && detail),
  );
  const mapped = field ? { [field]: "outcome", ...chosen } : chosen;
  const sendsCalls = Object.keys(mapped).length > 0;
  // One side filled in would be left out of what is sent, with nothing said.
  const half = extras.some((extra) => Boolean(extra.attribute.trim()) !== Boolean(extra.detail));
  const setExtra = (index: number, change: Partial<ExtraField>) =>
    setExtras((rows) => rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  return (
    <form
      id={formId}
      className="space-y-3"
      noValidate
      onSubmit={valid.onSubmit(() =>
        create.mutate(
          {
            api_host: host.trim(),
            access_key: accessKey.trim(),
            secret_key: secretKey.trim(),
            events: sendsCalls ? ["lead.created", "call.completed"] : ["lead.created"],
            fields: mapped,
            every_call: everyCall,
          },
          {
            onSuccess: (made) =>
              onAdded({
                id: made.id,
                title: "LeadSquared connected",
                now: `${sendsCalls ? "New people and call results" : "New people"} now go to ${made.api_host}.`,
              }),
          },
        ),
      )}
    >
      <p className={FIELD_HINT}>In LeadSquared: My Profile → Settings → API and Webhooks.</p>
      <div>
        <label className="block">
          <span className={FIELD_LABEL}>Your LeadSquared address</span>
          <input
            {...valid.field("host", "Paste the address from LeadSquared.")}
            required
            value={host}
            disabled={!write.allowed}
            onChange={(e) => setHost(e.target.value)}
            placeholder="api-in21.leadsquared.com"
            className={INPUT}
            autoComplete="off"
          />
        </label>
        {valid.error("host")}
        <span className={FIELD_HINT}>It starts with “api” and ends in “leadsquared.com”.</span>
      </div>
      <div>
        <label htmlFor={`${formId}-accessKey`} className={FIELD_LABEL}>
          Access key
        </label>
        <PasswordInput
          id={`${formId}-accessKey`}
          inputRef={accessTrack.ref}
          onInput={accessTrack.onInput}
          required
          aria-label="LeadSquared access key"
          reveals="access key"
          value={accessKey}
          disabled={!write.allowed}
          onChange={(e) => setAccessKey(e.target.value)}
        />
        {valid.error("accessKey")}
      </div>
      <div>
        <label htmlFor={`${formId}-secretKey`} className={FIELD_LABEL}>
          Secret key
        </label>
        <PasswordInput
          id={`${formId}-secretKey`}
          inputRef={secretTrack.ref}
          onInput={secretTrack.onInput}
          required
          aria-label="LeadSquared secret key"
          reveals="secret key"
          value={secretKey}
          disabled={!write.allowed}
          onChange={(e) => setSecretKey(e.target.value)}
        />
        {valid.error("secretKey")}
        <span className={FIELD_HINT}>
          Checked with LeadSquared, then sealed. Never shown again.
        </span>
      </div>
      <Disclosure
        variant="inline"
        headingLevel={3}
        title="Send call results too"
        subtitle={sendsCalls ? "On" : "Off. Only new people are sent."}
      >
      <div className="space-y-3">
      <label className="block">
        <span className={FIELD_LABEL}>The LeadSquared field each result goes in</span>
        <input
          value={outcomeField}
          disabled={!write.allowed}
          onChange={(e) => setOutcomeField(e.target.value)}
          placeholder="mx_Call_Outcome"
          className={`${INPUT} font-mono`}
          autoComplete="off"
        />
        <span className={FIELD_HINT}>
          {field ? "Each call's result is written here." : "Its name in LeadSquared. Your developer can make one."}
        </span>
      </label>
      {extras.map((extra, index) => (
        <div key={index} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label className="block">
            <span className={FIELD_LABEL}>Extra field {index + 1}</span>
            <input
              value={extra.attribute}
              disabled={!write.allowed}
              onChange={(e) => setExtra(index, { attribute: e.target.value })}
              placeholder="mx_Detail"
              className={`${INPUT} font-mono`}
              autoComplete="off"
            />
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>Fill it with</span>
            <select
              value={extra.detail}
              disabled={!write.allowed}
              onChange={(e) => setExtra(index, { detail: e.target.value })}
              className={INPUT}
            >
              <option value="">Choose a detail</option>
              {choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`${TEXT_ACTION} max-sm:justify-self-start`}
            aria-label={`Remove extra field ${index + 1}`}
            onClick={() => setExtras((rows) => rows.filter((_, i) => i !== index))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={!write.allowed}
        onClick={() => setExtras((rows) => [...rows, { attribute: "", detail: "" }])}
        className={SECONDARY_BUTTON_SM}
      >
        Send another detail from each call
      </button>
      </div>
      </Disclosure>
      <EveryCallChoice value={everyCall} onChange={setEveryCall} disabled={!write.allowed} />
      <FormFoot busy={create.isPending} problem={create.error && <ProblemNotice error={create.error} />}>
        <ActionButton variant="secondary" onClick={onClose} disabled={create.isPending}>
          Cancel
        </ActionButton>
        <ActionButton
          type="submit"
          form={formId}
          status={feedback.status}
          disabled={!write.allowed}
          waitingFor={half ? "Fill in both sides of each extra field, or remove it." : null}
          pendingLabel="Checking your keys…"
          successLabel="Connected"
        >
          Connect LeadSquared
        </ActionButton>
      </FormFoot>
    </form>
  );
}
