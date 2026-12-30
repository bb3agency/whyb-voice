"use client";

import Link from "next/link";
import { ChartPie, Tags } from "lucide-react";
import type { ReactNode } from "react";

import { Metric } from "@/components/console/metric";
import { Panel } from "@/components/console/panel";
import { WholeFigures } from "@/components/console/rowValue";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, Skeleton, StatusBadge, formatCount, formatCountOf, formatDuration, formatINR, shareText } from "@/components/ui";
import type { CampaignResults as Results, ContactOutcome } from "@/lib/api/campaigns";
import { useOwnWords } from "@/lib/api/ownWords";
import { capitalised, leadWords } from "@/lib/ownWords";
import { useStageLabel, useStageLabels } from "@/lib/api/leadStages";
import { goalReachedWords } from "@/lib/goalStage";
import { hasKey, lookup } from "@/lib/lookup";
import { outcomeLabel, sentimentWord } from "@/lib/callReview";
import { useClientRealm } from "@/lib/api/session";
import { formatWholeINR } from "@/lib/numberDisplay";
import { useFromHere } from "@/lib/useWayBack";

import { FoldSection } from "./FoldSection";

/** The outcome of one person, in the owner's words. Shared with the people table. */
export const OUTCOME_WORDS: Record<ContactOutcome, string> = {
  connected: "Spoke to the agent",
  no_answer: "No answer",
  busy: "Busy",
  voicemail: "Voicemail",
  failed: "Call failed",
  cut_short: "Cut short by us",
  do_not_call: "Do not call",
  calling: "Being called now",
  not_called: "Not called yet",
};

/** The same where a message plays and nobody speaks (D-1335). */
export function personOutcomeWords(outcome: ContactOutcome, plays: boolean): string {
  return plays && outcome === "connected" ? "Answered" : OUTCOME_WORDS[outcome];
}

/** The order outcomes are listed in: reached first, then the ways a call can miss. */
export const OUTCOME_ORDER: ContactOutcome[] = [
  "connected",
  "no_answer",
  "busy",
  "voicemail",
  "failed",
  "cut_short",
  "do_not_call",
  "calling",
  "not_called",
];

/** Under "Goal reached": who it is out of, and the people the reading could not place. */
function goalHint(goal: NonNullable<Results["goal"]>, answered: number): string {
  if (answered === 0) return "Fills in as people answer";
  const unsure = goal.unclear + goal.not_judged;
  return unsure > 0 ? `People who answered. ${formatCount(unsure)} unclear` : "People who answered";
}

type ResultsRead = { data: Results | undefined; isLoading: boolean; error: unknown; refetch: () => void };

/** Under each figure's name in "How it went": what it counts, in a sentence. */
function figureNotes(r: Results, reached: string): { label: string; note: string }[] {
  return [
    {
      label: "Picked up",
      note: r.tried
        ? `${formatCount(r.outcomes.connected ?? 0)} of ${formatCount(r.tried)} people called`
        : "Nobody has been called yet",
    },
    ...(r.goal
      ? [
          {
            label: "Campaign goal reached",
            note: `${formatCount(r.goal.reached)} of ${formatCount(r.people_answered)}. ${goalHint(r.goal, r.people_answered)}`,
          },
        ]
      : []),
    { label: "Interested", note: r.hot_leads ? `${formatCount(r.hot_leads)} ${reached}` : `None ${reached} yet` },
    { label: "Call-backs", note: "People who asked to be called at another time" },
    { label: "Opted out", note: r.opt_outs ? "Added to do-not-call, never called again by any campaign" : "Nobody asked to stop" },
    { label: "Average", note: `${formatCountOf(Math.round(r.talk_seconds / 60), "minute")} talked in all` },
    { label: "Spent", note: r.credits_spent_inr === null ? "Hidden for your role" : `${formatINR(r.credits_spent_inr)}, call-backs included` },
  ];
}

/**
 * THE CAMPAIGN'S HEADLINE FIGURES, a name and a number each: pick-ups, the goal when it has one,
 * leads, call-backs, opt-outs, the average call and the credit spent. What each counts is said in
 * "How it went" under them (`figureNotes`).
 *
 * Every figure is the server's (`GET /v1/campaigns/{id}/results`). Credit spent is the
 * server's NUMERIC string, formatted, never parsed (hard rule 7), and is absent for a role
 * that may not see billing.
 */
