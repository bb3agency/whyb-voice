"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Check, CheckCircle2, RotateCcw } from "lucide-react";

import { DRAWER_FIELDS, DRAWER_FORM, FormFoot } from "@/app/admin/ops/FormFoot";
import { useLanded } from "@/app/admin/useLanded";
import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";
import { FIELD, FIELD_LABEL, NoticeBox, SECONDARY_BUTTON } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { cardRefusalSentences } from "@/lib/api/opsRateCard";
import {
  isFarRate,
  isLostUpdate,
  useRevertConfig,
  useSetConfig,
  type ConfigField,
  type ConfigValue,
  type ConfigWrite,
} from "@/lib/api/opsConfig";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { AppliesLine } from "./AppliesLine";
import { ConfigInput, drawsOwnError } from "./ConfigInput";
import {
  confirmPhrase,
  controlKind,
  draftOf,
  firstReason,
  optionFor,
  reasonsFor,
  serverFieldMessage,
  settingState,
  validateDraft,
  valueOf,
} from "./configControl";
import { canReset, etagOf, resetLabel, storedIsIgnored } from "./configField";
import { useDisplayValue } from "./useDisplayValue";

/** The server's minimum for a reason (`ConfigSetIn.reason`). */
const REASON_MIN = 3;

/** The pill that opens a box for a reason of the operator's own. */
const OTHER = "Other";

/**
 * A one-tap reason as a quiet pill. Not `FilterChip`, whose `capitalize` would turn
 * "Correcting a mistake" into title case; the same shape and tones otherwise.
 */
const REASON_PILL =
  "press inline-flex items-center gap-1 rounded-full border px-3 py-1 text-meta touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2";
const REASON_PILL_ON = "border-ink/60 bg-ink/[0.06] font-semibold text-ink";
const REASON_PILL_OFF = "border-line text-ink-muted hover:bg-ink/[0.04] hover:text-ink";

/**
 * Changing ONE setting: the new value in the control that fits it, a before → after
 * preview, the reason (it is the audit log), and Save.
 *
 * Confirmation is proportionate. A setting the server marks `high` risk (it can stop
 * calls, move money, lock people out or change what a caller is told) asks for the new
 * value to be typed back; every other setting is confirmed by the preview and one press.
 * Either way the request carries the server's step-up confirmation (`set_config:<key>` /
 * `revert_config:<key>`) and is audited — nothing the console decides weakens that.
 *
 * The write is conditional (`If-Match`) on the token the form opened against; a value that
 * moves underneath the operator stops the write until they choose, with no blind retry.
 */
