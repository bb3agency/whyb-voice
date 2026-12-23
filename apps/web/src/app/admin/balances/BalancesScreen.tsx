"use client";

/**
 * What is left at every outside service we pay for, worst first (D-1169).
 *
 * The face says only what is left, for how long, and what stops. How we know it, the top-up form,
 * the warning levels and the reminders are one tap away, in the service's drawer.
 */

import { useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";

import { identityAnswerPending, useAdminAccess, useAdminMe } from "@/app/admin/access";
import { configHref } from "@/app/admin/ops/config/configSections";
import { BALANCES_READ, BalanceChip } from "@/components/admin/balances";
import { KeepRoom, WaitingTable } from "@/components/arc/waiting";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { FoldPanel } from "@/components/console/foldPanel";
import { PageStack, Panel } from "@/components/console/panel";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import {
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  formatIST,
} from "@/components/ui";
import { callsAtRisk, cannotSayForCalls, daysLeft, inTrouble, lasts, stateSentence, useBalances, type Balances, type ServiceBalance } from "@/lib/api/balances";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { ServiceDrawer } from "./ServiceDrawer";
import { WarningsPanels } from "./WarningsPanels";

const HOW_SURE: Record<Exclude<ServiceBalance["known_by"], "nothing">, string> = {
  read: "Read from them",
  told: "Told by them",
  estimate: "Our estimate",
  typed: "Typed by us",
};

function state(service: ServiceBalance) {
  return service.in_use ? <BalanceChip service={service} /> : <span className="text-meta text-ink-muted">Not in use</span>;
}

/** "Google Gemini is", "Google Gemini and Sarvam are": what holds the calls. */
function stoppedBy(data: Balances): string {
  const names = (data.calls_stopped?.services ?? []).map((key) => data.services.find((s) => s.key === key)?.name ?? key);
  if (names.length === 0) return "the service below is";
  return names.length === 1 ? `${names[0]} is` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are`;
}

/** The sentence over the page: is anything about to stop? */
function verdict(data: Balances) {
  const used = data.services.filter((s) => s.in_use);
  const trouble = used.filter(inTrouble);
  const worst = trouble.find(callsAtRisk) ?? trouble[0];
  const unknown = data.counts.not_known;
  const tail = unknown > 0 ? ` ${unknown} not known.` : "";
  if (data.calls_stopped) return <><b>Calls have stopped.</b>{worst ? ` ${stateSentence(worst)}` : ""}</>;
  if (worst && callsAtRisk(worst)) return <><b>Calls may stop soon.</b> {stateSentence(worst)}</>;
  if (used.length > 0 && unknown === used.length) return <><b>We cannot say.</b> No service has a figure yet.</>;
  const unsure = cannotSayForCalls(used);
  if (unsure) return <><b>{unsure}</b>{worst ? ` ${stateSentence(worst)}` : ""}</>;
  if (worst) return <><b>Nothing has stopped.</b> {stateSentence(worst)}</>;
  if (used.length === 0) return "No outside service is in use yet.";
  return <><b>Nothing is running out.</b>{tail}</>;
}

export function BalancesScreen() {
  const access = useAdminAccess(BALANCES_READ, "see what is left at each service");
  const both = useAdminAccess(BALANCES_READ, "see balances or change your warnings");
  const warn = useAdminAccess("admin:tenants", "change your warnings");
  const identityLoading = identityAnswerPending(useAdminMe());
  const balances = useBalances(!identityLoading && !access.refused);
  const data = balances.data;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const opened = data?.services.find((s) => s.key === openKey) ?? null;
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
      <PageTop
        summaryPending={!access.refused && balances.isPending}
        summary={data ? verdict(data) : null}
      />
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
                what="Balances could not be read."
                note="This does not mean they are fine."
                onRetry={() => void balances.refetch()}
              />
            </Panel>
          ) : (
            <>
              {data.calls_stopped ? (
                <Panel>
                  <NoticeBox tone="stop" role="alert" title={`No calls since ${formatIST(data.calls_stopped.since)}`}>
                    They start again by themselves once {stoppedBy(data)} put right.
                  </NoticeBox>
                </Panel>
              ) : null}
              <Panel>
                {used.length === 0 ? (
                  <EmptyState
                    message="Services appear here once their keys are saved."
                    action={
                      <Link href={configHref("credentials")} className={SECONDARY_BUTTON_SM}>
                        Save a key
                      </Link>
                    }
                  />
                ) : (
                  <ServiceTable label="Outside services" services={used} onOpen={setOpenKey} />
                )}
              </Panel>
              {unused.length > 0 ? (
                <FoldPanel title="Not in use" aside={String(unused.length)} defaultOpen={false}>
                  <ServiceTable label="Services not in use" services={unused} onOpen={setOpenKey} />
                </FoldPanel>
              ) : null}
              {opened ? <ServiceDrawer key={opened.key} service={opened} onClose={() => setOpenKey(null)} /> : null}
            </>
          )}
        </KeepRoom>
      )}
      {identityLoading ? null : <WarningsPanels />}
    </PageStack>
  );
}

function ServiceTable({
  label,
  services,
  onOpen,
}: {
  label: string;
  services: ServiceBalance[];
  onOpen: (key: string) => void;
}) {
  // Most of them stop the same thing. Below a desktop, where the column has no room, that is said
  // once over the list and a row speaks only when its own answer differs.
  const counts = new Map<string, number>();
  for (const s of services) counts.set(s.stops, (counts.get(s.stops) ?? 0) + 1);
  const [usual, times] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const common = times > 1 ? usual : null;
  const columns: DataColumn<ServiceBalance>[] = [
    {
      id: "service",
      header: "Service",
      width: "grow",
      // Below a desktop this cell carries the columns that have no room.
      cell: (s) => (
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{s.name}</p>
            <span className="shrink-0 sm:hidden">{state(s)}</span>
          </div>
          {s.stops === common ? null : (
            <p className="mt-0.5 text-meta font-normal text-ink-muted [overflow-wrap:anywhere] xl:hidden">
              If it runs out: {s.stops}
            </p>
          )}
        </div>
      ),
    },
    { id: "state", header: "State", width: "fit", hideBelow: "sm", card: "none", cell: state },
    {
      id: "left",
      header: "Left",
      align: "right",
      width: "fit",
      card: "block",
      cell: (s) => (
        <div className="max-sm:text-left">
          <p className={`tabular-nums ${s.left_text ? "font-semibold text-ink" : "text-ink-muted"}`}>
            {s.left_text ?? "Not known"}
          </p>
          {s.state !== "out" && lasts(s) ? <p className="text-ink tabular-nums 2xl:hidden">{lasts(s)}</p> : null}
          {s.known_by === "nothing" ? null : s.read_failed_at ? (
            // The last good figure stays, with its age: an empty box would hide what we do know.
            <p className="text-meta text-ink-muted">
              <span className="text-danger">Could not be read.</span>
              {s.as_of ? ` From ${formatIST(s.as_of)}` : ""}
            </p>
          ) : (
            <p className="text-meta text-ink-muted">
              {HOW_SURE[s.known_by]}
              {s.as_of ? `, ${formatIST(s.as_of)}` : ""}
            </p>
          )}
        </div>
      ),
    },
    {
      id: "lasts",
      header: "Lasts",
      width: "fit",
      hideBelow: "2xl", card: "none",
      cell: (s) => <span className={lasts(s) ? "text-ink tabular-nums" : "text-ink-muted"}>{lasts(s) ?? "Not known"}</span>,
    },
    {
      id: "stops",
      header: "If it runs out",
      width: "grow",
      hideBelow: "xl", card: "none",
      cell: (s) => <p className="text-ink-muted first-letter:uppercase [overflow-wrap:anywhere]">{s.stops}</p>,
    },
    {
      id: "actions",
      pin: "right-0",
      header: "Actions",
      width: "fit",
      card: "block",
      cell: (s) => (
        <div className="flex items-center gap-2 sm:justify-end">
          {/* One drawer either way: the set-up steps stand first in it while there are any. */}
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            aria-label={s.setup ? `Set up ${s.name}` : `Details of ${s.name}`}
            onClick={() => onOpen(s.key)}
          >
            {s.setup ? "Set it up" : "Details"}
          </button>
          {s.pay_url ? (
            <a
              href={s.pay_url}
              target="_blank"
              rel="noreferrer"
              className={SECONDARY_BUTTON_SM}
              aria-label={`Pay. ${s.pay_label ?? s.name} (opens in a new tab)`}
            >
              Pay
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          ) : null}
        </div>
      ),
    },
  ];
  return (
    <>
      {common ? (
        <p className="mb-3 text-meta text-ink-muted xl:hidden">
          If one runs out: {common}
          {counts.size > 1 ? ", unless its row says otherwise" : ""}.
        </p>
      ) : null}
      <DataTable label={label} rows={services} getRowId={(s) => s.key} columns={columns} />
    </>
  );
}
