"use client";

/**
 * A CAMPAIGN'S OR INBOUND LINE'S INTEGRATIONS (D-1178): which of its agent's integrations run on
 * its calls, and where its results go. Everything starts as the business set it up; a row's ⋯
 * changes it for this one alone, each changed row says what differs, and one press puts it back.
 */

import Link from "next/link";
import { useState, type ComponentProps } from "react";
import { Globe, Plug } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import type { MenuItem } from "@/components/arc/menu";
import { ListCard, RowCards } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION } from "@/components/console/section";
import { FootedDrawer } from "@/components/formFoot";
import { SheetLink } from "@/components/spreadsheetField";
import { ANY_LENGTH_LABEL, Disclosure, ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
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
import type { VerticalExamples } from "@/lib/verticalExamples";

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
import { SEND_RESULTS } from "../integrations/anchors";
import { FoldSection, NOT_LOADED } from "./FoldSection";
import { JobSheetDrawer } from "./JobSheetDrawer";

/** The fold's element id, for a link to land on. */
export const jobIntegrationsAnchor = (kind: JobRef["kind"]) => `${kind}-integrations`;

/** A row's halves with the id every write names them by. */
type Part = JobAction & { id: string };
type Accounts = ReturnType<typeof useCredentials>["data"];
type FixFor = Parameters<ComponentProps<typeof AccountFixes>["children"]>[0];

export function JobIntegrations({ kind, jobId, jobName }: { kind: JobRef["kind"]; jobId: string; jobName: string }) {
  const { session } = useClientRealm();
  const job: JobRef = { kind, id: jobId };
  const page = useJobIntegrations(session, job);
  const eg = useVerticalExamples();
  return (
    <FoldSection
      id={jobIntegrationsAnchor(kind)}
      title="Integrations"
      tone="generate"
      icon={Plug}
      hint="What it uses on calls, and where its results go."
      info={`Changes here are for this ${kind === "campaign" ? "campaign" : "line"} alone.`}
      value={page.data ? inUse(page.data, eg) : page.error ? NOT_LOADED() : undefined}
    >
      {page.data ? (
        <RowCards>
          {page.error ? <ProblemNotice what="Its integrations did not load." error={page.error} onRetry={() => void page.refetch()} /> : null}
          <DuringCalls page={page.data} job={job} jobName={jobName} session={session} />
          <AfterCalls page={page.data} job={job} jobName={jobName} session={session} />
        </RowCards>
      ) : page.error ? (
        <ProblemNotice what="Its integrations did not load." error={page.error} onRetry={() => void page.refetch()} />
      ) : (
        <Skeleton rows={4} label="Loading integrations" />
      )}
    </FoldSection>
  );
}

const integrationsOf = (page: Page) => asIntegrations<Part>(page.actions.map((a) => ({ ...a, id: a.tool_id })));

/** What is switched on here, by the names its rows have: an action's own name is the one its agent
 *  calls it by ("find_free_times"). */
function inUse(page: Page, eg: VerticalExamples): string {
  const on = integrationsOf(page).filter((parts) => parts.every((part) => part.allowed && part.enabled));
  return on.map((parts) => integrationTitle(parts, eg)).join(", ") || "None on";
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
  const change = useChangeJobAction(session, job);
  const onlyHere = `for this ${job.kind === "campaign" ? "campaign" : "line"} only`;
  useActionFeedback(change, { errorDisplay: "inline", successToast: `Saved ${onlyHere}` });
  const [customising, setCustomising] = useState<string | null>(null);

  const rows = integrationsOf(page);
  const usable = rows.filter((parts) => parts.every((p) => p.allowed));
  const offForAgent = rows.filter((parts) => !parts.every((p) => p.allowed));
  const agentPage = href(`/c/${session.orgSlug}/agents/${page.agent_id}?section=actions`);
  const opened = usable.find((parts) => parts.some((p) => p.id === customising));

  const noun = job.kind === "campaign" ? "campaign" : "line";

  return (
    <ListCard
      title="During the call"
      info={
        <>
          <p>Each one starts with the settings your other calls share.</p>
          <p>{`What you change here is for this ${noun} alone.`}</p>
        </>
      }
      end={
        <Link href={agentPage} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
          {usable.length === 0 ? `Choose what ${page.agent_name} may use` : `Change what ${page.agent_name} may use`}
        </Link>
      }
    >
      <div className="py-3 empty:hidden">
        <RestrictionNote reason={write.reason ?? onWithheld} />
      </div>
      {usable.length === 0 ? (
        <p className="py-3 text-body text-ink-muted [overflow-wrap:anywhere]">{page.agent_name} may not use any integration yet.</p>
      ) : (
        <AccountFixes session={session} accounts={accounts}>
          {(fixFor) => (
            <ul className="divide-y divide-line">
              {usable.map((parts) => {
                const id = parts[0]!.id;
                return (
                  <DuringRow
                    key={id}
                    parts={parts}
                    job={job}
                    session={session}
                    accounts={accounts}
                    allowed={write.allowed}
                    onWithheld={onWithheld !== null}
                    fixFor={fixFor}
                    onCustomise={() => setCustomising(id)}
                  />
                );
              })}
            </ul>
          )}
        </AccountFixes>
      )}
      {usable.length > 0 && offForAgent.length > 0 ? (
        <p className="border-t border-line py-3 text-meta text-ink-muted [overflow-wrap:anywhere]">
          Switched off for {page.agent_name}: {namesOf(offForAgent.map((parts) => integrationTitle(parts, eg)))}.
        </p>
      ) : null}

      {opened && hasForm(opened[0]!.kind) ? (
        <FootedDrawer
          open
          onClose={() => setCustomising(null)}
          title={`${integrationTitle(opened, eg)}, for ${jobName}`}
          description={integrationLine(opened, eg)}
          width="md"
        >
          <div className="space-y-6">
            <IntegrationForm
              kind={opened[0]!.kind}
              parts={opened}
              session={session}
              route={job.kind === "campaign" ? "/c/{slug}/campaigns/{id}" : "/c/{slug}/inbound/{id}"}
              fields={capturedDetails(page)}
              saveLabel={`Save ${onlyHere}`}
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
        </FootedDrawer>
      ) : null}
    </ListCard>
  );
}

/**
 * One integration with its switch and its way back. Each row holds its own writes, so only the
 * pressed one waits, shows the position it was put in, and says what came of it.
 */
function DuringRow({
  parts,
  job,
  session,
  accounts,
  allowed,
  onWithheld,
  fixFor,
  onCustomise,
}: {
  parts: Part[];
  job: JobRef;
  session: Session;
  accounts: Accounts;
  allowed: boolean;
  onWithheld: boolean;
  fixFor: FixFor;
  onCustomise: () => void;
}) {
  const eg = useVerticalExamples();
  const first = parts[0]!;
  const title = integrationTitle(parts, eg);
  const flip = useSwitchJobAction(session, job);
  const flipFeedback = useActionFeedback(flip, {
    errorDisplay: "inline",
    successToast: (_page, vars) => `${title} ${vars.enabled ? "on" : "off"} for this ${job.kind === "campaign" ? "campaign" : "line"}`,
  });
  const putBack = useJobActionShared(session, job);
  const putBackFeedback = useActionFeedback(putBack, { errorDisplay: "inline", successToast: "It uses the shared settings now" });
  const [asking, setAsking] = useState(false);
  const noun = job.kind === "campaign" ? "campaign" : "line";
  const enabled = parts.every((p) => p.enabled);
  const on = flip.isPending ? flip.variables.enabled : enabled;
  const changed = parts.flatMap((p) => p.changed_here);
  const broken = parts.find((p) => p.stopped) ?? first;
  const refusal = flip.error;
  const menu: MenuItem[] = [
    ...(hasForm(first.kind)
      ? [{ id: "customise", label: `Change for this ${noun}`, ariaLabel: `Customise ${title}`, disabled: !allowed, onSelect: onCustomise }]
      : []),
    ...(changed.length > 0
      ? [
          {
            id: "shared",
            label: "Use the shared settings",
            ariaLabel: `Use the shared settings for ${title}`,
            disabled: !allowed,
            onSelect: () => {
              putBack.reset();
              setAsking(true);
            },
          },
        ]
      : []),
  ];
  return (
    <ActionRow
      title={title}
      logo={integrationLogo(parts)}
      icon={JOB_ICONS[jobOf(first).id]}
      // What is off here breaks nothing here.
      problem={on ? integrationProblem(parts, accounts) : null}
      note={
        <>
          <span>
            {[changed.length > 0 ? changedHere(changed, first.kind) : "Shared settings", integrationSummary(parts, accounts)]
              .filter(Boolean)
              .join(" · ")}
          </span>
            {asking ? (
              <ConfirmDialog
                title={`Use the shared settings for ${title}?`}
                confirmLabel="Use the shared settings"
                pendingLabel="Putting back…"
                cancelLabel="Keep its own"
                status={putBackFeedback.status}
                error={putBack.error}
                onCancel={() => {
                  putBack.reset();
                  setAsking(false);
                }}
                onConfirm={() =>
                  putBack.mutate(
                    parts.filter((p) => p.changed_here.length > 0).map((p) => p.id),
                    { onSuccess: () => setAsking(false) },
                  )
                }
              >
                <p>This {noun} goes back to the settings it shares with your other calls.</p>
                <p>What you changed for this {noun} is lost.</p>
              </ConfirmDialog>
            ) : null}
        </>
      }
      fix={on && allowed ? fixFor(broken, title, onCustomise) : null}
      toggle={{
        on,
        status: flipFeedback.status,
        disabled: !allowed || flip.isPending || (!on && onWithheld),
        onChange: (next) => {
          putBack.reset();
          flip.mutate({ toolIds: parts.map((p) => p.id), enabled: next });
        },
      }}
      menu={menu.length > 0 ? menu : undefined}
      answer={refusal ? <ProblemNotice error={refusal} /> : undefined}
    />
  );
}

/** "Changed here: length", or the bare words where the part has no name of its own. */
const changedHere = (keys: readonly string[], kind: string) => {
  const words = changedWords(keys, kind);
  return words === "settings" ? "Changed here" : `Changed here: ${words}`;
};

/** One place these calls' results go, with its switch. */
function AfterRow({
  one,
  job,
  session,
  noun,
  allowed,
}: {
  one: ResultDestination;
  job: JobRef;
  session: Session;
  noun: string;
  allowed: boolean;
}) {
  const title = destinationTitle(one);
  const choose = useJobResult(session, job);
  const chooseFeedback = useActionFeedback(choose, {
    errorDisplay: "inline",
    successToast: (_page, vars) => `${title} ${vars.enabled ? "on" : "off"} for this ${noun}`,
  });
  const on = choose.isPending ? choose.variables.enabled : one.enabled;
  const whereUsed = !on
    ? `Not used for this ${noun}`
    : one.every_call
      ? "All campaigns and lines"
      : one.shared
        ? "Other campaigns or lines use it too"
        : `Only this ${noun}`;
  return (
    <ActionRow
      title={destinationName(one)}
      about={destinationAbout(one)}
      label={title}
      logo={one.kind === SHEET_KIND ? "google_sheets" : null}
      icon={Globe}
      problem={on && one.kind === SHEET_KIND && !one.credential_id ? "Not connected" : null}
      note={
        <>
          <span>{whereUsed}</span>
          {one.kind === SHEET_KIND && one.url ? <SheetLink id={one.url} name="Open the sheet" /> : null}
        </>
      }
      toggle={{
        on,
        status: chooseFeedback.status,
        disabled: !allowed || choose.isPending,
        onChange: (enabled) => choose.mutate({ endpointId: one.id, enabled }),
      }}
      answer={choose.error ? <ProblemNotice error={choose.error} /> : undefined}
    />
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
  const [adding, setAdding] = useState(false);
  const noun = job.kind === "campaign" ? "campaign" : "line";
  const sheets = options.data?.sheets_delivery_available;
  const where = page.results.length === 0 ? "Choose where" : "Change these";

  return (
    <ListCard
      title="After the call"
      end={
        <Link href={href(`/c/${session.orgSlug}/integrations#${SEND_RESULTS}`)} className={TEXT_ACTION} aria-label={`${where} on Integrations`}>
          {where}
        </Link>
      }
    >
      <div className="py-3 empty:hidden">
        <RestrictionNote reason={owner.reason} />
      </div>
      {page.results.length === 0 ? (
        <p className="py-3 text-body text-ink-muted">Its results go nowhere yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {page.results.map((one) => (
            <AfterRow key={one.id} one={one} job={job} session={session} noun={noun} allowed={owner.allowed} />
          ))}
        </ul>
      )}
      {sheets ? (
        <div className="border-t border-line py-1.5">
          <button type="button" className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`} disabled={!owner.allowed} onClick={() => setAdding(true)}>
            Give this {noun} its own spreadsheet
          </button>
        </div>
      ) : null}
      {options.isError ? <ProblemNotice what="Where results can go did not load." error={options.error} onRetry={() => void options.refetch()} /> : null}
      {adding ? (
        <JobSheetDrawer page={page} job={job} jobName={jobName} session={session} onClose={() => setAdding(false)} />
      ) : null}
    </ListCard>
  );
}

/** The place's own name, or its kind where it has none. */
function destinationName(one: Pick<ResultDestination, "kind" | "name">): string {
  if (one.kind === LEADSQUARED_KIND) return "LeadSquared";
  if (one.kind !== SHEET_KIND) return "Your own system";
  return one.name ?? "Google Sheet";
}

/** Which one it is, after its name: a sheet's tab, or an address without its "https://". */
function destinationAbout(one: Pick<ResultDestination, "kind" | "name" | "worksheet" | "url">): string | null {
  if (one.kind !== SHEET_KIND) return one.url?.replace(/^https?:\/\//, "") || null;
  return [one.name ? "Sheet" : null, one.worksheet ? `${one.worksheet} tab` : null].filter(Boolean).join(", ") || null;
}

/** "Diwali bookings, Calls tab", or the kind where it has no name of its own. */
export function destinationTitle(one: Pick<ResultDestination, "kind" | "name" | "worksheet">): string {
  const tab = one.kind === SHEET_KIND && one.worksheet ? `${one.worksheet} tab` : null;
  return [destinationName(one), tab].filter(Boolean).join(", ");
}
