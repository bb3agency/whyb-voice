"use client";

import { useEffect, useRef, useState } from "react";
import { Bell, Mail, MessageCircle, Monitor, Moon, Smartphone, type LucideIcon } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { CALL_HANDLING_EDITOR, EditableSetting, RowEditor, useRowChange, useRowEditor } from "@/components/callHandlingRows";
import { SentenceRow } from "@/components/callSentence";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { SaveBar } from "@/components/console/saveBar";
import { INLINE_LINK } from "@/components/contactUs";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { FIELD, FIELD_LABEL, ProblemNotice, Skeleton, ToggleSwitch } from "@/components/ui";
import {
  offCells,
  useAlertPreferences,
  useSaveAlertPreferences,
  useSendAlertSample,
  type AlertKindRow,
  type AlertPreferences,
  type SampleChannel,
} from "@/lib/api/alertPreferences";
import { useClientSession } from "@/lib/api/session";
import { hourWords } from "@/lib/clock";
import { useOwnWords } from "@/lib/api/ownWords";
import { capitalised, leadWords } from "@/lib/ownWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { withSaved } from "@/lib/withSaved";
import { sayGiven } from "@/lib/words/say";

/**
 * ALERTS YOU CAN SHAPE (D-1048, D-1229): one row per thing that happens, one round button per place
 * it arrives. The server says which places exist, which are always on and who may change the account
 * ones (email, WhatsApp, quiet hours, the daily limit: the owner's); this screen draws them and
 * sends back the places left off. Bell, computer and phone are each person's own.
 *
 * Quiet hours and the daily limit are sentences in the card under it. All three save through one
 * write, whose body is the whole setting: each sends what is saved with its own change in it.
 */

const CHANNELS: readonly { key: string; label: string; icon: LucideIcon }[] = [
  { key: "bell", label: "Bell", icon: Bell },
  { key: "computer", label: "Computer", icon: Monitor },
  { key: "phone", label: "Phone", icon: Smartphone },
  { key: "email", label: "Email", icon: Mail },
  { key: "whatsapp", label: "WhatsApp", icon: MessageCircle },
];
const ACCOUNT_CHANNELS = new Set<string>(["email", "whatsapp"]);
const CAPS = [5, 8, 12, 20, 30, 50, 100];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

type Change = Partial<Pick<AlertPreferences, "quiet_enabled" | "quiet_start_hour" | "quiet_end_hour" | "daily_cap">> & { off?: string[] };
type Part = "places" | "quiet" | "limit";

export type AlertSettings = ReturnType<typeof useAlertSettings>;

