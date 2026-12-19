"use client";

/**
 * Who else uses an action, on its own view: "Same for all" or "Only this agent", the way back
 * to the shared settings, the offer to keep one of two identical set-ups, and "every agent".
 *
 * What messages a customer or asks for money has no "every agent" switch. It says so instead,
 * because a missing control reads as one the page forgot.
 */

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { NoticeBox, ProblemNotice, RestrictionNote, ToggleSwitch } from "@/components/ui";
import { useJoinSetups, useSetEveryAgent, useUseShared, type ActionTool } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";

import { namesOf, sharedWith, shareLabel } from "./sharing";
import { useSwitchOnWithheld } from "./viewAsWithheld";

export function SharingRows({
  tools,
  agentId,
  session,
}: {
  /** One action, or booking's two. */
  tools: readonly ActionTool[];
  agentId: string;
  session: Session;
}) {
  const drop = useUseShared(session, agentId);
  const join = useJoinSetups(session, agentId);
  const every = useSetEveryAgent(session);
  const dropFeedback = useActionFeedback(drop, { errorDisplay: "inline" });
  const joinFeedback = useActionFeedback(join, { errorDisplay: "inline" });
  const everyFeedback = useActionFeedback(every, { errorDisplay: "inline" });
  const onWithheld = useSwitchOnWithheld(session);
  const [asking, setAsking] = useState(false);

  const others = sharedWith(tools);
  const label = shareLabel(tools);
  const everyAgent = tools.every((t) => t.every_agent);
  const offered = tools.every((t) => t.may_be_every_agent);
  const perAgent = tools.some((t) => t.kind === "whatsapp" || t.kind === "payment_link");
  const setupIds = tools.flatMap((t) => (t.setup_id ? [t.setup_id] : []));
  // Every half has a twin with the same agents, or joining would leave booking half shared.
  const pairs = tools.flatMap((t) => (t.twins[0] ? [{ toolId: t.id, setupId: t.twins[0].setup_id }] : []));
  const twinAgents = tools[0]?.twins[0]?.agents ?? [];
  const canJoin = pairs.length === tools.length && twinAgents.length > 0;

  return (
    <div className="space-y-3">
      <SettingRows className="border-y border-line">
        <SettingRow
          label="Who uses it"
          value={
            others.length > 0 ? (
              <span className="text-ink-muted">
                {label === "Only this agent" ? "This agent has its own settings" : `${namesOf(others)} too`}
              </span>
            ) : (
              <span className="text-ink-muted">{everyAgent ? "Every agent" : "Only this agent"}</span>
            )
          }
          action={
            label === "Only this agent" ? (
              <ActionButton
                variant="text"
                status={dropFeedback.status}
                successLabel="Done"
                onClick={() => drop.mutate(tools.filter((t) => t.own_settings.length > 0).map((t) => t.id))}
              >
                Use the shared one
              </ActionButton>
            ) : undefined
          }
        />
        {offered ? (
          <div className="py-3.5">
            <ToggleSwitch
              label="Every agent"
              hint="All your agents use it, and new ones start with it."
              checked={everyAgent}
              disabled={every.isPending || (!everyAgent && onWithheld !== null)}
              onChange={(next) => (next ? setAsking(true) : every.mutate({ setupIds, enabled: false }))}
            />
            {!everyAgent ? <RestrictionNote reason={onWithheld} /> : null}
          </div>
        ) : null}
      </SettingRows>
      {!offered && (perAgent || tools.some((t) => t.kind === "custom_api")) ? (
        <p className="text-meta text-ink-muted">
          {perAgent
            ? "It reaches your customers, so you switch it on for each agent."
            : "It can change things in your system, so you switch it on for each agent."}
        </p>
      ) : null}
      {every.data && (every.data.has_own.length > 0 || every.data.left.length > 0) ? (
        <NoticeBox tone="info" title="Not every agent took it">
          {every.data.has_own.length > 0 ? <p>{namesOf(every.data.has_own)} already does this another way.</p> : null}
          {every.data.left.length > 0 ? (
            <p>Not switched on for {namesOf(every.data.left)}. Open that agent to add it.</p>
          ) : null}
        </NoticeBox>
      ) : null}
      {canJoin ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-meta text-ink-muted">{namesOf(twinAgents)} has exactly the same one.</p>
          <ActionButton
            variant="text"
            status={joinFeedback.status}
            successLabel="Joined"
            onClick={() => join.mutate(pairs)}
          >
            Keep one for both
          </ActionButton>
        </div>
      ) : null}
      {drop.error ? <ProblemNotice error={drop.error} /> : null}
      {join.error ? <ProblemNotice error={join.error} /> : null}
      {every.error && !asking ? <ProblemNotice error={every.error} /> : null}

      {asking ? (
        <ConfirmDialog
          tone="primary"
          title="Use it on every agent?"
          confirmLabel="Use it on every agent"
          pendingLabel="Switching on…"
          successLabel="Switched on"
          status={everyFeedback.status}
          error={every.error}
          onCancel={() => setAsking(false)}
          onConfirm={() => every.mutate({ setupIds, enabled: true }, { onSuccess: () => setAsking(false) })}
        >
          <p>It is switched on for all your agents now. New agents start with it.</p>
          <p>Each agent keeps its own switch.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