export function ConfigForm({
  field,
  basis,
  start,
  onDone,
  onWritten,
}: {
  field: ConfigField;
  /** The token this form opened against — non-null by construction (see `ConfigRow`). */
  basis: string;
  /** The value to open with, when it is not the one in force. Nothing is saved until Save. */
  start?: ConfigValue;
  onDone: () => void;
  onWritten: (write: ConfigWrite) => void;
}) {
  const save = useSetConfig();
  const shown = useDisplayValue(field);
  const revert = useRevertConfig();
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const revertFeedback = useActionFeedback(revert, { errorDisplay: "inline" });
  const ids = useId();
  const inputId = `${ids}-value`;
  const errorId = `${ids}-error`;
  const reasonId = `${ids}-reason`;
  const confirmId = `confirm-config-${field.key}`;

  const [mode, setMode] = useState<"set" | "revert">("set");
  // A switch opens on the other side of where it stands: that is the only change it has.
  const [opened] = useState(() =>
    draftOf(field, start ?? (controlKind(field) === "switch" ? field.value !== true : field.value)),
  );
  const [draft, setDraft] = useState(opened);
  const [reason, setReason] = useState(() => firstReason(field));
  const [writesOwn, setWritesOwn] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [triedSave, setTriedSave] = useState(false);
  /** The draft the server last refused, so its words are shown only beside that draft. */
  const [refusedDraft, setRefusedDraft] = useState<string | null>(null);
  /**
   * The ENTITY-TAG this edit was decided against, moved only by an explicit choice in
   * `ValueMoved`. The token and not the value: a peer who sets 88 → 91 → 88 leaves the
   * value identical and the revision two higher, and the server refuses that write (412).
   */
  const [basisTag, setBasisTag] = useState(basis);
  /** The server refused a conditional write; cleared only by an operator's choice. */
  const [refused, setRefused] = useState(false);

  const reverting = mode === "revert";
  const next: ConfigValue = reverting ? field.default : valueOf(field, draft);
  // A revert always has something to do: it removes the stored row, even one equal to the default.
  const changed = reverting || JSON.stringify(next) !== JSON.stringify(field.value);
  useUnsavedGuard((!reverting && draft !== opened) || reason.trim() !== firstReason(field) || confirm !== "");

  // Before the value is called somebody else's: it may be this very save, whose answer was lost.
  const moved = (etagOf(field) ?? "") !== basisTag;
  const landed = useLanded(
    save.error ?? revert.error,
    moved &&
      (save.error
        ? save.variables !== undefined && shown(field.value) === shown(save.variables.value)
        : field.source !== "db"),
    () =>
      onWritten({
        config_version: 0,
        etag: etagOf(field) ?? "",
        field,
        key: field.key,
        previous: null,
        recorded: true,
      }),
  );
  const conflicted = !landed && (moved || refused);
  const high = field.control.risk === "high";
  const phrase = confirmPhrase(field, next);
  const confirmed = !high || confirmationMatches(confirm, phrase);
  const typedProblem = reverting ? null : validateDraft(field, draft);
  const serverProblem =
    refusedDraft === draft
      ? serverFieldMessage(field, save.error instanceof ApiProblem ? save.error : null)
      : null;
  const valueProblem = typedProblem ?? serverProblem;
  const reasonProblem = reason.trim().length >= REASON_MIN ? null : "Say why, in a few words.";
  /** The server asked whether this very figure is meant; the next press says yes. */
  const askedIfSure = refusedDraft === draft && isFarRate(save.error);
  const pending = save.isPending || revert.isPending;
  /** Everything the operator owes is in place; `ready` adds that nothing is in flight. */
  const armed =
    !conflicted &&
    changed &&
    confirmed &&
    (reverting || (typedProblem === null && reasonProblem === null));
  const ready = armed && !pending;
  const status = reverting ? revertFeedback.status : saveFeedback.status;
  // `null` for every other failure, which keeps `WriteFailure` the ONE renderer for those.
  const cardRefusals = cardRefusalSentences(save.error);
  const unavailable =
    !reverting && typeof next === "string" ? (optionFor(field, next)?.unavailable_reason ?? null) : null;
  const canRevert =
    canReset(field) &&
    (storedIsIgnored(field) || JSON.stringify(field.value) !== JSON.stringify(field.default));

  const button = useRef<HTMLButtonElement>(null);
  const ownReason = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (writesOwn) ownReason.current?.focus();
  }, [writesOwn]);
  /** Counts the steps that took the pressed control away, so focus goes on to what is next. */
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (step === 0) return;
    (document.getElementById(confirmId) ?? button.current)?.focus();
  }, [step, confirmId]);

  /** Keep this edit over the value just shown: re-base the precondition, re-arm the confirm. */
  const keepMine = () => {
    setBasisTag(etagOf(field) ?? "");
    setRefused(false);
    setConfirm("");
    save.reset();
    revert.reset();
    setStep((count) => count + 1);
  };
  const onFailure = (error: Error) => {
    if (isLostUpdate(error)) setRefused(true);
    setRefusedDraft(draft);
  };

  const submit = () => {
    setTriedSave(true);
    if (!ready) return;
    if (reverting) {
      revert.mutate(
        { key: field.key, ifMatch: basisTag },
        { onSuccess: (write) => onWritten(write), onError: onFailure },
      );
      return;
    }
    save.mutate(
      { key: field.key, value: next, reason: reason.trim(), ifMatch: basisTag, sure: askedIfSure },
      { onSuccess: (write) => onWritten(write), onError: onFailure },
    );
  };

  // A stored value outside its own limits is said at once: nothing typed, and still refused.
  const unfit = field.value !== null && validateDraft(field, draftOf(field, field.value)) !== null;
  const showValueProblem =
    valueProblem !== null && (triedSave || draft !== opened || unfit || serverProblem !== null);
  const presets = reasonsFor(field);
  const main = reverting ? resetLabel(field) : askedIfSure ? "Save it anyway" : "Save change";
  const sureOfValue = reverting || typedProblem === null;

  const failure = conflicted ? null : cardRefusals !== null ? (
    // Nothing was written when this appears: the card check runs before the row lands.
    <NoticeBox tone="stop" role="alert" title="The rate card was refused. Nothing was saved">
      <p>A minute cannot sell below cost. The check found:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {cardRefusals.map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
    </NoticeBox>
  ) : revert.error ? (
    <WriteFailure error={revert.error} actionLabel={main} />
  ) : askedIfSure ? (
    <NoticeBox tone="warn" role="alert" title="Is this rate right?">
      <p>{save.error instanceof ApiProblem ? save.error.message : null}</p>
    </NoticeBox>
  ) : save.error && serverProblem === null ? (
    <WriteFailure error={save.error} actionLabel={main} />
  ) : null;

  const missing = conflicted
    ? "Choose above first."
    : !changed
      ? showValueProblem
        ? "Fix the value above to save."
        : "Nothing to save yet."
      : !sureOfValue
        ? "Fix the value above to save."
        : !reverting && reasonProblem !== null
          ? "Add a reason to save."
          : !confirmed
            ? "Type the words above to confirm."
            : null;

  return (
    <form
      className={DRAWER_FORM}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className={DRAWER_FIELDS}>
        {/* The conflict comes FIRST: it decides whether anything below may be sent. */}
        {conflicted ? (
          <ValueMoved
            field={field}
            known={moved}
            onTakeTheirs={onDone}
            onKeepMine={keepMine}
          />
        ) : (
          <div className="flex flex-wrap items-baseline gap-x-3">
            <p className="min-w-0 text-body text-ink-muted [overflow-wrap:anywhere]">
              Now: <span className="font-semibold text-ink tabular-nums">{shown(field.value)}</span>{" "}
              <span className="text-meta">({settingState(field).label})</span>
            </p>
            {(canRevert || reverting) && (
              <button
                type="button"
                onClick={() => {
                  setMode(reverting ? "set" : "revert");
                  setConfirm("");
                  setStep((count) => count + 1);
                }}
                className={`${TEXT_ACTION} mx-0! -my-1.5 px-0! touch:-my-3`}
              >
                {reverting ? "Choose a value instead" : resetLabel(field)}
              </button>
            )}
          </div>
        )}

        {/* 1 · the value: what it becomes. */}
        {!reverting && (
          <div>
            <ConfigInput
              field={field}
              draft={draft}
              onChange={setDraft}
              inputId={inputId}
              describedBy={showValueProblem ? errorId : undefined}
              invalid={showValueProblem}
              error={showValueProblem ? valueProblem : null}
            />
            {showValueProblem && !drawsOwnError(field) && (
              <p id={errorId} role="alert" className="mt-1.5 text-meta font-semibold text-danger">
                {valueProblem}
              </p>
            )}
          </div>
        )}

        {/* Saving is allowed: a tier may be pointed at a model before its key or price lands. */}
        {unavailable && (
          <NoticeBox tone="warn" title="Clients cannot be given this model yet">
            <p>{unavailable}</p>
          </NoticeBox>
        )}

        {changed && sureOfValue && !conflicted && (
          <div aria-live="polite">
            <p className={FIELD_LABEL}>What changes</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-body tabular-nums">
              <span className="min-w-0 text-ink-muted line-through decoration-ink-faint [overflow-wrap:anywhere]">
                {shown(field.value)}
              </span>
              <ArrowRight aria-label="becomes" className="h-4 w-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{shown(next)}</span>
            </div>
          </div>
        )}

        {/* 2 · what saving will and will not do, in the same form as the button that does it. */}
        <div className="space-y-4 border-t border-line pt-5">
          <AppliesLine field={field} />
          {high && field.control.risk_reason && (
            <NoticeBox tone="warn" title="This setting needs care">
              <p>{field.control.risk_reason}</p>
            </NoticeBox>
          )}
        </div>

        {/* 3 · the reason, which is the audit log, and the typed confirmation. */}
        {!reverting && (
          <fieldset className="min-w-0 border-t border-line pt-5">
            <legend className="sr-only">Why are you changing it?</legend>
            <p aria-hidden className={FIELD_LABEL}>
              Why are you changing it?
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[...presets, OTHER].map((preset) => {
                const on = preset === OTHER ? writesOwn : !writesOwn && reason === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setWritesOwn(preset === OTHER);
                      setReason(preset === OTHER ? "" : preset);
                    }}
                    className={`${REASON_PILL} ${on ? REASON_PILL_ON : REASON_PILL_OFF}`}
                  >
                    {on && <Check aria-hidden className="h-3 w-3" />}
                    {preset}
                  </button>
                );
              })}
            </div>
            {writesOwn && (
              <input
                id={reasonId}
                aria-label="Why are you changing it?"
                ref={ownReason}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                placeholder="Write your own reason"
                aria-invalid={(triedSave && reasonProblem !== null) || undefined}
                className={`${FIELD} mt-2`}
              />
            )}
          </fieldset>
        )}

        {high && changed && sureOfValue && !conflicted && (
          <TypedConfirmation
            id={confirmId}
            phrase={phrase}
            // The label says the words; the same words waiting in the box read as already typed.
            value={confirm}
            onChange={setConfirm}
          />
        )}
      </div>

      <FormFoot problem={failure} note={missing} onCancel={onDone}>
        <ActionButton
          ref={button}
          type="submit"
          disabled={!armed}
          status={conflicted ? "idle" : status}
          pendingLabel="Saving…"
          successLabel="Saved"
        >
          {reverting ? <RotateCcw aria-hidden className="h-4 w-4" /> : <CheckCircle2 aria-hidden className="h-4 w-4" />}
          {main}
        </ActionButton>
      </FormFoot>
    </form>
  );
}