/** This person's alerts and their one save, which says on which part of the page it was pressed. */
export function useAlertSettings() {
  const session = useClientSession();
  // One person's own choices: an operator viewing the account has none here.
  const read = useAlertPreferences(session, !session.impersonateOrg);
  const save = useSaveAlertPreferences(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [pressed, setPressed] = useState<Part>("places");
  const saved = read.data;
  return {
    read,
    reset: save.reset,
    statusOf: (part: Part): FeedbackStatus => (pressed === part ? feedback.status : "idle"),
    errorOf: (part: Part): Error | null => (pressed === part ? save.error : null),
    /** Another part's save is on its way: this one waits, or it would send that part as it was. */
    waitingFor: (part: Part) => (save.isPending && pressed !== part ? "Saving your last change." : null),
    run: (part: Part, change: Change, onSaved?: () => void) => {
      if (!saved) return;
      setPressed(part);
      save.mutate(
        {
          off: offCells(saved).sort(),
          quiet_enabled: saved.quiet_enabled,
          quiet_start_hour: saved.quiet_start_hour,
          quiet_end_hour: saved.quiet_end_hour,
          daily_cap: saved.daily_cap,
          ...change,
        },
        { onSuccess: onSaved },
      );
    },
  };
}

/** Why the owner's WhatsApp gets nothing yet though its button is on, and the way to put it right. */
export interface WhatsAppWaits {
  why: string;
  onSetUp: () => void;
}

export function AlertTable({ settings, whatsAppWaits = null }: { settings: AlertSettings; whatsAppWaits?: WhatsAppWaits | null }) {
  const { read } = settings;
  const card = useRef<HTMLDivElement>(null);
  const there = read.data !== undefined;
  useEffect(() => {
    // Drawn after its read, when the browser's own jump to a named place has found nothing.
    if (there && window.location.hash === "#what-you-hear") card.current?.scrollIntoView?.({ block: "start" });
  }, [there]);
  return (
    <div id="what-you-hear" ref={card} className="scroll-mt-24">
      <Panel>
        {read.data ? <ReadAgainFailed className="mb-4" what="Your alerts did not load again." read={read} /> : null}
        {!read.data && read.error != null ? (
          <ProblemNotice error={read.error} what="Your alerts did not load." onRetry={() => void read.refetch()} />
        ) : !read.data ? (
          <Skeleton rows={14} label="Loading your alerts" />
        ) : (
          <Places prefs={read.data} settings={settings} whatsAppWaits={whatsAppWaits} />
        )}
      </Panel>
    </div>
  );
}

/** A named grid: the places stand in one column down the rows, and close up on a phone. */
const ROW = "flex flex-wrap items-center gap-2";

function Places({
  prefs,
  settings,
  whatsAppWaits,
}: {
  prefs: AlertPreferences;
  settings: AlertSettings;
  whatsAppWaits: WhatsAppWaits | null;
}) {
  const words = leadWords(useOwnWords());
  const [off, setOff] = useState<Set<string>>(() => new Set(offCells(prefs)));
  const account = prefs.account_editable;
  const saved = offCells(prefs);
  const changed = off.size !== saved.length || saved.some((cell) => !off.has(cell));
  useUnsavedGuard(changed);
  const status = settings.statusOf("places");
  /* What is saved can change while the page is open: this save landing, or the owner on another
     computer. The buttons follow it only while nothing in them is unsaved; presses made meanwhile stay. */
  const untouched = useRef(true);
  const seen = useRef(prefs);
  useEffect(() => {
    if (seen.current !== prefs && untouched.current) setOff(new Set(offCells(prefs)));
    seen.current = prefs;
  }, [prefs]);
  useEffect(() => {
    untouched.current = !changed;
  }, [changed]);

  const label = (row: AlertKindRow) =>
    row.key === "hot_lead" ? capitalised(words.hotLead) : sayGiven(row.label);
  const toggle = (cell: string, on: boolean) =>
    setOff((was) => {
      const next = new Set(was);
      if (on) next.delete(cell);
      else next.add(cell);
      return next;
    });

  const firstOnWhatsApp = prefs.kinds.find((row) => (row.cells.whatsapp ?? "none") !== "none" && !off.has(`${row.key}:whatsapp`))?.key;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        settings.run("places", { off: [...off].sort() });
      }}
    >
      <div role="table" aria-label="Where each alert reaches you" className="-my-(--panel-y)">
        {/* The key to the buttons, and to a screen reader the names of their columns. */}
        <div role="row" className="flex flex-wrap gap-x-4 gap-y-1 pt-3.5 pb-2 text-meta text-ink-muted">
          <span role="columnheader" className="sr-only">
            What happened
          </span>
          {CHANNELS.map(({ key, label: name, icon: Icon }) => (
            <span key={key} role="columnheader" className="inline-flex items-center gap-1.5">
              <Icon aria-hidden className="size-3.5" />
              {name}
            </span>
          ))}
        </div>
        {prefs.kinds.map((row) => (
          <div key={row.key} role="row" className={`${ROW} border-t border-line py-3`}>
            <span role="rowheader" className="min-w-0 flex-1 text-body font-semibold text-ink max-sm:basis-full">
              {label(row)}
              {row.always ? <span className="font-normal text-ink-muted"> always on</span> : null}
              {row.always && row.why ? (
                <InfoTip label={`${label(row)}, always on`} afterWords>
                  <p>{row.why}</p>
                </InfoTip>
              ) : null}
            </span>
            {CHANNELS.map((channel) => (
              <Place
                key={channel.key}
                state={row.cells[channel.key] ?? "none"}
                channel={channel}
                checked={!off.has(`${row.key}:${channel.key}`)}
                disabled={ACCOUNT_CHANNELS.has(channel.key) && !account}
                rowLabel={label(row)}
                onChange={(on) => toggle(`${row.key}:${channel.key}`, on)}
              />
            ))}
            {/* Said under the first button that looks on: the reason stood folded away in "Who hears",
                and an owner counted on a message that nothing was sending. */}
            {whatsAppWaits && row.key === firstOnWhatsApp ? (
              <p role="cell" className="basis-full text-meta text-ink">
                WhatsApp is not on yet: {whatsAppWaits.why}.{" "}
                <button type="button" className={`${INLINE_LINK} relative touch:after:absolute touch:after:-inset-x-2 touch:after:-top-2 touch:after:-bottom-4 touch:after:content-['']`} onClick={whatsAppWaits.onSetUp}>
                  Set it up
                </button>
              </p>
            ) : null}
          </div>
        ))}
      </div>
      {!account ? (
        <p className="mt-(--panel-y) border-t border-line pt-3 text-meta text-ink-muted">Email, WhatsApp and the limits below are set by the owner.</p>
      ) : null}
      {changed || status === "success" ? (
        <div className="mt-(--panel-y)">
          <SaveBar
            label="Save alerts"
            status={status}
            waitingFor={settings.waitingFor("places")}
            error={settings.errorOf("places")}
            onCancel={() => {
              settings.reset();
              setOff(new Set(saved));
            }}
          />
        </div>
      ) : null}
    </form>
  );
}

