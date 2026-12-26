"use client";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { LIST_TABLE_NAMED, ListCard } from "@/components/console/listTools";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { NoticeBox, Skeleton, formatCount, formatCountOf } from "@/components/ui";
import {
  ALL_LANGUAGES,
  percentText,
  secondsText,
  speedLanguageName,
  useFleetReplySpeed,
  type WeekSpeed,
} from "@/lib/api/proof";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useKeptState } from "@/lib/keptState";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";

import { ReadFailure, Refused } from "@/components/admin/readFailure";

/** Where seven columns are read as lines instead: under Tailwind's `sm`. */
const PHONE = "(max-width: 639px)";
const WEEK_CHOICES = [4, 8, 12] as const;

function weekLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return date;
  const at = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return at.toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
}

const COLUMNS: DataColumn<WeekSpeed>[] = [
  { id: "week", header: "Week of", cell: (row) => weekLabel(row.week_start) },
  {
    id: "language",
    header: "Language",
    cell: (row) => (row.language === ALL_LANGUAGES ? "Every language" : speedLanguageName(row.language)),
  },
  { id: "calls", header: "Calls", align: "right", cell: (row) => formatCount(row.calls) },
  { id: "answered", header: "Answered", align: "right", cell: (row) => percentText(row.answered_share) ?? "None" },
  {
    id: "typical",
    header: "Usual wait",
    align: "right",
    cell: (row) => secondsText(row.reply_typical_ms) ?? "Not measured",
  },
  {
    id: "slow",
    header: "Slow wait",
    align: "right",
    cell: (row) => secondsText(row.reply_slow_ms) ?? "Too few calls",
  },
  {
    id: "length",
    header: "Average call",
    align: "right",
    hideBelow: "lg",
    cell: (row) => (row.average_call_s == null ? "None" : `${Math.round(row.average_call_s)} s`),
  },
];

/**
 * REPLY SPEED BY LANGUAGE (D-944): every client's calls per IST week, split Telugu / Hindi /
 * English and the rest — the figures a public quality page would show. Nothing public shows
 * them: the page says whether `public_quality_page_enabled` is on, and it is off until the
 * founder decides. Test calls are left out. `ops:manage`, like Response time.
 */
