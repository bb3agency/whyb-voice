"use client";

/**
 * COMPARE YOUR CAMPAIGNS: every campaign and line with calls in the window, side by side on
 * the figures their own Improve tabs use, the best one named once two or more have enough
 * answered calls and its goal rate clearly beats the rest (`account_improve.best_verdict`),
 * and what is measurably different about it (its opening's length, its step
 * count, its calling hours), each computed from the scripts and settings, never guessed.
 * "Use what works" asks Pip for a draft of another campaign's or line's script with that
 * difference named; the draft waits there for the owner to keep or discard.
 */

import Link from "next/link";
import { ChartNoAxesColumn } from "lucide-react";
import { useId, useState } from "react";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ANY_LENGTH_LABEL, FIELD, FIELD_LABEL, formatCount, formatINR } from "@/components/ui";
import {
  holderImproveHref,
  holderOf,
  holderVersionsHref,
  type AccountImprove,
  type Difference,
  type HolderRow,
} from "@/lib/api/accountImprove";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { wordsFor } from "@/lib/plainWords";

import { AskPipFix } from "../AskPipFix";
import { percent } from "../ImproveCard";
import { AccountRow, Quiet, WithAccountImprove, useRowSays, hoursWords, type AccountCardProps } from "./shared";

export const COMPARE_TITLE = "Compare campaigns";

const DIFFERENCE_WORDS: Record<Difference["kind"], string> = {
  opening_length: "Opening line",
  step_count: "Steps in the script",
  calling_hours: "Calling hours",
};

/** A kind the server has learned since this page was loaded is said by its own name. */
const differenceWords = (kind: Difference["kind"]): string => wordsFor(DIFFERENCE_WORDS, kind);

export function CompareCard({ slug }: AccountCardProps) {
  const says = useRowSays(({ compare, window_days }) => {
    const best = compare.holders.find((holder) => holder.id === compare.best_id);
    if (compare.holders.length === 0) return { value: `No calls in the last ${window_days} days` };
    if (best) return { value: `Best: ${best.name}, ${rate(best.goal_rate)} reach the goal` };
    return { value: compare.best_state === "too_close" ? "No clear best yet" : "Too few calls to say" };
  });
  return (
    <AccountRow
      id="improve-compare"
      tone="script"
      icon={ChartNoAxesColumn}
      says={says}
      title={COMPARE_TITLE}
      hint="Your campaigns and lines side by side, and what the best one does differently."
      info="Stopped early: the call ended before the last step of the script. A dash: too few calls to say."
    >
      <WithAccountImprove label="Comparing your campaigns">
        {(data) => <CompareBody slug={slug} data={data} />}
      </WithAccountImprove>
    </AccountRow>
  );
}

function rate(value: number | null): string {
  return value === null ? "—" : percent(value);
}

