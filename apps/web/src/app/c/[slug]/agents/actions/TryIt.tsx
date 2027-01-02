"use client";

/**
 * TRYING AN INTEGRATION, and what it did lately. A booking is tried by asking for a free time;
 * everything else runs for real with sample values, and asks first where it would send or change
 * something. With `job`, it runs as that
 * campaign or line set it up.
 */

import { useState } from "react";

import { IstDateTimeField } from "@/components/admin/istDateTimeField";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { JsonViewer } from "@/components/arc/json-viewer";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Why } from "@/components/why";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  formatDecimal,
  formatIST,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
} from "@/components/ui";
import {
  RUN_SOURCE_LABELS,
  RUN_STATUS_LABELS,
  RUN_STATUS_NEXT,
  useActionLog,
  useTestAction,
  type JobRef,
} from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";
import { plainWords, wordsFor } from "@/lib/plainWords";

import { addMinutesLocal, keptInSheet, readBooking } from "./jobs";
import { LEAD_FIELD_PREFIX } from "./params";
import { bookingHalves, type StoredAction } from "./rows";
import { useWithheldFromViewAs } from "./viewAsWithheld";

// The kinds whose test needs a number to stand in for the caller's: one of the business's
// own (the server refuses any other for a WhatsApp or payment-link test).
const NEEDS_TEST_PHONE: readonly string[] = ["whatsapp", "payment_link", "crm", "caller_lookup"];

/** What an integration does when it only reads: nothing is sent, booked or written. */
const READS: readonly string[] = ["check", "lookup"];

export type Tried = StoredAction & { id: string; enabled: boolean };

interface TryProps {
  agentId: string;
  session: Session;
  job?: JobRef;
}

export function TryIt({ parts, ...where }: TryProps & { parts: readonly Tried[] }) {
  const { check, book } = bookingHalves(parts);
  if (check) return <CheckATime {...where} check={check} minutes={readBooking(check, book).durationMin} />;
  return parts[0] ? <TestPanel {...where} tool={parts[0]} /> : null;
}

function TestPanel({ tool, agentId, session, job }: TryProps & { tool: Tried }) {
  const test = useTestAction(session, agentId, job);
  const testFeedback = useActionFeedback(test, { errorDisplay: "inline" });
  // A test sends the stored key to the address the action names; under view-as that waits
  // until the owner has switched the action on (`actions.test_unapproved`).
  const testWithheld = useWithheldFromViewAs(session, "actions.test_unapproved", "test an action the owner has not switched on");
  const testBlocked = tool.credential_id !== null && !tool.enabled ? testWithheld : null;
  // `tool.params` is a list of open dicts on the wire; read fields defensively (String())
  // rather than asserting onto a generated type (the wire-fixture guard bans that).
  // Values the agent collects, plus captured details: a test caller usually has no lead, so
  // a sample stands in for the detail (the server prefers a value it actually captured).
  const aiParams = tool.params.filter(
    (p) =>
      p.source === "ai" ||
      (p.source === "lead_var" && String(p.lead_var).startsWith(LEAD_FIELD_PREFIX)),
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [testPhone, setTestPhone] = useState("");
  const [asking, setAsking] = useState(false);
  const acts = tool.kind !== "caller_lookup" && !READS.includes(String(tool.config.operation));
  // A day whose time was taken out again ("2026-12-23T") is no value yet.
  const whole = () => Object.fromEntries(Object.entries(values).filter(([, value]) => !/^\d{4}-\d{2}-\d{2}T$/.test(value)));
  const run = () => testFeedback.run({ toolId: tool.id, values: whole(), testPhone: testPhone.trim() || null });
  const needsPhone = NEEDS_TEST_PHONE.includes(tool.kind);
  // A calendar action's times are read as YYYY-MM-DDTHH:MM (India time), which is exactly
  // what `IstDateTimeField` gives; a free-text box let "tomorrow 5pm" through.
  const timeParams =
    tool.kind === "calendar"
      ? [tool.config.start_param, tool.config.end_param].filter((v) => typeof v === "string")
      : [];

  return (
    <div>
      <p className="text-body text-ink">
        {acts ? "Runs for real: messages send, bookings book." : "Looks it up for real. Nothing is changed."}
      </p>
      <div className="mt-2 space-y-2">
        {needsPhone ? (
          <div>
            <label className="block">
              <span className={FIELD_LABEL}>Your number (stands in for the caller)</span>
              <input
                className={FIELD}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="+91 98765 43210"
              />
            </label>
            <span className={FIELD_HINT}>
              Tests go only to your own business numbers.
            </span>
          </div>
        ) : null}
        {aiParams.map((p) => {
          const nm = String(p.name);
          const isTime = timeParams.includes(nm);
          const put = (value: string) => setValues((v) => ({ ...v, [nm]: value }));
          return isTime ? (
            <IstDateTimeField key={nm} label={plainWords(nm)} value={values[nm] ?? ""} onChange={put} />
          ) : (
            <label key={nm} className="block">
              <span className={FIELD_LABEL}>{plainWords(nm)}</span>
              <input className={FIELD} type="text" value={values[nm] ?? ""} onChange={(e) => put(e.target.value)} />
            </label>
          );
        })}
      </div>
      <ActionButton
        variant="secondary-sm"
        className="mt-3"
        status={testFeedback.status}
        pendingLabel="Running…"
        successLabel="Ran"
        disabled={testBlocked !== null}
        onClick={() => (acts ? setAsking(true) : run())}
      >
        {test.data ? "Run again" : "Run test"}
      </ActionButton>
      {asking ? (
        <ConfirmDialog
          title="Run this test for real?"
          tone="primary"
          confirmLabel="Run it"
          pendingLabel="Running…"
          error={null}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            run();
          }}
        >
          {needsPhone && testPhone.trim()
            ? `It does what it does on a call, with ${testPhone.trim()} as the caller.`
            : "As on a call: what it sends or writes is real, not a sample."}
        </ConfirmDialog>
      ) : null}
      <div className="mt-3 empty:hidden">
        <RestrictionNote reason={testBlocked} />
        {test.isError ? <ProblemNotice error={test.error} /> : null}
        {test.data ? (
          <NoticeBox
            tone={test.data.ok ? "ok" : "warn"}
            title={lookup(RUN_STATUS_LABELS, test.data.status) ?? `Result: ${test.data.status}`}
          >
            {test.data.ok ? null : lookup(RUN_STATUS_NEXT, test.data.status) ? (
              <p>{lookup(RUN_STATUS_NEXT, test.data.status)}</p>
            ) : null}
            <Why label="Details">
              <JsonViewer value={test.data.payload} label="Test result" className="max-h-64 overflow-y-auto" />
            </Why>
          </NoticeBox>
        ) : null}
      </div>
    </div>
  );
}

