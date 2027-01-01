"use client";

/**
 * WHAT WORKS BEST: the campaign or line that reaches its goal clearly more often than the rest, only
 * when its calls say so (`account_improve.best_verdict`), in counts. Its button opens what it does
 * differently, each computed from the scripts and settings, and asks Pip to write one of them into
 * another campaign's or line's script; the draft waits there to be kept or discarded.
 */

import Link from "next/link";
import { useId, useState } from "react";
import { Trophy } from "lucide-react";

import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_LABEL, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, formatINR } from "@/components/ui";
import { holderOf, holderVersionsHref, type AccountImprove, type Difference, type HolderRow } from "@/lib/api/accountImprove";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { AskPipFix } from "../AskPipFix";
import { SectionHead, hoursWords, outOf } from "./shared";

export const BEST_TITLE = "What works best";

/** What is different about the best one, and what the button that carries it over says. */
const DIFFERENT: Record<Difference["kind"], { said: string; use: string }> = {
  opening_length: { said: "Opening line", use: "Use its opening line" },
  step_count: { said: "Steps in the script", use: "Use its steps" },
  calling_hours: { said: "Calling hours", use: "Use its calling hours" },
};
const wordsOf = (kind: Difference["kind"]) => DIFFERENT[kind] ?? { said: "Script", use: "Use what works" };

export function WorksBest({ slug, compare }: { slug: string; compare: AccountImprove["compare"] }) {
  const [open, setOpen] = useState(false);
  const best = compare.holders.find((holder) => holder.id === compare.best_id);
  if (!best) return null;
  const others = compare.holders.filter((holder) => holder.id !== best.id);
  const next = others.filter((holder) => holder.measured).sort((a, b) => b.answered - a.answered)[0];
  const first = compare.differences[0];
  return (
    <section aria-label={BEST_TITLE} className="space-y-3">
      <SectionHead>{BEST_TITLE}</SectionHead>
      <div data-place="garden" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-5">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface text-(--place)">
          <Trophy className="size-5.5" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{best.name}</h3>
          <p className="text-body text-ink-muted [overflow-wrap:anywhere]">
            {outOf(best.goals, best.answered)} calls reached the goal.
            {next ? ` ${next.name}: ${outOf(next.goals, next.answered)}.` : ""}
            {best.cost_per_goal_inr !== null ? ` ${formatINR(best.cost_per_goal_inr)} each.` : ""}
          </p>
        </div>
        {first && others.length > 0 ? (
          <button
            type="button"
            className={`${SECONDARY_BUTTON_SM} max-sm:w-full max-sm:justify-center`}
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            {wordsOf(first.kind).use}
          </button>
        ) : null}
      </div>
      {open ? <UseWhatWorks slug={slug} best={best} others={others} differences={compare.differences} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

function UseWhatWorks({
  slug,
  best,
  others,
  differences,
  onClose,
}: {
  slug: string;
  best: HolderRow;
  others: HolderRow[];
  differences: Difference[];
  onClose: () => void;
}) {
  const { session, href } = useClientRealm();
  const write = useWriteAccess(session, "leads:dispatch", `ask ${ASSISTANT_NAME} to rewrite a script`);
  const [targetId, setTargetId] = useState(others[0]?.id ?? "");
  const selectId = useId();
  // The one picked may have left the list since: the next one stands in, or the picker would go too.
  const target = others.find((holder) => holder.id === targetId) ?? others[0];
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title={`What ${best.name} does differently`}
      footer={
        <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="space-y-5">
        <dl className="divide-y divide-line">
          {differences.map((d) => (
            <div key={d.kind} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <dt className="text-body text-ink">{wordsOf(d.kind).said}</dt>
              <dd className="text-body text-ink">
                <b className="font-semibold">{hoursWords(d.best)}</b> <span className="text-ink-muted">others {hoursWords(d.others)}</span>
              </dd>
            </div>
          ))}
        </dl>
        {target ? (
          <div className="space-y-3">
            <div>
              <label htmlFor={selectId} className={FIELD_LABEL}>
                Use it on
              </label>
              <select id={selectId} className={FIELD} value={target.id} onChange={(event) => setTargetId(event.target.value)}>
                {others.map((holder) => (
                  <option key={holder.id} value={holder.id}>
                    {holder.name}
                  </option>
                ))}
              </select>
            </div>
            {differences.map((d) =>
              d.instruction ? (
                <AskPipFix
                  key={`${d.kind}-${target.id}`}
                  holder={holderOf(target)}
                  instruction={d.instruction}
                  label={wordsOf(d.kind).use}
                  variant="secondary-sm"
                  canWrite={write.allowed}
                  refusal={write.reason ?? undefined}
                  reviewHref={href(holderVersionsHref(slug, holderOf(target)))}
                />
              ) : target.kind === "campaign" ? (
                <Link key={d.kind} href={href(`/c/${slug}/campaigns/${encodeURIComponent(target.id)}`)} className={`${TEXT_ACTION} -mx-2`}>
                  Change the calling hours on {target.name}
                </Link>
              ) : null,
            )}
            <p className="text-meta text-ink-muted">{ASSISTANT_NAME} writes it, and you keep it or not.</p>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
