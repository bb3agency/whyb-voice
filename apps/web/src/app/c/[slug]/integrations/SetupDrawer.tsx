"use client";

/**
 * ONE SHARED SET-UP: its settings, which agents may use it, and the rare things (keep one of two
 * that are the same, delete). Change swaps the rows for the form, so the drawer never shows both.
 */

import Link from "next/link";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION, TEXT_DANGER_LOOK } from "@/components/console/section";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { NoticeBox, ProblemNotice, RestrictionNote, Skeleton, ToggleSwitch } from "@/components/ui";
import {
  useCredentials,
  useDeleteSetup,
  useMergeSetups,
  useSaveSetups,
  useSetEveryAgent,
  useUseSetup,
  type ActionSetup,
} from "@/lib/api/actions";
import { useAgents } from "@/lib/api/agents";
import type { Session } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { AfterCallMove } from "../agents/actions/AfterCallMove";
import { IntegrationForm, hasForm } from "../agents/actions/IntegrationForm";
import { everyone, integrationLine, integrationSummary, integrationTitle } from "../agents/actions/rows";
import { namesOf, savedNote } from "../agents/actions/sharing";
import { useSwitchOnWithheld } from "../agents/actions/viewAsWithheld";

export function SetupDrawer({
  parts,
  startChanging,
  takenNames,
  session,
  canWrite,
  onClose,
}: {
  parts: readonly ActionSetup[];
  startChanging: boolean;
  takenNames: readonly string[];
  session: Session;
  canWrite: boolean;
  onClose: () => void;
}) {
  const eg = useVerticalExamples();
  const accounts = useCredentials(session).data;
  const save = useSaveSetups(session);
  useActionFeedback(save, { errorDisplay: "inline" });
  const [changing, setChanging] = useState(startChanging);
  const [note, setNote] = useState<string | null>(null);
  const first = parts[0]!;
  const { kind } = first;
  const editable = canWrite && hasForm(kind);
  const users = everyone(parts.map((p) => p.used_by));

  return (
    <Drawer
      open
      onClose={onClose}
      title={integrationTitle(parts, eg)}
      description={integrationLine(parts, eg)}
      width="lg"
      initialFocus="container"
    >
      {changing && hasForm(kind) ? (
        <IntegrationForm
          kind={kind}
          parts={parts}
          session={session}
          route="/c/{slug}/integrations"
          takenNames={takenNames}
          fields={null}
          saveLabel={users.length > 0 ? `Save for ${namesOf(users)}` : "Save"}
          onSave={async (halves) => setNote(savedNote(await save.mutateAsync(halves)))}
          onDone={() => setChanging(false)}
        />
      ) : (
        <div className="space-y-8">
          {first.trigger === "after_call" ? <AfterCallMove setup={first} session={session} /> : null}
          {note ? (
            <NoticeBox tone="info" title="Saved">
              {note}
            </NoticeBox>
          ) : null}
          <SettingRows className="border-y border-line">
            <SettingRow
              label="Set up"
              hint="A campaign or line that changed something keeps its own."
              value={integrationSummary(parts, accounts) || "Nothing yet"}
              action={
                editable ? (
                  <button type="button" className={TEXT_ACTION} onClick={() => setChanging(true)}>
                    Change
                  </button>
                ) : undefined
              }
            />
          </SettingRows>
          <WhoMayUseIt parts={parts} session={session} canWrite={canWrite} />
          <Tidy parts={parts} session={session} canWrite={canWrite} inUse={users.length > 0} onGone={onClose} />
        </div>
      )}
    </Drawer>
  );
}

