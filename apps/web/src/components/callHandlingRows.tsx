"use client";

/**
 * THE PAUSE BEFORE AN AGENT REPLIES, AND HANGING UP WHEN IT HAS FINISHED (D-751) — two rows,
 * shared by an agent's Settings and the operator's console (an agent, and a client's
 * defaults), so every screen offers the same choices in the same words.
 *
 * On an agent's Settings a reader who may change every agent gets `scope`: the editor then
 * asks whether the change is for "Just this agent" or "All my agents" (founder, 27 Oct 2026:
 * one place for these settings, on the agent, rather than an account page beside it).
 *
 * Each row is a `SettingRow` summary (the value in force, and who chose it when it is not our
 * default) with "Change", which opens its choices below and turns into "Close" in the same
 * place. The editor opens on the control itself, holding the value in force; whom the change is
 * for is asked once there is a change (`ScopeField`). Following the level above is a line under
 * the control (`DefaultLine`) rather than a tick over it or one more option beside it: it is a
 * different decision from picking a value, and as an option it sat next to the very value it
 * resolves to. Following saves `null`, so the value moves with the level above rather than
 * freezing a copy of it. The server resolves every value; nothing here works out what is in force.
 *
 * Inside `CallHandlingRows` one editor stands open at a time: opening the next puts away one
 * nothing was changed in, and never one with a change in it.
 *
 * `OpeningWaitsRow` (D-871) is an agent's own switch with no default to follow, so it is a
 * switch on its row with nothing to open.
 */

import { Check } from "lucide-react";
import { createPortal } from "react-dom";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";

import { ActionButton, retryCanCure, type FeedbackStatus } from "@/components/arc/feedback";
import { SentenceSlot, ValueChip } from "@/components/callSentence";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { Slider } from "@/components/arc/slider";
import { FIELD_HINT, ProblemNotice, ToggleSwitch } from "@/components/ui";
import {
  PAUSE_PRESETS,
  REASK_NEVER,
  formatPause,
  pauseInWords,
  pauseLabel,
  reaskLabel,
  sourceLabel,
  type CallHandlingScope,
  type CallHandlingSource,
} from "@/lib/api/callHandling";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** One sentence for both rows, because it is one promise. */
export const CALL_HANDLING_NEXT_CALL =
  "Applies from the next call. Live calls are unchanged.";

/** The editor's column: narrow enough that a choice and its hint read as one unit. */
export const CALL_HANDLING_EDITOR = "max-w-md space-y-4";

interface RowProps<T> {
  idPrefix: string;
  /** In force now, and the level that chose it. */
  effective: T;
  source: CallHandlingSource;
  /** Overrides the words for `source`, for a reader who is not the account's owner, or to add
   * which agents do not follow an account default. */
  sourceHint?: ReactNode;
  /** This level's own value; `null` follows the level above. */
  own: T | null;
  /** The default and what it resolves to, "WHYB Voice default: Quick (0.25 s)". */
  inheritLabel: string;
  canChange: boolean;
  /** This row's save, from the caller's `useActionFeedback`. */
  status: FeedbackStatus;
  /** Another row's save is running on the same write: this row's save waits, saying why. */
  waitingFor?: ReactNode;
  error: Error | null;
  /** On an agent's Settings, for a reader who may change every agent: "All my agents". */
  scope?: ScopeOffer<string>;
  onSave: (next: T | null, done: () => void, scope: CallHandlingScope) => void;
}

/** The save bar's words and whether a save would do anything. "All my agents" always does:
 * it can make other agents follow a value this one already holds. */
function scopeSave(scope: CallHandlingScope, sameAsOwn: boolean, label: string) {
  return {
    changed: scope === "all" || !sameAsOwn,
    label: scope === "all" ? "Save for all agents" : label,
  };
}

/**
 * "All my agents" on offer for a row of an agent's Settings: how many other agents keep a
 * value of their own (which the save replaces), and what "use the default" means once the
 * change is for every agent: WHYB Voice's, since the agents then share whatever is chosen.
 */
