"use client";

/**
 * ONE SHARED SET-UP: its settings, which agents may use it, and the rare things (keep one of two
 * that are the same, delete). Change swaps the rows for the form, so the drawer never shows both.
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION, TEXT_ACTION_DANGER } from "@/components/console/section";
import { SavedTick } from "@/components/console/savedTick";
import { SettingRow, SettingRows } from "@/components/console/settingRow";
import { NoticeBox, ProblemNotice, RestrictionNote, Skeleton, ToggleSwitch } from "@/components/ui";
import {
  useAgentActions,
  useAllowIntegration,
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
import { FootedDrawer } from "@/components/formFoot";

export function SetupDrawer({
  parts,
  startChanging,
  takenNames,
  session,
  canWrite,
  justMade = false,
  onClose,
}: {
  parts: readonly ActionSetup[];
  startChanging: boolean;
  /** It was set up a moment ago, so no agent has it yet. */
  justMade?: boolean;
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
  const [savedAt, setSavedAt] = useState(0);
  const first = parts[0]!;
  const { kind } = first;
  const editable = canWrite && hasForm(kind);
  const users = everyone(parts.map((p) => p.used_by));
  const movable = useLinger(first.trigger === "after_call");

  return (
    <FootedDrawer
      open
      onClose={onClose}
      title={integrationTitle(parts, eg)}
      description={integrationLine(parts, eg)}
      width="md"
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
          onSave={async (halves) => {
            setNote(savedNote(await save.mutateAsync(halves)));
            setSavedAt(Date.now());
          }}
          onDone={() => setChanging(false)}
        />
      ) : (
        <div className="space-y-8">
          {movable ? <AfterCallMove setup={first} session={session} /> : null}
          {note ? (
            <NoticeBox tone="info" title="Saved">
              {note}
            </NoticeBox>
          ) : null}
          {/* The drawer's own head already draws a line above the first thing in it. */}
          <SettingRows className={`border-b border-line ${note || movable ? "border-t" : "-mt-3"}`}>
            <SettingRow
              label="Settings"
              hint="A campaign or line that changed something keeps its own."
              value={integrationSummary(parts, accounts) || "Nothing yet"}
              action={
                editable ? (
                  <span className="flex items-center gap-3">
                    {note ? null : <SavedTick at={savedAt} />}
                    <button type="button" className={TEXT_ACTION} onClick={() => setChanging(true)}>
                      Change
                    </button>
                  </span>
                ) : undefined
              }
            />
          </SettingRows>
          {justMade && users.length === 0 ? (
            <NoticeBox tone="ok" title="Saved. Now choose who may use it." role="status" />
          ) : null}
          <WhoMayUseIt parts={parts} session={session} canWrite={canWrite} />
          <Tidy parts={parts} session={session} canWrite={canWrite} users={users} onGone={onClose} />
        </div>
      )}
    </FootedDrawer>
  );
}

