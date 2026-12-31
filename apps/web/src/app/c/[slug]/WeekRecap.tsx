"use client";

import Link from "next/link";
import type { UseQueryResult } from "@tanstack/react-query";
import { Bot, Logs, Megaphone, Plus, type LucideIcon } from "lucide-react";

import { StatsBand, type StatItem } from "@/components/arc/stats-band";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import type { Stats } from "@/lib/api/analytics";
import type { CampaignSummary } from "@/lib/api/campaigns";
import type { Dashboard } from "@/lib/api/client";
import { activeTrial, walletState, type Wallet } from "@/lib/api/wallet";
import { useOwnWords } from "@/lib/api/ownWords";
import { counted as countOf, leadWords } from "@/lib/ownWords";
import { canDialOut, isAnsweringNow, isDeleted } from "@/lib/agentState";
import { say, sayCount, wordsInForce } from "@/lib/words/say";

import { statItems } from "./analyticsFigures";
import { HOME } from "./_ui/copy";
import { trialUrgency, trialView } from "./TrialBanner";

/** May this reader use the action? `useWriteAccess(...).allowed`, read by the screen. */
export interface RecapAccess {
  addCredit: boolean;
  createAgent: boolean;
  runCampaigns: boolean;
}

export interface RecapAction {
  key: "credit" | "create-agent" | "open-agents" | "campaign" | "calls";
  label: string;
  href: string;
  /** Filled. Only an action something calls for, or the week's calls; never more than one. */
  primary: boolean;
}

/**
 * THE DASHBOARD'S ONE BLOCK OF FIGURES: four for the dates chosen, each against the same number of
 * days before (`/v1/analytics/stats`), as coloured tiles under the page's name. Hot leads are not
 * here: "Needs you" says them with their action. Whether each agent is on is said once, by "Agents".
 *
 * The dates stand on the picker over the tiles, so the heading is for a screen reader's list of
 * headings. Dates with no call of the business's own (the owner's test calls are not) are said in a
 * few chips and not in a row of zeroes.
 */
export function WeekRecap({
  stats,
  dates,
  agents,
}: {
  stats: UseQueryResult<Stats>;
  /** The dates chosen, as the picker says them. */
  dates: string;
  agents: Agent[] | undefined;
}) {
  return (
    <section>
      <h2 className="sr-only">{`${say("Calls")}, ${dates}`}</h2>
      {stats.data && !hadCalls(stats.data) ? (
        <Panel className="py-3!">
          <Quiet stats={stats.data} dates={dates} noAgent={agents?.filter((agent) => !isDeleted(agent)).length === 0} />
        </Panel>
      ) : (
        <WeekFigures stats={stats} dates={dates} />
      )}
    </section>
  );
}

/** What stands beside the page's name. */
export interface PlacedActions {
  /** At most two; the filled one stands last, at the page's edge. */
  top: RecapAction[];
  /** The one of them a phone has room for beside the name. */
  phone: RecapAction | undefined;
}

/**
 * Two buttons at the top: the one that leads (`recapActions`), and credit beside it where there is
 * one. A phone shows what is called for, else credit. What has no place here, on either, has one
 * further down: the calls at "See all", an agent on "Agents", campaigns in their own row, credit on
 * its card.
 */
export function placeActions(actions: RecapAction[]): PlacedActions {
  const [first, ...others] = actions;
  if (!first) return { top: [], phone: undefined };
  const second = others.find((action) => action.key === "credit") ?? others[0];
  const top = second ? (first.primary ? [second, first] : [first, second]) : [first];
  const phone =
    first.primary && first.key !== "calls" ? first : (top.find((action) => action.key === "credit") ?? first);
  return { top, phone };
}

const ACTION_ICON: Record<RecapAction["key"], LucideIcon> = {
  credit: Plus,
  "create-agent": Bot,
  "open-agents": Bot,
  campaign: Megaphone,
  calls: Logs,
};

/** On the narrowest phones the sign alone, or the page's name beside it breaks in two. */
const NARROWEST = "max-[22rem]:sr-only";

/** Whether the phone's button is short enough to stand beside the page's name. */
export function besideTheName({ phone }: PlacedActions): boolean {
  return phone?.key === "credit" || phone?.key === "calls";
}

/**
 * The buttons at the page's top. `quiet` draws them all bordered: while the account is being set up
 * the one filled button is the first step's.
 */
