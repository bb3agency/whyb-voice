"use client";

/**
 * USED ON CALLS: everything the business has set up for its agents, once each (D-1178). This is
 * the one place an integration is added or its shared settings change. Agents switch each one on
 * or off, and a campaign or line may set it differently on its own page.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { PhoneCall } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ListCard, RowCards } from "@/components/callSentence";
import { Chooser, ChooserItem } from "@/components/console/chooser";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { IconTile } from "@/components/console/iconTile";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { useActionSetups, useConnectionsStatus, useCredentials, useSaveSetups } from "@/lib/api/actions";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import type { Session } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";
import { capabilitiesOf } from "@/lib/businessCapabilities";
import { useScrollToHash } from "@/lib/scrollToHash";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { AccountFixes } from "../agents/actions/AccountFixes";
import { ActionRow } from "../agents/actions/ActionRow";
import { IntegrationForm } from "../agents/actions/IntegrationForm";
import { JOB_ICONS } from "../agents/actions/icons";
import {
  JOBS,
  REPEATABLE_JOBS,
  RETIRED_JOBS,
  jobLine,
  jobLogo,
  jobTitle,
  needsConnecting,
  type Job,
} from "../agents/actions/jobs";
import {
  asIntegrations,
  everyone,
  integrationLogo,
  integrationProblem,
  integrationSummary,
  integrationTitle,
  jobOf,
} from "../agents/actions/rows";
import { namesOf } from "../agents/actions/sharing";
import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED, openFold } from "../campaigns/FoldSection";
import { INTEGRATIONS_ON_CALLS, SETUP_ANCHOR } from "./anchors";
import { FootedDrawer } from "@/components/formFoot";
import { SetupDrawer } from "./SetupDrawer";

const STEP_LINK = "underline underline-offset-2 hover:text-ink";

export function SharedSetups({ session, canWrite }: { session: Session; canWrite: boolean }) {
  const { href } = useClientRealm();
  const setups = useActionSetups(session);
  const creds = useCredentials(session);
  const status = useConnectionsStatus(session);
  const save = useSaveSetups(session);
  useActionFeedback(save, { errorDisplay: "inline" });
  const eg = useVerticalExamples();
  const caps = capabilitiesOf(useBusinessCopy(session).data);
  const [adding, setAdding] = useState<Job | "choosing" | null>(null);
  const [opened, setOpened] = useState<{ id: string; changing: boolean; justMade?: boolean } | null>(null);
  const [goTo, setGoTo] = useState<string | null>(null);
  useScrollToHash(!setups.isLoading);

  // A form's "Connect WhatsApp" or "Add one" points at another part of this same page, which the
  // drawer covers, so the drawer makes way for the section.
  const covering = adding !== null || opened !== null;
  useEffect(() => {
    if (!covering) return;
    const makeWay = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (!link?.hash || link.pathname !== window.location.pathname) return;
      setAdding(null);
      setOpened(null);
      setGoTo(link.hash.slice(1));
    };
    document.addEventListener("click", makeWay);
    return () => document.removeEventListener("click", makeWay);
  }, [covering]);
  useEffect(() => {
    if (!goTo) return;
    openFold(goTo);
    document.getElementById(goTo)?.scrollIntoView?.({ block: "start" });
    setGoTo(null);
  }, [goTo]);

  // A link to one set-up opens it on its form. The name leaves the address once it is open, or a
  // reload would open it again.
  const known = setups.data;
  useEffect(() => {
    if (!known) return undefined;
    const openNamed = () => {
      const named = window.location.hash.slice(1);
      if (!named.startsWith(SETUP_ANCHOR)) return;
      const id = named.slice(SETUP_ANCHOR.length);
      window.history.replaceState(window.history.state, "", `#${INTEGRATIONS_ON_CALLS}`);
      openFold(INTEGRATIONS_ON_CALLS);
      if (known.some((setup) => setup.id === id)) setOpened({ id, changing: canWrite });
    };
    openNamed();
    window.addEventListener("hashchange", openNamed);
    return () => window.removeEventListener("hashchange", openNamed);
  }, [known, canWrite]);

  const rows = asIntegrations(setups.data ?? []);
  const kinds = new Set(setups.data?.map((s) => s.kind));
  const catalogue = JOBS.filter(
    (job) =>
      !RETIRED_JOBS.includes(job.id) &&
      // A business judged not to take bookings is not offered the booking job.
      (job.id !== "booking" || caps.takesBookings !== false),
  );
  const openedRow = rows.find((parts) => parts.some((p) => p.id === opened?.id));
  const takenNames = setups.data?.map((s) => s.name) ?? [];
  const add = (look: string) => (
    <button type="button" className={look} disabled={!canWrite} onClick={() => setAdding("choosing")}>
      Add an integration
    </button>
  );

  // In sight, on a phone too: an integration set up here does nothing until an agent has it and a
  // campaign or line has it on.
  const steps = (
    <p className="text-meta text-ink-muted">
      Set it up here, allow it for{" "}
      <Link href={href(`/c/${session.orgSlug}/agents`)} className={STEP_LINK}>
        your agents
      </Link>
      , then switch it on in a{" "}
      <Link href={href(`/c/${session.orgSlug}/campaigns`)} className={STEP_LINK}>
        campaign
      </Link>{" "}
      or{" "}
      <Link href={href(`/c/${session.orgSlug}/inbound`)} className={STEP_LINK}>
        line
      </Link>
      .
    </p>
  );

  const toFix = rows.filter((parts) => integrationProblem(parts, creds.data)).length;

  return (
    <>
      <FoldSection
        id={INTEGRATIONS_ON_CALLS}
        title="Used on calls"
        tone="people"
        icon={PhoneCall}
        value={
          <RowValue chip={toFix > 0 ? `${toFix} to fix` : null}>
            {setups.data
              ? rows.map((parts) => integrationTitle(parts, eg)).join(", ") || "Nothing set up yet"
              : setups.isPending
                ? null
                : NOT_LOADED()}
          </RowValue>
        }
        done={rows.length > 0 && toFix === 0}
      >
        {setups.isPending ? (
          <Skeleton rows={3} label="Loading integrations…" />
        ) : !setups.data ? (
          <ProblemNotice what="What your agents use on calls did not load." error={setups.error} onRetry={() => void setups.refetch()} />
        ) : (
          <RowCards>
            {rows.length === 0 ? (
              <Panel>
                <EmptyState illustration={<EmptySketch kind="deliveries" />} message="Nothing is set up yet." action={add(SECONDARY_BUTTON_SM)} />
                {steps}
              </Panel>
            ) : (
              <ListCard
                title={rows.length === 1 ? "1 integration" : `${rows.length} integrations`}
                info={<p>To save somewhere else for one campaign or line, customise it on that campaign&rsquo;s or line&rsquo;s page.</p>}
                end={add(TEXT_ACTION)}
              >
                <AccountFixes session={session} accounts={creds.data}>
                  {(fixFor) => (
                    <ul className="divide-y divide-line">
                      {rows.map((parts) => {
                        const title = integrationTitle(parts, eg);
                        const users = everyone(parts.map((p) => p.used_by));
                        const id = parts[0]!.id;
                        return (
                          <ActionRow
                            key={id}
                            title={title}
                            summary={integrationSummary(parts, creds.data)}
                            logo={integrationLogo(parts)}
                            icon={JOB_ICONS[jobOf(parts[0]!).id]}
                            problem={integrationProblem(parts, creds.data)}
                            note={
                              parts.every((p) => p.every_agent)
                                ? "Every agent"
                                : users.length > 0
                                  ? `Used by ${namesOf(users)}`
                                  : "No agent uses it yet"
                            }
                            fix={canWrite ? fixFor(parts[0], title, () => setOpened({ id, changing: true })) : null}
                            open={{ label: "Open", onClick: () => setOpened({ id, changing: false }) }}
                          />
                        );
                      })}
                    </ul>
                  )}
                </AccountFixes>
                <div className="border-t border-line py-3">{steps}</div>
              </ListCard>
            )}
          </RowCards>
        )}
      </FoldSection>

      <FootedDrawer
        open={adding !== null}
        onClose={() => setAdding(null)}
        title={adding === null || adding === "choosing" ? "Add an integration" : jobTitle(adding, eg)}
        description={adding === null || adding === "choosing" ? undefined : jobLine(adding, eg)}
        width="md"
      >
        {adding === "choosing" ? (
          // The drawer's own line is above the first row, so the list draws none of its own.
          <div className="-my-4 *:border-y-0">
            <Chooser label="Things your agents can do">
              {catalogue.map((job) => {
                const unavailable = job.id === "booking" && status.data?.google_calendar === false;
                const again = kinds.has(job.kind) && !REPEATABLE_JOBS.includes(job.id);
                return (
                  <ChooserItem
                    key={job.id}
                    title={jobTitle(job, eg)}
                    description={
                      unavailable
                        ? "Not on your account yet. Ask us from its box on this page."
                        : again
                          ? "You have one. Add another for a different account."
                          : jobLine(job, eg)
                    }
                    icon={<IconTile service={jobLogo(job)} icon={JOB_ICONS[job.id]} />}
                    disabled={unavailable}
                    action={unavailable ? undefined : needsConnecting(job, creds.data) ? "Connect" : "Set up"}
                    onSelect={() => setAdding(job)}
                  />
                );
              })}
            </Chooser>
          </div>
        ) : adding ? (
          <div className="space-y-4">
            <button type="button" className={TEXT_ACTION} onClick={() => setAdding("choosing")}>
              ← All integrations
            </button>
            <IntegrationForm
              kind={adding.kind}
              session={session}
              route="/c/{slug}/integrations"
              takenNames={takenNames}
              fields={null}
              saveLabel="Save"
              onSave={async (halves) => {
                const saved = await save.mutateAsync(halves);
                // Straight on to who may use it: a set-up no agent has does nothing.
                if (saved[0]) setOpened({ id: saved[0].id, changing: false, justMade: true });
              }}
              onDone={() => setAdding(null)}
            />
          </div>
        ) : null}
      </FootedDrawer>

      {openedRow && opened ? (
        <SetupDrawer
          key={openedRow[0]!.id}
          parts={openedRow}
          startChanging={opened.changing}
          justMade={opened.justMade}
          takenNames={takenNames}
          session={session}
          canWrite={canWrite}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </>
  );
}