function WhoMayUseIt({
  parts,
  session,
  canWrite,
}: {
  parts: readonly ActionSetup[];
  session: Session;
  canWrite: boolean;
}) {
  const { href } = useClientRealm();
  const agents = useAgents(session);
  const use = useUseSetup(session);
  const useFeedback = useActionFeedback(use, { errorDisplay: "inline" });
  const everyAgent = useSetEveryAgent(session);
  useActionFeedback(everyAgent, { errorDisplay: "inline" });
  const onWithheld = useSwitchOnWithheld(session);
  // On for an agent only when every half is.
  const has = (id: string) => parts.every((p) => p.used_by.some((a) => a.id === id));
  const all = parts.every((p) => p.every_agent);
  const setupIds = parts.map((p) => p.id);
  const outcome = everyAgent.data;

  return (
    <section className="space-y-3">
      <h3 className="text-body font-semibold text-ink">Agents that may use it</h3>
      {parts.every((p) => p.may_be_every_agent) || all ? (
        <ToggleSwitch
          label="Every agent, new ones too"
          checked={all}
          disabled={!canWrite || everyAgent.isPending || (!all && onWithheld !== null)}
          onChange={(enabled) => everyAgent.mutate({ setupIds, enabled })}
        />
      ) : null}
      {everyAgent.error ? <ProblemNotice error={everyAgent.error} /> : null}
      {outcome && (outcome.has_own.length > 0 || outcome.left.length > 0) ? (
        <NoticeBox tone="info" title="Not on for every agent">
          {outcome.has_own.length > 0 ? <p>{`${namesOf(outcome.has_own)} already does this with another one.`}</p> : null}
          {outcome.left.length > 0 ? <p>{`${namesOf(outcome.left)} could not take it. Open the agent to see why.`}</p> : null}
        </NoticeBox>
      ) : null}
      {agents.isPending ? (
        <Skeleton rows={2} label="Loading your agents…" />
      ) : !agents.data ? (
        <ProblemNotice error={agents.error} onRetry={() => void agents.refetch()} />
      ) : agents.data.length === 0 ? (
        <p className="text-body text-ink-muted">You have no agents yet.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {agents.data.map((agent) => (
            <li key={agent.id} className="flex min-h-13 items-center justify-between gap-4 py-2">
              <span className="min-w-0 text-body text-ink [overflow-wrap:anywhere]">{agent.name}</span>
              {has(agent.id) ? (
                <span className="flex shrink-0 items-center gap-x-4">
                  <span className="text-meta text-ink-muted">On</span>
                  <Link
                    className={TEXT_ACTION}
                    aria-label={`Open ${agent.name}`}
                    href={href(`/c/${session.orgSlug}/agents/${agent.id}?section=actions`)}
                  >
                    Open
                  </Link>
                </span>
              ) : (
                <ActionButton
                  variant="secondary-sm"
                  aria-label={`Let ${agent.name} use it`}
                  status={use.variables?.agentId === agent.id ? useFeedback.status : "idle"}
                  successLabel="On"
                  disabled={!canWrite || onWithheld !== null || (use.isPending && use.variables?.agentId !== agent.id)}
                  onClick={() => use.mutate({ agentId: agent.id, setupIds })}
                >
                  Switch on
                </ActionButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {use.error ? <ProblemNotice error={use.error} /> : null}
      <RestrictionNote reason={onWithheld} />
      <p className="text-meta text-ink-muted">
        For campaigns and lines you have, switch it on there.
      </p>
    </section>
  );
}

/** Two that are exactly the same, and one nobody uses. */
function Tidy({
  parts,
  session,
  canWrite,
  inUse,
  onGone,
}: {
  parts: readonly ActionSetup[];
  session: Session;
  canWrite: boolean;
  inUse: boolean;
  onGone: () => void;
}) {
  const merge = useMergeSetups(session);
  const mergeFeedback = useActionFeedback(merge, { errorDisplay: "inline" });
  const remove = useDeleteSetup(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const [sure, setSure] = useState(false);
  const twins = parts.flatMap((p) => p.twins.map((t) => ({ setupId: t.id, into: p.id })));

  return (
    <>
      {twins.length > 0 && canWrite ? (
        <NoticeBox
          tone="info"
          title="You have set this up more than once"
          action={
            <ActionButton
              variant="secondary-sm"
              status={mergeFeedback.status}
              successLabel="Done"
              onClick={() => merge.mutate(twins)}
            >
              Keep one
            </ActionButton>
          }
        >
          Same settings. Every agent carries on with this one.
          {merge.error ? <ProblemNotice error={merge.error} /> : null}
        </NoticeBox>
      ) : null}
      {canWrite && !inUse ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4">
          {sure ? <p className="text-body text-ink">Delete it? This cannot be undone.</p> : null}
          <ActionButton
            variant="text"
            className={TEXT_DANGER_LOOK}
            status={removeFeedback.status}
            pendingLabel="Deleting…"
            successLabel="Deleted"
            onClick={() => (sure ? remove.mutate(parts.map((p) => p.id), { onSuccess: onGone }) : setSure(true))}
          >
            {sure ? "Yes, delete it" : "Delete"}
          </ActionButton>
          {sure ? (
            <button type="button" className={TEXT_ACTION} onClick={() => setSure(false)}>
              Keep it
            </button>
          ) : null}
        </div>
      ) : null}
      {remove.error ? <ProblemNotice error={remove.error} /> : null}
    </>
  );
}
