"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { problemToast, useActionFeedback } from "@/components/arc/feedback";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { InlineEdit } from "@/components/arc/inline-edit";
import { AgentName } from "@/components/console/agentMark";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { Tabs, type TabItem } from "@/components/interior/tabs";
import { TabCount } from "@/components/console/tabCount";
import { NoticeBox, ProblemNotice, RestrictionNote, Skeleton, formatCount, formatIST } from "@/components/ui";
import {
  useCampaignProgress,
  useCampaignResults,
  useLaunchCampaign,
  useLaunchCheck,
  usePauseCampaign,
  useScheduleCampaign,
  useSetRecurrence,
  useUnscheduleCampaign,
  useUpdateCampaign,
} from "@/lib/api/campaigns";
import { useCampaignQuestions, useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import { useCampaignMessage, useSetPlaysMessage } from "@/lib/api/playedMessage";
import { useWriteAccess } from "@/lib/api/hooks";
import { SHOW_FINDING_EVENT } from "@/lib/api/scriptChecks";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { usePhoneServiceDown } from "@/lib/api/phoneService";
import { placeOf } from "@/lib/places";
import { useClientRealm } from "@/lib/api/session";
import { useSortedPeople } from "@/lib/api/sortedPeople";
import { useOwnWords } from "@/lib/api/ownWords";

import { AnswersOnlyNotice } from "../CallingOutNotice";
import { RecordLoading } from "../ClientPageTop";
import { DraftPeople } from "./DraftPeople";
import { ArmingForms } from "./ArmingForms";
import { AgentSection, ImproveTab, TestCallSection } from "./CampaignBoosters";
import { CampaignNotes } from "./CampaignNotes";
import { campaignRun, nextTryWords } from "./campaignProgress";
import { CampaignHeaderActions } from "./CampaignHeaderActions";
import { CampaignReceipt } from "./CampaignReceipt";
import { CampaignResults, PlayedFigures, ResultFigures } from "./CampaignResults";
import { CampaignSettings } from "./CampaignSettings";
import { CampaignStateNotice } from "./CampaignStateNotice";
import { CampaignWorkspace } from "./CampaignWorkspace";
import {
  CampaignSectionsProvider,
  complianceCardId,
  DRAFT_TABS,
  LAUNCHED_TABS,
  SCRIPT_SECTION,
  campaignTabFor,
  linkedCampaignTab,
  markSections,
  messageTabs,
  peopleSectionId,
  type CampaignTab,
} from "./campaignSections";
import { AfterCutShort } from "./CutShortPeople";
import { CampaignTop } from "./CampaignTop";
import { FoldGroup, FoldSection, HideFolds } from "./FoldSection";
import { MessageSection } from "./MessageSection";
import { OnTheCall } from "./OnTheCall";
import { withoutScriptChecks } from "./blockerCopy";
import { settingsLine } from "./campaignSummary";
import { JobAlerts } from "./JobAlerts";
import { JobIntegrations } from "./JobIntegrations";
import { FROM_LIST, jobBack } from "./jobBack";
import { jobFacts } from "./jobFacts";
import { OtherCallSettings } from "./OtherCallSettings";
import { AnswersBeforeStart } from "./AnswersBeforeStart";
import { LaunchGate, useChecksLeft } from "./LaunchGate";
import { ScheduleCards } from "./ScheduleCards";
import { StartCampaign } from "./StartCampaign";
import { useScheduleForm } from "./campaignForm";
import { CampaignStatusPill } from "./campaignStatus";

/*
 * The set-up tabs (Script, People, Settings, Checks) stay mounted while hidden, so a jump to
 * one of their sections always finds its element and a half-filled form survives a look at
 * another tab. The panels only a launched campaign shows (the live run, the day-by-day
 * chart, the calls, Improve) are their own chunks, loaded when their tab opens.
 */
const panelLoading = () => <Skeleton rows={4} />;
const CampaignRun = dynamic(() => import("./CampaignRun").then((m) => m.CampaignRun), { loading: panelLoading });
const RunSteps = dynamic(() => import("./CampaignRun").then((m) => m.RunSteps));
const CampaignDays = dynamic(() => import("./CampaignTimeline").then((m) => m.CampaignDays), {
  loading: panelLoading,
});
const CampaignCalls = dynamic(() => import("./CampaignCalls").then((m) => m.CampaignCalls), { loading: panelLoading });
const PeopleOfGroup = dynamic(() => import("./SortedPeople").then((m) => m.PeopleOfGroup), { loading: panelLoading });
const AfterTheCalls = dynamic(() => import("./SortedPeople").then((m) => m.AfterTheCalls));
const CampaignLeads = dynamic(() => import("./CampaignLeads").then((m) => m.CampaignLeads), { loading: panelLoading });
const CampaignQuestions = dynamic(() => import("./CampaignQuestions").then((m) => m.CampaignQuestions), {
  loading: panelLoading,
});

const SET_UP_TABS: readonly CampaignTab[] = ["script", "people", "settings", "checks"];

/** The open tab is lit in the campaigns' own colour, as the menu's row is (`data-place` round the tabs). */
const TAB_ACCENT = "bg-(--place-tint) text-ink";

function tabLabel(tab: CampaignTab, leads: string, plays: boolean): string {
  switch (tab) {
    case "script":
      return plays ? "Message" : "Script";
    case "people":
      return "People";
    case "settings":
      return "Settings";
    case "checks":
      return "Checks";
    case "progress":
      return "Progress";
    case "leads":
      return leads;
    case "undecided":
      return "Undecided";
    case "calls":
      return "Calls";
    case "improve":
      return "Improve";
  }
}

/**
 * `/c/{slug}/campaigns/{id}`: ONE CAMPAIGN, at its own address (D-773), in tabs by the
 * owner's question (redesign plan §3, 28 Nov 2026).
 *
 * - Not launched yet: **Script** (what it is for, what it says, who says it, a test call),
 *   **People**, **Settings** (when it calls, alerts, the rest), **Checks** (the compliance
 *   gate). Start campaign sits in the page header, so it is in reach on every tab.
 * - Launched: **Progress** first, because how it is going is what an owner comes back for,
 *   then **Leads** (who it won, and their CSV), **Calls**, the same set-up tabs, and **Improve** (questions to answer first).
 *
 * A campaign that plays a message (D-1335) has Message in the script's place, and no Improve.
 *
 * Why it is not calling, when it is not, sits above the tabs: a pause or a refusal is the
 * first thing the owner must act on. Every figure is the server's or is not shown.
 */
export function CampaignScreen({ slug, campaignId }: { slug: string; campaignId: string }) {
  const { session, href } = useClientRealm();
  const phoneServiceDown = usePhoneServiceDown(session);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const progress = useCampaignProgress(session, campaignId);
  const message = useCampaignMessage(session, campaignId);
  const setPlays = useSetPlaysMessage(session, campaignId);
  useActionFeedback(setPlays, { errorDisplay: "inline" });
  // A press stands from the moment it is made; a refusal gives back what was there.
  const known = message.data ?? progress.data;
  const plays = setPlays.isPending ? setPlays.variables : known?.plays_message === true;
  const check = useLaunchCheck(session, campaignId, plays ? withoutScriptChecks : undefined);
  // Its section is made once it is first needed and then kept, so its typed words are too.
  const [playedOnce, setPlayedOnce] = useState(false);
  if (plays && !playedOnce) setPlayedOnce(true);
  const launch = useLaunchCampaign(session, campaignId);
  const setStatus = usePauseCampaign(session, campaignId);
  const schedule = useScheduleCampaign(session, campaignId);
  const unschedule = useUnscheduleCampaign(session, campaignId);
  const repeat = useSetRecurrence(session, campaignId);
  const launchFeedback = useActionFeedback(launch, { errorTitle: "Could not launch this campaign", errorDisplay: "inline" });
  // The start and stop dialogs each show their own refusal. The words are the buttons': this
  // page has Start and Stop, no Pause or Resume.
  const setStatusFeedback = useActionFeedback(setStatus, {
    errorDisplay: "inline",
    successToast: (_out, action) => (action === "pause" ? "Campaign stopped" : "Campaign started"),
    successDescription: (_out, action) => (action === "pause" ? "Start it again whenever you like." : undefined),
  });
  // Start's dialog and the button in Checks share one launch; its state shows where it was pressed.
  const [renaming, setRenaming] = useState(0);
  const [launchedFrom, setLaunchedFrom] = useState<"checks" | "dialog">("dialog");
  // The armed schedule shows in its own card, so its arrival is said.
  const scheduleFeedback = useActionFeedback(schedule, {
    errorDisplay: "inline",
    successToast: (_out, startIso) => `Starts ${formatIST(startIso)}`,
  });
  // One request ends a repeat and a one-time start alike, and by its answer the page no longer
  // knows which it was.
  const endsRepeat = useRef(false);
  const unscheduleFeedback = useActionFeedback(unschedule, {
    errorTitle: "Could not cancel the schedule",
    successToast: () => (endsRepeat.current ? "It will not repeat" : "Schedule cancelled"),
    successDescription: () => (endsRepeat.current ? undefined : "It will not start on its own any more."),
  });
  const repeatFeedback = useActionFeedback(repeat, { errorDisplay: "inline", successToast: "Repeat set" });
  const rename = useUpdateCampaign(session, campaignId);
  // Inline: the field stays open with the refusal under it (`InlineEdit`).
  const renameFeedback = useActionFeedback(rename, { errorDisplay: "inline" });
  // The new name stands from the moment it is saved, not from the next read of the campaign.
  const renamed = rename.isSuccess && progress.dataUpdatedAt < rename.submittedAt ? rename.variables?.name : undefined;
  const scheduleForm = useScheduleForm();
  const write = useWriteAccess(session, "leads:dispatch", "start or run campaigns");
  const refusal = write.allowed ? undefined : (write.reason ?? undefined);
  const checksLeft = useChecksLeft(check);

  const data = progress.data;
  const status = data?.status ?? null;
  const launched = status !== null && !["draft", "scheduled"].includes(status);
  const live = status === "running" || status === "paused";
  const own = useOwnWords();
  const results = useCampaignResults(session, campaignId, live, launched);
  // The Interested and Undecided tabs count them; a message played to people asks nobody anything.
  const sorted = useSortedPeople(session, campaignId, launched && !plays);
  // The Improve tab counts them; a draft has no Improve tab, so it asks for none.
  const questions = useCampaignQuestions(session, campaignId, launched && !plays);
  const list = { href: href(`/c/${slug}/campaigns`), label: "All campaigns" };
  const fromList = params.get("from") === "list" ? `?${FROM_LIST}` : "";
  const back = jobBack({
    from: params.get("from"),
    agentId: data?.agent_id,
    agentName: data?.agent_name,
    list,
    agentHref: (id) => href(`/c/${slug}/agents/${id}`),
  });

  // The open tab: the owner's choice, else the one the link names (`?tab=`), else the first.
  const every = launched ? LAUNCHED_TABS : DRAFT_TABS;
  const tabs = plays ? messageTabs(every, results.data?.interested_leads ?? 0) : every;
  const asked = linkedCampaignTab(params.get("tab"), launched);
  const linked = plays && asked && !tabs.includes(asked) ? null : asked;
  const [chosen, setChosen] = useState<CampaignTab | null>(null);
  const current: CampaignTab =
    chosen && (tabs.includes(chosen) || chosen === linked) ? chosen : (linked ?? tabs[0]);
  const shownTabs = tabs.includes(current) ? tabs : [...tabs, current];

  // `?tab=` follows the open tab, so a reload or a shared link opens the same one. Through
  // the History API, which Next keeps in step, rather than a navigation that would refetch.
  const selectTab = useCallback(
    (tab: CampaignTab) => {
      setChosen(tab);
      const next = new URLSearchParams(window.location.search);
      next.set("tab", tab);
      window.history.replaceState(window.history.state, "", `${pathname}?${next.toString()}${window.location.hash}`);
    },
    [pathname],
  );

  // A link to a section (`#campaign-test` from the agent's Try it, `#campaign-alerts` from an
  // alert) opens the tab that holds it, then lands on it once the page has drawn. The same link
  // followed on the page itself changes only the address's end.
  const ready = data != null;
  const launchedNow = useRef(launched);
  launchedNow.current = launched;
  useEffect(() => {
    if (!ready) return undefined;
    const land = () => {
      const section = window.location.hash.slice(1);
      const tab = section ? campaignTabFor(section, campaignId, launchedNow.current) : null;
      if (!tab) return;
      setChosen(tab);
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => markSections([section], "focus")));
    };
    land();
    window.addEventListener("hashchange", land);
    return () => window.removeEventListener("hashchange", land);
    // Landed on once by itself, when the campaign first loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // "Show me" on a script line (from Checks, a refusal or a notice): the script sections
  // listen for it and land on the line, once their tab is the one showing.
  useEffect(() => {
    const show = () => selectTab("script");
    window.addEventListener(SHOW_FINDING_EVENT, show);
    return () => window.removeEventListener(SHOW_FINDING_EVENT, show);
  }, [selectTab]);

  /*
   * THIS CAMPAIGN, DECLARED TO THE ASSISTANT: facts only, no person. "Ask Pip about this
   * campaign" reads its results through the `campaign_detail` tool by this id. The main task
   * and script are read from what the script tab already loaded, never fetched for this.
   */
  const workspace = useCampaignWorkspace(session, campaignId, false);
  useCopilotSurface(
    data
      ? {
          route: `/c/${slug}/campaigns/${campaignId}`,
          title: data.name,
          realm: "client",
          fields: [],
          facts: [
            { key: "campaign_id", label: "This campaign's id", value: campaignId },
            { key: "agent_id", label: "The id of the agent that makes its calls", value: data.agent_id },
            { key: "agent_name", label: "The agent that makes its calls", value: data.agent_name },
            ...(workspace.data ? jobFacts(workspace.data) : []),
            { key: "status", label: "Status", value: data.status },
            { key: "pause_reason", label: "Why it is paused", value: data.pause_reason ?? "not paused" },
            {
              key: "not_calling",
              label: "Why it is calling nobody",
              value: data.not_calling.map((b) => b.rule).join(", ") || "nothing stops it",
            },
            { key: "people", label: "People on the list", value: String(data.total) },
            {
              key: "on_the_call",
              label: "What its calls do",
              value: plays ? "play a message; nobody talks, and the script is not used" : "the agent talks",
            },
          ],
          apply: () => undefined,
        }
      : null,
  );

  if (progress.isLoading) {
    return (
      <RecordLoading list="campaigns" />
    );
  }
  if (!data) {
    return (
      <PageStack>
        <PageTop back={list} title="Campaign" />
        <Panel>
          <ProblemNotice
            what="This campaign did not load."
            error={progress.error ?? new Error("This campaign did not load.")}
            onRetry={() => progress.refetch()}
          />
        </Panel>
      </PageStack>
    );
  }

  const armedScheduleWouldRefuse =
    status === "scheduled" &&
    check.data !== undefined &&
    !check.data.ready &&
    (data.schedule_blocked_rules?.length ?? 0) === 0;

  // People, the agent, hours and retries change in every state; a campaign can always be
  // started again (founder, 16 Nov 2026).
  const changeable = data.archived_at == null;
  const stopped = status === "cancelled" || status === "completed";

  const actionProps = {
    slug,
    campaignId,
    progress: data,
    setStatus,
    setStatusFeedback,
    canWrite: write.allowed,
    refusal,
    onGone: () => router.push(list.href),
    onCopied: (id: string) => router.push(href(`/c/${slug}/campaigns/${id}${fromList}`)),
    fromList,
  };
  const launchGate = (
    <LaunchGate
      slug={slug}
      campaignId={campaignId}
      status={status}
      check={check}
      progress={progress}
      launch={{
        ...launchFeedback,
        status: launchedFrom === "checks" ? launchFeedback.status : "idle",
        error: launchedFrom === "checks" ? launchFeedback.error : null,
        run: () => {
          setLaunchedFrom("checks");
          launchFeedback.run();
        },
      }}
      canWrite={write.allowed}
      writeReason={write.reason}
      refusal={refusal}
      onAddPeople={() => selectAndMark("people", peopleSectionId(campaignId))}
    />
  );
  const startButton = () => (
    <StartCampaign
      campaignId={campaignId}
      status={status}
      check={check}
      progress={progress}
      launch={{
        ...launchFeedback,
        run: () => {
          setLaunchedFrom("dialog");
          launchFeedback.run();
        },
      }}
      resume={setStatusFeedback}
      canWrite={write.allowed}
      refusal={refusal}
      quiet={data.archived_at != null}
      plays={plays}
    />
  );
  function selectAndMark(tab: CampaignTab, section: string) {
    selectTab(tab);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => markSections([section], "focus")));
  }

  const panels: Record<CampaignTab, () => ReactNode> = {
    script: () => (
      <FoldGroup rows>
        <OnTheCall view={message} set={setPlays} plays={plays} canWrite={write.allowed} refusal={refusal} />
        {plays || playedOnce ? (
          <HideFolds hidden={!plays}>
            <MessageSection
              campaignId={campaignId}
              agentId={data.agent_id}
              read={message}
              canWrite={write.allowed}
              refusal={refusal}
            />
          </HideFolds>
        ) : null}
        <HideFolds hidden={plays}>
          <CampaignWorkspace campaignId={campaignId} canWrite={write.allowed} refusal={refusal} judgedBy={data.goal} />
        </HideFolds>
        <AgentSection
          campaignId={campaignId}
          agentId={data.agent_id}
          status={status}
          editable={changeable}
          canWrite={write.allowed}
          refusal={refusal}
        />
        <HideFolds hidden={plays}>
          <CampaignNotes
            slug={slug}
            campaignId={campaignId}
            status={status}
            canWrite={write.allowed && changeable}
            refusal={refusal}
          />
        </HideFolds>
        {/* Last, because hearing it is how the owner proves what is above. */}
        <TestCallSection
          slug={slug}
          campaignId={campaignId}
          canWrite={write.allowed}
          refusal={refusal}
          agentId={data.agent_id}
          plays={plays}
        />
      </FoldGroup>
    ),
    // People to call: an Excel or CSV file, pasted rows, or one name and number at a time,
    // until it stops (founder, 16 Nov 2026: people may join mid-campaign).
    people: () => (
      <FoldGroup rows>
        <DraftPeople
          stopped={stopped}
          live={live}
          slug={slug}
          campaignId={campaignId}
          maxAttempts={data.retry_policy.max_attempts}
          nextTry={(at) => nextTryWords(data, at)}
          canWrite={write.allowed}
          refusal={refusal}
          total={data.total}
          status={data.status}
          plays={plays}
        />
      </FoldGroup>
    ),
    settings: () => (
      <FoldGroup rows>
        <ScheduleCards
          campaignId={campaignId}
          status={status}
          progress={progress}
          unschedule={{
            ...unscheduleFeedback,
            run: () => {
              endsRepeat.current = data.recurrence != null;
              unscheduleFeedback.run();
            },
          }}
          armedScheduleWouldRefuse={armedScheduleWouldRefuse}
          canWrite={write.allowed}
          refusal={refusal}
        />
        <OtherCallSettings
          campaignId={campaignId}
          progress={data}
          numberEditable={status === "draft"}
          editable={changeable}
          callingHours={data.calling_hours}
          retryPolicy={data.retry_policy}
          canWrite={write.allowed}
          refusal={refusal}
          startLater={
            check.data && status === "draft" ? (
              <ArmingForms
                campaignId={campaignId}
                progress={data}
                status={status}
                check={check}
                schedule={scheduleFeedback}
                repeat={repeatFeedback}
                scheduleForm={scheduleForm}
                canWrite={write.allowed}
                refusal={refusal}
                showRepeat={false}
              />
            ) : undefined
          }
        />
        <JobIntegrations kind="campaign" jobId={campaignId} jobName={data.name} />
        <JobAlerts kind="campaign" jobId={campaignId} />
        {/* Launched: the checks as they were answered, kept with the rest of its settings. */}
        {launched && launchGate}
      </FoldGroup>
    ),
    checks: () => (
      <FoldGroup rows>
        {launchGate}
        {/* What callers will ask is for an agent that answers. */}
        {plays ? null : <AnswersBeforeStart slug={slug} />}
      </FoldGroup>
    ),
    progress: () => plays ? (
      <div className="flex flex-col gap-5">
        <CampaignRun progress={data} campaignId={campaignId} plays />
        <PlayedFigures results={results} />
      </div>
    ) : (
      <FoldGroup rows>
        {/* While it still calls, most people are only not reached yet. */}
        {data.status === "completed" ? <AfterTheCalls slug={slug} campaignId={campaignId} onOpen={(next) => selectTab(next === "interested" ? "leads" : "undecided")} /> : null}
        <AfterCutShort slug={slug} campaignId={campaignId}>
          {/* How far it has got and what came of it stand open; what explains them is folded. */}
          <CampaignRun progress={data} campaignId={campaignId} />
          <ResultFigures results={results} />
          <CampaignResults
            slug={slug}
            campaignId={campaignId}
            results={results}
            onSeeLeads={() => selectTab("leads")}
            steps={<RunSteps progress={data} />}
            action={
              <AskAssistant
                label={`Ask ${ASSISTANT_NAME} about this campaign`}
                prompt={`Tell me about the campaign "${data.name}": why calls did not connect, what callers asked about, and who I should follow up.`}
              />
            }
          />
          <CampaignDays campaignId={campaignId} launchedAt={data.launched_at} />
          <FoldSection title="Settings" tone="settings" value={settingsLine(data)}>
            <CampaignSettings slug={slug} campaignId={campaignId} progress={data} />
          </FoldSection>
        </AfterCutShort>
      </FoldGroup>
    ),
    leads: () => (
      <PeopleOfGroup slug={slug} campaignId={campaignId} group="interested">
        <CampaignLeads id={campaignId} name={data.name} results={results.data} />
      </PeopleOfGroup>
    ),
    undecided: () => <PeopleOfGroup slug={slug} campaignId={campaignId} group="undecided" />,
    // The calls and their recordings; who was called, person by person, is on People.
    calls: () => (
      <FoldGroup rows>
        <FoldSection title="Calls" tone="people" defaultOpen>
          {campaignRun(data).called === 0 ? (
            <p className="text-body text-ink-muted">No calls yet. They show here once it calls.</p>
          ) : (
            <CampaignCalls slug={slug} campaignId={campaignId} />
          )}
        </FoldSection>
      </FoldGroup>
    ),
    // What the agent could not answer comes first: answering it is the quickest win.
    improve: () => (
      <div className="flex flex-col gap-(--panel-gap)">
        <Section panel title="Questions to answer" headingLevel={2}>
          <CampaignQuestions
            slug={slug}
            campaignId={campaignId}
            onSeeScript={() => selectAndMark("script", SCRIPT_SECTION)}
          />
        </Section>
        <Section title="More ways to improve it" headingLevel={2}>
          <ImproveTab
            slug={slug}
            campaignId={campaignId}
            canWrite={write.allowed}
            refusal={refusal}
            agentId={data.agent_id}
            status={status}
          />
        </Section>
      </div>
    ),
  };

  const counts: Partial<Record<CampaignTab, number | null>> = {
    checks: launched ? null : checksLeft,
    leads: results.data?.interested_leads,
    undecided: sorted.data?.groups.undecided?.count,
    improve: questions.data?.length,
  };
  const items: TabItem[] = shownTabs.map((tab) => ({
    value: tab,
    label: tabLabel(tab, own.sales ? own.People : "Interested", plays),
    accent: TAB_ACCENT,
    after: counts[tab] ? <TabCount value={counts[tab]} /> : undefined,
  }));

  return (
    <CampaignSectionsProvider campaignId={campaignId} launched={launched} selectTab={selectTab}>
      <PageStack>
          <CampaignTop />
          <PageTop
            back={back}
            title={renamed ?? data.name}
            titleControl={
              <InlineEdit
                value={renamed ?? data.name}
                label="Campaign name"
                textClassName="text-title sm:text-[1.75rem] sm:leading-9 font-medium"
                maxLength={120}
                wrap
                validate={(next) => (next.length < 2 ? "Use at least 2 characters." : null)}
                status={renameFeedback.status}
                errorMessage={problemToast(rename.error, "Could not save that name").description}
                disabled={!write.allowed}
                quiet
                begin={renaming}
                onSave={(name) => renameFeedback.run({ name })}
              />
            }
            status={
              // On a phone the name's box takes the line while it is typed in, so its state waits.
              <span className="max-sm:[header:has(h1_form)_&]:hidden">
                <CampaignStatusPill
                  status={data.status}
                  pauseReason={data.pause_reason}
                  notCalling={data.not_calling.length > 0}
                  phoneServiceDown={phoneServiceDown}
                  waitingForPeople={data.waiting_for_people}
                />
              </span>
            }
            summary={
              <>
                <Link href={href(`/c/${slug}/agents/${data.agent_id}`)} className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:relative touch:after:absolute touch:after:-inset-y-4 touch:after:inset-x-0 touch:after:content-['']">
                  <AgentName id={data.agent_id} name={data.agent_name} />
                </Link>
              </>
            }
            // The one thing to do now is a button, on every tab: Start, or Stop while it calls. The rest
            // is in the menu beside it.
            actions={
              <>
                {status === "running" ? null : startButton()}
                <CampaignHeaderActions {...actionProps} onRename={() => setRenaming((n) => n + 1)} />
              </>
            }
          />
        <Panel className="space-y-3 empty:hidden">
          <RestrictionNote reason={write.reason} />
          {data.archived_at == null && <AnswersOnlyNotice />}

          {data.archived_at != null && (
            // F-10: why this campaign calls nobody, and who put it away.
            <NoticeBox tone="neutral" title="Archived. It calls nobody.">
              {data.archived_by_realm === "admin"
                ? `Archived by our team. Why: ${data.archive_reason ?? "not given"}`
                : "Restore it to use it again."}
            </NoticeBox>
          )}

          <ReadAgainFailed what="This campaign did not load again." read={progress} />

          <CampaignStateNotice
            slug={slug}
            campaignId={campaignId}
            progress={data}
            canWrite={write.allowed}
            refusal={refusal}
            onConfirmConsent={() => selectAndMark("settings", complianceCardId(campaignId))}
          />

          {data.status === "running" && data.holiday_today && (
            <p role="status" className="text-body text-ink">
              Holiday: not calling today.
            </p>
          )}

          {launch.data && launch.data.dialable > 0 && status !== "paused" && !stopped && (
            <p role="status" className="text-body text-ink-muted">
              Calling {formatCount(launch.data.dialable)} {launch.data.dialable === 1 ? "person" : "people"}.
              {launch.data.dnc_scrubbed > 0 &&
                ` ${formatCount(launch.data.dnc_scrubbed)} skipped: on do-not-call.`}
            </p>
          )}
        </Panel>

        {/* Before launch, what Start will do sits beside the tabs (a fold above them on a phone). */}
        <div
          data-place={placeOf(pathname)}
          className={launched ? "" : "flex flex-col gap-(--panel-gap) xl:grid xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start"}
        >
          {!launched && (
            <div className="xl:sticky xl:top-0 xl:order-2">
              <CampaignReceipt
                campaignId={campaignId}
                progress={data}
                startRefused={check.data !== undefined && !check.data.ready}
                plays={plays}
              />
            </div>
          )}
          <div className="min-w-0 xl:order-1">
            <Tabs
              label="This campaign"
              value={current}
              onValueChange={(next) => selectTab(next as CampaignTab)}
              variant="pills"
              items={items}
              keepMounted={SET_UP_TABS}
              panelClassName="pt-3.5"
              // Open all stands at the end of the tabs, inside the open one (`FoldGroup rows`).
              listClassName="sm:mr-32"
              renderPanel={(tab) => panels[tab as CampaignTab]()}
            />
          </div>
        </div>
      </PageStack>
    </CampaignSectionsProvider>
  );
}
