"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Building2 } from "lucide-react";

import { lastCallWords } from "@/app/admin/lastCall";
import { resetIfSettled } from "@/app/admin/resetIfSettled";
import { useActionFeedback } from "@/components/arc/feedback";
import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AgentMark } from "@/components/console/agentMark";
import { EmptyState } from "@/components/console/emptyState";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  MonoValue,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
} from "@/components/ui";
import { Why } from "@/components/why";
import {
  HEALER_LIST_LIMIT,
  useHealerActions,
  useHealerIncidents,
  useResolveIncident,
  useRetryIncident,
  type HealerAction,
  type HealerIncident,
} from "@/lib/api/opsHealer";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { lookup } from "@/lib/lookup";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { ReadFailure } from "@/components/admin/readFailure";
import { OpenRow, ROW_END, ROW_LIST } from "../OpenRow";
import { useOpenRows } from "../useOpenRows";
import { ActionLink } from "./actionLink";
import { StatusNotice } from "./StatusNotice";

/** The ledger's steps (`healer/ledger.Step`); a step not listed shows as itself. */
const STEP_WORDS: Record<string, string> = {
  schedule: "Ran its scheduled check",
  act: "Tried a repair",
  verify: "Checked the repair",
  undo: "Undid a change",
  escalate: "Handed it to you",
  protect: "Held the line",
  restore: "Gave the line back",
  notify: "Sent a notice",
  propose: "Suggested a fix to the client",
  decide: "Recorded a decision",
};

const OUTCOME_WORDS: Record<HealerAction["outcome"], string> = {
  ok: "done",
  failed: "failed",
  skipped: "skipped",
  refused: "refused",
  shadow: "dry run, not done",
};

/** One client's problems, agent by agent, in the order the server listed them. */
type AgentGroup = { key: string; id: string | null; name: string | null; items: HealerIncident[] };
type ClientGroup = { key: string; client: HealerIncident["client"]; agents: AgentGroup[] };

export function groupByClient(items: HealerIncident[]): ClientGroup[] {
  const clients = new Map<string, ClientGroup>();
  for (const item of items) {
    const key = item.client?.id ?? item.tenant_id ?? "platform";
    const group = clients.get(key) ?? { key, client: item.client, agents: [] };
    clients.set(key, group);
    const agentKey = item.agent_id ?? "none";
    let agent = group.agents.find((a) => a.key === agentKey);
    if (!agent) {
      agent = { key: agentKey, id: item.agent_id, name: item.agent_name, items: [] };
      group.agents.push(agent);
    }
    agent.items.push(item);
  }
  return [...clients.values()];
}

/** What the "Ask Pip to fix this" item writes in Pip's ask box; the ref is what Pip's healer
 *  tools look the problem up by. */
export function fixPrompt(incident: HealerIncident): string {
  return `Look into the healer problem “${incident.problem}” (ref ${incident.ref}) and fix what you can.`;
}

/**
 * The open problems in three parts: what needs a person now, what waits for something else,
 * and what the healer is still working on. The first is the page's own card and is counted there; the
 * others are rows beside the healer's records (`useProblems` hands them over), so a wait never reads as
 * work to do.
 */