export interface ScopeOffer<I> {
  others: number;
  inherit: I;
}

const SCOPE_RADIO =
  "mt-0.5";

/** Whom this change is for. Two visible choices with what each does underneath, rather than
 * a second button beside Save: which agents change is the decision, not a shortcut. */
export function ScopeChoice({
  id,
  scope,
  others = 0,
  hints,
  onChange,
}: {
  id: string;
  scope: CallHandlingScope;
  others?: number;
  /** What each choice does, for a setting whose agents keep their own values (an action, D-1155). */
  hints?: { agent: string; all: string };
  onChange: (scope: CallHandlingScope) => void;
}) {
  const allHint =
    hints?.all ??
    (others === 0
      ? "Every agent uses this, and so will new ones."
      : `Every agent uses this. ${others === 1 ? "1 agent that has its" : `${others} agents that have their`} own setting will change too.`);
  const choices: { value: CallHandlingScope; label: string; hint: string }[] = [
    { value: "agent", label: "Just this agent", hint: hints?.agent ?? "Your other agents keep their setting." },
    { value: "all", label: "All my agents", hint: allHint },
  ];
  return (
    <fieldset>
      <legend className="mb-2 text-body font-semibold text-ink">Use this for</legend>
      <div className="space-y-2">
        {choices.map((choice) => (
          <label key={choice.value} className="flex items-start gap-2 text-body text-ink touch:min-h-11 touch:py-2.5">
            <input
              type="radio"
              name={`${id}-scope`}
              value={choice.value}
              checked={scope === choice.value}
              onChange={() => onChange(choice.value)}
              aria-describedby={`${id}-scope-${choice.value}`}
              className={SCOPE_RADIO}
            />
            <span>
              {choice.label}
              <span id={`${id}-scope-${choice.value}`} className="block text-meta text-ink-muted">
                {choice.hint}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Whom a change is for, asked once there is one. Before that, a quiet way to give every agent
 * the value this one already has. Nothing where "All my agents" is not on offer.
 */
export function ScopeField({
  id,
  offer,
  scope,
  changed,
  onChange,
}: {
  id: string;
  offer: ScopeOffer<unknown> | undefined;
  scope: CallHandlingScope;
  /** This agent's own value would change. */
  changed: boolean;
  onChange: (scope: CallHandlingScope) => void;
}) {
  if (!offer) return null;
  if (!changed && scope !== "all") {
    return (
      <button type="button" className={`${TEXT_ACTION_SM} -mx-2`} onClick={() => onChange("all")}>
        Use this for all my agents
      </button>
    );
  }
  return <ScopeChoice id={id} scope={scope} others={offer.others} onChange={onChange} />;
}

/** Where a value comes from, said only when somebody chose it: our own default under every row
 *  told a reader nothing. */
export function chosenBy(hint: ReactNode): ReactNode {
  return hint === sourceLabel("platform") ? undefined : hint;
}

/**
 * The way back to the level above, under a control: a quiet statement while the row follows it,
 * else a button that says what it would become. `label` is "WHYB Voice default: Off".
 */
export function DefaultLine({
  label,
  following,
  onFollow,
}: {
  label: string;
  following: boolean;
  onFollow: () => void;
}) {
  if (following) {
    const [from] = label.split(": ");
    return <p className="text-meta text-ink-muted">This is the {from}.</p>;
  }
  return (
    <button type="button" onClick={onFollow} className={`${TEXT_ACTION_SM} -mx-2`}>
      Use the {label}
    </button>
  );
}

type OpenRow = { editing: boolean; changed: boolean; close: () => void };
const OpenRows = createContext<Set<RefObject<OpenRow>> | null>(null);

/** The rows of one list, which keep one editor open at a time. */
export function CallHandlingRows({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <OneEditorOpen>
      <SettingRows className={className}>{children}</SettingRows>
    </OneEditorOpen>
  );
}

/** Settings that keep one editor open between them, however they are laid out. */
export function OneEditorOpen({ children }: { children: ReactNode }) {
  const [rows] = useState(() => new Set<RefObject<OpenRow>>());
  return <OpenRows.Provider value={rows}>{children}</OpenRows.Provider>;
}

/**
 * One row's editor: open or not, and the draft in it, taken from the saved value each time it
 * opens. `error` is the row's last refusal; one from before this opening is not said again.
 */
export function useRowEditor<F>(initial: () => F, error: Error | null) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(initial);
  const [old, setOld] = useState<Error | null>(null);
  const rows = useContext(OpenRows);
  const self = useRef<OpenRow>({ editing: false, changed: false, close: () => undefined });
  useEffect(() => {
    if (!rows) return;
    rows.add(self);
    return () => void rows.delete(self);
  }, [rows]);
  const close = () => {
    setEditing(false);
    setForm(initial());
  };
  const open = () => {
    rows?.forEach((row) => {
      if (row !== self && row.current.editing && !row.current.changed) row.current.close();
    });
    setForm(initial());
    setOld(error);
    setEditing(true);
  };
  return { editing, form, setForm, open, close, self, refusal: error === old ? null : error };
}

/** Tells the list whether this row holds a change, and guards one from being left. */
export function useRowChange(editor: { editing: boolean; close: () => void; self: RefObject<OpenRow> }, changed: boolean) {
  const { self, editing, close } = editor;
  useEffect(() => {
    self.current = { editing, changed, close };
  });
  useUnsavedGuard(changed);
}

/** Gives the button that opened an editor the keyboard's place back once the editor closes. */
function useFocusBack(editing: boolean): RefObject<HTMLButtonElement | null> {
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(editing);
  useEffect(() => {
    // Only the focus the closed editor took with it: a person who has moved on is left alone.
    if (wasOpen.current && !editing && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true });
    }
    wasOpen.current = editing;
  }, [editing]);
  return button;
}

/**
 * "Change", and "Close" in the same place while the open editor holds nothing to save. A save
 * closes the editor, so the row says "Saved" here and takes back the keyboard's place.
 */
export function RowAction({
  name,
  canChange,
  editing,
  changed,
  status,
  onOpen,
  onClose,
}: {
  /** The row's own words: a page has up to nine of these buttons. */
  name: string;
  canChange: boolean;
  editing: boolean;
  changed: boolean;
  /** The row's save (`useActionFeedback(...).status`). */
  status: FeedbackStatus;
  onOpen: () => void;
  onClose: () => void;
}): ReactNode {
  const button = useFocusBack(editing);
  if (!canChange || (changed && editing)) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <span role="status" className="inline-flex items-center gap-1 text-meta text-ink-muted empty:hidden">
        {!editing && status === "success" && (
          <>
            <Check aria-hidden className="h-3.5 w-3.5 text-brand-strong" />
            Saved
          </>
        )}
      </span>
      <button
        ref={button}
        type="button"
        onClick={editing ? onClose : onOpen}
        aria-expanded={editing}
        aria-label={`${editing ? "Close" : "Change"}: ${name}`}
        className={TEXT_ACTION}
      >
        {editing ? "Close" : "Change"}
      </button>
    </span>
  );
}

/**
 * One setting with its editor (`children`, drawn while it is open), in whichever of its two looks the
 * place asks for: a row of its name and value, or, inside a `SettingLine`, a value in a sentence with
 * the editor under it. What a row says beside its name stands in the editor then.
 */
export function EditableSetting({
  name,
  hint,
  info,
  value,
  inSentence,
  canChange,
  editing,
  changed,
  status,
  onOpen,
  onClose,
  below,
  children,
}: {
  name: string;
  hint?: ReactNode;
  info?: ReactNode;
  value: ReactNode;
  /** The value as the sentence says it. */
  inSentence?: ReactNode;
  canChange: boolean;
  editing: boolean;
  changed: boolean;
  status: FeedbackStatus;
  onOpen: () => void;
  onClose: () => void;
  /** Stands under a row, open or closed. */
  below?: ReactNode;
  children?: ReactNode;
}) {
  const sentence = useContext(SentenceSlot);
  const chip = useFocusBack(editing);
  if (sentence === null)
    return (
      <div>
        <SettingRow
          label={name}
          hint={hint}
          info={info}
          value={value}
          action={
            <RowAction name={name} canChange={canChange} editing={editing} changed={changed} status={status} onOpen={onOpen} onClose={onClose} />
          }
        />
        {below}
        {editing && children}
      </div>
    );
  return (
    <>
      <ValueChip
        ref={chip}
        name={name}
        open={editing}
        saved={!editing && status === "success"}
        // A change in the editor is saved or cancelled there, never lost by a press here.
        onPress={!canChange ? undefined : editing ? (changed ? () => undefined : onClose) : onOpen}
      >
        {inSentence ?? value}
      </ValueChip>
      {editing && sentence.slot
        ? createPortal(
            <div className="space-y-3">
              <p className="text-body font-semibold text-ink">
                {name}
                {info ? (
                  <InfoTip label={name} afterWords>
                    {info}
                  </InfoTip>
                ) : null}
                {hint ? <span className="block text-meta font-normal text-ink-muted">{hint}</span> : null}
              </p>
              {children}
            </div>,
            sentence.slot,
          )
        : null}
    </>
  );
}

/** The open editor under a row: its choices, then Save and Cancel with a refusal beside them. */
export function RowEditor({
  children,
  label,
  changed,
  disabled = false,
  status,
  waitingFor,
  refusal,
  onCancel,
  onSave,
}: {
  children: ReactNode;
  label: string;
  changed: boolean;
  disabled?: boolean;
  status: FeedbackStatus;
  waitingFor?: ReactNode;
  refusal: Error | null;
  onCancel: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const saving = status === "pending";
  return (
    <form
      className="settings-enter space-y-4 pb-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onSave(event);
      }}
    >
      {/* Held while it saves: the row closes on the answer, and a change made meanwhile would go with it. */}
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        {children}
      </fieldset>
      {(changed || saving) && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <ActionButton
              type="submit"
              variant="primary-sm"
              status={status}
              retryable={retryCanCure(refusal)}
              pendingLabel="Saving…"
              successLabel="Saved"
              disabled={disabled}
              waitingFor={waitingFor}
              className="max-sm:flex-1"
            >
              {label}
            </ActionButton>
            <ActionButton variant="secondary-sm" disabled={saving} onClick={onCancel} className="max-sm:flex-1">
              Cancel
            </ActionButton>
          </div>
          {refusal && <ProblemNotice error={refusal} />}
        </div>
      )}
    </form>
  );
}

