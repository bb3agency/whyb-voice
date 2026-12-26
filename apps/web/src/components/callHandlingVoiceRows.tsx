"use client";

/**
 * THE CLIENT'S VOICE SETTINGS (F3, F9): what the agent does when the caller goes quiet, the
 * lines it says while it looks something up, and a background sound. Three rows shared by an
 * agent's Settings and the operator's console (an agent, and a client's defaults), beside the
 * pause and hang-up rows (`callHandlingRows`), in the same pattern: a `SettingRow` summary of
 * the value in force and where it comes from, "Change" opening a compact editor and the save
 * bar, and on an agent's Settings the "Just this agent" / "All my agents" choice.
 *
 * "Use the default" is a checkbox and saves `null`, so the value follows the level above. The
 * standard question and the standard lines are a choice of their own (saved as "" and []),
 * distinct from the default, because an organisation default may be the client's own words.
 * The server checks every range; the limits here come from its `bounds`, and each bounded
 * number is a slider between them, so a value the server would refuse cannot be entered.
 */

import { useState, type ReactNode } from "react";

import {
  CALL_HANDLING_EDITOR,
  DefaultLine,
  EditableSetting,
  RowAction,
  RowEditor,
  chosenBy,
  ScopeField,
  SliderField,
  useRowChange,
  useRowEditor,
  type ScopeOffer,
} from "@/components/callHandlingRows";
import { type FeedbackStatus } from "@/components/arc/feedback";
import { SettingRow } from "@/components/console/settingRow";
import { FieldMessage } from "@/components/formValidation";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { Disclosure, FIELD, FIELD_HINT, FIELD_LABEL } from "@/components/ui";
import {
  AMBIENCE_LABELS,
  ambienceSummary,
  callsFollow,
  fillerSummary,
  formatSeconds,
  silenceSummary,
  timesLabel,
  inheritedVoice,
  platformVoice,
  rowSource,
  type AgentCallHandling,
  type AgentCallHandlingIn,
  type Ambience,
  type CallHandlingBounds,
  type CallHandlingScope,
  type InheritedVoice,
} from "@/lib/api/callHandling";

interface Common {
  idPrefix: string;
  /** "Set for this agent", "Your organisation default", "WHYB Voice default", or mixed; on an
   * account default, also the agents that do not follow it. */
  hint: ReactNode;
  bounds: CallHandlingBounds;
  /** What "use the default" resolves to, and whose default it is. */
  inherited: InheritedVoice;
  canChange: boolean;
  /** This row's save, from the caller's `useActionFeedback`. */
  status: FeedbackStatus;
  error: Error | null;
  /** Another row's save on the same write is running: this one waits, saying so. */
  waitingFor?: ReactNode;
  /** On an agent's Settings, for a reader who may change every agent: "All my agents". */
  scope?: ScopeOffer<InheritedVoice>;
}

/** What "use the default" means for the scope picked: for every agent, WHYB Voice's. */
function inheritedFor(
  scope: CallHandlingScope,
  offer: ScopeOffer<InheritedVoice> | undefined,
  agent: InheritedVoice,
): InheritedVoice {
  return scope === "all" && offer ? offer.inherit : agent;
}

const ALL_AGENTS_SAVE = "Save for all agents";

/**
 * What a save sends for one setting: `null` while it follows the level above, except that
 * "All my agents" sends the value they share, so nothing on the screen moves under the choice.
 */
