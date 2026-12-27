"use client";

import { Inbox, RotateCcw } from "lucide-react";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { ProblemNotice, Skeleton, formatCount, formatIST } from "@/components/ui";
import type { IngestActivityItem, useIngestActivity } from "@/lib/api/leadSources";
import { deliveryProblem, deliveryRowKeys } from "@/lib/leadSourceRows";
import { lookup } from "@/lib/lookup";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

import { RowFold } from "./SourcesList";
import { sourceLabel } from "./sourceKinds";
import { StatusPill } from "@/components/console/statusPill";
import type { NoticeTone } from "@/components/ui";
import { wordsFor } from "@/lib/plainWords";

const OUTCOME_WORDS: Record<string, string> = {
  accepted: "Accepted",
  rejected: "Turned away",
  processing: "Working on it",
};

const OUTCOME_TONE: Record<string, NoticeTone> = {
  accepted: "ok",
  rejected: "stop",
  processing: "neutral",
};

/** Where "See Recent deliveries" lands. */
export const DELIVERIES_ID = "recent-deliveries";

type Row = { item: IngestActivityItem; key: string };

/**
 * EVERY DELIVERY WE RECEIVED, accepted or not — the only evidence that a form or an ad
 * account is actually reaching us.
 *
 * Loading is a skeleton and failure is a refusal, never "No deliveries yet": on a screen
 * someone opened to find out whether their form is reaching us, that sentence sends them
 * to change a working integration. Keys come from `deliveryRowKeys`, because two
 * deliveries can share an event key.
 */
export function DeliveryLog({
  activity,
  added = () => null,
}: {
  activity: ReturnType<typeof useIngestActivity>;
  /** "added 12 Dec" for a source of a kind there are two of (`addedWords`). */
  added?: (sourceId: string) => string | null;
}) {
  const deliveries = activity.data?.items;

  const columns: DataColumn<Row>[] = [
    {
      id: "source",
      header: "Source",
      sort: { value: ({ item }) => item.source },
      cell: ({ item }) => (
        <div className="min-w-0">
          <p className="font-semibold text-ink">{sourceLabel(item.source)}</p>
          {added(item.lead_source_id) ? (
            <p className="text-meta text-ink-muted">{added(item.lead_source_id)}</p>
          ) : null}
          {/* The sender's own id: a Meta `leadgen_id`, or our body digest for a form. It
              is what a client quotes when asking anyone about this lead. */}
          <RowFold title="Reference">
            <code className="break-all font-mono">{item.event_key}</code>
          </RowFold>
        </div>
      ),
    },
    {
      id: "outcome",
      header: "Outcome",
      sort: { value: ({ item }) => item.outcome },
      flash: ({ item }) => item.outcome,
      cell: ({ item }) => (
        <div className="max-w-xs space-y-1">
          <StatusPill
            tone={lookup(OUTCOME_TONE, item.outcome) ?? "neutral"}
          >
            {wordsFor(OUTCOME_WORDS, item.outcome)}
          </StatusPill>
          {item.error && <p className="text-meta text-danger">{deliveryProblem(item.error)}</p>}
          {/* SERVER-derived: only the server knows which reasons the re-drive acts on. */}
          {item.recoverable && (
            <p className="flex items-center gap-1 text-meta text-ink-muted">
              <RotateCcw className="h-3 w-3 shrink-0" aria-hidden />
              Can be fetched. Use “Recover unread leads” in Meta setup.
            </p>
          )}
        </div>
      ),
    },
    {
      id: "retries",
      header: "Sent again",
      align: "right",
      hideBelow: "sm",
      sort: { value: ({ item }) => item.deduplicated, kind: "number" },
      // A dash, not a zero: "zero retries" reads like a problem.
      cell: ({ item }) => (
        <span className="tabular-nums text-ink-muted">
          {item.deduplicated > 0 ? formatCount(item.deduplicated) : "—"}
        </span>
      ),
    },
    {
      id: "last",
      header: "Last seen",
      align: "right",
      sort: { value: ({ item }) => item.last_at, kind: "time", first: "desc" },
      cell: ({ item }) => (
        <span className="whitespace-nowrap text-meta text-ink-faint">{formatIST(item.last_at)}</span>
      ),
    },
  ];

  const turnedAway = deliveries?.filter((item) => item.outcome === "rejected").length ?? 0;
  return (
    <FoldSection
      id={DELIVERIES_ID}
      title="Recent deliveries"
      tone="settings"
      icon={Inbox}
      value={
        deliveries
          ? deliveries.length === 0
            ? "None yet"
            : `${formatCount(deliveries.length)} ${deliveries.length === 1 ? "delivery" : "deliveries"}`
          : activity.isLoading
            ? undefined
            : NOT_LOADED()
      }
      aside={turnedAway > 0 ? `${formatCount(turnedAway)} turned away` : undefined}
    >
      {activity.isLoading ? (
        <div className="max-sm:min-h-146">
          <Skeleton rows={6} />
        </div>
      ) : !deliveries ? (
        <ProblemNotice
          what="Your recent deliveries did not load."
          error={activity.error ?? new Error("Your recent deliveries did not load.")}
          onRetry={() => activity.refetch()}
        />
      ) : deliveries.length ? (
        <DataTable
          label="Every delivery we received"
          rows={deliveryRowKeys(deliveries).map(([item, key]) => ({ item, key }))}
          columns={columns}
          getRowId={(row) => row.key}
        />
      ) : (
        <EmptyState illustration={<EmptySketch kind="deliveries" />} message="No deliveries yet. Every lead sent shows here." />
      )}
    </FoldSection>
  );
}
