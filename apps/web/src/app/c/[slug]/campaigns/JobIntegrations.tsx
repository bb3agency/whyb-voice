"use client";

/**
 * A CAMPAIGN'S OR INBOUND LINE'S INTEGRATIONS (D-1178): which of its agent's integrations run on
 * its calls, and where its results go. Everything starts as the business set it up; "Customise"
 * changes it for this one alone, each changed row says what differs, and one press puts it back.
 */

import Link from "next/link";
import { useState } from "react";
import { FileSpreadsheet, Webhook } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { SheetLink } from "@/components/spreadsheetField";
import { Disclosure, ProblemNotice, RestrictionNote, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { useCredentials, type JobRef } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useActAccess, useWriteAccess } from "@/lib/api/hooks";
import { LEADSQUARED_KIND, SHEET_KIND, useEndpointOptions } from "@/lib/api/integrations";
import {
  useChangeJobAction,
  useJobActionShared,
  useJobIntegrations,
  useJobResult,
  useSwitchJobAction,
  type JobAction,
  type JobIntegrations as Page,
  type ResultDestination,
} from "@/lib/api/jobIntegrations";
import { useClientRealm } from "@/lib/api/session";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { AccountFixes } from "../agents/actions/AccountFixes";
import { ActionRow } from "../agents/actions/ActionRow";
import { IntegrationForm, hasForm } from "../agents/actions/IntegrationForm";
import { TryIt } from "../agents/actions/TryIt";
import { JOB_ICONS } from "../agents/actions/icons";
import {
  asIntegrations,
  changedWords,
  integrationLine,
  integrationLogo,
  integrationProblem,
  integrationSummary,
  integrationTitle,
  jobOf,
} from "../agents/actions/rows";
import { namesOf } from "../agents/actions/sharing";
import { useSwitchOnWithheld } from "../agents/actions/viewAsWithheld";
import { FoldSection } from "./FoldSection";
import { JobSheetDrawer } from "./JobSheetDrawer";

/** The fold's element id, for a link to land on. */
export const jobIntegrationsAnchor = (kind: JobRef["kind"]) => `${kind}-integrations`;

/** A row's halves with the id every write names them by. */
type Part = JobAction & { id: string };

export function JobIntegrations({ kind, jobId, jobName }: { kind: JobRef["kind"]; jobId: string; jobName: string }) {
  const { session } = useClientRealm();
  const job: JobRef = { kind, id: jobId };
  const page = useJobIntegrations(session, job);
  return (
    <FoldSection
      id={jobIntegrationsAnchor(kind)}
      title="Integrations"
      tone="generate"
      hint="What it uses on calls, and where its results go."
      info={`Changes here are for this ${kind === "campaign" ? "campaign" : "line"} alone.`}
    >
      {page.data ? (
        <div className="space-y-8">
          {page.error ? <ProblemNotice error={page.error} onRetry={() => void page.refetch()} /> : null}
          <DuringCalls page={page.data} job={job} jobName={jobName} session={session} />
          <AfterCalls page={page.data} job={job} jobName={jobName} session={session} />
        </div>
      ) : page.error ? (
        <ProblemNotice error={page.error} onRetry={() => void page.refetch()} />
      ) : (
        <Skeleton rows={4} label="Loading integrations" />
      )}
    </FoldSection>
  );
}

interface PartProps {
  page: Page;
  job: JobRef;
  jobName: string;
  session: Session;
}

