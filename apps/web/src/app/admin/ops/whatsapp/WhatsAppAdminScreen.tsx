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
import { ChevronRight, Settings2, UserPlus, Webhook as WebhookIcon } from "lucide-react";

import { sentenceCase } from "@/components/admin/kit";
import { WaitingTable } from "@/components/arc/waiting";
import { ChecklistRows, type ChecklistRow } from "@/components/console/checklist";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { CopyButton } from "@/components/interior/copy-button";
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
import { lastCallWords } from "@/app/admin/lastCall";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { configHref } from "@/app/admin/ops/config/configSections";
import { limitLabel, qualityLabel, useAdminWhatsApp, type AdminWhatsApp } from "@/lib/api/whatsapp";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { API_BASE } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";

import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { ROW_END, ROW_LINE, ROW_LIST, ROW_NAME, ROW_WORDS } from "../OpenRow";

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

  return (
    <PageStack>
      <CampaignTop list />
      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : report.isPending ? (
        <>
          <Panel>
            <WaitingTable rows={3} columns={4} label="Reading clients' WhatsApp numbers" />
          </Panel>
          <Panel><Skeleton rows={3} /></Panel>
        </>
      ) : report.isError ? (
        <Panel>
          <ReadFailure error={report.error} what="Clients' WhatsApp did not load." onRetry={() => void report.refetch()} />
        </Panel>
      ) : data ? (
        <>
          {rows.length === 0 ? (
            <Panel>
              <EmptyState
                align="start"
                message="No client has connected WhatsApp yet."
                hint="A client connects its own number on its Integrations page."
              />
            </Panel>
          ) : (
            <ul className={ROW_LIST} aria-label="Clients' WhatsApp numbers">
              {rows.map((row) => (
                <NumberRow key={row.account.id} {...row} />
              ))}
            </ul>
          )}
          {/* These follow a card with no tabs over them, so Open all goes under the rows. */}
          <div className={OPEN_ALL_UNDER}>
            <FoldGroup rows className={EVEN_ROWS}>
              <MetaSetUp data={data} />
              <NewThisWeek used={data.week_count} limit={data.weekly_limit} />
              <Webhook data={data} connected={connected} />
            </FoldGroup>
          </div>
        </>
      ) : null}
    </PageStack>
  );
}

/** Our own side of it. What ended or is missing is on the folded row: nobody opens a row that looks fine. */
function MetaSetUp({ data }: { data: AdminWhatsApp }) {
  const rows = setupRows(data);
  const ready = rows.filter((row) => row.status === "done").length;
  const missing = rows.filter((row) => row.status === "not_started" && row.id !== "graph").length;
  const version = rows.find((row) => row.id === "graph")?.status;
  const chip =
    version === "blocked"
      ? "API version ended"
      : missing > 0
        ? `${formatCount(missing)} missing`
        : version === "not_started"
          ? "API version ending"
          : null;
  return (
    <FoldSection
      id="whatsapp-setup"
      title="Our Meta set-up"
      tone="agent"
      icon={Settings2}
      value={
        <RowValue chip={chip} tone={version === "blocked" ? "stop" : "warn"}>
          {formatCount(ready)} of {formatCount(rows.length)} ready
        </RowValue>
      }
      done={chip === null}
    >
      <RowBody>
        <ChecklistRows heading="WHYB Voice's Meta set-up" headingLevel={3} rows={rows} />
      </RowBody>
    </FoldSection>
  );
}

function NewThisWeek({ used, limit }: { used: number; limit: number }) {
  return (
    <FoldSection
      id="whatsapp-week"
      title="New clients this week"
      tone="compliance"
      icon={UserPlus}
      hint="Meta's limit on new businesses in any 7 days."
      value={
        <RowValue chip={used >= limit ? "Limit reached" : null} tone="stop">
          {formatCount(used)} of Meta&apos;s {formatCount(limit)}
        </RowValue>
      }
    >
      <WeeklyLimit used={used} limit={limit} />
    </FoldSection>
  );
}

