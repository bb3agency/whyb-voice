"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { MailWarning } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { lastCallWords } from "@/app/admin/lastCall";
import { configHref } from "@/app/admin/ops/config/configSections";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { WriteFailure } from "@/app/admin/writeFailure";
import { sentenceCase } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  FIELD_INLINE,
  MonoValue,
  NoticeBox,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import {
  DEFAULT_WINDOW_DAYS,
  SEVERITY_MEANINGS,
  SEVERITY_ORDER,
  WINDOW_CHOICES,
  openCounts,
  recopyTargetsOf,
  severityLabel,
  severityTone,
  useAlerts,
  useRecopyRecording,
  type AlertEpisode,
  type AlertReport,
  type RecopyTarget,
} from "@/lib/api/alerts";
import { useMyWarnings, type AdminWarnings } from "@/lib/api/adminWarnings";
import { useKeptState } from "@/lib/keptState";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { viewAsHref } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";

import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { AlarmSteps } from "./AlarmSteps";
import { BESIDE_TABS, OpenRow, ROW_END, ROW_LIST, RowsFoot, SortRows } from "../OpenRow";
import { useClientRows } from "../useClientNames";
import { useOpenRows } from "../useOpenRows";

/**
 * Everything the platform has raised an alarm about, and whether any of it is still
 * happening — the console half of `GET /v1/ops/alerts` (D-591). The inbox gets only the
 * loudest kind (`apps/api/core/alarm_severity.py`); this board gets all of it.
 *
 * It is a report, with one per-call action:
 *
 * - Nothing is derived. "Open" is the server's `cleared_at === null` and "emailed" is the
 *   transport's own `emailed`. Deriving the second from the severity would paint a `page`
 *   whose SMTP failed — the most important row on the screen — as delivered.
 * - The counts come from `open_by_severity`, computed over the whole table, so "is
 *   anything broken" cannot change with the row limit; a truncated list says so.
 * - There is no acknowledge, snooze or mute. Each would hide a row while its condition
 *   carries on. An episode ends only when the condition stops
 *   (`workers/alerts.sweep_alert_clears`); a code that is too loud is fixed in
 *   `alarm_severity.py`, in a reviewed diff.
 * - A recording alarm names calls, and its row, once open, can ask for each one's recording to be
 *   copied again (D-808, D-809). That changes no row here: the episode ends when the sweep
 *   stops finding the calls.
 *
 * `ops:manage` (superadmin only) is asked of `GET /v1/admin/me` and gates the READ: the
 * screen is one GET, so a refused session gets the reason instead of a 403 that reads
 * like an outage.
 */