export function ResultFigures({ results }: { results: ResultsRead }) {
  if (results.isLoading) return <Skeleton rows={2} />;
  // `CampaignResults`, right under these, says that the one read of both failed.
  if (!results.data) return null;
  const r = results.data;
  return (
    <section
      aria-label="Campaign results"
      // One row where there is room; four and three (or three and three) below that; pairs on a phone,
      // where the odd one takes its line.
      className={`grid grid-cols-2 gap-2.5 max-md:[&>*:last-child:nth-child(odd)]:col-span-2 md:max-page-xl:grid-cols-12 md:max-page-xl:*:col-span-4 ${
        r.goal ? "md:max-page-xl:[&>*:nth-child(-n+4)]:col-span-3 page-xl:grid-cols-7" : "page-xl:grid-cols-6"
      }`}
    >
      <Metric label="Picked up" place="green" value={r.pickup_rate === null ? "—" : shareText(r.outcomes.connected ?? 0, r.tried)} />
      {r.goal && <Metric label="Campaign goal" place="rose" value={formatCount(r.goal.reached)} />}
      <Metric label="Interested" place="festival" value={formatCount(r.interested_leads)} />
      <Metric label="Call-backs" place="sea" value={formatCount(r.outcome_tags.call_back_booked ?? 0)} />
      <Metric label="Opted out" place="sunrise" value={formatCount(r.opt_outs)} />
      <Metric label="Average" place="evening" value={formatDuration(r.average_call_s)} />
      <Metric label="Spent" place="garden" value={r.credits_spent_inr === null ? "—" : formatWholeINR(r.credits_spent_inr)} />
    </section>
  );
}

/** The figures of a campaign that plays a message (D-1335): nobody spoke, so no goal, lead or opt-out. */
export function PlayedFigures({ results }: { results: ResultsRead }) {
  if (results.isLoading) return <Skeleton rows={2} />;
  if (!results.data) {
    return (
      <Panel>
        <ProblemNotice
          what="This campaign's results did not load."
          error={results.error ?? new Error("This campaign's results did not load.")}
          onRetry={() => results.refetch()}
        />
      </Panel>
    );
  }
  const r = results.data;
  const played = r.played ?? null;
  return (
    <section
      aria-label="Campaign results"
      className="grid grid-cols-2 gap-2.5 max-md:[&>*:last-child:nth-child(odd)]:col-span-2 md:grid-cols-5"
    >
      <Metric label="Picked up" place="green" value={r.pickup_rate === null ? "—" : shareText(r.outcomes.connected ?? 0, r.tried)} />
      <Metric label="Heard it all" place="rose" value={formatCount(played?.heard_all ?? 0)} />
      <Metric label="Hung up early" place="festival" value={formatCount(played?.hung_up_early ?? 0)} />
      <Metric label="Average" place="evening" value={formatDuration(played?.average_s ?? null)} />
      <Metric label="Spent" place="garden" value={r.credits_spent_inr === null ? "—" : formatWholeINR(r.credits_spent_inr)} />
    </section>
  );
}

/** The first two counts of a list, for a folded row: "131 spoke, 34 no answer". */
function firstTwo(rows: readonly { words: string; count: number }[]): string {
  return rows
    .filter((row) => row.count > 0)
    .slice(0, 2)
    .map((row) => `${formatCount(row.count)} ${row.words}`)
    .join(", ");
}

const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** The two outcomes somebody may have to act on, said first and in as few words as they take. */
const TO_ACT_ON: Record<string, (count: number) => string> = {
  call_back_booked: (count) => (count === 1 ? "call-back" : "call-backs"),
  needs_you: (count) => (count === 1 ? "needs you" : "need you"),
};

function outcomesLine(tags: readonly (readonly [string, number])[]): string {
  const rows = tags.map(([tag, count]) => ({
    act: hasKey(TO_ACT_ON, tag),
    count,
    words: lookup(TO_ACT_ON, tag)?.(count) ?? lowerFirst(outcomeLabel(tag) ?? tag),
  }));
  return firstTwo([...rows.filter((row) => row.act), ...rows.filter((row) => !row.act)]);
}

/**
 * WHAT THE CAMPAIGN ACHIEVED, broken down (FLOWS §5), one row each: how the calls ended, what they
 * led to and what people said, and the leads it made.
 *
 * The outcome list is a labelled count with a hairline bar for its share of the people
 * reached, the one encoding that helps here (which way the misses went); there is no
 * chart for a figure a number says.
 */