/**
 * A bounded number as a slider with its value read out beside the label. The bounds are the
 * server's, so the slider cannot hold a value the server would refuse, and the two ends of
 * the scale show the range before anyone tries to leave it.
 */
export function SliderField({
  id,
  label,
  value,
  valueText,
  min,
  max,
  step,
  scale,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  /** The value as people read it, shown beside the label and announced. */
  valueText: string;
  min: number;
  max: number;
  step: number;
  /** The words under each end of the track. */
  scale: [ReactNode, ReactNode];
  onChange: (value: number) => void;
}) {
  return (
    <Slider
      id={id}
      label={label}
      value={value}
      valueText={() => valueText}
      min={min}
      max={max}
      step={step}
      scale={scale}
      onChange={onChange}
    />
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 50 ms: the presets (250, 500, 700) sit on it, it is the old seconds box's 0.05 step, and
 * across 0.2 to 3 s it gives a phone thumb about 56 stops, where 10 ms would give 280 stops
 * on a 300 px track and a drag could not land on a round value.
 */
const PAUSE_STEP_MS = 50;

type Draft<T> = {
  /**
   * `held`: untouched, so the row keeps following when it follows. `own`: a value picked here.
   * `default`: the level above, asked for while this level has a value of its own or while the
   * change is for every agent; its value is not the control's, so it is named instead.
   */
  pick: "held" | "own" | "default";
  value: T;
  scope: CallHandlingScope;
};

/**
 * One value that inherits: its summary row, and an editor whose control (`children`) is on
 * screen from the start.
 */
function InheritedRow<T>({
  row,
  id,
  label,
  hint,
  info,
  summary,
  inSentence,
  saveLabel = "Save",
  held,
  below,
  children,
}: {
  row: RowProps<T>;
  id: string;
  label: string;
  hint?: ReactNode;
  info: ReactNode;
  /** The value in force, in words. */
  summary: ReactNode;
  /** The value as a sentence says it, where that is not `summary`. */
  inSentence?: ReactNode;
  saveLabel?: string;
  /** What the control starts on: the value in force, inside the control's range. */
  held: T;
  /** Stands under the row, open or closed. */
  below?: ReactNode;
  children: (value: T, set: (value: T) => void) => ReactNode;
}) {
  const { own, source, scope, canChange, status, waitingFor, onSave } = row;
  const editor = useRowEditor<Draft<T>>(() => ({ pick: "held", value: held, scope: "agent" }), row.error);
  const { editing, form, setForm, close } = editor;
  const forAll = form.scope === "all";
  // Held at the value the agents share, "all" means that value, not our default under it.
  const next: T | null =
    form.pick === "default"
      ? null
      : form.pick === "own"
        ? form.value
        : (own ?? (forAll && source === "organization" ? form.value : null));
  const differs = next !== own;
  const save = scopeSave(form.scope, !differs, saveLabel);
  const changed = editing && save.changed;
  useRowChange(editor, changed);
  const defaultLabel = forAll && scope ? scope.inherit : row.inheritLabel;
  const following = form.pick === "held" && own === null && !(forAll && source === "organization");

  return (
    <EditableSetting
      name={label}
      hint={hint}
      info={info}
      value={summary}
      inSentence={inSentence}
      canChange={canChange}
      editing={editing}
      changed={changed}
      status={status}
      onOpen={editor.open}
      onClose={close}
      below={below}
    >
        <RowEditor
          label={save.label}
          changed={changed}
          status={status}
          waitingFor={waitingFor}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => onSave(next, close, form.scope)}
        >
          <div className={CALL_HANDLING_EDITOR}>
            {form.pick === "default" ? (
              <div className="flex flex-wrap items-center gap-x-2">
                <p className="text-body text-ink">{defaultLabel}</p>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, pick: "held", value: held }))}
                  className={TEXT_ACTION_SM}
                >
                  Choose it yourself
                </button>
              </div>
            ) : (
              <>
                {children(form.value, (value) => setForm((f) => ({ ...f, pick: "own", value })))}
                <DefaultLine
                  label={defaultLabel}
                  following={following}
                  onFollow={() =>
                    setForm((f) =>
                      own === null && (f.scope === "agent" || source === "platform")
                        ? { ...f, pick: "held", value: held }
                        : { ...f, pick: "default" },
                    )
                  }
                />
              </>
            )}
            <ScopeField
              id={id}
              offer={scope}
              scope={form.scope}
              changed={differs}
              onChange={(picked) => setForm((f) => ({ ...f, scope: picked }))}
            />
          </div>
        </RowEditor>
    </EditableSetting>
  );
}

