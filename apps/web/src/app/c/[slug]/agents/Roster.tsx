"use client";

/**
 * THE ROSTER — every working-roster agent in one list, working ones first, one line each that
 * opens it: its mark and name, its state, today's calls and how set up it is. What it does, its
 * language, numbers, voice and last call are on its own page. Under the list, a folded row for the
 * deleted ones.
 *
 * The "is it live" test exists ONCE, in `@/lib/agentState.ts`, which the campaign picker and
 * the detail screen also read.
 *
 * Each row is ONE link (doctrine §4: one target per row), a "Try it" button that opens
 * the agent's practice chat, and a ⋯ menu. Delete in that menu opens a confirm dialog that states the four
 * consequences before it does anything; on a working agent it explains the one thing to do
 * first and offers that instead, because the server refuses to delete a live agent
 * (`agent_is_live`, D-527).
 */

import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { Headphones, Plus, Trash2 } from "lucide-react";

import {
  PRIMARY_BUTTON,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { useActionFeedback } from "@/components/arc/feedback";
import { AgentMark } from "@/components/console/agentMark";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import { ChipGroup } from "@/components/arc/chip-group";
import { RowMenu } from "@/components/arc/menu";
import { SearchField } from "@/components/arc/search-field";
import {
  useAgentLifecycle,
  useAgentStats,
  useArchivedAgents,
  type Agent,
  type AgentStats,
} from "@/lib/api/agents";
import { useAgentsToday, type AgentToday } from "@/lib/api/analytics";
import { useAccountReadiness, type AccountReadiness } from "@/lib/api/readiness";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { agentGroup } from "@/lib/agentState";

import { FoldSection } from "../campaigns/FoldSection";
import { LiveBadge } from "./AgentBadge";
import { TRY_PANEL_ANCHOR } from "./[agentId]/sections/agentSections";
import { DeleteAgentDialog } from "./AgentDialogs";
import { broughtBack } from "./AgentLifecycle";
import { ReadinessScore } from "./AgentReadiness";

/** The roster limit (`agents/roster.AGENT_ROSTER_LIMIT`): every listed agent gets its score. */
const ROSTER_LIMIT = 200;

/** Above this many agents the list gets a search box and the state chips. */
export const FIND_FROM = 5;

export type RosterState = "working" | "off" | "not_live";

/** Working: live on the calling system. Off: published once, switched off now. Not live yet:
 *  never published. The "is it live" test itself stays `agentGroup`'s. */
export function rosterState(agent: Agent): RosterState {
  if (agentGroup(agent) === "active") return "working";
  return agent.published ? "off" : "not_live";
}

const STATE_LABELS: Record<RosterState, string> = {
  working: "Live",
  off: "Ready",
  not_live: "Being set up",
};

export function Roster({
  agents,
  slug,
  toSettings = false,
}: {
  agents: Agent[];
  slug: string;
  /** The person came to change a setting: a row opens that agent's Settings. */
  toSettings?: boolean;
}) {
  const { href } = useClientRealm();
  const session = useClientSession();
  // A separate request over `calls`, the biggest table a tenant owns: the list paints first
  // and a row simply carries no activity line until its figures exist — never a zero.
  const stats = useAgentStats(session);
  // Today's line is a third read; until it arrives, or if it fails, a row shows the lifetime
  // line instead, never a "Today: 0" it does not know.
  const today = useAgentsToday(session);
  const [typed, setTyped] = useState("");
  // The box shows each letter at once; up to 200 rows under it follow when there is time.
  const query = useDeferredValue(typed);
  const [state, setState] = useState<RosterState | null>(null);
  // Like the figures: a row whose score has not arrived (or failed) shows none, never a 0.
  const readiness = useAccountReadiness(session, ROSTER_LIMIT);
  // The list, not the row or its dialog, holds the delete: the move's refresh is awaited, so
  // the deleted agent's row has already left the list when the move succeeds, and a feedback
  // hook unmounted with it would never say it worked. `target` outlives the dialog so the
  // toast can name the agent.
  const [target, setTarget] = useState<Agent | null>(null);
  const [asking, setAsking] = useState(false);
  const move = useAgentLifecycle(session, target?.id ?? "");
  const moveFeedback = useActionFeedback(move, {
    errorDisplay: "inline",
    // Switched off on the way, the dialog itself goes on to the delete question.
    successToast: (_data, step) => (target !== null && step === "archive" ? `${target.name} deleted` : null),
    undo: () => backFeedback.run("restore"),
  });
  const back = useAgentLifecycle(session, target?.id ?? "");
  const backFeedback = useActionFeedback(back, {
    errorTitle: `${target?.name ?? "The agent"} was not brought back`,
    successToast: (result) => broughtBack(`${target?.name ?? "The agent"} is back, switched off`, result),
  });
  const askToDelete = (agent: Agent) => {
    move.reset();
    setTarget(agent);
    setAsking(true);
  };

  if (agents.length === 0) {
    return (
      <EmptyState
        illustration={<EmptySketch kind="actions" />}
        message="No agents yet."
        action={
          <Link href={href(`/c/${slug}/agents/first`)} className={PRIMARY_BUTTON}>
            <Plus aria-hidden className="h-4 w-4" />
            Meet your agent
          </Link>
        }
      />
    );
  }

  const ordered = [
    ...agents.filter((agent) => agentGroup(agent) === "active"),
    ...agents.filter((agent) => agentGroup(agent) !== "active"),
  ];
  const finding = agents.length > FIND_FROM;
  const needle = query.trim().toLocaleLowerCase();
  const shown = finding
    ? ordered.filter(
        (agent) =>
          (state === null || rosterState(agent) === state) &&
          (needle === "" || agent.name.toLocaleLowerCase().includes(needle)),
      )
    : ordered;
  const counts = (Object.keys(STATE_LABELS) as RosterState[]).map((key) => ({
    value: key,
    label: `${STATE_LABELS[key]} ${formatCount(agents.filter((agent) => rosterState(agent) === key).length)}`,
  }));
  return (
    <Panel className="space-y-4">
      {finding && (
        <div className="flex flex-wrap items-center gap-3">
          <SearchField
            label="Find an agent"
            hideLabel
            placeholder="Find an agent"
            value={typed}
            onValueChange={setTyped}
            className="w-full sm:w-64"
          />
          <ChipGroup
            mode="single"
            label="Show agents by state"
            allLabel="All"
            chips={counts}
            value={state}
            onChange={(next) => setState((next as RosterState | null) ?? null)}
          />
        </div>
      )}
      {shown.length === 0 ? (
        <EmptyState
          variant="filtered"
          message="No agent matches."
          onClear={() => {
            setTyped("");
            setState(null);
          }}
        />
      ) : (
        <AgentList
          rows={shown}
          slug={slug}
          stats={stats.data}
          today={today.data?.agents}
          readiness={readiness.data}
          label="Your agents"
          toSettings={toSettings}
          onDelete={askToDelete}
        />
      )}
      {asking && target !== null && (
        <DeleteAgentDialog
          // The roster's current copy of the agent, so a refetch while the dialog is open
          // (it was switched on elsewhere) changes which question it asks. Gone from the list,
          // it has just been deleted.
          agent={agents.find((agent) => agent.id === target.id) ?? { ...target, status: "archived" }}
          move={move}
          status={moveFeedback.status}
          onClose={() => setAsking(false)}
        />
      )}
    </Panel>
  );
}

/**
 * The deleted agents — a second request, because `GET /v1/agents` deliberately excludes
 * them (history grows without limit while the working roster does not).
 */
export function Archive({
  slug,
  listFailed = false,
}: {
  slug: string;
  /** The list above says it failed already, so this one waits to say the same. */
  listFailed?: boolean;
}) {
  const session = useClientSession();
  const archived = useArchivedAgents(session);
  const stats = useAgentStats(session);

  if (archived.error) {
    if (listFailed) return null;
    return (
      <Panel>
        <ProblemNotice what="Your deleted agents did not load." error={archived.error} onRetry={() => void archived.refetch()} />
      </Panel>
    );
  }
  if (!archived.data?.length) return null;
  return (
    <FoldSection
      id="deleted-agents"
      title="Deleted"
      tone="settings"
      icon={Trash2}
      hint="They take no calls. Open one to bring it back."
      value={`${formatCountOf(archived.data.length, "agent")}, bring one back`}
    >
      <AgentList
        rows={archived.data}
        slug={slug}
        stats={stats.data}
        label="Deleted agents"
        archived
      />
    </FoldSection>
  );
}

function AgentList({
  rows,
  slug,
  stats,
  today,
  readiness,
  label,
  archived = false,
  toSettings = false,
  onDelete,
}: {
  rows: Agent[];
  slug: string;
  stats: AgentStats[] | undefined;
  /** Absent on the deleted list, and until (or unless) today's read arrives. */
  today?: AgentToday[];
  /** Absent on the deleted list, which is not being made ready. */
  readiness?: AccountReadiness;
  label: string;
  archived?: boolean;
  toSettings?: boolean;
  /** Absent on the deleted list, whose rows offer no delete. */
  onDelete?: (agent: Agent) => void;
}) {
  return (
    <ul aria-label={label} className="@container -my-(--panel-y) divide-y divide-line">
      {rows.map((agent, index) => (
        <AgentRow
          key={agent.id}
          agent={agent}
          slug={slug}
          index={index}
          toSettings={toSettings}
          onDelete={archived ? undefined : onDelete}
          // `find`, not an index keyed by server ids: a keyed object inherits
          // `Object.prototype` (src/lib/lookup.ts), and the roster is bounded at 200 rows.
          stats={stats?.find((row) => row.agent_id === agent.id)}
          today={
            today === undefined
              ? undefined
              : { row: today.find((row) => row.agent_id === agent.id) }
          }
          score={readiness?.agents.find((row) => row.agent_id === agent.id)?.score}
        />
      ))}
    </ul>
  );
}

function AgentRow({
  agent,
  slug,
  stats,
  today,
  score,
  index,
  toSettings,
  onDelete,
}: {
  agent: Agent;
  slug: string;
  toSettings: boolean;
  stats: AgentStats | undefined;
  /** Present once today's read has arrived; `row` is absent for an agent with no call today. */
  today?: { row: AgentToday | undefined };
  score?: number;
  index: number;
  onDelete?: (agent: Agent) => void;
}) {
  const { href } = useClientRealm();
  const open = href(`/c/${slug}/agents/${agent.id}${toSettings ? "?section=settings" : ""}`);
  // The anchor goes on last: `href` adds its own marker at the end of what it is given.
  const tryIt = `${href(`/c/${slug}/agents/${agent.id}?section=training`)}#${TRY_PANEL_ANCHOR}`;

  return (
    <li
      // First paint only: `settings-enter` animates from `@starting-style`, which applies on
      // insertion, so a refetch that keeps the row does not replay it.
      className="settings-enter flex items-center gap-x-2.5 py-1"
      style={{ transitionDelay: `${Math.min(index, 8) * 40}ms` }}
    >
      {/* The hover ground reaches past the words, as a table row's does, so names stand on the
          panel's edge. */}
      <Link
        href={open}
        className="-mx-3 grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-md px-3 py-2 transition-colors duration-(--duration-fast) ease-out hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand @2xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,9rem)_9.5rem] @2xl:gap-x-4"
      >
        <AgentMark id={agent.id} name={agent.name} size="lg" className="row-span-2 @2xl:row-span-1" />
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span
            title={agent.name}
            className="line-clamp-2 min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]"
          >
            {agent.name}
          </span>
          <LiveBadge agent={agent} />
        </span>
        <span className="col-start-2 min-w-0 text-meta text-ink-muted @2xl:col-start-3 @2xl:text-body">
          {agent.archived_at !== null
            ? `Deleted ${formatIST(agent.archived_at)}`
            : today
              ? callsToday(today.row)
              : stats
                ? // Before today's read has arrived, or after it failed, never a "today" nobody read.
                  formatCountOf(stats.calls_total, "call")
                : null}
        </span>
        <span className="col-start-2 max-w-48 empty:hidden @2xl:col-start-4 @2xl:max-w-none">
          {agent.archived_at !== null && stats ? (
            <span className="text-meta text-ink-muted @2xl:text-body">{formatCountOf(stats.calls_total, "call")}</span>
          ) : (
            <ReadinessScore score={score} />
          )}
        </span>
      </Link>
      {onDelete && (
        <Link
          href={tryIt}
          aria-label={`Try it: ${agent.name}`}
          // In a narrow list the ⋯ menu holds it, so an agent takes no second row.
          className={`${SECONDARY_BUTTON_SM} ml-3 shrink-0 @max-xl:hidden`}
        >
          <Headphones aria-hidden className="h-3.5 w-3.5" />
          Try it
        </Link>
      )}
      {onDelete && (
        <span className="shrink-0">
          <RowMenu
            label={agent.name}
            items={[
              { id: "open", label: "Open", href: open },
              { id: "try", label: "Try it", href: tryIt },
              {
                id: "settings",
                label: "Open its settings",
                href: href(`/c/${slug}/agents/${agent.id}?section=settings`),
              },
              { id: "delete", label: "Delete…", tone: "danger", onSelect: () => onDelete(agent) },
            ]}
          />
        </span>
      )}
    </li>
  );
}

function callsToday(row: AgentToday | undefined): string {
  const calls = row?.calls ?? 0;
  return calls === 0 ? "No calls today" : `${formatCountOf(calls, "call")} today`;
}
