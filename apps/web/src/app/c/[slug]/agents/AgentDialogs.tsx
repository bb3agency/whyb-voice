"use client";

/**
 * The questions asked before an agent stops: one dialog for switching off and one for
 * deleting, used by the list, the agent's own header and its Settings, so one act is never
 * asked two ways.
 */

import { ConfirmDialog } from "@/components/confirmDialog";
import type { FeedbackStatus } from "@/components/arc/feedback";
import { RestrictionNote } from "@/components/ui";
import type { Agent, useAgentLifecycle } from "@/lib/api/agents";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { agentGroup } from "@/lib/agentState";

import { MOVE_COPY } from "./AgentLifecycle";

type DialogProps = {
  agent: Agent;
  move: ReturnType<typeof useAgentLifecycle>;
  status: FeedbackStatus;
  onClose: () => void;
};

export function SwitchOffDialog({
  agent,
  move,
  status,
  onClose,
  first = false,
}: DialogProps & {
  /** Asked for on the way to deleting it, which the server refuses while it is working. The
   *  dialog then stays: once the agent reads back as off, it becomes the delete question. */
  first?: boolean;
}) {
  const session = useClientSession();
  const write = useWriteAccess(session, "org:manage", "change whether this agent is working");
  return (
    <ConfirmDialog
      title={first ? `${agent.name} is taking calls` : `Switch off ${agent.name}?`}
      confirmLabel="Switch it off"
      pendingLabel="Switching off…"
      cancelLabel="Keep it on"
      status={move.variables === "deactivate" ? status : "idle"}
      successLabel="Switched off"
      confirmDisabled={!write.allowed}
      error={move.error}
      onCancel={onClose}
      onConfirm={() => {
        if (write.allowed) move.mutate("deactivate", first ? undefined : { onSuccess: onClose });
      }}
    >
      {first && <p className="font-semibold text-ink">Switch it off first, then delete it.</p>}
      <p>{MOVE_COPY.deactivate.hint}</p>
      <RestrictionNote reason={write.reason} />
    </ConfirmDialog>
  );
}

/** Delete, with its consequences. A working agent is asked about switching off instead. */
export function DeleteAgentDialog({ agent, move, status, onClose }: DialogProps) {
  const session = useClientSession();
  const write = useWriteAccess(session, "org:manage", "delete an agent");
  if (agentGroup(agent) === "active") {
    return <SwitchOffDialog agent={agent} move={move} status={status} onClose={onClose} first />;
  }
  return (
    <ConfirmDialog
      title={`Delete ${agent.name}?`}
      confirmLabel={`Delete ${agent.name}`}
      pendingLabel="Deleting…"
      cancelLabel="Keep it"
      status={move.variables === "archive" ? status : "idle"}
      successLabel="Deleted"
      confirmDisabled={!write.allowed}
      error={move.error}
      onCancel={onClose}
      onConfirm={() => {
        if (write.allowed) move.mutate("archive", { onSuccess: onClose });
      }}
    >
      <ul className="list-disc space-y-1 pl-5">
        {MOVE_COPY.archive.confirm?.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <RestrictionNote reason={write.reason} />
    </ConfirmDialog>
  );
}
