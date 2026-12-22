"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { AgentRoster } from "@/components/console/agentMark";
import { PageTop, PageTopFrame } from "@/components/console/pageTop";
import { RouteLoading } from "@/components/console/routeLoading";
import { useAgents } from "@/lib/api/agents";
import { useClientRealm } from "@/lib/api/session";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { clientPageTitle } from "@/lib/clientPageTitle";
import { useLook } from "@/lib/look";

/** The page top over every screen of the console, and the account's agents for their marks. */
export function ClientPageTop({ slug, children }: { slug: string; children: ReactNode }) {
  const title = clientPageTitle(slug, usePathname(), useLeadNouns());
  return (
    <PageTopFrame on={useLook() !== undefined} title={title}>
      {children}
    </PageTopFrame>
  );
}

/** The record a list opens, in the words of its page's own way back. */
const RECORDS = {
  agents: { back: "All agents", opening: "Opening the agent…" },
  calls: { back: "All calls", opening: "Opening the call…" },
  "follow-ups": { back: "All Follow-ups", opening: "Opening the Follow-up…" },
  inbound: { back: "All inbound lines", opening: "Opening the line…" },
} as const;

/**
 * One record's page while its code arrives: the way back it is about to show, and a grey bar where
 * its own name goes, or the top says the list's name and then the record's.
 *
 * In this file because the shell has already loaded it: a module of its own would be one more
 * download before the shape could show.
 */
export function RecordLoading({ list }: { list: keyof typeof RECORDS | "leads" }) {
  const { session, href } = useClientRealm();
  const nouns = useLeadNouns();
  const { back, opening } =
    list === "leads" ? { back: `All ${nouns.leads}`, opening: `Opening the ${nouns.lead}…` } : RECORDS[list];
  return (
    <>
      <PageTop
        back={{ href: href(`/c/${session.orgSlug}/${list}`), label: back }}
        titleControl={
          <>
            <span className="sr-only">{opening}</span>
            <span aria-hidden className="inline-block h-6 w-48 rounded bg-ink/[0.06] motion-safe:animate-pulse" />
          </>
        }
      />
      <RouteLoading label={opening} />
    </>
  );
}

/** The menu's own read of the roster (same query), so it costs no request. */
export function ClientAgentRoster({ children }: { children: ReactNode }) {
  const { session } = useClientRealm();
  const agents = useAgents(session);
  return (
    <AgentRoster ids={agents.data?.map((agent) => agent.id) ?? (agents.isError ? null : undefined)}>
      {children}
    </AgentRoster>
  );
}
