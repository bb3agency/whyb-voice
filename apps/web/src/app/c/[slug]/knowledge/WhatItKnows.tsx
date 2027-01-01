"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";

import { SearchField } from "@/components/arc/search-field";
import { EmptyState } from "@/components/console/emptyState";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount, formatCountOf } from "@/components/ui";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useWriteAccess, type WriteAccess } from "@/lib/api/hooks";
import { useKbNotes, useKbUploads, type KbUpload } from "@/lib/api/kb";
import { useKbSites } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import { useKnows, type Fact } from "@/lib/api/teach";
import { useBusinessCapabilities } from "@/lib/businessCapabilities";
import { useHeldRows } from "@/lib/useHeldRows";

import { AgentScripts } from "./AgentScripts";
import { CallerCards, ToldBar, cardsFound } from "./CallerCards";
import { PartHead } from "./cards";
import { FirstWays, type TeachWay } from "./FirstDay";
import { FindByMeaning, StillInScripts } from "./KnowledgeNotices";
import { OwnFacts, PinnedFacts } from "./OwnWords";
import { SourceCards, waitingForOwner } from "./SourceCards";
import { factTopics } from "./TeachBox";
import { TopBand } from "./TopBand";
import { ANCHORS, knowledgeTally, profileCount, tallyParts, type KnowledgeTally } from "./tally";
import { WhoCanAdd } from "./permissions";

const matches = (query: string, ...values: (string | null | undefined)[]): boolean => {
  const q = query.trim().toLocaleLowerCase();
  return !q || values.some((value) => value?.toLocaleLowerCase().includes(q));
};

/**
 * Every read the page is made of. `counted` once all of them have answered: until then no figure that
 * adds them up is said, and nothing is called empty.
 */
function useEverything() {
  const session = useClientSession();
  const knows = useKnows(session);
  const uploads = useKbUploads(session);
  const sites = useKbSites(session);
  const notes = useKbNotes(session);
  const profile = useBusinessProfile(session);
  const counted = Boolean(knows.data && uploads.data && sites.data && notes.data && profile.data);
  const nothing =
    counted &&
    knows.data!.facts.length === 0 &&
    !uploads.data!.some((u) => u.review_state !== "archived") &&
    sites.data!.length === 0 &&
    notes.data!.notes.length === 0 &&
    profileCount(profile.data) === 0;
  return { knows, uploads, sites, notes, profile, counted, nothing };
}

/**
 * EVERYTHING THE AGENTS HAVE BEEN GIVEN, as an owner would look for it: what wants them now, what
 * callers ask first, their own words, their files and website, and how much that is in all. Every agent
 * shares all of it (D-689), so nothing here names one but the chat that tries it.
 *
 * Each read keeps its own honesty: one that failed gets its refusal, never an "empty" claim about what
 * was sent, and takes only its own part of the page with it.
 */
