"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  formatCount,
  type NoticeTone,
} from "@/components/ui";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { FieldMessage } from "@/components/formValidation";
import { InfoTip } from "@/components/console/infoTip";
import { LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";

import {
  MAX_NUMBERS_PER_ADD,
  useAddDncNumbers,
  useCheckDncNumber,
  type DncSource,
} from "@/lib/api/dnc";
import { type Session } from "@/lib/api/client";
import { normalizePhone } from "@/lib/phoneNumber";
import { useClientRealm } from "@/lib/api/session";

import { SOURCE_OPTIONS } from "./sources";
import { DNC_COPY as COPY, DNC_KEPT as KEPT, addLabel, addedLines, manyNumbers, tooMany as tooManyLine } from "./copy";

/**
 * Check a number, or add numbers: one field, because both start from "here is a number".
 *
 * One number offers Check first (the question most people arrive with) and Add beside it.
 * Several numbers offer Add, because the check endpoint answers for one number at a time
 * and checking a pasted list one request per row is not a check anyone asked for.
 *
 * Enter checks a single number; Shift+Enter or a paste starts a list.
 *
 * The verdicts and the reason notes are compliance sentences (TCCCPR) and keep their
 * words: "no agent will call it" is what a client repeats to a caller, "other checks still
 * apply" stops a clear check reading as clearance, and each reason note says whether the
 * choice can be taken back.
 */
export function NumberField({
  session,
  value,
  onChange,
  parsed,
  source,
  onSourceChange,
  canAdd,
  canTakeOff,
  listChanged,
}: {
  session: Session;
  value: string;
  onChange: (next: string) => void;
  parsed: string[];
  source: DncSource;
  onSourceChange: (next: DncSource) => void;
  canAdd: boolean;
  /** Whether the reader can undo what they add; staff cannot, and the note under the reason says who can. */
  canTakeOff: boolean;
  /** Grows each time a number is taken off the list below. */
  listChanged: number;
}) {
  const { href } = useClientRealm();
  const check = useCheckDncNumber(session);
  const add = useAddDncNumbers(session);
  // Both answers are drawn under the field (the verdict, the counts, a failure), so the
  // buttons carry the state and nothing is toasted.
  const checkFeedback = useActionFeedback(check, { errorDisplay: "inline-only" });
  const addFeedback = useActionFeedback(add, { errorTitle: COPY.notAdded, errorDisplay: "inline" });
  const fieldId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [empty, setEmpty] = useState(false);
  const many = parsed.length > 1;
  // A number the check found on the list has nothing to add.
  const listed = check.data?.suppressed === true;
  const tooMany = parsed.length > MAX_NUMBERS_PER_ADD;
  const adding = add.isPending;
  // "On the list" is no longer true of a number just taken off it.
  const { reset: forgetVerdict } = check;
  useEffect(() => forgetVerdict(), [listChanged, forgetVerdict]);

  const runCheck = () => {
    // Checking clears the last add's answer, and this one has not come yet.
    if (adding) return;
    if (parsed.length !== 1) {
      setEmpty(parsed.length === 0);
      // Several numbers cannot be checked at once; adding them is what is left to press.
      if (parsed.length === 0) box.current?.focus();
      else addButton.current?.focus();
      return;
    }
    add.reset();
    checkFeedback.run(parsed[0]);
  };
  const runAdd = () => {
    check.reset();
    // What was not a phone number stays in the box to be put right: the answer only counts them.
    const unread = parsed.filter((number) => normalizePhone(number) === null);
    add.mutate(
      { numbers: parsed, source },
      { onSuccess: (result) => onChange(result.malformed > 0 ? unread.join("\n") : "") },
    );
  };

  return (
    <LightBand light="sea">
      <LightTile className="sm:px-6! sm:py-5!">
      <section aria-labelledby={`${fieldId}-name`} className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id={`${fieldId}-name`} className="text-[1.25rem] leading-7 font-semibold text-ink">
            {COPY.fieldHeading}
          </h2>
          <InfoTip label={COPY.fieldHeading.toLowerCase()} align="end">
            <p>{COPY.fieldTip}</p>
          </InfoTip>
        </div>
        <div>
          <label htmlFor={fieldId} className="sr-only">
            {COPY.fieldLabel}
          </label>
          <div className="flex max-w-xl items-start gap-2 [&>textarea]:mt-0!">
          <textarea
            ref={box}
            id={fieldId}
            value={value}
            rows={1}
            spellCheck={false}
            // Typing clears the last answer, so a slow add would end with nothing said about it.
            readOnly={adding}
            autoComplete="off"
            inputMode="tel"
            placeholder={COPY.fieldExample}
            aria-invalid={empty || undefined}
            aria-describedby={empty ? `${fieldId}-hint ${fieldId}-error` : `${fieldId}-hint`}
            onChange={(event) => {
              onChange(event.target.value);
              setEmpty(false);
              check.reset();
              // The last add's counts are about numbers no longer on screen.
              add.reset();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !value.includes("\n")) {
                event.preventDefault();
                runCheck();
              }
            }}
            className={`${FIELD} max-h-60 resize-none tabular-nums field-sizing-content touch:min-h-11`}
          />
          {!many && (
            <ActionButton onClick={runCheck} status={checkFeedback.status} disabled={adding} successLabel={COPY.checked} className="shrink-0">
              {COPY.check}
            </ActionButton>
          )}
          </div>
          {/* The live-check line is the compliance notice (it binds a running campaign too), so it
              is always in view, in its own words. */}
          <p id={`${fieldId}-hint`} className={FIELD_HINT}>
            {many ? manyNumbers(formatCount(parsed.length)) : COPY.fieldHint} {KEPT.liveCheck}
          </p>
          {empty && <FieldMessage id={`${fieldId}-error`}>{COPY.enterNumber}</FieldMessage>}
        </div>

        {canAdd && parsed.length > 0 && !listed && (
          <div className="max-w-xl">
            <label htmlFor="dnc-source" className={FIELD_LABEL}>
              {COPY.reason}
            </label>
            <select
              id="dnc-source"
              value={source}
              disabled={adding}
              onChange={(event) => onSourceChange(event.target.value as DncSource)}
              aria-describedby="dnc-source-note"
              className={FIELD}
            >
              {SOURCE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p id="dnc-source-note" className={FIELD_HINT}>
              {SOURCE_OPTIONS.find((option) => option.value === source)?.[canTakeOff ? "note" : "staffNote"]}
            </p>
          </div>
        )}

        {tooMany && (
          <p className="text-meta text-warn">
            {tooManyLine(formatCount(parsed.length), formatCount(MAX_NUMBERS_PER_ADD))}
          </p>
        )}

        {canAdd && parsed.length > 0 && !listed && (
          <ActionButton
            ref={addButton}
            onClick={runAdd}
            status={addFeedback.status}
            disabled={tooMany}
            variant={many ? "primary" : "secondary"}
            successLabel={COPY.added}
            className="max-sm:w-full"
          >
            {addLabel(parsed.length, formatCount(parsed.length))}
          </ActionButton>
        )}

        {check.error != null && <ProblemNotice error={check.error} />}
        {add.error != null && <ProblemNotice error={add.error} />}
        {/* A failed check renders the notice above and NOTHING else: "not on the do-not-call
            list" is the most dangerous sentence this screen can print about a request that
            never landed. */}
        {check.data && <CheckVerdict result={check.data} />}
        {check.data?.valid && (
          // The number is not carried over: it may never be in an address (hard rule 6).
          <p>
            <Link href={href(`/c/${session.orgSlug}/messaging-consent`)} className={TEXT_ACTION}>
              {COPY.checkMessages}
            </Link>
          </p>
        )}
        {add.data && <AddResult result={add.data} />}
      </section>
      </LightTile>
    </LightBand>
  );
}

function CheckVerdict({ result }: { result: { valid: boolean; suppressed: boolean; scope?: string | null } }) {
  if (!result.valid) {
    return (
      <Verdict tone="warn" state={COPY.chipInvalid}>
        <span className="block font-semibold">{COPY.invalid}</span>
        <span className="block text-ink-muted">{COPY.invalidHint}</span>
      </Verdict>
    );
  }
  if (result.suppressed) {
    return (
      <Verdict tone="stop" state={COPY.chipOn}>
        {KEPT.suppressed}
        {result.scope === "global" ? KEPT.suppressedGlobal : KEPT.suppressedTenant}
      </Verdict>
    );
  }
  return (
    <Verdict tone="ok" state={COPY.chipOff}>
      {KEPT.clear}
    </Verdict>
  );
}

function Verdict({ tone, state, children }: { tone: NoticeTone; state: string; children: ReactNode }) {
  return (
    <p
      aria-live="polite"
      className="settings-enter flex flex-wrap items-start gap-x-3 gap-y-1.5 border-t border-line pt-4 text-body text-ink"
    >
      <StatusPill tone={tone}>{state}</StatusPill>
      <span className="min-w-0 max-w-prose flex-1 basis-60">{children}</span>
    </p>
  );
}

/** Counts only: the API never says which number went where, and this must not imply it could. */
function AddResult({ result }: { result: { added: number; already_suppressed: number; malformed: number } }) {
  const [first, ...rest] = addedLines(result, formatCount);
  return (
    <div role="status" className="settings-enter border-t border-line pt-4 text-body">
      <p className="font-semibold text-ink">{first}</p>
      {rest.map((line) => (
        <p key={line} className="text-ink-muted">
          {line}
        </p>
      ))}
      <p className="mt-1 text-meta text-ink-muted">
        {COPY.totalsOnly}{" "}
        <InfoTip label="why only totals">
          <p>{COPY.totalsWhy}</p>
        </InfoTip>
      </p>
    </div>
  );
}
