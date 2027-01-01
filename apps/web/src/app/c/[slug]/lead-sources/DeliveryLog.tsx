"use client";

import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { RotateCcw } from "lucide-react";
import { useState } from "react";

import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { FilterChip, ProblemNotice, Skeleton, formatCount, formatIST, type NoticeTone } from "@/components/ui";
import { ACTIVITY_LIMIT, type IngestActivityItem, type useIngestActivity } from "@/lib/api/leadSources";
import { deliveryProblem, deliveryRowKeys } from "@/lib/leadSourceRows";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";

import { sourceLabel } from "./sourceKinds";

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

/** A fold inside a row, for what only a technical person needs. */
function RowFold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group/fold text-meta text-ink-muted">
      <summary className="flex w-fit cursor-pointer select-none list-none items-center gap-1 rounded-sm hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-3 w-3 shrink-0 transition-transform duration-(--duration-fast) group-open/fold:rotate-90" />
        {title}
      </summary>
      {children}
    </details>
  );
}

/** Where "See Just arrived" lands. */
export const DELIVERIES_ID = "recent-deliveries";

/** What stands before "Show all": enough to see a test arrive. */
const FIRST = 5;

/**
 * EVERYTHING SENT TO US LATELY, accepted or not: the only evidence that a form or an ad account is
 * actually reaching us. It names the source and never a person, because the read holds none.
 *
 * Loading is a skeleton and failure is a refusal, never "nothing yet": on a screen someone opened to
 * find out whether their form is reaching us, that sentence sends them to change a working
 * integration. Keys come from `deliveryRowKeys`, because two deliveries can share an event key.
 */
export function DeliveryLog({
  activity,
  connected,
  added = () => null,
}: {
  activity: ReturnType<typeof useIngestActivity>;
  /** False for a business with no source, whose empty list would say nothing. */
  connected: boolean;
  /** "added 12 Dec" for a source of a kind there are two of (`addedWords`). */
  added?: (sourceId: string) => string | null;
}) {
  const [all, setAll] = useState(false);
  const [onlyAway, setOnlyAway] = useState(false);
  const deliveries = activity.data?.items;
  if (!connected && deliveries?.length === 0) return null;
  const turnedAway = deliveries?.filter((item) => item.outcome === "rejected").length ?? 0;
  const away = onlyAway && turnedAway > 0;
  // Each row says when it first came, so that is their order.
  const rows = deliveryRowKeys(deliveries ?? [])
    .filter(([item]) => !away || item.outcome === "rejected")
    .sort(([a], [b]) => Date.parse(b.first_at) - Date.parse(a.first_at));
  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <div id={DELIVERIES_ID} className="mt-2 scroll-mt-24">
      <Section
        title="Just arrived"
        action={turnedAway > 0 ? <FilterChip label="Turned away" count={turnedAway} active={away} onClick={() => setOnlyAway(!away)} /> : undefined}
      >
        {activity.isLoading ? (
          <Skeleton rows={6} />
        ) : !deliveries ? (
          <ProblemNotice
            what="What arrived did not load."
            error={activity.error ?? new Error("What arrived did not load.")}
            onRetry={() => activity.refetch()}
          />
        ) : deliveries.length === 0 ? (
          <Panel>
            <EmptyState illustration={<EmptySketch kind="deliveries" />} message="Nothing to show yet. Whatever is sent to us shows here." />
          </Panel>
        ) : (
          <>
            <ul aria-label="Just arrived" className="divide-y divide-line rounded-card border border-line bg-surface px-4 sm:px-5">
              {shown.map(([item, key]) => (
                <Arrival key={key} item={item} added={added(item.lead_source_id)} />
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 text-meta text-ink-muted">
              {rows.length > FIRST ? (
                <button type="button" className={TEXT_ACTION} aria-expanded={all} onClick={() => setAll(!all)}>
                  {all ? "Show fewer" : `Show all ${formatCount(rows.length)}`}
                </button>
              ) : null}
              {all && deliveries.length >= ACTIVITY_LIMIT ? `The latest ${formatCount(deliveries.length)} are listed.` : null}
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

function Arrival({ item, added }: { item: IngestActivityItem; added: string | null }) {
  const problem = deliveryProblem(item.error);
  return (
    <li className="flex items-start justify-between gap-3 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{sourceLabel(item.source)}</p>
        <p className="text-meta text-ink-muted">
          {formatIST(item.first_at)}
          {added ? ` · source ${added}` : null}
        </p>
        {item.deduplicated > 0 ? (
          <p className="text-meta text-ink-muted">
            {item.deduplicated === 1 ? "Sent again once" : `Sent again ${formatCount(item.deduplicated)} times`}, last seen {formatIST(item.last_at)}
          </p>
        ) : null}
        {problem ? <p className="mt-0.5 text-meta text-danger">{problem}</p> : null}
        {/* SERVER-derived: only the server knows which reasons the re-drive acts on. */}
        {item.recoverable ? (
          <p className="mt-0.5 flex items-center gap-1 text-meta text-ink-muted">
            <RotateCcw className="h-3 w-3 shrink-0" aria-hidden />
            Can be fetched. Use “Get them now” in Meta setup.
          </p>
        ) : null}
        {/* The sender's own id: a Meta `leadgen_id`, or our body digest for a form. It is what a
            client quotes when asking anyone about this one. */}
        <RowFold title="Reference">
          <code className="break-all font-mono">{item.event_key}</code>
        </RowFold>
      </div>
      <StatusPill tone={lookup(OUTCOME_TONE, item.outcome) ?? "neutral"}>{wordsFor(OUTCOME_WORDS, item.outcome)}</StatusPill>
    </li>
  );
}
