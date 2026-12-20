"use client";

/**
 * WHAT AN AGENT CAN DO ON A CALL — the agent's Actions section (REDESIGN-2).
 *
 * Three parts, one under the other (founder, 19 Dec 2026, D-1155): what this agent uses, with
 * the one switch for all of it; "Ready to switch on", what the business has already set up and
 * this agent does not use; and "Add something new", where a service that is not connected yet
 * says Connect. Booking is one row, though two calendar tools sit behind it. Opening any of
 * them goes to that job's own view inside the section, under "← All actions".
 *
 * This file is the ORCHESTRATION only: which reads happen, what the master switch does, and
 * which view is showing. The views are `BookingJob` / `BookingSetup` (the booking job),
 * `ToolDetail` / `ActionForm` (every other job), drawn with `ActionRow` / `ActionHeader`;
 * the vocabulary is in `jobs.ts`. Accounts are connected for the whole business (D-700).
 */

import Link from "next/link";
import { useState } from "react";
import { CalendarCheck, Code2, CreditCard, Database, MessageCircle, Sheet, UserSearch } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { Chooser, ChooserItem } from "@/components/console/chooser";
import { IconTile } from "@/components/console/iconTile";
import { PageColumns, PageStack, Panel, PanelSections } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { NoticeBox, ProblemNotice, RestrictionNote, SECONDARY_BUTTON_SM, Skeleton, ToggleSwitch } from "@/components/ui";
import {
  useAgentActions,
  useCredentials,
  useSetActionEnabled,
  useSetBookingEnabled,
  useSetMasterSwitch,
  useUseShared,
  type ActionTool,
} from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import { capabilitiesOf } from "@/lib/businessCapabilities";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { AccountFixes } from "./AccountFixes";
import { ActionForm } from "./ActionForm";
import { ActionHeader, ActionRow } from "./ActionRow";
import { BookingJob } from "./BookingJob";
import { BookingSetup } from "./BookingSetup";
import { PublicLookups } from "./PublicLookups";
import { ReadyList } from "./ReadyList";
import { namesOf, readyJobs, savedNote, shareLabel, sharedWith, type ReadyJob } from "./sharing";
import { ToolDetail } from "./ToolDetail";
import { useSwitchOnWithheld } from "./viewAsWithheld";
import {
  BOOKING_JOB,
  JOBS,
  bookingParts,
  daysLabel,
  hoursLabel,
  jobFor,
  jobLine,
  jobLogo,
  jobTitle,
  keptHours,
  needsConnecting,
  readBooking,
  toolLogo,
  toolProblem,
  toolSummary,
  toolTitle,
  REPEATABLE_JOBS,
  RETIRED_JOBS,
  type Job,
  type JobId,
} from "./jobs";

const ICONS: Record<JobId, typeof CalendarCheck> = {
  booking: CalendarCheck,
  caller_lookup: UserSearch,
  whatsapp: MessageCircle,
  payment_link: CreditCard,
  crm: Database,
  sheets: Sheet,
  custom_api: Code2,
};

type View =
  | { at: "list" }
  | { at: "booking" }
  | { at: "change-booking" }
  | { at: "tool"; toolId: string; changing?: boolean }
  | { at: "setup"; job: JobId };

