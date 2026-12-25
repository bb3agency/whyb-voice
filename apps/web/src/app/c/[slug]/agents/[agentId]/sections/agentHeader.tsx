"use client";

/**
 * THE WORKSPACE HEADER — who the agent is, whether it is taking calls, and the one action
 * that moves it forward.
 *
 * - **The On/Off switch** is the agent's lifecycle: on is `POST .../activate` (which puts it
 *   on the calling system, and is refused with the server's reason while there is no
 *   script or the agreements are outstanding); off is `POST .../deactivate`, asked about first
 *   (`SwitchOffDialog`) because it stops the calls people are making now.
 *   On a free trial the switch means "on for test calls": it gets the agent ready
 *   (`/prepare`) instead of `activate`, which a trial refuses, and test calls are then
 *   placed from the dashboard through the shared trial number (D-853, founder 23 Oct 2026).
 * - **Get it ready** (a draft only) publishes it without taking calls, so the chat can try it
 *   (D-838); a refused move shows its reason, with setup links when it is missing facts.
 * - **Try it** opens What it knows at its Try it panel, where the chat and the practice call
 *   are (D-825), through the tabs' own unsaved-edits guard (D-826).
 * - **Put it live** is the one filled button, and only while a version of the script is
 *   waiting to go live (one the admin console staged; `script/PutLive.tsx`).
 * - A deleted agent has one move: **Bring it back**.
 * - On a phone Calls and Show me around are in the ⋯ menu instead.
 * - **Show me around** (`tour`, live agents only) sits with `AgentLinks` at the end of the
 *   tabs' row rather than among the actions, so it never competes with them (D-855).
 * - **Calls (n)** sits beside it: a text link to the call logs filtered to this
 *   agent, deleted agents included, because the history is why an archive is kept. The
 *   count is `calls_total` from `GET /v1/agents/stats`; while that read is missing the link
 *   says "Calls" with no number rather than a guessed one.
 *
 * Delete is in the ⋯ menu and opens the dialog that Settings and the list open
 * (`AgentDialogs.tsx`), held by `AgentWorkspace`.
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Check, ListOrdered, MessageSquareText, PhoneCall } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import {
  formatCount,
  formatINR,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  ToggleSwitch,
} from "@/components/ui";
import { ConfirmDialog } from "@/components/confirmDialog";
import { InfoTip } from "@/components/console/infoTip";
import { AgentMark } from "@/components/console/agentMark";
import { PageTop } from "@/components/console/pageTop";
import { useSectionLink } from "@/components/console/settingsLayout";
import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { DIRECTION_COPY, STATUS_COPY, isDeleted, movesFor } from "@/lib/agentState";
import { useAgentLifecycle, useAgentStats, type Agent, type LifecycleMove } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { usePendingChanges, type PendingChange } from "@/lib/api/publishing";
import { useScript, useUndoScript } from "@/lib/api/script";
import { useTrialPanel } from "@/lib/api/trialCalls";
import { type Spend, useSpend } from "@/lib/api/spend";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { LiveBadge, liveState } from "../../AgentBadge";
import { SwitchOffDialog } from "../../AgentDialogs";
import { LifecycleError, MOVE_COPY, broughtBack, switchedOn } from "../../AgentLifecycle";
import { Facts } from "../../facts";
import { SCRIPT_FIELD, stagedScript, voiceTierLine } from "../../panels/publishing";
import { PromoWarning } from "../script/PromoWarning";
import { PutLiveDialog, usePutLive } from "../script/PutLive";
import { TOUR_PARAM, TRY_IT_ANCHOR } from "../tour/tourModel";
import { TRY_PANEL_ANCHOR, showTryPanel } from "./agentSections";

/** A quiet text link on the line under the header, the same look as the tour's trigger. */
const HEADER_LINK =
  "press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 max-sm:px-2 max-sm:[&>svg]:hidden text-body font-emphasis text-brand-strong hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 dark:hover:bg-white/5";

export type PuttingLive = { asking: boolean; setAsking: (asking: boolean) => void };