export function WeekActions({
  actions,
  quiet,
  href,
}: {
  actions: PlacedActions;
  quiet: boolean;
  href: (path: string) => string;
}) {
  return actions.top.map((action) => {
    const Icon = ACTION_ICON[action.key];
    return (
      <Link
        key={action.key}
        href={href(action.href)}
        className={`${action.primary && !quiet ? PRIMARY_BUTTON : SECONDARY_BUTTON} ${action === actions.phone ? "" : "max-sm:hidden"}`}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        {action.key === "credit" ? (
          // "+ Credit" on a phone, where the whole of it would not fit beside the page's name. A
          // screen reader hears "Add credit" on both.
          <span>
            {wordsInForce() ? (
              <>
                <span aria-hidden className={`sm:hidden ${NARROWEST}`}>Credit</span>
                <span className="max-sm:sr-only">{say("Add credit")}</span>
              </>
            ) : (
              <>
                <span className="max-sm:sr-only">Add </span>
                <span className={`inline-block max-sm:first-letter:uppercase ${NARROWEST}`}>credit</span>
              </>
            )}
          </span>
        ) : (
          <span className={action.key === "calls" ? NARROWEST : undefined}>{action.label}</span>
        )}
      </Link>
    );
  });
}

const WEEK_KEYS = ["calls", "answer_rate_pct", "leads", "avg_duration_s"] as const;

const counted = (stats: Stats, key: Stats["metrics"][number]["key"], when: "value" | "previous" = "value"): number =>
  Number(stats.metrics.find((metric) => metric.key === key)?.[when] ?? 0);

/** Whether the figures have anything to show. */
const hadCalls = (stats: Stats): boolean => counted(stats, "calls") > 0;

function WeekFigures({ stats, dates }: { stats: UseQueryResult<Stats>; dates: string }) {
  const notice = stats.error ? <ProblemNotice what={stats.data ? say("These figures did not refresh.") : say("This did not load.")} error={stats.error} onRetry={() => void stats.refetch()} /> : null;
  if (!stats.data) return <Panel>{notice ?? <Skeleton rows={2} label={say("Loading")} />}</Panel>;
  // A failed refresh keeps the figures it had, under the notice (as the dashboard does).
  return (
    <>
      {notice ? <Panel className="mb-(--panel-gap)">{notice}</Panel> : null}
      <WeekBand stats={stats.data} dates={dates} />
    </>
  );
}

/** Shorter names than the Performance page's, whose tiles carry a line of explanation each. The
 *  third keeps the business's own word for the people it counts. */
const SHORT_LABEL: Partial<Record<(typeof WEEK_KEYS)[number], string>> = {
  get calls() { return say("Calls"); },
  get answer_rate_pct() { return say("Picked up"); },
  get avg_duration_s() { return say("Average call"); },
};

function WeekBand({ stats, dates }: { stats: Stats; dates: string }) {
  const own = useOwnWords();
  const n = stats.window.days;
  const items: StatItem[] = WEEK_KEYS.flatMap((key) =>
    statItems(stats, [key], { before: sayCount(n, "the day before", "the {n} days before", { n }), own }).map((item) => ({
      ...item,
      label: SHORT_LABEL[key] ?? item.label,
      // What a figure counts is behind the ⓘ; with no change to show, its line says why.
      hint: item.delta ? undefined : item.hint,
    })),
  );
  const [leads] = statItems(stats, ["leads"], { before: "", own });
  return (
    <div className="@container relative">
      <StatsBand
        coloured
        label={say("{dates}, not counting your test calls", { dates })}
        items={items}
        className="gap-x-3! border-b-0! pb-0! md:grid-cols-2! @2xl:grid-cols-4!"
      />
      <span className="absolute right-1.5 top-1.5 flex touch:right-0">
        <InfoTip label={dates} align="end">
          <p>{say("{dates}, against {before}. Your test calls are not counted.", { dates, before: sayCount(n, "the day before", "the {n} days before", { n }) })}</p>
          <p>{say("Picked up: calls someone answered.")}</p>
          {leads ? <p>{say("{label}: people who showed interest.", { label: leads.label })}</p> : null}
          <p>{say("Average call: completed calls only.")}</p>
        </InfoTip>
      </span>
    </div>
  );
}

