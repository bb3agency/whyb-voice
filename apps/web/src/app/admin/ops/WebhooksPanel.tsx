"use client";

import Link from "next/link";
import { useState } from "react";
import { Webhook as WebhookIcon } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import {
  ANY_LENGTH_LABEL,
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCountOf,
  formatIST,
  type NoticeTone,
} from "@/components/ui";
import { Why } from "@/components/why";
import { API_BASE } from "@/lib/api/client";
import {
  useConnectResend,
  useTestWebhook,
  useVendorWebhooks,
  type VendorWebhook,
} from "@/lib/api/vendorWebhooks";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { Answer } from "./Answer";
import { configFindHref } from "./config/configSections";
import { CopyId } from "./CopyId";
import type { OpsAccess } from "./opsAccess";
import { ToolFold, Wrong } from "./ToolFold";

const STATES: Record<VendorWebhook["state"], { text: string; tone: NoticeTone }> = {
  not_set_up: { text: "Not set up", tone: "neutral" },
  waiting: { text: "Nothing heard yet", tone: "info" },
  receiving: { text: "Working", tone: "ok" },
  refusing: { text: "Refusing reports", tone: "stop" },
  silent: { text: "Gone quiet", tone: "warn" },
};

/** The API is released apart from this page, so a state may be newer than the table above. */
const stateOf = (state: string) => lookup(STATES, state) ?? { text: plainWords(state), tone: "neutral" as const };

/**
 * WEBHOOKS. Primary job: *is a vendor still reaching us, and if not, what do I press or paste?*
 *
 * One line per address: its state and when we last heard. Everything an operator needs only while
 * setting it up (the address, the events, where it goes) is behind "Open", so the list stays
 * readable at a glance.
 */
export function WebhooksPanel({ access }: { access: OpsAccess }) {
  const list = useVendorWebhooks(access.allowed);
  const [openKey, setOpenKey] = useState<string | null>(null);
  if (!access.allowed) return null;
  const rows = list.data?.webhooks ?? [];
  const broken = rows.filter((row) => row.state === "refusing" || row.state === "silent").length;
  const reporting = rows.filter((row) => row.state === "receiving").length;
  return (
    <ToolFold
      id="webhooks"
      title="Webhooks"
      description="Where vendors report to us, and when each last did."
      read={list.error ? "failed" : list.data ? "read" : "reading"}
      tone="agent"
      icon={WebhookIcon}
      value={
        broken > 0 ? (
          <Wrong>{broken} to fix</Wrong>
        ) : reporting === rows.length ? (
          "All reporting"
        ) : (
          `${rows.filter((row) => row.state !== "not_set_up").length} of ${rows.length} set up`
        )
      }
      chip={broken > 0 ? "Look" : null}
      owed={broken > 0}
      done={rows.length > 0 && reporting === rows.length}
    >
      {/* A later read that fails leaves the rows: one may be open with a vendor's key typed into it. */}
      {list.data && <ReadAgainFailed className="mb-4" what="The webhooks did not refresh." read={list} />}
      {!list.data ? (
        list.error ? (
          <ProblemNotice error={list.error} what="The webhooks did not load." onRetry={() => void list.refetch()} />
        ) : (
          <Skeleton rows={4} />
        )
      ) : (
        <ul className="divide-y divide-line" aria-label="Webhooks">
          {rows.map((row) => {
            const open = openKey === row.key;
            return (
              <li key={row.key} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 basis-full sm:flex-1 sm:basis-56">
                    <p className="text-body font-emphasis text-ink">{row.name}</p>
                    <p className="text-meta text-ink-muted">{heard(row)}</p>
                  </div>
                  {/* On a phone the state and the button share the line under the name, on every row. */}
                  <span className="mr-auto sm:mr-0">
                    <StatusPill tone={stateOf(row.state).tone}>{stateOf(row.state).text}</StatusPill>
                  </span>
                  <button
                    type="button"
                    className={SECONDARY_BUTTON_SM}
                    aria-expanded={open}
                    aria-label={`${open ? "Close" : "Open"} ${row.name}`}
                    onClick={() => setOpenKey(open ? null : row.key)}
                  >
                    {open ? "Close" : "Open"}
                  </button>
                </div>
                {open && <Webhook row={row} />}
              </li>
            );
          })}
        </ul>
      )}
    </ToolFold>
  );
}

function heard(row: VendorWebhook): string {
  if (!row.heard_known) return "The record could not be read.";
  if (row.last_received_at) return `Last heard ${formatIST(row.last_received_at)}`;
  return row.state === "not_set_up" ? row.purpose : "Never heard from.";
}