function sent<T>(following: boolean, value: T, forAll: boolean, shared: boolean, inherited: T): T | null {
  return following && !(forAll && shared && value === inherited) ? null : value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// --- if the caller goes quiet ------------------------------------------------------------

export interface SilenceValues {
  nudge_after_seconds: number | null;
  nudge_count: number | null;
  nudge_phrase: string | null;
  end_after_silence_seconds: number | null;
}

type AskPick = "after" | "never";
/** A part of a longer form, folded under what it is set to; the one thing asked, it stands open. */
function Folded({ folds, title, children }: { folds: boolean; title: string; children: ReactNode }) {
  if (!folds) return children;
  return (
    <Disclosure variant="inline" headingLevel={4} title={title}>
      {children}
    </Disclosure>
  );
}

/** The four things the quiet-caller form sets. */
type SilencePart = "when" | "count" | "words" | "hangUp";
const SILENCE_PARTS: Record<SilencePart, string> = {
  when: "If the caller goes quiet",
  count: "How many times it asks",
  words: "What it asks",
  hangUp: "Silence before it hangs up",
};
type PhrasePick = "standard" | "own";

const SILENCE_INFO =
  "If the caller goes quiet, it asks if they are still there. If the silence goes on, it " +
  "hangs up, so an empty call is not charged.";

/**
 * The waits are whole seconds, step 1: the WHYB Voice default of 8 s is on no coarser grid that
 * starts at the 5 s minimum, and every whole second the server accepts stays reachable (arrow
 * keys move one at a time). The count is a slider too, so the form has one kind of number.
 *
 * When to ask is what the row is opened for; its words and the hang-up are folded, each saying
 * what it is set to.
 */
export function SilenceRow({
  idPrefix,
  hint,
  bounds,
  inherited: agentInherited,
  canChange,
  status,
  error,
  waitingFor,
  scope,
  own,
  effective,
  says,
  onSave,
}: Common & {
  own: SilenceValues;
  effective: { nudge_after_seconds: number; nudge_count: number; nudge_phrase: string; end_after_silence_seconds: number };
  /** In a sentence, the half it says: what it asks, or how long a silence it hangs up on. */
  says?: "asking" | "hangUp";
  onSave: (next: SilenceValues, done: () => void, scope: CallHandlingScope) => void;
}) {
  const initial = () => {
    const after = own.nudge_after_seconds ?? agentInherited.nudge_after_seconds;
    const afterSeed = after > 0 ? after : effective.nudge_after_seconds || bounds.platform_nudge_after_seconds;
    const words = own.nudge_phrase ?? agentInherited.nudge_phrase;
    return {
      askDefault: own.nudge_after_seconds === null,
      ask: (after === 0 ? "never" : "after") as AskPick,
      after: clamp(afterSeed, bounds.nudge_after_min_s, bounds.nudge_after_max_s),
      // `null` until the owner picks a number, so an untouched count keeps following.
      count: own.nudge_count,
      phraseDefault: own.nudge_phrase === null,
      phrase: (words === "" ? "standard" : "own") as PhrasePick,
      words,
      hangUpDefault: own.end_after_silence_seconds === null,
      hangUp: clamp(
        own.end_after_silence_seconds ?? agentInherited.end_after_silence_seconds,
        bounds.end_after_silence_min_s,
        bounds.end_after_silence_max_s,
      ),
      scope: "agent" as CallHandlingScope,
    };
  };
  const editor = useRowEditor(initial, error);
  const { editing, form, setForm, close } = editor;
  const set = (patch: Partial<ReturnType<typeof initial>>) => setForm((f) => ({ ...f, ...patch }));

  const forAll = form.scope === "all";
  const from = agentInherited.from;
  const shared = (key: keyof SilenceValues) => from[key] !== platformVoice(bounds).from[key];
  const inherited = inheritedFor(form.scope, scope, agentInherited);
  const words = form.words.trim();
  const wordsValid = words.length > 0 && words.length <= bounds.nudge_phrase_max_chars;
  const ownWords = form.phrase === "own";
  const valid = !ownWords || form.phraseDefault || wordsValid;
  const askSeconds = form.ask === "never" ? 0 : form.after;
  const askWords = form.phrase === "standard" ? "" : words;
  const next: SilenceValues = {
    nudge_after_seconds: sent(form.askDefault, askSeconds, forAll, shared("nudge_after_seconds"), agentInherited.nudge_after_seconds),
    nudge_count:
      form.count ?? (forAll && shared("nudge_count") ? agentInherited.nudge_count : null),
    nudge_phrase: sent(form.phraseDefault, askWords, forAll, shared("nudge_phrase"), agentInherited.nudge_phrase),
    end_after_silence_seconds: sent(
      form.hangUpDefault,
      form.hangUp,
      forAll,
      shared("end_after_silence_seconds"),
      agentInherited.end_after_silence_seconds,
    ),
  };
  const differs =
    next.nudge_after_seconds !== own.nudge_after_seconds ||
    next.nudge_count !== own.nudge_count ||
    next.nudge_phrase !== own.nudge_phrase ||
    next.end_after_silence_seconds !== own.end_after_silence_seconds;
  const changed = editing && (forAll || differs);
  useRowChange(editor, changed);
  const id = `${idPrefix}-silence`;
  const inheritedAsk =
    inherited.nudge_after_seconds === 0 ? "never asks" : `asks after ${formatSeconds(inherited.nudge_after_seconds)}`;
  const count = next.nudge_count ?? inherited.nudge_count;
  // Where calls ask once per silence, "how many times" is neither asked for nor claimed.
  const keepsAsking = callsFollow(bounds, "keeps_asking");
  // In a sentence each value opens only what it is set with; as a row, the form is whole.
  const [part, setPart] = useState<SilencePart | null>(null);
  const shows = (which: SilencePart) => says === undefined || part === which;

  const silenceForm = (
        <RowEditor
          label={forAll ? ALL_AGENTS_SAVE : "Save"}
          changed={changed}
          disabled={!valid}
          status={status}
          waitingFor={waitingFor}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => onSave(next, close, form.scope)}
        >
          <div className={CALL_HANDLING_EDITOR}>
            {shows("when") && <div>
              <SegmentedControl
                label="Ask whether they are still there"
                options={[
                  { value: "after", label: "After a set time" },
                  { value: "never", label: "Never ask" },
                ]}
                value={form.ask}
                onValueChange={(value) => set({ askDefault: false, ask: value as AskPick })}
              />
              <p className={FIELD_HINT}>
                {form.ask === "never"
                  ? "The agent waits without asking."
                  : "The agent asks whether they are still there."}
              </p>
            </div>}
            {form.ask === "after" && shows("when") && (
              <SliderField
                id={`${id}-after`}
                label="Quiet before asking"
                value={form.after}
                valueText={formatSeconds(form.after)}
                min={bounds.nudge_after_min_s}
                max={bounds.nudge_after_max_s}
                step={1}
                scale={[formatSeconds(bounds.nudge_after_min_s), formatSeconds(bounds.nudge_after_max_s)]}
                onChange={(after) => set({ askDefault: false, after })}
              />
            )}
            {form.ask === "after" && keepsAsking && shows("count") && (
              <SliderField
                id={`${id}-count`}
                label="How many times"
                value={count}
                valueText={timesLabel(count)}
                min={bounds.nudge_count_min}
                max={bounds.nudge_count_max}
                step={1}
                scale={[timesLabel(bounds.nudge_count_min), timesLabel(bounds.nudge_count_max)]}
                onChange={(picked) => set({ count: picked })}
              />
            )}
            {shows("when") && <DefaultLine
              label={`${inherited.from.nudge_after_seconds}: ${inheritedAsk}`}
              following={next.nudge_after_seconds === null}
              onFollow={() =>
                set({
                  askDefault: true,
                  ask: inherited.nudge_after_seconds === 0 ? "never" : "after",
                  after: clamp(
                    inherited.nudge_after_seconds || form.after,
                    bounds.nudge_after_min_s,
                    bounds.nudge_after_max_s,
                  ),
                })
              }
            />}
            {form.ask === "after" && shows("words") && (
              <Folded
                folds={says === undefined}
                title={`What it asks: ${ownWords ? "your own words" : "the standard question"}`}
              >
                <div className="space-y-4">
                  <div>
                    <SegmentedControl
                      label="What the agent asks"
                      options={[
                        { value: "standard", label: "Standard question" },
                        { value: "own", label: "Our own words" },
                      ]}
                      value={form.phrase}
                      onValueChange={(value) => set({ phraseDefault: false, phrase: value as PhrasePick })}
                    />
                    {form.phrase === "standard" && (
                      <p className={FIELD_HINT}>Asked in the caller&apos;s language.</p>
                    )}
                  </div>
                  {ownWords && (
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`${id}-words`} className={FIELD_LABEL}>
                        The question
                      </label>
                      <input
                        id={`${id}-words`}
                        type="text"
                        maxLength={bounds.nudge_phrase_max_chars}
                        value={form.words}
                        onChange={(event) => set({ phraseDefault: false, words: event.target.value })}
                        placeholder="Hello, are you still there?"
                        className={FIELD}
                        aria-invalid={valid ? undefined : true}
                        aria-describedby={`${id}-words-count`}
                      />
                      <span id={`${id}-words-count`} className="text-meta text-ink-muted tabular-nums">
                        {`${words.length} of ${bounds.nudge_phrase_max_chars} characters`}
                      </span>
                    </div>
                  )}
                  <DefaultLine
                    label={`${inherited.from.nudge_phrase}: ${inherited.nudge_phrase === "" ? "the standard question" : "your own words"}`}
                    following={next.nudge_phrase === null}
                    onFollow={() =>
                      set({
                        phraseDefault: true,
                        phrase: inherited.nudge_phrase === "" ? "standard" : "own",
                        words: inherited.nudge_phrase,
                      })
                    }
                  />
                </div>
              </Folded>
            )}
            {shows("hangUp") && <Folded
              folds={says === undefined}
              title={`Hangs up after ${formatSeconds(form.hangUp)} of silence`}
            >
              <div className="space-y-4">
                <SliderField
                  id={`${id}-hang-up`}
                  label="Silence before hanging up"
                  value={form.hangUp}
                  valueText={formatSeconds(form.hangUp)}
                  min={bounds.end_after_silence_min_s}
                  max={bounds.end_after_silence_max_s}
                  step={1}
                  scale={[
                    formatSeconds(bounds.end_after_silence_min_s),
                    formatSeconds(bounds.end_after_silence_max_s),
                  ]}
                  onChange={(hangUp) => set({ hangUpDefault: false, hangUp })}
                />
                <DefaultLine
                  label={`${inherited.from.end_after_silence_seconds}: hangs up after ${formatSeconds(inherited.end_after_silence_seconds)}`}
                  following={next.end_after_silence_seconds === null}
                  onFollow={() =>
                    set({
                      hangUpDefault: true,
                      hangUp: clamp(
                        inherited.end_after_silence_seconds,
                        bounds.end_after_silence_min_s,
                        bounds.end_after_silence_max_s,
                      ),
                    })
                  }
                />
              </div>
            </Folded>}
            <ScopeField
              id={id}
              offer={scope}
              scope={form.scope}
              changed={differs}
              onChange={(picked) => set({ scope: picked })}
            />
          </div>
        </RowEditor>
  );
  if (says !== undefined) {
    const chip = (which: SilencePart, words: ReactNode) => (
      <EditableSetting
        name={SILENCE_PARTS[which]}
        hint={chosenBy(hint)}
        info={<p>{SILENCE_INFO}</p>}
        value={words}
        canChange={canChange}
        editing={editing && part === which}
        changed={changed}
        status={part === which ? status : "idle"}
        onOpen={() => {
          // Never over a change in another value of this sentence.
          if (changed) return;
          setPart(which);
          editor.open();
        }}
        onClose={close}
      >
        {silenceForm}
      </EditableSetting>
    );
    if (says === "hangUp") return chip("hangUp", formatSeconds(effective.end_after_silence_seconds));
    if (effective.nudge_after_seconds === 0) return <>Waits, and {chip("when", "never asks")} if they are still there</>;
    return (
      <>
        Asks {chip("words", effective.nudge_phrase === "" ? "if they are still there" : "in your words")}{" "}
        {keepsAsking ? <>{chip("count", timesLabel(effective.nudge_count))} </> : null}
        after {chip("when", formatSeconds(effective.nudge_after_seconds))}
      </>
    );
  }

  return (
    <div>
      <SettingRow
        label="If the caller goes quiet"
        hint={chosenBy(hint)}
        info={<p>{SILENCE_INFO}</p>}
        // One line for each half, so Change keeps its place at the right.
        value={silenceSummary(
          effective.nudge_after_seconds,
          keepsAsking ? effective.nudge_count : 1,
          effective.end_after_silence_seconds,
        )
          .split(" · ")
          .map((half) => (
            <span key={half} className="block first-letter:uppercase">
              {half}
            </span>
          ))}
        action={
          <RowAction name="If the caller goes quiet" canChange={canChange} editing={editing} changed={changed} status={status} onOpen={editor.open} onClose={close} />
        }
      />
      {effective.nudge_phrase !== "" && (
        <p className="pb-3 text-meta text-ink-muted">Asks in your own words.</p>
      )}
      {editing && silenceForm}
    </div>
  );
}