export function CampaignResults({
  slug,
  campaignId,
  results,
  action,
  steps,
  onSeeLeads,
}: {
  slug: string;
  campaignId: string;
  results: ResultsRead;
  /** Stands in the first row; under the reason when the results did not load. */
  action?: ReactNode;
  /** The steps the run goes through, at the foot of the first row. */
  steps?: ReactNode;
  /** Opens the Leads tab. */
  onSeeLeads: () => void;
}) {
  const { href } = useClientRealm();
  const from = useFromHere();
  const words = leadWords(useOwnWords());
  const stageLabel = useStageLabel();
  const reached = goalReachedWords(useStageLabels());
  if (results.isLoading) return <Skeleton rows={3} />;
  if (!results.data) {
    return (
      <Panel className="space-y-3">
        <ProblemNotice
          what="This campaign's results did not load."
          error={results.error ?? new Error("This campaign's results did not load.")}
          onRetry={() => results.refetch()}
        />
        {action}
      </Panel>
    );
  }
  const r = results.data;
  const tags = Object.entries(r.outcome_tags).sort((a, b) => b[1] - a[1]);
  const sentiment = Object.entries(r.sentiment).filter(([, n]) => n > 0);
  return (
    <>
      <FoldSection
        title="How it went"
        tone="results"
        icon={ChartPie}
        value={
          firstTwo(
            ENDED.map((o) => ({
              words: o === "connected" ? "spoke" : lowerFirst(OUTCOME_WORDS[o]),
              count: r.outcomes[o] ?? 0,
            })).sort((a, b) => b.count - a.count),
          ) || "Nobody called yet"
        }
      >
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
          <OutcomeBreakdown outcomes={r.outcomes} />
          <dl className="divide-y divide-line border-y border-line" aria-label="What each figure counts">
            {figureNotes(r, reached).map((row) => (
              <div key={row.label} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 py-2 text-body">
                <dt className="text-ink">{row.label}</dt>
                <dd className="text-ink-muted">{row.note}</dd>
              </div>
            ))}
          </dl>
        </div>
        {steps ? <div className="mt-6 border-t border-line pt-4">{steps}</div> : null}
        {action ? <div className="mt-4">{action}</div> : null}
      </FoldSection>

      <FoldSection
        title="Outcomes"
        tone="materials"
        icon={Tags}
        value={<WholeFigures>{outcomesLine(tags) || "None yet"}</WholeFigures>}
      >
        <div className="space-y-8">
          {tags.length === 0 && sentiment.length === 0 ? (
            <p className="text-body text-ink-muted">Nothing yet. Fills in as people answer.</p>
          ) : (
            <div className="space-y-4">
              {tags.length > 0 && (
                <dl className="gap-x-10 divide-y divide-line border-y border-line">
                  {tags.map(([tag, count]) => (
                    <div key={tag} className="flex items-baseline justify-between gap-3 py-2 text-body">
                      <dt className="text-ink">{outcomeLabel(tag)}</dt>
                      <dd className="tabular-nums text-ink-muted">{formatCount(count)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {sentiment.length > 0 && (
                <p className="text-meta text-ink-muted">
                  Mood:{" "}
                  {sentiment.map(([s, n]) => `${sentimentWord(s)} ${formatCount(n)}`).join(" · ")}
                </p>
              )}
            </div>
          )}
          <Answers results={r} />
          {r.recent_leads.length > 0 && (
            <Section title={`${capitalised(words.leads)} from this campaign`} headingLevel={3}>
              <ul className="divide-y divide-line border-y border-line">
                {r.recent_leads.map((lead) => (
                  <li key={lead.id} className="relative flex items-center justify-between gap-3 py-2.5 touch:py-3">
                    <Link
                      href={from(href(`/c/${slug}/leads/${lead.id}`))}
                      className="min-w-0 text-body font-emphasis text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
                    >
                      {lead.name?.trim() || "No name yet"}
                    </Link>
                    <StatusBadge value={lead.status} label={stageLabel(lead.status)} />
                  </li>
                ))}
              </ul>
              {r.interested_leads > r.recent_leads.length && (
                <p className="mt-2 text-meta text-ink-muted">
                  Showing {formatCount(r.recent_leads.length)} of {formatCount(r.interested_leads)}, goals reached first.
                </p>
              )}
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                <button type="button" className={TEXT_ACTION} onClick={onSeeLeads}>
                  All its {words.leads}
                </button>
                <Link href={href(`/c/${slug}/calls?campaign_id=${campaignId}`)} className={TEXT_ACTION}>
                  All its calls
                </Link>
              </p>
            </Section>
          )}
        </div>
      </FoldSection>

    </>
  );
}

/**
 * WHAT PEOPLE SAID (D-905): the agent's own outcomes and each choice the agent asks about,
 * counted over the people it spoke to. Each person counts once, by their latest answered
 * call (D-913), so a call-back does not count them twice. "Not given" is shown beside the
 * choices so a short list of answers is not read as everyone's answer.
 */
function Answers({ results }: { results: Results }) {
  const outcomes = results.business_outcomes;
  const fields = results.fields.filter((field) => field.values.some((v) => v.count > 0) || field.not_captured > 0);
  if (outcomes.length === 0 && fields.length === 0) return null;
  return (
    <Section
      title="What people said"
      headingLevel={3}
      info={<p>Each person counts once, by their latest answered call.</p>}
    >
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
        {outcomes.length > 0 && (
          <CountList
            title="How it ended, per person"
            rows={outcomes.map((o) => ({ key: o.key, label: o.label, count: o.count }))}
            rest={{ label: "None of these", count: results.business_outcomes_unset }}
          />
        )}
        {fields.map((field) => (
          <CountList
            key={field.key}
            title={field.label}
            rows={field.values.map((v) => ({ key: v.value, label: v.value, count: v.count }))}
            rest={{ label: "Not given", count: field.not_captured }}
          />
        ))}
      </div>
    </Section>
  );
}

function CountList({
  title,
  rows,
  rest,
}: {
  title: string;
  rows: { key: string; label: string; count: number }[];
  rest: { label: string; count: number };
}) {
  return (
    <div className="min-w-0 space-y-2">
      <h4 className="text-body font-semibold text-ink">{title}</h4>
      <dl className="divide-y divide-line border-y border-line">
        {rows.map((row) => (
          <div key={row.key} className="flex items-baseline justify-between gap-3 py-2 text-body">
            <dt className="min-w-0 break-words text-ink">{row.label}</dt>
            <dd className="shrink-0 tabular-nums text-ink-muted">{formatCount(row.count)}</dd>
          </div>
        ))}
        {rest.count > 0 && (
          <div className="flex items-baseline justify-between gap-3 py-2 text-body">
            <dt className="min-w-0 text-ink-muted">{rest.label}</dt>
            <dd className="shrink-0 tabular-nums text-ink-muted">{formatCount(rest.count)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/** The outcomes a call to a person can END in; "calling" and "not called" are progress. */
const ENDED: ContactOutcome[] = ["connected", "no_answer", "busy", "voicemail", "failed", "cut_short", "do_not_call"];

/** Each ended outcome's mark. Colour is never alone: every mark has its row and count. */
const OUTCOME_FILL: Record<ContactOutcome, string> = {
  connected: "bg-brand",
  no_answer: "bg-chart-neutral",
  busy: "bg-chart-neutral/70",
  voicemail: "bg-chart-neutral/45",
  failed: "bg-chart-warn",
  cut_short: "bg-chart-warn/60",
  do_not_call: "bg-chart-danger",
  calling: "bg-ink/10",
  not_called: "bg-ink/10",
};

/**
 * WHERE THE CALLS ENDED, as one bar of the people reached so far split by outcome, with
 * the labelled counts under it (data-visualization: part of a whole is one stacked bar,
 * not eight bars that each start at zero). People not yet called are not in it: they are
 * the progress panel's subject, and mixed in here they made "Not called yet" the longest
 * bar on a running campaign's results.
 */
function OutcomeBreakdown({ outcomes }: { outcomes: Record<string, number> }) {
  const rows = ENDED.map((outcome) => ({ outcome, count: outcomes[outcome] ?? 0 })).filter((row) => row.count > 0);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (total === 0) return <p className="text-body text-ink-muted">Nobody has been called yet.</p>;
  return (
    <div className="space-y-3">
      <div aria-hidden className="flex h-2.5 gap-px overflow-hidden rounded-full bg-ink/[0.06]">
        {rows.map((row) => (
          <span key={row.outcome} className={`h-full ${OUTCOME_FILL[row.outcome]}`} style={{ flexGrow: row.count, flexBasis: 0 }} />
        ))}
      </div>
      <dl className="divide-y divide-line border-y border-line">
        {rows.map((row) => (
          <div key={row.outcome} className="flex items-center justify-between gap-3 py-2 text-body">
            <dt className="flex items-center gap-2 text-ink">
              <span aria-hidden className={`size-2.5 shrink-0 rounded-[3px] ${OUTCOME_FILL[row.outcome]}`} />
              {OUTCOME_WORDS[row.outcome]}
            </dt>
            <dd className="tabular-nums text-ink-muted">
              {formatCount(row.count)}
              <span className="ml-2 inline-block w-10 text-right text-meta">{shareText(row.count, total)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
