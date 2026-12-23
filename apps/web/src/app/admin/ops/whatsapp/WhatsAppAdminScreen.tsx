"use client";

/**
 * Clients' WhatsApp, for the operator (D-784): whether WHYB Voice's Meta app is set up, how
 * many new clients Meta's weekly limit has left, when Meta last delivered a webhook, and
 * each client's numbers with their templates.
 *
 * The weekly limit is Meta's: 10 new business customers in a rolling 7 days until business
 * verification, app review and access verification are done, then 200
 * (embedded-signup/overview.md, read 15 Oct 2026). The count is ours (successful connects in
 * the audit log); WhatsApp Manager > Partner overview shows Meta's own.
 */

import Link from "next/link";
import { Fragment } from "react";

import { sentenceCase } from "@/components/admin/kit";
import { WaitingTable } from "@/components/arc/waiting";
import { ChecklistRows, type ChecklistRow } from "@/components/console/checklist";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { CopyButton } from "@/components/interior/copy-button";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
  formatISTDate,
  type NoticeTone,
} from "@/components/ui";
import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { configHref } from "@/app/admin/ops/config/configSections";
import { limitLabel, qualityLabel, useAdminWhatsApp, type AdminWhatsApp } from "@/lib/api/whatsapp";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { API_BASE } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";

import { ReadFailure, Refused } from "@/components/admin/readFailure";

/** A webhook silence longer than this, with clients connected, is worth a look. */
const QUIET_HOURS = 24;

function hoursSince(at: string | null | undefined): number | null {
  if (!at) return null;
  return (Date.now() - new Date(at).getTime()) / 3_600_000;
}

/** Days before Meta stops serving the pinned Graph version when the row asks for a move. */
const VERSION_WARNING_DAYS = 180;

/** Whether the Graph version we call has ended, is ending, or has long to go. */
function versionState(expires: string): Pick<ChecklistRow, "status" | "statusText"> {
  const on = formatISTDate(expires) ?? expires;
  const left = (new Date(expires).getTime() - Date.now()) / 86_400_000;
  if (left < 0) return { status: "blocked", statusText: `Ended ${on}` };
  // Amber, not the grey of "waiting": this one is ours to do.
  if (left < VERSION_WARNING_DAYS) return { status: "not_started", statusText: `Ends ${on}` };
  return { status: "done", statusText: `Served until ${on}` };
}

const APP_SETTINGS = configHref("integrations", { setting: "meta_app_id" });
const KEYS = (credential: string) => configHref("credentials", { credential });

function setupRows(data: AdminWhatsApp): ChecklistRow[] {
  const saved = (done: boolean): Pick<ChecklistRow, "status" | "statusText"> =>
    done ? { status: "done", statusText: "Saved" } : { status: "not_started", statusText: "Not saved" };
  return [
    {
      id: "app",
      label: "Meta app ID and Embedded Signup configuration",
      ...saved(data.configured),
      info: "Which Meta app every client connects through. Steps 1 and 3 of the WhatsApp set-up runbook say how to make one.",
      link: { href: APP_SETTINGS, label: "Open" },
    },
    {
      id: "secret",
      label: "Meta app secret",
      ...saved(data.app_secret_set),
      info: "Proves each message from Meta is really theirs, and finishes each client's sign-up.",
      link: { href: KEYS("meta_app_secret"), label: "Open" },
    },
    {
      id: "token",
      label: "Webhook verify token",
      ...saved(data.verify_token_set),
      info: "Meta asks for the same words when you give it the callback address under Webhooks.",
      link: { href: KEYS("whatsapp_webhook_verify_token"), label: "Open" },
    },
    {
      id: "graph",
      label: `Meta Graph API ${data.graph_version}`,
      ...versionState(data.graph_version_expires),
      info: "Every WhatsApp call uses this version. Move to a newer one, with its tests, well before this date.",
    },
    {
      id: "coexistence",
      label: "Coexistence for WhatsApp Business app users",
      status: data.coexistence ? "done" : "waiting",
      statusText: data.coexistence ? "On" : "Off until Meta confirms India",
      info: "Lets a client keep the WhatsApp Business app beside us. Off until Meta confirms it for Indian numbers and messages sent from the app can be shown.",
      link: { href: configHref("integrations", { setting: "whatsapp_coexistence_enabled" }), label: "Open" },
    },
  ];
}

/** An address that may only break after a slash, never inside a word. */
function Address({ url }: { url: string }) {
  return url.split(/(?<=\/)/).map((part, index) => (
    <Fragment key={index}>
      {part}
      <wbr />
    </Fragment>
  ));
}

