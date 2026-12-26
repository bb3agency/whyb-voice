"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { CheckCircle2, TriangleAlert } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, SentenceRow, ValueChip } from "@/components/callSentence";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { useEnterClass } from "@/components/live/arrivals";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import {
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatISTDate,
  type NoticeTone,
} from "@/components/ui";
import {
  FOUND_IN_SCRIPT,
  callsLine,
  clientStateLine,
  useAgentMistakes,
  useUndoMistakeFix,
  type AgentMistake,
  type MistakeState,
} from "@/lib/api/callMistakes";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { ShowAll } from "@/components/showAll";

import { MistakeAction } from "./MistakeAction";

const STATE_TONES: Record<MistakeState, NoticeTone> = {
  fixed: "ok",
  earlier: "neutral",
  script_fixing: "neutral",
  script_proposed: "warn",
  script_live: "ok",
  script_fixed: "ok",
  script_rolled_back: "warn",
  script_undone: "neutral",
  agent_testing: "neutral",
  agent_unseen: "neutral",
  agent_waiting: "neutral",
  agent_watching: "ok",
  agent_fixed: "ok",
  owner_question: "warn",
  needs_pip: "warn",
  with_team: "neutral",
};

/**
 * MISTAKES ON REAL CALLS (D-949, D-1156): what this agent got wrong on live calls, what the owner
 * can do first (the server's order), then what is being worked on, then what is settled. Every row
 * says who has it now; a row only asks the owner for what only they can give: an answer a caller
 * wanted, Pip turned on, a draft to review. What a good receptionist does instead sits behind a
 * tap, so the closed list is a label, a count and a state. At most `shown` rows, the rest behind
 * "Show all". On the agent's page it is one row (founder, 26 Dec 2026): how many, and at its end how
 * many of them need the owner.
 */