/**
 * The value moved underneath this edit: the two-operators case, stated and stopped. Two choices
 * and no "retry": these are scalars with no merge, and a re-send against a changed value is
 * last-write-wins. Keeping mine re-bases the precondition and clears the confirmation, so the
 * next save is still conditional and still deliberate; taking theirs leaves nothing to save.
 */
function ValueMoved({
  field,
  known,
  onTakeTheirs,
  onKeepMine,
}: {
  field: ConfigField;
  /** False until the value is read again, so the old one is never called theirs. */
  known: boolean;
  onTakeTheirs: () => void;
  onKeepMine: () => void;
}) {
  const shown = useDisplayValue(field);
  const box = useRef<HTMLDivElement>(null);
  // After a refused save the pressed button has nothing left to do, so the reader is brought to
  // the choice. When the value moves while someone is typing, their box keeps the focus.
  useEffect(() => {
    const at = document.activeElement;
    if (at === null || at === document.body || at.matches("button")) box.current?.focus();
  }, []);
  return (
    <div ref={box} tabIndex={-1} className="scroll-mt-4 outline-none">
      <NoticeBox
        tone="stop"
        role="alert"
        title={known ? `Someone changed this to ${shown(field.value)} first` : "Someone changed this setting first"}
      >
        <p className="break-words">
          Nothing was saved.
          {known && <> {settingState(field).label}.</>}
          {known && field.note && <> Their reason: &ldquo;{field.note}&rdquo;</>}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={onKeepMine} className={SECONDARY_BUTTON}>
            Keep mine
          </button>
          <button type="button" onClick={onTakeTheirs} className={SECONDARY_BUTTON}>
            Use theirs
          </button>
        </div>
      </NoticeBox>
    </div>
  );
}