export function WhatsAppAdminScreen() {
  const access = useAdminAccess("admin:tenants", "read clients' WhatsApp");
  const report = useAdminWhatsApp(useMayRead(access));
  const data = report.data;
  const accounts = data?.clients.flatMap((c) => c.accounts) ?? [];
  const quietFor = hoursSince(data?.last_event_at);
  const connected = accounts.filter((a) => a.status === "connected").length;

  useCopilotSurface({
    route: "/admin/ops/whatsapp",
    title: "Clients' WhatsApp",
    realm: "admin",
    fields: [],
    // Nothing here is editable: the screen reads.
    apply: () => undefined,
    facts: data
      ? [
          { key: "week", label: "New connections in the last 7 days", value: `${data.week_count} of ${data.weekly_limit}` },
          { key: "configured", label: "Meta app configured", value: data.configured ? "yes" : "no" },
          { key: "clients", label: "Clients with WhatsApp", value: String(data.clients.length) },
          { key: "connected", label: "Numbers connected", value: String(connected) },
          { key: "last_event", label: "Last heard from Meta", value: data.last_event_at ? formatIST(data.last_event_at) : "never" },
        ]
      : [],
  });

  const rows: AccountRow[] = data?.clients.flatMap((client) => client.accounts.map((account) => ({ client, account }))) ?? [];
  // This deployment's own API host, as on Payments: a written-in production address is wrong anywhere else.
  const callback = data ? `${API_BASE}${data.callback_path}` : "";

  return (
    <PageStack>
      <PageTop
        summaryPending={!access.refused && report.isPending && "3 numbers connected."}
        summary={
          <>
            {data ? (
              <>
                <b>{formatCountOf(connected, "number")}</b> connected.{" "}
              </>
            ) : null}
            Each client&apos;s own WhatsApp, connected through WHYB Voice&apos;s Meta app.
          </>
        }
      />
      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : report.isPending ? (
        <>
          <Panel>
            <WaitingTable rows={4} columns={6} label="Reading clients' WhatsApp numbers" />
          </Panel>
          <div aria-hidden>
            <PageColumns side={<Panel><Skeleton rows={6} /></Panel>}>
              <Panel><Skeleton rows={4} /></Panel>
            </PageColumns>
          </div>
        </>
      ) : report.isError ? (
        <Panel>
          <ReadFailure error={report.error} what="Clients' WhatsApp could not be read" onRetry={() => void report.refetch()} />
        </Panel>
      ) : data ? (
        <>
          {/* Full width: the table beside the set-up panel scrolled sideways. */}
          <Section panel title="Clients">
            {rows.length === 0 ? (
              <EmptyState
                align="start"
                message="No client has connected WhatsApp yet"
                hint="A client connects its own number on its Integrations page."
              />
            ) : (
              <DataTable
                label="Clients' WhatsApp numbers"
                rows={rows}
                getRowId={(row) => row.account.id}
                columns={COLUMNS}
                className="-mb-2"
              />
            )}
          </Section>
          <PageColumns
            side={
              <>
                <Section
                  panel
                  title="New clients this week"
                  description="Meta's limit on new businesses in any 7 days."
                >
                  <WeeklyLimit used={data.week_count} limit={data.weekly_limit} />
                </Section>
                <Section
                  panel
                  title="Webhooks"
                  description="Meta tells us about template reviews, account problems and failed messages."
                >
                  <div className="space-y-2">
                    <StatusPill
                      tone={
                        data.last_event_at === null
                          ? connected > 0
                            ? "warn"
                            : "neutral"
                          : quietFor !== null && quietFor > QUIET_HOURS && connected > 0
                            ? "warn"
                            : "ok"
                      }
                    >
                      {data.last_event_at === null ? "Nothing received yet" : `Last heard ${formatIST(data.last_event_at)}`}
                    </StatusPill>
                    <div className="flex items-start gap-2">
                      <p className="min-w-0 flex-1 text-meta text-ink-muted [overflow-wrap:anywhere]">
                        <span className="block">Callback address</span>
                        <Address url={callback} />
                      </p>
                      <CopyButton value={callback} label="Copy the callback address" />
                    </div>
                  </div>
                </Section>
              </>
            }
          >
            <Panel>
              <ChecklistRows heading="WHYB Voice's Meta set-up" headingLevel={2} rows={setupRows(data)} />
            </Panel>
          </PageColumns>
        </>
      ) : null}
    </PageStack>
  );
}

