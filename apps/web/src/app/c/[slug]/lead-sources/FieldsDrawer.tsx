"use client";

import { useId, useState } from "react";
import { Plus, X } from "lucide-react";

import { ActionButton, useActionFeedback, useAsyncAction } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { RadioGroup } from "@/components/arc/radio-group";
import { FIELD, FIELD_HINT, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { capturedDetails, useLeadFields, type LeadFields } from "@/lib/api/leadFields";
import {
  useSetLeadSourceConsentBasis,
  useSetLeadSourceMapping,
  type LeadSource,
} from "@/lib/api/leadSources";
import { useOwnWords } from "@/lib/api/ownWords";

import { rowName } from "./SourceCards";
import { META_SOURCE, hasFixedFields } from "./sourceKinds";

/**
 * The example for "our name": one of this business's own lead details, so the example is a
 * key its leads really carry. Its first detail beyond the fixed core, else the one that holds
 * what callers want; none while the list is unread.
 */
export function ownDetailKey(fields: LeadFields | undefined): string | null {
  if (!fields) return null;
  const core = new Set(fields.core_fields.map((field) => field.key));
  return fields.starting_fields.find((field) => !core.has(field.key))?.key ?? fields.need_key;
}

/** Our three named fields; every other mapping entry is a detail the form sends. */
const NAMED = ["phone", "name", "consent_field"] as const;
/** The server's cap on mapping entries (`ingest/service.MAX_MAPPING_ENTRIES`). */
const MAX_ENTRIES = 50;

const BASES = [
  { value: "inquiry", label: "A question about you", hint: "We may call for 7 days after it." },
  {
    value: "application",
    label: "An application (admission, loan, membership, job)",
    hint: "We may call for 3 months after it.",
  },
];

interface Extra {
  id: number;
  ours: string;
  theirs: string;
}

/**
 * WHICH FIELDS OF THE FORM THIS SOURCE READS, changed after it was made (D-893 L2).
 *
 * Opens on what the source reads now, so Save with nothing changed changes nothing. Every
 * box left empty means "send ours": a source with no names at all reads the form as it
 * comes. The phone is the one the server insists on once any name is given — without it
 * every lead would be refused — and it says so before the click rather than after.
 *
 * Leads already received keep what they were saved with; only new ones are read this way.
 * Our name for a detail is suggested from the business's own lead details, so a form's answer
 * lands under the key its agents already capture.
 */
export function FieldsDrawer({
  source,
  session,
  onClose,
}: {
  source: LeadSource;
  session: Session;
  onClose: () => void;
}) {
  const own = useOwnWords();
  const ids = useId();
  const exampleKey = ownDetailKey(useLeadFields(session).data);
  const save = useSetLeadSourceMapping(session);
  const saveBasis = useSetLeadSourceConsentBasis(session);
  // Each refusal is drawn above the buttons; the one "Saved" is the pair's (`both`).
  useActionFeedback(save, { errorDisplay: "inline" });
  useActionFeedback(saveBasis, { errorDisplay: "inline" });
  const savedBasis = source.consent_basis === "application" ? "application" : "inquiry";
  const [basis, setBasis] = useState<"inquiry" | "application">(savedBasis);
  const current = source.mapping ?? {};
  const [phone, setPhone] = useState(current.phone ?? current.phone_number ?? "");
  const [name, setName] = useState(current.name ?? "");
  const [consent, setConsent] = useState(current.consent_field ?? "");
  const details = capturedDetails(useLeadFields(session).data);
  const [extras, setExtras] = useState<Extra[]>(() =>
    Object.entries(current)
      .filter(([key]) => !(NAMED as readonly string[]).includes(key) && key !== "phone_number")
      .map(([ours, theirs], id) => ({ id, ours, theirs })),
  );
  const [nextId, setNextId] = useState(extras.length);

  const mapping: Record<string, string> = {};
  if (phone.trim()) mapping.phone = phone.trim();
  if (name.trim()) mapping.name = name.trim();
  if (consent.trim()) mapping.consent_field = consent.trim();
  for (const extra of extras) {
    if (extra.ours.trim() && extra.theirs.trim()) mapping[extra.ours.trim()] = extra.theirs.trim();
  }
  // A sender with a fixed, documented payload keeps its preset: only what the leads are is
  // chosen here, and the mapping is never written.
  const fixed = hasFixedFields(source.source);
  const named = Object.keys(mapping).length > 0;
  const missingPhone = !fixed && named && !mapping.phone;
  const half = !fixed && extras.some((e) => Boolean(e.ours.trim()) !== Boolean(e.theirs.trim()));
  // Up to two writes, one answer: "Saved" is said once, when both are in.
  const both = useAsyncAction(
    async () => {
      if (!fixed) await save.mutateAsync({ webhookId: source.id, mapping });
      if (basis !== savedBasis) await saveBasis.mutateAsync({ webhookId: source.id, consentBasis: basis });
      onClose();
    },
    { errorDisplay: "inline", successToast: `Saved: fields of ${rowName(source)}` },
  );

  const field = (label: string, value: string, onChange: (next: string) => void, hint: string, placeholder: string) => {
    const id = `${ids}-${label}`;
    return (
      <div className="min-w-0">
        <label htmlFor={id} className={FIELD_LABEL}>
          {label}
        </label>
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          maxLength={128}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${id}-hint`}
          className={`${FIELD} block font-mono`}
        />
        <span id={`${id}-hint`} className={FIELD_HINT}>
          {hint}
        </span>
      </div>
    );
  };

  return (
    <Drawer
      open
      onClose={onClose}
      busy={both.status === "pending"}
      title={fixed ? `Who these ${own.people} are` : "Fields your form sends"}
      description={rowName(source)}
      footer={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={both.status === "pending"}>
            Cancel
          </ActionButton>
          <ActionButton
            type="button"
            status={both.status}
            retryable={both.retryable}
            disabled={missingPhone || half}
            pendingLabel="Saving…"
            successLabel="Saved"
            onClick={() => (fixed && basis === savedBasis ? onClose() : both.run())}
          >
            Save
          </ActionButton>
        </>
      }
    >
      <div className="space-y-4">
        {save.error && <ProblemNotice error={save.error} />}
        {saveBasis.error && <ProblemNotice error={saveBasis.error} />}
        {fixed ? (
          <p className="text-body text-ink">Fields are read automatically.</p>
        ) : (
          <>
            <p className="text-meta text-ink-muted">Your form&apos;s name for each field. Empty uses ours.</p>
            {field("Phone", phone, setPhone, "Needed whenever you name any field here.", "phone_number")}
            {missingPhone && (
              <p role="alert" className="-mt-2 text-meta text-danger">
                Name the phone field too, or everyone is turned away.
              </p>
            )}
            {field("Name", name, setName, "The person's name.", "full_name")}
            {field(
              "Permission to call",
              consent,
              setConsent,
              source.source === META_SOURCE
                ? "Without it, people are saved but never called."
                : "Optional. People who don't agree aren't called.",
              "consent_to_call",
            )}
          </>
        )}
        {/* A campaign calls its people within seven days whatever the form is. */}
        {source.campaign_id ? null : (
          <RadioGroup
            label="What this form is"
            name={`${ids}-basis`}
            options={BASES}
            value={basis}
            onChange={(next) => setBasis(next === "application" ? "application" : "inquiry")}
          />
        )}

        {fixed ? null : (
        <fieldset className="space-y-2">
          <legend className={FIELD_LABEL}>Other details</legend>
          {extras.length === 0 && (
            <p className="text-meta text-ink-muted">None yet. Add one to keep another answer from the form.</p>
          )}
          <datalist id={`${ids}-details`}>
            {details.map((detail) => (
              <option key={detail.key} value={detail.key}>
                {detail.label}
              </option>
            ))}
          </datalist>
          <ul className="space-y-2">
            {extras.map((extra, index) => (
              <li key={extra.id} className="flex items-end gap-2 border-b border-line pb-3 last:border-0">
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block min-w-0">
                  <span className={FIELD_LABEL}>
                    <span className="sr-only">Detail {index + 1}: </span>Our name
                  </span>
                  <input
                    value={extra.ours}
                    onChange={(e) =>
                      setExtras(extras.map((x) => (x.id === extra.id ? { ...x, ours: e.target.value } : x)))
                    }
                    placeholder={exampleKey || undefined}
                    list={`${ids}-details`}
                    maxLength={128}
                    autoComplete="off"
                    spellCheck={false}
                    className={`${FIELD} block font-mono`}
                  />
                </label>
                <label className="block min-w-0">
                  <span className={FIELD_LABEL}>
                    <span className="sr-only">Detail {index + 1}: </span>Your form&apos;s name
                  </span>
                  <input
                    value={extra.theirs}
                    onChange={(e) =>
                      setExtras(extras.map((x) => (x.id === extra.id ? { ...x, theirs: e.target.value } : x)))
                    }
                    maxLength={128}
                    autoComplete="off"
                    spellCheck={false}
                    className={`${FIELD} block font-mono`}
                  />
                </label>
                </div>
                <button
                  type="button"
                  onClick={() => setExtras(extras.filter((x) => x.id !== extra.id))}
                  aria-label={`Remove detail ${index + 1}`}
                  className={SECONDARY_BUTTON_SM}
                >
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          {half && (
            <p role="alert" className="text-meta text-danger">
              Fill in both names for each detail, or remove it.
            </p>
          )}
          {extras.length + NAMED.length < MAX_ENTRIES && (
            <button
              type="button"
              onClick={() => {
                setExtras([...extras, { id: nextId, ours: "", theirs: "" }]);
                setNextId(nextId + 1);
              }}
              className={SECONDARY_BUTTON_SM}
            >
              <Plus aria-hidden className="h-3.5 w-3.5" />
              Add a detail
            </button>
          )}
        </fieldset>
        )}
      </div>
    </Drawer>
  );
}
