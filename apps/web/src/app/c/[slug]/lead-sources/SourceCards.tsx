"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentName } from "@/components/console/agentMark";
import { StatusPill } from "@/components/console/statusPill";
import { IconTile } from "@/components/console/iconTile";
import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { CopyButton } from "@/components/interior/copy-button";
import {
  MonoValue,
  ToggleSwitch,
  formatIST,
} from "@/components/ui";
import { TEXT_ACTION, TEXT_ACTION_SM } from "@/components/console/section";
import { API_BASE } from "@/lib/api/client";
import type { IngestActivity, LeadSource } from "@/lib/api/leadSources";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useFreshRow } from "@/lib/useFreshRow";

import { FormMark, formName } from "../campaigns/formParts";
import { arrivalWords, waitingToBeRead } from "./sourceArrivals";
import { META_SOURCE, addedWords, fieldsMenuLabel, readFromSheet, savesWithoutCalling, secretInAddress, sourceIcon, sourceLogo } from "./sourceKinds";

/** One source's name, everywhere it is spoken: the kind plus when it was added (IST), which tells two of one kind apart without an id. */
export function rowName(source: Pick<LeadSource, "source" | "created_at" | "name">): string {
  const called = formName(source);
  return source.created_at ? `${called} · added ${formatIST(source.created_at)}` : called;
}

/** A fold inside a card or a row, for what only a technical person needs. */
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

const CALLER = "flex min-w-0 flex-col items-start";

/**
 * WHO CALLS ONE SOURCE'S NEW PEOPLE, read from the server (`LeadSourceOut.caller`). The "Call new
 * leads" Follow-up is the one place that chooses the agent, so the card only says who it is and links
 * there. A form linked to a campaign is that campaign's alone: the card names it and opens its People.
 */
function CalledBy({
  source,
  onFields,
}: {
  source: LeadSource;
  onFields?: (source: LeadSource) => void;
}) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const { caller } = source;
  const named = caller.called && caller.agent_name;
  if (source.active && named && savesWithoutCalling(source)) {
    return (
      <div className={CALLER}>
        <StatusPill tone="warn" wrap>
          Saved, not called: no consent question
        </StatusPill>
        {onFields ? (
          <button
            type="button"
            className={`${TEXT_ACTION_SM} -ml-2`}
            onClick={() => onFields(source)}
            aria-label={`Name the consent question: ${rowName(source)}`}
          >
            Name the question
          </button>
        ) : null}
      </div>
    );
  }
  const campaign = source.campaign_id ? { id: source.campaign_id, name: source.campaign_name } : null;
  const action = campaign ? "Open the campaign" : !caller.called ? "Switch on calling" : caller.agent_name ? "Change" : "Choose an agent";
  const change = campaign
    ? `campaigns/${campaign.id}?tab=people`
    : caller.follow_up_id
      ? `follow-ups/${caller.follow_up_id}`
      : "follow-ups";
  return (
    <div className={CALLER}>
      {!source.active ? (
        <p className="text-body text-ink-muted">{`Off: new ${own.people} are turned away`}</p>
      ) : named ? (
        <p className="text-body text-ink">
          <AgentName id={caller.agent_id} name={caller.agent_name ?? ""} /> calls them
        </p>
      ) : (
        <StatusPill tone="warn" wrap>
          {`${own.People} arrive but nobody calls them`}
        </StatusPill>
      )}
      {campaign?.name ? <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{campaign.name}</p> : null}
      <Link
        href={href(`/c/${session.orgSlug}/${change}`)}
        className={`${TEXT_ACTION_SM} -ml-2`}
        aria-label={`${action}: who calls ${own.people} from ${rowName(source)}`}
      >
        {action}
      </Link>
    </div>
  );
}

/**
 * EVERY PLACE NEW PEOPLE COME FROM, one card each, with what it is doing and what can be done.
 *
 * The switch is on the card because turning a source off is frequent and cheap to undo. Field names,
 * a new secret and Meta's setup sit in its menu because they are set once, and the address behind
 * "Details". "Send a test" is its one visible action: it is how an owner checks a form is wired
 * before trusting it with ad spend.
 */