export function useProblems(ready: boolean) {
  const incidents = useHealerIncidents(ready);
  const retry = useRetryIncident();
  const retryFeedback = useActionFeedback(retry, {
    errorTitle: "Could not ask for a fresh check",
    successToast: (incident) =>
      `${incident.place?.name ?? incident.agent_name ?? incident.problem}: checking again within a minute`,
  });
  const resolve = useResolveIncident();
  const resolveFeedback = useActionFeedback(resolve, {
    errorDisplay: "inline",
    successToast: (incident) => `“${incident.problem}” is closed`,
    successDescription: "Any line it held is given back and any campaign it paused is resumed.",
  });
  const [resolving, setResolving] = useState<HealerIncident | null>(null);
  // A success closes the dialog; the toast above says what happened.
  // The closed problem's row, with the menu that had focus, leaves the list.
  const { ref: headingRef, arrive } = useArrivalFocus<HTMLSpanElement>();
  useEffect(() => {
    if (resolveFeedback.status !== "success") return;
    setResolving(null);
    arrive();
  }, [resolveFeedback.status, arrive]);

  const items = incidents.data ? incidents.data.items : [];
  const inBucket = (bucket: HealerIncident["bucket"]) => items.filter((i) => i.bucket === bucket);
  const waiting = inBucket("waiting");
  const working = inBucket("working");
  // Everything else, so a bucket newer than this page is work to look at and never "Nothing needs you".
  const yours = items.filter((i) => !waiting.includes(i) && !working.includes(i));
  const rows = (list: HealerIncident[]) => (
    <ProblemRows
      items={list}
      retrying={retry.isPending}
      onRetry={(id) => retryFeedback.run(id)}
      onResolve={setResolving}
    />
  );
  const dialog = resolving && (
    <ConfirmDialog
      title="Mark this as handled?"
      confirmLabel="Mark as handled"
      tone="primary"
      pendingLabel="Marking…"
      status={resolveFeedback.status}
      error={resolve.error}
      onCancel={() => {
        resetIfSettled(resolve);
        setResolving(null);
      }}
      onConfirm={() => resolveFeedback.run(resolving.id)}
    >
      “{resolving.problem}” closes. Any line it is holding is given back and any campaign it paused is
      resumed, so do this only once the cause is fixed.
    </ConfirmDialog>
  );
  return { incidents, items, yours, waiting, working, rows, headingRef, dialog };
}

/** How many problems show before "Show all". */
const SHOWN_FIRST = 5;

/** What needs a person now. `total` is the server's count, which the list may be cut short of. */
export function NeedsYou({ problems, total }: { problems: ReturnType<typeof useProblems>; total: number | undefined }) {
  const { incidents, yours, rows, headingRef } = problems;
  const [all, setAll] = useState(false);
  const waiting = total ?? yours.length;
  return (
    <section aria-labelledby="healer-needs-you" className={ROW_LIST}>
      <div className="flex items-center justify-between gap-3 px-(--panel-x) py-3">
        <h2 id="healer-needs-you" className="text-body font-semibold text-ink">
          <span ref={headingRef} tabIndex={-1} className="scroll-mt-24 outline-none">
            Needs you
          </span>
        </h2>
        {incidents.data && waiting > 0 ? <StatusPill tone="stop">{formatCount(waiting)}</StatusPill> : null}
      </div>
      {incidents.error != null && (
        <div className={IN_CARD}>
          <ReadFailure
            error={incidents.error}
            what="The problems did not load."
            onRetry={() => void incidents.refetch()}
          />
        </div>
      )}
      {!incidents.data ? (
        incidents.error != null ? null : (
          <div className={IN_CARD}>
            <Skeleton rows={3} label="Loading problems" />
          </div>
        )
      ) : yours.length === 0 ? (
        <div className={IN_CARD}>
          <EmptyState align="start" message="Nothing needs you now." />
        </div>
      ) : (
        rows(all ? yours : yours.slice(0, SHOWN_FIRST))
      )}
      {!all && yours.length > SHOWN_FIRST && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="block min-h-11 w-full rounded-b-[11px] px-(--panel-x) py-2.5 text-left text-body font-semibold text-brand-strong hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
        >
          Show all {formatCount(yours.length)}
        </button>
      )}
      {incidents.data?.more && (
        <p className="px-(--panel-x) py-2.5 text-meta text-ink-muted">
          Only the {HEALER_LIST_LIMIT} most recent open problems are listed; there are more.
        </p>
      )}
    </section>
  );
}

const IN_CARD = "px-(--panel-x) py-(--panel-y)";

