"use client";

/**
 * WHAT TO TRY THE AGENT ON (founder, 16 Nov 2026; rememory 298ad6cb). An agent has no script
 * of its own, so the owner picks:
 *
 * - **Just the business** (the default): the chat and the call below try the agent with the
 *   company training and the business's knowledge and no job's script, which tests its
 *   voice, language, style, business answers and actions.
 * - **One of its jobs**, an Inbound line or a campaign in its voice: each has its own Test
 *   call on its own page, ringing it exactly as callers hear it, so this links there rather
 *   than repeating it.
 */

import Link from "next/link";
import { useEffect } from "react";
import { MessageCircle, Phone } from "lucide-react";

import { OpenUnder, PickChip, SentenceRow, useOpenRow } from "@/components/callSentence";
import { TryChat } from "@/components/improvement/TryChat";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { jobTestPath, useAgentJobs, type AgentJob } from "@/lib/api/agentJobs";
import type { Agent } from "@/lib/api/agents";
import { useAiWithheld } from "@/lib/api/hooks";
import { useClientRealm, useClientSession } from "@/lib/api/session";

import { TRY_PANEL_ANCHOR } from "./agentSections";
import { TryIt } from "./tryIt";

/** The choice that tries the agent on the business alone. */
export const BUSINESS = "business";

/** Which of the two ways to try it stands open. */
export type TryPart = "chat" | "call" | null;

const KIND_WORD: Record<AgentJob["kind"], string> = { inbound_line: "Inbound line", campaign: "Campaign" };

/** One row: what to try it on, and the two ways to, each opening under it. */
export function TryRow({
  agent,
  slug,
  value,
  onChange,
  part,
  onPart,
  canChat,
  onTrial,
  number,
  onNumber,
}: {
  agent: Agent;
  slug: string;
  value: string;
  onChange: (next: string) => void;
  part: TryPart;
  onPart: (next: TryPart) => void;
  canChat: boolean;
  onTrial: boolean;
  number: string;
  onNumber: (next: string) => void;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const jobs = useAgentJobs(session, agent.id);
  const withheld = useAiWithheld(session);
  const list = jobs.data?.jobs ?? [];
  const chosen = list.find((job) => job.id === value) ?? null;
  const started = chosen?.kind === "campaign" && chosen.status !== "draft";
  // The header's Try it lands on this row, and opens the way that rings nobody.
  const [named, setNamed, row] = useOpenRow(TRY_PANEL_ANCHOR);
  useEffect(() => {
    if (!named) return;
    setNamed(false);
    onPart(part ?? "chat");
  }, [named, setNamed, onPart, part]);
  const business = chosen === null;
  const way = (which: "chat" | "call", label: string) => (
    <button
      type="button"
      aria-expanded={part === which}
      className={SECONDARY_BUTTON_SM}
      onClick={() => onPart(part === which ? null : which)}
    >
      {which === "call" ? <Phone aria-hidden className="h-3.5 w-3.5" /> : null}
      {part === which ? `Close ${label.toLowerCase()}` : which === "call" ? "Call me" : label}
    </button>
  );
  return (
    <SentenceRow
      ref={row}
      id={TRY_PANEL_ANCHOR}
      icon={MessageCircle}
      place="evening"
      endBelow
      end={
        chosen ? (
          <Link href={href(jobTestPath(slug, chosen))} className={SECONDARY_BUTTON_SM}>
            {started ? "Open the campaign" : "Open its test call"}
          </Link>
        ) : (
          <div className="flex flex-wrap gap-2">
            {way("chat", "Chat")}
            {way("call", "Call")}
          </div>
        )
      }
    >
      Try it on{" "}
      {list.length > 0 ? (
        <PickChip
          label="What to try"
          value={value}
          onChange={onChange}
          options={[
            { value: BUSINESS, label: "just the business" },
            ...list.map((job) => ({ value: job.id, label: `${job.name} (${KIND_WORD[job.kind]})` })),
          ]}
        />
      ) : (
        <span className="font-semibold">just the business</span>
      )}
      <span className="block text-meta leading-snug text-ink-muted">
        {jobs.isPending ? (
          <Skeleton rows={1} label="Finding its Inbound lines and campaigns" />
        ) : chosen ? (
          started ? (
            "This campaign has started. Its calls are on its page."
          ) : (
            "It has its own test call."
          )
        ) : jobs.data && list.length === 0 ? (
          "No Inbound line or campaign uses it yet."
        ) : (
          "What your business knows, without a script."
        )}
      </span>
      <OpenUnder open={jobs.isError}>
        <ProblemNotice what="Its Inbound lines and campaigns did not load." error={jobs.error} onRetry={() => void jobs.refetch()} />
      </OpenUnder>
      <OpenUnder open={business && part === "chat"}>
        {/* An operator viewing the account met a shut box and no reason. */}
        <p className="mb-3 text-meta text-ink-muted">{withheld ?? "Nothing here reaches a real caller."}</p>
        <TryChat agentId={agent.id} canWrite={canChat} bare business />
      </OpenUnder>
      <OpenUnder open={business && part === "call"}>
        <TryIt agent={agent} slug={slug} onTrial={onTrial} number={number} onNumber={onNumber} bare business />
      </OpenUnder>
    </SentenceRow>
  );
}
