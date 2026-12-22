"use client";

/**
 * WHICH INTEGRATIONS THIS AGENT MAY USE (D-1178): everything the business has set up, one
 * switch each, and nothing else to decide here. Accounts and settings are the business's, on
 * Integrations; what one campaign or line does differently is on that campaign's or line's own
 * page. An integration switched off for the agent works nowhere, so turning one off names the
 * campaigns and lines that lose it first.
 *
 * Booking is one row, though two calendar set-ups sit behind it (`rows.asIntegrations`).
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { NoticeBox, ProblemNotice, RestrictionNote, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { useAgentActions, useAllowIntegration, useCredentials, useUseShared, type ActionTool } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { INTEGRATIONS_ON_CALLS, SEND_RESULTS } from "../../integrations/anchors";
import { AccountFixes } from "./AccountFixes";
import { ActionRow } from "./ActionRow";
import { AgentIntegrationDrawer } from "./AgentIntegrationDrawer";
import { JOB_ICONS } from "./icons";
import { PublicLookups } from "./PublicLookups";
import { namesOf } from "./sharing";
import {
  agentIntegrations,
  everyone,
  integrationLogo,
  integrationProblem,
  integrationSummary,
  integrationTitle,
  jobOf,
  type AgentIntegration,
} from "./rows";
import { useSwitchOnWithheld } from "./viewAsWithheld";

const STEP_LINK = "underline underline-offset-2 hover:text-ink";

const IN_TEXT_LINK = "font-emphasis text-brand-strong underline underline-offset-2";

const UNREAD = "What this agent may use did not load.";

/** The campaigns and lines it is switched on in, on any half. */
function usedIn(row: AgentIntegration): ActionTool["used_in"] {
  return everyone(row.tools.map((t) => t.used_in));
}