export function PauseRow({
  minMs,
  maxMs,
  ...row
}: RowProps<number> & {
  minMs: number;
  maxMs: number;
}) {
  const id = `${row.idPrefix}-pause`;
  return (
    <InheritedRow
      row={row}
      id={id}
      label="Pause before the agent replies"
      hint={row.sourceHint ?? chosenBy(sourceLabel(row.source))}
      info={
        <p>
          Short: replies fast, but may cut in while someone reads out a number. Long: waits for
          them, but every reply comes later.
        </p>
      }
      summary={pauseLabel(row.effective)}
      inSentence={pauseInWords(row.effective)}
      saveLabel="Save pause"
      held={clamp(row.own ?? row.effective, minMs, maxMs)}
    >
      {(ms, set) => <PauseChoice id={id} ms={ms} minMs={minMs} maxMs={maxMs} onChange={set} />}
    </InheritedRow>
  );
}

/**
 * Three named pauses, and the slider only for a pause of one's own: both at once set one number
 * twice. A saved pause off the names opens on the slider.
 */
function PauseChoice({
  id,
  ms,
  minMs,
  maxMs,
  onChange,
}: {
  id: string;
  ms: number;
  minMs: number;
  maxMs: number;
  onChange: (ms: number) => void;
}) {
  const preset = PAUSE_PRESETS.find((p) => p.ms === ms);
  const [exact, setExact] = useState(preset === undefined);
  return (
    <div className="space-y-4">
      <div>
        <SegmentedControl
          label="Pause before the agent replies"
          options={PAUSE_PRESETS.map((p) => ({ value: String(p.ms), label: p.label }))}
          value={String(ms)}
          onValueChange={(value) => {
            setExact(false);
            onChange(Number(value));
          }}
        />
        <p className={FIELD_HINT}>{preset ? preset.hint : "A pause of your own."}</p>
      </div>
      {exact ? (
        <SliderField
          id={`${id}-ms`}
          label="Pause"
          value={ms}
          valueText={formatPause(ms)}
          min={minMs}
          max={maxMs}
          step={PAUSE_STEP_MS}
          scale={[formatPause(minMs), formatPause(maxMs)]}
          onChange={onChange}
        />
      ) : (
        <button type="button" onClick={() => setExact(true)} className={`${TEXT_ACTION_SM} -mx-2`}>
          Set it exactly
        </button>
      )}
    </div>
  );
}