function DuringCalls({ page, job, jobName, session }: PartProps) {
  const { href } = useClientRealm();
  const eg = useVerticalExamples();
  const accounts = useCredentials(session).data;
  const write = useWriteAccess(session, "org:manage", "change what these calls use");
  const onWithheld = useSwitchOnWithheld(session);
  const flip = useSwitchJobAction(session, job);
  const putBack = useJobActionShared(session, job);
  const change = useChangeJobAction(session, job);
  useActionFeedback(flip, { errorDisplay: "inline" });
  useActionFeedback(change, { errorDisplay: "inline" });
  const putBackFeedback = useActionFeedback(putBack, { errorDisplay: "inline", successToast: "Back to the shared settings" });
  const [customising, setCustomising] = useState<string | null>(null);

  const rows = asIntegrations<Part>(page.actions.map((a) => ({ ...a, id: a.tool_id })));
  const usable = rows.filter((parts) => parts.every((p) => p.allowed));
  const offForAgent = rows.filter((parts) => !parts.every((p) => p.allowed));
  const agentPage = href(`/c/${session.orgSlug}/agents/${page.agent_id}?section=actions`);
  const opened = usable.find((parts) => parts.some((p) => p.id === customising));
  const changedIn = (parts: readonly Part[]) => parts.flatMap((p) => p.changed_here);

  return (
    <section className="space-y-3">
      <h3 className="text-body font-semibold text-ink">During the call</h3>
      {usable.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 text-body text-ink-muted [overflow-wrap:anywhere]">
            {page.agent_name} may not use any integration yet.
          </p>
          <Link href={agentPage} className={SECONDARY_BUTTON_SM}>
            Choose what {page.agent_name} may use
          </Link>
        </div>
      ) : (
        <AccountFixes session={session} accounts={accounts}>
          {(fixFor) => (
            <ul className="divide-y divide-line border-y border-line">
              {usable.map((parts) => {
                const id = parts[0]!.id;
                const title = integrationTitle(parts, eg);
                const on = parts.every((p) => p.enabled);
                const changed = changedIn(parts);
                const broken = parts.find((p) => p.stopped) ?? parts[0];
                return (
                  <ActionRow
                    key={id}
                    title={title}
                    summary={integrationSummary(parts, accounts)}
                    logo={integrationLogo(parts)}
                    icon={JOB_ICONS[jobOf(parts[0]!).id]}
                    // What is off here breaks nothing here.
                    problem={on ? integrationProblem(parts, accounts) : null}
                    note={
                      changed.length > 0 ? (
                        <>
                          <span className="font-medium text-ink">Changed here: {changedWords(changed, parts[0]!.kind)}</span>
                          <ActionButton
                            variant="text"
                            className="-mx-2 min-h-8 text-meta"
                            status={putBackFeedback.status === "pending" ? "pending" : "idle"}
                            pendingLabel="Putting back…"
                            disabled={!write.allowed}
                            aria-label={`Put ${title} back to the shared settings`}
                            onClick={() => putBack.mutate(parts.filter((p) => p.changed_here.length > 0).map((p) => p.id))}
                          >
                            Put back to shared
                          </ActionButton>
                        </>
                      ) : (
                        "Shared settings"
                      )
                    }
                    fix={on && write.allowed ? fixFor(broken, title, () => setCustomising(id)) : null}
                    toggle={{
                      on,
                      disabled: !write.allowed || flip.isPending || (!on && onWithheld !== null),
                      onChange: (enabled) => flip.mutate({ toolIds: parts.map((p) => p.id), enabled }),
                    }}
                    open={
                      write.allowed && hasForm(parts[0]!.kind)
                        ? { label: "Customise", onClick: () => setCustomising(id) }
                        : undefined
                    }
                  />
                );
              })}
            </ul>
          )}
        </AccountFixes>
      )}
      {flip.error ? <ProblemNotice error={flip.error} /> : null}
      {putBack.error ? <ProblemNotice error={putBack.error} /> : null}
      <RestrictionNote reason={write.reason ?? onWithheld} />
      {usable.length > 0 ? (
        <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
          {offForAgent.length > 0
            ? `Switched off for ${page.agent_name}: ${namesOf(offForAgent.map((parts) => integrationTitle(parts, eg)))}. `
            : null}
          <Link href={agentPage} className="font-medium text-brand-strong underline underline-offset-2 dark:text-brand-bright">
            Change what {page.agent_name} may use
          </Link>
        </p>
      ) : null}

      {opened && hasForm(opened[0]!.kind) ? (
        <Drawer
          open
          onClose={() => setCustomising(null)}
          title={`${integrationTitle(opened, eg)}, for ${jobName}`}
          description={integrationLine(opened, eg)}
          width="lg"
        >
          <div className="space-y-6">
            <IntegrationForm
              kind={opened[0]!.kind}
              parts={opened}
              session={session}
              route={job.kind === "campaign" ? "/c/{slug}/campaigns/{id}" : "/c/{slug}/inbound/{id}"}
              fields={capturedDetails(page)}
              saveLabel={`Save for this ${job.kind === "campaign" ? "campaign" : "line"} only`}
              onlyHere
              onSave={(halves) =>
                change.mutateAsync(halves.flatMap(({ id, body }) => (id ? [{ toolId: id, body }] : [])))
              }
              onDone={() => setCustomising(null)}
            />
            <Disclosure variant="inline" headingLevel={3} title="Try it as it is saved now">
              <TryIt parts={opened} agentId={page.agent_id} session={session} job={job} />
            </Disclosure>
          </div>
        </Drawer>
      ) : null}
    </section>
  );
}

