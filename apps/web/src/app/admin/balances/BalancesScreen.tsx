"use client";

/**
 * What is left at every outside service we pay for, worst first (D-1169).
 *
 * A row says only what is left and whether it is running out. What stops, how we know it, the top-up
 * form, the warning levels and the reminders are under it.
 */

import Link from "next/link";
import { PowerOff } from "lucide-react";

import { identityAnswerPending, useAdminAccess, useAdminMe } from "@/app/admin/access";
import { configHref } from "@/app/admin/ops/config/configTopics";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { BALANCES_READ } from "@/components/admin/balances";
import { KeepRoom, WaitingTable } from "@/components/arc/waiting";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody } from "@/components/console/rowValue";
import { EmptyState } from "@/components/console/emptyState";
import {
  Disclosure,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { callsAtRisk, cannotSayForCalls, daysLeft, inTrouble, stateSentence, useBalances, type Balances } from "@/lib/api/balances";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { ServiceBody, ServiceRow } from "./ServiceRow";
import { WarningsRows } from "./WarningsRows";

/** "Google Gemini is", "Google Gemini and Sarvam are": what holds the calls. */
function stoppedBy(data: Balances): string {
  const names = (data.calls_stopped?.services ?? []).map((key) => data.services.find((s) => s.key === key)?.name ?? key);
  if (names.length === 0) return "the service below is";
  return names.length === 1 ? `${names[0]} is` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are`;
}

/**
 * What must not wait inside a row: calls that stopped or may soon, and a service calls need that nobody
 * can vouch for. Nothing while the rows say all there is to say.
 */
function Verdict({ data }: { data: Balances }) {
  const used = data.services.filter((s) => s.in_use);
  const trouble = used.filter(inTrouble);
  const worst = trouble.find(callsAtRisk) ?? trouble[0];
  if (data.calls_stopped) {
    return (
      <Panel>
        <NoticeBox tone="stop" role="alert" title={`Calls have stopped. No calls since ${formatIST(data.calls_stopped.since)}`}>
          {worst ? `${stateSentence(worst)} ` : ""}They start again by themselves once {stoppedBy(data)} put right.
        </NoticeBox>
      </Panel>
    );
  }
  if (worst && callsAtRisk(worst)) return <Panel><NoticeBox tone="stop" title="Calls may stop soon">{stateSentence(worst)}</NoticeBox></Panel>;
  if (used.length > 0 && data.counts.not_known === used.length)
    return <Panel><NoticeBox tone="warn" title="We cannot say">No service has a figure yet.</NoticeBox></Panel>;
  const unsure = cannotSayForCalls(used);
  if (unsure) return <Panel><NoticeBox tone="warn" title={unsure}>{worst ? stateSentence(worst) : null}</NoticeBox></Panel>;
  return null;
}

export function BalancesScreen() {
  const access = useAdminAccess(BALANCES_READ, "see what is left at each service");
  const both = useAdminAccess(BALANCES_READ, "see balances or change your warnings");
  const warn = useAdminAccess("admin:tenants", "change your warnings");
  const identityLoading = identityAnswerPending(useAdminMe());
  const balances = useBalances(!identityLoading && !access.refused);
  const data = balances.data;
  const used = data?.services.filter((s) => s.in_use) ?? [];
  const unused = data?.services.filter((s) => !s.in_use) ?? [];

  useCopilotSurface({
    route: "/admin/balances",
    title: "Balances",
    realm: "admin",
    fields: [],
    apply: noFill,
    facts: used.map((s) => ({
      key: s.key,
      label: s.name,
      value: [s.state.replace("_", " "), s.left_text, daysLeft(s)].filter(Boolean).join(", "),
    })),
  });

  return (
    <PageStack>
      {/* One note for the page, whichever of its two halves is closed. */}
      <RestrictionNote
        reason={access.refused ? (warn.refused ? both.reason : access.reason) : warn.refused ? warn.reason : null}
      />
      {access.refused ? null : (
        <KeepRoom name="balances.services" className="gap-(--panel-gap,1.25rem)">
          {balances.isPending ? (
            <Panel>
              <WaitingTable rows={4} label="Reading what is left at each service" />
            </Panel>
          ) : !data ? (
            <Panel>
              <ProblemNotice
                error={balances.error}
                what="Balances did not load."
                note="This does not mean they are fine."
                onRetry={() => void balances.refetch()}
              />
            </Panel>
          ) : (
            <>
              <Verdict data={data} />
              {used.length === 0 ? (
                <Panel>
                  <EmptyState
                    message="Services appear here once their keys are saved."
                    action={
                      <Link href={configHref({ topic: "keys" })} className={SECONDARY_BUTTON_SM}>
                        Save a key
                      </Link>
                    }
                  />
                </Panel>
              ) : null}
              {data.services.length > 0 ? (
                <div className={OPEN_ALL_UNDER}>
                  <FoldGroup rows className={EVEN_ROWS}>
                    {used.map((service) => (
                      <ServiceRow key={service.key} service={service} />
                    ))}
                    {unused.length > 0 ? (
                      <FoldSection id="not-in-use" title="Not in use" tone="settings" icon={PowerOff} value={formatCountOf(unused.length, "service")}>
                        <RowBody>
                          <ul aria-label="Services not in use" className="divide-y divide-line">
                            {unused.map((service) => (
                              <li key={service.key} className="py-2 first:pt-0 last:pb-0">
                                <Disclosure
                                  variant="inline"
                                  headingLevel={3}
                                  title={service.setup ? `${service.name}: set it up` : service.name}
                                  showLabel=""
                                  hideLabel=""
                                >
                                  <ServiceBody service={service} />
                                </Disclosure>
                              </li>
                            ))}
                          </ul>
                        </RowBody>
                      </FoldSection>
                    ) : null}
                  </FoldGroup>
                </div>
              ) : null}
            </>
          )}
        </KeepRoom>
      )}
      {identityLoading ? null : <WarningsRows lowDays={data?.levels.low_days ?? null} />}
    </PageStack>
  );
}
