"use client";

import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { SaveBar } from "@/components/console/saveBar";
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
import { leadWords, useAccountCapabilities } from "@/lib/businessCapabilities";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { withSaved } from "@/lib/withSaved";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../../campaigns/FoldSection";

/**
 * ALERTS YOU CAN SHAPE (D-1048): one table, rows = what happened, columns = where it arrives.
 * The server says which cells exist, which are always on and who may change the account ones
 * (email, WhatsApp, quiet hours, the daily limit: the owner's); this screen draws them and
 * sends back the cells left off. Bell, computer and phone are each person's own.
 */

const CHANNELS = [
  { key: "bell", label: "Bell" },
  { key: "computer", label: "Computer" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "whatsapp", label: "WhatsApp" },
] as const;
const ACCOUNT_CHANNELS = new Set<string>(["email", "whatsapp"]);
const CAPS = [5, 8, 12, 20, 30, 50, 100];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function AlertTable() {
  const session = useClientSession();
  const prefs = useAlertPreferences(session);
  // Held here, over the form: a save starts the form afresh, and its bar is where "Saved" is said.
  const save = useSaveAlertPreferences(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  return (
    <FoldSection
      id="what-you-hear"
      title="What you hear about"
      tone="details"
      icon={Bell}
      // The page's own job: the rest of its rows are about who else hears, and where.
      defaultOpen
      value={<RowValue>{prefs.data ? inOneLine(prefs.data) : prefs.isError ? NOT_LOADED : null}</RowValue>}
      hint="Choose where each alert reaches you."
      info={
        <p>
          Some alerts are always on, because missing them stops your calls. Bell, Computer and
          Phone are yours alone; the owner sets email and WhatsApp for the account.
        </p>
      }
    >
      {prefs.data ? <ReadAgainFailed className="mb-4" what="Your alerts did not load again." read={prefs} /> : null}
      {!prefs.data && prefs.error != null ? (
        <ProblemNotice error={prefs.error} what="Your alerts did not load." onRetry={() => void prefs.refetch()} />
      ) : !prefs.data ? (
        <div className="max-sm:min-h-170">
          <Skeleton rows={14} label="Loading your alerts" />
        </div>
      ) : (
        <AlertForm prefs={prefs.data} save={save} feedback={feedback} />
      )}
    </FoldSection>
  );
}

/** "6 alerts, quiet from 9 pm": how many there are to choose, and when they wait. */
function inOneLine(prefs: AlertPreferences): string {
  const kinds = `${prefs.kinds.length} ${prefs.kinds.length === 1 ? "alert" : "alerts"}`;
  return prefs.quiet_enabled ? `${kinds}, quiet from ${hourWords(prefs.quiet_start_hour)}` : kinds;
}

type SaveAlerts = ReturnType<typeof useSaveAlertPreferences>;

function AlertForm({
  prefs,
  save,
  feedback,
}: {
  prefs: AlertPreferences;
  save: SaveAlerts;
  feedback: { status: FeedbackStatus; run: SaveAlerts["mutate"] };
}) {
  const words = leadWords(useAccountCapabilities());
  const [off, setOff] = useState<Set<string>>(() => new Set(offCells(prefs)));
  const [quiet, setQuiet] = useState(prefs.quiet_enabled);
  const [from, setFrom] = useState(prefs.quiet_start_hour);
  const [until, setUntil] = useState(prefs.quiet_end_hour);
  const [cap, setCap] = useState(prefs.daily_cap);
  const account = prefs.account_editable;
  const saved = offCells(prefs);
  const changed =
    off.size !== saved.length ||
    saved.some((cell) => !off.has(cell)) ||
    quiet !== prefs.quiet_enabled ||
    from !== prefs.quiet_start_hour ||
    until !== prefs.quiet_end_hour ||
    cap !== prefs.daily_cap;
  useUnsavedGuard(changed);
  const takeSaved = () => {
    setOff(new Set(saved));
    setQuiet(prefs.quiet_enabled);
    setFrom(prefs.quiet_start_hour);
    setUntil(prefs.quiet_end_hour);
    setCap(prefs.daily_cap);
  };
  const undo = () => {
    save.reset();
    takeSaved();
  };
  /* What is saved can change while the page is open: this save landing, or the owner on another
     computer. The form follows it only while nothing in it is unsaved; ticks made meanwhile stay. */
  const untouched = useRef(true);
  const seen = useRef(prefs);
  useEffect(() => {
    if (seen.current !== prefs && untouched.current) takeSaved();
    seen.current = prefs;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new answer is taken over
  }, [prefs]);
  useEffect(() => {
    untouched.current = !changed;
  }, [changed]);

  const label = (row: AlertKindRow) =>
    row.key === "hot_lead" ? `${words.hotLead.charAt(0).toUpperCase()}${words.hotLead.slice(1)}` : row.label;

  const toggle = (cell: string, on: boolean) => {
    const next = new Set(off);
    if (on) next.delete(cell);
    else next.add(cell);
    setOff(next);
  };

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        feedback.run({
          off: [...off].sort(),
          quiet_enabled: quiet,
          quiet_start_hour: from,
          quiet_end_hour: until,
          daily_cap: cap,
        });
      }}
    >
      {/* Before the choices, not after Save: a sample goes out with the saved ones. */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-meta text-ink-muted max-sm:basis-full">Try it:</span>
        <SampleButton channel="email">Send me a sample email</SampleButton>
        {prefs.governs_account ? <SampleButton channel="whatsapp">Send me a sample WhatsApp</SampleButton> : null}
      </div>

      <div role="table" aria-label="Where each alert reaches you">
        <div role="row" className="hidden grid-cols-[1fr_repeat(5,4.5rem)] gap-2 pb-2 sm:grid">
          <span role="columnheader" className="text-meta text-ink-muted">
            What happened
          </span>
          {CHANNELS.map((c) => (
            <span key={c.key} role="columnheader" className="text-center text-meta text-ink-muted">
              {c.label}
            </span>
          ))}
        </div>
        {prefs.kinds.map((row) => (
          <div
            key={row.key}
            role="row"
            className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line py-3 last:pb-0 sm:grid sm:grid-cols-[1fr_repeat(5,4.5rem)] sm:gap-2"
          >
            <span role="rowheader" className="flex items-center gap-1 text-body font-semibold text-ink max-sm:basis-full">
              {label(row)}
              {row.always && row.why ? (
                <InfoTip label={`${label(row)}, always on`}>
                  <p>{row.why}</p>
                </InfoTip>
              ) : null}
            </span>
            {CHANNELS.map((c) => (
              <Cell
                key={c.key}
                state={row.cells[c.key] ?? "none"}
                channel={c.label}
                checked={!off.has(`${row.key}:${c.key}`)}
                disabled={ACCOUNT_CHANNELS.has(c.key) && !account}
                rowLabel={label(row)}
                onChange={(on) => toggle(`${row.key}:${c.key}`, on)}
              />
            ))}
          </div>
        ))}
      </div>
      {!account ? <p className="text-meta text-ink-muted">Email, WhatsApp and the limits below are set by the owner.</p> : null}

      <div className="space-y-4 border-t border-line pt-4">
        <ToggleSwitch
          label="Quiet hours"
          hint="Email, WhatsApp and phone alerts wait, then come as one."
          checked={quiet}
          disabled={!account}
          onChange={setQuiet}
        />
        {quiet ? (
          <div className="flex flex-wrap gap-4 pl-12">
            <HourSelect label="From" value={from} disabled={!account} onChange={setFrom} />
            <HourSelect label="Until" value={until} disabled={!account} onChange={setUntil} />
          </div>
        ) : null}
        <label className="block max-w-xs">
          <span className={FIELD_LABEL}>Most alert emails in a day</span>
          <select
            className={FIELD}
            value={cap}
            disabled={!account}
            onChange={(event) => setCap(Number(event.target.value))}
          >
            {withSaved(CAPS, cap).map((n) => (
              <option key={n} value={n}>
                {n}, then one with the rest
              </option>
            ))}
          </select>
        </label>
      </div>

      {changed || feedback.status === "success" ? <SaveBar label="Save alerts" status={feedback.status} error={save.error} onCancel={undo} /> : null}
    </form>
  );
}