function Webhook({ data, connected }: { data: AdminWhatsApp; connected: number }) {
  const quietFor = hoursSince(data.last_event_at);
  // A silence says something only while there is a number to hear about.
  const quiet = connected > 0 && (quietFor === null || quietFor > QUIET_HOURS);
  // This deployment's own API host, as on Payments: a written-in production address is wrong anywhere else.
  const callback = `${API_BASE}${data.callback_path}`;
  return (
    <FoldSection
      id="whatsapp-webhook"
      title="Webhook"
      tone="people"
      icon={WebhookIcon}
      hint="Meta tells us about template reviews, account problems and failed messages."
      value={
        <RowValue chip={quiet ? "Quiet" : null}>
          {data.last_event_at === null ? "Nothing received yet" : `Last heard ${lastCallWords(data.last_event_at)}`}
        </RowValue>
      }
      done={!quiet && data.last_event_at !== null}
    >
      <div className="space-y-3">
        <p className="text-body text-ink">
          {data.last_event_at === null ? "Nothing received yet." : `Last heard ${formatIST(data.last_event_at)}.`}
          {quiet ? " With numbers connected, that is longer than it should be." : ""}
        </p>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-meta text-ink-muted [overflow-wrap:anywhere]">
            <span className="block">Callback address</span>
            <Address url={callback} />
          </p>
          <CopyButton value={callback} label="Copy the callback address" />
        </div>
      </div>
    </FoldSection>
  );
}

function WeeklyLimit({ used, limit }: { used: number; limit: number }) {
  return (
    <div className="space-y-2">
      <div
        role="progressbar"
        aria-label="New WhatsApp connections in the last 7 days"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${formatCount(used)} of ${formatCount(limit)}`}
        className="h-1.5 max-w-md overflow-hidden rounded-full bg-ink/[0.07]"
      >
        <div
          className={`h-full origin-left rounded-full ${used >= limit ? "bg-danger" : "bg-brand"}`}
          style={{ transform: `scaleX(${limit > 0 ? Math.min(1, used / limit) : 0})` }}
        />
      </div>
      <p className="text-meta text-ink-muted">
        {used >= limit ? "Limit reached. " : ""}
        {formatCount(used)} of {formatCount(limit)} used.{" "}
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

/**
 * One client's number; the whole row opens the client. What is wrong with it is said under it, and the
 * three facts that only describe it (its daily limit, its key, its templates) behind the (i).
 */
function NumberRow({ client, account: a }: AccountRow) {
  const status = lookup(STATUS, a.status) ?? { text: "Disconnected", tone: "neutral" as const };
  const quality = qualityLabel(a.quality_rating);
  const notes = [
    // What callers see, only where it is not the client's own name.
    a.verified_name === client.name ? null : a.verified_name ? `Shown as ${a.verified_name}` : "Name not approved yet",
    a.setup_error && `Set-up: ${a.setup_error}`,
    a.account_alert && `Meta: ${a.account_alert}`,
    a.last_send_error && `Last failed send: ${a.last_send_error}`,
  ].filter(Boolean);
  const templates = a.templates_approved + a.templates_pending + a.templates_rejected;
  return (
    <li className={`relative ${ROW_LINE} hover:bg-ink/[0.02]`}>
      <div className="min-w-0 flex-1">
        <div className={ROW_WORDS}>
          <Link
            href={`/admin/tenants/${client.tenant_id}`}
            className={`${ROW_NAME} rounded-sm after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand sm:w-60`}
          >
            {client.name}
          </Link>
          <span className="min-w-0 text-body tabular-nums text-ink-muted max-sm:basis-full sm:flex-1">
            {a.display_phone_number ?? "No number yet"}
          </span>
          <span className="flex flex-wrap items-center gap-1.5">
            <StatusPill tone={status.tone}>{status.text}</StatusPill>
            {quality ? <StatusPill tone={quality.tone}>{quality.text}</StatusPill> : null}
            {a.token_state === "invalid" || a.token_state === "expiring" ? (
              <StatusPill tone={a.token_state === "invalid" ? "stop" : "warn"}>{a.token_state === "invalid" ? "Reconnect needed" : `Key ${keyLine(a)}`}</StatusPill>
            ) : null}
          </span>
          <span className={`${ROW_END} relative inline-flex items-center gap-1`}>
            {formatCountOf(templates, "template")}
            <InfoTip label={client.name} align="end">
              <p>Quality: {quality ? sentenceCase(quality.text.replace("Quality ", "")) : (a.quality_rating ?? "not rated yet")}.</p>
              {/* A tier Meta adds that `limitLabel` cannot read is shown as Meta sent it, not hidden. */}
              <p>Daily limit: {limitLabel(a.messaging_limit) ?? a.messaging_limit ?? "not set by Meta yet"}.</p>
              <p>Meta key: {keyLine(a)}.</p>
              <p>Templates: {templatesLine(a)}.</p>
            </InfoTip>
          </span>
        </div>
        {notes.length > 0 && <p className="mt-1 text-meta text-ink [overflow-wrap:anywhere]">{notes.join(" · ")}</p>}
      </div>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
    </li>
  );
}
