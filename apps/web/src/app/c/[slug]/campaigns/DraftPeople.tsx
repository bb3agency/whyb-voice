"use client";

import { useState } from "react";

import { StatusPill } from "@/components/console/statusPill";
import { FilterChip, RestrictionNote, formatCount } from "@/components/ui";
import { useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import type { CampaignProgress } from "@/lib/api/campaigns";
import { useContactLists } from "@/lib/api/contactLists";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { FoldSection } from "./FoldSection";
import { JobForms } from "./JobForms";
import { LeaveOut } from "./LeaveOut";
import { ContactResults } from "./ContactResults";
import { ListCheck } from "./ListCheck";
import { AddLists, YourLists } from "./PeopleLists";
import { peopleSectionId } from "./campaignSections";

const STOPPED = "It is stopped. People saved here are called when you start it again.";

export { peopleSectionId };

/**
 * WHO A CAMPAIGN CALLS, in one section (founder, 16 Nov 2026; lists 28 Dec 2026, D-1313): the ways
 * to add a list, the lists themselves, and everybody on the campaign. A list is cleaned and checked
 * before its people are on the campaign (`ListCheck`).
 */
export function DraftPeople({
  slug,
  campaignId,
  maxAttempts,
  nextTry,
  canWrite,
  refusal,
  total,
  status,
  stopped = false,
  live = false,
  plays = false,
}: {
  slug: string;
  campaignId: string;
  maxAttempts: number;
  nextTry: (at: string) => string;
  canWrite: boolean;
  refusal: string | undefined;
  /** People already on the draft. People to call is left out while there are none. */
  total: number;
  status: CampaignProgress["status"];
  /** Stopped: people are still saved, and the note says they are not called. */
  stopped?: boolean;
  /** Running or paused: each person's row follows the calls as they happen. */
  live?: boolean;
  /** Its calls play a message (D-1335), which says the same to everybody. */
  plays?: boolean;
}) {
  const { session } = useClientRealm();
  const add = useWriteAccess(session, "leads:dispatch", "add people");
  const lists = useContactLists(session, campaignId);
  // The list being checked, which stands in place of everything else here until it is left.
  const [open, setOpen] = useState<string | null>(null);
  const [listId, setListId] = useState<string | undefined>();
  const [chosen, setShown] = useState<"lists" | "people" | null>(null);
  // Lists while one waits to be checked or there is nobody yet; else the people.
  const held = lists.isSuccess ? lists.data.lists : null;
  const waiting = held !== null && held.some((list) => list.state !== "ready" || list.ready + list.fix > 0);
  const shown = chosen ?? (waiting || total === 0 ? "lists" : "people");
  const showPeople = (only: string | undefined) => {
    setListId(only);
    setShown("people");
  };
  return (
    <>
    <FoldSection
      title="People"
      tone="add"
      id={peopleSectionId(campaignId)}
      value={total > 0 ? `${formatCount(total)} on the list` : "Nobody yet"}
      done={total > 0}
      // The tab's own work, so it stands open.
      defaultOpen
    >
        {stopped && <p className="mb-3 text-meta text-ink-muted">{STOPPED}</p>}
        {open ? (
          <ListCheck campaignId={campaignId} listId={open} canWrite={canWrite} refusal={refusal} onBack={() => setOpen(null)} />
        ) : (
          <div className="space-y-6">
            {/* Someone who may not add people is told before they prepare a list, not at its end. */}
            {!add.unknown && add.reason ? (
              <RestrictionNote reason={add.reason} />
            ) : (
              <div className="space-y-3">
                {plays ? null : <ScriptDetails campaignId={campaignId} />}
                <AddLists campaignId={campaignId} canWrite={canWrite} refusal={refusal} />
              </div>
            )}
            <JobForms campaignId={campaignId} status={status} />
            {/* Shown when the lists did not load too: their own place says so and tries again. */}
            {(total > 0 || lists.isError || (held !== null && held.length > 0)) && (
              <div className="space-y-4">
                <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
                  <FilterChip label="Lists" count={held === null ? undefined : held.length} active={shown === "lists"} onClick={() => setShown("lists")} />
                  <FilterChip label="Everyone" count={total} active={shown === "people"} onClick={() => showPeople(undefined)} />
                </div>
                {shown === "lists" ? (
                  <YourLists campaignId={campaignId} canWrite={canWrite} refusal={refusal} onOpen={setOpen} onShowPeople={showPeople} />
                ) : (
                  <ContactResults
                    slug={slug}
                    campaignId={campaignId}
                    maxAttempts={maxAttempts}
                    nextTry={nextTry}
                    live={live}
                    canWrite={canWrite}
                    refusal={refusal}
                    listId={listId}
                    onList={setListId}
                    plays={plays}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </FoldSection>
      <LeaveOut campaignId={campaignId} canWrite={canWrite} refusal={refusal} stopped={stopped} />
    </>
  );
}

/**
 * "This script uses: name, village" (W6.2): the list columns the campaign's script speaks,
 * shown before an upload so the owner names the file's columns to match.
 */
function ScriptDetails({ campaignId }: { campaignId: string }) {
  const { session } = useClientRealm();
  const details = useCampaignWorkspace(session, campaignId).data?.script_details ?? [];
  if (details.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-meta text-ink-muted">This script uses:</span>
      <ul aria-label="Details the script uses" className="flex flex-wrap gap-1.5">
        {details.map((detail) => (
          <li key={detail}>
            <StatusPill>{detail}</StatusPill>
          </li>
        ))}
      </ul>
      <span className="text-meta text-ink-muted">Name your columns the same.</span>
    </div>
  );
}
