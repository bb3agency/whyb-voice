"use client";

import Link from "next/link";
import { Moon } from "lucide-react";

import { SECONDARY_BUTTON_SM, formatCount } from "@/components/ui";
import type { Dashboard } from "@/lib/api/client";
import { say, sayWith } from "@/lib/words/say";

import { FoldSection } from "./campaigns/FoldSection";
import { HOME } from "./_ui/copy";

/**
 * Calls taken outside opening hours in the last 7 days. WHICH hours were used is said beside the
 * count, from the field the API sends for it (`after_hours_basis`): a count against the hours the
 * owner gave and one against our own 9am to 9pm must not read the same.
 */
export function AfterHours({
  count,
  basis,
  hoursHref,
}: {
  count: number;
  basis: Dashboard["after_hours_basis"];
  /** The hours question of the business's details, for the roles that may answer it. */
  hoursHref: string | undefined;
}) {
  const own = basis === "business_hours";
  return (
    <FoldSection
      id="captured-after-hours"
      title={say("Captured after hours")}
      tone="results"
      icon={Moon}
      value={
        own
          ? say("{n}, outside your opening hours", { n: formatCount(count) })
          : say("{n}, outside 9am to 9pm", { n: formatCount(count) })
      }
      aside={!own && hoursHref ? say("Hours not added") : undefined}
    >
      <p className="text-body text-ink">
        {sayWith("{part} in the last 7 days. {part2}", { part: <span className="font-semibold tabular-nums">{formatCount(count)}</span>, part2: <span className="text-ink-muted">{own ? HOME.afterHoursOwn : HOME.afterHoursDefault}.</span> })}
      </p>
      {!own && hoursHref ? (
        <Link href={hoursHref} className={`${SECONDARY_BUTTON_SM} mt-3`}>
          {HOME.afterHoursAdd}
        </Link>
      ) : null}
    </FoldSection>
  );
}
