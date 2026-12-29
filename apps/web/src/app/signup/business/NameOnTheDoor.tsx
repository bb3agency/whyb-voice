"use client";

import { Check } from "lucide-react";

import { LineUnder } from "@/components/authn/nameplate";
import { NAME_QUESTION } from "@/components/authn/setupFrame";
import { TEXT_ACTION_SM } from "@/components/console/textAction";
import { FieldMessage, type TrackedProps } from "@/components/formValidation";
import { PART, STAGE_FIELD } from "@/components/onboarding/stage";
import { FIELD } from "@/components/controls";

/**
 * The business's name. It is written on the card beside the form as it is typed; the address made
 * from it is said under the box, with the way to change it.
 */
export function NameOnTheDoor({
  id,
  name,
  onName,
  onLeave,
  tracked,
  error,
  taken,
  address,
  asksAddress,
  free,
  onChangeAddress,
}: {
  id: string;
  name: string;
  onName: (name: string) => void;
  onLeave: () => void;
  tracked: TrackedProps;
  error: string | undefined;
  /** The address made from the name, when somebody else holds it and another was filled in. */
  taken: string | null;
  /** The address the business would have; empty while the name makes none. */
  address: string;
  /** The name makes no address, so one is asked for under the plate. */
  asksAddress: boolean;
  /** The server says nobody holds it. */
  free: boolean;
  /** Absent while the address has a box of its own. */
  onChangeAddress: (() => void) | undefined;
}) {
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id} className={`block ${PART}`}>
        {NAME_QUESTION.label}
      </label>
      <input
        id={id}
        aria-describedby={error ? errorId : noteId}
        aria-invalid={error ? true : undefined}
        {...tracked}
        required
        minLength={2}
        maxLength={120}
        autoComplete="organization"
        autoCapitalize="words"
        enterKeyHint="next"
        placeholder={NAME_QUESTION.empty}
        value={name}
        onChange={(event) => onName(event.target.value)}
        onBlur={onLeave}
        className={`${FIELD} mt-2 ${STAGE_FIELD}`}
      />
      <LineUnder id={noteId} two>
        {error ? (
          <FieldMessage id={errorId}>{error}</FieldMessage>
        ) : taken !== null ? (
          <p role="status">/c/{taken} is taken, so yours is this one.</p>
        ) : null}
        {error ? null : address !== "" ? (
          // A preview, never a promise: the server checks reserved names and collisions, and may
          // hand back a different one.
          <p className="flex flex-wrap items-center gap-x-3">
            <span className="min-w-0">/c/{address}</span>
            {free ? (
              <span role="status" className="inline-flex items-center gap-1 font-emphasis text-brand-strong">
                <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={2.5} />
                Free
              </span>
            ) : null}
            {onChangeAddress ? (
              <button type="button" className={`${TEXT_ACTION_SM} -my-1.5 touch:-my-3`} onClick={onChangeAddress}>
                Change
              </button>
            ) : null}
          </p>
        ) : (
          <p>{asksAddress ? "Choose its web address below." : NAME_QUESTION.help}</p>
        )}
      </LineUnder>
    </div>
  );
}
