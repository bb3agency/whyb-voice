"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Pencil } from "lucide-react";

import { DatePicker } from "@/components/arc/calendar";
import { isISODate } from "@/components/arc/ist-dates";
import { ActionButton, problemToast, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { FieldMessage } from "@/components/formValidation";
import { FIELD, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useCorrectDetail, type CapturedField } from "@/lib/api/leadFields";
import { useClientRealm } from "@/lib/api/session";
import { capturedValue } from "@/lib/leadLabels";
import { tabbablesWithin } from "@/lib/tabbables";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { say } from "@/lib/words/say";

/** `DetailCorrectionIn.value`'s limit. */
const VALUE_MAX = 500;

/** What stands on the lead itself: a value filled from a list or from the name is not. */
function held(field: CapturedField): unknown {
  return field.source === "call" ? (field.value ?? null) : null;
}

function asTyped(field: CapturedField): string {
  if (typeof field.value === "boolean") return field.value ? "yes" : "no";
  return field.value == null ? "" : String(field.value);
}

/** The pencil beside a detail's value. */
export function CorrectButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={`${TEXT_ACTION_SM} -my-1.5 align-middle`} aria-label={`Correct ${label}`} onClick={onClick}>
      <Pencil aria-hidden className="h-3.5 w-3.5" />
    </button>
  );
}

/**
 * Who corrected a detail and when, and what a later call heard instead. A call never writes
 * over a correction (`crm/corrections`), so this is the one place its different answer shows.
 */
export function CorrectionNote({ field }: { field: CapturedField }) {
  const { session, href } = useClientRealm();
  const correction = field.correction;
  if (!correction) return null;
  const heard = capturedValue({ value: correction.heard, type: field.type });
  return (
    <span className="block text-meta font-normal text-ink-faint">
      {correction.by ? `Corrected by ${correction.by}` : "Corrected"} on {formatIST(correction.at)}
      {heard !== null && correction.heard_call_id && (
        <span className="block text-ink-muted">
          <Link href={href(`/c/${session.orgSlug}/calls/${correction.heard_call_id}`)} className="font-emphasis text-brand-strong underline">
            A later call
          </Link>{" "}
          said: {heard}
        </span>
      )}
    </span>
  );
}

/**
 * One detail, corrected in place. The box is the detail's own kind (a choice picks from its
 * choices, a day from the calendar), and what was typed stays when the save is refused.
 */
export function CorrectDetail({
  session,
  leadId,
  field,
  onDone,
}: {
  session: Session;
  leadId: string;
  field: CapturedField;
  onDone: () => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState(() => asTyped(field));
  // The value this box was opened over: a colleague's change since then is refused, not lost.
  const [seen, setSeen] = useState(() => held(field));
  const save = useCorrectDetail(session, leadId);
  const saving = useActionFeedback(save, { errorDisplay: "inline", successToast: `${field.label} saved` });
  // The answer to its own save moves the value too, a moment before this box closes.
  const changedMeanwhile = !save.isPending && !save.isSuccess && held(field) !== seen;
  useUnsavedGuard(typed !== asTyped(field));

  const send = (value: string) => {
    if (saving.status === "pending" || changedMeanwhile) return;
    save.mutate({ key: field.key, value, expected: seen }, { onSuccess: onDone });
  };

  // The pencil gives its place to this form. The other kinds of box take the focus themselves; the
  // day's button is drawn a second time once its calendar has its place, so it is given it after that.
  const form = useRef<HTMLFormElement>(null);
  const isDay = field.type === "date";
  useEffect(() => {
    if (!isDay) return undefined;
    const timer = window.setTimeout(() => tabbablesWithin(form.current)[0]?.focus());
    return () => window.clearTimeout(timer);
  }, [isDay]);

  // Escape puts away a box nothing was typed in; typed words need Cancel, said on purpose.
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && typed === asTyped(field)) onDone();
  };

  return (
    <form
      ref={form}
      noValidate
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        send(typed);
      }}
    >
      {isDay ? (
        <DatePicker
          label={field.label}
          hideLabel
          value={isISODate(typed) ? typed : null}
          onChange={(day) => setTyped(day ?? "")}
        />
      ) : (
        <>
          <label htmlFor={id} className="sr-only">
            {field.label}
          </label>
          {field.type === "enum" || field.type === "bool" ? (
            <select
              id={id}
              value={typed}
              // Focus follows the press that opened the box.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={escape}
              className={`${FIELD} mt-0 font-normal`}
            >
              <option value="">Choose</option>
              {field.type === "bool" ? (
                <>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </>
              ) : (
                (field.choices ?? []).map((choice) => (
                  <option key={choice} value={choice}>
                    {capturedValue({ value: choice, type: "enum" })}
                  </option>
                ))
              )}
            </select>
          ) : (
            <input
              id={id}
              type="text"
              value={typed}
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              maxLength={VALUE_MAX}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={escape}
              className={`${FIELD} mt-0 font-normal`}
            />
          )}
        </>
      )}
      {save.error && !changedMeanwhile ? (
        <FieldMessage id={`${id}-refused`}>{problemToast(save.error, "Could not save that detail").description}</FieldMessage>
      ) : null}
      {changedMeanwhile && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta font-normal text-ink">
          <span className="basis-full">
            This changed while you were typing. It now says: {capturedValue(field) ?? "nothing"}
          </span>
          <button
            type="button"
            className={TEXT_ACTION}
            onClick={() => {
              setSeen(held(field));
              save.reset();
            }}
          >
            {say("Replace it with mine")}
          </button>
          <button type="button" className={TEXT_ACTION} onClick={onDone}>
            Keep it
          </button>
        </div>
      )}
      <div className={changedMeanwhile ? "hidden" : "flex flex-wrap items-center gap-2"}>
        <ActionButton
          type="submit"
          variant="secondary-sm"
          status={saving.status}
          retryable={saving.retryable}
          successLabel="Saved"
          disabled={!typed.trim() || typed === asTyped(field)}
        >
          Save
        </ActionButton>
        <button type="button" className={TEXT_ACTION_SM} onClick={onDone}>
          Cancel
        </button>
        {held(field) !== null && (
          <button type="button" className={`${TEXT_ACTION_SM} ml-auto`} onClick={() => send("")}>
            Take it away
          </button>
        )}
      </div>
    </form>
  );
}