// --- lines said while the agent looks something up ------------------------------------------

type LinesPick = "standard" | "own";

export function FillerLinesRow({
  idPrefix,
  hint,
  bounds,
  inherited: agentInherited,
  canChange,
  status,
  error,
  waitingFor,
  scope,
  own,
  effective,
  onSave,
}: Common & {
  own: string[] | null;
  effective: string[];
  onSave: (next: string[] | null, done: () => void, scope: CallHandlingScope) => void;
}) {
  const draftOf = (lines: readonly string[]) => ({
    pick: (lines.length === 0 ? "standard" : "own") as LinesPick,
    text: lines.join("\n"),
  });
  const editor = useRowEditor(
    () => ({
      useDefault: own === null,
      ...draftOf(own ?? agentInherited.filler_lines),
      scope: "agent" as CallHandlingScope,
    }),
    error,
  );
  const { editing, form, setForm, close } = editor;
  const lines = form.text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const ownLines = form.pick === "own";
  const tooMany = lines.length > bounds.filler_lines_max;
  const tooLong = lines.find((line) => line.length > bounds.filler_line_max_chars);
  const linesValid = lines.length > 0 && !tooMany && tooLong === undefined;
  const valid = !ownLines || form.useDefault || linesValid;
  const forAll = form.scope === "all";
  const picked = ownLines ? lines : [];
  const keepsShared =
    forAll &&
    agentInherited.from.filler_lines !== platformVoice(bounds).from.filler_lines &&
    JSON.stringify(picked) === JSON.stringify(agentInherited.filler_lines);
  const next: string[] | null = form.useDefault && !keepsShared ? null : picked;
  const differs = JSON.stringify(next) !== JSON.stringify(own);
  const changed = editing && (forAll || differs);
  useRowChange(editor, changed);
  const inherited = inheritedFor(form.scope, scope, agentInherited);
  const id = `${idPrefix}-filler`;
  const inheritedSummary = fillerSummary(inherited.filler_lines);

  return (
      <EditableSetting
        name="Lines the agent says while it looks something up"
        hint={chosenBy(hint)}
        info={
          <p>
            Short lines it says while it checks something, so the caller is not left in
            silence. Use ours, in the caller&apos;s language, or write your own.
          </p>
        }
        value={fillerSummary(effective)}
        inSentence={effective.length === 0 ? "a standard line" : "a line of your own"}
        canChange={canChange}
        editing={editing}
        changed={changed}
        status={status}
        onOpen={editor.open}
        onClose={close}
      >
        <RowEditor
          label={forAll ? ALL_AGENTS_SAVE : "Save lines"}
          changed={changed}
          disabled={!valid}
          status={status}
          waitingFor={waitingFor}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => onSave(next, close, form.scope)}
        >
          <div className={CALL_HANDLING_EDITOR}>
            <div>
              <SegmentedControl
                label="Lines the agent says while it looks something up"
                options={[
                  { value: "standard", label: "Standard lines" },
                  { value: "own", label: "Our own lines" },
                ]}
                value={form.pick}
                onValueChange={(value) => setForm((f) => ({ ...f, useDefault: false, pick: value as LinesPick }))}
              />
              {!ownLines && <p className={FIELD_HINT}>Short lines in the caller&apos;s language.</p>}
            </div>
            {ownLines && (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${id}-lines`} className={FIELD_LABEL}>
                  {`One line per row: up to ${bounds.filler_lines_max} lines of ${bounds.filler_line_max_chars} characters`}
                </label>
                <textarea
                  id={`${id}-lines`}
                  rows={Math.min(Math.max(lines.length + 1, 3), bounds.filler_lines_max)}
                  value={form.text}
                  onChange={(event) => setForm((f) => ({ ...f, useDefault: false, text: event.target.value }))}
                  placeholder={"One moment please.\nLet me check that for you."}
                  className={FIELD}
                  aria-invalid={valid ? undefined : true}
                  aria-describedby={`${id}-lines-help`}
                />
                <span id={`${id}-lines-help`} className="text-meta text-ink-muted tabular-nums">
                  {`${lines.length} of ${bounds.filler_lines_max} lines`}
                </span>
                {tooMany && (
                  <FieldMessage id={`${id}-lines-many`}>
                    {`Keep ${bounds.filler_lines_max} lines or fewer.`}
                  </FieldMessage>
                )}
                {tooLong !== undefined && (
                  <FieldMessage id={`${id}-lines-long`}>
                    {`Each line can be up to ${bounds.filler_line_max_chars} characters.`}
                  </FieldMessage>
                )}
              </div>
            )}
            <DefaultLine
              label={`${inherited.from.filler_lines}: ${inheritedSummary.charAt(0).toLowerCase()}${inheritedSummary.slice(1)}`}
              following={next === null}
              onFollow={() => setForm((f) => ({ ...f, useDefault: true, ...draftOf(inherited.filler_lines) }))}
            />
            <ScopeField
              id={id}
              offer={scope}
              scope={form.scope}
              changed={differs}
              onChange={(chosen) => setForm((f) => ({ ...f, scope: chosen }))}
            />
          </div>
        </RowEditor>
      </EditableSetting>
  );
}

// --- background sound --------------------------------------------------------------------

export interface SoundValues {
  ambience: Ambience | null;
  ambience_volume_pct: number | null;
}

/** Quietest first, so the control reads as a scale. */
const SOUND_ORDER: readonly Ambience[] = ["off", "office-quiet", "office"];

/** There is no recording of the sound to play here: it is mixed in on the call itself. */
export const SOUND_SAMPLE_NOTE =
  "Added on the call itself. Ring your own number to hear it.";

const SOUND_HINTS: Record<Ambience, string> = {
  off: "Silence behind the voice. Quiet between replies.",
  "office-quiet": "A soft office sound, so the line is never dead.",
  office: "A fuller office sound behind the voice.",
};

export function BackgroundSoundRow({
  idPrefix,
  hint,
  bounds,
  inherited: agentInherited,
  canChange,
  status,
  error,
  waitingFor,
  scope,
  own,
  effective,
  onSave,
}: Common & {
  own: SoundValues;
  effective: { ambience: Ambience; ambience_volume_pct: number };
  onSave: (next: SoundValues, done: () => void, scope: CallHandlingScope) => void;
}) {
  const volumeOf = (pct: number) => clamp(pct, bounds.ambience_volume_min_pct, bounds.ambience_volume_max_pct);
  const editor = useRowEditor(
    () => ({
      useDefault: own.ambience === null,
      sound: own.ambience ?? agentInherited.ambience,
      volume: volumeOf(own.ambience_volume_pct ?? effective.ambience_volume_pct),
      scope: "agent" as CallHandlingScope,
    }),
    error,
  );
  const { editing, form, setForm, close } = editor;
  const forAll = form.scope === "all";
  const audible = form.sound !== "off";
  const keepsShared =
    forAll &&
    agentInherited.from.ambience !== platformVoice(bounds).from.ambience &&
    form.sound === agentInherited.ambience;
  const next: SoundValues =
    form.useDefault && !keepsShared
      ? { ambience: null, ambience_volume_pct: null }
      : { ambience: form.sound, ambience_volume_pct: audible ? form.volume : own.ambience_volume_pct };
  // Opened and untouched: a volume of its own under a sound it follows is not a change.
  const untouched = form.useDefault && own.ambience === null;
  const differs =
    !untouched && (next.ambience !== own.ambience || next.ambience_volume_pct !== own.ambience_volume_pct);
  const changed = editing && (forAll || differs);
  useRowChange(editor, changed);
  const inherited = inheritedFor(form.scope, scope, agentInherited);
  const id = `${idPrefix}-sound`;

  return (
    <div>
      <SettingRow
        label="Background sound"
        hint={chosenBy(hint)}
        info={
          <>
            <p>
              A quiet office sound behind the agent&apos;s voice, so the call sounds like it
              comes from a busy front desk. Off by default.
            </p>
            <p className="mt-2">{SOUND_SAMPLE_NOTE}</p>
          </>
        }
        value={ambienceSummary(effective.ambience, effective.ambience_volume_pct)}
        action={
          <RowAction name="Background sound" canChange={canChange} editing={editing} changed={changed} status={status} onOpen={editor.open} onClose={close} />
        }
      />
      {editing && (
        <RowEditor
          label={forAll ? ALL_AGENTS_SAVE : "Save sound"}
          changed={changed}
          status={status}
          waitingFor={waitingFor}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => onSave(next, close, form.scope)}
        >
          <div className={CALL_HANDLING_EDITOR}>
            <div>
              <SegmentedControl
                label="Background sound"
                options={SOUND_ORDER.filter((a) => bounds.ambiences.includes(a)).map((a) => ({
                  value: a,
                  label: AMBIENCE_LABELS[a],
                }))}
                value={form.sound}
                onValueChange={(value) => setForm((f) => ({ ...f, useDefault: false, sound: value as Ambience }))}
              />
              <p className={FIELD_HINT}>{SOUND_HINTS[form.sound]}</p>
            </div>
            {audible && (
              <SliderField
                id={`${id}-volume`}
                label="Volume"
                value={form.volume}
                valueText={`${form.volume}%`}
                min={bounds.ambience_volume_min_pct}
                max={bounds.ambience_volume_max_pct}
                step={1}
                scale={["Faint", "As loud as the voice"]}
                onChange={(volume) => setForm((f) => ({ ...f, useDefault: false, volume }))}
              />
            )}
            <DefaultLine
              label={`${inherited.from.ambience}: ${ambienceSummary(inherited.ambience, inherited.ambience_volume_pct)}`}
              following={next.ambience === null}
              onFollow={() =>
                setForm((f) => ({
                  ...f,
                  useDefault: true,
                  sound: inherited.ambience,
                  volume: volumeOf(inherited.ambience_volume_pct),
                }))
              }
            />
            <ScopeField
              id={id}
              offer={scope}
              scope={form.scope}
              changed={differs}
              onChange={(picked) => setForm((f) => ({ ...f, scope: picked }))}
            />
          </div>
        </RowEditor>
      )}
    </div>
  );
}

// --- one agent's three rows ------------------------------------------------------------------

export type VoiceRow = "silence" | "filler" | "sound";

/** The three rows for one agent, from its call handling read; used by the client's agent
 * Settings and the operator's console, each with its own save. `rows` picks which: the
 * client's agent screen shows the background sound in its Voice section (W10.4) and the
 * other two under call handling. */
export function AgentVoiceRows({
  idPrefix,
  data,
  canChange,
  onSave,
  error,
  status,
  others,
  waitingFor,
  rows = ["silence", "filler", "sound"],
  says,
}: {
  /** The half of the quiet-caller settings one sentence says (`SilenceRow`). */
  says?: "asking" | "hangUp";
  /** Which of the three rows to draw, in their fixed order. */
  rows?: readonly VoiceRow[];
  idPrefix: string;
  data: AgentCallHandling;
  canChange: boolean;
  onSave: (payload: AgentCallHandlingIn, done: () => void, scope: CallHandlingScope) => void;
  /** Why a row's save waits: the caller's one write is busy with another row's. */
  waitingFor?: (row: VoiceRow) => ReactNode;
  /** The last save's refusal, shown on the row that saved. */
  error: Error | null;
  /** The caller's `useActionFeedback` status, shown on the row that saved. */
  status: FeedbackStatus;
  /** Per row, the other agents with their own value; given only when "All my agents" is on
   * offer to this reader. */
  others?: Record<VoiceRow, number>;
}) {
  const [row, setRow] = useState<VoiceRow | null>(null);
  const inherited = inheritedVoice(data);
  const whyb = platformVoice(data.bounds);
  const offer = (which: VoiceRow): ScopeOffer<InheritedVoice> | undefined =>
    others ? { others: others[which], inherit: whyb } : undefined;
  const send = (
    which: VoiceRow,
    payload: AgentCallHandlingIn,
    done: () => void,
    scope: CallHandlingScope,
  ) => {
    setRow(which);
    onSave(payload, done, scope);
  };
  const rowStatus = (which: VoiceRow): FeedbackStatus => (row === which ? status : "idle");
  const failed = (which: VoiceRow) => (row === which ? error : null);
  const drawn = rows.filter((which) => {
    if (which === "filler") return callsFollow(data.bounds, "filler_lines");
    return which !== "sound" || callsFollow(data.bounds, "background_sound");
  });
  return (
    <>
      {drawn.includes("silence") && <SilenceRow
        says={says}
        idPrefix={idPrefix}
        hint={rowSource([
          data.nudge_after_seconds_source,
          data.nudge_count_source,
          data.nudge_phrase_source,
          data.end_after_silence_seconds_source,
        ])}
        bounds={data.bounds}
        inherited={inherited}
        canChange={canChange}
        status={rowStatus("silence")}
        error={failed("silence")}
        waitingFor={waitingFor?.("silence")}
        own={{
          nudge_after_seconds: data.nudge_after_seconds,
          nudge_count: data.nudge_count,
          nudge_phrase: data.nudge_phrase,
          end_after_silence_seconds: data.end_after_silence_seconds,
        }}
        effective={{
          nudge_after_seconds: data.nudge_after_seconds_effective,
          nudge_count: data.nudge_count_effective,
          nudge_phrase: data.nudge_phrase_effective,
          end_after_silence_seconds: data.end_after_silence_seconds_effective,
        }}
        scope={offer("silence")}
        onSave={(next, done, scope) => send("silence", next, done, scope)}
      />}
      {drawn.includes("filler") && <FillerLinesRow
        idPrefix={idPrefix}
        hint={rowSource([data.filler_lines_source])}
        bounds={data.bounds}
        inherited={inherited}
        canChange={canChange}
        status={rowStatus("filler")}
        error={failed("filler")}
        waitingFor={waitingFor?.("filler")}
        own={data.filler_lines}
        effective={data.filler_lines_effective}
        scope={offer("filler")}
        onSave={(next, done, scope) => send("filler", { filler_lines: next }, done, scope)}
      />}
      {drawn.includes("sound") && <BackgroundSoundRow
        idPrefix={idPrefix}
        hint={rowSource([data.ambience_source, data.ambience_volume_pct_source])}
        bounds={data.bounds}
        inherited={inherited}
        canChange={canChange}
        status={rowStatus("sound")}
        error={failed("sound")}
        waitingFor={waitingFor?.("sound")}
        own={{ ambience: data.ambience, ambience_volume_pct: data.ambience_volume_pct }}
        effective={{
          ambience: data.ambience_effective,
          ambience_volume_pct: data.ambience_volume_pct_effective,
        }}
        scope={offer("sound")}
        onSave={(next, done, scope) => send("sound", next, done, scope)}
      />}
    </>
  );
}
