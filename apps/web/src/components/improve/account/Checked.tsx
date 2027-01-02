"use client";

/**
 * WHAT WAS CHECKED AND ASKS NOTHING: a chip each, opening what stands behind it. A chip carries the
 * tick only when its check really ran and found nothing; one that is waiting for more calls, or that
 * holds something to read, says so by its own mark.
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  ChartNoAxesColumn,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Hourglass,
  IndianRupee,
  MessageCircleQuestion,
  Phone,
  Sparkles,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";

import { Sparkline } from "@/components/arc/sparkline";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatINR, formatISTDate, formatPhone, hasNonZeroDigit } from "@/components/ui";
import {
  PAST_WEEKS,
  companyTrainingHref,
  holderImproveHref,
  holderOf,
  useWeeklySummaries,
  type AccountImprove,
  type HolderRow,
  type OpenMistake,
  type WeeklySummary,
} from "@/lib/api/accountImprove";
import { useClientRealm } from "@/lib/api/session";
import { knowledgeQuestionsHref, useTeachQuestions, type TeachQuestion } from "@/lib/api/teachQuestions";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { scriptLang } from "@/lib/languageNames";

import { Quiet, SectionHead, holdersWord, outOf } from "./shared";

/** `fine`: the check ran and found nothing. `waiting`: too little to judge yet. `found`: something
 * to read, which is a card above when it needs the owner. `open`: only something to look at. */
type Mark = "fine" | "waiting" | "found" | "open";

interface Chip {
  id: string;
  icon: LucideIcon;
  label: string;
  mark: Mark;
  /** The Drawer's title, when the label alone does not name it. */
  title?: string;
  body: () => ReactNode;
}

const MARKS: Record<Mark, { icon: LucideIcon; said: string; tone: string }> = {
  fine: { icon: CircleCheck, said: "fine", tone: "text-brand" },
  waiting: { icon: Hourglass, said: "waiting for more calls", tone: "text-ink-faint" },
  found: { icon: CircleAlert, said: "something to read", tone: "text-warn" },
  open: { icon: ChevronRight, said: "", tone: "text-ink-faint" },
};