export function AlertsScreen() {
  const [days, setDays] = useKeptState("ops.alerts:days", DEFAULT_WINDOW_DAYS);
  const access = useAdminAccess("ops:manage", "read the platform's alerts");
  const report = useAlerts(days, useMayRead(access));
  // Error before data: a failed poll keeps the last answer, and its "nothing is happening"
  // would stand beside the error as if it were current.
  const data = report.error ? undefined : report.data;

  /*
   * `platform_alerts` carries no tenant_id, and `detail`/`ids` are redacted at the write
   * with the alert email's own function (`core/alert_records.py`, hard rule 6), so nothing
   * here is attributable to a client or quotes a caller. The window is the one writable
   * field, refused against the four declared options rather than sent as a value the
   * endpoint would 422.
   */
  useCopilotSurface({
    route: "/admin/ops/alerts",
    title: "Alerts",
    realm: "admin",
    saves: "view",
    fields: [
      {
        id: "alerts-window-days",
        label: "Window (days)",
        type: "select",
        value: String(days),
        options: WINDOW_CHOICES.map((choice) => ({
          value: String(choice),
          label: `Last ${windowLabel(choice)}`,
        })),
      },
    ],
    facts: access.refused
      ? [
          {
            key: "alerts",
            label: "The alert board",
            value: "withheld — this admin account may not read it",
          },
        ]
      : data
        ? [
            {
              key: "open",
              label: "Alarms still happening, by how loud they are",
              value:
                openCounts(data)
                  .map((row) => `${severityLabel(row.severity)}: ${row.total}`)
                  .join(", ") || "none",
            },
            {
              key: "unmailed",
              label: "Emailed-tier alarms still open that never actually emailed",
              value: String(data.open_unmailed_pages),
            },
            {
              key: "codes",
              label: "Alarm codes still happening",
              value:
                data.episodes
                  .filter((episode) => episode.cleared_at === null)
                  .map((episode) => episode.code)
                  .join(", ") || "none",
            },
            {
              key: "complete",
              label: "Did every episode in the window fit on this page",
              value: data.complete ? "yes" : "no, the list is truncated",
            },
          ]
        : [
            {
              key: "alerts",
              label: "The alert board",
              value: report.error ? "could not be read" : "still loading",
            },
          ],
    apply: (items) => {
      const window = items.find((item) => item.field_id === "alerts-window-days");
      if (window === undefined) return;
      const chosen = Number(asText(window.value));
      if (WINDOW_CHOICES.includes(chosen)) setDays(chosen);
    },
  });

  return (
    // The choice of window is pulled up onto the row of tabs over the page, and stands against this box.
    <PageStack className="relative">
      <CampaignTop list />
      {access.refused ? (
        // Instead of the board, never beside it: a window picker over a red box would
        // describe an outage where a permission is working as designed.
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : (
        <>
          <SegmentedControl
            fill
            label="Window"
            className={BESIDE_TABS}
            value={String(days)}
            onValueChange={(value) => setDays(Number(value))}
            options={WINDOW_CHOICES.map((choice) => ({
              value: String(choice),
              // The control is labelled "Window"; without "Last" all four fit across a phone.
              label: windowLabel(choice),
            }))}
          />
          {/* The row that must never be quiet: an alarm loud enough to email that did not
              email means the one mechanism that tells the operator failed. */}
          {data !== undefined && data.open_unmailed_pages > 0 && <NotEmailed count={data.open_unmailed_pages} />}

          {/* §52: in flight gets a skeleton; failed is the refusal and nothing else. */}
          {report.error != null ? (
            <Panel>
              <ReadFailure
                error={report.error}
                what="The platform's alerts did not load."
                onRetry={() => void report.refetch()}
              />
            </Panel>
          ) : !data ? (
            <Panel>
              <Skeleton rows={6} label="Loading the platform's alerts" />
            </Panel>
          ) : (
            <Board report={data} />
          )}
          <WhileEmailIsDown />
        </>
      )}
    </PageStack>
  );
}

function NotEmailed({ count }: { count: number }) {
  return (
    <section
      aria-label="Urgent alarms not emailed"
      className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface px-(--panel-x) py-3"
    >
      <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-danger-soft text-danger">
        <MailWarning className="size-4.25" />
      </span>
      <p className="min-w-0 flex-1 basis-44 text-body font-semibold text-ink">
        {formatCountOf(count, "urgent alarm")} {count === 1 ? "was" : "were"} not emailed{" "}
        <InfoTip label="Alarms not emailed">
          {count === 1 ? "It is" : "They are"} still happening. Their rows say &ldquo;Email not sent&rdquo;. Check that the
          alert mailbox is right and that mail is going out.
        </InfoTip>
      </p>
      <Link href={configHref("notifications", { setting: "alerts_email" })} className={SECONDARY_BUTTON_SM}>
        Check the mailbox
      </Link>
    </section>
  );
}

/** Why an urgent alarm could not go to WhatsApp if our email stopped now. */
const NO_WHATSAPP: Record<Exclude<AdminWarnings["alarm_backup"], "ready">, string> = {
  not_set_up: "Our WhatsApp is not set up.",
  not_sent: "The message is not sent to Meta yet.",
  waiting: "Meta has not approved the message yet.",
  refused: "Meta refused the message.",
  number_waiting: "Meta has not connected our number yet.",
  unread: "Meta did not answer just now.",
  no_number: "No admin has WhatsApp on.",
};

/** The other way out for urgent alarms, or what keeps it shut. */
function WhileEmailIsDown() {
  const warnings = useMyWarnings();
  if (warnings.error != null) {
    return <p className="text-meta text-ink-muted">Whether urgent alarms can go to WhatsApp did not load.</p>;
  }
  if (!warnings.data) return null;
  const state = warnings.data.alarm_backup;
  if (state === "ready") {
    return <p className="text-meta text-ink-muted">If our email goes down, urgent alarms go to the admins on WhatsApp.</p>;
  }
  return (
    <p className="text-meta text-ink-muted">
      If our email goes down, urgent alarms cannot go to WhatsApp. {lookup(NO_WHATSAPP, state) ?? "The reason is not known."}{" "}
      <Link href="/admin/balances" className={TEXT_ACTION}>
        Open WhatsApp set-up
      </Link>
    </p>
  );
}

/** "7 days", and "1 day" rather than "1 days". */
function windowLabel(days: number): string {
  return `${formatCount(days)} ${days === 1 ? "day" : "days"}`;
}

const PARTIAL_NOTE =
  "Too many alarms for one page. Showing the latest and loudest.";

type Sort = "loudest" | "times" | "newest" | "oldest";
const SORTS: Record<Sort, string> = {
  loudest: "Loudest first",
  times: "Most times first",
  newest: "Last seen first",
  oldest: "Longest quiet first",
};

/** The server's own order is the loudest first. */
function sorted(episodes: readonly AlertEpisode[], by: Sort): AlertEpisode[] {
  const rows = [...episodes];
  if (by === "times") rows.sort((a, b) => b.occurrences - a.occurrences);
  if (by === "newest") rows.sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at));
  if (by === "oldest") rows.sort((a, b) => Date.parse(a.last_seen_at) - Date.parse(b.last_seen_at));
  return rows;
}

