"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { useToast } from "@/components/arc/toast";
import { CommandPalette, type CommandItem } from "@/components/interior/command-palette";
import { OFFLINE_MOVE } from "@/components/leaveGuard";
import { formatIST } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useCampaigns } from "@/lib/api/campaigns";
import { knownOffline } from "@/lib/api/client";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useFind } from "@/lib/api/leadNotes";
import { useStageLabel } from "@/lib/api/leadStages";
import { useClientRealm } from "@/lib/api/session";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { outcomeWords } from "@/lib/callReview";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { say } from "@/lib/words/say";

/** A row either opens a screen or hands the words to Pip. */
type Destination = CommandItem & { href?: string; ask?: string };

const CALLS = () => say("Calls");
const AGENTS = () => say("Agents");
const CAMPAIGNS = () => say("Campaigns");
const LINES = () => say("Inbound lines");
const SCREENS = () => say("Screens");
const PIP = ASSISTANT_NAME;

/** How many agents, campaigns or lines are listed before anything is typed. */
const BEFORE_TYPING = 4;

/** The box itself. A file of its own so a page that is only read does not wait for it. */
export function FindBody({ slug, onClose }: { slug: string; onClose: () => void }) {
  const stageLabel = useStageLabel();
  const router = useRouter();
  const { toast } = useToast();
  const { session, href } = useClientRealm();
  const nouns = useLeadNouns();
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const found = useFind(session, term);
  const agents = useAgents(session);
  const campaigns = useCampaigns(session);
  const lines = useInboundLines(session);
  const people = nouns.Leads;

  const items = useMemo<Destination[]>(() => {
    const out: Destination[] = [];
    // A server match is kept by the local ranker: the term rides along as a keyword, since
    // "7345" or "srinivas" is not in the label a match is drawn with. Not while the rows are still
    // those of the words before: Enter would open somebody the new words do not name.
    const matched = found.data && term ? found.data : null;
    const keywords = found.isPlaceholderData ? undefined : term;
    for (const person of matched?.people ?? []) {
      out.push({
        id: `person-${person.lead_id}`,
        group: people,
        label: person.name ?? "No name given",
        hint: `ends ${person.phone_last4} · ${stageLabel(person.status)}`,
        keywords,
        href: `/c/${slug}/leads/${person.lead_id}`,
      });
    }
    if (matched?.calls_shown) {
      for (const call of matched.calls) {
        out.push({
          id: `call-${call.call_id}`,
          group: CALLS(),
          label: `${call.name ?? `Ends ${call.phone_last4}`} · ${formatIST(call.at)}`,
          hint:
            outcomeWords({ outcome_tag: call.outcome_tag ?? null, business_outcome_label: call.business_outcome_label ?? null }) ??
            (call.direction === "outbound" ? "Outgoing" : "Incoming"),
          keywords,
          href: `/c/${slug}/calls/${call.call_id}`,
        });
      }
    }
    const take = <T,>(rows: T[] | undefined) => (term ? (rows ?? []) : (rows ?? []).slice(0, BEFORE_TYPING));
    for (const agent of take(agents.data)) {
      out.push({ id: `agent-${agent.id}`, group: AGENTS(), label: agent.name, href: `/c/${slug}/agents/${agent.id}` });
    }
    for (const campaign of take(campaigns.data)) {
      out.push({
        id: `campaign-${campaign.id}`,
        group: CAMPAIGNS(),
        label: campaign.name,
        href: `/c/${slug}/campaigns/${campaign.id}`,
      });
    }
    for (const line of take(lines.data)) {
      out.push({
        id: `line-${line.id}`,
        group: LINES(),
        label: line.name,
        hint: line.agent_name,
        href: `/c/${slug}/inbound/${line.id}`,
      });
    }
    for (const screen of matched?.screens ?? []) {
      out.push({
        id: `screen-${screen.route}`,
        group: SCREENS(),
        label: screen.name,
        hint: screen.group ?? undefined,
        keywords,
        href: screen.route.replace("{slug}", slug),
      });
    }
    if (query.trim()) {
      const words = query.trim();
      out.push({ id: "ask-pip", group: PIP, label: `Ask ${ASSISTANT_NAME}: ${words}`, keywords: words, ask: words });
    }
    return out;
  }, [found.data, found.isPlaceholderData, term, query, agents.data, campaigns.data, lines.data, slug, people, stageLabel]);

  const groups = [people, CALLS(), AGENTS(), CAMPAIGNS(), LINES(), SCREENS(), PIP];

  const footer =
    term && (found.error || found.fetchStatus === "paused")
      ? say("{people} and calls could not be searched right now. The rest still works.", { people })
      : term && found.isFetching
        ? say("Searching…")
        : !term
          ? say("Type a name, the last 4 digits of a number, or a screen.")
          : null;

  return (
    <CommandPalette
      label={say("Find a person, call or screen")}
      placeholder={say("Name, last 4 digits, or a screen")}
      emptyLabel={say("Nothing matches. Try the last 4 digits of their number.")}
      items={items}
      groups={groups}
      firstOnPhone={PIP}
      searching={query.trim() !== term || (term !== "" && found.isFetching)}
      query={query}
      onQueryChange={setQuery}
      footer={footer}
      onClose={onClose}
      onSelect={(item) => {
        const row = item as Destination;
        onClose();
        if (row.ask) openAssistant({ prompt: row.ask });
        else if (row.href && knownOffline()) toast(OFFLINE_MOVE);
        else if (row.href) router.push(href(row.href));
      }}
    />
  );
}
