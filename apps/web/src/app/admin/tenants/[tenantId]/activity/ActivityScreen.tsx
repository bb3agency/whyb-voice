"use client";

import { useState } from "react";

import { OffsetPager, PagedRows, StatusPill } from "@/components/admin/kit";
import { CopyButton } from "@/components/interior/copy-button";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatIST } from "@/components/ui";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { RowBody } from "@/components/console/rowValue";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { useTenant } from "@/lib/api/admin";
import {
  ACTIVITY_PAGE_SIZE,
  ACTOR_LABELS,
  useTenantActivity,
  type ActivityEntry,
  type ActorType,
} from "@/lib/api/adminAccount";
import { useRowSurface } from "@/app/c/[slug]/agents/rowSurface";
import { noFill } from "@/lib/copilot/types";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";

type ActorFilter = ActorType | "all";

const ACTOR_FILTERS: { value: ActorFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "admin", label: "Us" },
  { value: "user", label: "Client" },
  { value: "system", label: "Automatic" },
];

function isActorFilter(value: string): value is ActorFilter {
  return ACTOR_FILTERS.some((option) => option.value === value);
}

/** The operator's name when we have one, else the actor class: a bare uuid answers nothing. */
function who(entry: ActivityEntry): string {
  return entry.actor_label ?? lookup(ACTOR_LABELS, entry.actor_type) ?? entry.actor_type;
}

/**
 * Marks an act done from a view-as session (D-587): "the client did this" and "one of us did
 * this as the client" must never read as the same row. Warn tone for visibility, not suspicion.
 */
function ViewAsMark() {
  return (
    <span title="Done from a view-as session: one of us, acting inside the client's console">
      <StatusPill tone="warn">As the client</StatusPill>
    </span>
  );
}

/** The short names in the log's codes that are not words by themselves. */
const SHORT_NAMES: Record<string, string> = {
  auth: "Sign-in",
  dnc: "Do-not-call",
  dnc_list: "Do-not-call list",
  kb: "Knowledge",
  kb_fact: "Knowledge fact",
  kb_source: "Knowledge",
  kyc: "Identity check",
  kyc_record: "Identity check",
  ops: "Operations",
};

/** The three that every look at a client writes, whose own names say nothing to the reader. */
const LOOKS: Record<string, string> = {
  "admin.tenant_read": "Looked at this client",
  "admin.impersonation_read": "Looked at a page as the client",
  "admin.impersonation_started": "Opened view as client",
};

/** `agent.published` → "Agent published". No table of actions: a new one still reads as itself. */
export function actionWords(action: string): string {
  const look = lookup(LOOKS, action);
  if (look) return look;
  // A role or a change of one is written after a colon: `admin.member_role_changed:staff->owner`.
  const colon = action.indexOf(":");
  if (colon > 0) return `${actionWords(action.slice(0, colon))}: ${action.slice(colon + 1).replace("->", " to ")}`;
  const [subject = "", ...rest] = action.split(".");
  // "admin" only says that one of us did it, which is the column beside this one.
  if (subject === "admin" && rest.length > 0) return plainWords(rest.join("_"));
  return [lookup(SHORT_NAMES, subject) ?? plainWords(subject), ...rest.map((part) => part.replace(/_+/g, " "))].join(" ");
}

function onText(entry: ActivityEntry) {
  if (!entry.object_type) return "—";
  return (
    <>
      {lookup(SHORT_NAMES, entry.object_type) ?? plainWords(entry.object_type)}
      {/* The end of the id tells two rows apart; the whole of it is what a search needs. */}
      {entry.object_id && (
        <span className="ml-1 inline-flex items-center gap-1 whitespace-nowrap align-middle">
          <span className="font-mono" title={entry.object_id}>
            {entry.object_id.length > 8 ? `…${entry.object_id.slice(-6)}` : entry.object_id}
          </span>
          {entry.object_id.length > 8 && <CopyButton value={entry.object_id} label={`Copy the whole id ending ${entry.object_id.slice(-6)}`} />}
        </span>
      )}
    </>
  );
}

/*
 * No column sorts. The rows are one server page of a newest-first ledger, so reordering a
 * page in the browser would misstate the order of the trail.
 *
 * Below `sm` the Action cell carries the whole entry and the other columns drop out, so
 * a phone reads a stacked list instead of scrolling a 720px table sideways.
 */
const COLUMNS: DataColumn<ActivityEntry>[] = [
  {
    id: "at",
    header: "When",
    hideBelow: "sm", card: "none",
    className: "whitespace-nowrap text-meta text-ink-muted",
    cell: (entry) => formatIST(entry.at, { year: true }),
  },
  {
    id: "action",
    header: "Action",
    card: "block",
    cell: (entry) => (
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span title={entry.action} className="text-ink [overflow-wrap:anywhere]">{actionWords(entry.action)}</span>
          {entry.via_grant_id && <ViewAsMark />}
        </div>
        {entry.reason && <p className="mt-0.5 text-body text-ink-muted [overflow-wrap:anywhere]">“{entry.reason}”</p>}
        <p className="mt-1 text-meta text-ink-muted sm:hidden">
          {who(entry)} · {formatIST(entry.at, { year: true })}
        </p>
        {entry.object_type && (
          <div className="mt-0.5 text-meta text-ink-muted sm:hidden">On {onText(entry)}</div>
        )}
      </div>
    ),
  },
  {
    id: "who",
    header: "Who",
    hideBelow: "sm", card: "none",
    className: "text-meta text-ink-muted",
    cell: (entry) => who(entry),
  },
  {
    id: "on",
    header: "On",
    hideBelow: "sm", card: "none",
    className: "text-meta text-ink-muted",
    cell: (entry) => onText(entry),
  },
];

