"use client";

import { Check } from "lucide-react";

import { BusinessAddress, BusinessMark, LineUnder, PLATE, PLATE_NAME, PLATE_STRIP } from "@/components/authn/nameplate";
import { NAME_QUESTION } from "@/components/authn/setupFrame";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { FieldMessage, type TrackedProps } from "@/components/formValidation";
import { FIELD_LABEL } from "@/components/ui";

/**
 * The business's name, written straight on to its nameplate: the mark and the web address made
 * from it fill in on the same plate as it is typed. The plate is one size from the start.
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
      <label htmlFor={id} className={FIELD_LABEL}>
        {NAME_QUESTION.label}
      </label>
      <div
        className={`mt-1 border-line bg-surface transition-[border-color] duration-(--duration-fast) ease-out has-[input:focus]:border-brand has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-brand/25 has-[[aria-invalid=true]]:border-danger ${PLATE}`}
      >
        {/* The box covers the mark too, so a press anywhere on the board starts the writing. */}
        <div className="relative">
          <BusinessMark
            name={name}
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 sm:left-5"
          />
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
            className={`block h-20 w-full border-0 bg-transparent pl-[4.75rem] pr-4 font-semibold text-ink placeholder:font-normal placeholder:text-ink-faint focus:outline-none focus-visible:outline-none sm:pl-[5.25rem] ${PLATE_NAME}`}
          />
        </div>
        <div className={`border-line ${PLATE_STRIP}`}>
          {/* A preview, never a promise: the server checks reserved names and collisions, and may
              hand back a different one. */}
          {address !== "" ? (
            <BusinessAddress slug={address} />
          ) : (
            <span className="text-ink-faint">
              {asksAddress ? "Choose its web address below." : NAME_QUESTION.address}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-x-3">
            {free ? (
              <span
                role="status"
                className="inline-flex items-center gap-1 font-emphasis text-brand-strong dark:text-brand-bright"
              >
                <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={2.5} />
                Free
              </span>
            ) : null}
            {onChangeAddress ? (
              <button type="button" className={`${TEXT_ACTION_SM} -mr-2`} onClick={onChangeAddress}>
                Change
              </button>
            ) : null}
          </span>
        </div>
      </div>
      <LineUnder id={noteId}>
        {error ? (
          <FieldMessage id={errorId}>{error}</FieldMessage>
        ) : taken !== null ? (
          <p role="status">/c/{taken} is taken, so yours is this one.</p>
        ) : (
          NAME_QUESTION.help
        )}
      </LineUnder>
    </div>
  );
}
