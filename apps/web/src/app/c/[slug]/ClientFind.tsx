"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

import { useToast } from "@/components/arc/toast";
import { CommandPalette, type CommandItem } from "@/components/interior/command-palette";
import { OFFLINE_MOVE } from "@/components/leaveGuard";
import { formatIST } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useCampaigns } from "@/lib/api/campaigns";
import { knownOffline } from "@/lib/api/client";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useFind } from "@/lib/api/leadNotes";
import { useClientRealm } from "@/lib/api/session";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { outcomeWords } from "@/lib/callReview";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { useStageLabel } from "@/lib/api/leadStages";


/** A row either opens a screen or hands the words to Pip. */
type Destination = CommandItem & { href?: string; ask?: string };

const CALLS = "Calls";
const AGENTS = "Agents";
const CAMPAIGNS = "Campaigns";
const LINES = "Inbound lines";
const SCREENS = "Screens";
const PIP = ASSISTANT_NAME;

/** How many agents, campaigns or lines are listed before anything is typed. */
const BEFORE_TYPING = 4;

/**
 * Find (W7.4): Ctrl/Cmd+K, or the search button in the bar, opens one box for a person, one
 * of their calls, an agent, a campaign, an inbound line or a screen, with "Ask Pip" last.
 *
 * People and calls come from `POST /v1/find`, which matches a name, the last digits of a
 * number and a Telugu name typed in English letters; the term travels in the body and
 * only ever reaches a URL as an id. Agents, campaigns and lines are the lists their own
 * screens already read, ranked here. Every row only opens a screen; nothing is changed
 * from this box. The opener is a field from 1280px and an icon under it.
 */
export function ClientFind({ slug, keys = true }: { slug: string; /** False for the bar's second opener, drawn on a phone: two listeners opened two boxes. */ keys?: boolean }) {
  const [open, setOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    if (!keys) return;
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((was) => !was);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [keys]);

  const shortcut = isMac ? "⌘K" : "Ctrl K";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-keyshortcuts={keys ? "Control+K Meta+K" : undefined}
        aria-label="Find a person, call or screen"
        className="press flex size-9 shrink-0 items-center justify-center gap-2.5 rounded-[10px] text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11 xl:h-9.5 xl:w-full xl:shrink xl:justify-start xl:bg-ink/[0.04] xl:pl-3 xl:pr-2 xl:hover:bg-ink/[0.07]"
      >
        <Search aria-hidden className="size-4.75 shrink-0 xl:size-4" />
        <span className="hidden min-w-0 flex-1 truncate text-left text-body xl:block">Find a person, call or page</span>
        <kbd aria-hidden className="hidden shrink-0 rounded-md border border-line bg-surface px-1.5 font-mono text-meta text-ink-muted xl:inline">
          {shortcut}
        </kbd>
      </button>
      {open && <FindBody slug={slug} onClose={() => setOpen(false)} />}
    </>
  );
}

function FindBody({ slug, onClose }: { slug: string; onClose: () => void }) {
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
          group: CALLS,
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
      out.push({ id: `agent-${agent.id}`, group: AGENTS, label: agent.name, href: `/c/${slug}/agents/${agent.id}` });
    }
    for (const campaign of take(campaigns.data)) {
      out.push({
        id: `campaign-${campaign.id}`,
        group: CAMPAIGNS,
        label: campaign.name,
        href: `/c/${slug}/campaigns/${campaign.id}`,
      });
    }
    for (const line of take(lines.data)) {
      out.push({
        id: `line-${line.id}`,
        group: LINES,
        label: line.name,
        hint: line.agent_name,
        href: `/c/${slug}/inbound/${line.id}`,
      });
    }
    for (const screen of matched?.screens ?? []) {
      out.push({
        id: `screen-${screen.route}`,
        group: SCREENS,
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

  const groups = [people, CALLS, AGENTS, CAMPAIGNS, LINES, SCREENS, PIP];

  const footer =
    term && (found.error || found.fetchStatus === "paused")
      ? `${people} and calls could not be searched right now. The rest still works.`
      : term && found.isFetching
        ? "Searching…"
        : !term
          ? "Type a name, the last 4 digits of a number, or a screen."
          : null;

  return (
    <CommandPalette
      label="Find a person, call or screen"
      placeholder="Name, last 4 digits, or a screen"
      emptyLabel="Nothing matches. Try the last 4 digits of their number."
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
