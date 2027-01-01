"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { FloatBar } from "@/components/console/floatBar";
import { TintCard } from "@/components/console/lightCards";
import { PressPill } from "@/components/console/pressPill";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { FIELD_INLINE, ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import { offCells, useSendAlertSample, type AlertKindRow, type AlertPreferences, type SampleChannel } from "@/lib/api/alertPreferences";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import { capitalised, leadWords } from "@/lib/ownWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { withSaved } from "@/lib/withSaved";
import { sayGiven } from "@/lib/words/say";

import { AlwaysOn } from "./AlwaysOn";
import { CHANNELS, switchable, type Channel } from "./channels";
import { ComputerPart, useComputerWord } from "./DesktopAlerts";
import { PhonePart, usePhoneWord } from "./PhoneAlerts";
import type { AlertSettings } from "./useAlertSettings";
import { WhatsAppPart, type WhatsAppState } from "./WhatsAppPart";

/**
 * ALERTS YOU CAN SHAPE (D-1048, D-1229): a card for each place an alert arrives, with every alert
 * that can reach it on a pill. The server says which can, which are always on and who may change the
 * account's own (email, WhatsApp, quiet hours, the daily limit: the owner's); this screen draws them
 * and sends back the ones left off. Bell, computer and phone are each person's own.
 */
export function AlertCards({ settings, whatsapp }: { settings: AlertSettings; whatsapp: WhatsAppState }) {
  const { read } = settings;
  return (
    <section id="what-you-hear" aria-labelledby="what-you-hear-name" className="scroll-mt-24 space-y-4">
      <h2 id="what-you-hear-name" className="pt-2 text-heading text-ink">
        What reaches you, and where
      </h2>
      {read.data ? <ReadAgainFailed what="Your alerts did not load again." read={read} /> : null}
      {!read.data && read.error != null ? (
        <ProblemNotice error={read.error} what="Your alerts did not load." onRetry={() => void read.refetch()} />
      ) : !read.data ? (
        <Skeleton rows={14} label="Loading your alerts" />
      ) : (
        <Cards prefs={read.data} settings={settings} whatsapp={whatsapp} />
      )}
    </section>
  );
}

const CAPS = [5, 8, 12, 20, 30, 50, 100];

/** What is chosen and not saved yet: the cells left off, and the most emails in a day. */
interface Draft {
  off: ReadonlySet<string>;
  cap: number;
}
const draftOf = (prefs: AlertPreferences): Draft => ({ off: new Set(offCells(prefs)), cap: prefs.daily_cap });

function Cards({ prefs, settings, whatsapp }: { prefs: AlertPreferences; settings: AlertSettings; whatsapp: WhatsAppState }) {
  const words = leadWords(useOwnWords());
  const [draft, setDraft] = useState(() => draftOf(prefs));
  const { off } = draft;
  const saved = offCells(prefs);
  const changed = draft.cap !== prefs.daily_cap || off.size !== saved.length || saved.some((cell) => !off.has(cell));
  useUnsavedGuard(changed);
  const status = settings.statusOf("places");
  const error = settings.errorOf("places");
  /* What is saved can change while the page is open: this save landing, or the owner on another
     computer. The pills follow it only while nothing in them is unsaved; presses made meanwhile stay. */
  const untouched = useRef(true);
  const seen = useRef(prefs);
  useEffect(() => {
    if (seen.current !== prefs && untouched.current) setDraft(draftOf(prefs));
    seen.current = prefs;
  }, [prefs]);
  useEffect(() => {
    untouched.current = !changed;
  }, [changed]);

  const account = prefs.account_editable;
  const label = (row: AlertKindRow) => (row.key === "hot_lead" ? capitalised(words.hotLead) : sayGiven(row.label));
  const toggle = (cell: string, on: boolean) =>
    setDraft((was) => {
      const next = new Set(was.off);
      if (on) next.delete(cell);
      else next.add(cell);
      return { ...was, off: next };
    });
  const count = (channel: Channel) => {
    const rows = switchable(prefs, channel);
    return `${formatCount(rows.filter((row) => !off.has(`${row.key}:${channel}`)).length)} of ${formatCount(rows.length)} on`;
  };
  const pills = (channel: Channel, disabled = false) => {
    const rows = switchable(prefs, channel);
    return rows.length === 0 ? null : (
      <fieldset className="mt-3.5 flex min-w-0 flex-wrap gap-2">
        <legend className="sr-only">{`What reaches you by ${CHANNELS[channel].label}`}</legend>
        {rows.map((row) => (
          <PressPill
            key={row.key}
            label={`${label(row)} by ${CHANNELS[channel].label}`}
            pressed={!off.has(`${row.key}:${channel}`)}
            disabled={disabled}
            onPress={(on) => toggle(`${row.key}:${channel}`, on)}
          >
            {label(row)}
          </PressPill>
        ))}
      </fieldset>
    );
  };
  const phone = usePhoneWord();
  const computer = useComputerWord();

  return (
    <>
      {account ? null : (
        <p className="text-body text-ink-muted">Email, WhatsApp, quiet hours and the daily limit are set by the owner.</p>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-6 lg:gap-4">
        <ChannelCard channel="bell" word={count("bell")} className="lg:col-span-3">
          {pills("bell")}
        </ChannelCard>
        <ChannelCard channel="email" word={count("email")} className="lg:col-span-3">
          {pills("email", !account)}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-4">
            <p className="text-body text-ink">
              At most{" "}
              {account ? (
                <select
                  aria-label="Most alert emails in a day"
                  className={`${FIELD_INLINE} mx-0.5 py-1! font-semibold`}
                  value={draft.cap}
                  onChange={(event) => {
                    const cap = Number(event.target.value);
                    setDraft((was) => ({ ...was, cap }));
                  }}
                >
                  {withSaved(CAPS, prefs.daily_cap).map((n) => (
                    <option key={n} value={n}>
                      {emails(n)}
                    </option>
                  ))}
                </select>
              ) : (
                <b>{emails(prefs.daily_cap)}</b>
              )}{" "}
              a day, then one with the rest
            </p>
            <SampleButton channel="email" label="Send me a sample email" />
          </div>
        </ChannelCard>
        <ChannelCard
          channel="whatsapp"
          word={whatsapp.kind === "on" || whatsapp.kind === "not-yours" ? count("whatsapp") : whatsapp.kind === "loading" || whatsapp.kind === "failed" ? null : "Off"}
          className="lg:col-span-2"
        >
          <WhatsAppPart
            state={whatsapp}
            pills={pills("whatsapp", !account)}
            sample={prefs.governs_account ? <SampleButton channel="whatsapp" label="Send me a sample WhatsApp" /> : null}
          />
        </ChannelCard>
        <ChannelCard id="on-your-phone" channel="phone" word={phone} className="lg:col-span-2">
          {pills("phone")}
          <PhonePart />
        </ChannelCard>
        <ChannelCard id="on-this-computer" channel="computer" word={computer} className="md:max-lg:col-span-2 lg:col-span-2">
          {pills("computer")}
          <ComputerPart />
        </ChannelCard>
      </div>
      <AlwaysOn prefs={prefs} label={label} devices={{ phone: phone === "On", computer: computer === "On" }} />
      {changed || status === "success" ? (
        <FloatBar>
          {error ? <ProblemNotice error={error} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              variant="primary"
              status={status}
              retryable={retryCanCure(error)}
              pendingLabel="Saving…"
              successLabel="Saved"
              waitingFor={settings.waitingFor("places")}
              className="max-sm:flex-1"
              onClick={() => settings.run("places", { off: [...off].sort(), daily_cap: draft.cap })}
            >
              Save alerts
            </ActionButton>
            <ActionButton
              variant="secondary"
              disabled={status === "pending"}
              className="max-sm:flex-1"
              onClick={() => {
                settings.reset();
                setDraft(draftOf(prefs));
              }}
            >
              Cancel
            </ActionButton>
          </div>
        </FloatBar>
      ) : null}
    </>
  );
}

const emails = (n: number) => `${formatCount(n)} ${n === 1 ? "email" : "emails"}`;

function ChannelCard({
  id,
  channel,
  word,
  className,
  children,
}: {
  id?: string;
  channel: Channel;
  /** How many are on, or whether the device is; null while that is not known. */
  word: string | null;
  className: string;
  children: ReactNode;
}) {
  const { label, icon, place } = CHANNELS[channel];
  return (
    <div id={id} className={`grid min-w-0 scroll-mt-24 ${className}`}>
      <TintCard
        icon={icon}
        place={place}
        title={label}
        end={word ? <span className="shrink-0 text-meta text-ink-muted tabular-nums">{word}</span> : null}
      >
        {children}
      </TintCard>
    </div>
  );
}

/** The ones saved go out, whatever is being changed. */
function SampleButton({ channel, label }: { channel: SampleChannel; label: string }) {
  const session = useClientSession();
  const send = useSendAlertSample(session);
  const feedback = useActionFeedback(send, { errorDisplay: "toast" });
  // A second press within minutes sends nothing, so it wears no tick.
  const held = send.data !== undefined && !send.data.queued;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <ActionButton variant="text" aria-label={label} status={held ? "idle" : feedback.status} successLabel="Sent" onClick={() => feedback.run(channel)}>
        Send me a sample
      </ActionButton>
      {held ? (
        <span role="status" className="text-meta text-ink-muted">
          Sent a moment ago. Try again in a few minutes.
        </span>
      ) : null}
    </span>
  );
}
