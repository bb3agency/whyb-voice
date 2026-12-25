"use client";

/**
 * NUMBER HEALTH: the answer rate of each number the account calls from, week by week, across
 * all its campaigns (`calls.from_e164`). A number whose last week fell sharply against its
 * own four weeks before, on enough calls in both, is flagged: carriers may be labelling it
 * as spam. Below the sample it says how many calls it is waiting for.
 */

import Link from "next/link";
import { PhoneOutgoing } from "lucide-react";

import { Sparkline } from "@/components/arc/sparkline";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { formatCount, formatCountOf, formatPhone } from "@/components/ui";
import type { NumberHealth } from "@/lib/api/accountImprove";
import { useClientRealm } from "@/lib/api/session";

import { percent } from "../ImproveCard";
import { AccountRow, Quiet, WithAccountImprove, useRowSays, type AccountCardProps } from "./shared";

export const NUMBER_HEALTH_TITLE = "Number health";

export function NumberHealthCard({ slug }: AccountCardProps) {
  const { href } = useClientRealm();
  const says = useRowSays(({ numbers: { numbers } }) => {
    if (numbers.length === 0) return { value: "No calls placed yet" };
    const dropped = numbers.filter((number) => number.dropped).length;
    const value = formatCountOf(numbers.length, "number");
    if (dropped > 0) return { value, chip: { tone: "warn", words: `${formatCount(dropped)} answered less` } };
    return numbers.some((number) => number.recent_rate !== null && number.baseline_rate !== null)
      ? { value: "No number has dropped", done: true }
      : { value: "Too few calls to judge" };
  });
  return (
    <AccountRow
      id="improve-numbers"
      tone="people"
      icon={PhoneOutgoing}
      says={says}
      title={NUMBER_HEALTH_TITLE}
      hint="How often people pick up each of your numbers."
      info="A sudden drop often means phones are flagging the number as spam."
    >
      <WithAccountImprove label="Reading how often your numbers are answered">
        {({ numbers }) => {
          if (numbers.numbers.length === 0) {
            return <Quiet>No calls placed from your numbers yet.</Quiet>;
          }
          // A drop needs both weeks measured: a number with a full last week and too few calls
          // before has nothing to have dropped against, which is not "has not dropped".
          const judged = numbers.numbers.filter((n) => n.recent_rate !== null && n.baseline_rate !== null);
          const flagged = numbers.numbers.filter((n) => n.dropped);
          return (
            <>
              {flagged.length > 0 ? (
                <p className="mb-3 text-body font-semibold text-ink">
                  {flagged.length === 1
                    ? "One number is being answered far less than before."
                    : `${flagged.length} numbers are being answered far less than before.`}
                </p>
              ) : judged.length === 0 ? (
                <p className="mb-3 text-meta text-ink-muted">
                  Too few calls to judge yet: each number needs {formatCount(numbers.min_recent_placed)} calls in
                  its last week and {formatCount(numbers.min_baseline_placed)} in the four weeks before.
                </p>
              ) : (
                <p className="mb-3 text-meta text-ink-muted">No number has dropped against its own weeks before.</p>
              )}
              <ul className="divide-y divide-line" aria-label="Your calling numbers">
                {numbers.numbers.map((n) => (
                  <NumberRow key={n.e164} number={n} />
                ))}
              </ul>
              {flagged.length > 0 && (
                <Link href={href(`/c/${slug}/phone-number`)} className={`${TEXT_ACTION_SM} -mx-2 -mb-1.5 mt-2 touch:-mb-3`}>
                  Open Phone numbers
                </Link>
              )}
            </>
          );
        }}
      </WithAccountImprove>
    </AccountRow>
  );
}

function NumberRow({ number: n }: { number: NumberHealth }) {
  // A week with no calls has no answer rate; drawn as 0% it was a fall that never happened.
  const rates = n.weeks.filter((w) => w.placed > 0).map((w) => w.answered / w.placed);
  const phone = formatPhone(n.e164);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-body font-semibold text-ink tabular-nums">{phone}</p>
        <p className="text-meta text-ink-muted tabular-nums">
          {n.recent_rate === null ? (
            `${formatCount(n.recent_placed)} ${n.recent_placed === 1 ? "call" : "calls"} last week`
          ) : (
            <>
              Last week {percent(n.recent_rate)}
              {n.baseline_rate !== null && <> · before {percent(n.baseline_rate)}</>}
            </>
          )}
        </p>
        {n.dropped && (
          <StatusPill tone="warn" className="mt-1">
            May be labelled spam
          </StatusPill>
        )}
      </div>
      <Sparkline
        values={rates}
        label={`Answer rate of ${phone}, by week`}
        summary={
          rates.length < 2
            ? `Answer rate of ${phone}, by week: not enough weeks with calls`
            : `Answer rate of ${phone}, by week: from ${percent(rates[0]!)} to ${percent(rates[rates.length - 1]!)}`
        }
        tone={n.dropped ? "neutral" : "brand"}
        className="w-24 shrink-0"
      />
    </li>
  );
}
