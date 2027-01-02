"use client";

import { ChevronRight, Link2, PhoneOff } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentMark } from "@/components/console/agentMark";
import { turnOf } from "@/components/console/lightCards";
import { IconTile } from "@/components/console/iconTile";
import { RowMenu, type RowMenuItem } from "@/components/arc/menu";
import { SECONDARY_BUTTON_SM, ToggleSwitch, formatCount, formatIST } from "@/components/ui";
import type { IngestActivity, LeadSource } from "@/lib/api/leadSources";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useFreshRow } from "@/lib/useFreshRow";

import { FormMark, formName } from "../campaigns/formParts";
import { arrivalsOf, waitingToBeRead, type Arrivals } from "./sourceArrivals";
import { META_SOURCE, addedWords, fieldsMenuLabel, hasFixedFields, readFromSheet, savesWithoutCalling, secretInAddress, sourceIcon, sourceLogo } from "./sourceKinds";

/** One source's name, everywhere it is spoken: the kind plus when it was added (IST), which tells two of one kind apart without an id. */
export function rowName(source: Pick<LeadSource, "source" | "created_at" | "name">): string {
  const called = formName(source);
  return source.created_at ? `${called} · added ${formatIST(source.created_at)}` : called;
}

/** Leads of this source are taken in and rung by nobody: what `CalledBy` says of it, as a yes or no. */
export function arrivesUncalled(source: LeadSource): boolean {
  return source.active && (!source.caller.called || !source.caller.agent_name || savesWithoutCalling(source));
}

/** What the linked campaign does with them, as it stands now: only a running one calls anybody. */
function campaignCalls(source: LeadSource): string {
  const agent = source.caller.agent_name;
  if (!source.active) return `${agent} calls them when it is on`;
  if (source.campaign_status === "draft" || source.campaign_status === "scheduled") return `${agent} calls them once it starts`;
  if (source.campaign_status === "paused") return "Stopped for now, so they wait";
  return `${agent} calls them`;
}

const SIDE = "flex min-w-0 items-center gap-2.5";

/**
 * WHO CALLS ONE SOURCE'S NEW PEOPLE, read from the server (`LeadSourceOut.caller`), as the side of the
 * card that opens where it is chosen. The "Call new leads" Follow-up is the one place that chooses the
 * agent; a form linked to a campaign is that campaign's alone and opens its People.
 */
function WhoCalls({ source, onFields }: { source: LeadSource; onFields?: (source: LeadSource) => void }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const { caller } = source;
  // Linked to a campaign that takes nobody from a form now, its people are the account's to call.
  const campaignId = caller.chosen_by === "campaign" ? source.campaign_id : null;
  const face = (mark: ReactNode, name: string, under: string, warn = false) => (
    <>
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
        <span className={`block text-meta [overflow-wrap:anywhere] ${warn ? "text-warn" : "text-ink-muted"}`}>{under}</span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
    </>
  );
  const press = `${SIDE} press -m-1.5 rounded-lg p-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`;
  const nobody = (
    <span aria-hidden data-place="rose" className="grid size-9 shrink-0 place-items-center rounded-full bg-(--place-tint) text-(--place)">
      <PhoneOff className="size-4.5" />
    </span>
  );
  if (source.active && caller.called && caller.agent_name && savesWithoutCalling(source)) {
    const words = face(nobody, "Saved, not called", "Name the question", true);
    return onFields ? (
      <button type="button" className={`${press} w-full`} onClick={() => onFields(source)} aria-label={`Name the consent question: ${rowName(source)}`}>
        {words}
      </button>
    ) : (
      <div className={SIDE}>{words}</div>
    );
  }
  const called = caller.called && caller.agent_name;
  const agent = <AgentMark id={caller.agent_id} name={caller.agent_name} size="lg" />;
  const action = campaignId ? "Open the campaign" : called ? "Change" : caller.called ? "Choose an agent" : "Switch on calling";
  const where = campaignId
    ? `campaigns/${campaignId}?tab=people`
    : caller.follow_up_id
      ? `follow-ups/${caller.follow_up_id}`
      : "follow-ups";
  return (
    <Link
      href={href(`/c/${session.orgSlug}/${where}`)}
      aria-label={`${action}: who calls ${own.people} from ${rowName(source)}`}
      className={press}
    >
      {!called
        ? face(nobody, "Nobody calls them", action, true)
        : campaignId
          ? face(agent, source.campaign_name ?? "One campaign", campaignCalls(source))
          : face(agent, caller.agent_name ?? "", source.active ? "Calls them" : "Calls them when it is on")}
    </Link>
  );
}

