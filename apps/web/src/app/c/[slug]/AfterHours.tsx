"use client";

import Link from "next/link";
import type { UseQueryResult } from "@tanstack/react-query";
import { Moon } from "lucide-react";

import { SECONDARY_BUTTON_SM, formatCount } from "@/components/ui";
import type { CallResults } from "@/lib/api/analytics";
import { say, sayWith } from "@/lib/words/say";

import { ResultsRow } from "./ResultsRow";
import { HOME } from "./_ui/copy";

/**
 * Calls taken outside opening hours on the dates chosen. WHICH hours were used is said beside the
 * count, from the field the API sends for it (`after_hours_basis`): a count against the hours the
 * owner gave and one against our own 9am to 9pm must not read the same.
 */
export function AfterHours({
  results,
  hoursHref,
}: {
  results: UseQueryResult<CallResults>;
  /** The hours question of the business's details, for the roles that may answer it. */
  hoursHref: string | undefined;
}) {
  return (
    <ResultsRow
      id="captured-after-hours"
      title={say("Captured after hours")}
      tone="results"
      icon={Moon}
      results={results}
      row={({ after_hours, after_hours_basis }) => {
        const own = after_hours_basis === "business_hours";
        const n = formatCount(after_hours);
        return {
          value: own ? say("{n}, outside your opening hours", { n }) : say("{n}, outside 9am to 9pm", { n }),
          aside: !own && hoursHref ? say("Hours not added") : undefined,
          inside: (
            <>
              <p className="text-body text-ink">
                {sayWith("{part} on these dates. {part2}", {
                  part: <span className="font-semibold tabular-nums">{n}</span>,
                  part2: <span className="text-ink-muted">{own ? HOME.afterHoursOwn : HOME.afterHoursDefault}.</span>,
                })}
              </p>
              {!own && hoursHref ? (
                <Link href={hoursHref} className={`${SECONDARY_BUTTON_SM} mt-3`}>
                  {HOME.afterHoursAdd}
                </Link>
              ) : null}
            </>
          ),
        };
      }}
    />
  );
}