/**
 * What has been done to this account, and by whom, read from `audit_log` — the existing
 * hash-chained, append-only ledger — rather than a second history table that nobody could
 * verify. It answers WHO, WHAT, WHEN and, where our admin typed one, WHY, but not WHAT CHANGED:
 * the before-and-after of an act lives on the screen that performed it.
 */
export function ActivityScreen({ tenantId }: { tenantId: string }) {
  const [actorType, setActorType] = useState<ActorFilter>("all");
  const [offset, setOffset] = useState(0);
  const tenantQuery = useTenant(tenantId);
  const activity = useTenantActivity(tenantId, { offset, actorType });
  // The same question the page opened with, so a filter can say "3 of 30".
  const everyone = useTenantActivity(tenantId, { offset: 0, actorType: "all" }).data?.total;

  const page = activity.data;
  const entries = page?.entries ?? [];

  /*
   * Counts and action names, not rows. The actor labels are NOT declared: they name
   * WHYB Voice staff, and a colleague's name has no business in a model conversation.
   */
  useRowSurface({
    route: "/admin/tenants/{id}/activity",
    title: "Account activity",
    realm: "admin",
    fields: [],
    facts: [
      { key: "tenant_id", label: "Tenant id", value: tenantId },
      { key: "client", label: "Client", value: tenantQuery.data?.name ?? "could not be read" },
      {
        key: "total",
        label: "Audited acts recorded against this account, matching the current filter",
        value: page ? String(page.total) : activity.error ? "could not be read" : "still loading",
      },
      {
        key: "actions",
        label: "The action names on the page being read",
        value: entries.length
          ? Array.from(new Set(entries.map((entry) => entry.action))).join(", ")
          : "none",
      },
      {
        key: "view_as",
        label: "How many acts on this page were done from a view-as session",
        value: String(entries.filter((entry) => entry.via_grant_id).length),
      },
    ],
    apply: noFill,
  });

  function refilter(next: ActorFilter) {
    setActorType(next);
    // Offsets of one filtered set mean nothing in another.
    setOffset(0);
  }

  return (
    <RowBody className="space-y-3">
      <p className="text-body text-ink-muted [&_b]:font-semibold [&_b]:text-ink">
            {page && everyone !== undefined && everyone > 0 ? (
              <>
                <b>{formatCount(page.total)}</b>
                {actorType === "all" ? "" : ` of ${formatCount(everyone)}`} {everyone === 1 ? "act" : "acts"},
                newest first.{" "}
              </>
            ) : (
              "Everything done on this account, newest first. "
            )}
            <InfoTip label="the activity log">
              <p>
                This is the sealed activity log itself, so nothing on it
                can be edited or removed.
              </p>
              <p>
                &quot;As the client&quot; marks what one of us did from inside the client&apos;s console.
              </p>
              <p>
                It says who acted and what they did; what a change contained lives on the
                screen that made it.
              </p>
              <p>
                Each row is a link in a hash chain. The chain itself is verified from the ops
                switchboard, which reports any entry that has been altered since it was
                written.
              </p>
            </InfoTip>
      </p>
      <SegmentedControl
        label="Acts by"
        labels
        options={ACTOR_FILTERS}
        value={actorType}
        onValueChange={(value) => {
          if (isActorFilter(value)) refilter(value);
        }}
      />
      {activity.isLoading ? (
        <Skeleton rows={5} />
      ) : activity.error ? (
        /* "Nothing has been done to this account" is a claim about the record, and a
           failed read is not evidence for it. */
        <ProblemNotice what="The activity did not load." error={activity.error} onRetry={() => void activity.refetch()} />
      ) : entries.length === 0 ? (
        actorType === "all" ? (
          <EmptyState message="Nothing has been recorded against this account yet." />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-body text-ink-muted">Nothing matches this filter.</p>
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => refilter("all")}>
              Show everyone
            </button>
          </div>
        )
      ) : (
        <PagedRows busy={activity.isPlaceholderData}>
          <DataTable
            label="Account activity"
            rows={entries}
            columns={COLUMNS}
            getRowId={(entry) => entry.id}
            rowClassName={() => "align-top"}
          />
        </PagedRows>
      )}

      {page && page.total > entries.length && (
        <OffsetPager
          offset={page.offset}
          shown={entries.length}
          total={page.total}
          pageSize={ACTIVITY_PAGE_SIZE}
          busy={activity.isPlaceholderData}
          onOffset={setOffset}
          previousLabel="Newer"
          nextLabel="Older"
        />
      )}
    </RowBody>
  );
}
