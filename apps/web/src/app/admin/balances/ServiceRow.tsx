"use client";

/** One service as a row: what is left on its folded line, and under it how we know the figure, what a
 *  person can type, and when to warn. */

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Blocks, Cloud, CreditCard, ExternalLink, Mail, MessageCircle, Mic, Phone, PhoneCall, Server, Sparkles, AudioLines, Wallet, type LucideIcon } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { configHref } from "@/app/admin/ops/config/configSections";
import { FoldSection, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { BalanceChip } from "@/components/admin/balances";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { todayIST } from "@/components/arc/ist-dates";
import { MoneyInput } from "@/components/arc/money-input";
import { RowBody, RowValue } from "@/components/console/rowValue";
import { FormEnd } from "@/components/admin/writeEnd";
import { CopyButton } from "@/components/interior/copy-button";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { FIELD, FIELD_LABEL, RestrictionNote, SECONDARY_BUTTON, formatINRExact, formatIST, formatISTDate } from "@/components/ui";
import {
  daysLeft,
  lasts,
  useBalanceLevels,
  useCheckBalance,
  useRecordBalance,
  useStopReminders,
  type BalanceEntry,
  type BalanceEntryKind,
  type ServiceBalance,
  type ServiceSetup,
} from "@/lib/api/balances";
import { lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

const KIND_WORD: Record<BalanceEntryKind, string> = {
  balance: "Balance now",
  top_up: "Top-up",
  allowance: "Allowance",
  date: "Date",
};

const SAVE_WORD: Record<BalanceEntryKind, string> = {
  balance: "Save the balance",
  top_up: "Save the top-up",
  allowance: "Save the allowance",
  date: "Save the date",
};

const HOW_SURE: Record<Exclude<ServiceBalance["known_by"], "nothing">, string> = {
  read: "Read from them",
  told: "Told by them",
  estimate: "Our estimate",
  typed: "Typed by us",
};

/** The sign and colour a service is found by; one a newer server names has its kind's. */
const LOOK: Record<string, { tone: FoldTone; icon: LucideIcon }> = {
  plivo: { tone: "materials", icon: Phone },
  gemini: { tone: "script", icon: Sparkles },
  sarvam: { tone: "agent", icon: Mic },
  cartesia: { tone: "test", icon: AudioLines },
  resend: { tone: "task", icon: Mail },
  server: { tone: "settings", icon: Server },
  bolna: { tone: "materials", icon: PhoneCall },
  pipecat_cloud: { tone: "materials", icon: Cloud },
  whatsapp: { tone: "settings", icon: MessageCircle },
  razorpay: { tone: "details", icon: CreditCard },
};
const KIND_LOOK: Record<ServiceBalance["kind"], { tone: FoldTone; icon: LucideIcon }> = {
  money: { tone: "details", icon: Wallet },
  allowance: { tone: "script", icon: Blocks },
  date: { tone: "settings", icon: Server },
};

/** What is left, or that nobody knows. Never a zero for a figure we do not have, and one that could not
 *  be read again says when it is from. */
function left(s: ServiceBalance): string {
  if (s.left_text) return s.read_failed_at && s.as_of ? `${s.left_text}, last read ${formatIST(s.as_of)}` : s.left_text;
  if (s.kind === "date" && s.date) return `${s.state === "out" ? "Ended" : "Paid to"} ${formatISTDate(s.date)}`;
  return "Not known";
}

/** The state that asks for somebody, worst first; null where the figure is fresh and fine. */
function chip(s: ServiceBalance): { tone: "stop" | "warn" | "neutral"; word: string } | null {
  if (s.state === "out") return { tone: "stop", word: s.why === "key_refused" ? "Key refused" : "Out" };
  if (s.state === "very_low") return { tone: "stop", word: daysLeft(s) ?? "Very low" };
  if (s.state === "low") return { tone: "warn", word: daysLeft(s) ?? "Low" };
  // The last good figure stays on the line, and is not passed off as today's.
  if (s.read_failed_at) return { tone: "warn", word: "Could not be read" };
  if (s.setup) return { tone: "warn", word: "Set it up" };
  if (s.state !== "fine") return { tone: s.needed_for_calls ? "warn" : "neutral", word: "Not known" };
  return null;
}

export function ServiceRow({ service }: { service: ServiceBalance }) {
  const { tone, icon } = lookup(LOOK, service.key) ?? lookup(KIND_LOOK, service.kind) ?? KIND_LOOK.money;
  const says = chip(service);
  return (
    <FoldSection
      id={`service-${service.key}`}
      title={service.name}
      tone={tone}
      icon={icon}
      done={says === null}
      value={
        <RowValue chip={says?.word} tone={says?.tone}>
          {/* "Not known" stands once on the line, as its state. */}
          {says?.word === left(service) ? "No figure" : left(service)}
        </RowValue>
      }
    >
      <ServiceBody service={service} />
    </FoldSection>
  );
}

/** Everything about one service, in its row here and under its name among those not in use. */
export function ServiceBody({ service }: { service: ServiceBalance }) {
  const manage = useAdminAccess("ops:manage", "change balances");
  return (
    <RowBody>
      <p className="pb-4 text-body text-ink-muted">If it runs out: {service.stops}</p>
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
        <div className="space-y-6">
          {service.setup ? <SetUp name={service.name} setup={service.setup} /> : null}
          <Facts service={service} mayWrite={manage.allowed} />
        </div>
        <div className="space-y-6">
          <RestrictionNote reason={manage.refused ? manage.reason : null} />
          {manage.allowed && service.can_type.length > 0 ? <Record service={service} /> : null}
          {manage.allowed ? <Levels service={service} /> : null}
        </div>
      </div>
    </RowBody>
  );
}

/** The steps, the one place its key is saved, and the address its webhook calls. */
function SetUp({ name, setup }: { name: string; setup: ServiceSetup }) {
  const place = setup.credential
    ? { href: configHref("credentials", { credential: setup.credential }), label: "Open the field for its key" }
    : setup.setting
      ? { href: configHref("notifications", { setting: setup.setting }), label: "Open its setting" }
      : null;
  return (
    <section aria-label={`Set up ${name}`} className="space-y-3">
      <h3 className="text-heading text-ink">Set it up</h3>
      <ol className="list-decimal space-y-1.5 pl-5 text-body text-ink">
        {setup.steps.map((step) => (
          <li key={step} className="[overflow-wrap:anywhere]">
            {step}
          </li>
        ))}
      </ol>
      {setup.webhook_url ? (
        <div>
          <p className={FIELD_LABEL}>Webhook address</p>
          <div className="mt-1 flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
            <span className="min-w-0 flex-1 text-body text-ink [overflow-wrap:anywhere]">
              {/* It breaks after a slash, not in the middle of a word. */}
              {setup.webhook_url.split(/(?<=\/)/).map((part, at) => (
                <Fragment key={at}>
                  {part}
                  <wbr />
                </Fragment>
              ))}
            </span>
            <CopyButton value={setup.webhook_url} label="Copy webhook address" />
          </div>
        </div>
      ) : null}
      {place ? (
        <Link href={place.href} className={SECONDARY_BUTTON}>
          {place.label}
        </Link>
      ) : null}
    </section>
  );
}

/** A fact and its short value on one line at every width, so the form below stays near the top. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-body">
      <dt className="shrink-0 text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right tabular-nums text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Facts({ service: s, mayWrite }: { service: ServiceBalance; mayWrite: boolean }) {
  const checking = useCheckBalance(s.key);
  const check = useActionFeedback(checking, { errorTitle: "Could not check it" });
  const stopping = useStopReminders();
  const stop = useActionFeedback(stopping, { errorTitle: "Could not stop the reminders" });
  const reminding =
    s.warning !== null && s.warning.acknowledged_at === null && (s.state === "out" || s.state === "very_low");
  return (
    <div className="space-y-4">
      <dl className="-mt-2 divide-y divide-line">
        <Row label="State">
          <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            <BalanceChip service={s} />
            {s.state_since ? <span className="text-meta text-ink-muted">since {formatIST(s.state_since)}</span> : null}
          </span>
        </Row>
        <Row label="Left">{s.left_text ?? "Not known"}</Row>
        <Row label="Lasts">{lasts(s) ?? "Not known"}</Row>
        {s.pace_inr_per_day ? <Row label="We spend">{formatINRExact(s.pace_inr_per_day)} a day</Row> : null}
        {s.date ? <Row label={s.kind === "date" ? "Ends" : "Renews"}>{formatISTDate(s.date)}</Row> : null}
        <Row label="Figure from">
          {s.as_of ? [s.known_by === "nothing" ? null : HOW_SURE[s.known_by], formatIST(s.as_of)].filter(Boolean).join(", ") : "Never"}
        </Row>
        {s.read_failed_at ? (
          <Row label="Could not be read">
            <span className="text-danger">{formatIST(s.read_failed_at)}</span>
          </Row>
        ) : null}
      </dl>
      <p className="text-meta text-ink-muted">{s.known_how}</p>
      {s.typed ? (
        <p className="text-meta text-ink-muted">
          Last typed: {(lookup(KIND_WORD, s.typed.kind) ?? "a figure").toLowerCase()}
          {s.typed.amount_inr ? ` ${formatINRExact(s.typed.amount_inr)}` : ""}
          {s.typed.on ? `, ${formatISTDate(s.typed.on)}` : ""}
          {s.typed.by ? `, by ${s.typed.by}` : ""}.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {s.pay_url ? (
          <a href={s.pay_url} target="_blank" rel="noreferrer" className={SECONDARY_BUTTON}>
            {s.pay_label ?? "Pay"}
            <ExternalLink aria-hidden className="size-4" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : null}
        {mayWrite ? (
          <>
            <ActionButton variant="secondary" status={check.status} pendingLabel="Checking…" successLabel="Checked" onClick={() => check.run(undefined)}>
              Check now
            </ActionButton>
            {reminding && s.warning ? (
              <ActionButton
                variant="secondary"
                status={stop.status}
                pendingLabel="Stopping…"
                successLabel="Stopped"
                onClick={() => stop.run(s.warning?.id ?? "")}
              >
                Stop daily reminders
              </ActionButton>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

function Record({ service }: { service: ServiceBalance }) {
  const saving = useRecordBalance(service.key);
  const [kind, setKind] = useState<BalanceEntryKind>(service.can_type[0] ?? "balance");
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState<string | null>(service.allowance?.resets_on ?? null);
  const [limit, setLimit] = useState(service.allowance?.limit ?? "");
  const [usedSoFar, setUsedSoFar] = useState(service.allowance?.used ?? "");
  const save = useActionFeedback(saving, { errorDisplay: "inline" });
  useUnsavedGuard(
    amount !== "" ||
      on !== (service.allowance?.resets_on ?? null) ||
      limit !== (service.allowance?.limit ?? "") ||
      usedSoFar !== (service.allowance?.used ?? ""),
  );
  const entry: BalanceEntry | null =
    kind === "balance"
      ? amount
        ? { kind, amount_inr: amount, note: "" }
        : null
      : kind === "top_up"
        ? amount
          ? { kind, amount_inr: amount, on: on ?? todayIST(), note: "" }
          : null
        : kind === "date"
          ? on
            ? { kind, on, note: "" }
            : null
          : limit
            ? { kind, limit, used: usedSoFar || "0", ...(on ? { on } : {}), note: "" }
            : null;

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!entry) return;
        saving.mutate(entry, {
          // From the answer: `service` here is still the one before this save.
          onSuccess: (saved) => {
            setAmount("");
            setOn(saved.allowance?.resets_on ?? null);
            setLimit(saved.allowance?.limit ?? "");
            setUsedSoFar(saved.allowance?.used ?? "");
          },
        });
      }}
    >
      <h3 className="text-heading text-ink">{service.can_type.length > 1 ? "Type a figure" : KIND_WORD[kind]}</h3>
      {service.can_type.length > 1 ? (
        <SegmentedControl
          label="What you are typing"
          options={service.can_type.map((value) => ({ value, label: KIND_WORD[value] }))}
          value={kind}
          onValueChange={(next) => {
            setKind(next as BalanceEntryKind);
            setOn(service.allowance?.resets_on ?? null);
            save.reset();
          }}
        />
      ) : null}
      {kind === "balance" ? (
        <MoneyInput className="[&_div]:max-w-none" label="What their page shows now" hint="Below zero: type 0." value={amount} onChange={setAmount} />
      ) : kind === "top_up" ? (
        <>
          <MoneyInput className="[&_div]:max-w-none" label="Credit that landed, without tax" value={amount} onChange={setAmount} />
          <DatePicker label="On" value={on ?? todayIST()} onChange={setOn} max={todayIST()} />
        </>
      ) : kind === "date" ? (
        <DatePicker label="Date" hint={service.type_what ?? undefined} value={on} onChange={setOn} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <WholeNumber label="A month" value={limit} onChange={setLimit} />
            <WholeNumber label="Used so far" value={usedSoFar} onChange={setUsedSoFar} />
          </div>
          <DatePicker label="Renews on" value={on} onChange={setOn} min={todayIST()} clearable />
        </>
      )}
      <FormEnd error={save.error}>
        <ActionButton type="submit" status={save.status} disabled={!entry} pendingLabel="Saving…" successLabel="Saved" retryable={save.retryable}>
          {SAVE_WORD[kind]}
        </ActionButton>
      </FormEnd>
    </form>
  );
}

function WholeNumber({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={label}>
      {(control) => (
        <input
          {...control}
          className={FIELD}
          inputMode="numeric"
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))}
        />
      )}
    </Field>
  );
}

function Levels({ service }: { service: ServiceBalance }) {
  const { levels } = service;
  const saving = useBalanceLevels(service.key);
  const save = useActionFeedback(saving, { errorDisplay: "inline", successToast: `${service.name}: warning levels saved` });
  const clearing = useBalanceLevels(service.key);
  const clear = useActionFeedback(clearing, { errorDisplay: "inline", successToast: `${service.name}: back to the usual levels` });
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const [lowDays, setLowDays] = useState(String(levels.low_days));
  const [veryLowDays, setVeryLowDays] = useState(String(levels.very_low_days));
  const [lowInr, setLowInr] = useState(levels.low_inr);
  const [veryLowInr, setVeryLowInr] = useState(levels.very_low_inr);
  const form = useRef<HTMLFormElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  // Opening takes the button that was pressed away, and closing takes the form.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) form.current?.querySelector("input")?.focus();
    else if (wasOpen.current) change.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const show = (next: ServiceBalance["levels"]) => {
    setLowDays(String(next.low_days));
    setVeryLowDays(String(next.very_low_days));
    setLowInr(next.low_inr);
    setVeryLowInr(next.very_low_inr);
  };
  useUnsavedGuard(
    open &&
      (lowDays !== String(levels.low_days) ||
        veryLowDays !== String(levels.very_low_days) ||
        lowInr !== levels.low_inr ||
        veryLowInr !== levels.very_low_inr),
  );
  // Rupee levels of a balance read from its own account are set beside that account's settings.
  const money = service.kind === "money" && service.can_type.length > 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-heading text-ink">When to warn</h3>
          <p className="mt-0.5 text-meta text-ink-muted">
            {`Low at ${levels.low_days} days${money ? ` or ${formatINRExact(levels.low_inr)}` : ""}.`}{" "}
            {`Very low at ${levels.very_low_days} days${money ? ` or ${formatINRExact(levels.very_low_inr)}` : ""}.`}
          </p>
        </div>
        {open ? null : (
          <button ref={change} type="button" className={SECONDARY_BUTTON} aria-expanded={false} aria-controls={bodyId} onClick={() => setOpen(true)}>
            Change
          </button>
        )}
      </div>
      <form
        ref={form}
        noValidate
        id={bodyId}
        hidden={!open}
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          saving.mutate({
            low_days: lowDays ? Number(lowDays) : null,
            very_low_days: veryLowDays ? Number(veryLowDays) : null,
            low_inr: money ? lowInr || null : null,
            very_low_inr: money ? veryLowInr || null : null,
          }, { onSuccess: (next) => { show(next.levels); setOpen(false); } });
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <WholeNumber label="Low, days" value={lowDays} onChange={setLowDays} />
          <WholeNumber label="Very low, days" value={veryLowDays} onChange={setVeryLowDays} />
          {money ? (
            <>
              <MoneyInput className="[&_div]:max-w-none" label="Low, rupees" value={lowInr} onChange={setLowInr} />
              <MoneyInput className="[&_div]:max-w-none" label="Very low, rupees" value={veryLowInr} onChange={setVeryLowInr} />
            </>
          ) : null}
        </div>
        <FormEnd error={save.error ?? clear.error}>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton type="submit" variant="secondary" status={save.status} pendingLabel="Saving…" successLabel="Saved" retryable={save.retryable}>
            Save levels
          </ActionButton>
          {levels.own ? (
            <ActionButton
              variant="secondary"
              status={clear.status}
              disabled={saving.isPending}
              pendingLabel="Changing…"
              successLabel="Changed"
              retryable={clear.retryable}
              onClick={() =>
                clearing.mutate(
                  { low_days: null, very_low_days: null, low_inr: null, very_low_inr: null },
                  {
                    onSuccess: (next) => {
                      show(next.levels);
                      setOpen(false);
                    },
                  },
                )
              }
            >
              Use the usual levels
            </ActionButton>
          ) : null}
          <button
            type="button"
            className={SECONDARY_BUTTON}
            onClick={() => {
              show(levels);
              save.reset();
              setOpen(false);
            }}
          >
            Cancel
          </button>
        </div>
        </FormEnd>
      </form>
    </div>
  );
}
