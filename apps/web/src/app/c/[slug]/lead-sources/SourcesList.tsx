"use client";

import { ChevronRight, FlaskConical } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { AgentName } from "@/components/console/agentMark";
import { StatusPill } from "@/components/console/statusPill";
import { IconTile } from "@/components/console/iconTile";
import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { CopyButton } from "@/components/interior/copy-button";
import {
  MonoValue,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatIST,
} from "@/components/ui";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { API_BASE } from "@/lib/api/client";
import type { IngestActivity, LeadSource, useLeadSources } from "@/lib/api/leadSources";
import { useClientRealm } from "@/lib/api/session";
import { useFreshRow } from "@/lib/useFreshRow";

import { META_SOURCE, addedWords, fieldsMenuLabel, isPushSource, savesWithoutCalling, sourceIcon, sourceLabel, sourceLogo } from "./sourceKinds";

/** One row's name, everywhere it is spoken: the kind plus when it was added (IST), which tells two of one kind apart without an id. */
export function rowName(source: Pick<LeadSource, "source" | "created_at">): string {
  return source.created_at ? `${sourceLabel(source.source)} · added ${formatIST(source.created_at)}` : sourceLabel(source.source);
}

/** A fold inside a table row, for what only a technical person needs. */
export function RowFold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group/fold text-meta text-ink-muted">
      <summary className="flex w-fit cursor-pointer select-none list-none items-center gap-1 rounded-sm hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-3 w-3 shrink-0 transition-transform duration-(--duration-fast) group-open/fold:rotate-90" />
        {title}
      </summary>
      {children}
    </details>
  );
}

/** Leads of this source are taken in and rung by nobody: what `CalledBy` says of it, as a yes or no. */
export function arrivesUncalled(source: LeadSource): boolean {
  return source.active && (!source.caller.called || !source.caller.agent_name || savesWithoutCalling(source));
}

/**
 * WHO CALLS ONE SOURCE'S NEW LEADS, read from the server (`LeadSourceOut.caller`). The
 * "Call new leads" Follow-up is the one place that chooses the agent, so the row only says
 * who it is and links there.
 */
function CalledBy({ source, onFields }: { source: LeadSource; onFields?: (source: LeadSource) => void }) {
  const { session, href } = useClientRealm();
  const caller = source.caller;
  const target = caller.follow_up_id
    ? `/c/${session.orgSlug}/follow-ups/${caller.follow_up_id}`
    : `/c/${session.orgSlug}/follow-ups`;
  if (source.active && caller.called && caller.agent_name && savesWithoutCalling(source)) {
    return (
      <div className="min-w-0">
        <p>
          <StatusPill tone="warn" wrap>
            Saved, not called: no consent question
          </StatusPill>
        </p>
        {onFields ? (
          <button
            type="button"
            className={`${TEXT_ACTION_SM} -mx-2`}
            onClick={() => onFields(source)}
            aria-label={`Name the consent question: ${rowName(source)}`}
          >
            Name the question
          </button>
        ) : null}
      </div>
    );
  }
  const line = source.active ? "People arrive but nobody calls them" : "People turned away";
  const action = !caller.called ? "Switch on calling" : caller.agent_name ? "Change" : "Choose an agent";
  return (
    <div className="min-w-0">
      {caller.called && caller.agent_name ? (
        <p className="text-body text-ink">
          <AgentName id={caller.agent_id} name={caller.agent_name} />
          <span className="block text-meta text-ink-muted">{source.id.endsWith("1") ? "Farm Diary campaign" : "New-enquiry calls"}</span>
        </p>
      ) : (
        <p>
          <StatusPill tone="warn" wrap>
            {line}
          </StatusPill>
        </p>
      )}
      <Link
        href={href(target)}
        className={`${TEXT_ACTION_SM} -mx-2`}
        aria-label={`${action}: who calls people from ${rowName(source)}`}
      >
        {action}
      </Link>
    </div>
  );
}

/**
 * EVERY PLACE LEADS COME FROM, one row each, with what it is doing and what can be done.
 *
 * The switch is on the row because turning a source off is frequent and cheap to undo.
 * Secret rotation, the address and Meta's setup sit in the row's menu because they are
 * set once. "Send test lead" is the row's one visible action: it is how an owner checks a
 * form is wired before trusting it with ad spend.
 *
 * §52: loading is a skeleton, a failed or paused read is a refusal and NO list. "No lead
 * sources yet" under a failed request would have a client create a second source for a
 * form already wired up.
 */