export function WhatItKnows({
  canWrite,
  curation,
  teaching,
  onAnswer,
  onTeach,
  onFirstDay,
}: {
  canWrite: boolean;
  /** Whether this person may change who adds here. */
  curation: WriteAccess;
  /** The teaching card stands open over this, with every way in on it. */
  teaching: boolean;
  /** Opens the questions. */
  onAnswer: () => void;
  /** Opens the teaching card on one way to add. */
  onTeach: (way: TeachWay) => void;
  /** Told whether the page stands as it does on the day nothing has been given. */
  onFirstDay: (first: boolean) => void;
}) {
  const { knows, uploads, sites: sitesRead, notes: notesRead, profile, counted, nothing } = useEverything();
  const canChange = useWriteAccess(useClientSession(), "org:manage", "change your business details").allowed;
  const [typed, setTyped] = useState("");
  // The box shows each letter at once; up to 300 facts under it follow when there is time.
  const query = useDeferredValue(typed);
  const filtered = query.trim() !== "";
  const topics = factTopics(useBusinessCapabilities()).join(", ");
  // The form to pin a fact, held here: a search that empties the card must not close it.
  const [pinningNew, setPinningNew] = useState(false);
  const [allSources, setAllSources] = useState(false);

  const pinned = useMemo(() => knows.data?.facts.filter((f) => f.pinned) ?? [], [knows.data]);
  const other = useMemo(() => knows.data?.facts.filter((f) => !f.pinned) ?? [], [knows.data]);
  const factId = (f: Fact) => f.id;
  // Search or a later read may leave out a fact somebody is rewriting; its row stays.
  const pinnedRows = useHeldRows(pinned.filter((f) => matches(query, f.text, f.question)), factId);
  const otherRows = useHeldRows(other.filter((f) => matches(query, f.text, f.question)), factId);

  // A replaced version is history: the version that took its place is the card.
  const current = useMemo(() => uploads.data?.filter((u) => u.review_state !== "archived") ?? [], [uploads.data]);
  const files = current.filter((u) => u.source_kind !== "url");
  const links = current.filter((u) => u.source_kind === "url");
  // A website's pages are on the website's own page. While the websites are not known, each stands alone.
  const sites = sitesRead.data ?? [];
  const alone = links.filter((u) => !sites.some((site) => site.id === u.site_id));
  const notes = notesRead.data?.notes ?? [];

  useLanding(knows.isPending || uploads.isPending || sitesRead.isPending || notesRead.isPending, () => setAllSources(true));
  useEffect(() => onFirstDay(nothing && canWrite), [onFirstDay, nothing, canWrite]);

  if (knows.isLoading) {
    return (
      <Panel>
        <Skeleton rows={8} label="Loading what your agents know" />
      </Panel>
    );
  }

  if (nothing && profile.data) {
    return (
      <div className="@container space-y-3">
        {canWrite ? (
          <div hidden={teaching}>
            <FirstWays onTeach={onTeach} />
          </div>
        ) : null}
        <PartHead title="What callers ask first" end={<ToldBar profile={profile.data} />}>
          {canChange ? "Or answer these one by one." : "The account owner answers these."}
        </PartHead>
        <CallerCards profile={profile.data} query="" canChange={canChange} />
        <FindByMeaning />
        <WhoCanAdd write={curation} />
      </div>
    );
  }

  const ofUpload = (u: KbUpload) => matches(query, u.name, u.filename, u.source_url);
  const shownFiles = files.filter(ofUpload);
  const shownAlone = alone.filter(ofUpload);
  const shownSites = sites.filter(
    (site) => matches(query, site.host, site.home_url) || links.some((u) => u.site_id === site.id && ofUpload(u)),
  );
  const shownNotes = notes.some((n) => matches(query, n.name)) ? notes : [];
  const shownSources = shownFiles.length + shownAlone.length + shownSites.length + shownNotes.length;
  const anySource = files.length + links.length + sites.length + notes.length > 0;
  const shown = pinnedRows.rows.length + otherRows.rows.length + shownSources + cardsFound(profile.data, query);

  // A re-read that failed after the list arrived keeps it (it was true when read).
  const uploadsFailed = !uploads.isLoading && !uploads.data;
  const sitesFailed = !sitesRead.isLoading && !sitesRead.data;
  const notesFailed = !notesRead.isLoading && !notesRead.data;
  const waiting =
    uploads.data && sitesRead.data && notesRead.data
      ? waitingForOwner({ alone: [...files, ...alone], sites, links, notes: notesRead.data.notes })
      : uploadsFailed || sitesFailed || notesFailed
        ? ("failed" as const)
        : undefined;
  const tally = knowledgeTally({
    pinned: pinned.length,
    facts: knows.data?.facts_state === "live" ? other.length : 0,
    profile: profile.data,
    files,
    links,
    notes: notes.filter((n) => n.state === "in_use").length,
  });
  const searchBox = (
    <SearchField
      label="Search what your agents know"
      hideLabel
      value={typed}
      onValueChange={setTyped}
      placeholder="Search what they know"
      className="w-full sm:w-68 sm:pr-0"
    />
  );

  return (
    <div className="@container space-y-3">
      {/* Kept while a search lasts: a chat begun in it is not thrown away. */}
      <div hidden={filtered} className="space-y-3">
        <TopBand profile={profile.data} waiting={waiting} canWrite={canWrite} onAnswer={onAnswer} />
        <StillInScripts />
        <FindByMeaning />
      </div>

      <PartHead title="What callers ask, and what they hear" end={searchBox}>
        Change it once, and every agent says it.
      </PartHead>
      {filtered && shown === 0 ? (
        <Panel>
          <EmptyState
            variant="filtered"
            align="start"
            className="py-0"
            message="Nothing matches your search."
            onClear={() => setTyped("")}
            clearLabel="Clear the search"
          />
        </Panel>
      ) : null}
      {!profile.data || profile.error ? (
        <Panel>
          {profile.isLoading ? (
            <Skeleton rows={8} label="Loading your business details" />
          ) : (
            <ProblemNotice
              what={profile.data ? "Your business details did not load again." : "Your business details did not load."}
              note={profile.data ? "What is below is from a moment ago." : undefined}
              error={profile.error ?? new Error("No answer yet.")}
              onRetry={() => void profile.refetch()}
            />
          )}
        </Panel>
      ) : null}
      {profile.data ? <CallerCards profile={profile.data} query={query} canChange={canChange} /> : null}

      {filtered && pinnedRows.rows.length + otherRows.rows.length === 0 && !pinningNew ? null : (
        <>
          <PartHead title="In your own words" />
          {knows.error ? (
            <Panel>
              <ProblemNotice
                what={knows.data ? "Your facts did not load again." : "Your facts did not load."}
                note={knows.data ? "What is below is from a moment ago." : undefined}
                error={knows.error}
                onRetry={() => void knows.refetch()}
              />
            </Panel>
          ) : null}
          {knows.data ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {filtered && pinnedRows.rows.length === 0 && !pinningNew ? null : (
                <PinnedFacts
                  facts={pinnedRows.rows}
                  all={pinned}
                  canWrite={canWrite}
                  filtered={filtered}
                  notYetOn={knows.data.pinned_not_yet_on}
                  topics={topics}
                  onHold={pinnedRows.hold}
                  adding={pinningNew}
                  onAdding={setPinningNew}
                />
              )}
              {filtered && otherRows.rows.length === 0 ? null : (
                <OwnFacts
                  facts={otherRows.rows}
                  total={other.length}
                  state={knows.data.facts_state}
                  inDetails={profile.data ? profile.data.facts.length : null}
                  canWrite={canWrite}
                  filtered={filtered}
                  onHold={otherRows.hold}
                />
              )}
            </div>
          ) : null}
        </>
      )}

      {filtered && shownSources === 0 && !uploadsFailed ? null : (
        <section id={ANCHORS.files} aria-label="Files and website" className="scroll-mt-24">
          <PartHead
            title="Files and website"
            end={
              canWrite && !filtered ? (
                <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={() => onTeach("file")}>
                  <Plus aria-hidden className="h-4 w-4" />
                  Add a file or website
                </button>
              ) : undefined
            }
          >
            We read them. Agents look things up in them during a call.
          </PartHead>
          <div className="space-y-3">
            {uploadsFailed || uploads.error ? (
              <Panel>
                <ProblemNotice
                  what={uploads.data ? "Your files and links did not load again." : "Your files and links did not load."}
                  note={uploads.data ? "The list below is from a moment ago." : undefined}
                  error={uploads.error ?? new Error("No answer yet.")}
                  onRetry={() => void uploads.refetch()}
                />
              </Panel>
            ) : null}
            {sitesFailed || sitesRead.error ? (
              <Panel>
                <ProblemNotice
                  what={sitesRead.data ? "Your websites did not load again." : "Your websites did not load."}
                  note={sitesRead.data ? "The list below is from a moment ago." : undefined}
                  error={sitesRead.error ?? new Error("No answer yet.")}
                  onRetry={() => void sitesRead.refetch()}
                />
              </Panel>
            ) : null}
            {notesFailed || notesRead.error ? (
              <Panel>
                <ProblemNotice
                  what={notesRead.data ? "Your notes did not load again." : "Your notes did not load."}
                  error={notesRead.error ?? new Error("No answer yet.")}
                  onRetry={() => void notesRead.refetch()}
                />
              </Panel>
            ) : null}
            {uploads.isLoading || (sitesRead.isLoading && links.some((u) => u.site_id)) ? (
              <Panel>
                <Skeleton rows={3} label="Loading your files and links" />
              </Panel>
            ) : anySource ? (
              <SourceCards
                files={shownFiles}
                sites={shownSites}
                alone={shownAlone}
                links={links}
                notes={shownNotes}
                canWrite={canWrite}
                all={allSources}
                onAll={setAllSources}
                searching={filtered}
              />
            ) : uploads.data && !uploads.error ? (
              <p className="text-body text-ink-muted">A price list, a menu or your website shows here.</p>
            ) : null}
          </div>
        </section>
      )}

      {filtered ? null : (
        <>
          {counted && tally.total > 0 ? <TallyCard tally={tally} onPress={() => setAllSources(true)} /> : null}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <AgentScripts />
            <WhoCanAdd write={curation} />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * A link to one part of the page, from elsewhere or from the tally: brought into view once it is drawn,
 * as the browser's own jump comes before there is anything to land on.
 */
function useLanding(waiting: boolean, showAll: () => void) {
  const latest = useRef(showAll);
  latest.current = showAll;
  const land = useCallback(() => {
    const id = window.location.hash.slice(1);
    if (!Object.values<string>(ANCHORS).includes(id)) return;
    // Web pages may stand past the first cards.
    if (id === ANCHORS.links) latest.current();
    window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: "start" }));
  }, []);
  useEffect(() => {
    if (waiting) return undefined;
    land();
    window.addEventListener("hashchange", land);
    return () => window.removeEventListener("hashchange", land);
  }, [waiting, land]);
}

