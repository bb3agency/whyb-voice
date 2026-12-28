"use client";

import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FIELD_INLINE, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON_SM, formatPhone } from "@/components/ui";
import type { ContactResult } from "@/lib/api/campaigns";
import { useCorrectPerson } from "@/lib/api/contactLists";
import { useClientRealm } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** One person on the campaign opened to be corrected. The number only until they are called:
 *  after that the row is the record of the call. */
export function EditPersonRow({ campaignId, person, onClose }: { campaignId: string; person: ContactResult; onClose: () => void }) {
  const { session } = useClientRealm();
  const correct = useCorrectPerson(session, campaignId);
  const saving = useActionFeedback(correct, { errorDisplay: "inline", successToast: "Saved" });
  const ids = useId();
  const details = person.details ?? {};
  const was = { phone: formatPhone(person.phone_e164), name: person.name ?? "" };
  const [phone, setPhone] = useState(was.phone);
  const [name, setName] = useState(was.name);
  const [told, setTold] = useState<Record<string, string>>(details);
  const changed = Object.keys(details).filter((key) => told[key] !== details[key]);
  const dirty = phone !== was.phone || name !== was.name || changed.length > 0;
  useUnsavedGuard(dirty);
  useEffect(() => {
    if (saving.status === "success") onClose();
    // `onClose` is the caller's, made again on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saving.status]);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || phone.trim() === "" || correct.isPending) return;
    correct.mutate({
      contactId: person.id,
      change: {
        ...(phone !== was.phone ? { phone: phone.trim() } : {}),
        ...(name !== was.name ? { name: name.trim() } : {}),
        ...(changed.length ? { details: Object.fromEntries(changed.map((key) => [key, told[key].trim()])) } : {}),
      },
    });
  };
  const called = person.attempts > 0;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  };
  return (
    <form noValidate onSubmit={save} className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <label htmlFor={`${ids}-phone`} className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
          <span className={FIELD_LABEL}>Phone</span>
          <input
            id={`${ids}-phone`}
            className={`${FIELD_INLINE} w-full tabular-nums`}
            inputMode="tel"
            autoComplete="off"
            maxLength={32}
            value={phone}
            disabled={called}
            title={called ? "We have already called this number" : undefined}
            onKeyDown={onKeyDown}
            onChange={(event) => setPhone(event.target.value)}
          />
        </label>
        <label htmlFor={`${ids}-name`} className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
          <span className={FIELD_LABEL}>Name</span>
          <input id={`${ids}-name`} className={`${FIELD_INLINE} w-full`} autoComplete="off" maxLength={120} value={name} onKeyDown={onKeyDown} onChange={(event) => setName(event.target.value)} />
        </label>
        {Object.keys(details).map((key) => (
          <label key={key} htmlFor={`${ids}-${key}`} className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <span className={`${FIELD_LABEL} truncate`}>{key}</span>
            <input
              id={`${ids}-${key}`}
              className={`${FIELD_INLINE} w-full`}
              autoComplete="off"
              maxLength={200}
              value={told[key] ?? ""}
              onKeyDown={onKeyDown}
              onChange={(event) => setTold((now) => ({ ...now, [key]: event.target.value }))}
            />
          </label>
        ))}
      </div>
      {correct.error && <ProblemNotice error={correct.error} />}
      <div className="flex gap-2">
        <ActionButton type="submit" variant="primary-sm" disabled={!dirty || phone.trim() === ""} status={saving.status} pendingLabel="Saving" successLabel="Saved">
          Save
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
