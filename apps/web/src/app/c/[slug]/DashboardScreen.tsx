"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { Megaphone } from "lucide-react";

import { useOpenPage } from "@/components/leaveGuard";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatINR } from "@/components/ui";
import { LinkRow } from "@/components/console/linkRows";
import { LIVE_PAGE, LIVE_STATUS } from "@/components/console/liveCalls";
import { PageTop } from "@/components/console/pageTop";
import { InOrder, PageColumns, PageStack, Panel, PanelSections } from "@/components/console/panel";
import { useAgents } from "@/lib/api/agents";
import { useQuery } from "@tanstack/react-query";
import { DateRangePicker, defaultRangePresets, type DateRange } from "@/components/arc/calendar";
import { addDays, daysBetween, todayIST } from "@/components/arc/ist-dates";
import { useActivityTimeline, useAnalyticsStats } from "@/lib/api/analytics";
import { apiRequest } from "@/lib/api/client";
import { useKeptState } from "@/lib/keptState";
import { useAttention } from "@/lib/api/attention";
import { isPrepaid } from "@/lib/api/billing";
import { setupHref, useBusinessProfile } from "@/lib/api/businessProfile";
import { useCampaignNumbers, useCampaigns, type CampaignSummary } from "@/lib/api/campaigns";
import { useFirstRun } from "@/lib/api/firstRun";
import { useForwarding } from "@/lib/api/forwarding";
import { goLiveOffered, useGoLive } from "@/lib/api/goLive";
import { useLineIncidents } from "@/lib/api/healer";
import { useCalls, useDashboard, useMe, useUsage, useWriteAccess } from "@/lib/api/hooks";
import { useKnowledgeGaps } from "@/lib/api/knowledgeGaps";
import { useLeadStages } from "@/lib/api/leadStages";
import { usePins } from "@/lib/api/pins";
import { useCostPerResult, useDailySummary } from "@/lib/api/proof";
import { useAccountReadiness } from "@/lib/api/readiness";
import { useClientRealm } from "@/lib/api/session";
import { activeTrial, trialEndsAt, useWallet, walletState } from "@/lib/api/wallet";
import { openAssistant } from "@/lib/copilot/launcher";
import { resolveDestination } from "@/lib/copilot/navigate";
import { useCopilotNotes } from "@/lib/copilot/notes";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { isDeleted } from "@/lib/agentState";
import { unanswered, useHold } from "@/lib/useHold";
import { say, sayCount } from "@/lib/words/say";

import { AfterHours } from "./AfterHours";
import { AgentsAtAGlance } from "./AgentsAtAGlance";
import { CallingCreditTile } from "./CallingCreditTile";
import { CostPerLead } from "./CostPerLead";
import { DailySummaryOffer } from "./DailySummaryOffer";
import { DailyCalls } from "./DailyCalls";
import { HeldNumberNotice } from "./HeldNumberNotice";
import { IncomingCalls } from "./IncomingCalls";
import { ReadFailedRow } from "./homeNotices";
import { LatestCalls } from "./LatestCalls";
import { LineNotice } from "./LineNotice";
import { OutcomeSplit } from "./OutcomeSplit";
import { PinnedRow } from "./PinnedRow";
import { PipNotes } from "./PipNotes";
import { SentimentSplit } from "./SentimentSplit";
import { SpendThisMonth } from "./SpendThisMonth";
import { MonthByMonth } from "./MonthByMonth";
import { NextMonth, type Forecast } from "./NextMonth";
import { NextSteps } from "./NextSteps";
import { WeekActions, WeekRecap, besideTheName, placeActions, recapActions } from "./WeekRecap";
import { CampaignTop } from "./campaigns/CampaignTop";
import { FoldGroup } from "./campaigns/FoldSection";
import { HOME } from "./_ui/copy";
import { JobStartersCard } from "./JobStartersCard";

// The trial's test-call panel (its form, meter and call follow-up) is only drawn on a trial,
// so an account past its trial never downloads it.
const TrialCallPanel = dynamic(() => import("./TrialCallPanel").then((m) => m.TrialCallPanel));