/** The board, given a report that arrived — it cannot see `undefined`, so cannot claim from it. */
function Board({ report }: { report: AlertReport }) {
  const opened = useOpenRows();
  const [sort, setSort] = useState<Sort>("loudest");
  // Counted over the whole table, so a list cut short cannot change it.
  const happening = openCounts(report).filter((row) => row.total > 0);
  const total = happening.reduce((sum, row) => sum + row.total, 0);
  return (
    <div>
      {!report.complete && <p className="mb-3 text-meta text-warn">{PARTIAL_NOTE}</p>}
      {report.episodes.length === 0 ? (
        <Panel>
          <EmptyState
            align="start"
            message={
              <>
                No alarms in this window{" "}
                <InfoTip label="An empty board">
                  This is the platform&apos;s own record, so an empty board means nothing went off, not that nobody
                  looked.
                </InfoTip>
              </>
            }
          />
        </Panel>
      ) : (
        <ul
          className={ROW_LIST}
          // The window the SERVER answered for, not the one the control asked for.
          aria-label={`Every alarm still happening, then every other alarm in the last ${windowLabel(report.window_days)}`}
        >
          {sorted(report.episodes, sort).map((episode) => (
            <EpisodeRow
              key={episode.id}
              episode={episode}
              open={opened.has(episode.id)}
              onToggle={() => (opened.has(episode.id) ? opened.close(episode.id) : opened.open(episode.id))}
            />
          ))}
        </ul>
      )}
      <RowsFoot>
        <p>
          {total === 0
            ? report.episodes.some((episode) => episode.cleared_at === null)
              ? null
              : "Nothing is happening right now."
            : `Still happening: ${happening.map((row) => countOfKind(row.severity, row.total)).join(", ")}.`}{" "}
          <InfoTip label="How alarms are counted">
            <p>Each row is one problem, however often it came. Only urgent ones are emailed.</p>
            {SEVERITY_ORDER.map((severity) => (
              <p key={severity}>
                <span className="font-semibold text-ink">{severityLabel(severity)}:</span>{" "}
                {lookup(SEVERITY_MEANINGS, severity)}
              </p>
            ))}
            <p>An alarm counts as stopped once it has been quiet for an hour.</p>
          </InfoTip>
        </p>
        {report.episodes.length > 1 && (
          <SortRows value={sort} options={SORTS} onChange={setSort} className={FIELD_INLINE} />
        )}
      </RowsFoot>
    </div>
  );
}

/**
 * One alarm. Folded it says what it is, whether it is still happening, how often it came and when it was
 * last seen; an alarm still happening also says how loud it is, and an urgent one whether its email went.
 */
function EpisodeRow({ episode, open, onToggle }: { episode: AlertEpisode; open: boolean; onToggle: () => void }) {
  const happening = episode.cleared_at === null;
  const unsent = episode.severity === "page" && !episode.emailed;
  return (
    <OpenRow title={episode.headline ?? alarmWords(episode.code)} open={open} onToggle={onToggle} body={<EpisodeDetail episode={episode} />}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:flex-1">
        <StatusPill tone={happening ? severityTone(episode.severity) : "neutral"}>
          {happening ? "Still happening" : "Stopped"}
        </StatusPill>
        {happening ? <span className="text-meta text-ink-muted">{severityLabel(episode.severity)}</span> : null}
        {unsent ? (
          <span className={`text-meta font-semibold ${episode.whatsapp_sent_at ? "text-ink-muted" : "text-danger"}`}>
            {episode.whatsapp_sent_at ? "Sent on WhatsApp" : "Email not sent"}
          </span>
        ) : null}
      </div>
      <span className={`${ROW_END} sm:w-24`}>{formatCountOf(episode.occurrences, "time")}</span>
      <span className={`${ROW_END} max-sm:ml-auto sm:w-24`}>
        <span className="sr-only">Last seen </span>
        {lastCallWords(episode.last_seen_at)}
      </span>
    </OpenRow>
  );
}