/** The trade-off, in plain words, for the ⓘ. */
const HANG_UP_INFO =
  "On: it hangs up when it has finished. Off: the call stays connected, and charged by the " +
  "minute, until the caller hangs up.";

export function HangUpRow(row: RowProps<boolean>) {
  return (
    <InheritedRow
      row={row}
      id={`${row.idPrefix}-hang-up`}
      label="Hang up when the conversation ends"
      hint={row.sourceHint ?? chosenBy(sourceLabel(row.source))}
      info={<p>{HANG_UP_INFO}</p>}
      summary={row.effective ? "On" : "Off"}
      inSentence={row.effective ? "Hangs up" : "Stays on the line"}
      held={row.own ?? row.effective}
      below={
        row.effective ? undefined : (
          <p data-notice="neutral" className="flex items-center gap-1 pb-3 text-meta text-ink-muted">
            Calls stay on, and charged, until the caller hangs up.
            <InfoTip label="Calls left connected">
              <p>{HANG_UP_INFO}</p>
            </InfoTip>
          </p>
        )
      }
    >
      {(on, set) => (
        <ToggleSwitch
          label="Hang up when the agent has finished"
          hint={
            on
              ? "The agent puts the phone down when it has finished."
              : "The call stays on, and charged, until the caller hangs up."
          }
          checked={on}
          onChange={set}
        />
      )}
    </InheritedRow>
  );
}

