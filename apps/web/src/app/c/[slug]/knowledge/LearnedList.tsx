"use client";

import { useId, useState } from "react";

import { ShowAll } from "@/components/showAll";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useKbChunks } from "@/lib/api/kb";
import { useClientSession } from "@/lib/api/session";

/** Pieces shown before "Show all", so a 60-page file does not open as one wall. */
export const FIRST_SECTIONS = 12;

/**
 * WHAT ONE FILE TAUGHT THE AGENTS, read from the same pieces the agents are handed
 * (`GET /v1/kb/sources/{id}/preview`), each under the heading it sat under in the file. How many there
 * are is the server's (`UploadOut.facts_count`), the figure its card and page say.
 */
export function LearnedList({ sourceId, total }: { sourceId: string; total: number }) {
  const chunks = useKbChunks(useClientSession(), sourceId);
  const [all, setAll] = useState(false);
  const listId = useId();
  if (chunks.isLoading) return <Skeleton rows={Math.min(total, 4)} label="Loading what it learned" />;
  if (chunks.error || !chunks.data) {
    return <ProblemNotice what="What it learned did not load." error={chunks.error ?? new Error("No answer yet.")} onRetry={() => void chunks.refetch()} />;
  }
  const shown = all ? chunks.data : chunks.data.slice(0, FIRST_SECTIONS);
  return (
    <>
      <ol id={listId} className="divide-y divide-line" aria-label="What it learned">
        {shown.map((chunk, index) => {
          // A heading split over several pieces is printed once, above its first.
          const heading = chunk.section && chunk.section !== shown[index - 1]?.section ? chunk.section : null;
          return (
            <li key={chunk.idx} className="py-2.5 first:pt-0">
              {heading ? <p className="text-meta font-semibold text-ink-muted">{heading}</p> : null}
              <p className="whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">{chunk.body}</p>
            </li>
          );
        })}
      </ol>
      <ShowAll count={chunks.data.length} shown={FIRST_SECTIONS} all={all} onChange={setAll} listId={listId} />
    </>
  );
}