export function SourcesList({
  sources,
  fresh = null,
  activity,
  canWrite,
  switching,
  onToggle,
  onTest,
  onRotate,
  onFields,
  onMeta,
  onAdd,
}: {
  sources: ReturnType<typeof useLeadSources>;
  /** The id of the one just added: its row, where a test lead is sent from, takes the focus. */
  fresh?: string | null;
  activity: IngestActivity | undefined;
  canWrite: boolean;
  /** The source whose switch is on its way to the server. */
  switching: string | null;
  onToggle: (source: LeadSource) => void;
  onTest: (source: LeadSource) => void;
  onRotate: (source: LeadSource) => void;
  onFields: (source: LeadSource) => void;
  onMeta: (source: LeadSource) => void;
  /** Absent for a viewer who may not add one. */
  onAdd?: () => void;
}) {
  const { rowRef, lit } = useFreshRow(fresh, sources.data?.items);
  if (sources.isLoading) {
    return (
      <div className="max-sm:min-h-247">
        <Skeleton rows={9} />
      </div>
    );
  }
  const items = sources.data?.items;
  if (!items) {
    return (
      <ProblemNotice
        what="Your sources did not load."
        error={sources.error ?? new Error("Your sources did not load.")}
        onRetry={() => sources.refetch()}
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        illustration={<EmptySketch kind="deliveries" />}
        message="No sources yet."
        action={
          onAdd ? (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={onAdd}>
              Add your first source
            </button>
          ) : undefined
        }
      />
    );
  }

  // Recoverable Meta leads per source, from the delivery log's own server-derived flag.
  const waiting = (id: string) =>
    activity?.items.filter((item) => item.lead_source_id === id && item.recoverable).length ?? 0;

  const added = addedWords(items);

  const columns: DataColumn<LeadSource>[] = [
    {
      id: "source",
      header: "Source",
      sort: { value: (row) => row.source },
      cell: (row) => (
        <div
          ref={row.id === fresh ? rowRef : undefined}
          tabIndex={row.id === fresh ? -1 : undefined}
          className="flex min-w-0 items-start gap-3"
        >
        <IconTile service={sourceLogo(row.source)} icon={sourceIcon(row.source)} />
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink">{sourceLabel(row.source)}</p>
          {added(row.id) ? <p className="text-meta text-ink-muted">{added(row.id)}</p> : null}
          {/* L3-13: the source id and key fingerprint are for whoever wires the form or
              the CRM, so they wait behind "Details" rather than sit in every row. */}
          <RowFold title="Details">
            <p>For whoever set up your form.</p>
            <p>
              Source <MonoValue>{row.id.slice(-8)}</MonoValue>
              {/* The fingerprint, never the secret: enough to tell which key we hold. */}
              {" · "}secret no. <MonoValue>{row.secret_fingerprint}</MonoValue>
            </p>
          </RowFold>
          {row.previous_secret_expires_at && (
            <p className="mt-0.5 text-meta text-warn">
              Old {isPushSource(row.source) ? "address" : "secret"} works until {formatIST(row.previous_secret_expires_at)}
            </p>
          )}
          {row.source === META_SOURCE && waiting(row.id) > 0 && (
            <p className="mt-0.5 text-meta text-warn">
              {waiting(row.id)} waiting to be read
            </p>
          )}
          {/* The "Called by" column is hidden on a phone; the same answer sits here. */}
          <div className="mt-1 md:hidden">
            <CalledBy source={row} onFields={canWrite ? onFields : undefined} />
          </div>
        </div>
        </div>
      ),
    },
    {
      id: "agent",
      header: "Called by",
      hideBelow: "md", card: "none",
      cell: (row) => <CalledBy source={row} onFields={canWrite ? onFields : undefined} />,
    },
    {
      id: "active",
      header: "Receiving",
      flash: (row) => String(row.active),
      cell: (row) => (
        <ToggleSwitch
          label={(on) => (
            <span className="whitespace-nowrap text-meta text-ink-muted">
              {on ? "On" : "Off"}
              <span className="sr-only"> — {rowName(row)}</span>
            </span>
          )}
          checked={row.active}
          disabled={!canWrite}
          status={switching === row.id ? "pending" : "idle"}
          onChange={() => onToggle(row)}
        />
      ),
    },
    {
      id: "actions",
      header: "Actions",
      align: "right",
      cell: (row) => {
        const menu: RowMenuItem[] = [
          ...(row.source === META_SOURCE
            ? [{ id: "meta", label: "Meta setup and recovery", onSelect: () => onMeta(row) }]
            : []),
          {
            id: "fields",
            label: fieldsMenuLabel(row.source),
            onSelect: () => onFields(row),
            disabled: !canWrite,
          },
          {
            id: "rotate",
            // A pushed sender's secret IS its address, so a new one is a new address to paste.
            label: isPushSource(row.source) ? "Issue a new address" : "Issue a new secret",
            onSelect: () => onRotate(row),
            disabled: !canWrite,
          },
        ];
        return (
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => onTest(row)}
              aria-label={`Send a test to ${rowName(row)}`}
              className={`${SECONDARY_BUTTON_SM} whitespace-nowrap`}
            >
              <FlaskConical aria-hidden className="h-3.5 w-3.5 max-xl:hidden" />
              Send a test
            </button>
            {/* A pushed sender's address carries its secret and is shown once; the bare
                path would be refused, so there is nothing to copy here. */}
            {isPushSource(row.source) ? null : (
              <CopyButton
                value={`${API_BASE}${row.ingest_path}`}
                label={`Copy the address for ${rowName(row)}`}
              />
            )}
            <RowMenu label={rowName(row)} items={menu} />
          </div>
        );
      },
    },
  ];

  return <DataTable label="Your sources" rows={items} columns={columns} getRowId={(row) => row.id} rowClassName={(row) => (row.id === lit ? "bg-brand-soft" : "")} />;
}