export function Checked({ slug, data }: { slug: string; data: AccountImprove }) {
  const { session } = useClientRealm();
  const weeks = useWeeklySummaries(session, 2);
  const questions = useTeachQuestions(session);
  const [openId, setOpenId] = useState<string | null>(null);
  const chips = [
    numbersChip(slug, data),
    contactsChip(slug, data),
    weekChip(weeks.data, data),
    mistakesChip(slug, data),
    questionsChip(slug, data, questions.data?.items),
    compareChip(slug, data),
    costChip(data),
  ].filter((chip): chip is Chip => chip !== null);
  const failed = [
    weeks.data || !weeks.error ? null : { what: "The weekly notes did not load.", read: weeks },
    questions.data || !questions.error ? null : { what: "Your callers' questions did not load.", read: questions },
  ].filter((read) => read !== null);
  if (chips.length === 0 && failed.length === 0) return null;
  const open = chips.find((chip) => chip.id === openId);
  const title = chips.every((chip) => chip.mark === "fine") ? "Checked and fine" : "Also checked";
  return (
    <section aria-label={title} className="space-y-3">
      <SectionHead>{title}</SectionHead>
      <ul className="flex flex-wrap gap-2">
        {chips.map((chip) => {
          const { icon: MarkIcon, said, tone } = MARKS[chip.mark];
          return (
            <li key={chip.id}>
              <button
                type="button"
                aria-haspopup="dialog"
                className="press flex items-center gap-2 rounded-full border border-line bg-surface py-2 pl-3 pr-3.5 text-body text-ink touch:min-h-11"
                onClick={() => setOpenId(chip.id)}
              >
                <chip.icon aria-hidden className="size-4 text-ink-muted" />
                {chip.label}
                <MarkIcon aria-hidden className={`size-4 ${tone}`} />
                {said ? <span className="sr-only">, {said}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {failed.map(({ what, read }) => (
        <ProblemNotice key={what} what={what} error={read.error} onRetry={() => void read.refetch()} />
      ))}
      {open ? (
        <Drawer
          open
          onClose={() => setOpenId(null)}
          dirty={false}
          initialFocus="container"
          title={open.title ?? open.label}
          footer={
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpenId(null)}>
              Done
            </button>
          }
        >
          {open.body()}
        </Drawer>
      ) : null}
    </section>
  );
}

// --- the calling numbers -----------------------------------------------------------------------

function numbersChip(slug: string, { numbers }: AccountImprove): Chip | null {
  const all = numbers.numbers;
  if (all.length === 0) return null;
  const mark: Mark = all.some((n) => n.dropped) ? "found" : all.every((n) => n.judged) ? "fine" : "waiting";
  return {
    id: "numbers",
    icon: Phone,
    label: all.length === 1 ? "1 number" : `${formatCount(all.length)} numbers`,
    title: "How often people pick up",
    mark,
    body: () => <Numbers slug={slug} numbers={numbers} />,
  };
}

function Numbers({ slug, numbers }: { slug: string; numbers: AccountImprove["numbers"] }) {
  const { href } = useClientRealm();
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-line" aria-label="Your calling numbers">
        {numbers.numbers.map((n) => {
          // A week with no calls has no answer rate; drawn as nought it was a fall that never happened.
          const rates = n.weeks.filter((w) => w.placed > 0).map((w) => w.answered / w.placed);
          const phone = formatPhone(n.e164);
          return (
            <li key={n.e164} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-body font-semibold text-ink tabular-nums">{phone}</p>
                <p className="text-meta text-ink-muted tabular-nums">
                  Last week {outOf(n.recent_answered, n.recent_placed)}
                  {n.baseline_placed > 0 ? `, the four weeks before ${outOf(n.baseline_answered, n.baseline_placed)}` : ""}
                </p>
                {n.dropped ? <p className="text-meta font-semibold text-warn">Phones may show it as spam</p> : null}
                {n.judged ? null : (
                  <p className="text-meta text-ink-muted">
                    Compared after {formatCount(numbers.min_recent_placed)} calls in a week and {formatCount(numbers.min_baseline_placed)} in the four before
                  </p>
                )}
              </div>
              {rates.length > 1 ? (
                <Sparkline
                  values={rates}
                  label={`Calls picked up from ${phone}, by week`}
                  summary={`Calls picked up from ${phone}, over ${formatCount(rates.length)} weeks`}
                  tone={n.dropped ? "neutral" : "brand"}
                  className="w-24 shrink-0"
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <Link href={href(`/c/${slug}/phone-number`)} className={`${TEXT_ACTION} -mx-2`}>
        Open your numbers
      </Link>
    </div>
  );
}

// --- the contact lists ---------------------------------------------------------------------------

function contactsChip(slug: string, { contacts }: AccountImprove): Chip | null {
  if (contacts.on_lists === 0) return null;
  const clean = contacts.on_dnc === 0 && contacts.unreachable === 0 && contacts.called_too_often === 0;
  return {
    id: "contacts",
    icon: Users,
    label: "Contact lists",
    mark: clean ? "fine" : "found",
    body: () => <Contacts slug={slug} contacts={contacts} />,
  };
}

function Contacts({ slug, contacts: c }: { slug: string; contacts: AccountImprove["contacts"] }) {
  const { href } = useClientRealm();
  const found = [
    { value: c.on_dnc, term: "On a do-not-call list", note: "Never called: the list keeps them out." },
    { value: c.unreachable, term: "Could not be reached", note: "Every try failed to connect." },
    { value: c.called_too_often, term: "Called too often", note: `By two or more campaigns in ${c.too_often_days} days.` },
  ].filter((row) => row.value > 0);
  if (found.length === 0) return <Quiet>{formatCount(c.on_lists)} on your lists. Nobody to leave out, and nobody called too often.</Quiet>;
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-line">
        {found.map((row) => (
          <div key={row.term} className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
            <dt className="min-w-0">
              <span className="block text-body text-ink">{row.term}</span>
              <span className="block text-meta text-ink-muted">{row.note}</span>
            </dt>
            <dd className="shrink-0 text-body font-semibold text-ink tabular-nums">{outOf(row.value, c.on_lists)}</dd>
          </div>
        ))}
      </dl>
      {c.called_too_often > 0 ? (
        <Link href={href(`/c/${slug}/campaigns`)} className={`${TEXT_ACTION} -mx-2`}>
          Review your campaigns
        </Link>
      ) : null}
    </div>
  );
}

// --- the weekly note -------------------------------------------------------------------------------

function weekChip(weeks: readonly WeeklySummary[] | undefined, data: AccountImprove): Chip | null {
  if (weeks === undefined) return null;
  const newest = weeks[0];
  if (!newest) {
    // Only an account that calls is written about, on the Monday after.
    if (data.compare.holders.length === 0) return null;
    return { id: "week", icon: Sparkles, label: "Weekly note", mark: "waiting", body: () => <Quiet>The first one comes on Monday, about the week before.</Quiet> };
  }
  const cut = newest.figures.cut_short ?? 0;
  return {
    id: "week",
    icon: Sparkles,
    label: newest.last_week ? "Last week" : "Past weeks",
    mark: !newest.last_week ? "open" : cut > 0 ? "found" : "fine",
    body: () => <Weeks newest={newest} more={weeks.length > 1} />,
  };
}

function Weeks({ newest, more }: { newest: WeeklySummary; more: boolean }) {
  const { session } = useClientRealm();
  const [open, setOpen] = useState(false);
  const past = useWeeklySummaries(session, PAST_WEEKS, open);
  return (
    <div className="space-y-4">
      <Week summary={newest} />
      {more && !open ? (
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpen(true)}>
          {newest.last_week ? "Past weeks" : "Earlier weeks"}
        </button>
      ) : null}
      {!open ? null : past.isLoading ? (
        <Skeleton rows={2} label="Reading past weeks" />
      ) : !past.data ? (
        <ProblemNotice what="Your past weeks did not load." error={past.error} onRetry={() => void past.refetch()} />
      ) : (
        <ul className="divide-y divide-line border-t border-line" aria-label="Past weeks">
          {past.data.slice(1).map((summary) => (
            <li key={summary.id} className="py-4 last:pb-0">
              <Week summary={summary} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Week({ summary }: { summary: WeeklySummary }) {
  const { calls, goals, fixes, cut_short: cut } = summary.figures;
  const figures = [
    { term: "Calls", value: calls },
    { term: "Reached the goal", value: goals },
    { term: `Fixed by ${ASSISTANT_NAME}`, value: fixes },
    { term: "We cut short", value: cut === 0 ? null : cut },
  ].filter((figure): figure is { term: string; value: number } => typeof figure.value === "number");
  return (
    <div>
      <p className="text-meta text-ink-muted">Week of {formatISTDate(`${summary.week_start}T00:00:00+05:30`)}</p>
      <p className="mt-1 text-body text-ink">{summary.paragraph}</p>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3 tabular-nums">
        {figures.map((figure) => (
          <div key={figure.term}>
            <dt className="text-meta text-ink-muted">{figure.term}</dt>
            <dd className="text-heading text-ink">{formatCount(figure.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// --- mistakes nobody has repaired yet -----------------------------------------------------------------

function mistakesChip(slug: string, { mistakes, window_days }: AccountImprove): Chip | null {
  if (!mistakes.checked) return null;
  const count = mistakes.items.length;
  return {
    id: "mistakes",
    icon: TriangleAlert,
    label: count === 0 ? "Mistakes" : count === 1 ? "1 mistake" : `${formatCount(count)} mistakes`,
    title: count === 0 ? "Mistakes" : "Mistakes being worked on",
    mark: count === 0 ? "fine" : "found",
    body: () => (count === 0 ? <Quiet>No mistake is waiting for a fix in the last {window_days} days.</Quiet> : <Mistakes slug={slug} items={mistakes.items} />),
  };
}

const TURN_WORDS: Record<OpenMistake["turn"], string> = {
  pip: `${ASSISTANT_NAME} is working on it`,
  team: "Our team is looking at it",
  calls: "Watching the next calls",
  owner: "Needs you",
  owner_chose: "You kept your own line",
};

function Mistakes({ slug, items }: { slug: string; items: readonly OpenMistake[] }) {
  const { href } = useClientRealm();
  return (
    <ul className="divide-y divide-line" aria-label="Mistakes being worked on">
      {items.map((m) => (
        <li key={m.kind} className="py-3 first:pt-0 last:pb-0">
          <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{m.label}</p>
          <p className="text-meta text-ink-muted tabular-nums">
            {formatCount(m.calls)} {m.calls === 1 ? "call" : "calls"}
            {m.holders > 0 ? ` on ${holdersWord(m.holders)}` : ""}. {TURN_WORDS[m.turn] ?? TURN_WORDS.calls}.
          </p>
          <div className="mt-1 flex flex-wrap gap-x-6">
            {m.agents.map((agent) => (
              <Link
                key={agent.id}
                href={href(`/c/${slug}/agents/${encodeURIComponent(agent.id)}`)}
                className={`${TEXT_ACTION} -mx-2`}
                aria-label={`Open ${agent.name}'s settings: ${m.label}`}
              >
                {agent.name}&apos;s settings
              </Link>
            ))}
            <Link href={href(companyTrainingHref(slug))} className={`${TEXT_ACTION} -mx-2`} aria-label={`Open Company training: ${m.label}`}>
              Company training
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

// --- what callers asked ---------------------------------------------------------------------------------

/** The most asked shown here; the rest are in Knowledge. */
const QUESTIONS_SHOWN = 5;

function questionsChip(slug: string, { mistakes }: AccountImprove, items: readonly TeachQuestion[] | undefined): Chip | null {
  const asked = items?.filter((question) => question.why === "callers");
  if (asked === undefined || (asked.length === 0 && !mistakes.checked)) return null;
  return {
    id: "questions",
    icon: MessageCircleQuestion,
    label: asked.length === 0 ? "Questions" : asked.length === 1 ? "1 question" : `${formatCount(asked.length)} questions`,
    title: "What callers asked",
    mark: asked.length === 0 ? "fine" : "found",
    body: () => <Questions slug={slug} asked={asked} />,
  };
}

function Questions({ slug, asked }: { slug: string; asked: readonly TeachQuestion[] }) {
  const { href } = useClientRealm();
  if (asked.length === 0) return <Quiet>Your agents had an answer for everything callers asked.</Quiet>;
  return (
    <div className="space-y-4">
      <ActionRows label="Questions to answer">
        {asked.slice(0, QUESTIONS_SHOWN).map((question) => (
          <ActionRow
            key={question.key}
            title={<span lang={scriptLang(question.question)}>{question.question}</span>}
            detail={`Asked on ${formatCount(question.callers)} ${question.callers === 1 ? "call" : "calls"}`}
            action={
              <Link href={href(knowledgeQuestionsHref(slug, question.key))} className={SECONDARY_BUTTON_SM} aria-label={`Answer: ${question.question}`}>
                Answer
              </Link>
            }
          />
        ))}
      </ActionRows>
      {asked.length > QUESTIONS_SHOWN ? (
        <Link href={href(knowledgeQuestionsHref(slug))} className={`${TEXT_ACTION} -mx-2`}>
          See all {formatCount(asked.length)} questions
        </Link>
      ) : null}
    </div>
  );
}

// --- the comparison, and what each result cost ------------------------------------------------------------

function compareChip(slug: string, data: AccountImprove): Chip | null {
  const { compare } = data;
  if (compare.holders.length === 0) return null;
  return {
    id: "compare",
    icon: ChartNoAxesColumn,
    label: compare.best_state === "named" ? "All campaigns and lines" : "Best campaign",
    title: "Your campaigns and lines",
    mark: compare.best_state === "named" ? "open" : "waiting",
    body: () => <Compare slug={slug} data={data} />,
  };
}

function Compare({ slug, data: { compare, window_days } }: { slug: string; data: AccountImprove }) {
  const { href } = useClientRealm();
  return (
    <div className="space-y-4">
      {compare.best_state === "named" ? null : (
        <Quiet>
          {compare.best_state === "too_close"
            ? "None is clearly ahead on these calls."
            : `The best one is named once two have ${formatCount(compare.min_answered)} answered calls each.`}
        </Quiet>
      )}
      <ul className="divide-y divide-line" aria-label={`Your campaigns and lines, last ${window_days} days`}>
        {compare.holders.map((h) => (
          <li key={h.id} className="py-3 first:pt-0 last:pb-0">
            <Link href={href(holderImproveHref(slug, holderOf(h)))} className="text-body font-semibold text-ink underline-offset-2 hover:underline [overflow-wrap:anywhere] touch:relative touch:after:absolute touch:after:-inset-y-4 touch:after:inset-x-0 touch:after:content-['']">
              {h.name}
            </Link>
            {h.id === compare.best_id ? <span className="ml-2 text-meta font-semibold text-brand-strong">Best</span> : null}
            <dl className="mt-1 space-y-0.5 text-meta text-ink-muted tabular-nums">
              {figuresOf(h, compare.early_seconds).map(([term, value]) => (
                <div key={term} className="flex justify-between gap-4">
                  <dt>{term}</dt>
                  <dd className="shrink-0 text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Only what there is a count for, each next to what it is out of. */
function figuresOf(h: HolderRow, earlySeconds: number): [string, string][] {
  const rows: [string, string, boolean][] = [
    ["Picked up", outOf(h.picked_up, h.placed), h.kind === "campaign" && h.placed > 0],
    ["Reached the goal", outOf(h.goals, h.answered), h.answered > 0],
    ["Ended with steps still to come", outOf(h.stopped_early, h.judged), h.judged > 0],
    [`Hung up within ${earlySeconds} seconds`, outOf(h.hung_up_early, h.answered), h.answered > 0],
  ];
  return rows.filter(([, , there]) => there).map(([term, value]) => [term, value]);
}

function costChip({ compare, window_days }: AccountImprove): Chip | null {
  const total = compare.total_cost_per_goal_inr;
  // Only for a role that sees money, which the server leaves out otherwise, and once some was spent.
  if (compare.total_spend_inr === null || (total === null && !hasNonZeroDigit(compare.total_spend_inr))) return null;
  return {
    id: "cost",
    icon: IndianRupee,
    label: "Cost per result",
    mark: "open",
    body: () => (
      <div className="space-y-4">
        {total === null ? (
          <p className="text-body text-ink">
            <b className="font-semibold tabular-nums">{formatINR(compare.total_spend_inr)}</b> spent, no goal reached yet, last {window_days} days.
          </p>
        ) : (
          <p className="text-body text-ink">
            <b className="font-semibold tabular-nums">{formatINR(total)}</b> for each of {formatCount(compare.total_goals)} calls that reached the goal, last{" "}
            {window_days} days.
          </p>
        )}
        <ul className="divide-y divide-line" aria-label="Cost per result">
          {ranked(compare.holders).map((h) => (
            <li key={h.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1 basis-24 text-body text-ink [overflow-wrap:anywhere]">{h.name}</span>
              <span className="ml-auto text-right text-meta text-ink-muted tabular-nums">
                {h.cost_per_goal_inr === null ? (
                  `${formatINR(h.spend_inr)} spent, no goal yet`
                ) : (
                  <>
                    <b className="font-semibold text-ink">{formatINR(h.cost_per_goal_inr)}</b> each for {formatCount(h.goals)}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-meta text-ink-muted">What these calls cost. Billing counts everything you spent.</p>
      </div>
    ),
  };
}

/** Cheapest goal first; the ones that spent and reached none after, most spent first. */
function ranked(holders: readonly HolderRow[]): HolderRow[] {
  const spent = holders.filter((h) => h.spend_inr !== null && Number(h.spend_inr) > 0);
  const priced = spent.filter((h) => h.cost_per_goal_inr !== null).sort((a, b) => Number(a.cost_per_goal_inr) - Number(b.cost_per_goal_inr));
  const unpriced = spent.filter((h) => h.cost_per_goal_inr === null).sort((a, b) => Number(b.spend_inr) - Number(a.spend_inr));
  return [...priced, ...unpriced];
}