/** The row's one plain line (D-871), with the silence it waits through (D-901) where it is known. */
export function openingWaitsLine(waitMs?: number): string {
  return `The agent speaks after their hello, or after ${waitMs === undefined ? "a short wait" : formatPause(waitMs)}.`;
}
const OPENING_SPEAKS_LINE = "The agent speaks as soon as the call connects.";

const OPENING_WAITS_INFO =
  "On: it lets them say hello first, then speaks, or after the wait below if they stay " +
  "quiet. Suits calls it makes. Off: it speaks as soon as the call connects. Suits calls " +
  "to your business.";

/**
 * Whether the agent's first words wait for the person's hello (D-871). The agent's own
 * setting with no organisation default, so unlike the rows above there is no "use the
 * default" choice: the editor is the switch alone.
 */
export function OpeningWaitsRow({
  on,
  waitMs,
  canChange,
  status,
  waitingFor,
  error,
  onSave,
}: {
  on: boolean;
  /** The silence it waits through before opening anyway, where the server knows it. */
  waitMs?: number;
  canChange: boolean;
  /** This row's save, from the caller's `useActionFeedback`. */
  status: FeedbackStatus;
  /** Another row's save is running on the same write: this row's save waits, saying why. */
  waitingFor?: ReactNode;
  error: Error | null;
  onSave: (next: boolean, done: () => void) => void;
}) {
  const sentence = useContext(SentenceSlot);
  const [editing, setEditing] = useState(false);
  if (sentence !== null)
    return (
      <EditableSetting
        name="Wait for them to say hello"
        info={
          <>
            <p>{OPENING_WAITS_INFO}</p>
            <p className="mt-2">{CALL_HANDLING_NEXT_CALL}</p>
          </>
        }
        value={on ? "their hello" : "as soon as the call connects"}
        canChange={canChange}
        editing={editing}
        changed={false}
        status={status}
        onOpen={() => setEditing(true)}
        onClose={() => setEditing(false)}
      >
        <ToggleSwitch
          label="Wait for their hello"
          hint={on ? openingWaitsLine(waitMs) : OPENING_SPEAKS_LINE}
          checked={on}
          status={status}
          disabled={waitingFor != null}
          onChange={(next) => onSave(next, () => undefined)}
        />
        {error && <ProblemNotice error={error} />}
      </EditableSetting>
    );
  return (
    <div>
      <SettingRow
        label="Wait for them to say hello"
        // The line describes the value in force, so an agent switched off never reads as
        // one that waits.
        hint={on ? openingWaitsLine(waitMs) : OPENING_SPEAKS_LINE}
        info={
          <>
            <p>{OPENING_WAITS_INFO}</p>
            <p className="mt-2">{CALL_HANDLING_NEXT_CALL}</p>
          </>
        }
        value={canChange ? undefined : on ? "On" : "Off"}
        control={
          canChange ? (
            <span title={typeof waitingFor === "string" ? waitingFor : undefined}>
              <ToggleSwitch
                label={(shown) => (
                  <>
                    <span aria-hidden>{shown ? "On" : "Off"}</span>
                    <span className="sr-only">Wait for them to say hello</span>
                  </>
                )}
                checked={on}
                status={status}
                disabled={waitingFor != null}
                onChange={(next) => onSave(next, () => undefined)}
              />
            </span>
          ) : undefined
        }
      />
      {error && <ProblemNotice error={error} />}
    </div>
  );
}