export function AgentHeader({
  agent,
  slug,
  puttingLive,
  onDelete,
}: {
  agent: Agent;
  slug: string;
  /** Whether the Put it live dialog is open; "Review and put live" on the first tab opens it too. */
  puttingLive: PuttingLive;
  /** Opens the delete question; absent on a deleted agent. */
  onDelete?: () => void;
}) {
  const { href } = useClientRealm();
  const session = useClientSession();
  const pending = usePendingChanges(session, agent.id);
  const move = useAgentLifecycle(session, agent.id);
  const undo = useUndoScript(session, agent.id);
  /* Bringing an agent back or getting it ready changes which buttons are offered, so the one
     pressed is gone when it succeeds: those say so in a toast. The switch is its own success.
     A refusal stays inline (`LifecycleError`). */
  const moveFeedback = useActionFeedback(move, {
    errorDisplay: "inline",
    successToast: (result, key) =>
      key === "restore"
        ? broughtBack(MOVE_COPY.restore.done, result)
        : key === "prepare"
          ? MOVE_COPY.prepare.done
          : key === "activate"
            ? switchedOn(result)
            : null,
  });
  // Started from the ⋯ menu, which closes: the result is said in a toast.
  const undoFeedback = useActionFeedback(undo, {
    errorDisplay: "inline",
    successToast: "Changes undone. Callers hear the same as before.",
  });
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [askingOff, setAskingOff] = useState(false);
  const phone = useMediaQuery("(max-width: 639px)");
  const write = useWriteAccess(session, "org:manage", "change its voice and most settings");
  // Owners see what this agent spent this month; staff without billing:read see nothing,
  // and a failed read shows nothing rather than a guessed figure.
  const billing = useWriteAccess(session, "billing:read", "see what this agent spent");
  const spend = useSpend(session, undefined, { enabled: billing.allowed });
  const deleted = isDeleted(agent);
  const moves = movesFor(agent.status);
  const trial = useTrialPanel(session, !deleted && agent.status !== "live");
  const onTrial = trial.data?.on_trial === true;
  const live = liveState(agent, onTrial);
  const voiceLine = deleted ? null : voiceTierLine(pending.data);
  const staged = pending.data ? stagedScript(pending.data) : undefined;
  const base = `/c/${slug}/agents/${agent.id}`;
  const callsHref = href(`/c/${slug}/calls?agent_id=${encodeURIComponent(agent.id)}`);
  const callsLabel = useCallsLabel(agent.id);
  // Guarded by the layout when the header is drawn inside it; a plain link otherwise.
  const knowledge = useSectionLink("knowledge");

  const items: RowMenuItem[] = deleted
    ? []
    : [
        // On a phone the links beside the tabs are here, so the first panel starts higher.
        ...(phone
          ? [
              { id: "calls", label: callsLabel, href: callsHref },
              { id: "tour", label: "Show me around", href: href(`${base}?${TOUR_PARAM}=1`) },
            ]
          : []),
        ...(staged
          ? [
              {
                id: "undo",
                label: "Undo waiting changes",
                separated: phone,
                // Asked first: it throws away changes the owner may still want (A-27).
                onSelect: () => setConfirmingUndo(true),
                disabled: !write.allowed || undo.isPending,
                hint: write.reason ?? undefined,
              },
            ]
          : []),
        ...(onDelete
          ? [
              {
                id: "delete",
                label: "Delete…",
                separated: phone && !staged,
                tone: "danger" as const,
                onSelect: onDelete,
                disabled: !write.allowed,
                hint: write.reason ?? undefined,
              },
            ]
          : []),
      ];

  const status = lookup(STATUS_COPY, agent.status);
  // The badge and the switch say whether it is on, so the line says it only when it adds
  // something they do not: deleted, on for test calls, or a status that disagrees.
  const stateLine =
    deleted || status === undefined || (onTrial && !(agent.published && agent.status === "live"))
      ? live.detail
      : agent.status !== "paused" && agent.published !== (agent.status === "live")
        ? `${live.detail} Status: ${status.label}.`
        : null;
  const facts = [
    stateLine,
    deleted ? null : lookup(DIRECTION_COPY, agent.direction)?.label,
    // The tier it speaks in, and that tier's rate (Clear or Studio only). On a phone, where the
    // line is kept to one, the Voice tab says it.
    phone ? null : voiceLine,
    spend.isSuccess && !deleted ? agentMonthLine(spend.data, agent.id) : null,
  ]
    .filter((part): part is string => Boolean(part))
    // Joined by dots, so no part keeps its own full stop.
    .map((part, _place, all) => (all.length > 1 ? part.replace(/\.$/, "") : part));
  // On a phone it stands straight under the switch that was refused, above the next buttons.
  const refused = askingOff ? null : move.error;
  const restoreButton = deleted && moves.includes("restore") && (
    <ActionButton
      status={move.variables === "restore" ? moveFeedback.status : "idle"}
      pendingLabel={MOVE_COPY.restore.busy}
      successLabel="Done"
      onClick={() => moveFeedback.run("restore")}
      disabled={!write.allowed}
      title={write.reason ?? undefined}
      className="flex-1 whitespace-nowrap sm:flex-none"
    >
      {MOVE_COPY.restore.label}
    </ActionButton>
  );

  return (
    <>
      <PageTop
        back={{ href: href(`/c/${slug}/agents`), label: "All agents" }}
        mark={<AgentMark id={agent.id} name={agent.name} size="lg" />}
        title={agent.name}
        status={<LiveBadge agent={agent} />}
        summary={facts.length > 0 ? <Facts parts={facts} /> : null}
        actions={
          // On a phone the switch, Try it and the ⋯ menu share the first row and what moves
          // the agent forward takes the second at full width. From `sm` it is one row with
          // the menu last.
          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {restoreButton}
            {!deleted && (
              <>
                <OnOffSwitch
                  agent={agent}
                  canWrite={write.allowed}
                  onTrial={onTrial}
                  move={move}
                  onAskOff={() => {
                    move.reset();
                    setAskingOff(true);
                  }}
                />
                <Link
                  href={`${knowledge?.href ?? href(`${base}?section=knowledge`)}#${TRY_PANEL_ANCHOR}`}
                  onClick={(event) => {
                    knowledge?.onClick(event);
                    // With the tab already open nothing is drawn anew, so nothing else moves it.
                    if (!event.defaultPrevented) showTryPanel();
                  }}
                  scroll={false}
                  data-tour={TRY_IT_ANCHOR}
                  className={`${SECONDARY_BUTTON} justify-center whitespace-nowrap`}
                >
                  <MessageSquareText aria-hidden className="h-4 w-4 max-sm:hidden" />
                  Try it
                </Link>
                {items.length > 0 && (
                  <span className="sm:order-last">
                    <RowMenu label={agent.name} items={items} />
                  </span>
                )}
                {phone && refused && (
                  <div className="w-full">
                    <LifecycleError error={refused} />
                  </div>
                )}
                {moves.includes("prepare") && (
                  <ActionButton
                    variant="secondary"
                    status={move.variables === "prepare" ? moveFeedback.status : "idle"}
                    pendingLabel={MOVE_COPY.prepare.busy}
                    successLabel="Done"
                    onClick={() => moveFeedback.run("prepare")}
                    disabled={!write.allowed || (move.isPending && move.variables !== "prepare")}
                    title={write.reason ?? MOVE_COPY.prepare.hint}
                    className="whitespace-nowrap max-sm:w-full"
                  >
                    {MOVE_COPY.prepare.label}
                  </ActionButton>
                )}
                <PutLiveButton
                  agent={agent}
                  canWrite={write.allowed}
                  reason={write.reason}
                  voiceLine={voiceLine}
                  changes={pending.data?.pending}
                  changesUnread={
                    pending.isError && pending.data === undefined ? (
                      <ProblemNotice what="What is waiting did not load." error={pending.error} onRetry={() => void pending.refetch()} />
                    ) : null
                  }
                  {...puttingLive}
                />
              </>
            )}
          </div>
        }
      />
      <div className="mb-5 space-y-3 empty:hidden">
        <RestrictionNote reason={write.reason} />

        {(!phone || deleted) && <LifecycleError error={refused} />}
        {undo.error && !confirmingUndo && <ProblemNotice error={undo.error} />}
      </div>
      {askingOff && (
        <SwitchOffDialog
          agent={agent}
          move={move}
          status={moveFeedback.status}
          onClose={() => setAskingOff(false)}
        />
      )}
      {confirmingUndo && (
        <ConfirmDialog
          title="Undo the changes waiting to go live?"
          confirmLabel="Undo changes"
          pendingLabel="Undoing…"
          cancelLabel="Keep them"
          status={undoFeedback.status}
          error={undo.error}
          onCancel={() => {
            setConfirmingUndo(false);
            undo.reset();
          }}
          onConfirm={() => undo.mutate(undefined, { onSuccess: () => setConfirmingUndo(false) })}
        >
          <p>The waiting changes are lost.</p>
          <p>Callers keep hearing what they hear now.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** "Calls (12)", or "Calls" while the count is not known. */
function useCallsLabel(agentId: string): string {
  const stats = useAgentStats(useClientSession());
  if (!stats.isSuccess) return "Calls";
  // The stats cover every agent, archived ones too, so a missing row is an agent with no calls.
  const count = stats.data.find((row) => row.agent_id === agentId)?.calls_total ?? 0;
  return `Calls (${formatCount(count)})`;
}

/** At the end of the tabs' row: where its calls are, the tour and, on a trial, the place a test
 *  call is made from. */
export function AgentLinks({
  agent,
  slug,
  tour,
}: {
  agent: Agent;
  slug: string;
  /** The page tour's trigger, which also holds the tour. */
  tour?: ReactNode;
}) {
  const { href } = useClientRealm();
  const session = useClientSession();
  const deleted = isDeleted(agent);
  const callsLabel = useCallsLabel(agent.id);
  const trial = useTrialPanel(session, !deleted && agent.status !== "live");
  const onTrial = trial.data?.on_trial === true;
  return (
    // The padding hangs out at both ends, so the words stand on the page's edges.
    <div className="-mx-3 flex flex-wrap items-center gap-x-1 gap-y-1 max-sm:-mx-2">
      <Link
        href={href(`/c/${slug}/calls?agent_id=${encodeURIComponent(agent.id)}`)}
        className={`${HEADER_LINK} ${deleted ? "" : "max-sm:hidden"}`}
      >
        <ListOrdered aria-hidden className="h-4 w-4" />
        {callsLabel}
      </Link>
      {!deleted && tour}
      {onTrial && agent.published && agent.status === "paused" && (
        <Link href={href(`/c/${slug}`)} className={HEADER_LINK}>
          <PhoneCall aria-hidden className="h-4 w-4" />
          Make a test call
        </Link>
      )}
    </div>
  );
}

function OnOffSwitch({
  agent,
  canWrite,
  onTrial,
  move,
  onAskOff,
}: {
  agent: Agent;
  canWrite: boolean;
  /** On a free trial "on" means ready for test calls, reached by `prepare`. */
  onTrial: boolean;
  move: ReturnType<typeof useAgentLifecycle>;
  /** Switching off is asked about first; switching on is not. */
  onAskOff: () => void;
}) {
  const moves = movesFor(agent.status);
  const readyForTests = onTrial && agent.published && agent.status === "paused";
  const next: LifecycleMove | null = readyForTests
    ? null
    : moves.includes("deactivate")
      ? "deactivate"
      : onTrial && moves.includes("activate")
        ? "prepare"
        : moves.includes("activate")
          ? "activate"
          : null;
  const on = readyForTests || next === "deactivate";
  const busy =
    move.isPending &&
    (move.variables === "activate" || move.variables === "deactivate" || move.variables === "prepare");
  return (
    <span className="mr-auto flex items-center gap-1 sm:mr-0">
      <ToggleSwitch
        className="touch:min-h-11 flex items-center sm:px-1"
        label={<span className="whitespace-nowrap">Taking calls</span>}
        checked={on}
        disabled={!canWrite || next === null}
        held={move.isPending}
        status={busy ? "pending" : "idle"}
        onChange={() => {
          if (next === "deactivate") onAskOff();
          else if (next !== null) move.mutate(next);
        }}
      />
      {next && (
        <InfoTip label={MOVE_COPY[next].label} align="end">
          <p>{MOVE_COPY[next].hint}</p>
        </InfoTip>
      )}
    </span>
  );
}

/** The button that was pressed is gone, so what stands in its place takes the focus it dropped. */
function takeLostFocus(node: HTMLElement | null) {
  if (node && document.activeElement === document.body) node.focus({ preventScroll: true });
}

/** Shown only while a staged version waits to go live. */
function PutLiveButton({
  agent,
  canWrite,
  reason,
  voiceLine,
  changes,
  changesUnread,
  asking,
  setAsking,
}: {
  agent: Agent;
  canWrite: boolean;
  reason: string | null;
  voiceLine: string | null;
  /** What is waiting, as the server words it; its script is the part this puts live. Undefined
   *  until the read arrives. */
  changes: readonly PendingChange[] | undefined;
  /** The notice for that read when it failed. */
  changesUnread: ReactNode;
} & PuttingLive) {
  const session = useClientSession();
  const script = useScript(session, agent.id);
  const putLive = usePutLive(session, agent.id);
  const [done, setDone] = useState<string | null>(null);
  const agentOn = agent.published && agent.status === "live";
  const waiting = changes !== undefined && changes.some((change) => change.field === SCRIPT_FIELD);
  if (!script.data) {
    // The notice on the first tab says a change is waiting, so a failed read here is said too.
    if (!script.error || !waiting) return null;
    return (
      <ProblemNotice
        what="The change waiting to go live did not load."
        error={script.error}
        onRetry={() => void script.refetch()}
      />
    );
  }
  const out = script.data;
  // Either read is enough to offer it: the notice on the first tab reads the other one, and the
  // server checks the version again before anything goes live.
  if (!out.has_pending && (done || !waiting)) {
    return done ? (
      <span
        ref={takeLostFocus}
        role="status"
        tabIndex={-1}
        className="flex items-center gap-1.5 text-meta text-ink-muted focus:outline-none max-sm:w-full"
      >
        <Check aria-hidden className="h-4 w-4 shrink-0 text-brand-strong" />
        {done}
      </span>
    ) : null;
  }
  return (
    <>
      <ActionButton
        disabled={!canWrite}
        title={reason ?? undefined}
        onClick={() => setAsking(true)}
        className="whitespace-nowrap max-sm:w-full"
      >
        Put it live
      </ActionButton>
      {asking && (
        <PutLiveDialog
          agentOn={agentOn}
          voiceLine={voiceLine}
          changes={changes}
          changesUnread={changesUnread}
          promo={<PromoWarning session={session} agentId={agent.id} agentName={agent.name} />}
          pending={putLive.pending}
          status={putLive.status}
          error={putLive.error}
          onCancel={() => {
            setAsking(false);
            putLive.reset();
          }}
          onConfirm={() =>
            putLive.run(out, (r) => {
              setAsking(false);
              setDone(
                r.live
                  ? "Live from the next call"
                  : agentOn
                    ? "Saved. We are still putting it live"
                    : "Saved. Callers hear it once it is on",
              );
            })
          }
        />
      )}
    </>
  );
}

/**
 * One agent's charge this month, as the header line reads it, or null when there is no
 * figure to show: an agent with no row in `by_agent` made no charged call this month.
 */
function agentMonthLine(spend: Spend, agentId: string): string | null {
  const row = spend.by_agent.find((entry) => entry.agent_id === agentId);
  return row ? `${formatINR(row.charged_inr)} this month` : null;
}