export function SourceCards({
  items,
  fresh = null,
  activity,
  canWrite,
  switching,
  onToggle,
  onTest,
  onRotate,
  onFields,
  onMeta,
  onDelete,
}: {
  items: readonly LeadSource[];
  /** The id of the one just added: its card, where a test is sent from, takes the focus. */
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
  onDelete: (source: LeadSource) => void;
}) {
  const { rowRef, lit } = useFreshRow(fresh, items);
  const added = addedWords(items);
  return (
    <ul aria-label="Your sources" className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {items.map((source) => {
        const name = rowName(source);
        const waiting = waitingToBeRead(activity, source.id);
        const arrivals = arrivalWords(activity, source.id);
        const menu: RowMenuItem[] = [
          ...(source.source === META_SOURCE
            ? [{ id: "meta", label: "Meta setup and recovery", onSelect: () => onMeta(source) }]
            : []),
          { id: "fields", label: fieldsMenuLabel(source.source), onSelect: () => onFields(source), disabled: !canWrite },
          ...(readFromSheet(source)
            ? []
            : [
                {
                  id: "rotate",
                  label: secretInAddress(source) ? "Issue a new address" : "Issue a new secret",
                  onSelect: () => onRotate(source),
                  disabled: !canWrite,
                },
              ]),
          { id: "delete", label: "Delete source", tone: "danger", separated: true, onSelect: () => onDelete(source), disabled: !canWrite },
        ];
        return (
          <li
            key={source.id}
            className={`flex min-w-0 flex-col rounded-[1.125rem] border bg-surface p-4 transition-shadow duration-(--duration-fast) sm:p-4.5 ${source.id === lit ? "border-brand ring-1 ring-brand" : "border-line"}`}
          >
            <div
              ref={source.id === fresh ? rowRef : undefined}
              tabIndex={source.id === fresh ? -1 : undefined}
              className="flex min-w-0 items-start gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {readFromSheet(source) ? <FormMark kind="google_form" /> : <IconTile service={sourceLogo(source.source)} icon={sourceIcon(source.source)} />}
              <div className="min-w-0 flex-1">
                <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{formName(source)}</h3>
                {arrivals ? <p className="text-meta text-ink-muted">{arrivals}</p> : null}
                {added(source.id) ? <p className="text-meta text-ink-muted">{added(source.id)}</p> : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <ToggleSwitch
                  label={(on) => <span className="sr-only">{`${on ? "On" : "Off"}: ${name}`}</span>}
                  checked={source.active}
                  disabled={!canWrite}
                  status={switching === source.id ? "pending" : "idle"}
                  onChange={() => onToggle(source)}
                />
                <RowMenu label={name} items={menu} className="-mr-2" />
              </div>
            </div>
            {source.previous_secret_expires_at ? (
              <p className="mt-2 text-meta text-warn">
                Old {secretInAddress(source) ? "address" : "secret"} works until {formatIST(source.previous_secret_expires_at)}
              </p>
            ) : null}
            {source.source === META_SOURCE && waiting > 0 ? (
              <p className="mt-2 text-meta text-warn">{waiting} waiting to be read</p>
            ) : null}
            <div className="mt-3.5 flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-line pt-3">
              <div className="min-w-0 flex-1 basis-40">
                <CalledBy source={source} onFields={canWrite ? onFields : undefined} />
              </div>
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => onTest(source)}
                aria-label={`Send a test to ${name}`}
                className={`${TEXT_ACTION} -my-1 shrink-0 whitespace-nowrap`}
              >
                Send a test
                <ChevronRight aria-hidden className="size-4" />
              </button>
            </div>
            {readFromSheet(source) ? null : (
              <div className="mt-auto pt-2">
                {/* The id, the address and the key's fingerprint are for whoever wires the form or the CRM. */}
                <RowFold title="Details">
                  <p>For whoever set up your form.</p>
                  {/* A pushed sender's address carries its secret and is shown once; the bare path would be
                      refused, so there is nothing to copy here. */}
                  {secretInAddress(source) ? null : (
                    <p className="flex items-center gap-1">
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        Address <MonoValue>{`${API_BASE}${source.ingest_path}`}</MonoValue>
                      </span>
                      <CopyButton value={`${API_BASE}${source.ingest_path}`} label={`Copy the address for ${name}`} />
                    </p>
                  )}
                  <p>
                    Source <MonoValue>{source.id.slice(-8)}</MonoValue>
                    {/* The fingerprint, never the secret: enough to tell which key we hold. */}
                    {" · "}secret no. <MonoValue>{source.secret_fingerprint}</MonoValue>
                  </p>
                </RowFold>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