type ReaskPick = "after" | "never";

const REASK_INFO =
  "No answer to a question? After this wait it asks if they are still there. It does not ask " +
  "the question again. Longer, or never, suits callers busy on their phone.";

/**
 * How long after an unanswered question the caller is asked if they are there (D-907, D-1166): never, or a wait on whole
 * tenths of a second between the server's bounds. Inherits like the pause.
 */
export function ReaskRow({
  minMs,
  maxMs,
  stepMs,
  seedMs,
  ...row
}: RowProps<number> & {
  minMs: number;
  maxMs: number;
  stepMs: number;
  /** Where the slider starts when "never" is switched to a wait: WHYB Voice's default. */
  seedMs: number;
}) {
  const id = `${row.idPrefix}-reask`;
  const inForce = row.own ?? row.effective;
  // The wait a move from "Never" goes back to: the last one this row showed.
  const [wait, setWait] = useState(() => clamp(inForce === REASK_NEVER ? seedMs : inForce, minMs, maxMs));
  return (
    <InheritedRow
      row={row}
      id={id}
      label="Check after an unanswered question"
      hint={row.sourceHint ?? chosenBy(sourceLabel(row.source))}
      info={<p>{REASK_INFO}</p>}
      summary={reaskLabel(row.effective)}
      inSentence={reaskLabel(row.effective).toLowerCase()}
      held={inForce === REASK_NEVER ? REASK_NEVER : clamp(inForce, minMs, maxMs)}
    >
      {(ms, set) => {
        const pick: ReaskPick = ms === REASK_NEVER ? "never" : "after";
        return (
          <div className="space-y-4">
            <div>
              <SegmentedControl
                label="Check"
                options={[
                  { value: "after", label: "After a wait" },
                  { value: "never", label: "Never" },
                ]}
                value={pick}
                onValueChange={(value) => set(value === "never" ? REASK_NEVER : wait)}
              />
              {pick === "never" && (
                <p className={FIELD_HINT}>The agent waits for the answer without checking.</p>
              )}
            </div>
            {pick === "after" && (
              <SliderField
                id={`${id}-ms`}
                label="Wait before checking"
                value={ms}
                valueText={formatPause(ms)}
                min={minMs}
                max={maxMs}
                step={stepMs}
                scale={[formatPause(minMs), formatPause(maxMs)]}
                onChange={(next) => {
                  setWait(next);
                  set(next);
                }}
              />
            )}
          </div>
        );
      }}
    </InheritedRow>
  );
}