/** Short forms a code writes in small letters. */
const SHORT_FORMS = /\b(ai|api|crm|dnc|fx|gst|id|ip|kb|kek|kyc|llm|otp|pg|pii|sla|sms|stt|tls|tts|ucc|url|wal)\b/gi;

/** An alarm's code as words: `kb_sync_stuck` is "KB sync stuck". */
function alarmWords(code: string): string {
  return sentenceCase(code).replace(SHORT_FORMS, (short) => short.toUpperCase());
}

function openLine(episode: AlertEpisode): string {
  return episode.cleared_at === null ? "Still happening" : `Stopped ${formatIST(episode.cleared_at)}`;
}

/** "5 to look at": the pill's own "Needs a look" does not take a number before it. */
function countOfKind(severity: string, total: number): string {
  return `${formatCount(total)} ${severity === "attention" ? "to look at" : severityLabel(severity).toLowerCase()}`;
}

function SeverityPill({ severity }: { severity: string }) {
  return <StatusPill tone={severityTone(severity)}>{severityLabel(severity)}</StatusPill>;
}

/**
 * Three states, not two: "Sent", "Not sent" for an alarm that should have been, and "Not
 * emailed" for a kind that was never going to be. Collapsing the last two would make every
 * ordinary `attention` row look like a delivery failure.
 */
function EmailState({ episode }: { episode: AlertEpisode }) {
  if (episode.emailed) return <span className="text-ink-muted">Sent {formatIST(episode.emailed_at)}</span>;
  if (episode.severity === "page")
    return (
      <span className="font-semibold text-danger">
        Not sent
        {episode.whatsapp_sent_at ? (
          <span className="font-normal text-ink-muted">. On WhatsApp {formatIST(episode.whatsapp_sent_at)}</span>
        ) : null}
      </span>
    );
  return <span className="text-ink-muted">Not emailed</span>;
}

function EpisodeDetail({ episode }: { episode: AlertEpisode }) {
  // `ids` is optional on the generated type (omitted when a call site passed none).
  const recopy = recopyTargetsOf(episode);
  // The calls listed below with their buttons are not printed here a second time as raw ids.
  const ids = Object.entries(episode.ids ?? {}).filter(
    ([key]) => recopy.length === 0 || !/^(tenant_id|call_id|call_\d+)$/.test(key),
  );
  const steps = episode.what_to_do ?? [];
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-line text-body">
        {steps.length > 0 && <DetailRow label="What to do" value={<AlarmSteps steps={steps} />} />}
        <DetailRow label="Kind" value={<SeverityPill severity={episode.severity} />} />
        {/* The code as it is: the runbook's alarm index is looked up by it. */}
        <DetailRow label="Code" value={<MonoValue className="break-all">{episode.code}</MonoValue>} />
        <DetailRow
          label="Where"
          value={
            <>
              <MonoValue>{episode.stage}</MonoValue>{" "}
              <span className="ml-2 text-ink-muted">{episode.service}</span>
            </>
          }
        />
        {recopy.length === 0 && typeof episode.ids?.tenant_id === "string" && (
          <DetailRow label="Client" value={<AlarmClient tenantId={episode.ids.tenant_id} />} />
        )}
        <DetailRow label="Times" value={formatCount(episode.occurrences)} />
        <DetailRow label="Started" value={formatIST(episode.first_seen_at, { year: true })} />
        <DetailRow label="Last seen" value={formatIST(episode.last_seen_at)} />
        <DetailRow label="Now" value={openLine(episode)} />
        <DetailRow label="Email" value={<EmailState episode={episode} />} />
        <DetailRow
          label="What happened"
          value={
            <>
              <span className="break-words">{episode.detail ?? "—"}</span>
              {ids.length > 0 && (
                <span className="mt-1 block break-words text-meta text-ink-muted">
                  {ids.map(([key, value]) => `${key}=${String(value)}`).join(" · ")}
                </span>
              )}
            </>
          }
        />
      </dl>
      {recopy.length > 0 && <RecopyActions targets={recopy} />}
    </div>
  );
}