function CompareBody({ slug, data }: { slug: string; data: AccountImprove }) {
  const { href } = useClientRealm();
  const { compare, window_days } = data;
  if (compare.holders.length === 0) {
    return <Quiet>No campaign or line has calls in the last {window_days} days.</Quiet>;
  }
  const best = compare.holders.find((h) => h.id === compare.best_id) ?? null;
  const columns: DataColumn<HolderRow>[] = [
    {
      id: "name",
      header: "Campaign or line",
      width: "grow",
      cell: (h) => (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={href(holderImproveHref(slug, holderOf(h)))}
            className="font-emphasis underline-offset-2 hover:underline [overflow-wrap:anywhere] touch:relative touch:after:absolute touch:after:-inset-y-4 touch:after:inset-x-0 touch:after:content-['']"
          >
            {h.name}
          </Link>
          {h.id === compare.best_id && (
            <StatusPill tone="ok">Best</StatusPill>
          )}
        </span>
      ),
    },
    { id: "answered", header: "Answered", align: "right", cell: (h) => (h.kind === "campaign" ? rate(h.answer_rate) : "—") },
    { id: "stop", header: "Stopped early", align: "right", cell: (h) => rate(h.drop_off_share) },
    { id: "goal", header: "Own goal reached", align: "right", cell: (h) => rate(h.goal_rate) },
    { id: "early", header: `Hung up in ${compare.early_seconds} s`, align: "right", cell: (h) => rate(h.early_rate) },
    {
      id: "per-goal",
      header: "Per goal",
      align: "right",
      cell: (h) => (h.cost_per_goal_inr === null ? "—" : formatINR(h.cost_per_goal_inr)),
    },
  ];
  return (
    <>
      {best ? (
        <p className="mb-3 text-body text-ink">
          Best: <span className="font-semibold">{best.name}</span>, reaching its goal on {rate(best.goal_rate)} of{" "}
          {formatCount(best.answered)} answered calls.
        </p>
      ) : compare.best_state === "too_close" ? (
        <p className="mb-3 text-meta text-ink-muted">
          None stands out yet. Their goal rates are too close to call on these calls.
        </p>
      ) : (
        <p className="mb-3 text-meta text-ink-muted">
          Too few calls to name a best one yet: two or more need {formatCount(compare.min_answered)} answered
          calls each.
        </p>
      )}
      <DataTable
        label={`Your campaigns and lines, last ${window_days} days, most answered calls first`}
        columns={columns}
        rows={compare.holders}
        getRowId={(h) => h.id}
        rowClassName={(h) => (h.id === compare.best_id ? "bg-brand-soft/50" : "")}
      />
      {best && compare.differences.length > 0 && (
        <UseWhatWorks slug={slug} best={best} holders={compare.holders} differences={compare.differences} />
      )}
      {best && compare.differences.length === 0 && (
        <p className="mt-3 text-meta text-ink-muted">
          Its opening, steps and hours are like the others&apos;, so the difference is in what it says.
        </p>
      )}
    </>
  );
}

function UseWhatWorks({
  slug,
  best,
  holders,
  differences,
}: {
  slug: string;
  best: HolderRow;
  holders: HolderRow[];
  differences: Difference[];
}) {
  const { session, href } = useClientRealm();
  const write = useWriteAccess(session, "leads:dispatch", "ask Pip to rewrite a script");
  const others = holders.filter((h) => h.id !== best.id);
  const [targetId, setTargetId] = useState(others[0]?.id ?? "");
  const selectId = useId();
  // The one picked may have left the list since: the next one stands in, or the picker would go too.
  const target = others.find((h) => h.id === targetId) ?? others[0] ?? null;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <h3 className="text-body font-semibold text-ink">What {best.name} does differently</h3>
      <ul className="mt-2 space-y-1.5" aria-label={`What ${best.name} does differently`}>
        {differences.map((d) => (
          <li key={d.kind} className="text-meta text-ink">
            <span className="text-ink-muted">{differenceWords(d.kind)}:</span> {hoursWords(d.best)}; the others {hoursWords(d.others)}.
          </li>
        ))}
      </ul>
      {target && (
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor={selectId} className={FIELD_LABEL}>
              Use what works on
            </label>
            <select
              id={selectId}
              className={`${FIELD} max-w-sm`}
              value={target.id}
              onChange={(e) => setTargetId(e.target.value)}
            >
              {others.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          {differences.map((d) =>
            d.instruction ? (
              <div key={d.kind}>
                <p className="mb-1.5 text-meta text-ink-muted">
                  {ASSISTANT_NAME} drafts it; you keep or discard the draft.
                </p>
                <AskPipFix
                  key={`${d.kind}-${target.id}`}
                  holder={holderOf(target)}
                  instruction={d.instruction}
                  label={`Use what works: ${differenceWords(d.kind).toLowerCase()}`}
                  variant="secondary-sm"
                  canWrite={write.allowed}
                  refusal={write.reason ?? undefined}
                  reviewHref={href(holderVersionsHref(slug, holderOf(target)))}
                />
              </div>
            ) : target.kind === "campaign" ? (
              <Link
                key={d.kind}
                href={href(`/c/${slug}/campaigns/${encodeURIComponent(target.id)}`)}
                className={`${TEXT_ACTION_SM} ${ANY_LENGTH_LABEL} -mx-2 last:-mb-1.5 touch:last:-mb-3`}
              >
                Change the calling hours on {target.name}
              </Link>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
