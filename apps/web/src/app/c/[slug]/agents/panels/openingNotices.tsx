"use client";

/**
 * THE OPENING NOTICES, AS THIS AGENT FOLLOWS THEM (D-1021).
 *
 * The AI notice and the recording notice are one switch each for the whole account, set on
 * Settings, Call notices: every agent, line and campaign of the client follows them. So this
 * agent's page shows where they stand and gives one button to change them, rather than a
 * switch of its own that would only look like it governed this agent.
 *
 * The truthful-answer guarantee (the server's first sentence of it) stands in the same row as the
 * two states, never behind a press: two "off" positions must never read as "it may pass for a
 * person". A notice that is off is said to be off, not left out.
 */

import Link from "next/link";

import { ShieldCheck } from "lucide-react";

import { SentenceRow } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import type { Agent } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";
import { splitPromise } from "@/lib/truthfulAnswer";

import { SentenceCard } from "../[agentId]/sections/agentRows";

export function OpeningNotices({ agent }: { agent: Agent }) {
  const { session, href } = useClientRealm();
  const promise = splitPromise(agent.truthful_answer_rule).lead;
  const ai = agent.ai_disclosure_enabled;
  const recorded = agent.recording_notice_enabled;
  return (
    <SentenceCard title="What it says at the start of every call">
      <SentenceRow
        icon={ShieldCheck}
        place="green"
        plain
        end={
          <Link href={href(`/c/${session.orgSlug}/settings/call-notices`)} className={`${TEXT_ACTION} mx-0 -mr-2`}>
            Change <span className="sr-only">for all calls</span>
          </Link>
        }
      >
        {ai || recorded ? (
          <>
            Your calls start by saying <span className="font-semibold">{ai ? "it is an AI" : "it is recorded"}</span>
            {ai && recorded ? (
              <>
                {" "}
                and <span className="font-semibold">it is recorded</span>
              </>
            ) : (
              `, and do not say it is ${ai ? "recorded" : "an AI"}`
            )}
          </>
        ) : (
          "Your calls do not start by saying it is an AI, or that it is recorded"
        )}
        <span className="mt-0.5 block text-meta text-ink-muted">
          {promise ? <span>{promise}</span> : null} <span>Set once for all your calls.</span>
        </span>
      </SentenceRow>
    </SentenceCard>
  );
}