/** How much all of it is, in its parts. They add up to the figure, and each leads to where it came from. */
function TallyCard({ tally, onPress }: { tally: KnowledgeTally; onPress: () => void }) {
  const parts = tallyParts(tally);
  return (
    <section aria-label="How much your agents know" className="flex flex-col gap-x-8 gap-y-3.5 rounded-[1.125rem] border border-line bg-surface p-4 sm:p-4.5 md:flex-row md:items-center">
      <div className="shrink-0">
        <p className="text-figure tabular-nums text-ink">{formatCountOf(tally.total, "thing")}</p>
        <p className="text-body text-ink-muted">All your agents share them</p>
      </div>
      <div className="min-w-0 flex-1">
        <div aria-hidden className="flex h-3.5 gap-1 overflow-hidden rounded-full">
          {parts.map((part) => (
            <span key={part.label} data-place={part.place} className="min-w-1.5 rounded-[3px] bg-(--place)" style={{ flexGrow: part.count, flexBasis: 0 }} />
          ))}
        </div>
        <ul aria-label="Where it came from" className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 touch:gap-y-0">
          {parts.map((part) => (
            <li key={part.label} data-place={part.place}>
              <a
                href={`#${part.anchor}`}
                onClick={onPress}
                className="inline-flex items-center gap-2 rounded-sm text-body text-ink underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 touch:min-w-11"
              >
                <span aria-hidden className="size-2.5 rounded-[3px] bg-(--place)" />
                {part.label} <b className="font-semibold tabular-nums">{formatCount(part.count)}</b>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
