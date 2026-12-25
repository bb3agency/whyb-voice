"use client";

/**
 * `/c/{slug}/campaigns/new`: makes a draft at once and opens it (founder, 15 Nov 2026: empty
 * sections on a separate New page "don't make sense"). The draft page is the one place a
 * campaign is set up, so every section (main task, sources, script, agent, test call,
 * people, the compliance checks, other settings) has its controls from the first moment.
 *
 * The draft starts with the agent `?agent=` names, else the first agent, as Service calls held to the account's
 * call lines, named "New campaign, <date>"; all of it changes on the draft page. A draft left
 * unused can be deleted from the campaigns list.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { isAssignable } from "@/lib/agentState";
import { useAgents } from "@/lib/api/agents";
import { useMyCallLines } from "@/lib/api/callLines";
import { useCampaignLimits, useCreateCampaign } from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { CallingOutNotice, useAnswersOnly } from "../CallingOutNotice";
import { FROM_LIST } from "./jobBack";
import { NoAgentYet } from "./NewCampaignSteps";
import { clampConcurrency, concurrencyCap, nameFromGoal } from "./campaignForm";

/** What a new draft asks for before the account's lines hold it. */
const DEFAULT_CONCURRENCY = 3;

/** The query parameter naming the agent a new campaign starts with. */
export const AGENT_PARAM = "agent";

export function NewCampaignScreen({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const queryClient = useQueryClient();
  const agents = useAgents(session);
  const callLines = useMyCallLines(session);
  const limits = useCampaignLimits(session);
  const create = useCreateCampaign(session);
  useActionFeedback(create, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "leads:dispatch", "start or run campaigns");
  const started = useRef(false);

  // `?agent=` names the agent to start with (a new agent's "Give it a job"); else the first.
  const wanted = useSearchParams().get(AGENT_PARAM);
  const assignable = (agents.data ?? []).filter(isAssignable);
  const agent = assignable.find((one) => one.id === wanted) ?? assignable[0];
  // A business that can only answer calls gets no draft: it could never start (D-1181). Nor is
  // one made before the server has said whether it is such a business.
  const answersOnly = useAnswersOnly();
  const canStart = Boolean(agent) && write.allowed && !callLines.isLoading && answersOnly === false;

  const start = () => {
    if (!agent || started.current) return;
    started.current = true;
    create.mutate(
      {
        agent_id: agent.id,
        name: nameFromGoal("New campaign"),
        classification: "service",
        concurrency: clampConcurrency(
          DEFAULT_CONCURRENCY,
          concurrencyCap(callLines.data?.call_lines, limits.max_concurrency),
          limits.max_concurrency,
        ),
      },
      {
        onSuccess: (made) => {
          void queryClient.invalidateQueries({ queryKey: ["campaigns", session.orgSlug] });
          // Begun from an agent, it leads back to that agent; from the list, to the list.
          router.replace(href(`/c/${slug}/campaigns/${made.id}${wanted ? "" : `?${FROM_LIST}`}`));
        },
        onError: () => {
          started.current = false;
        },
      },
    );
  };

  // Once, as soon as an agent and the account's call lines are known.
  useEffect(() => {
    if (canStart) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canStart]);

  return (
    <PageStack>
      <PageTop back={{ href: href(`/c/${slug}/campaigns`), label: "All campaigns" }} title="New campaign" />
      <Panel className="space-y-3 empty:hidden">
      <CallingOutNotice />
      <RestrictionNote reason={write.reason} />
      {answersOnly ? null : agents.error ? (
        <ProblemNotice what="Your agents did not load." error={agents.error} onRetry={() => agents.refetch()} />
      ) : agents.data && !agent ? (
        <NoAgentYet />
      ) : create.error ? (
        <ProblemNotice error={create.error} onRetry={start} />
      ) : write.allowed ? (
        <Skeleton rows={4} label="Setting up your campaign" />
      ) : null}
      </Panel>
    </PageStack>
  );
}
