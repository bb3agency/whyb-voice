"use client";

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import { RotateCw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { FlashValue } from "@/components/console/valueFlash";
import { LiveActivity, useLiveActivity } from "@/components/interior/live-activity";
import { SkeletonSwap } from "@/components/interior/skeleton-swap";
import { Tabs } from "@/components/interior/tabs";
import { MAIN_CONTENT_ID, ProblemNotice, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { fallbackSurface } from "@/lib/copilot/fallback";
import { useAssistantRequests } from "@/lib/copilot/launcher";
import { useCopilotSurface, useCopilotSurfaceHolder, type SurfaceHolder } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import {
  useCopilotApprovals,
  useCopilotJobs,
  useRoutines,
  type CopilotJobOut,
  type Realm,
} from "@/lib/copilot/workspace";

import { useMediaQuery } from "@/lib/useMediaQuery";

import { CopilotPanel } from "../CopilotPanel";
import { ActivityLog } from "./ActivityLog";
import { ApprovalsInbox } from "./ApprovalsInbox";
import { Routines } from "./Routines";
import { PipSwitch } from "./PipSwitch";
import { PipWhatsApp } from "./PipWhatsApp";
import { TasksList } from "./TasksList";

type Destination = { route: string; screen: string; where: string };

/**
 * THE ASSISTANT'S OWN PAGE (D-694): the conversation, laid into the page rather than in a
 * side panel, and everything around it — what is waiting for the person, what is running,
 * the routines, and everything the assistant did with its Undo.
 *
 * The tab is in the address (`?tab=approvals`), so "Review approvals" in a task, a link
 * in an email or the browser's back button all land on the right part of the page.
 */
export function ClientAssistantWorkspace({
  session,
  route,
  onNavigate,
}: {
  session: Session;
  route: string;
  onNavigate: (destination: Destination) => void;
}) {
  const approvals = useCopilotApprovals(session);
  const jobs = useCopilotJobs(session);
  const routines = useRoutines(session);
  const waiting = approvals.data?.actions.length;
  const running = jobs.data?.jobs.filter(isRunning).length;
  const routinesOn = routines.data?.routines.filter((routine) => routine.enabled).length;
  const [tab, setTab] = useTabParam(CLIENT_TABS);
  const counts: Record<string, number | undefined> = {
    approvals: waiting,
    tasks: running,
    routines: routinesOn,
  };
  // Where the figures stand beside the tabs, the tabs do not say them again.
  const figuresBeside = useMediaQuery("(min-width: 1216px)");
  // "Ask Pip" pressed while another tab is open: the conversation is shown, and takes the words.
  useAssistantRequests(() => setTab("conversation"));
  const holder = useWorkspaceSurface(route, "client", [
    { key: "waiting", label: "Approvals waiting", value: String(waiting ?? "unknown") },
    { key: "running", label: "Background tasks running", value: String(running ?? "unknown") },
    { key: "routines", label: "Routines switched on", value: String(routinesOn ?? "unknown") },
  ]);
  const titleId = useId();

  return (
    <>
      <PageTop
        summary={`What ${ASSISTANT_NAME} does for you, and what waits for you.`}
      />
      <PageStack>
        {/* The figures stand beside the conversation where there is room for two columns. In one
            column they pushed the ask box off the screen, so there the tabs carry them; the gap
            between the two rows goes with them. */}
        <PageColumns
          className="[&>div]:gap-y-0"
          side={
            <div className="flex flex-col gap-(--panel-gap) @max-4xl:hidden">
              <Panel className="space-y-3">
                {[approvals, jobs, routines].every((read) => read.isError && read.data === undefined) ? (
                  <ProblemNotice
                    what="What waits for you and what is running did not load."
                    error={approvals.error}
                    onRetry={() => void Promise.all([approvals, jobs, routines].map((read) => read.refetch()))}
                  />
                ) : (
                <div className="-mx-2 -my-2 grid grid-cols-3 gap-1">
                  <Tile
                    label="Waiting for you"
                    read={approvals}
                    value={waiting}
                    due={(waiting ?? 0) > 0}
                    onOpen={() => setTab("approvals")}
                  />
                  <Tile label="Running now" read={jobs} value={running} onOpen={() => setTab("tasks")} />
                  <Tile label="Routines on" read={routines} value={routinesOn} onOpen={() => setTab("routines")} />
                </div>
                )}
                <RunningTask jobs={jobs.data?.jobs} approvalsListed={(waiting ?? 0) > 0} />
              </Panel>
              {waiting !== undefined && waiting > 0 && tab !== "approvals" ? (
                <Section
                  panel
                  title="Waiting for you"
                  action={
                    <button type="button" className={TEXT_ACTION} onClick={() => setTab("approvals")}>
                      Review
                    </button>
                  }
                >
                  <ul className="divide-y divide-line">
                    {approvals.data?.actions.slice(0, WAITING_SHOWN).map((row) => (
                      <li key={row.id} className="py-2.5 first:pt-0 last:pb-0">
                        <p className="text-body text-ink [overflow-wrap:anywhere]">
                          {row.summary ?? "A change waiting for you"}
                        </p>
                        <p className="text-meta text-ink-muted">Asked {formatIST(row.created_at)}</p>
                      </li>
                    ))}
                  </ul>
                </Section>
              ) : null}
            </div>
          }
        >
          <div className="min-w-0">
            <Tabs
              label={`${ASSISTANT_NAME}'s desk`}
              items={CLIENT_TABS.map((item) => ({
                value: item.value,
                label: counts[item.value] && !figuresBeside ? `${item.label} (${counts[item.value]})` : item.label,
              }))}
              value={tab}
              onValueChange={setTab}
              panelClassName="pt-5"
              keepMounted={["conversation"]}
              renderPanel={(value, selected) => {
                switch (value) {
                  case "approvals":
                    return (
                      <Panel>
                        <ApprovalsInbox session={session} />
                      </Panel>
                    );
                  case "tasks":
                    return (
                      <Panel>
                        <TasksList session={session} onOpenApprovals={() => setTab("approvals")} />
                      </Panel>
                    );
                  case "routines":
                    return (
                      <Panel>
                        <Routines session={session} />
                      </Panel>
                    );
                  case "activity":
                    return (
                      <Panel>
                        <ActivityLog session={session} realm="client" />
                      </Panel>
                    );
                  case "settings":
                    return (
                      <Panel className="space-y-8">
                        <PipSwitch session={session} />
                        <PipWhatsApp session={session} />
                      </Panel>
                    );
                  default:
                    return (
                      <CopilotPanel
                        session={session}
                        holder={holder}
                        realm="client"
                        labelledBy={titleId}
                        placement="page"
                        hidden={!selected}
                        onNavigate={onNavigate}
                      />
                    );
                }
              }}
            />
          </div>
        </PageColumns>
      </PageStack>
    </>
  );
}

/** The admin realm's page: the conversation and the activity log, with its Undo. */
export function AdminAssistantWorkspace({
  session,
  onNavigate,
}: {
  session: Session;
  onNavigate: (destination: Destination) => void;
}) {
  const [tab, setTab] = useTabParam(ADMIN_TABS);
  useAssistantRequests(() => setTab("conversation"));
  const holder = useWorkspaceSurface("/admin/assistant", "admin", []);
  const titleId = useId();
  return (
    <PageStack>
      <PageTop summary={`Your conversation with ${ASSISTANT_NAME}, and everything it changed.`} />
      <Tabs
        label={`${ASSISTANT_NAME}'s desk`}
        items={[...ADMIN_TABS]}
        value={tab}
        onValueChange={setTab}
        panelClassName="pt-5"
        keepMounted={["conversation"]}
        renderPanel={(value, selected) =>
          value === "activity" ? (
            <Panel>
              <ActivityLog session={session} realm="admin" />
            </Panel>
          ) : (
            <CopilotPanel
              session={session}
              holder={holder}
              realm="admin"
              labelledBy={titleId}
              placement="page"
              hidden={!selected}
              onNavigate={onNavigate}
            />
          )
        }
      />
    </PageStack>
  );
}

/** The newest few beside the conversation; the Approvals tab has them all. */
const WAITING_SHOWN = 3;

const CLIENT_TABS = [
  { value: "conversation", label: "Conversation" },
  { value: "approvals", label: "Approvals" },
  { value: "tasks", label: "Tasks" },
  { value: "routines", label: "Routines" },
  { value: "activity", label: "Activity" },
  { value: "settings", label: "Settings" },
] as const;

const ADMIN_TABS = [
  { value: "conversation", label: "Conversation" },
  { value: "activity", label: "Activity" },
] as const;

function isRunning(job: CopilotJobOut): boolean {
  return job.status === "queued" || job.status === "running";
}

function waitsForApproval(job: CopilotJobOut): boolean {
  return job.progress[job.progress.length - 1]?.kind === "approval";
}

/** The current tab, kept in `?tab=`; an unknown value falls back to the first tab. */
function useTabParam(tabs: readonly { value: string; label: string }[]): [string, (next: string) => void] {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const asked = params.get("tab");
  const tab = tabs.some((item) => item.value === asked) ? (asked as string) : tabs[0].value;
  const setTab = useCallback(
    (next: string) => {
      const query = new URLSearchParams(params.toString());
      if (next === tabs[0].value) query.delete("tab");
      else query.set("tab", next);
      const suffix = query.toString();
      router.replace(suffix ? `${pathname}?${suffix}` : pathname, { scroll: false });
    },
    [params, pathname, router, tabs],
  );
  return [tab, setTab];
}

/**
 * This page declares itself to the assistant like every other screen, with the counts it
 * shows as facts, and hands the same holder to the conversation it lays into the page.
 */
function useWorkspaceSurface(
  route: string,
  realm: Realm,
  facts: { key: string; label: string; value: string }[],
): SurfaceHolder {
  useCopilotSurface({ route, title: ASSISTANT_NAME, realm, fields: [], facts, apply: noFill });
  const declared = useCopilotSurfaceHolder();
  const fallback = useMemo<SurfaceHolder>(() => {
    const surface = fallbackSurface(route, realm);
    return { read: () => surface };
  }, [route, realm]);
  return declared ?? fallback;
}

/** One count, a button to the tab that lists it. The skeleton waits for a real number; a read
 *  that failed says so and is tried again from here. */
function Tile({
  label,
  read,
  value,
  due = false,
  onOpen,
}: {
  label: string;
  read: { isError: boolean; isFetching: boolean; refetch: () => unknown };
  value: number | undefined;
  /** Something waits for the person: the figure is in amber ink. */
  due?: boolean;
  onOpen: () => void;
}) {
  const failed = value === undefined && read.isError;
  return (
    <button
      type="button"
      onClick={failed ? () => void read.refetch() : onOpen}
      className="press flex min-w-0 flex-col justify-between rounded-md px-2 py-2 text-left hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      <span className="block text-meta leading-snug text-ink-muted">{label}</span>
      {failed ? (
        <span className="flex min-h-[34px] flex-wrap items-center gap-x-1.5 text-meta text-ink">
          <span>Could not check</span>
          <span className="inline-flex items-center gap-1 font-emphasis text-brand-strong">
            <RotateCw aria-hidden className={`h-3.5 w-3.5 ${read.isFetching ? "motion-safe:animate-spin" : ""}`} />
            Try again
          </span>
        </span>
      ) : (
      <SkeletonSwap ready={value !== undefined} lines={1} lineHeight={34} barHeight={14}>
        <span
          className={`block text-figure tabular-nums ${due ? "text-warn" : "text-ink"}`}
        >
          <FlashValue value={value === undefined ? null : String(value)}>{value ?? ""}</FlashValue>
        </span>
      </SkeletonSwap>
      )}
    </button>
  );
}

/**
 * The newest running task as a live pod: it says when one starts, peeks its latest step,
 * and says how it ended. Polling feeds it; it never asks the server for anything itself.
 */
function RunningTask({
  jobs,
  approvalsListed,
}: {
  jobs: CopilotJobOut[] | undefined;
  /** What a stopped task waits for is in the list of approvals already. */
  approvalsListed: boolean;
}) {
  const live = useLiveActivity({ linger: 4000 });
  const { start, update, succeed, fail, dismiss } = live;
  const tracked = useRef<string | null>(null);
  const current = jobs?.find((job) => isRunning(job) && !(approvalsListed && waitsForApproval(job)));
  const step = current?.progress[current.progress.length - 1];
  const latest = step?.text;
  const title = current !== undefined && waitsForApproval(current) ? "Waiting for you" : "A task is running";
  const finished = tracked.current === null ? undefined : jobs?.find((job) => job.id === tracked.current);

  useEffect(() => {
    if (current !== undefined) {
      if (tracked.current !== current.id) {
        tracked.current = current.id;
        start({ title, detail: latest ?? current.goal });
      } else if (latest !== undefined) {
        update({ title, detail: latest });
      }
      return;
    }
    if (tracked.current === null) return;
    tracked.current = null;
    if (finished?.status === "done") succeed({ title: "Task finished" });
    else if (finished?.status === "failed") fail({ title: "Task stopped" });
    else dismiss();
  }, [current, latest, title, finished, start, update, succeed, fail, dismiss]);

  if (live.activity === null) return null;
  return <LiveActivity activity={live.activity} onDismiss={dismiss} label="Background task" />;
}

/** Shared by both page modules: after a move, put the caret at the top of the new screen. */
export function focusMain(): void {
  requestAnimationFrame(() => document.getElementById(MAIN_CONTENT_ID)?.focus());
}

export type { Destination };