/** One client's problems stand together, agent by agent. */
function ProblemRows({
  items,
  ...row
}: {
  items: HealerIncident[];
  retrying: boolean;
  onRetry: (id: string) => void;
  onResolve: (incident: HealerIncident) => void;
}) {
  const opened = useOpenRows();
  return (
    <ul className="divide-y divide-line">
      {groupByClient(items).flatMap((group) =>
        group.agents.flatMap((agent) =>
          agent.items.map((incident) => (
            <ProblemRow
              key={incident.id}
              incident={incident}
              who={whoseProblem(group)}
              open={opened.has(incident.id)}
              onToggle={() => (opened.has(incident.id) ? opened.close(incident.id) : opened.open(incident.id))}
              {...row}
            />
          )),
        ),
      )}
    </ul>
  );
}

function whoseProblem(group: ClientGroup): string {
  if (group.client) return group.client.name;
  return group.key === "platform" ? "Every client" : "A client no longer here";
}

function calls(n: number): string {
  return n === 1 ? "1 call" : `${formatCount(n)} calls`;
}

/** Where it was said and how often, as one plain line; null where neither is known. */
function whereAndHowOften(incident: HealerIncident): string | null {
  const { place } = incident;
  const where = place
    ? `${place.kind === "campaign" ? "Campaign" : "Line"} “${place.name}”${place.archived ? " (archived)" : ""}`
    : incident.engine_label;
  const often = incident.calls
    ? `${calls(incident.calls)}, last ${formatIST(incident.last_call_at)}`
    : incident.seen_count > 1
      ? `Seen ${formatCount(incident.seen_count)} times, last ${formatIST(incident.last_seen_at)}`
      : `Found ${formatIST(incident.opened_at)}`;
  return where ? `${where}. ${often}` : often;
}