/** The details these calls note, as the forms fill a value from them. */
function capturedDetails(page: Page) {
  const prefix = "fields.";
  return page.columns
    .filter((c) => c.field.startsWith(prefix))
    .map((c) => ({ key: c.field.slice(prefix.length), label: c.heading }));
}

function AfterCalls({ page, job, jobName, session }: PartProps) {
  const { href } = useClientRealm();
  const options = useEndpointOptions(session);
  // Where results leave to is the owner's own act, as on Integrations.
  const owner = useActAccess(session, "org:manage", "integrations.connect", "choose where results go");
  const choose = useJobResult(session, job);
  useActionFeedback(choose, { errorDisplay: "inline" });
  const [adding, setAdding] = useState(false);
  const noun = job.kind === "campaign" ? "campaign" : "line";
  const sheets = options.data?.sheets_delivery_available;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-body font-semibold text-ink">After the call</h3>
        {sheets ? (
          <button type="button" className={SECONDARY_BUTTON_SM} disabled={!owner.allowed} onClick={() => setAdding(true)}>
            <FileSpreadsheet aria-hidden className="h-4 w-4" />
            Give this {noun} its own spreadsheet
          </button>
        ) : null}
      </div>
      {page.results.length === 0 ? (
        <p className="text-body text-ink-muted">
          Its results go nowhere yet.{" "}
          {sheets !== false ? null : (
            <Link className={TEXT_ACTION} href={href(`/c/${session.orgSlug}/integrations`)}>
              Choose where on Integrations
            </Link>
          )}
        </p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {page.results.map((one) => (
            <ActionRow
              key={one.id}
              title={destinationTitle(one)}
              summary={one.kind === SHEET_KIND ? undefined : one.url}
              logo={one.kind === SHEET_KIND ? "google_sheets" : null}
              icon={Webhook}
              note={
                <>
                  {one.kind === SHEET_KIND && one.url ? <SheetLink id={one.url} name="Open the sheet" /> : null}
                  <span>
                    {one.every_call ? "Shared by every call" : one.shared ? "Other campaigns or lines use it too" : `Only this ${noun}`}
                  </span>
                </>
              }
              toggle={{
                on: one.enabled,
                disabled: !owner.allowed || choose.isPending,
                onChange: (enabled) => choose.mutate({ endpointId: one.id, enabled }),
              }}
            />
          ))}
        </ul>
      )}
      {options.isError ? <ProblemNotice error={options.error} onRetry={() => void options.refetch()} /> : null}
      {choose.error ? <ProblemNotice error={choose.error} /> : null}
      <RestrictionNote reason={owner.reason} />
      {adding ? (
        <JobSheetDrawer page={page} job={job} jobName={jobName} session={session} onClose={() => setAdding(false)} />
      ) : null}
    </section>
  );
}

/** "Diwali bookings, Calls tab", or the kind where it has no name of its own. */
export function destinationTitle(one: Pick<ResultDestination, "kind" | "name" | "worksheet">): string {
  if (one.kind === LEADSQUARED_KIND) return "LeadSquared";
  if (one.kind !== SHEET_KIND) return "Your own system";
  return [one.name ?? "Google Sheet", one.worksheet ? `${one.worksheet} tab` : null].filter(Boolean).join(", ");
}