export function ReplySpeedScreen() {
  const [weeks, setWeeks] = useKeptState<number>("ops.reply-speed:weeks", 4);
  const access = useAdminAccess("ops:manage", "read the reply speed by language");
  const report = useFleetReplySpeed(weeks, useMayRead(access));
  const data = report.data;
  const phone = useMediaQuery(PHONE);
  const rows = data ? [...data.weeks].reverse() : [];
  // A week's first row carries a stronger rule, so the weeks read as groups. With one row to a
  // week there is nothing to group, and every row would carry it.
  const grouped = rows.some((row, i) => i > 0 && rows[i - 1].week_start === row.week_start);
  const weekStarts = new Set(grouped ? rows.filter((row, i) => i > 0 && rows[i - 1].week_start !== row.week_start) : []);

  useCopilotSurface({
    route: "/admin/ops/reply-speed",
    title: "Reply speed",
    realm: "admin",
    saves: "view",
    fields: [
      {
        id: "reply-speed-weeks",
        label: "Weeks",
        type: "select",
        value: String(weeks),
        options: WEEK_CHOICES.map((choice) => ({ value: String(choice), label: `${choice} weeks` })),
      },
    ],
    facts: data
      ? [
          { key: "clients", label: "Clients with calls", value: String(data.clients) },
          { key: "public", label: "Public page switched on", value: data.public_page_enabled ? "yes" : "no" },
          {
            key: "this_week",
            label: "This week's usual wait per language",
            value:
              data.weeks
                .filter((w) => w.week_start === data.weeks[data.weeks.length - 1]?.week_start)
                .map((w) => `${w.language}: ${secondsText(w.reply_typical_ms) ?? "not measured"}`)
                .join("; ") || "no calls",
          },
        ]
      : [{ key: "report", label: "The report", value: report.error ? "could not be read" : "still loading" }],
    apply: (items) => {
      const chosen = Number(asText(items.find((item) => item.field_id === "reply-speed-weeks")?.value ?? ""));
      if ((WEEK_CHOICES as readonly number[]).includes(chosen)) setWeeks(chosen);
    },
  });

  return (
    <PageStack className="relative">
      <CampaignTop list />
      <PageTop status={data && !data.public_page_enabled ? <StatusPill tone="neutral">Not public</StatusPill> : undefined} />
      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : (
        <>
          {/* Level with the tabs where the page is wide enough for both. */}
          <div className="sm:w-fit xl:absolute xl:-top-13 xl:right-0">
            <SegmentedControl
              fill
              label="Weeks"
              value={String(weeks)}
              onValueChange={(value) => setWeeks(Number(value))}
              options={WEEK_CHOICES.map((choice) => ({ value: String(choice), label: `${choice} weeks` }))}
            />
          </div>
          {data?.public_page_enabled ? (
            <Panel>
              <NoticeBox tone="warn" title="Set to public, but no public page exists yet">
                <p>Nothing here is shown outside this console.</p>
              </NoticeBox>
            </Panel>
          ) : null}
          <div className="flex min-w-0 flex-col gap-3">
            {data && report.error == null && rows.length > 0 ? (
              <ListCard>
                {phone ? (
                  <PhoneWeeks rows={rows} />
                ) : (
                  <DataTable
                    label="Reply speed by week and language"
                    columns={COLUMNS}
                    rows={rows}
                    getRowId={(row) => `${row.week_start}:${row.language}`}
                    rowClassName={(row) => (weekStarts.has(row) ? "border-t-2 border-t-line" : "")}
                    className={LIST_TABLE_NAMED}
                  />
                )}
              </ListCard>
            ) : (
              <Panel>
                {report.error != null ? (
                  <ReadFailure
                    error={report.error}
                    what="The reply speed by language did not load."
                    onRetry={() => void report.refetch()}
                  />
                ) : !data ? (
                  <Skeleton rows={6} label="Loading reply speed by language" />
                ) : (
                  <EmptyState align="start" message="No calls in these weeks." />
                )}
              </Panel>
            )}
            {data ? (
              <p className="text-meta text-ink-muted">
                {formatCountOf(data.clients, "client")} had calls.
                {data.complete ? null : " Only the newest 100,000 calls were read."}
                <InfoTip label="These figures">
                  How fast agents answered, and how many calls, by week and language. Test calls are left out.
                </InfoTip>
              </p>
            ) : null}
          </div>
        </>
      )}
    </PageStack>
  );
}

/** The table on a phone: a week and language to each two lines, every figure with its name. */
function PhoneWeeks({ rows }: { rows: readonly WeekSpeed[] }) {
  return (
    <ul aria-label="Reply speed by week and language" className="divide-y divide-line">
      {rows.map((row) => (
        <li key={`${row.week_start}:${row.language}`} className="px-(--panel-x) py-3">
          <p className="flex items-baseline justify-between gap-3 text-body">
            <span className="font-semibold text-ink">
              {row.language === ALL_LANGUAGES ? "Every language" : speedLanguageName(row.language)}
            </span>
            <span className="shrink-0 text-ink-muted">{weekLabel(row.week_start)}</span>
          </p>
          <p className="mt-0.5 text-meta text-ink">
            Usual wait {secondsText(row.reply_typical_ms) ?? "not measured"}, slow{" "}
            {secondsText(row.reply_slow_ms) ?? "not known, too few calls"}
          </p>
          <p className="mt-0.5 text-meta text-ink-muted">
            {formatCountOf(row.calls, "call")}, {percentText(row.answered_share) ?? "none"} answered
            {row.average_call_s == null ? null : `, ${Math.round(row.average_call_s)} s on average`}
          </p>
        </li>
      ))}
    </ul>
  );
}
