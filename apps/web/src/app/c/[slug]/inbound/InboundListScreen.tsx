"use client";

/**
 * `/c/{slug}/inbound`: EVERY INBOUND LINE (D-997). A line says what one or more of the
 * business's numbers say when called, in one agent's voice; a draft may have no number yet.
 *
 * One line per line, in fixed columns: its name (a link stretched over the row), its state, whose
 * voice it has, its numbers, today's counts (`LineToday`) and "Call back N" only while someone is
 * waiting. New line asks only for the agent; the server names the line and the owner renames it on
 * its page.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { EmptyState } from "@/components/console/emptyState";
import { AgentName } from "@/components/console/agentMark";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { Section } from "@/components/console/section";
import {
  FIELD,
  FIELD_LABEL,
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
  formatPhone,
} from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { useCreateInboundLine, useInboundLines, type InboundLine } from "@/lib/api/inboundLines";
import { todayOf, useInboundToday, type InboundToday } from "@/lib/api/inboundToday";
import { useClientRealm } from "@/lib/api/session";
import { useSwapFocus } from "@/lib/useSwapFocus";

import { CampaignTop } from "../campaigns/CampaignTop";
import { FROM_LIST } from "../campaigns/jobBack";
import { CallBackButton, TodayCounts } from "./LineToday";
import { LineStatusPill } from "./lineStatus";

export function InboundListScreen({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const lines = useInboundLines(session);
  const today = useInboundToday(session, Boolean(lines.data?.length));
  const write = useWriteAccess(session, "org:manage", "set up Inbound lines");
  const refusal = write.allowed ? undefined : (write.reason ?? undefined);
  const [adding, setAdding] = useState(false);
  const { opener, form } = useSwapFocus<HTMLDivElement>(adding);

  const newButton = (
    <button
      ref={opener}
      type="button"
      className={PRIMARY_BUTTON}
      disabled={!write.allowed}
      title={refusal}
      onClick={() => setAdding(true)}
    >
      <Plus aria-hidden className="h-4 w-4" />
      New line
    </button>
  );
  const empty = lines.data !== undefined && lines.data.length === 0;

  return (
    <PageStack>
      <CampaignTop list />
      <PageTop
        summary={empty ? "What your numbers say when someone calls." : undefined}
        actions={empty || adding ? undefined : newButton}
      />
      <Panel className="empty:hidden">
        <RestrictionNote reason={write.reason} />
      </Panel>
      {adding && (
        <Section panel title="New line">
          <div ref={form}>
            <NewLineForm slug={slug} onCancel={() => setAdding(false)} />
          </div>
        </Section>
      )}

      {lines.isLoading ? (
        <Panel>
          <Skeleton rows={3} label="Loading your Inbound lines" />
        </Panel>
      ) : !lines.data ? (
        <Panel>
          <ProblemNotice
            what="Your Inbound lines did not load."
            error={lines.error ?? new Error("Your Inbound lines did not load.")}
            onRetry={() => void lines.refetch()}
          />
        </Panel>
      ) : empty ? (
        adding ? null : (
          <EmptyState message="No Inbound lines yet." action={write.allowed ? newButton : undefined} />
        )
      ) : (
        <Panel>
          <ul aria-label="Your Inbound lines" className="divide-y divide-line">
            {lines.data.map((line) => (
              <LineRow
                key={line.id}
                slug={slug}
                line={line}
                today={today.data}
                todayFailed={today.isError}
                href={href(`/c/${slug}/inbound/${line.id}?${FROM_LIST}`)}
              />
            ))}
          </ul>
        </Panel>
      )}
    </PageStack>
  );
}

function LineRow({
  slug,
  line,
  today,
  todayFailed,
  href,
}: {
  slug: string;
  line: InboundLine;
  today: InboundToday | undefined;
  todayFailed: boolean;
  href: string;
}) {
  const counts = todayOf(today, line.id);
  // Under 1400px the numbers and the day's counts take a second line, under the name: at `xl`
  // the fixed columns leave the status label no width, and it draws over the agent.
  return (
    <li className="relative isolate grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3.5 first:pt-0 last:pb-0 before:pointer-events-none before:absolute before:-inset-x-3 before:inset-y-0 before:z-below before:rounded-md before:transition-colors before:duration-(--duration-fast) hover:before:bg-ink/[0.03] min-[1400px]:min-h-15.5 min-[1400px]:grid-cols-[minmax(0,10.5rem)_minmax(0,1fr)_minmax(0,7rem)_9.25rem_minmax(0,17rem)_auto_auto]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 min-[1400px]:contents">
        <Link
          href={href}
          className="min-w-0 rounded-sm text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {line.name}
        </Link>
        <span className="flex flex-wrap items-center gap-2">
          <LineStatusPill line={line} />
          {line.numbers.length === 0 ? <StatusPill tone="warn">No number yet</StatusPill> : null}
        </span>
      </div>
      <span className="min-w-0 truncate text-body text-ink-muted max-[1400px]:hidden" title={line.agent_name}>
        <AgentName id={line.agent_id} name={line.agent_name} className="[&>span:last-child]:truncate" />
      </span>
      <div className="col-start-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 min-[1400px]:contents">
        <span className="min-w-0 text-body text-ink-muted min-[1400px]:hidden">
          <AgentName id={line.agent_id} name={line.agent_name} />
        </span>
        <span className="min-w-0 text-body tabular-nums text-ink-muted">
          {line.numbers.map((number, i) => (
            <Fragment key={number.id}>
              {i > 0 ? ", " : null}
              <span className="whitespace-nowrap">{formatPhone(number.e164)}</span>
            </Fragment>
          ))}
        </span>
        <TodayCounts slug={slug} lineId={line.id} line={line.name} day={today?.day} today={counts} failed={todayFailed} />
      </div>
      <span className="flex justify-end max-[1400px]:col-start-1 max-[1400px]:justify-start max-[1400px]:empty:hidden min-[1400px]:w-32">
        <CallBackButton slug={slug} lineId={line.id} line={line.name} waiting={counts?.waiting ?? 0} />
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint max-[1400px]:col-start-2 max-[1400px]:row-span-2 max-[1400px]:row-start-1" />
    </li>
  );
}

/** Choose the agent whose voice the new line speaks in; the server names the line. */
function NewLineForm({ slug, onCancel }: { slug: string; onCancel: () => void }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const agents = useAgents(session);
  const create = useCreateInboundLine(session);
  useActionFeedback(create, { errorDisplay: "inline" });
  const [agentId, setAgentId] = useState("");
  const onePress = useOnePress();

  if (agents.isLoading) return <Skeleton rows={1} label="Loading your agents" />;
  if (!agents.data) {
    return <ProblemNotice what="Your agents did not load." error={agents.error ?? new Error("Your agents did not load.")} onRetry={() => agents.refetch()} />;
  }
  const offered = agents.data.filter((agent) => agent.status !== "archived");
  if (offered.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-body text-ink">Make an agent first. It gives the line its voice.</p>
        <Link href={href(`/c/${slug}/agents/new`)} className={PRIMARY_BUTTON_SM}>
          New agent
        </Link>
      </div>
    );
  }
  const chosen = agentId || (offered.find((agent) => agent.direction !== "outbound") ?? offered[0]).id;
  return (
    <form
      aria-label="New Inbound line"
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onePress((release) =>
          create.mutate(
            { agent_id: chosen },
            { onSuccess: (line) => router.push(href(`/c/${slug}/inbound/${line.id}?${FROM_LIST}`)), onError: release },
          ),
        );
      }}
    >
      <div>
        <label className={FIELD_LABEL} htmlFor="new-line-agent">
          Whose voice answers?
        </label>
        <select
          id="new-line-agent"
          className={`${FIELD} mt-1.5 w-full sm:w-80`}
          value={chosen}
          onChange={(event) => setAgentId(event.target.value)}
        >
          {offered.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        <ActionButton
          type="submit"
          variant="primary-sm"
          status={create.isPending || create.isSuccess ? "pending" : "idle"}
          pendingLabel="Starting…"
        >
          Start the line
        </ActionButton>
        <ActionButton variant="secondary-sm" disabled={create.isPending || create.isSuccess} onClick={onCancel}>
          Cancel
        </ActionButton>
      </div>
      {create.error != null && <ProblemNotice error={create.error} />}
    </form>
  );
}