/** What came, large: the one number an owner looks for. Off, nothing comes, and it says so instead. */
function Came({ source, arrivals }: { source: LeadSource; arrivals: Arrivals | null }) {
  const own = useOwnWords();
  const say = (figure: string, under: string, more?: string) => (
    <>
      <p className="text-[1.625rem] leading-8 text-ink tabular-nums">{figure}</p>
      <p className="text-meta text-ink-muted">{under}</p>
      {more ? <p className="text-meta font-semibold text-brand-strong">{more}</p> : null}
    </>
  );
  // Nobody is turned away from a sheet: what came meanwhile is read once it is on.
  if (!source.active) return say("Off", readFromSheet(source) ? "Not read for now" : `New ${own.people} turned away`);
  if (!arrivals) return say("—", "Not counted yet");
  if ("last" in arrivals) return say("Last", arrivals.last);
  return say(formatCount(arrivals.week), "This week", arrivals.today > 0 ? `${formatCount(arrivals.today)} today` : undefined);
}

/**
 * EVERY PLACE NEW PEOPLE COME FROM, a card each: how many came, who calls them, and its switch.
 *
 * The switch is on the card because turning a source off is frequent and cheap to undo. Field names,
 * a new secret, Meta's setup and deleting it sit in its menu because they are rare, and what a
 * developer needs behind "Address". "Send a test" is how an owner checks a form is wired before
 * trusting it with ad spend.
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
  onAddress,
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
  onAddress: (source: LeadSource) => void;
}) {
  const { rowRef, lit } = useFreshRow(fresh, items);
  const added = addedWords(items);
  return (
    <ul aria-label="Your sources" className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {items.map((source, at) => {
        const place = turnOf(at);
        const name = rowName(source);
        const waiting = waitingToBeRead(activity, source.id);
        const menu: RowMenuItem[] = [
          ...(source.source === META_SOURCE
            ? [{ id: "meta", label: "Meta setup and recovery", onSelect: () => onMeta(source) }]
            : []),
          // A source whose fields are fixed, and whose people a campaign calls, has nothing to choose there.
          ...(hasFixedFields(source.source) && source.campaign_id
            ? []
            : [{ id: "fields", label: fieldsMenuLabel(source.source), onSelect: () => onFields(source), disabled: !canWrite }]),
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
            data-place={place}
            className={`flex min-w-0 flex-col rounded-[1.125rem] p-3 transition-shadow duration-(--duration-fast) sm:p-3.5 ${source.active ? "bg-(--place-tint)" : "bg-surface-muted"} ${source.id === lit ? "ring-2 ring-brand" : ""}`}
          >
            <div
              ref={source.id === fresh ? rowRef : undefined}
              tabIndex={source.id === fresh ? -1 : undefined}
              className="flex min-w-0 items-center gap-2.5 rounded-sm px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {readFromSheet(source) ? (
                <FormMark kind="google_form" />
              ) : (
                <IconTile service={sourceLogo(source.source)} icon={sourceIcon(source.source)} place={source.active ? place : undefined} className="border-transparent" />
              )}
              <div className="min-w-0 flex-1">
                <h3 className={`text-body font-semibold [overflow-wrap:anywhere] ${source.active ? "text-(--place)" : "text-ink"}`}>{formName(source)}</h3>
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
                <RowMenu label={name} items={menu} className="-mr-1" />
              </div>
            </div>
            <div className="mt-3 flex flex-1 items-center gap-3.5 rounded-[0.9375rem] bg-surface px-3.5 py-3.5">
              <div className="w-[5.25rem] shrink-0">
                <Came source={source} arrivals={arrivalsOf(activity, source.id)} />
              </div>
              <div className="min-w-0 flex-1 self-stretch border-l border-line pl-3.5 [&>*]:h-full">
                <WhoCalls source={source} onFields={canWrite ? onFields : undefined} />
              </div>
            </div>
            {source.previous_secret_expires_at ? (
              <p className="mt-2 px-1 text-meta text-warn">
                Old {secretInAddress(source) ? "address" : "secret"} works until {formatIST(source.previous_secret_expires_at)}
              </p>
            ) : null}
            {source.source === META_SOURCE && waiting > 0 ? (
              <p className="mt-2 px-1 text-meta text-warn">{waiting} waiting to be read</p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2 px-1">
              <button type="button" disabled={!canWrite} onClick={() => onTest(source)} aria-label={`Send a test to ${name}`} className={SECONDARY_BUTTON_SM}>
                Send a test
              </button>
              {readFromSheet(source) ? null : (
                <button type="button" onClick={() => onAddress(source)} aria-label={`Address of ${name}`} className={SECONDARY_BUTTON_SM}>
                  <Link2 aria-hidden className="size-3.5" />
                  Address
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