function Cell({
  state,
  channel,
  checked,
  disabled,
  rowLabel,
  onChange,
}: {
  state: string;
  channel: string;
  checked: boolean;
  disabled: boolean;
  rowLabel: string;
  onChange: (on: boolean) => void;
}) {
  if (state === "none") {
    return (
      // On a phone a bare dash would not say which channel it is, so nothing is drawn there.
      <span role="cell" className="text-meta text-ink-faint max-sm:sr-only sm:text-center">
        <span aria-hidden>–</span>
        <span className="sr-only">{`${channel}: not sent here`}</span>
      </span>
    );
  }
  if (state === "always") {
    return (
      <span role="cell" className="whitespace-nowrap text-meta text-ink-muted sm:text-center">
        <span className="sm:sr-only">{channel}: </span>Always
      </span>
    );
  }
  return (
    <span role="cell" className="flex sm:justify-center">
      <label className="flex cursor-pointer items-center gap-1.5 touch:min-h-11">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={`${rowLabel} by ${channel}`}
          onChange={(event) => {
            if (disabled) return;
            onChange(event.target.checked);
          }}
        />
        <span aria-hidden className="text-meta text-ink-muted sm:hidden">
          {channel}
        </span>
      </label>
    </span>
  );
}

function HourSelect({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (hour: number) => void;
}) {
  return (
    <label className="block w-32">
      <span className={FIELD_LABEL}>{label}</span>
      <select
        className={FIELD}
        value={value}
        disabled={disabled}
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
