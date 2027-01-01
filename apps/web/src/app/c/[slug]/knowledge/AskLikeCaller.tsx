"use client";

import { PhoneIncoming } from "lucide-react";
import { useState } from "react";

import { PickChip } from "@/components/callSentence";
import { CardName, LightTile } from "@/components/console/lightCards";
import { TryChat } from "@/components/improvement/TryChat";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import type { BusinessProfile } from "@/lib/api/businessProfile";
import { useActAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { GoOn } from "./cards";

/** Questions offered at once, and the longest one that still reads as a button. */
const ASKS = 3;
const ASK_CHARS = 48;

/** Questions whose answers the business has given, so none of them is asked in vain. */
export function asksFrom(profile: BusinessProfile | undefined): string[] {
  if (!profile) return [];
  const offer = profile.services.find((item) => item.price_inr);
  return [
    profile.hours.some((day) => day.opens && day.closes && !day.closed) ? "When are you open?" : null,
    profile.branches.length > 0 ? "Where are you?" : null,
    offer ? `How much is ${offer.name}?` : null,
    ...profile.faqs.map((faq) => faq.question),
  ]
    .filter((ask): ask is string => ask !== null && ask.length <= ASK_CHARS)
    .slice(0, ASKS);
}

/**
 * ASK LIKE A CALLER: the chat of the agent page's Try it ("Just the business", `TryChat`), here because
 * this is where what it answers from is written. One agent answers at a time, and the card names it.
 */
export function AskLikeCaller({ profile }: { profile: BusinessProfile | undefined }) {
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  // The route asks `agents:write` and refuses a view-as session the client's own AI help.
  const access = useActAccess(session, "agents:write", "billing.ai_assist", "try your agents");
  const [chosen, setChosen] = useState<string | null>(null);
  const list = agents.data;
  const agent = list?.find((one) => one.id === chosen) ?? list?.[0];
  return (
    <LightTile>
      <CardName icon={PhoneIncoming} place="garden" heading="h2">
        Ask like a caller
      </CardName>
      {list && agent ? (
        <>
          <p className="mt-3 text-body text-ink-muted">
            Hear what{" "}
            {list.length > 1 ? (
              <PickChip
                label="Which agent answers"
                value={agent.id}
                options={list.map((one) => ({ value: one.id, label: one.name }))}
                onChange={setChosen}
              />
            ) : (
              <b className="font-semibold text-ink">{agent.name}</b>
            )}{" "}
            would say, with no script.
          </p>
          <div className="mt-3 flex flex-1 flex-col">
            {access.reason ? (
              <p className="text-body text-ink-muted">{access.reason}</p>
            ) : (
              // Another agent is another conversation.
              <TryChat key={agent.id} agentId={agent.id} canWrite={access.allowed} business asks={asksFrom(profile)} />
            )}
          </div>
        </>
      ) : (
        <div className="mt-3">
          {agents.isLoading ? (
            <Skeleton rows={3} label="Finding your agents" />
          ) : agents.error || !list ? (
            <ProblemNotice what="Your agents did not load." error={agents.error ?? new Error("Nothing came back.")} onRetry={() => void agents.refetch()} />
          ) : (
            <>
              <p className="text-body text-ink">You have no agent yet. Add one, and ask it here.</p>
              <div className="mt-3">
                <GoOn href={href(`/c/${session.orgSlug}/agents/new`)}>Add an agent</GoOn>
              </div>
            </>
          )}
        </div>
      )}
    </LightTile>
  );
}