/** The job a set-up tool belongs to; a kind this build does not know reads as a custom API. */
function jobOf(tool: { kind: string }): Job {
  return jobFor(tool.kind) ?? JOBS.find((j) => j.id === "custom_api")!;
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
  const setMaster = useSetMasterSwitch(session, agentId);
  const setEnabled = useSetActionEnabled(session, agentId);
  const setBooking = useSetBookingEnabled(session, agentId);
  // Both are switches: the switch's own position is the success, and the failure is the
  // ProblemNotice under it.
  const dropOwn = useUseShared(session, agentId);
  useActionFeedback(dropOwn, { errorDisplay: "inline" });
  useActionFeedback(setMaster, { errorDisplay: "inline" });
  useActionFeedback(setEnabled, { errorDisplay: "inline" });
  useActionFeedback(setBooking, { errorDisplay: "inline" });
  const [requested, setView] = useState<View>({ at: "list" });
  /** What the last booking save did to the other agents that use it. */
  const [bookingNote, setBookingNote] = useState<string | null>(null);
  const eg = useVerticalExamples();
  const caps = capabilitiesOf(useBusinessCopy(session).data);
  const { href } = useClientRealm();
  // Reading actions and credentials is `org:read`; every write here — the master switch,
  // a tool, a credential, a test run — is `org:manage`, which staff do not hold.
  const write = useWriteAccess(session, "org:manage", "change what this agent can do mid-call");
  // A view-as operator may set an action up and switch one off, never switch one on.
  const onWithheld = useSwitchOnWithheld(session);

  // THIS SECTION, DECLARED TO THE ASSISTANT. Before the loading/failure branches, because a
  // hook cannot be conditional. Facts only: the overview's controls are switches the
  // assistant should not flip by "filling"; the setup forms declare their own fields.
  const data = actions.data;
  useCopilotSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Agent: what it can do on a call",
    realm: "client",
    fields: [],
    facts: [
      { key: "agent_id", label: "Agent id", value: agentId },
      {
        key: "state",
        label: "What is on screen",
        value: data
          ? "the agent's actions have loaded"
          : actions.error
            ? "the actions failed to load"
            : "still loading",
      },
      ...(data
        ? [
            {
              key: "actions_on",
              label: "Actions switched on for this agent",
              value: data.api_actions_enabled ? "yes" : "no",
            },
            {
              key: "set_up",
              label: "Actions set up on this agent",
              value:
                [
                  ...(bookingParts(data.tools).check || bookingParts(data.tools).book
                    ? [jobTitle(BOOKING_JOB, eg)]
                    : []),
                  ...data.tools
                    .filter((t) => t.kind !== "calendar")
                    .map(
                      (t) =>
                        `${toolTitle(t)} (${t.enabled ? "on" : "off"}${toolProblem(t, creds.data) ? `, ${toolProblem(t, creds.data)}` : ""}${t.shared_with.length ? `, shared with ${namesOf(t.shared_with)}` : ""})`,
                    ),
                ].join("; ") || "none",
            },
            {
              key: "ready",
              label: "Already set up for the business, ready to switch on for this agent",
              value: readyJobs(data.ready, data.tools).map((j) => toolTitle(j.setups[0]!)).join("; ") || "none",
            },
          ]
        : []),
    ],
    apply: noFill,
  });

  // A later read that fails keeps the page, and with it a form being filled in.
  if (!actions.data) {
    return (
      <Panel>
        {actions.error ? (
          <ProblemNotice error={actions.error} onRetry={() => void actions.refetch()} />
        ) : (
          <Skeleton rows={4} label="Loading actions…" />
        )}
      </Panel>
    );
  }

  const settings = actions.data;
  const { check, book } = bookingParts(settings.tools);
  const hasBooking = check !== undefined || book !== undefined;
  const others = settings.tools.filter((t) => t.kind !== "calendar");
  const back = () => {
    setBookingNote(null);
    setView({ at: "list" });
  };
  // A tool removed (here or in another tab) while its view was open falls back to the overview.
  const view: View =
    requested.at === "tool" && !settings.tools.some((t) => t.id === requested.toolId)
      ? { at: "list" }
      : requested;
  const switchOn = () => {
    if (!settings.api_actions_enabled && onWithheld === null) setMaster.mutate(true);
  };

  if (view.at !== "list") {
    const tool = view.at === "tool" ? settings.tools.find((t) => t.id === view.toolId) : undefined;
    const job =
      view.at === "tool" && tool
        ? jobOf(tool)
        : view.at === "setup"
          ? (JOBS.find((j) => j.id === view.job) ?? BOOKING_JOB)
          : BOOKING_JOB;
    const toBooking = view.at === "change-booking" && hasBooking;
    return (
      <fieldset disabled={!write.allowed} className="min-w-0 max-w-3xl space-y-3 pb-12">
        {actions.error ? <ProblemNotice error={actions.error} onRetry={() => void actions.refetch()} /> : null}
        <button
          type="button"
          className={TEXT_ACTION}
          onClick={() => (toBooking ? setView({ at: "booking" }) : back())}
        >
          {toBooking ? `← ${jobTitle(BOOKING_JOB, eg)}` : "← All actions"}
        </button>
        <Panel className="space-y-6">
          <ActionHeader
            title={tool ? toolTitle(tool) : jobTitle(job, eg)}
            line={jobLine(job, eg)}
            logo={tool ? toolLogo(tool) : jobLogo(job)}
            icon={ICONS[job.id]}
          />
          {view.at === "booking" ? (
            <>
              {bookingNote ? (
                <NoticeBox tone="info" title="Saved">
                  {bookingNote}
                </NoticeBox>
              ) : null}
              <BookingJob
                agentId={agentId}
                session={session}
                check={check}
                book={book}
                onChange={() => setView({ at: "change-booking" })}
              />
            </>
          ) : view.at === "change-booking" || (view.at === "setup" && view.job === "booking") ? (
            <BookingSetup
              agentId={agentId}
              session={session}
              tools={settings.tools}
              masterOn={settings.api_actions_enabled}
              check={check}
              book={book}
              agentName={agentName}
              onSaved={(saved) => setBookingNote(savedNote(saved))}
              onDone={() => setView(hasBooking ? { at: "booking" } : { at: "list" })}
            />
          ) : view.at === "tool" && tool ? (
            <ToolDetail
              tool={tool}
              startChanging={view.at === "tool" && view.changing === true}
              agentId={agentId}
              session={session}
              takenNames={settings.tools.map((t) => t.name)}
              agentName={agentName}
              onRemoved={back}
              onAddAnother={() => setView({ at: "setup", job: jobOf(tool).id })}
            />
          ) : view.at === "setup" ? (
            <ActionForm
              kind={job.kind}
              agentId={agentId}
              session={session}
              takenNames={settings.tools.map((t) => t.name)}
              agentName={agentName}
              onSaved={switchOn}
              onDone={back}
            />
          ) : null}
          {setMaster.isError ? <ProblemNotice error={setMaster.error} /> : null}
        </Panel>
      </fieldset>
    );
  }

  // Booking is one row though two tools sit behind it: on only when both halves are.
  const bookingOn = check !== undefined && book !== undefined && check.enabled && book.enabled;
  const bookingSettings = readBooking(check, book);
  const kept = keptHours(check, book);
  const bookingAccount = creds.data?.find((c) => c.id === bookingSettings.credentialId);
  const bookingProblem =
    check === undefined || book === undefined
      ? "Not finished"
      : !bookingAccount && creds.data !== undefined
        ? "Not connected"
        : (check.stopped ?? book.stopped);
  const bookingSummary = [
    bookingAccount ? `Google · ${bookingAccount.label}` : null,
    hoursLabel(kept),
    kept?.perDay ? null : daysLabel(bookingSettings.days),
  ]
    .filter(Boolean)
    .join(" · ");

  const setUpKinds = new Set(others.map((t) => t.kind));
  const catalogue = JOBS.filter(
    (j) =>
      !RETIRED_JOBS.includes(j.id) &&
      // A business judged not to take bookings is not offered the booking job; one already
      // set up stays listed above, so it can still be changed or turned off.
      (j.id === "booking"
        ? !hasBooking && caps.takesBookings !== false
        : REPEATABLE_JOBS.includes(j.id) || !setUpKinds.has(j.kind)),
  );

  const ready = readyJobs(settings.ready, settings.tools);
  const titleOfReady = (job: ReadyJob) =>
    job.setups[0]!.kind === "calendar" ? jobTitle(BOOKING_JOB, eg) : toolTitle(job.setups[0]!);
  const inUse = hasBooking || others.length > 0;
  const onCount = settings.tools.filter((t) => t.enabled && t.trigger === "during_call").length;
  const share = (tools: ActionTool[]) => {
    const label = shareLabel(tools);
    const users = sharedWith(tools);
    return {
      share: label,
      sharedBy:
        label !== "Same for all"
          ? undefined
          : tools.every((t) => t.every_agent)
            ? "every agent"
            : users.length > 0
              ? `${namesOf(users)} too`
              : undefined,
      usingShared: dropOwn.isPending,
      onUseShared:
        label === "Only this agent"
          ? () => dropOwn.mutate(tools.filter((t) => t.own_settings.length > 0).map((t) => t.id))
          : undefined,
    };
  };

  return (
    <PageStack>
      {actions.error ? <ProblemNotice error={actions.error} onRetry={() => void actions.refetch()} /> : null}
      {write.reason || onWithheld ? (
        <div className="space-y-3">
          <RestrictionNote reason={write.reason} />
          <RestrictionNote reason={onWithheld} />
        </div>
      ) : null}
      {onCount > settings.warn_above ? (
        <NoticeBox tone="warn" title={`${agentName} has ${onCount} actions switched on`}>
          It can pick the wrong one. Switch off what it rarely needs.
        </NoticeBox>
      ) : null}

      {/* A disabled <fieldset> disables every control inside it natively, including the
          ones the child components own, so no write can be reached without the grant. */}
      <fieldset disabled={!write.allowed} className="min-w-0">
        <PageColumns
          side={
            /* After-call work has one home each, account-wide; these only point there. */
            <Section panel headingLevel={3} title="After the call">
              <div className="flex flex-wrap gap-3">
                <Link className={SECONDARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/integrations`)}>
                  Send results to a sheet or CRM
                </Link>
                <Link className={SECONDARY_BUTTON_SM} href={href(`/c/${session.orgSlug}/follow-ups`)}>
                  Follow up after a call
                </Link>
              </div>
            </Section>
          }
        >
          {inUse ? (
            <Section panel headingLevel={3} title={`What ${agentName} uses on calls`}>
              <PanelSections>
                <div className="space-y-3">
                  <ToggleSwitch
                    label="Use actions on calls"
                    hint="One switch for everything below. Changes apply at once."
                    checked={settings.api_actions_enabled}
                    disabled={setMaster.isPending || (!settings.api_actions_enabled && onWithheld !== null)}
                    onChange={(next) => setMaster.mutate(next)}
                  />
                  {setMaster.isError ? <ProblemNotice error={setMaster.error} /> : null}
                </div>
                <AccountFixes session={session} accounts={creds.data}>
                  {(fixFor) => (
                    <div>
                      <ul className="-my-4 divide-y divide-line">
                        {hasBooking ? (
                          <ActionRow
                            title={jobTitle(BOOKING_JOB, eg)}
                            summary={bookingSummary}
                            logo="google_calendar"
                            icon={CalendarCheck}
                            problem={bookingProblem}
                            enabled={bookingOn}
                            switchDisabled={
                              setBooking.isPending ||
                              check === undefined ||
                              book === undefined ||
                              (!bookingOn && onWithheld !== null)
                            }
                            onToggle={(next) => {
                              if (check && book)
                                setBooking.mutate({ toolIds: [check.id, book.id], enabled: next });
                            }}
                            onOpen={() => setView({ at: "booking" })}
                            fix={fixFor([check, book].find((t) => t?.stopped) ?? check ?? book, jobTitle(BOOKING_JOB, eg), () =>
                              setView({ at: "change-booking" }),
                            )}
                            {...share([check, book].filter((t): t is ActionTool => t !== undefined))}
                          />
                        ) : null}
                        {others.map((tool) => {
                          const job = jobOf(tool);
                          return (
                            <ActionRow
                              key={tool.id}
                              title={toolTitle(tool)}
                              summary={toolSummary(tool)}
                              logo={toolLogo(tool)}
                              icon={ICONS[job.id]}
                              problem={toolProblem(tool, creds.data) ?? tool.stopped}
                              enabled={tool.enabled}
                              switchDisabled={setEnabled.isPending || (!tool.enabled && onWithheld !== null)}
                              onToggle={(next) => setEnabled.mutate({ toolId: tool.id, enabled: next })}
                              onOpen={() => setView({ at: "tool", toolId: tool.id })}
                              fix={fixFor(tool, toolTitle(tool), () => setView({ at: "tool", toolId: tool.id, changing: true }))}
                              {...share([tool])}
                            />
                          );
                        })}
                      </ul>
                      {setEnabled.error ? <ProblemNotice error={setEnabled.error} /> : null}
                      {setBooking.error ? <ProblemNotice error={setBooking.error} /> : null}
                      {dropOwn.error ? <ProblemNotice error={dropOwn.error} /> : null}
                    </div>
                  )}
                </AccountFixes>
              </PanelSections>
            </Section>
          ) : null}
          <PublicLookups agentId={agentId} session={session} onWithheld={onWithheld} />
          <ReadyList
            jobs={ready}
            agentId={agentId}
            agentName={agentName}
            session={session}
            accounts={creds.data}
            titleOf={titleOfReady}
            iconOf={(job) => ICONS[jobOf(job.setups[0]!).id]}
            onUsed={switchOn}
          />
          {catalogue.length > 0 ? (
            <Section
              panel
              headingLevel={3}
              title={inUse || ready.length > 0 ? "Add something new" : `What should ${agentName} do on calls?`}
            >
              <Chooser label="Things your agent can do">
                {catalogue.map((job) => {
                  const unavailable = job.id === "booking" && !settings.calendar_available;
                  return (
                    <ChooserItem
                      key={job.id}
                      title={jobTitle(job, eg)}
                      description={unavailable ? "Not on your account yet. Ask us." : jobLine(job, eg)}
                      icon={<IconTile service={jobLogo(job)} icon={ICONS[job.id]} />}
                      disabled={unavailable}
                      action={unavailable ? undefined : needsConnecting(job, creds.data) ? "Connect" : "Set up"}
                      onSelect={() => setView({ at: "setup", job: job.id })}
                    />
                  );
                })}
              </Chooser>
            </Section>
          ) : null}
        </PageColumns>
      </fieldset>
    </PageStack>
  );
}
