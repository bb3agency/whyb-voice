"use client";

/** One service in full: how we know the figure, what a person can type, and when to warn. */

import { Fragment, useId, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { configHref } from "@/app/admin/ops/config/configSections";
import { BalanceChip } from "@/components/admin/balances";
import { DatePicker } from "@/components/arc/calendar";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { todayIST } from "@/components/arc/ist-dates";
import { MoneyInput } from "@/components/arc/money-input";
import { Drawer } from "@/components/console/drawer";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { CopyButton } from "@/components/interior/copy-button";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { FIELD, FIELD_LABEL, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, formatIST, formatISTDate } from "@/components/ui";
import { formatINR } from "@/lib/numberDisplay";
import {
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

const KIND_WORD: Record<BalanceEntryKind, string> = {
  balance: "Balance now",
  top_up: "Top-up",
  allowance: "Allowance",
  date: "Date",
};

export function ServiceDrawer({ service, onClose }: { service: ServiceBalance; onClose: () => void }) {
  const manage = useAdminAccess("ops:manage", "change balances");
  return (
    <Drawer open onClose={onClose} title={service.name} description={`If it runs out: ${service.stops}`} initialFocus="container">
      <div className="divide-y divide-line *:py-5 *:first:pt-0 *:last:pb-0">
        {service.setup ? <SetUp name={service.name} setup={service.setup} /> : null}
        <Facts service={service} mayWrite={manage.allowed} />
        <RestrictionNote reason={manage.refused ? manage.reason : null} />
        {manage.allowed && service.can_type.length > 0 ? <Record service={service} /> : null}
        {manage.allowed ? <Levels service={service} /> : null}
      </div>
    </Drawer>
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
          <div className="mt-1 flex items-start justify-between gap-2 rounded-md border border-line px-3 py-2">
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

function Facts({ service: s, mayWrite }: { service: ServiceBalance; mayWrite: boolean }) {
  const checking = useCheckBalance(s.key);
  const check = useActionFeedback(checking, { errorTitle: "Could not check it" });
  const stopping = useStopReminders();
  const stop = useActionFeedback(stopping, { errorTitle: "Could not stop the reminders" });
  const reminding =
    s.warning !== null && s.warning.acknowledged_at === null && (s.state === "out" || s.state === "very_low");
  return (
    <div className="space-y-4">
      <SettingRows className="[&>*]:py-2.5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
        <SettingRow
          label="State"
          value={
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 sm:justify-end">
              <BalanceChip service={s} />
              {s.state_since ? <span className="text-meta text-ink-muted">since {formatIST(s.state_since)}</span> : null}
            </span>
          }
        />
        <SettingRow label="Left" value={s.left_text ?? "Not known"} />
        <SettingRow label="Lasts" value={lasts(s) ?? "Not known"} />
        {s.pace_inr_per_day ? <SettingRow label="We spend" value={`${formatINR(s.pace_inr_per_day)} a day`} /> : null}
        {s.date ? <SettingRow label={s.kind === "date" ? "Ends" : "Renews"} value={formatISTDate(s.date)} /> : null}
        <SettingRow label="Figure from" value={s.as_of ? formatIST(s.as_of) : "Never"} />
        {s.read_failed_at ? (
          <SettingRow label="Could not be read" value={<span className="text-danger">{formatIST(s.read_failed_at)}</span>} />
        ) : null}
      </SettingRows>
      <p className="text-meta text-ink-muted">{s.known_how}</p>
      {s.typed ? (
        <p className="text-meta text-ink-muted">
          Last typed: {KIND_WORD[s.typed.kind].toLowerCase()}
          {s.typed.amount_inr ? ` ${formatINR(s.typed.amount_inr)}` : ""}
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
          onSuccess: () => {
            setAmount("");
            setOn(null);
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
            setOn(null);
            save.reset();
          }}
        />
      ) : null}
      {kind === "balance" ? (
        <MoneyInput label="What their page shows now" hint="Below zero: type 0." value={amount} onChange={setAmount} />
      ) : kind === "top_up" ? (
        <>
          <MoneyInput label="Credit that landed, without tax" value={amount} onChange={setAmount} />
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
      {save.error ? <ProblemNotice error={save.error} /> : null}
      <ActionButton type="submit" status={save.status} disabled={!entry} pendingLabel="Saving…" successLabel="Saved" retryable={save.retryable}>
        Save
      </ActionButton>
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
  const save = useActionFeedback(saving, { errorDisplay: "inline" });
  const clearing = useBalanceLevels(service.key);
  const clear = useActionFeedback(clearing, { errorDisplay: "inline" });
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const [lowDays, setLowDays] = useState(String(levels.low_days));
  const [veryLowDays, setVeryLowDays] = useState(String(levels.very_low_days));
  const [lowInr, setLowInr] = useState(levels.low_inr);
  const [veryLowInr, setVeryLowInr] = useState(levels.very_low_inr);
  // Rupee levels of a balance read from its own account are set beside that account's settings.
  const money = service.kind === "money" && service.can_type.length > 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-heading text-ink">When to warn</h3>
          <p className="mt-0.5 text-meta text-ink-muted">
            {`Low at ${levels.low_days} days${money ? ` or ${formatINR(levels.low_inr)}` : ""}.`}{" "}
            {`Very low at ${levels.very_low_days} days${money ? ` or ${formatINR(levels.very_low_inr)}` : ""}.`}
          </p>
        </div>
        <button type="button" className={SECONDARY_BUTTON} aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((was) => !was)}>
          {open ? "Close" : "Change"}
        </button>
      </div>
      <form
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
          });
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <WholeNumber label="Low, days" value={lowDays} onChange={setLowDays} />
          <WholeNumber label="Very low, days" value={veryLowDays} onChange={setVeryLowDays} />
          {money ? (
            <>
              <MoneyInput label="Low, rupees" value={lowInr} onChange={setLowInr} />
              <MoneyInput label="Very low, rupees" value={veryLowInr} onChange={setVeryLowInr} />
            </>
          ) : null}
        </div>
        {(save.error ?? clear.error) ? <ProblemNotice error={save.error ?? clear.error} /> : null}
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
                      setLowDays(String(next.levels.low_days));
                      setVeryLowDays(String(next.levels.very_low_days));
                      setLowInr(next.levels.low_inr);
                      setVeryLowInr(next.levels.very_low_inr);
                    },
                  },
                )
              }
            >
              Use the usual levels
            </ActionButton>
          ) : null}
        </div>
      </form>
    </div>
  );
}