/** True for two seconds after its reason has gone, so the button that did the work is seen to say so. */
function useLinger(here: boolean): boolean {
  const [held, setHeld] = useState(here);
  useEffect(() => {
    if (here) {
      setHeld(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setHeld(false), 2_000);
    return () => window.clearTimeout(timer);
  }, [here]);
  return here || held;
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
  const title = integrationTitle(parts, useVerticalExamples());
  const agents = useAgents(session);
  const everyAgent = useSetEveryAgent(session);
  const everyFeedback = useActionFeedback(everyAgent, { errorDisplay: "inline" });
  const onWithheld = useSwitchOnWithheld(session);
  // On for an agent only when every half is.
  const has = (id: string) => parts.every((p) => p.used_by.some((a) => a.id === id));
  const all = parts.every((p) => p.every_agent);
  const setupIds = parts.map((p) => p.id);
  // What could not take it is true only until the owner switches every agent off again.
  const outcome = everyAgent.variables?.enabled ? everyAgent.data : undefined;

  return (
    <section className="space-y-3">
      <h3 className="text-body font-semibold text-ink">Agents that may use it</h3>
      {parts.every((p) => p.may_be_every_agent) || all ? (
        <ToggleSwitch
          label="Every agent, new ones too"
          hint={!all && agents.data && agents.data.length > 0 && agents.data.every((a) => has(a.id)) ? "On for all of them now, but not for new ones." : undefined}
          checked={everyAgent.isPending ? everyAgent.variables.enabled : all}
          status={everyFeedback.status}
          disabled={!canWrite || (!all && onWithheld !== null)}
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
        <ProblemNotice what="Your agents did not load." error={agents.error} onRetry={() => void agents.refetch()} />
      ) : agents.data.length === 0 ? (
        <p className="text-body text-ink-muted">You have no agents yet.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {agents.data.map((agent) => (
            <AgentSwitch
              key={agent.id}
              agent={agent}
              title={title}
              parts={parts}
              session={session}
              canWrite={canWrite}
              onWithheld={onWithheld !== null}
            />
          ))}
        </ul>
      )}
      <RestrictionNote reason={onWithheld} />
      <p className="text-meta text-ink-muted">
        Then switch it on in{" "}
        <Link className="underline underline-offset-2" href={href(`/c/${session.orgSlug}/campaigns`)}>
          each campaign
        </Link>{" "}
        and{" "}
        <Link className="underline underline-offset-2" href={href(`/c/${session.orgSlug}/inbound`)}>
          each line
        </Link>{" "}
        you already have. New ones start with it.
      </p>
    </section>
  );
}

/** One agent and its switch, the same one for on and off. Off asks first: it stops at once wherever
 *  a campaign or line has it on. */
function AgentSwitch({
  agent,
  title,
  parts,
  session,
  canWrite,
  onWithheld,
}: {
  agent: { id: string; name: string };
  title: string;
  parts: readonly ActionSetup[];
  session: Session;
  canWrite: boolean;
  onWithheld: boolean;
}) {
  const { href } = useClientRealm();
  const use = useUseSetup(session);
  const feedback = useActionFeedback(use, { errorDisplay: "inline" });
  const [stopping, setStopping] = useState(false);
  // On for an agent only when every half is.
  const on = parts.every((p) => p.used_by.some((a) => a.id === agent.id));

  return (
    <li className="space-y-2 py-3">
      <div className="flex items-center justify-between gap-4">
        <ToggleSwitch
          className="min-w-0"
          label={<span className="[overflow-wrap:anywhere]">{agent.name}</span>}
          checked={on || use.isPending}
          status={feedback.status}
          disabled={!canWrite || (!on && onWithheld)}
          onChange={(next) => {
            if (next) use.mutate({ agentId: agent.id, setupIds: parts.map((p) => p.id) });
            else setStopping(true);
          }}
        />
        {on ? (
          <Link
            className={TEXT_ACTION}
            aria-label={`Open ${agent.name}`}
            href={href(`/c/${session.orgSlug}/agents/${agent.id}?section=actions`)}
          >
            Open
          </Link>
        ) : null}
      </div>
      {use.error ? <ProblemNotice error={use.error} /> : null}
      {stopping ? (
        <StopForAgent agent={agent} title={title} parts={parts} session={session} onClose={() => setStopping(false)} />
      ) : null}
    </li>
  );
}

function StopForAgent({
  agent,
  title,
  parts,
  session,
  onClose,
}: {
  agent: { id: string; name: string };
  title: string;
  parts: readonly ActionSetup[];
  session: Session;
  onClose: () => void;
}) {
  const held = useAgentActions(session, agent.id);
  const allow = useAllowIntegration(session, agent.id);
  const feedback = useActionFeedback(allow, { errorDisplay: "inline" });
  const setupIds = parts.map((p) => p.id);
  const tools = held.data?.tools.filter((t) => t.setup_id !== null && setupIds.includes(t.setup_id)) ?? [];
  const jobs = [...new Map(tools.flatMap((t) => t.used_in).map((job) => [job.id, job])).values()];

  return (
    <ConfirmDialog
      title={`Switch off ${title} for ${agent.name}?`}
      confirmLabel="Switch it off"
      pendingLabel="Switching off…"
      successLabel="Off"
      cancelLabel="Keep it on"
      status={feedback.status}
      error={allow.error}
      confirmDisabled={tools.length === 0}
      onCancel={onClose}
      onConfirm={() =>
        allow.mutate(
          { key: agent.id, halves: tools.map((t) => ({ toolId: t.id, setupId: t.setup_id })), allowed: false },
          { onSuccess: onClose },
        )
      }
    >
      {held.isPending ? (
        <Skeleton rows={2} label="Checking where it is used…" />
      ) : !held.data ? (
        <ProblemNotice what="Where it is used did not load." error={held.error} onRetry={() => void held.refetch()} />
      ) : jobs.length > 0 ? (
        <>
          <p>It stops at once in:</p>
          <ul className="list-disc pl-5">
            {jobs.map((job) => (
              <li key={job.id} className="[overflow-wrap:anywhere]">
                {job.name} ({job.kind === "campaign" ? "campaign" : "inbound line"})
              </li>
            ))}
          </ul>
          <p>Their settings are kept if you switch it on again.</p>
        </>
      ) : (
        <p>No campaign or line uses it now.</p>
      )}
    </ConfirmDialog>
  );
}

/** Two that are exactly the same, and one nobody uses. */
function Tidy({
  parts,
  session,
  canWrite,
  users,
  onGone,
}: {
  parts: readonly ActionSetup[];
  session: Session;
  canWrite: boolean;
  /** The agents that have it: it goes only once none does. */
  users: ReturnType<typeof everyone>;
  onGone: () => void;
}) {
  const merge = useMergeSetups(session);
  const mergeFeedback = useActionFeedback(merge, { errorDisplay: "inline" });
  const remove = useDeleteSetup(session);
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const [sure, setSure] = useState(false);
  const twins = parts.flatMap((p) => p.twins.map((t) => ({ setupId: t.id, into: p.id })));

  const shown = useLinger(twins.length > 0);
  const count = useRef(twins.length);
  if (twins.length > 0) count.current = twins.length;

  return (
    <>
      {shown && canWrite ? (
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
              Keep this one, remove {count.current === 1 ? "the other" : `${count.current} others`}
            </ActionButton>
          }
        >
          Same settings. Every agent carries on with this one.
          {merge.error ? <ProblemNotice error={merge.error} /> : null}
        </NoticeBox>
      ) : null}
      {canWrite ? (
        <div className="border-t border-line pt-3">
          {users.length > 0 ? (
            <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
              To delete it, first switch it off for {namesOf(users)}.
            </p>
          ) : (
            <button type="button" className={TEXT_ACTION_DANGER} onClick={() => setSure(true)}>
              Delete
            </button>
          )}
        </div>
      ) : null}
      {sure ? (
        <ConfirmDialog
          title="Delete this integration?"
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          successLabel="Deleted"
          cancelLabel="Keep it"
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => {
            remove.reset();
            setSure(false);
          }}
          onConfirm={() => remove.mutate(parts.map((p) => p.id), { onSuccess: onGone })}
        >
          <p>No agent uses it. This cannot be undone.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
