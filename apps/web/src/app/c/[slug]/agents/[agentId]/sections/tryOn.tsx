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
import { useEffect, useState, type ReactNode } from "react";
import { MessageCircle, Phone, X, type LucideIcon } from "lucide-react";

import { PickChip, useOpenRow } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { TryChat } from "@/components/improvement/TryChat";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { jobTestPath, useAgentJobs, type AgentJob } from "@/lib/api/agentJobs";
import type { Agent } from "@/lib/api/agents";
import { useAiWithheld } from "@/lib/api/hooks";
import { useClientRealm, useClientSession } from "@/lib/api/session";

import { TRY_PANEL_ANCHOR } from "./agentSections";
import type { Place } from "@/lib/places";

import { TryIt } from "./tryIt";

/** The choice that tries the agent on the business alone. */
export const BUSINESS = "business";

/** Which of the two ways to try it stands open. */
export type TryPart = "chat" | "call" | null;

const KIND_WORD: Record<AgentJob["kind"], string> = { inbound_line: "Inbound line", campaign: "Campaign" };

/** What to try it on, and the two ways to, each opening beneath the card. */
export function TryCard({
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
  // The header's Try it lands on this card, and opens the way that rings nobody.
  const [named, setNamed, card] = useOpenRow<HTMLDivElement>(TRY_PANEL_ANCHOR);
  useEffect(() => {
    if (!named) return;
    setNamed(false);
    onPart(part ?? "chat");
  }, [named, setNamed, onPart, part]);
  const business = chosen === null;
  const line = jobs.isPending
    ? null
    : chosen
      ? started
        ? "This campaign has started. Its calls are on its page."
        : "It has its own test call."
      : jobs.data && list.length === 0
        ? "No Inbound line or campaign uses it yet."
        : "No script here. Pick a campaign or Inbound line to hear its script.";
  // Two test calls of 30 Dec 2026 were made here to hear a campaign's script, and heard none.
  const scripted = list.find((job) => job.kind === "campaign" && job.status === "draft");
  return (
    <>
      <div id={TRY_PANEL_ANCHOR} ref={card} className="col-span-2 scroll-mt-24 @3xl:col-start-2">
        <Panel>
        <h3 className="text-heading text-ink">Try it yourself</h3>
        <p className="mt-1 text-body text-ink-muted">
          On{" "}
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
            <span className="font-semibold text-ink">just the business</span>
          )}
        </p>
        {jobs.isPending ? <Skeleton rows={1} label="Finding its Inbound lines and campaigns" /> : null}
        {line ? <p className="mt-1 text-meta text-ink-muted">{line}</p> : null}
        {jobs.isError ? (
          <div className="mt-2">
            <ProblemNotice what="Its Inbound lines and campaigns did not load." error={jobs.error} onRetry={() => void jobs.refetch()} />
          </div>
        ) : null}
        {chosen ? (
          <Link href={href(jobTestPath(slug, chosen))} className={`${SECONDARY_BUTTON_SM} mt-3`}>
            {started ? "Open the campaign" : "Open its test call"}
          </Link>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <Way place="evening" icon={MessageCircle} label="Chat" shut="Close chat" open={part === "chat"} onPress={() => onPart(part === "chat" ? null : "chat")} />
            <Way place="sea" icon={Phone} label="Call me" shut="Close call" open={part === "call"} onPress={() => onPart(part === "call" ? null : "call")} />
          </div>
        )}
        </Panel>
      </div>
      <OpenedPart open={business && part === "chat"}>
        {/* An operator viewing the account met a shut box and no reason. */}
        <p className="mb-3 text-meta text-ink-muted">
          {withheld ?? "What your business knows, without a script. Nothing here reaches a real caller."}
        </p>
        <TryChat agentId={agent.id} canWrite={canChat} bare business />
      </OpenedPart>
      <OpenedPart open={business && part === "call"}>
        {scripted ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card bg-brand-soft p-3">
            <p className="text-body text-ink">
              To hear the script of <span className="font-semibold">{scripted.name}</span>, call from the campaign.
            </p>
            <Link href={href(jobTestPath(slug, scripted))} className={SECONDARY_BUTTON_SM}>
              Test it with its script
            </Link>
          </div>
        ) : null}
        <TryIt agent={agent} slug={slug} onTrial={onTrial} number={number} onNumber={onNumber} bare business />
      </OpenedPart>
    </>
  );
}

/** One way to try it, large enough to be what the card is for. */
function Way({
  place,
  icon: Icon,
  label,
  shut,
  open,
  onPress,
}: {
  place: Place;
  icon: LucideIcon;
  label: string;
  shut: string;
  open: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      data-place={place}
      aria-expanded={open}
      onClick={onPress}
      className="press flex min-h-16 min-w-0 items-center gap-2 rounded-card bg-(--place-tint) p-2.5 text-left sm:gap-2.5 sm:p-3 text-body font-semibold text-(--place) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
    >
      <span aria-hidden className="grid size-9.5 shrink-0 place-items-center rounded-[0.6875rem] bg-surface">
        {open ? <X className="size-4.5" /> : <Icon className="size-4.5" />}
      </span>
      <span>{open ? shut : label}</span>
    </button>
  );
}

/**
 * What a card or a tile opens, under it on a phone and across the whole width under them all on a
 * wide screen. Made at the first opening and kept, so closing it loses nothing typed there.
 */
export function OpenedPart({ open, children }: { open: boolean; children: ReactNode }) {
  const [made, setMade] = useState(open);
  if (open && !made) setMade(true);
  if (!made) return null;
  return (
    <div hidden={!open} className="col-span-2 @3xl:order-last @3xl:col-span-3">
      <Panel>{children}</Panel>
    </div>
  );
}