function WeeklyLimit({ used, limit }: { used: number; limit: number }) {
  return (
    <div className="space-y-2">
      <p className="text-body text-ink">
        <span className="text-figure tabular-nums">{formatCount(used)}</span>
        <span className="text-ink-muted"> of {formatCount(limit)} used</span>
      </p>
      <div
        role="progressbar"
        aria-label="New WhatsApp connections in the last 7 days"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${formatCount(used)} of ${formatCount(limit)}`}
        className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]"
      >
        <div
          className={`h-full origin-left rounded-full ${used >= limit ? "bg-danger" : "bg-brand"}`}
          style={{ transform: `scaleX(${limit > 0 ? Math.min(1, used / limit) : 0})` }}
        />
      </div>
      <p className="text-meta text-ink-muted">
        {used >= limit ? "Limit reached. " : ""}
        {limit <= 10 ? "Rises to 200 after Meta's verifications and app review." : "Meta's raised limit is in use."}
      </p>
    </div>
  );
}

type AccountRow = { client: AdminWhatsApp["clients"][number]; account: AdminWhatsApp["clients"][number]["accounts"][number] };

const STATUS: Record<string, { text: string; tone: NoticeTone }> = {
  connected: { text: "Connected", tone: "ok" },
  needs_attention: { text: "Needs attention", tone: "warn" },
  connecting: { text: "Setting up", tone: "neutral" },
};

/** "14 approved" first, and the counts that ask for something only where there are any. */
function templatesLine(a: AccountRow["account"]): string {
  return [
    `${formatCount(a.templates_approved)} approved`,
    a.templates_pending > 0 ? `${formatCount(a.templates_pending)} waiting` : null,
    a.templates_rejected > 0 ? `${formatCount(a.templates_rejected)} refused` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** How long the client's key to Meta lasts, in words that also fit inside a line. */
function keyLine(a: AccountRow["account"]): string {
  if (a.token_state === "invalid") return "reconnect needed";
  if (a.token_state === "expiring") return `ends ${formatISTDate(a.token_expires_at) ?? "soon"}`;
  return a.token_expires_at ? `until ${formatISTDate(a.token_expires_at)}` : "no end date from Meta";
}

const COLUMNS: DataColumn<AccountRow>[] = [
  {
    id: "client",
    header: "Client",
    width: "grow",
    cell: ({ client, account: a }) => (
      <div className="min-w-0">
        {/* One fact per line: joined with a separator, the narrow column wrapped right
            after it. */}
        <Link
          href={`/admin/tenants/${client.tenant_id}`}
          className="rounded-sm font-semibold text-ink [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {client.name}
        </Link>
        {a.verified_name === client.name ? null : (
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
            {a.verified_name ? `Shown as ${a.verified_name}` : "Name not approved yet"}
          </p>
        )}
        <p className="text-meta text-ink-muted tabular-nums">{a.display_phone_number ?? "No number yet"}</p>
        {/* The three columns that have no room in a narrow table; a phone's card lists them itself. */}
        <p className="mt-0.5 hidden text-meta text-ink-muted sm:max-xl:block">
          {limitLabel(a.messaging_limit) ?? a.messaging_limit ?? "No daily limit from Meta yet"}. Key:{" "}
          {keyLine(a)}. Templates: {templatesLine(a)}.
        </p>
        {(a.setup_error || a.account_alert || a.last_send_error) && (
          <p className="mt-0.5 text-meta text-ink">
            {[
              a.setup_error && `Set-up: ${a.setup_error}`,
              a.account_alert && `Meta: ${a.account_alert}`,
              a.last_send_error && `Last failed send: ${a.last_send_error}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
    ),
  },
  // Second, because whether the client is connected is what this page is opened for.
  {
    id: "status",
    header: "Status",
    width: "fit",
    cell: ({ account: a }) => {
      const status = lookup(STATUS, a.status) ?? { text: "Disconnected", tone: "neutral" as const };
      return <StatusPill tone={status.tone}>{status.text}</StatusPill>;
    },
  },
  {
    id: "quality",
    header: "Quality",
    width: "fit",
    cell: ({ account: a }) => {
      const quality = qualityLabel(a.quality_rating);
      return quality ? <StatusPill tone={quality.tone}>{sentenceCase(quality.text.replace("Quality ", ""))}</StatusPill> : (a.quality_rating ?? "Not rated yet");
    },
  },
  {
    id: "limit",
    header: "Daily limit",
    width: "fit",
    hideBelow: "xl",
    // A tier Meta adds that `limitLabel` cannot read is shown as Meta sent it, not hidden.
    cell: ({ account: a }) => limitLabel(a.messaging_limit) ?? a.messaging_limit ?? "Not set by Meta yet",
  },
  {
    id: "key",
    header: "Meta key",
    width: "fit",
    hideBelow: "xl",
    cell: ({ account: a }) =>
      a.token_state === "invalid" || a.token_state === "expiring" ? (
        <StatusPill tone={a.token_state === "invalid" ? "stop" : "warn"}>{sentenceCase(keyLine(a))}</StatusPill>
      ) : (
        sentenceCase(keyLine(a))
      ),
  },
  {
    id: "templates",
    header: "Templates",
    className: "sm:min-w-28",
    hideBelow: "xl",
    cell: ({ account: a }) => templatesLine(a),
  },
];