/** Forced colours take the fill away, which is all that tells on from off. */
const ON_WITHOUT_COLOUR = "forced-colors:border-4";
const ROUND = "flex size-8.5 shrink-0 items-center justify-center rounded-full border-[1.5px] touch:size-11";

/** One place an alert arrives: a round button that is filled while it is on. */
function Place({
  state,
  channel: { label: channel, icon: Icon },
  checked,
  disabled,
  rowLabel,
  onChange,
}: {
  state: string;
  channel: (typeof CHANNELS)[number];
  checked: boolean;
  disabled: boolean;
  rowLabel: string;
  onChange: (on: boolean) => void;
}) {
  if (state === "none") {
    return (
      // It keeps its column; on a phone, where each row starts its own, there is none to keep.
      <span role="cell" className="max-sm:sr-only">
        <span aria-hidden className={`${ROUND} border-transparent forced-colors:border-[color:Canvas]`} />
        <span className="sr-only">{`${channel}: not sent here`}</span>
      </span>
    );
  }
  if (state === "always") {
    return (
      <span role="cell" title={`${channel}, always on`}>
        <span aria-hidden data-place="green" className={`${ROUND} border-transparent bg-(--place-tint) text-(--place) ${ON_WITHOUT_COLOUR}`}>
          <Icon className="size-4" />
        </span>
        <span className="sr-only">{`${channel}: Always`}</span>
      </span>
    );
  }
  return (
    <span role="cell">
      <label
        title={channel}
        className={`${ROUND} has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${
          checked ? `border-action bg-action text-on-action ${ON_WITHOUT_COLOUR}` : "border-ink/20 bg-surface text-ink-muted"
        } ${disabled ? "cursor-not-allowed opacity-60" : `press cursor-pointer ${checked ? "hover:bg-action-hover" : "hover:bg-ink/[0.04]"}`}`}
      >
        <input
          type="checkbox"
          className="sr-only"
          checked={checked}
          disabled={disabled}
          aria-label={`${rowLabel} by ${channel}`}
          onChange={(event) => onChange(event.target.checked)}
        />
        <Icon aria-hidden className="size-4" />
      </label>
    </span>
  );
}

/** "Stay quiet from 9pm to 8am": one editor for the switch and both hours, whichever is pressed. */
export function QuietHoursRow({ settings }: { settings: AlertSettings }) {
  const prefs = settings.read.data;
  return prefs ? <QuietHours prefs={prefs} settings={settings} /> : null;
}

function QuietHours({ prefs, settings }: { prefs: AlertPreferences; settings: AlertSettings }) {
  const held = () => ({ on: prefs.quiet_enabled, from: prefs.quiet_start_hour, until: prefs.quiet_end_hour });
  const editor = useRowEditor(held, settings.errorOf("quiet"));
  const { editing, form, setForm, close, open } = editor;
  const changed =
    editing && (form.on !== prefs.quiet_enabled || form.from !== prefs.quiet_start_hour || form.until !== prefs.quiet_end_hour);
  useRowChange(editor, changed);
  const status = settings.statusOf("quiet");
  const [pressed, setPressed] = useState<"first" | "until">("first");
  const shared = { canChange: prefs.account_editable, changed, status, onClose: close };
  const hours = (
    <RowEditor
      label="Save"
      changed={changed}
      status={status}
      waitingFor={settings.waitingFor("quiet")}
      refusal={editor.refusal}
      onCancel={close}
      onSave={() =>
        settings.run("quiet", { quiet_enabled: form.on, quiet_start_hour: form.from, quiet_end_hour: form.until }, close)
      }
    >
      <div className={CALL_HANDLING_EDITOR}>
        <ToggleSwitch label="Quiet hours" checked={form.on} onChange={(on) => setForm((was) => ({ ...was, on }))} />
        {form.on ? (
          <div className="flex flex-wrap gap-4">
            <HourSelect label="From" value={form.from} onChange={(from) => setForm((was) => ({ ...was, from }))} />
            <HourSelect label="Until" value={form.until} onChange={(until) => setForm((was) => ({ ...was, until }))} />
          </div>
        ) : null}
      </div>
    </RowEditor>
  );
  const hint = "Email, WhatsApp and phone alerts wait, then come as one.";
  const at = (which: typeof pressed) => ({
    ...shared,
    editing: editing && pressed === which,
    onOpen: () => {
      setPressed(which);
      if (!editing) open();
    },
  });
  return (
    <SentenceRow icon={Moon} place="evening">
      {prefs.quiet_enabled ? (
        <>
          Stay quiet from{" "}
          <EditableSetting name="When quiet hours start" hint={hint} value={hourWords(prefs.quiet_start_hour)} {...at("first")}>
            {hours}
          </EditableSetting>{" "}
          <span className="whitespace-nowrap">
            to{" "}
            <EditableSetting name="When quiet hours end" hint={hint} value={hourWords(prefs.quiet_end_hour)} {...at("until")}>
              {hours}
            </EditableSetting>
          </span>
        </>
      ) : (
        <>
          Quiet hours are{" "}
          <EditableSetting name="Quiet hours" hint={hint} value="off" {...at("first")}>
            {hours}
          </EditableSetting>
        </>
      )}
    </SentenceRow>
  );
}