/**
 * The client's home screen.
 *
 * EVERY NUMBER ON THIS PAGE COMES FROM THE API OR IS NOT SHOWN. That is the rule the
 * design pass has to survive, and it is not a style preference: the mock this was
 * built from carried a hardcoded "3,482 successful calls", a "$0.042 cost per call",
 * a seven-day chart of invented bars and an activity feed of American phone numbers,
 * and the previous wiring fell back to `?? 5430` when the request failed — so a
 * client whose calls had STOPPED would have seen a healthy dashboard. A number that
 * is sometimes real and sometimes decorative is worse than a blank: it teaches the
 * owner to trust the screen, and then lies to them on the one day it matters.
 *
 * The tiles the design asked for that the API cannot answer are ABSENT rather than
 * approximated — active campaigns, booked appointments, conversion rate. Each is a real
 * question and each needs an endpoint; `docs/BUILD-LOG.md` records which. Cost per lead
 * now has one (`/v1/analytics/cost-per-result`, D-944) and is shown. The week-on-week change under each figure is the server's (`/v1/analytics/stats`).
 */

export function DashboardScreen({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const dashboard = useDashboard(session);
  // This month's spend is owners' (`billing:read`); staff see the credit left, not the bill.
  const me = useMe(session);
  const seesSpend = useWriteAccess(session, "billing:read", say("see this month's spend")).allowed;
  const usage = useUsage(session, seesSpend);
  // A held number (D-860): calls to it have stopped and it is released on a date.
  const numbers = useCampaignNumbers(session);
  /*
   * THE BALANCE, on the screen a client opens first.
   *
   * The home screen showed what this month has COST and nothing about what is left to
   * spend, which was the right pair of facts while every account was invoiced against a
   * retainer and no balance could stop anything. Prepaid is now what an account gets
   * unless an operator deliberately puts it on a retainer, so the number that decides
   * whether the product works tomorrow was the one number missing from the daily entry
   * point — and the first a client learns of an empty wallet should not be a campaign
   * that did not go out.
   *
   * `wallet:read`, which every client role holds including `staff` (`core/rbac.py`), so
   * this tile does not fetch something half the team is refused. An INVOICED account
   * renders nothing at all rather than ₹0.00: it has no wallet, and a zero would be a
   * number about nothing.
   */
  const wallet = useWallet(session);
  const trial = activeTrial(wallet.data);
  const recent = useCalls(session, { limit: 6 });
  // The calls on the line now: the top bar's own query, so no extra request.
  const live = useCalls(session, { status: LIVE_STATUS, limit: LIVE_PAGE });
  // The triage queue's size — same query key the header bell reads, so this costs no
  // extra request. The dashboard is the daily entry point and used to never link to
  // the one list with a time cost attached to ignoring it (ux-audit D2). Renders
  // nothing until the server answers, and nothing on zero — exactly as the bell does.
  const attention = useAttention(session);
  const agents = useAgents(session);
  // Last 7 IST days against the 7 before, the server's default window, without the owner's
  // own test calls: the cost-per-lead tile beside it leaves them out too (L3-05).
  const today = todayIST();
  const [chosen, setChosen] = useKeptState<DateRange | null>(`dashboard:${session.orgSlug}:dates`, null);
  const range = chosen ?? { start: addDays(today, -29), end: today };
  const period = { days: daysBetween(range.start, range.end), to: range.end, testCalls: false };
  const stats = useAnalyticsStats(session, period);
  const timeline = useActivityTimeline(session, period);
  const forecast = useQuery({ queryKey: ["forecast", session.orgSlug], queryFn: () => apiRequest<Forecast>(session, "/v1/analytics/forecast") });
  const readiness = useAccountReadiness(session);
  // "This week" offers only the actions this reader may take; the endpoints still refuse.
  const campaigns = useCampaigns(session);
  const creditAccess = useWriteAccess(session, "org:manage", say("add credit"));
  const agentAccess = useWriteAccess(session, "org:manage", say("create an agent"));
  // A NEW OWNER MEETS THEIR AGENT FIRST (D-855). The sign-in junction sends a due first run
  // there, but an owner can reach the dashboard without passing it (a bookmark, a link in an
  // email, the address typed), so the dashboard asks too. Only a run never started is sent
  // on: an owner who began it and came back here chose to, and the invitation below offers
  // it again; one who put it aside is no longer due.
  const router = useRouter();
  const openPage = useOpenPage();
  const firstRunAsked = agents.data?.length === 0 && agentAccess.allowed && !session.impersonateOrg;
  const firstRun = useFirstRun(session, firstRunAsked);
  const firstRunDue = firstRunAsked && firstRun.data?.due === true;
  const firstRunUnstarted = firstRunDue && firstRun.data?.jobs.length === 0;
  useEffect(() => {
    if (firstRunUnstarted) router.replace(href(`/c/${slug}/agents/first`));
  }, [firstRunUnstarted, router, href, slug]);
  const campaignAccess = useWriteAccess(session, "leads:dispatch", say("start or run campaigns"));
  const setupAccess = useWriteAccess(session, "org:manage", say("hide the setup step"));
  const goLive = useGoLive(session);
  const pinAccess = useWriteAccess(session, "copilot:use", say("change the pinned charts"));
  /*
   * THE NOTICES' READS START WITH THE DASHBOARD'S, not after it. The line notice, the setup
   * checklist, the existing-number prompt and the unanswered-questions row each read their
   * own query, and each mounts only once the dashboard has answered; left to themselves,
   * their requests would leave a round trip late and each card would push the page down.
   * Calling the same hooks here (same keys, so no second request) starts them in parallel,
   * and the skeleton below waits for them, so the page arrives in one paint. Pip's notes stand
   * with them, and the business's own stage names are in "Needs you"; a view-as session never reads those, so it does not wait for them. A failed
   * notice read does not hold the page, and one still in flight does for a few seconds only
   * (`useHold`): the figures are worth more than a page that does not move.
   */
  const gaps = useKnowledgeGaps(session, { status: "open", limit: 20 });
  const profile = useBusinessProfile(session);
  const pipNotes = useCopilotNotes(session);
  const notices = [useLineIncidents(session), profile, useForwarding(session), gaps, useLeadStages(session)];
  const holding = useHold(notices.some(unanswered) || (!session.impersonateOrg && unanswered(pipNotes)));
  // Read by the parts below, and asked for here for the same reason: they stand further down, so
  // the page does not wait for them.
  usePins(session, "client");
  useCostPerResult(session, { enabled: seesSpend });
  useDailySummary(session, { enabled: setupAccess.allowed });
  const deciding = useHold(me.isLoading || agents.isLoading || (firstRunAsked && firstRun.isLoading));

  /*
   * THIS SCREEN, DECLARED TO THE ASSISTANT (`lib/copilot/registry.ts`).
   *
   * DECLARED BEFORE THE §52 BRANCHES BELOW, not inside the happy path: `useCopilotSurface`
   * is a hook, and the three early returns on this screen would make its call conditional.
   * The declaration therefore has to describe a screen that may still be loading, which is
   * what the `state` fact is for — an assistant told "your dashboard says 0 calls today"
   * while the request is still in flight has been handed the same lie the docstring above
   * refuses to render.
   *
   * NOTHING PERSONAL IS DECLARABLE HERE. Every tile on this screen is a count, a duration
   * or a rupee total; the only strings that could name a person are inside "Latest calls",
   * and this surface sends the LENGTH of that list rather than any row of it.
   */
  useCopilotSurface({
    route: "/c/{slug}",
    title: "Your dashboard",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: dashboard.data
          ? "the figures below have loaded"
          : dashboard.error
            ? "the dashboard failed to load, so no figure is on screen"
            : "still loading",
      },
      {
        /* THE TILE THE ASSISTANT WOULD OTHERWISE BE BLIND TO, and the one most likely to
           be asked about by somebody whose campaigns have stopped. Read off the same
           query the tile renders, so the two cannot disagree. */
        key: "calling_credit",
        label: "Calling credit on this account",
        value: wallet.data
          ? trial !== null && trial.test_calls_only
            ? `the account is on a free trial until ${trialEndsAt(trial)}: it can place test calls from the dashboard, and adding credit ends the trial and opens business verification, its own number and live calls`
            : trial !== null
            ? `${wallet.data.prepaid ? `${formatINR(wallet.data.balance_inr)} left; ` : ""}the account is on a free trial until ${trialEndsAt(trial)}, so calls are on us, nothing is taken from the credit, and an empty balance stops no calls`
            : wallet.data.prepaid
            ? `${formatINR(wallet.data.balance_inr)} left${
                wallet.data.outbound_stopped
                  ? " — outgoing calls have stopped and the agents are no longer answering incoming ones; adding credit starts both again straight away"
                  : wallet.data.is_low
                    ? " — running low"
                    : ""
              }`
            : "this account is invoiced on a retainer and has no credit balance"
          : wallet.error
            ? "the balance failed to load"
            : "still loading",
      },
      ...(wallet.data?.payment_disputed
        ? [
            {
              key: "payment_disputed",
              label: "Is a payment disputed?",
              value: "yes: the bank is deciding it, and no outgoing call is placed until then, even after adding credit",
            },
          ]
        : []),
      ...(dashboard.data
        ? [
            { key: "calls_today", label: "Calls today", value: String(dashboard.data.calls_today) },
            { key: "calls_7d", label: "Calls in the last 7 days", value: String(dashboard.data.calls_7d) },
            { key: "calls_prev_7d", label: "Calls in the 7 days before that", value: String(dashboard.data.calls_prev_7d) },
            {
              key: "avg_duration_s_7d",
              label: "Average completed call length, last 7 days (seconds)",
              value: dashboard.data.avg_duration_s_7d == null ? "not measurable yet" : String(dashboard.data.avg_duration_s_7d),
            },
            { key: "leads_new_7d", label: "People who showed interest in the last 7 days", value: String(dashboard.data.leads_new_7d) },
            { key: "leads_new_prev_7d", label: "People who showed interest in the 7 days before that", value: String(dashboard.data.leads_new_prev_7d) },
            { key: "hot_leads_open", label: "People at Goal reached, waiting for a follow-up", value: String(dashboard.data.hot_leads_open) },
            {
              key: "after_hours_captured_7d",
              label: "Captured after hours, last 7 days",
              value: String(dashboard.data.after_hours_captured_7d),
            },
            {
              key: "after_hours_basis",
              label: "How after-hours is decided",
              value:
                dashboard.data.after_hours_basis === "business_hours"
                  ? "the recorded opening hours"
                  : "the 9am-9pm IST default, because no opening hours are recorded",
            },
            {
              key: "sentiment_split",
              label: "Sentiment split of scored calls",
              value:
                Object.entries(dashboard.data.sentiment_split ?? {})
                  .map(([mood, count]) => `${mood}: ${count}`)
                  .join(", ") || "no calls scored yet",
            },
          ]
        : []),
      ...(attention.data
        ? [
            {
              key: "attention_total",
              label: "Things waiting on the attention queue",
              value: String(attention.data.total),
            },
          ]
        : []),
      ...(usage.data
        ? [
            { key: "month_charges_inr", label: isPrepaid(usage.data.plan_tier) ? "Spent on calls this month (INR)" : "Charges this month (INR)", value: usage.data.month_charges_inr },
            { key: "minutes_used", label: "Minutes used this month", value: usage.data.minutes_used },
            { key: "included_minutes", label: "Minutes included in the plan", value: String(usage.data.included_minutes) },
          ]
        : []),
      {
        key: "recent_calls_shown",
        label: "Rows in the Latest calls panel",
        value: recent.data ? String(recent.data.length) : "not loaded",
      },
    ],
    apply: noFill,
  });

  /*
   * WHETHER THIS OWNER IS SENT TO "MEET YOUR AGENT" IS PART OF LOADING. Rendering the
   * dashboard while the answer is in flight, or while the redirect is on its way, flashed
   * a full dashboard at a brand-new owner a moment before it was replaced. Each read that
   * FAILS, or is paused offline, lets the page through rather than holding it: only a read
   * actually in flight (`isLoading`, and for a few seconds only), or a redirect already decided,
   * keeps the skeleton.
   */
  const firstRunUndecided = !session.impersonateOrg && (deciding || firstRunUnstarted);

  if (firstRunUndecided || dashboard.isLoading || holding) {
    return (
      <>
        <PageTop />
        <PageStack>
          <Panel>
            <Skeleton rows={2} />
          </Panel>
          <PageColumns
            side={
              <Panel>
                <Skeleton rows={4} />
              </Panel>
            }
          >
            <Panel>
              <Skeleton rows={8} />
            </Panel>
          </PageColumns>
        </PageStack>
      </>
    );
  }

  /*
   * A refusal we received, or an answer that never arrived — one branch, because to the
   * owner they are the same sentence and it is not "nothing happened today". `!data`
   * covers a query TanStack has PAUSED (offline): not loading, no error, no data.
   */
  if (!dashboard.data) {
    return (
      <Panel>
        <ProblemNotice
          what={say("Your dashboard did not load.")}
          error={dashboard.error ?? new Error(HOME.offline)}
          onRetry={() => void dashboard.refetch()}
        />
      </Panel>
    );
  }

  const data = dashboard.data;
  const firstAgent =
    agents.data?.length === 0 && agentAccess.allowed ? { started: firstRunDue && !firstRunUnstarted } : null;
  // While the account is still being set up the steps ARE the page; afterwards they stand beside
  // the figures as "Needs you".
  const settingUp = firstAgent !== null || goLiveOffered(goLive.data);
  // THE BRIEF CARD (W12.1): the first block while there is no agent, a row under the results
  // after, so an owner who just gave one its job is not asked for it again (24 Dec 2026); only for a role that may create agents.
  // Null until the roster is read; a failed read shows neither (the roster says why).
  const hasAgent = agents.isSuccess ? agents.data.length > 0 : null;
  const jobs =
    agentAccess.allowed && agents.isSuccess ? (
      <JobStartersCard
        session={session}
        slug={slug}
        href={(path) => href(`/c/${slug}${path}`)}
        folded={hasAgent === true}
        firstAgent={hasAgent === false}
      />
    ) : null;
  const nextSteps = (
    <NextSteps
      data={data}
      attention={attention}
      wallet={wallet}
      gaps={gaps}
      readiness={readiness}
      profile={profile.data}
      guide={goLive.data}
      retryGuide={goLive.isError ? () => void goLive.refetch() : undefined}
      firstAgent={firstAgent}
      canHideSetup={setupAccess.allowed}
      canAddCredit={creditAccess.allowed}
      session={session}
      href={(path) => href(`/c/${slug}${path}`)}
      folded={!settingUp}
    />
  );

  const path = (to: string) => href(`/c/${slug}${to}`);
  // Counted only from a read that arrived: while it is in flight nothing is claimed, and a failed
  // one says so in the notices below rather than reading as "nobody is on a call".
  const onCalls = new Map<string, number>();
  if (live.isSuccess) {
    for (const call of live.data) {
      if (call.agent_id) onCalls.set(call.agent_id, (onCalls.get(call.agent_id) ?? 0) + 1);
    }
  }

  const offered = recapActions({
    data,
    agents: agents.data?.filter((agent) => !isDeleted(agent)),
    wallet: wallet.data,
    campaigns: campaigns.data,
    access: {
      addCredit: creditAccess.allowed,
      createAgent: agentAccess.allowed,
      runCampaigns: campaignAccess.allowed,
    },
  });
  const actions = placeActions(offered);
  // What the top has no room for, on this width or on a phone, keeps a place further down.
  const further = (key: "campaign" | "create-agent") => offered.find((action) => action.key === key && action !== actions.phone);
  const campaignsRow = further("campaign");
  const addAgent = further("create-agent");
  // An invoiced account has no credit to show, and staff are not shown the month's bill.
  const showsMoney = seesSpend || !wallet.data || walletState(wallet.data) !== "not-prepaid";
  // On a phone what needs you comes after the calls, unless calls have stopped: that cannot wait.
  const stopped = wallet.data !== undefined && walletState(wallet.data) === "stopped";

  return (
    <>
      {besideTheName(actions) ? <CampaignTop list /> : null}
      <PageTop
        actions={
          <>
            <DateRangePicker
              label="Dates"
              hideLabel
              value={range}
              onChange={setChosen}
              presets={[
                ...defaultRangePresets(),
                { label: "Last 90 days", range: () => ({ start: addDays(today, -89), end: today }) },
                { label: "Last 12 months", range: () => ({ start: addDays(today, -364), end: today }) },
              ]}
              clearable={chosen !== null}
              clearLabel="Show the last 30 days"
              max={today}
              min={addDays(today, -732)}
              className="min-w-0 max-sm:order-last sm:w-60"
            />
            <WeekActions actions={actions} quiet={settingUp} href={path} />
          </>
        }
      />
      <PageStack>
        {/* What has gone wrong, each rendering nothing when there is nothing to say. */}
        <Panel className="space-y-2 py-3! empty:hidden">
          {/* A poll that failed after the figures arrived: they stay (they were true when read)
              and this says they may be behind. */}
          {dashboard.error ? <ProblemNotice what={say("These figures did not refresh.")} error={dashboard.error} onRetry={() => void dashboard.refetch()} /> : null}
          <LineNotice session={session} href={path("/settings/line-protection")} />
          {numbers.isError ? (
            <ReadFailedRow
              action={
                <button type="button" onClick={() => void numbers.refetch()} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
                  {HOME.tryAgain}
                </button>
              }
            >
              {HOME.numbersFailed}
            </ReadFailedRow>
          ) : null}
          {/* Kept through a re-read that failed: a number about to be lost is not news to take back. */}
          {numbers.data ? <HeldNumberNotice numbers={numbers.data} topUpHref={path("/billing?tab=credits")} /> : null}
          {live.isError ? (
            <ReadFailedRow
              action={
                <button type="button" onClick={() => void live.refetch()} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
                  {HOME.tryAgain}
                </button>
              }
            >
              {HOME.liveFailed}
            </ReadFailedRow>
          ) : null}
        </Panel>

        {data.trial?.on_trial ? <TrialCallPanel slug={slug} trial={data.trial} canAddCredit={creditAccess.allowed} /> : null}

        {/* With no agent live, giving one a job is the page; the steps lead while the account is
            being set up. Each fact on this page is still said once. */}
        {hasAgent === false ? jobs : null}
        {settingUp ? nextSteps : null}

        <WeekRecap data={data} stats={stats} agents={agents.data} />

        <IncomingCalls slug={slug} noCredit={stopped} />

        {/* What Pip noticed, under the figures: none of it is a fault. */}
        <Panel className="space-y-2 py-3! empty:hidden">
          <PipNotes
            session={session}
            onOpen={({ route }) => {
              const to = resolveDestination(route, slug);
              if (to !== null) openPage(href(to));
            }}
            onAsk={(prompt) => openAssistant({ prompt })}
          />
        </Panel>

        {/* `place` is the order on a phone, where both columns are one. */}
        <PageColumns
          mixed
          side={
            <>
              <InOrder place={stopped ? 1 : 4}>{settingUp ? null : nextSteps}</InOrder>
              <InOrder place={5}>
                <NextMonth forecast={forecast.data} />
              </InOrder>
              <InOrder place={5}>
                <AgentsAtAGlance
                  agents={agents}
                  onTrial={data.trial?.on_trial === true}
                  live={onCalls}
                  href={path}
                  add={addAgent && { href: path(addAgent.href), phoneOnly: actions.top.includes(addAgent) }}
                />
              </InOrder>
              <InOrder place={6}>
                {/* MONEY: what is left to spend, then what this month has cost. Each read has
                    its own loading and failure arm (§52); a failed read is never a dash. */}
                {showsMoney ? (
                  <Panel as="section">
                    <h2 className="sr-only">{say("Credit and spend")}</h2>
                    <PanelSections>
                      <CallingCreditTile
                        wallet={wallet}
                        href={path("/billing?tab=credits")}
                        canAddCredit={creditAccess.allowed}
                      />
                      {seesSpend && <SpendThisMonth usage={usage} href={path("/billing?tab=usage#where-it-went")} />}
                    </PanelSections>
                  </Panel>
                ) : null}
              </InOrder>
            </>
          }
        >
          <InOrder place={2}>
            <Panel>
              <DailyCalls days={timeline.data?.days ?? []} range={range} today={data.calls_today} loading={!timeline.data} />
            </Panel>
          </InOrder>
          <InOrder place={3}>
            <MonthByMonth session={session} />
          </InOrder>
          <InOrder place={3}>
            <LatestCalls recent={recent} allHref={path("/calls")} callHref={(id) => path(`/calls/${id}`)} />
          </InOrder>
          <InOrder place={7}>
            {/* The quieter parts, one row each with its answer on it. The rows' answers start on one
                line, and Open all is left out: it stands level with tabs, which this page has none of. */}
            <div className="[&>div>button]:hidden">
              <FoldGroup rows className="sm:[&>[data-fold-row]>div:first-child>h2]:min-w-55">
                {/* `?? {}` is a PAYLOAD default, not an envelope one: `data` is narrowed above, and
                    the splits are optional on the wire because they have a server-side default. An
                    absent split from a response that arrived means none was counted. */}
                <OutcomeSplit
                  split={data.outcome_split ?? {}}
                  spoke={data.calls_connected_7d}
                  missed={data.calls_not_connected_7d}
                />
                <SentimentSplit split={data.sentiment_split ?? {}} />
                <PinnedRow session={session} realm="client" canEdit={pinAccess.allowed} />
                <CostPerLead session={session} href={path("/billing?tab=usage#cost-per-result")} />
                <AfterHours
                  count={data.after_hours_captured_7d}
                  basis={data.after_hours_basis}
                  hoursHref={agentAccess.allowed ? setupHref(path, "hours") : undefined}
                />
                <DailySummaryOffer session={session} />
                {hasAgent === true ? jobs : null}
                {campaignsRow ? (
                  <section data-fold-row className="overflow-hidden border-line bg-surface">
                    <ul>
                      <LinkRow
                        href={path(campaignsRow.href)}
                        icon={Megaphone}
                        place="rose"
                        title={say("Campaigns")}
                        value={campaignsSaid(campaigns.data)}
                      />
                    </ul>
                  </section>
                ) : null}
              </FoldGroup>
            </div>
          </InOrder>
        </PageColumns>
      </PageStack>
    </>
  );
}

/** The most campaigns `GET /v1/campaigns` answers with, newest first. */
const CAMPAIGNS_READ = 100;

/** How many campaigns are calling now, or how many there are. Nothing while they are unread. */
function campaignsSaid(campaigns: CampaignSummary[] | undefined): string | undefined {
  if (!campaigns) return undefined;
  const running = campaigns.filter((campaign) => campaign.status === "running").length;
  // The read holds the newest hundred, so a full one is not a count of them all.
  const n = formatCount(campaigns.length) + (campaigns.length >= CAMPAIGNS_READ ? "+" : "");
  const all = sayCount(campaigns.length, "{n} campaign", "{n} campaigns", { n });
  return running > 0 ? say("{running} running of {n}", { running: formatCount(running), n }) : all;
}
