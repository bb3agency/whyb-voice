"use client";

import type { ComponentProps, ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

import { ProblemNotice, Skeleton } from "@/components/ui";
import type { CallResults } from "@/lib/api/analytics";
import { say } from "@/lib/words/say";

import { FoldSection, NOT_LOADED } from "./campaigns/FoldSection";

/**
 * One of the dashboard's rows about how the calls of the chosen dates went
 * (`/v1/analytics/call-results`), with its waiting and its failure. `row` is what the row says and
 * holds once the figures are here.
 */
export function ResultsRow({
  results,
  row,
  ...section
}: Omit<ComponentProps<typeof FoldSection>, "value" | "aside" | "children"> & {
  results: UseQueryResult<CallResults>;
  row: (results: CallResults) => { value: ReactNode; aside?: string; inside: ReactNode };
}) {
  const notice = results.error ? (
    <ProblemNotice
      what={results.data ? say("These figures did not refresh.") : say("This did not load.")}
      error={results.error}
      onRetry={() => void results.refetch()}
    />
  ) : null;
  if (!results.data) {
    return (
      <FoldSection {...section} value={notice ? NOT_LOADED() : undefined}>
        {notice ?? <Skeleton rows={2} label={say("Loading")} />}
      </FoldSection>
    );
  }
  const { value, aside, inside } = row(results.data);
  return (
    <FoldSection {...section} value={value} aside={aside}>
      {notice ? <div className="mb-3">{notice}</div> : null}
      {inside}
    </FoldSection>
  );
}