/** Whose account the alarm is about: an id alone sent the operator looking through the client list. */
function AlarmClient({ tenantId }: { tenantId: string }) {
  const client = useClientRows()(tenantId);
  return (
    <Link href={`/admin/tenants/${tenantId}`} className="font-semibold underline underline-offset-2">
      {client?.name ?? "Open the client"}
    </Link>
  );
}

/**
 * The one action on this board (D-808): a recording alarm names calls, and each call's copy
 * can be asked for again, one button per call because the calls can belong to different
 * clients and each answer is about one call (D-809). The hourly sweep already re-copies every
 * missing call on its own; this is for an operator who has fixed the cause and will not wait
 * for the next hour.
 */
function RecopyActions({ targets }: { targets: RecopyTarget[] }) {
  const headingId = useId();
  const one = targets.length === 1;
  const clientOf = useClientRows();
  return (
    <section aria-labelledby={headingId} className="space-y-2 border-t border-line pt-4">
      <h3 id={headingId} className="text-body font-semibold text-ink">
        {one ? "Recording of this call" : `Recordings of ${formatCount(targets.length)} calls`}
      </h3>
      <p className="text-meta text-ink-muted">
        {one
          ? "Retried every hour. Copy it now if you fixed the cause."
          : "Retried every hour, soonest deleted first. Copy one now if you fixed the cause."}
      </p>
      <ul className="divide-y divide-line">
        {targets.map((target) => (
          <RecopyRow key={`${target.tenantId}/${target.callId}`} target={target} client={clientOf(target.tenantId)} />
        ))}
      </ul>
    </section>
  );
}

/**
 * One call's re-copy. The answer is the server's sentence, printed under the button, because
 * a refusal (already held, erased, deleted on the platform) is information, not a failure.
 */
function RecopyRow({
  target,
  client,
}: {
  target: RecopyTarget;
  /** Null while the directory has not named it; its id then stands in the link to its page. */
  client: { name: string; slug: string } | null;
}) {
  const recopy = useRecopyRecording();
  const recopyFeedback = useActionFeedback(recopy, { errorDisplay: "inline" });
  const callLabelId = useId();
  const answer = recopy.data;
  // Queued: it is on its way. Any other answer is final for this call, so there is nothing to press.
  const queued = answer?.outcome === "queued" || answer?.outcome === "already_queued";
  const final = answer !== undefined && !queued;
  const said = useArrivalFocus<HTMLDivElement>();
  return (
    <li className="space-y-2 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div id={callLabelId} className="min-w-0 text-meta">
          <p className="[overflow-wrap:anywhere]">
            <Link
              href={`/admin/tenants/${target.tenantId}`}
              className="font-semibold text-ink underline-offset-2 hover:underline"
            >
              {client?.name ?? `Client ${target.tenantId}`}
            </Link>
          </p>
          <p className="text-ink-muted [overflow-wrap:anywhere]">
            {client ? (
              // The client's console opens through the view-as start page, a whole page load.
              <a
                href={viewAsHref(client.slug, `/calls/${target.callId}`)}
                className="text-ink underline underline-offset-2"
              >
                Call <MonoValue>{target.callId}</MonoValue>
              </a>
            ) : (
              <>
                Call <MonoValue>{target.callId}</MonoValue>
              </>
            )}
          </p>
        </div>
        {final ? null : (
          <ActionButton
            variant="secondary-sm"
            status={recopyFeedback.status}
            aria-describedby={callLabelId}
            pendingLabel="Asking…"
            successLabel="Asked"
            waitingFor={queued ? "Queued" : null}
            onClick={() => recopy.mutate(target, { onSuccess: said.arrive })}
          >
            Copy recording again
          </ActionButton>
        )}
      </div>
      {answer && (
        <div ref={said.ref} role="status" tabIndex={-1} className="outline-none">
          <NoticeBox tone={answer.queued ? "ok" : "neutral"}>{answer.note}</NoticeBox>
        </div>
      )}
      {recopy.error && (
        <WriteFailure
          error={recopy.error}
          onRetry={() => recopyFeedback.run(target)}
          actionLabel="Copy recording again"
        />
      )}
    </li>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-ink">{value}</dd>
    </div>
  );
}