/** "Send at most 12 emails a day, then one with the rest". */
export function EmailLimitRow({ settings }: { settings: AlertSettings }) {
  const prefs = settings.read.data;
  return prefs ? <EmailLimit prefs={prefs} settings={settings} /> : null;
}

function EmailLimit({ prefs, settings }: { prefs: AlertPreferences; settings: AlertSettings }) {
  const editor = useRowEditor(() => prefs.daily_cap, settings.errorOf("limit"));
  const { editing, form, setForm, close, open } = editor;
  const changed = editing && form !== prefs.daily_cap;
  useRowChange(editor, changed);
  const status = settings.statusOf("limit");
  return (
    <SentenceRow icon={Mail} place="sea">
      Send at most{" "}
      <EditableSetting
        name="Alert emails in a day"
        value={`${prefs.daily_cap} ${prefs.daily_cap === 1 ? "email" : "emails"}`}
        canChange={prefs.account_editable}
        editing={editing}
        changed={changed}
        status={status}
        onOpen={open}
        onClose={close}
      >
        <RowEditor
          label="Save"
          changed={changed}
          status={status}
          waitingFor={settings.waitingFor("limit")}
          refusal={editor.refusal}
          onCancel={close}
          onSave={() => settings.run("limit", { daily_cap: form }, close)}
        >
          <label className="block max-w-xs">
            <span className={FIELD_LABEL}>Most alert emails in a day</span>
            <select className={FIELD} value={form} onChange={(event) => setForm(Number(event.target.value))}>
              {withSaved(CAPS, form).map((n) => (
                <option key={n} value={n}>
                  {n}, then one with the rest
                </option>
              ))}
            </select>
          </label>
        </RowEditor>
      </EditableSetting>{" "}
      a day, then one with the rest
    </SentenceRow>
  );
}

function HourSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (hour: number) => void;
}) {
  return (
    <label className="block w-32">
      <span className={FIELD_LABEL}>{label}</span>
      <select
        className={FIELD}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {hourWords(h)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Shown by "Send me a sample": the ones saved go out, whatever is being changed. */
export function Samples({ whatsapp }: { /** This account's owner, whom WhatsApp reaches. */ whatsapp: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <SampleButton channel="email">Send me a sample email</SampleButton>
      {whatsapp ? <SampleButton channel="whatsapp">Send me a sample WhatsApp</SampleButton> : null}
    </div>
  );
}

function SampleButton({ channel, children }: { channel: SampleChannel; children: string }) {
  const session = useClientSession();
  const send = useSendAlertSample(session);
  const feedback = useActionFeedback(send, {
    errorDisplay: "toast",
  });
  // A second press within minutes sends nothing, so it wears no tick.
  const held = send.data !== undefined && !send.data.queued;
  return (
    <>
      <ActionButton
        variant="secondary-sm"
        status={held ? "idle" : feedback.status}
        successLabel="Sent"
        onClick={() => feedback.run(channel)}
      >
        {children}
      </ActionButton>
      {held ? (
        <span role="status" className="text-meta text-ink-muted">
          Sent a moment ago. Try again in a few minutes.
        </span>
      ) : null}
    </>
  );
}
