"use client";

import { SlidersHorizontal, X } from "lucide-react";

import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useCampaigns } from "@/lib/api/campaigns";
import type { Session } from "@/lib/api/client";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useClientSession } from "@/lib/api/session";
import { DIRECTIONS, type CallDirection } from "@/lib/callFilters";

/** What the Performance screen is narrowed to, beside its dates (W8.2). */
export type Narrowing = {
  agentId?: string;
  campaignId?: string;
  lineId?: string;
  direction?: CallDirection;
};

export const isNarrowed = (n: Narrowing): boolean =>
  Boolean(n.agentId || n.campaignId || n.lineId || n.direction);

/** "campaign:<id>" or "line:<id>" for the one select that offers both. */
function sourceValue(n: Narrowing): string {
  if (n.campaignId) return `campaign:${n.campaignId}`;
  if (n.lineId) return `line:${n.lineId}`;
  return "";
}

function sourceOf(value: string): Pick<Narrowing, "campaignId" | "lineId"> {
  const [kind, id] = value.split(":");
  if (kind === "campaign" && id) return { campaignId: id, lineId: undefined };
  if (kind === "line" && id) return { campaignId: undefined, lineId: id };
  return { campaignId: undefined, lineId: undefined };
}

export const FILTER_COPY = {
  agent: "Agent",
  anyAgent: "Any agent",
  source: "Campaign or line",
  anySource: "Any campaign or line",
  lines: "Inbound lines",
  campaigns: "Campaigns",
  direction: "Which way",
  bothWays: "Both ways",
  clear: "Clear filters",
  goneAgent: "The agent you chose",
  goneSource: "The campaign or line you chose",
  unread: "Your agents, lines and campaigns did not load.",
  open: "Filters",
  withTests: "With test calls",
} as const;

/** Opens the filters. It says how many are on, so a closed panel never hides that the figures are not
 *  of every call. */
export function FiltersButton({ open, count, panelId, onToggle }: { open: boolean; count: number; panelId: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label={count > 0 ? `${FILTER_COPY.open}, ${count} on` : FILTER_COPY.open}
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      className={`${SECONDARY_BUTTON} aria-expanded:bg-ink/[0.06]`}
    >
      <SlidersHorizontal aria-hidden className="size-4" />
      {FILTER_COPY.open}
      {count > 0 ? (
        <span aria-hidden data-place="evening" className="rounded-md bg-(--place-tint) px-1.5 text-meta font-semibold tabular-nums text-(--place)">
          {count}
        </span>
      ) : null}
    </button>
  );
}

