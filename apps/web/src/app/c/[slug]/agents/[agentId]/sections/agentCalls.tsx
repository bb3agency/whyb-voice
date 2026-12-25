"use client";

/**
 * ITS LATEST CALLS, at the side of its rows: who, and what came of it, each opening the call. Under
 * them its day, when it last called and what it spent this month, which stand nowhere else on the
 * page. A figure whose read has not arrived is left out rather than guessed.
 */

import Link from "next/link";
import { PhoneCall } from "lucide-react";

import { LiveDot } from "@/components/console/liveCalls";
import { ResultChip } from "@/components/console/resultChip";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatINR, formatIST } from "@/components/ui";
import { useAgentStats, type Agent } from "@/lib/api/agents";
import { useAgentsToday } from "@/lib/api/analytics";
import type { CallSummary } from "@/lib/api/client";
import { useCalls, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useSpend } from "@/lib/api/spend";
import { useTrialPanel } from "@/lib/api/trialCalls";
import { callTitle } from "@/lib/callReview";
import { callResult } from "@/lib/resultTone";

import { FollowUpMark, NeedsYouMark, callAt, isLive } from "../../../calls/callColumns";
import { Facts } from "../../facts";
import { sinceWords, todayWords } from "../../rosterWords";

const SHOWN = 5;

export function AgentCalls({ agent, slug }: { agent: Agent; slug: string }) {
  const { session, href } = useClientRealm();
  const calls = useCalls(session, { agent_id: agent.id, limit: SHOWN });
  const stats = useAgentStats(session);
  const today = useAgentsToday(session);
  // Staff without billing:read see nothing about money, and a failed read shows nothing.
  const billing = useWriteAccess(session, "billing:read", "see what this agent spent");
  const spend = useSpend(session, undefined, { enabled: billing.allowed });
  const trial = useTrialPanel(session, agent.status !== "live");
  const onTrial = trial.data?.on_trial === true;
  const own = stats.data?.find((row) => row.agent_id === agent.id);
  // The stats cover every agent, so a missing row is an agent with no calls.
  const total = stats.isSuccess ? (own?.calls_total ?? 0) : null;
  const charged = spend.isSuccess ? spend.data.by_agent.find((row) => row.agent_id === agent.id) : undefined;
  const allHref = href(`/c/${slug}/calls?agent_id=${encodeURIComponent(agent.id)}`);
  const facts = [
    today.data ? todayWords(today.data.agents.find((row) => row.agent_id === agent.id)) : null,
    own?.last_call_at ? `last ${sinceWords(own.last_call_at)}` : null,
    charged ? `${formatINR(charged.charged_inr)} this month` : null,
  ].filter(Boolean);

  return (
    <Section
      panel
      title="Latest calls"
      action={
        <Link href={allHref} aria-label={total === null ? "All its calls" : `All ${formatCount(total)} of its calls`} className={TEXT_ACTION}>
          {total === null ? "All" : `All ${formatCount(total)}`}
        </Link>
      }
    >
      {calls.isLoading ? (
        <Skeleton rows={3} label="Loading its latest calls" />
      ) : !calls.data ? (
        <ProblemNotice what="Its latest calls did not load." error={calls.error} onRetry={() => void calls.refetch()} />
      ) : calls.data.length === 0 ? (
        <p className="text-body text-ink-muted">No calls yet.</p>
      ) : (
        <ul aria-label="Its latest calls" className="-my-1 divide-y divide-line">
          {calls.data.map((call) => (
            <CallLine key={call.id} call={call} href={href(`/c/${slug}/calls/${call.id}`)} />
          ))}
        </ul>
      )}
      {facts.length > 0 ? (
        <div className="mt-3 border-t border-line pt-3 text-meta text-ink-muted">
          <Facts parts={facts} />
        </div>
      ) : null}
      {onTrial && agent.published && agent.status === "paused" ? (
        <Link href={href(`/c/${slug}`)} className={`${SECONDARY_BUTTON_SM} mt-3`}>
          <PhoneCall aria-hidden className="h-3.5 w-3.5" />
          Make a test call
        </Link>
      ) : null}
    </Section>
  );
}

function CallLine({ call, href }: { call: CallSummary; href: string }) {
  const { words, family } = callResult(call);
  return (
    <li>
      <Link
        href={href}
        title={formatIST(callAt(call))}
        className="-mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 py-2 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
      >
        <span className="min-w-0 flex-1 truncate text-body text-ink">{callTitle(call)}</span>
        {isLive(call) ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-meta font-semibold text-brand-strong">
            <LiveDot />
            {words}
          </span>
        ) : call.outcome_tag === "needs_you" ? (
          // Marked by a person since, their word is the later one.
          <>
            <NeedsYouMark call={call} />
            <FollowUpMark state={call.follow_up_state} />
          </>
        ) : (
          <ResultChip family={family}>{words}</ResultChip>
        )}
      </Link>
    </li>
  );
}