/** Checking reads the calendar and books nothing, so it is safe to offer in the open. */
function CheckATime({ agentId, session, job, check, minutes }: TryProps & { check: Tried; minutes: number }) {
  const test = useTestAction(session, agentId, job);
  const testFeedback = useActionFeedback(test, { errorDisplay: "inline" });
  const testWithheld = useWithheldFromViewAs(session, "actions.test_unapproved", "test an action the owner has not switched on");
  const testBlocked = check.credential_id !== null && !check.enabled ? testWithheld : null;
  const [at, setAt] = useState("");
  // A day with its time taken out again is `2026-12-23T`: no time yet.
  const whole = at.includes(":");
  const startParam = typeof check.config.start_param === "string" ? check.config.start_param : "start";
  const endParam = typeof check.config.end_param === "string" ? check.config.end_param : "end";
  const result = test.data;
  const payload = (result?.payload ?? {}) as { available?: unknown; free_slots?: unknown; other_times?: unknown };
  const said = (times: unknown) =>
    Array.isArray(times)
      ? times
          .map((s) => (s && typeof s === "object" ? (s as { say?: unknown }).say : undefined))
          .filter((s): s is string => typeof s === "string")
      : [];
  // Around the time asked for, or the nearest the sheet has where it holds none there.
  const slots = [...said(payload.free_slots), ...said(payload.other_times)];

  return (
    <div>
      <p className={FIELD_HINT}>
        {`Pick a time to check your ${keptInSheet(check) ? "sheet" : "calendar"}. Nothing is booked.`}
      </p>
      <form
        noValidate
        className="mt-3 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!whole || testBlocked !== null) return;
          test.mutate({
            toolId: check.id,
            values: { [startParam]: at, [endParam]: addMinutesLocal(at, minutes * 3) },
            testPhone: null,
          });
        }}
      >
        <IstDateTimeField label="Time to check" value={at} onChange={setAt} />
        <ActionButton
          type="submit"
          variant="secondary"
          status={testFeedback.status}
          disabled={testBlocked !== null}
          waitingFor={whole ? null : "Pick a time first."}
          pendingLabel="Checking…"
          successLabel="Checked"
        >
          Check this time
        </ActionButton>
      </form>
      <RestrictionNote reason={testBlocked} />
      {test.isError ? (
        <div className="mt-3">
          <ProblemNotice error={test.error} />
        </div>
      ) : null}
      {result ? (
        <p role="status" className="mt-3 text-body text-ink">
          {!result.ok
            ? (lookup(RUN_STATUS_LABELS, result.status) ?? "It did not work.")
            : payload.available === true
              ? `Free. Your agent would offer ${slots[0] ?? "that time"}.`
              : slots.length > 0
                ? `That time is taken. Free nearby: ${slots.slice(0, 3).join("; ")}.`
                : "Nothing is free around that time."}
        </p>
      ) : null}
    </div>
  );
}

/** The action's recent runs — on calls, in the background and from tests — newest first. */
export function RunsPanel({
  toolId,
  agentId,
  session,
}: {
  toolId: string;
  agentId: string;
  session: Session;
}) {
  const runs = useActionLog(session, agentId, toolId, true);
  return (
    <div>
      {runs.isPending ? (
        <Skeleton rows={2} label="Loading recent runs…" />
      ) : runs.isError ? (
        <ProblemNotice what="Its recent runs did not load." error={runs.error} onRetry={() => void runs.refetch()} />
      ) : runs.data.length === 0 ? (
        <p className={FIELD_HINT}>It has not run yet.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line text-meta">
          {runs.data.map((run) => (
            <li key={`${run.at}-${run.status}`} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
              <span className="text-ink">
                {wordsFor(RUN_STATUS_LABELS, run.status)}
              </span>
              <span className="text-ink-muted">
                {wordsFor(RUN_SOURCE_LABELS, run.source)} · {formatIST(run.at)}
                {run.duration_ms !== null ? ` · ${formatDecimal(run.duration_ms / 1000)} s` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