/** What the page is narrowed to, each with its way out, whether the filters are open or not. */
export function ActiveFilters({
  value,
  onChange,
  testCalls,
  onTestCalls,
}: {
  value: Narrowing;
  onChange: (next: Narrowing) => void;
  testCalls: boolean;
  onTestCalls: (on: boolean) => void;
}) {
  const session = useClientSession();
  const agents = useAgents(session);
  const campaigns = useCampaigns(session);
  const lines = useInboundLines(session);
  const source = value.campaignId
    ? campaigns.data?.find((campaign) => campaign.id === value.campaignId)
    : lines.data?.find((line) => line.id === value.lineId);
  const chips: { key: string; words: string; drop: () => void }[] = [];
  if (value.agentId)
    chips.push({
      key: "agent",
      words: agents.data?.find((agent) => agent.id === value.agentId)?.name ?? FILTER_COPY.goneAgent,
      drop: () => onChange({ ...value, agentId: undefined }),
    });
  if (value.campaignId || value.lineId)
    chips.push({
      key: "source",
      words: source?.name ?? FILTER_COPY.goneSource,
      drop: () => onChange({ ...value, campaignId: undefined, lineId: undefined }),
    });
  const way = DIRECTIONS.find((d) => d.value === value.direction);
  if (way) chips.push({ key: "direction", words: way.label, drop: () => onChange({ ...value, direction: undefined }) });
  if (testCalls) chips.push({ key: "tests", words: FILTER_COPY.withTests, drop: () => onTestCalls(false) });
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Filters on" className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <li key={chip.key} data-place="evening" className="min-w-0">
          <button
            type="button"
            aria-label={`Remove: ${chip.words}`}
            onClick={chip.drop}
            className="press inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg bg-(--place-tint) px-2.5 text-meta font-semibold text-ink hover:bg-(--place-tint)/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
          >
            <span className="min-w-0 truncate">{chip.words}</span>
            <X aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Agent, campaign or line, and which way, inside the page's filters: native selects, the call log's own
 * pattern (`calls/CallsScreen.tsx`), so the two screens filter alike. Every analytics read
 * on the page takes the same three.
 */
export function PerformanceFilters({
  session,
  value,
  onChange,
}: {
  session: Session;
  value: Narrowing;
  onChange: (next: Narrowing) => void;
}) {
  const agents = useAgents(session);
  const campaigns = useCampaigns(session);
  const lines = useInboundLines(session);
  const unread = agents.isError || campaigns.isError || lines.isError;
  const agentChoices = agents.data ? agents.data : [];
  const campaignChoices = (campaigns.data ? campaigns.data : []).filter((c) => !c.archived_at || c.id === value.campaignId);
  const lineChoices = lines.data ? lines.data : [];
  // What is chosen and not on its list (removed since, or the list did not load) is still named: the
  // field would otherwise read "Any agent" over figures of one.
  const agentMissing = value.agentId !== undefined && !agentChoices.some((agent) => agent.id === value.agentId);
  const sourceMissing =
    (value.campaignId !== undefined && !campaignChoices.some((c) => c.id === value.campaignId)) ||
    (value.lineId !== undefined && !lineChoices.some((line) => line.id === value.lineId));

  return (
    <>
      <label className="block min-w-0 max-w-full">
        <span className="sr-only">{FILTER_COPY.agent}</span>
        <select
          value={value.agentId ?? ""}
          onChange={(e) => onChange({ ...value, agentId: e.target.value || undefined })}
          className={`${FIELD} mt-0 max-w-full @5xl:w-auto @5xl:max-w-56`}
        >
          <option value="">{FILTER_COPY.anyAgent}</option>
          {agentMissing ? <option value={value.agentId}>{FILTER_COPY.goneAgent}</option> : null}
          {agentChoices.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      </label>
      {/* A row of its own on a phone, under the two short ones: beside them its first choice was cut. */}
      <label className="block min-w-0 max-w-full @max-lg:order-1 @2xs:@max-lg:col-span-2">
        <span className="sr-only">{FILTER_COPY.source}</span>
        <select
          value={sourceValue(value)}
          onChange={(e) => onChange({ ...value, ...sourceOf(e.target.value) })}
          className={`${FIELD} mt-0 max-w-full @5xl:w-auto @5xl:max-w-64`}
        >
          <option value="">{FILTER_COPY.anySource}</option>
          {sourceMissing ? <option value={sourceValue(value)}>{FILTER_COPY.goneSource}</option> : null}
          {lineChoices.length > 0 ? (
            <optgroup label={FILTER_COPY.lines}>
              {lineChoices.map((line) => (
                <option key={line.id} value={`line:${line.id}`}>
                  {line.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {campaignChoices.length > 0 ? (
            <optgroup label={FILTER_COPY.campaigns}>
              {campaignChoices.map((campaign) => (
                <option key={campaign.id} value={`campaign:${campaign.id}`}>
                  {campaign.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </label>
      <label className="block min-w-0">
        <span className="sr-only">{FILTER_COPY.direction}</span>
        <select
          value={value.direction ?? ""}
          onChange={(e) =>
            onChange({ ...value, direction: DIRECTIONS.find((d) => d.value === e.target.value)?.value })
          }
          className={`${FIELD} mt-0 @5xl:w-auto`}
        >
          <option value="">{FILTER_COPY.bothWays}</option>
          {DIRECTIONS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      {isNarrowed(value) ? (
        <button
          type="button"
          onClick={() => onChange({})}
          className={`${TEXT_ACTION} mx-0! justify-self-start @max-lg:order-3`}
        >
          {FILTER_COPY.clear}
        </button>
      ) : null}
      {unread ? (
        <p className="order-4 col-span-full flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted">
          {FILTER_COPY.unread}
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            onClick={() => [agents, campaigns, lines].forEach((list) => list.isError && void list.refetch())}
          >
            Try again
          </button>
        </p>
      ) : null}
    </>
  );
}