/** Folded: whose it is, what went wrong and when. Open: why, what Pip found, and the buttons. */
function ProblemRow({
  incident,
  who,
  open,
  onToggle,
  retrying,
  onRetry,
  onResolve,
}: {
  incident: HealerIncident;
  who: string;
  open: boolean;
  onToggle: () => void;
  /** One check is asked for at a time: the rows share one write. */
  retrying: boolean;
  onRetry: (id: string) => void;
  onResolve: (incident: HealerIncident) => void;
}) {
  const [editing, setEditing] = useState<"post" | "remove" | null>(null);
  const { kind, place } = incident;
  const main = mainButton(incident, () => onResolve(incident));
  const more: RowMenuItem[] = [
    {
      id: "pip",
      label: `Ask ${ASSISTANT_NAME} to fix this`,
      onSelect: () => openAssistant({ prompt: fixPrompt(incident) }),
    },
  ];
  if (incident.automatic) {
    more.push({
      id: "retry",
      label: "Check again now",
      onSelect: () => onRetry(incident.id),
      disabled: retrying,
      hint: retrying ? "One at a time" : undefined,
    });
  }
  more.push(
    incident.public
      ? { id: "status", label: "Change what the public reads", onSelect: () => setEditing("post") }
      : { id: "status", label: "Show on the status page", onSelect: () => setEditing("post") },
  );
  if (incident.public) {
    more.push({
      id: "status-off",
      label: "Take it off the status page",
      onSelect: () => setEditing("remove"),
    });
  }
  if (incident.action?.kind !== "close") {
    more.push({
      id: "handled",
      label: "Mark as handled",
      onSelect: () => onResolve(incident),
      separated: true,
    });
  }
  const agent = incident.agent_id ? (incident.agent_name ?? "An agent no longer here") : null;
  return (
    <OpenRow
      mark={
        incident.agent_id ? (
          <AgentMark id={incident.agent_id} name={agent ?? ""} />
        ) : (
          <span aria-hidden className="inline-flex size-5.5 shrink-0 items-center justify-center rounded-md bg-ink/[0.06] text-ink-muted">
            <Building2 className="size-3.5" />
          </span>
        )
      }
      title={who}
      nameClass="sm:w-44"
      open={open}
      onToggle={onToggle}
      body={
        <div className="space-y-3 [overflow-wrap:anywhere]">
          <div className="space-y-1">
            {agent || incident.client ? (
              <p className="text-body text-ink">
                {agent ? <span className="font-semibold">{agent}</span> : null}
                {agent && incident.client ? ", " : null}
                {incident.client ? (
                  <Link
                    href={`/admin/tenants/${incident.client.id}`}
                    className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {incident.client.name}
                  </Link>
                ) : null}
              </p>
            ) : null}
            <p className="text-meta text-ink-muted">{whereAndHowOften(incident)}</p>
          </div>
          {place && place.script_lines.length > 0 && (
            <ul className="space-y-1 border-l-2 border-line pl-3 text-meta text-ink">
              {place.script_lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {place.more_lines > 0 && (
                <li className="text-ink-muted">
                  and {place.more_lines} more {place.more_lines === 1 ? "line" : "lines"}
                </li>
              )}
            </ul>
          )}
          <p className="text-body text-ink">{incident.why}</p>
          {incident.finding && (
            <p className="text-meta text-ink">
              <span className="font-semibold">{ASSISTANT_NAME} found: </span>
              {incident.finding}
            </p>
          )}
          <StatusNotice incident={incident} editing={editing} onClose={() => setEditing(null)} />
          <div className="flex flex-wrap items-center gap-1">
            {main}
            <RowMenu label={incident.problem} items={more} align="start" />
          </div>
          <Why label="Details">
            <p>{kind.meaning}</p>
            <p>{kind.next_step}</p>
            <Steps incidentId={incident.id} />
            <p>
              Found {formatIST(incident.opened_at)}. Ref <MonoValue>{incident.ref}</MonoValue>, code for
              logs <MonoValue>{incident.trigger_code}</MonoValue>
            </p>
          </Why>
        </div>
      }
    >
      <p className={`min-w-0 text-body text-ink-muted [overflow-wrap:anywhere] max-sm:basis-full sm:flex-1 ${open ? "" : "sm:truncate"}`}>
        {[incident.problem, agent].filter(Boolean).join(", ")}
      </p>
      {/* What the public reads now is never only inside a folded row. */}
      {incident.public ? <StatusPill tone="info">On the status page</StatusPill> : null}
      <span className={`${ROW_END} sm:w-24`}>{lastCallWords(incident.last_call_at ?? incident.last_seen_at ?? incident.opened_at)}</span>
    </OpenRow>
  );
}

/** The one thing to press. A link where it opens something, a button where it closes it. */
function mainButton(incident: HealerIncident, onClose: () => void): ReactNode {
  const { action } = incident;
  if (!action) return null;
  if (action.kind === "close") {
    return (
      <button type="button" className={SECONDARY_BUTTON_SM} onClick={onClose}>
        {action.label}
      </button>
    );
  }
  return <ActionLink action={action} about={incident} />;
}

/** Everything the healer did about one problem, read when asked for. */
function Steps({ incidentId }: { incidentId: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className={`${TEXT_ACTION_SM} -ml-2`} onClick={() => setOpen(true)}>
        Show every step
      </button>
    );
  }
  return <StepList incidentId={incidentId} />;
}

function StepList({ incidentId }: { incidentId: string }) {
  const steps = useHealerActions(incidentId);
  if (steps.error != null) {
    return <ReadFailure error={steps.error} what="The steps did not load." onRetry={() => void steps.refetch()} />;
  }
  if (!steps.data) return <Skeleton rows={2} label="Loading the steps" />;
  if (steps.data.items.length === 0) return <p>No step recorded yet.</p>;
  return (
    <ol className="space-y-1">
      {steps.data.items.map((a) => (
        <li key={a.id} className="[overflow-wrap:anywhere]">
          {formatIST(a.at)}: {lookup(STEP_WORDS, a.step) ?? a.step},{" "}
          <span className={a.outcome === "failed" ? "font-semibold text-danger" : ""}>
            {lookup(OUTCOME_WORDS, a.outcome) ?? a.outcome}
          </span>
          {a.actor_type !== "healer" && " (by a person)"}
          {a.detail && (
            <>
              . <MonoValue className="text-meta">{a.detail}</MonoValue>
            </>
          )}
        </li>
      ))}
      {steps.data.more && <li>Older steps are not listed.</li>}
    </ol>
  );
}