const OPENING_WAIT_INFO =
  "If nobody speaks, the agent opens after this. Short: opens sooner, but may talk over a slow " +
  "hello. Long: gives them time, but leaves a silence first.";

/**
 * How long a waiting opening waits through silence (D-901), shown under "Wait for them to say
 * hello" while that is on and the platform offers the setting. Inherits like the pause: the
 * agent's own, the value the agents share, or WHYB Voice's.
 */
export function OpeningWaitRow({
  effective,
  ...props
}: Omit<RowProps<number>, "effective"> & {
  effective: number | undefined;
  minMs: number;
  maxMs: number;
  stepMs: number;
}) {
  if (effective === undefined) return null;
  return (
    <DurationRow {...props} effective={effective} idSuffix="opening-wait" label="How long to wait for hello" info={OPENING_WAIT_INFO} />
  );
}

const FILLER_DELAY_INFO =
  "How long an answer may take before the agent says one of its lines. Short: the caller hears a " +
  "line sooner while the agent looks something up. Long: fewer lines before ordinary answers.";

/**
 * How long a slow reply waits before the agent says a filler line (D-1064). Inherits like the
 * pause: the agent's own, the value the agents share, or WHYB Voice's.
 */
export function FillerDelayRow(props: RowProps<number> & { minMs: number; maxMs: number }) {
  return (
    <DurationRow
      {...props}
      stepMs={FILLER_DELAY_STEP_MS}
      idSuffix="filler-delay"
      label="How long it stays quiet while it looks something up"
      info={FILLER_DELAY_INFO}
    />
  );
}

/** A tenth of a second: finer than anyone hears on a call, and the console's own step. */
const FILLER_DELAY_STEP_MS = 100;

/** One duration in milliseconds that inherits, on a slider between the server's bounds. */
function DurationRow({
  minMs,
  maxMs,
  stepMs,
  idSuffix,
  label,
  info,
  ...row
}: RowProps<number> & {
  minMs: number;
  maxMs: number;
  stepMs: number;
  idSuffix: string;
  label: string;
  info: string;
}) {
  const id = `${row.idPrefix}-${idSuffix}`;
  return (
    <InheritedRow
      row={row}
      id={id}
      label={label}
      hint={row.sourceHint ?? chosenBy(sourceLabel(row.source))}
      info={<p>{info}</p>}
      summary={formatPause(row.effective)}
      saveLabel="Save wait"
      held={clamp(row.own ?? row.effective, minMs, maxMs)}
    >
      {(ms, set) => (
        <SliderField
          id={`${id}-ms`}
          label="Wait"
          value={ms}
          valueText={formatPause(ms)}
          min={minMs}
          max={maxMs}
          step={stepMs}
          scale={[formatPause(minMs), formatPause(maxMs)]}
          onChange={set}
        />
      )}
    </InheritedRow>
  );
}