export function Actions({
  agentId,
  agentName = "this agent",
  session,
}: {
  agentId: string;
  agentName?: string;
  session: Session;
}) {
  const actions = useAgentActions(session, agentId);
  const creds = useCredentials(session);
  const allow = useAllowIntegration(session, agentId);
  const allowFeedback = useActionFeedback(allow, { errorDisplay: "inline" });
  const dropOwn = useUseShared(session, agentId);
  const dropFeedback = useActionFeedback(dropOwn, {
    errorDisplay: "inline",
    successToast: "It uses the shared settings now",
  });
  const eg = useVerticalExamples();
  const router = useRouter();
  const { href } = useClientRealm();
  const write = useWriteAccess(session, "org:manage", "change what this agent can do mid-call");
  // A view-as operator may switch one off, never on.
  const onWithheld = useSwitchOnWithheld(session);
  const [stopping, setStopping] = useState<string | null>(null);
  /** The row whose own settings are about to be dropped. */
  const [dropping, setDropping] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  /** The row last switched here, so its answer is said in it. */
  const [pressed, setPressed] = useState<{ key: string; on: boolean } | null>(null);

  const data = actions.data;
  const rows = data ? agentIntegrations(data.tools, data.ready) : [];
  const isOn = (row: AgentIntegration) =>
    data?.api_actions_enabled === true && row.untaken.length === 0 && row.tools.every((t) => t.enabled);

  // THIS SECTION, DECLARED TO THE ASSISTANT, before the loading branches because a hook cannot
  // be conditional. Facts only: a switch is not something to flip by "filling" it.
  useCopilotSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Agent: which integrations it may use",
    realm: "client",
    fields: [],
    facts: [
      { key: "agent_id", label: "Agent id", value: agentId },
      {
        key: "state",
        label: "What is on screen",
        value: data
          ? "the agent's integrations have loaded"
          : actions.error
            ? "the integrations failed to load"
            : "still loading",
      },
      ...(data
        ? [
            {
              key: "allowed",
              label: "Integrations this agent may use",
              value:
                rows
                  .filter(isOn)
                  .map((r) => {
                    const wrong = integrationProblem(r.tools, creds.data);
                    return `${integrationTitle(r.parts, eg)}${wrong ? ` (${wrong})` : ""}`;
                  })
                  .join("; ") || "none",
            },
            {
              key: "not_allowed",
              label: "Set up for the business, switched off for this agent",
              value:
                rows
                  .filter((r) => !isOn(r))
                  .map((r) => integrationTitle(r.parts, eg))
                  .join("; ") || "none",
            },
          ]
        : []),
    ],
    apply: noFill,
  });

  if (!data) {
    return (
      <Panel>
        {actions.error ? (
          <ProblemNotice what={UNREAD} error={actions.error} onRetry={() => void actions.refetch()} />
        ) : (
          <Skeleton rows={4} label="Loading integrations…" />
        )}
      </Panel>
    );
  }

  const integrationsPage = href(`/c/${session.orgSlug}/integrations#${INTEGRATIONS_ON_CALLS}`);
  const onCount = data.api_actions_enabled
    ? data.tools.filter((t) => t.enabled && t.trigger === "during_call").length
    : 0;
  const halves = (row: AgentIntegration) => [
    ...row.tools.map((t) => ({ toolId: t.id, setupId: t.setup_id })),
    ...row.untaken.map((s) => ({ toolId: null, setupId: s.id })),
  ];
  const flip = (row: AgentIntegration, next: boolean) => {
    allow.reset();
    setPressed(null);
    if (!next && usedIn(row).length > 0) {
      setStopping(row.key);
      return;
    }
    setPressed({ key: row.key, on: next });
    allow.mutate({ key: row.key, halves: halves(row), allowed: next });
  };
  const stoppingRow = rows.find((r) => r.key === stopping);
  const droppingRow = rows.find((r) => r.key === dropping);
  const openedRow = rows.find((r) => r.key === opened);

  return (
    <PageStack>
      {actions.error ? <ProblemNotice what={UNREAD} error={actions.error} onRetry={() => void actions.refetch()} /> : null}
      {write.reason || onWithheld ? (
        <div className="space-y-3">
          <RestrictionNote reason={write.reason} />
          <RestrictionNote reason={onWithheld} />
        </div>
      ) : null}
      {onCount > data.warn_above ? (
        <NoticeBox tone="warn" title={`${agentName} can use ${onCount} integrations`}>
          It can pick the wrong one. Switch off what it rarely needs.
        </NoticeBox>
      ) : null}

      <PageColumns
        side={
          <Section panel headingLevel={3} title="After the call">
            <div className="flex flex-wrap gap-3">
              <Link className={SECONDARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/integrations#${SEND_RESULTS}`)}>
                Send results to a sheet or CRM
              </Link>
              <Link className={SECONDARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/follow-ups`)}>
                Follow up after a call
              </Link>
            </div>
          </Section>
        }
      >
        <Section
          panel
          headingLevel={3}
          title={`What ${agentName} may use on calls`}
          info={
            <p>
              New campaigns and lines start with these. To save somewhere else for one campaign or line, open that
              campaign or line and customise it there.
            </p>
          }
          action={
            rows.length > 0 ? (
              <Link className={TEXT_ACTION} href={integrationsPage}>
                Add or change
              </Link>
            ) : undefined
          }
        >
          {/* The same three steps the Integrations page lists. */}
          <ol aria-label="How to use one" className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-meta text-ink-muted">
            <li>
              1. Set it up once, on{" "}
              <Link href={integrationsPage} className={STEP_LINK}>
                Integrations
              </Link>
              .
            </li>
            <li>2. Allow it here.</li>
            <li>
              3. Switch it on in a{" "}
              <Link href={href(`/c/${session.orgSlug}/campaigns`)} className={STEP_LINK}>
                campaign
              </Link>{" "}
              or{" "}
              <Link href={href(`/c/${session.orgSlug}/inbound`)} className={STEP_LINK}>
                line
              </Link>
              .
            </li>
          </ol>
          {rows.length === 0 ? (
            <EmptyState
              illustration={<EmptySketch kind="deliveries" />}
              message="Nothing is set up yet."
              action={
                <Link className={SECONDARY_BUTTON_SM} href={integrationsPage}>
                  Set up an integration
                </Link>
              }
            />
          ) : (
            <AccountFixes session={session} accounts={creds.data}>
              {(fixFor) => (
                <ul className="-my-4 divide-y divide-line">
                  {rows.map((row) => {
                    const title = integrationTitle(row.parts, eg);
                    const on = isOn(row);
                    const jobs = usedIn(row);
                    const own = row.tools.filter((t) => t.own_settings.length > 0);
                    const broken = row.tools.find((t) => t.stopped) ?? row.parts[0];
                    return (
                      <ActionRow
                        key={row.key}
                        title={title}
                        summary={integrationSummary(row.parts, creds.data)}
                        logo={integrationLogo(row.parts)}
                        icon={JOB_ICONS[jobOf(row.parts[0]!).id]}
                        problem={integrationProblem(row.parts, creds.data)}
                        on={on}
                        note={
                          on || own.length > 0 ? (
                            <>
                              {on ? (
                                <span>{jobs.length > 0 ? `On in ${namesOf(jobs)}` : "Not on in any campaign or line yet"}</span>
                              ) : null}
                              {own.length > 0 ? <span>Has its own settings</span> : null}
                              {own.length > 0 ? (
                                // Words at the row's own size, so they start and wrap with the row.
                                <button
                                  type="button"
                                  className={`${TEXT_ACTION_SM} -mx-2`}
                                  disabled={!write.allowed}
                                  aria-label={`Use the shared settings for ${title}`}
                                  onClick={() => {
                                    dropOwn.reset();
                                    setDropping(row.key);
                                  }}
                                >
                                  Use the shared settings
                                </button>
                              ) : null}
                            </>
                          ) : null
                        }
                        toggle={{
                          on,
                          disabled:
                            !write.allowed ||
                            // One write serves every row: the others wait for the pressed one.
                            (allow.isPending && pressed?.key !== row.key) ||
                            (!on && onWithheld !== null) ||
                            (!on && integrationProblem(row.parts, undefined) === "Not finished"),
                          status: pressed?.key === row.key ? allowFeedback.status : "idle",
                          onChange: (next) => flip(row, next),
                        }}
                        fix={fixFor(broken, title, () => router.push(integrationsPage))}
                        open={{ label: "Details", onClick: () => setOpened(row.key) }}
                        answer={
                          pressed?.key !== row.key ? null : allow.error ? (
                            <ProblemNotice error={allow.error} />
                          ) : allow.isSuccess && pressed.on ? (
                            <NoticeBox tone="ok" title={`${title} is on for ${agentName}`}>
                              Now switch it on in your{" "}
                              <Link className={IN_TEXT_LINK} href={href(`/c/${session.orgSlug}/campaigns`)}>
                                campaigns
                              </Link>{" "}
                              and{" "}
                              <Link className={IN_TEXT_LINK} href={href(`/c/${session.orgSlug}/inbound`)}>
                                inbound lines
                              </Link>
                              .
                            </NoticeBox>
                          ) : null
                        }
                      />
                    );
                  })}
                </ul>
              )}
            </AccountFixes>
          )}
        </Section>
        <PublicLookups agentId={agentId} session={session} canChange={write.allowed} onWithheld={onWithheld} />
      </PageColumns>

      {openedRow ? (
        <AgentIntegrationDrawer
          row={openedRow}
          usedIn={usedIn(openedRow)}
          agentId={agentId}
          agentName={agentName}
          session={session}
          integrationsPage={integrationsPage}
          canTry={write.allowed}
          onClose={() => setOpened(null)}
        />
      ) : null}

      {droppingRow ? (
        <ConfirmDialog
          title={`Use the shared settings for ${integrationTitle(droppingRow.parts, eg)}?`}
          confirmLabel="Use shared settings"
          pendingLabel="Putting back…"
          cancelLabel="Keep its own"
          status={dropFeedback.status}
          error={dropOwn.error}
          onCancel={() => {
            dropOwn.reset();
            setDropping(null);
          }}
          onConfirm={() =>
            dropOwn.mutate(
              droppingRow.tools.filter((t) => t.own_settings.length > 0).map((t) => t.id),
              { onSuccess: () => setDropping(null) },
            )
          }
        >
          <p>{agentName}&apos;s own settings for it are thrown away.</p>
        </ConfirmDialog>
      ) : null}

      {stoppingRow ? (
        <ConfirmDialog
          title={`Switch off ${integrationTitle(stoppingRow.parts, eg)} for ${agentName}?`}
          confirmLabel="Switch it off"
          pendingLabel="Switching off…"
          successLabel="Off"
          cancelLabel="Keep it on"
          status={allowFeedback.status}
          error={allow.error}
          onCancel={() => {
            allow.reset();
            setStopping(null);
          }}
          onConfirm={() =>
            allow.mutate(
              { key: stoppingRow.key, halves: halves(stoppingRow), allowed: false },
              { onSuccess: () => setStopping(null) },
            )
          }
        >
          <p>It stops at once in:</p>
          <ul className="list-disc pl-5">
            {usedIn(stoppingRow).map((job) => (
              <li key={job.id} className="[overflow-wrap:anywhere]">
                {job.name} ({job.kind === "campaign" ? "campaign" : "inbound line"})
              </li>
            ))}
          </ul>
          <p>Their settings are kept if you switch it on again.</p>
        </ConfirmDialog>
      ) : null}
    </PageStack>
  );
}
