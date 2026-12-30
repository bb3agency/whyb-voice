"use client";

import Link from "next/link";
import { Plus } from "lucide-react";

import { AgentMark } from "@/components/console/agentMark";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice, Skeleton } from "@/components/ui";
import type { useAgents, Agent } from "@/lib/api/agents";
import { isDeleted } from "@/lib/agentState";
import { say } from "@/lib/words/say";

import { HOME } from "./_ui/copy";
import { liveState } from "./agents/AgentBadge";
import { HOME_ROW, HOME_ROW_LINK, HomeRows } from "./homeRows";

const TITLE = () => say("Agents");

/** Past this the page below would start screens further down; the rest are on the Agents page. */
const MOST_SHOWN = 8;

/**
 * EACH AGENT, ONE LINE: is it on. What it does, how many calls it has had and the last of them are on
 * the Agents page and the agent's own.
 *
 * The state is `liveState`, the words and tone the roster and the agent page show, so an
 * owner can match this row to the agent they open. It is called here rather than through
 * `LiveBadge` because `LiveBadge` reads `/v1/trial` for a switched-off agent, and the
 * dashboard already has the trial in its own read (D-787): passing `onTrial` keeps the page
 * to one paint and still says "On for test calls" on a trial.
 *
 * An agent on the line now says so in place of its state, counted from the live calls the top
 * bar reads (`live`).
 *
 * Past `MOST_SHOWN` the ones on a call come first, and the rest are behind See all.
 *
 * `add` is given when adding an agent is on offer and the page's top has no room for it: on any
 * width, or on a phone alone.
 */
export function AgentsAtAGlance({
  agents,
  onTrial,
  live,
  href,
  add,
}: {
  agents: ReturnType<typeof useAgents>;
  /** The account is on a free trial, from the dashboard read's `trial`. */
  onTrial: boolean;
  /** Calls in progress per agent id. Empty while they are unread, which claims nothing. */
  live: ReadonlyMap<string, number>;
  href: (path: string) => string;
  add?: { href: string; phoneOnly: boolean };
}) {
  if (agents.isLoading) {
    return (
      <Section panel title={TITLE()}>
        <Skeleton rows={2} label={say("Loading your agents")} />
      </Section>
    );
  }
  if (!agents.data) {
    return (
      <Section panel title={TITLE()}>
        <ProblemNotice
          what={say("Your agents did not load.")}
          error={agents.error ?? new Error(HOME.offline)}
          onRetry={() => void agents.refetch()}
        />
      </Section>
    );
  }
  const current = agents.data.filter((agent) => !isDeleted(agent));
  // The setup checklist owns the "make your first agent" moment; an empty list here
  // would say the same thing a second time.
  if (current.length === 0) return null;
  const cut = current.length > MOST_SHOWN;
  const busy = (agent: Agent) => ((live.get(agent.id) ?? 0) > 0 ? 0 : 1);
  const shown = cut ? [...current].sort((a, b) => busy(a) - busy(b)).slice(0, MOST_SHOWN) : current;

  return (
    <Section
      panel
      title={TITLE()}
      action={
        add || cut ? (
          <>
            {add ? (
              <Link href={add.href} className={`${TEXT_ACTION} ${add.phoneOnly ? "sm:hidden" : ""}`}>
                <Plus aria-hidden className="size-4" />
                {say("Add an agent")}
              </Link>
            ) : null}
            {cut ? (
              <Link href={href("/agents")} className={TEXT_ACTION}>
                {say("See all")}
                <span className="sr-only">: {TITLE()}</span>
              </Link>
            ) : null}
          </>
        ) : undefined
      }
    >
      {/* A re-read that failed keeps the agents it had, under the notice. */}
      {agents.error ? (
        <div className="mb-4">
          <ProblemNotice what={say("Your agents did not refresh.")} error={agents.error} onRetry={() => void agents.refetch()} />
        </div>
      ) : null}
      <HomeRows>
        {shown.map((agent) => (
          <AgentLine
            key={agent.id}
            agent={agent}
            onTrial={onTrial}
            onCalls={live.get(agent.id) ?? 0}
            href={href(`/agents/${agent.id}`)}
          />
        ))}
      </HomeRows>
    </Section>
  );
}

function AgentLine({ agent, onTrial, onCalls, href }: { agent: Agent; onTrial: boolean; onCalls: number; href: string }) {
  const state = liveState(agent, onTrial);
  return (
    <li className={`flex flex-wrap justify-between gap-y-1 ${HOME_ROW}`}>
      <span className="flex min-w-0 flex-1 basis-28 items-center gap-3">
        <AgentMark id={agent.id} name={agent.name} />
        <Link href={href} className={`min-w-0 text-body text-ink [overflow-wrap:anywhere] ${HOME_ROW_LINK}`}>
          {agent.name}
        </Link>
      </span>
      {onCalls > 0 ? (
        <StatusPill tone="ok">{HOME.onCalls(onCalls)}</StatusPill>
      ) : (
        <StatusPill wrap tone={state.tone}>
          {state.label}
        </StatusPill>
      )}
    </li>
  );
}