function Webhook({ row }: { row: VendorWebhook }) {
  // The API host is this deployment's own unless the platform was told its public address.
  const address = `${row.base ?? API_BASE}${row.path}`;
  return (
    <div className="mt-3 space-y-4 border-l-2 border-line pl-3">
      {row.missing.length > 0 && (
        <div>
          <p className="text-body text-ink">Still to save</p>
          <ul>
            {row.missing.map((key) => (
              <li key={key}>
                <Link href={configFindHref(key)} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL} font-mono text-meta!`}>
                  {key}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {row.last_refused_at && (
        <p className="text-body text-ink">
          Last refused {formatIST(row.last_refused_at)}.{" "}
          <span className="text-ink-muted">{row.last_refused_why}</span>
        </p>
      )}
      {row.quiet_since && (
        <p className="text-body text-ink">
          Nothing since {formatIST(row.quiet_since)}, though it owes us a report. Check that the webhook is on
          at the vendor.
        </p>
      )}
      {row.set_by === "press" && <ConnectResend again={row.missing.length === 0} />}
      <div>
        <p className={FIELD_LABEL}>Address</p>
        {row.set_by !== "automatic" && row.key !== "lead_sources" && row.key !== "plivo_ucc" ? (
          <CopyId id={address} label={`Copy the address for ${row.name}`} />
        ) : (
          <p className="font-mono text-meta [overflow-wrap:anywhere]">{address}</p>
        )}
        <p className="mt-1 text-meta text-ink-muted">{row.where}</p>
        {row.key === "plivo_ucc" && (
          <Link href="/admin/call-complaints" className={TEXT_ACTION}>
            Open Call complaints
          </Link>
        )}
      </div>
      {row.events.length > 0 && (
        <Why label={`${formatCountOf(row.events.length, "event")} to tick`}>
          <ul className="font-mono">
            {row.events.map((event) => (
              <li key={event} className="[overflow-wrap:anywhere]">
                {event}
              </li>
            ))}
          </ul>
        </Why>
      )}
      <Why>
        <p>{row.purpose}</p>
        {row.secret_key && (
          <p>
            Each report is checked with <span className="font-mono">{row.secret_key}</span>. It is never shown
            here.
          </p>
        )}
      </Why>
      {row.testable && <SelfTest row={row} />}
    </div>
  );
}

function SelfTest({ row }: { row: VendorWebhook }) {
  const test = useTestWebhook();
  const feedback = useActionFeedback(test, { errorDisplay: "inline" });
  return (
    <div className="space-y-2">
      <ActionButton
        variant="secondary-sm"
        // A tick only for a good answer; any other is said in words under the button.
        status={feedback.status === "success" && test.data?.outcome !== "ok" ? "idle" : feedback.status}
        pendingLabel="Testing"
        successLabel="It answered"
        onClick={() => feedback.run(row.key)}
      >
        Test the address
      </ActionButton>
      {test.data && !test.isPending && (
        <Answer at={test.submittedAt}>
          <p className="text-meta text-ink">{test.data.detail}</p>
          {test.data.outcome === "ok" && (
            <p className="text-meta text-ink-muted">
              This tests our side. Send the vendor&apos;s own test to check theirs.
            </p>
          )}
        </Answer>
      )}
      {test.error != null && <ProblemNotice error={test.error} />}
    </div>
  );
}

/** Resend is the one vendor whose webhook can be made for us. */
function ConnectResend({ again }: { again: boolean }) {
  const [fullAccessKey, setFullAccessKey] = useState("");
  useUnsavedGuard(fullAccessKey !== "");
  const connect = useConnectResend();
  // Never toasted: the toast's retry would hold the vendor key after this form is gone.
  const feedback = useActionFeedback(connect, { errorDisplay: "inline-only" });
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (connect.isPending) return;
        // A refused key stays in its box, to be put right or tried again.
        connect.mutate(fullAccessKey.trim() || null, { onSuccess: () => setFullAccessKey("") });
      }}
    >
      <label className="block space-y-1">
        <span className={FIELD_LABEL}>Resend key with Full access</span>
        <input
          type="password"
          autoComplete="off"
          className={FIELD}
          value={fullAccessKey}
          onChange={(event) => setFullAccessKey(event.target.value)}
        />
        <span className="block text-meta text-ink-muted">
          Used once and not kept. Delete it in Resend afterwards.
        </span>
      </label>
      {connect.error != null && <ProblemNotice error={connect.error} />}
      <ActionButton
        type="submit"
        variant="secondary-sm"
        status={feedback.status}
        pendingLabel="Connecting"
        successLabel="Connected"
      >
        {again ? "Connect again" : "Connect Resend"}
      </ActionButton>
      {connect.data && !connect.isPending && (
        <Answer at={connect.submittedAt}>
          <p className="text-meta text-ink">
            {connect.data.result === "created" ? "Made in Resend" : "Put right in Resend"}, and its secret is
            saved here.
          </p>
        </Answer>
      )}
    </form>
  );
}