export function CallMistakes({ agentId }: { agentId: string }) {
  const { session } = useClientRealm();
  const mistakes = useAgentMistakes(session, agentId);
  const title = "Mistakes on real calls";
  const enter = useEnterClass(mistakes.data ? mistakes.data.items.map((m) => m.kind) : null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const listId = useId();

  if (!mistakes.data) {
    return (
      <SentenceRow icon={TriangleAlert} place="rose" plain>
        {mistakes.isLoading ? (
          <Skeleton rows={1} label="Loading the mistakes on real calls" />
        ) : (
          <ProblemNotice
            what="The mistakes on real calls did not load."
            error={mistakes.error ?? new Error("Nothing came back.")}
            onRetry={() => void mistakes.refetch()}
          />
        )}
      </SentenceRow>
    );
  }

  const { items, window_days, shown } = mistakes.data;
  const visible = all ? items : items.slice(0, Math.max(1, shown));
  // What only the owner can give comes before what went well: a shut row must not hide it.
  const theirs = items.filter((m) => STATE_TONES[m.state] === "warn").length;
  const settled = items.filter((m) => STATE_TONES[m.state] === "ok").length;
  const again = <ReadAgainFailed what="The mistakes on real calls did not load again." read={mistakes} />;
  if (items.length === 0) {
    return (
      <SentenceRow icon={CheckCircle2} place="green" plain>
        {again}
        No mistakes found on real calls in the last {window_days === 1 ? "day" : `${window_days} days`}
      </SentenceRow>
    );
  }
  return (
    <SentenceRow
      icon={TriangleAlert}
      place="rose"
      end={
        theirs > 0 ? (
          <StatusPill tone="warn">{`${theirs} ${theirs === 1 ? "needs" : "need"} you`}</StatusPill>
        ) : settled > 0 ? (
          <StatusPill tone="ok">{`${settled} fixed`}</StatusPill>
        ) : undefined
      }
    >
      {again}
      Got{" "}
      <ValueChip name={title} verb="Open" open={open} onPress={() => setOpen(!open)}>
        {items.length === 1 ? "1 thing" : `${items.length} things`}
      </ValueChip>{" "}
      wrong on real calls
      <OpenUnder open={open}>
        <ul id={listId} className="divide-y divide-line" aria-label={title}>
          {visible.map((mistake) => (
            <MistakeRow key={mistake.kind} agentId={agentId} mistake={mistake} windowDays={window_days} enterClass={enter(mistake.kind)} rowHeading="h4" />
          ))}
        </ul>
        <ShowAll count={items.length} shown={visible.length} all={all} onChange={setAll} listId={listId} />
      </OpenUnder>
    </SentenceRow>
  );
}

function MistakeRow({
  agentId,
  mistake,
  windowDays,
  enterClass,
  rowHeading: RowHeading,
}: {
  agentId: string;
  mistake: AgentMistake;
  windowDays: number;
  enterClass: string;
  rowHeading: "h4";
}) {
  const { session, href } = useClientRealm();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const undo = useUndoMistakeFix(session, agentId);
  const write = useWriteAccess(session, "org:manage", "undo a fix");
  // The failure is shown beside the row (ProblemNotice below), so it is not toasted too.
  const undoFeedback = useActionFeedback(undo, { errorDisplay: "inline" });

  return (
    <li className={`py-3 first:pt-0 last:pb-0 ${enterClass}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 grow basis-52">
          <RowHeading className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {mistake.label}
          </RowHeading>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted">
            <span className="tabular-nums">
              {mistake.found_in_script ? FOUND_IN_SCRIPT : callsLine(mistake.calls, windowDays)}
            </span>
            <StatusPill tone={STATE_TONES[mistake.state]} wrap>
              {clientStateLine(
                mistake.state,
                mistake.fixed_at ? formatISTDate(mistake.fixed_at) : null,
                mistake.clean_calls,
                mistake.fix_waiting,
              )}
            </StatusPill>
            <button
              type="button"
              className={`${TEXT_ACTION_SM} -mx-2`}
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={`${open ? "Hide what it should do" : "What it should do"}: ${mistake.label}`}
              onClick={() => setOpen((current) => !current)}
            >
              {open ? "Hide what it should do" : "What it should do"}
            </button>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <MistakeAction need={mistake.state} label={mistake.label} slug={session.orgSlug} />
          {mistake.state === "script_proposed" && mistake.fix_waiting && mistake.fix_holder ? (
            <Link
              href={href(
                mistake.fix_holder.kind === "inbound_line"
                  ? `/c/${session.orgSlug}/inbound/${mistake.fix_holder.id}`
                  : `/c/${session.orgSlug}/campaigns/${mistake.fix_holder.id}`,
              )}
              aria-label={`Review our fix on ${mistake.fix_holder.name}: ${mistake.label}`}
              className={SECONDARY_BUTTON_SM}
            >
              Review it
            </Link>
          ) : null}
          {/* Once undone and its tick shown, it is not offered again before the row is read anew. */}
          {mistake.can_undo && (!undo.isSuccess || undoFeedback.status === "success") ? (
            <ActionButton
              variant="secondary-sm"
              aria-label={`Undo our fix: ${mistake.label}`}
              status={undoFeedback.status}
              pendingLabel="Undoing…"
              successLabel="Undone"
              disabled={!write.allowed}
              title={write.reason ?? undefined}
              onClick={() => undoFeedback.run(mistake.kind)}
            >
              Undo our fix
            </ActionButton>
          ) : null}
          {mistake.last_call_id ? (
            <Link
              href={href(`/c/${session.orgSlug}/calls/${mistake.last_call_id}`)}
              aria-label={`Hear the last one: ${mistake.label}`}
              className={SECONDARY_BUTTON_SM}
            >
              Hear the last one
            </Link>
          ) : null}
        </div>
      </div>
      {undo.error ? (
        <div className="mt-2">
          <ProblemNotice error={undo.error} />
        </div>
      ) : null}
      <p id={panelId} hidden={!open} className="mt-1 text-meta text-ink">
        {mistake.instead}
      </p>
    </li>
  );
}