/** No calls: a few chips instead of a row of zeroes; the days before and new leads only if any. */
function Quiet({ stats, dates, noAgent }: { stats: Stats; dates: string; noAgent: boolean }) {
  const words = leadWords(useOwnWords());
  const before = counted(stats, "calls", "previous");
  const leads = counted(stats, "leads");
  const chips = [
    HOME.quietCalls,
    before > 0 ? HOME.quietBefore(before, formatCount(before)) : null,
    leads > 0 ? countOf(formatCount(leads), leads, words.newLead, words.newLeads) : null,
    noAgent ? HOME.quietNoAgent : null,
  ].filter((chip): chip is string => chip !== null);
  return (
    <ul className="flex flex-wrap gap-2" aria-label={dates}>
      {chips.map((chip) => (
        <li key={chip} className="rounded-full bg-surface-muted px-3 py-1 text-meta text-ink-muted">
          {chip}
        </li>
      ))}
    </ul>
  );
}

/**
 * WHICH ACTIONS, AND WHICH ONE LEADS. Paths are realm-relative ("/billing?tab=credits").
 *
 * The lead is the first of these that holds, in order of what stops calls soonest:
 *
 * 1. Calls have stopped for want of credit: Add credit.
 * 2. No agent: Build your first agent.
 * 3. The trial needs acting on (last day, a tenth of its minutes left, or a test-calls
 *    trial that ended unpaid): Add credit.
 * 4. Agents, none switched on: Open agent / See agents.
 * 5. Credit is low: Add credit.
 * 6. A test-calls-only trial, where adding credit is what opens live calls: Add credit.
 * 7. An agent that can dial out and no campaign yet: Start a campaign.
 *
 * Only that one is filled; with none of them, See calls is, when there were calls, and a
 * quiet week that needs nothing has no filled button. The routine ones fill the remaining
 * places: See calls, campaigns, Add credit, Add an agent. Each appears once, three at
 * most. Credit is offered only to a prepaid account, campaigns never during a
 * test-calls-only trial (they cannot launch), and nothing the reader's role is refused.
 */
type Candidate = Omit<RecapAction, "primary">;

export function recapActions({
  data,
  agents,
  wallet,
  campaigns,
  access,
}: {
  data: Dashboard;
  agents: Agent[] | undefined;
  wallet: Wallet | undefined;
  campaigns: CampaignSummary[] | undefined;
  access: RecapAccess;
}): RecapAction[] {
  const state = wallet ? walletState(wallet) : null;
  const trial = activeTrial(wallet);
  const view = trialView(wallet);
  const testCallsOnly = view !== null && (view.kind === "ended" || view.testCallsOnly);

  const credit: Candidate | null =
    access.addCredit && wallet?.prepaid ? { key: "credit", label: say("Add credit"), href: "/billing?tab=credits" } : null;
  const noAgent = agents !== undefined && agents.length === 0;
  const create: Candidate | null = access.createAgent
    ? noAgent
      ? { key: "create-agent", label: say("Meet your agent"), href: "/agents/first" }
      : { key: "create-agent", label: say("Add an agent"), href: "/agents/new" }
    : null;
  const allOff = agents !== undefined && agents.length > 0 && !agents.some(isAnsweringNow);
  const openAgents: Candidate | null =
    agents && agents.length > 0
      ? {
          key: "open-agents",
          label: agents.length === 1 ? say("Open the agent") : say("Open Agents"),
          href: agents.length === 1 ? `/agents/${agents[0]!.id}` : "/agents",
        }
      : null;
  const canCampaign = access.runCampaigns && !testCallsOnly && (agents ?? []).some(canDialOut);
  const noCampaign = campaigns !== undefined && campaigns.length === 0;
  const campaign: Candidate | null = canCampaign
    ? { key: "campaign", label: noCampaign ? say("New campaign") : say("Open Campaigns"), href: "/campaigns" }
    : null;
  const calls: Candidate | null = data.calls_7d > 0 ? { key: "calls", label: say("See calls"), href: "/calls" } : null;

  const lead: (Candidate | null)[] = [
    state === "stopped" ? credit : null,
    noAgent ? create : null,
    trialUrgency(view) !== null ? credit : null,
    allOff ? openAgents : null,
    state === "low" ? credit : null,
    trial !== null && testCallsOnly ? credit : null,
    noCampaign ? campaign : null,
  ];
  const routine = [calls, campaign, credit, create];

  const first = lead.find((action) => action !== null) ?? calls;
  const seen = new Set<string>();
  const out: RecapAction[] = [];
  for (const action of [first, ...routine]) {
    if (action === null || seen.has(action.key)) continue;
    seen.add(action.key);
    out.push({ ...action, primary: action === first });
  }
  return out.slice(0, 3);
}
