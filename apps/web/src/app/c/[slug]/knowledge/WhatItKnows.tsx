"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, FileText, Link2, MessageCircleQuestion, Pin, StickyNote } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { SearchField } from "@/components/arc/search-field";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { OPEN_ROW_QUIET } from "@/components/console/openRowQuiet";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatCountOf,
  type NoticeTone,
} from "@/components/ui";
import { useFormValidation } from "@/components/formValidation";
import { useBusinessProfile, type BusinessProfile } from "@/lib/api/businessProfile";
import { useKbUploads, type KbUpload, type useKbNotes } from "@/lib/api/kb";
import { useKbSites, type SiteOut } from "@/lib/api/knowledgeReading";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { PRICES_QUESTION } from "@/lib/api/teachQuestions";
import { useBusinessCapabilities } from "@/lib/businessCapabilities";
import { FACT_MAX_CHARS, FACT_QUESTION_MAX_CHARS } from "@/lib/textLimits";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import {
  useAddFact,
  useEditFact,
  useKnows,
  useRemoveFact,
  useReorderPinned,
  type Fact,
  type PinnedNotYetOn,
} from "@/lib/api/teach";
import { useHeldRows } from "@/lib/useHeldRows";
import { useDirtyReport, useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { EVEN_ROWS } from "@/components/console/rowValue";
import { FoldGroup, openFold } from "../campaigns/FoldSection";
import { AgentScripts } from "./AgentScripts";
import { BusinessBasics, basicsCount, profileBasics } from "./BusinessBasics";
import { Group, NONE_YET, NoMatch, Part, useRowFocus } from "./KnowledgeGroup";
import { FindByMeaning, StillInScripts } from "./KnowledgeNotices";
import { NotesList, noteTone } from "./NotesList";
import { ProfileOffers, ProfileQuestions, ProfileRead, profileMatchCount, useProfileRows } from "./ProfileKnowledge";
import { factTopics } from "./TeachBox";
import { SiteRow, siteTone } from "./SiteList";
import { UploadRow } from "./UploadList";
import { uploadState, uploadTone } from "./uploadCopy";

const ROWS = `${EVEN_ROWS} ${OPEN_ROW_QUIET}`;

function matches(query: string, ...values: (string | null | undefined)[]): boolean {
  const q = query.trim().toLocaleLowerCase();
  return !q || values.some((value) => value?.toLocaleLowerCase().includes(q));
}

/**
 * EVERYTHING THE AGENTS HAVE BEEN GIVEN, one row for each kind of it: the business details, the
 * questions and facts, files, web pages, notes typed before the teach box, and the pinned facts (in
 * every agent's instructions, winning over anything else). A row says how much it holds and whether
 * any of it is not in use, and opens on its list. All of it is shared by all the agents (D-689), so
 * no row names one.
 *
 * Files and links are read from the uploads list rather than `/v1/kb/knows`' items: only
 * an upload row carries its kind (`source_kind`), and the kind decides whether its words
 * reach the agents at all (`uploadCopy.reachesAgents`). Each read keeps its own honesty
 * (§52): one that failed gets its refusal, never an "empty" claim about what was sent.
 */
export function WhatItKnows({
  canWrite,
  notes: notesRead,
  onAnswerQuestions,
  after,
}: {
  canWrite: boolean;
  notes: ReturnType<typeof useKbNotes>;
  /** One more row at the end, whatever there is above it. */
  after?: ReactNode;
  /** Opens the Questions to answer view, on one question when it names one. */
  onAnswerQuestions?: (key: string) => void;
}) {
  const session = useClientSession();
  const knows = useKnows(session);
  const uploads = useKbUploads(session);
  const sitesRead = useKbSites(session);
  const profile = useBusinessProfile(session);
  const [typed, setTyped] = useState("");
  // The box shows each letter at once; up to 300 facts under it follow when there is time.
  const query = useDeferredValue(typed);
  const clearQuery = () => setTyped("");
  const topics = factTopics(useBusinessCapabilities()).join(", ");
  // The form to pin a fact, held here: a search that empties the group must not close it.
  const [pinningNew, setPinningNew] = useState(false);

  const pinned = useMemo(() => knows.data?.facts.filter((f) => f.pinned) ?? [], [knows.data]);
  const other = useMemo(() => knows.data?.facts.filter((f) => !f.pinned) ?? [], [knows.data]);
  // A replaced version is history: the version that took its place is the row.
  const current = useMemo(
    () => uploads.data?.filter((u) => u.review_state !== "archived") ?? [],
    [uploads.data],
  );
  const files = current.filter((u) => u.source_kind !== "url");
  const links = current.filter((u) => u.source_kind === "url");
  // A website's pages stand under it. While the websites are not known, each stands on its own.
  const sites = sitesRead.data ?? [];
  const alone = links.filter((u) => !sites.some((site) => site.id === u.site_id));
  // Every typed note, removed ones included so the page can put them back; only the
  // others are knowledge and count toward what the agents were given.
  const allNotes = notesRead.data?.notes ?? [];
  const notes = allNotes.filter((n) => n.state !== "removed");
  const factId = (f: Fact) => f.id;
  // Search or a later read may leave out a fact somebody is rewriting; its row stays.
  const pinnedRows = useHeldRows(pinned.filter((f) => matches(query, f.text, f.question)), factId);
  const otherRows = useHeldRows(other.filter((f) => matches(query, f.text, f.question)), factId);

  const profileRows = useProfileRows(profile.data, query);
  // A link to a part of this page, followed while the page is open: its row opens under it.
  useEffect(() => {
    const landed = () => {
      const id = window.location.hash.slice(1);
      if (Object.values<string>(ANCHORS).includes(id)) openFold(id);
    };
    window.addEventListener("hashchange", landed);
    return () => window.removeEventListener("hashchange", landed);
  }, []);

  if (knows.isLoading) {
    return (
      <FoldGroup rows className={ROWS}>
        <Panel>
          <Skeleton rows={8} label="Loading what your agents know" />
        </Panel>
        {after}
      </FoldGroup>
    );
  }
  const filtered = query.trim() !== "";
  const shownPinned = pinnedRows.rows;
  const shownOther = otherRows.rows;
  const uploadMatches = (u: KbUpload) => matches(query, u.name, u.filename, u.source_url);
  const shownFiles = files.filter(uploadMatches);
  const shownAlone = alone.filter(uploadMatches);
  const shownSites = sites.filter(
    (site) =>
      matches(query, site.host, site.home_url) || links.some((u) => u.site_id === site.id && uploadMatches(u)),
  );
  const shownAnyNote = allNotes.some((n) => matches(query, n.name));
  const tally = knowledgeTally({
    pinned: pinned.length,
    facts: knows.data?.facts_state === "live" ? other.length : 0,
    profile: profile.data,
    files,
    links,
    notes: notes.filter((n) => n.state === "in_use").length,
  });
  // A count is said only once every read it adds up has answered.
  const counted =
    Boolean(knows.data) && Boolean(uploads.data) && Boolean(sitesRead.data) && Boolean(notesRead.data) && Boolean(profile.data);
  const anything =
    pinned.length + other.length + files.length + links.length + sites.length + notes.length + tally.business > 0;
  // "Nothing yet" is said only when every read answered; a read still out is not empty.
  const empty =
    !anything &&
    allNotes.length === 0 &&
    counted;
  const shown =
    shownPinned.length +
    shownOther.length +
    shownFiles.length +
    shownAlone.length +
    shownSites.length +
    (shownAnyNote ? 1 : 0) +
    profileMatchCount(profile.data, query) +
    (profile.data ? profileBasics(profile.data).filter((b) => matches(query, b.label, b.value)).length : 0);

  if (empty) {
    // Teach your agents, on this same page, is the one way in, so the empty list offers no second form.
    return (
      <FoldGroup rows className={ROWS}>
      <Panel>
        <EmptyState
          align="start"
          illustration={<EmptySketch kind="knowledge" />}
          message={
            <>
              {/* Its own script may already state facts (A-20): only this page is empty. */}
              <span className="block font-semibold text-ink">Nothing added yet</span>
              <span className="mt-1 block">Start with what callers ask most.</span>
            </>
          }
          action={
            onAnswerQuestions && canWrite ? (
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                onClick={() => onAnswerQuestions(PRICES_QUESTION)}
              >
                Answer the first questions
              </button>
            ) : undefined
          }
        />
      </Panel>
      {after}
      </FoldGroup>
    );
  }

  // A re-read that failed after the list arrived keeps it (it was true when read).
  const uploadsFailed = !uploads.isLoading && !uploads.data;
  const sitesFailed = !sitesRead.isLoading && !sitesRead.data;

  const factsShown = knows.data !== undefined && !(filtered && shownOther.length === 0);
  const questionsShown = profile.data !== undefined && !(filtered && profileRows.questions.rows.length === 0);
  // Counted once both of its lists are in; the notice of one that failed stands above the rows.
  const answers = knows.data && profile.data ? other.length + profile.data.faqs.length : null;
  const answersValue =
    answers === null
      ? knows.isError || profile.isError
        ? "Some did not load"
        : null
      : answers > 0
        ? formatCountOf(answers, "answer")
        : NONE_YET;
  const without = knows.data?.pinned_not_yet_on.filter((entry) => entry.reason !== "on_the_way").length ?? 0;

  return (
    <>
      {/* On the tabs' line where the window has room for both, else a line of its own under them. It
          leaves the end of that line to Open all (`FoldGroup`), so it is as tall as the gap that needs. */}
      <SearchField
        label="Search what your agents know"
        hideLabel
        value={typed}
        onValueChange={setTyped}
        placeholder="Search"
        className="mb-3 w-full sm:max-w-60 sm:pr-0 xl:absolute xl:right-28 xl:top-0 xl:mb-0"
      />
      <FoldGroup rows className={ROWS}>
        {/* One read that failed takes only its own rows with it. After the page arrived, what is
            below was true when read. */}
        {knows.error || (uploads.error && uploads.data) || sitesFailed || sitesRead.error ? (
          <Panel className="space-y-3">
            {knows.error ? (
              <ProblemNotice
                what={knows.data ? "Knowledge did not load again." : "Pinned facts and facts did not load."}
                note={knows.data ? "The list below is from a moment ago." : undefined}
                error={knows.error}
                onRetry={() => void knows.refetch()}
              />
            ) : null}
            {uploads.error && uploads.data ? (
              <ProblemNotice
                what="Your files and links did not load again."
                note="The list below is from a moment ago."
                error={uploads.error}
                onRetry={() => void uploads.refetch()}
              />
            ) : null}
            {sitesFailed || sitesRead.error ? (
              <ProblemNotice
                what={sitesRead.data ? "Your websites did not load again." : "Your websites did not load."}
                note={sitesRead.data ? "The list below is from a moment ago." : undefined}
                error={sitesRead.error ?? new Error("No answer yet.")}
                onRetry={() => void sitesRead.refetch()}
              />
            ) : null}
          </Panel>
        ) : null}
        <StillInScripts />
        <FindByMeaning />
        <ProfileRead />

        {filtered && shown === 0 ? (
          <NoMatch message="Nothing matches your search." onClear={clearQuery} />
        ) : null}

        {/* What the business details tell every agent (D-968). */}
        {profile.data ? (
          <>
            <BusinessBasics id={ANCHORS.business} profile={profile.data} query={query} />
            <ProfileOffers id={ANCHORS.offers} profile={profile.data} rows={profileRows.offers} searching={filtered} />
          </>
        ) : null}

        <Group
          id={ANCHORS.facts}
          title="Questions and answers"
          tone="script"
          icon={MessageCircleQuestion}
          value={answersValue}
          chip={factsChip(knows.data?.facts_state, other.length)}
          done={answers !== null && answers > 0}
          searching={filtered}
          hidden={!factsShown && !questionsShown}
          info={<p>Your agents answer from these. What does not fit in memory, they look up.</p>}
        >
          {profile.data && questionsShown ? (
            <ProfileQuestions profile={profile.data} rows={profileRows.questions} />
          ) : null}
          {factsShown ? (
            <Part
              title="Facts and answers"
              count={other.length}
              status={<FactsStatus state={knows.data?.facts_state ?? ""} any={other.length > 0} />}
            >
              {shownOther.length === 0 ? (
                <p className="text-meta text-ink-muted">Facts you write show here.</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {shownOther.map((fact) => (
                    <FactRow key={fact.id} fact={fact} canWrite={canWrite} onHold={otherRows.hold} />
                  ))}
                </ul>
              )}
            </Part>
          ) : null}
        </Group>

        {uploadsFailed ? (
          <Panel>
            <ProblemNotice
              what="Your files and links did not load."
              error={uploads.error ?? new Error("No answer yet.")}
              onRetry={() => void uploads.refetch()}
            />
          </Panel>
        ) : uploads.isLoading || (sitesRead.isLoading && links.some((u) => u.site_id)) ? (
          <Panel>
            <Skeleton rows={3} label="Loading your files and links" />
          </Panel>
        ) : (
          <>
            <Group
              id={ANCHORS.files}
              title="Files"
              tone="materials"
              icon={FileText}
              value={files.length > 0 ? files.map((upload) => upload.name).join(", ") : NONE_YET}
              chip={waitingWords(files.map(uploadTone))}
              done={files.length > 0}
              searching={filtered}
              hidden={filtered && shownFiles.length === 0}
              info={<p>Open a file to see what your agents learned from it.</p>}
            >
              {files.length === 0 ? (
                <p className="text-meta text-ink-muted">Files and photos you send show here.</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {shownFiles.map((upload) => (
                    <UploadRow key={upload.id} upload={upload} canWrite={canWrite} />
                  ))}
                </ul>
              )}
            </Group>

            {/* Only once there is one: an empty group would invite a kind of item whose words do not
                reach the agents yet (D-868). */}
            {links.length + sites.length > 0 ? (
              <Group
                id={ANCHORS.links}
                title="Web pages"
                tone="people"
                icon={Link2}
                value={webPagesValue(sites, alone.length)}
                chip={waitingWords([
                  ...sites.map((site) => siteTone(site, links.filter((u) => u.site_id === site.id))),
                  ...alone.map(uploadTone),
                ])}
                done
                searching={filtered}
                hidden={filtered && shownAlone.length + shownSites.length === 0}
                info={<p>Open a page to see what we read from it.</p>}
              >
                <ul className="divide-y divide-line border-y border-line">
                  {shownSites.map((site) => (
                    <SiteRow key={site.id} site={site} uploads={links} canWrite={canWrite} />
                  ))}
                  {shownAlone.map((upload) => (
                    <UploadRow key={upload.id} upload={upload} canWrite={canWrite} />
                  ))}
                </ul>
              </Group>
            ) : null}
          </>
        )}

        {notesRead.isLoading ? (
          <Panel>
            <Skeleton rows={2} label="Loading your notes" />
          </Panel>
        ) : allNotes.length > 0 ? (
          <Group
            id={ANCHORS.notes}
            title="Notes"
            tone="test"
            icon={StickyNote}
            value={notes.length > 0 ? formatCountOf(notes.length, "note") : "None in use"}
            chip={waitingWords(notes.map((note) => noteTone(note.state)), "not accepted")}
            done={notes.length > 0}
            searching={filtered}
            hidden={filtered && !shownAnyNote}
            info={<p>Longer notes you wrote before you could write facts one by one.</p>}
          >
            <NotesList notes={allNotes} canWrite={canWrite} query={(name) => matches(query, name)} />
          </Group>
        ) : null}

        {knows.data ? (
          <Group
            id={ANCHORS.pinned}
            title="Pinned facts"
            tone="task"
            icon={Pin}
            value={pinned.length > 0 ? formatCountOf(pinned.length, "fact") : NONE_YET}
            chip={without > 0 ? { tone: "warn", words: `Not on ${formatCountOf(without, "agent")} yet` } : null}
            done={pinned.length > 0}
            searching={filtered}
            hidden={filtered && shownPinned.length === 0 && !pinningNew}
            info={
              <p>
                Every agent uses these on every call, over anything else. Keep them short: {topics}.
              </p>
            }
          >
            <PinnedFacts
              facts={shownPinned}
              all={pinned}
              canWrite={canWrite}
              filtered={filtered}
              notYetOn={knows.data.pinned_not_yet_on}
              onHold={pinnedRows.hold}
              adding={pinningNew}
              onAdding={setPinningNew}
            />
          </Group>
        ) : null}

        <AgentScripts id={ANCHORS.scripts} query={query} />
        {filtered ? null : after}
      </FoldGroup>
      {counted && !filtered ? (
        <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 px-0.5 text-meta text-ink-muted">
          <p>
            <span className="tabular-nums">
              {formatCount(tally.total)} {tally.total === 1 ? "thing" : "things"} your agents know
            </span>
            , shared by all of them
          </p>
          <TallyList tally={tally} />
        </div>
      ) : null}
    </>
  );
}

/** "1 website, 2 pages": the pages are the ones given alone, as a website's own are inside it. */
function webPagesValue(sites: readonly SiteOut[], alone: number): string {
  return [
    sites.length > 0 ? formatCountOf(sites.length, "website") : null,
    alone > 0 ? formatCountOf(alone, "page") : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** What of a kind is not reaching the agents, for its row: refused, or waiting to be read or checked. */
export function waitingWords(tones: readonly NoticeTone[], refused = "not working"): { tone: NoticeTone; words: string } | null {
  const broken = tones.filter((tone) => tone === "stop").length;
  const waiting = tones.filter((tone) => tone === "warn").length;
  if (broken === 0 && waiting === 0) return null;
  // Both at once do not fit a phone's row; which is which is said on each item inside.
  const words =
    broken > 0 && waiting > 0
      ? `${formatCount(broken + waiting)} not in use`
      : broken > 0
        ? `${formatCount(broken)} ${refused}`
        : `${formatCount(waiting)} waiting`;
  return { tone: broken > 0 ? "stop" : "warn", words };
}

/** The facts are published together, so one word stands for all of them; nothing once they are in use. */
function factsChip(state: string | undefined, facts: number): { tone: NoticeTone; words: string } | null {
  if (facts === 0) return null;
  if (state === "in_review") return { tone: "warn", words: "In review" };
  if (state === "publishing") return { tone: "neutral", words: "Reaching your agents" };
  return null;
}

/**
 * Where the newest facts are, from `/v1/kb/knows`' `facts_state`. It is ONE state for the
 * whole set (the facts are published together), so it is said once beside the heading
 * rather than repeated on every row.
 */
function FactsStatus({ state, any }: { state: string; any: boolean }) {
  if (!any) return null;
  if (state === "publishing") {
    return <span className="text-shimmer text-meta text-ink-muted">Reaching your agents…</span>;
  }
  if (state === "in_review") return <StatusPill tone="warn">In review</StatusPill>;
  if (state === "live") return <StatusPill tone="ok">In use</StatusPill>;
  return null;
}

function PinnedFacts({
  facts,
  all,
  canWrite,
  filtered,
  notYetOn,
  onHold,
  adding,
  onAdding: setAdding,
}: {
  facts: readonly Fact[];
  all: Fact[];
  canWrite: boolean;
  filtered: boolean;
  /** Agents whose live instructions do not carry these facts yet, with the server's reason. */
  notYetOn: PinnedNotYetOn[];
  onHold: Hold;
  /** The form to pin a new one is open. */
  adding: boolean;
  onAdding: (open: boolean) => void;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const reorder = useReorderPinned(session);
  // The refusal is drawn above the list; the new order is the success.
  const reorderFeedback = useActionFeedback(reorder, { errorDisplay: "inline" });
  /** Which arrow was pressed, so only that one shows the move's state. */
  const [pressed, setPressed] = useState<string | null>(null);

  const move = (index: number, by: -1 | 1) => {
    const ids = all.map((f) => f.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    setPressed(`${moved}:${by}`);
    reorderFeedback.run(ids);
  };
  // The row that moved takes its button to a new place, and at either end that button goes
  // dead: focus goes with the fact, to the arrow that can still be pressed.
  const list = useRef<HTMLUListElement>(null);
  const order = all.map((f) => f.id).join();
  const lastOrder = useRef(order);
  useEffect(() => {
    if (lastOrder.current === order) return;
    lastOrder.current = order;
    if (!pressed) return;
    const [id, by] = pressed.split(":");
    const arrows = [...(list.current?.querySelectorAll<HTMLButtonElement>(`[data-moves="${id}"]`) ?? [])];
    const own = arrows[by === "-1" ? 0 : 1];
    const at = document.activeElement;
    if (at !== document.body && at !== own) return;
    const usable = (arrow: HTMLButtonElement) =>
      !arrow.disabled && arrow.getAttribute("aria-disabled") !== "true";
    (own && usable(own) ? own : arrows.find(usable))?.focus();
  }, [order, pressed]);
  const arrowStatus = (id: string, by: -1 | 1) =>
    pressed === `${id}:${by}` ? reorderFeedback.status : "idle";

  return (
    <>
        {adding ? <PinnedForm onDone={() => setAdding(false)} /> : null}
        {reorder.error ? <ProblemNotice what="Could not change the order." error={reorder.error} /> : null}
        {notYetOn.length > 0 ? (
          <ul className="mt-0! mb-3! space-y-1" aria-label="Agents that do not have these facts yet">
            {notYetOn.map((entry) => (
              <li
                key={entry.agent_id}
                className={`text-meta ${entry.reason === "on_the_way" ? "text-ink-muted" : "text-warn"}`}
              >
                {entry.sentence}
                {entry.reason !== "on_the_way" ? (
                  <>
                    {" "}
                    <Link
                      href={href(`/c/${session.orgSlug}/agents/${entry.agent_id}`)}
                      className="font-emphasis text-brand-strong hover:underline underline-offset-2 touch:py-4"
                    >
                      Open {entry.agent_name}
                    </Link>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {facts.length === 0 && !adding ? (
          <p className="text-meta text-ink-muted">Nothing pinned yet.</p>
        ) : (
          <ul ref={list} className="divide-y divide-line border-y border-line" aria-label="Pinned facts">
            {facts.map((fact) => {
              const index = all.findIndex((f) => f.id === fact.id);
              return (
                <FactRow
                  key={fact.id}
                  fact={fact}
                  canWrite={canWrite}
                  onHold={onHold}
                  ordering={
                    canWrite && !filtered && index >= 0 && all.length > 1
                      ? {
                          status: (by) => arrowStatus(fact.id, by),
                          up: index === 0 ? null : () => move(index, -1),
                          down: index === all.length - 1 ? null : () => move(index, 1),
                          busy: reorder.isPending,
                        }
                      : undefined
                  }
                />
              );
            })}
          </ul>
        )}
        {canWrite && !adding ? (
          <button type="button" className={`${SECONDARY_BUTTON_SM} ${facts.length > 0 ? "mt-5" : "mt-3"}`} onClick={() => setAdding(true)}>
            Pin a fact
          </button>
        ) : null}
    </>
  );
}

function PinnedForm({ onDone }: { onDone: () => void }) {
  const session = useClientSession();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const add = useAddFact(session);
  // The form closes on success, so the toast says it; a refusal stays here.
  const addFeedback = useActionFeedback(add, {
    errorDisplay: "inline",
    successToast: "Pinned. Agents always have it.",
  });
  const valid = useFormValidation();
  useUnsavedGuard(question.trim() !== "" || answer.trim() !== "");
  // A question and its answer written as one pair (D-827), so the answer always fits the
  // question shown above it.
  const eg = useVerticalExamples();
  return (
    <form
      className="mb-4 max-w-2xl space-y-3"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (add.isPending) return;
        add.mutate(
          { text: answer.trim(), question: question.trim() || null, pinned: true },
          { onSuccess: onDone },
        );
      })}
    >
      <div>
        <label htmlFor="pinned-question" className={FIELD_LABEL}>
          What callers ask (optional)
        </label>
        <input
          id="pinned-question"
          maxLength={FACT_QUESTION_MAX_CHARS}
          readOnly={add.isPending}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={eg.factQuestion}
          className={FIELD}
        />
      </div>
      <div>
        <label htmlFor="pinned-answer" className={FIELD_LABEL}>
          The fact
        </label>
        <textarea
          {...valid.field("fact", "Write the fact.")}
          required
          id="pinned-answer"
          maxLength={FACT_MAX_CHARS}
          rows={2}
          readOnly={add.isPending}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder={eg.factAnswer}
          className={FIELD}
        />
        {valid.error("fact")}
      </div>
      {add.error ? <ProblemNotice what="That fact was not pinned." error={add.error} /> : null}
      <div className="flex gap-2">
        <ActionButton
          type="submit"
          variant="primary-sm"
          status={addFeedback.status}
          pendingLabel="Pinning…"
          successLabel="Pinned"
        >
          Pin it
        </ActionButton>
        <ActionButton variant="secondary-sm" disabled={add.isPending} onClick={onDone}>
          Cancel
        </ActionButton>
      </div>
    </form>
  );
}

/** How a pinned fact is moved: `null` where it is already at that end. */
type Ordering = {
  status: (by: -1 | 1) => FeedbackStatus;
  up: (() => void) | null;
  down: (() => void) | null;
  busy: boolean;
};

/** Icon-only faces (null labels) keep an arrow its own width while it works. */
function Arrow({ id, by, ordering }: { id: string; by: -1 | 1; ordering: Ordering }) {
  const press = by === -1 ? ordering.up : ordering.down;
  const status = ordering.status(by);
  const Icon = by === -1 ? ArrowUp : ArrowDown;
  return (
    <ActionButton
      variant="secondary-sm"
      aria-label={by === -1 ? "Move up" : "Move down"}
      data-moves={id}
      status={status}
      pendingLabel={null}
      successLabel={null}
      errorLabel={null}
      disabled={press === null || (ordering.busy && status !== "pending")}
      onClick={() => press?.()}
    >
      <Icon aria-hidden className="h-3.5 w-3.5" />
    </ActionButton>
  );
}

/** Told while a row holds typed words, so its list keeps it (`useHeldRows`). */
type Hold = (id: string, on: boolean) => void;

function FactRow({
  fact,
  canWrite,
  ordering,
  onHold,
}: {
  fact: Fact;
  canWrite: boolean;
  ordering?: Ordering;
  onHold: Hold;
}) {
  const session = useClientSession();
  const edit = useEditFact(session);
  const remove = useRemoveFact(session);
  // The form closes, or the row moves to the other list, so the toast says what happened.
  const editFeedback = useActionFeedback(edit, {
    errorDisplay: "inline",
    successToast: (_fact, sent) =>
      sent.pinned === undefined
        ? "Saved"
        : sent.pinned
          ? "Pinned. Agents always have it."
          : "Unpinned. It is with your other facts.",
  });
  const removeFeedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: "Fact removed",
  });
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const [question, setQuestion] = useState(fact.question ?? "");
  const valid = useFormValidation();
  const typed = editing && (text !== fact.text || question !== (fact.question ?? ""));
  useUnsavedGuard(typed);
  useDirtyReport(typed, (on) => onHold(fact.id, on));
  const row = useRowFocus(editing);
  const pinning = edit.isPending && !editing;
  // Each Edit starts from the fact as stored now, so text left by a Cancel, or a fact that
  // changed since (Pip, another tab, the server tidying a save), is never saved back over it.
  const startEditing = () => {
    setText(fact.text);
    setQuestion(fact.question ?? "");
    edit.reset();
    valid.reset();
    setEditing(true);
  };
  const stopEditing = () => {
    edit.reset();
    setEditing(false);
  };
  const items: MenuItem[] = [
    { id: "edit", label: "Edit", disabled: pinning, onSelect: startEditing },
    {
      id: "pin",
      label: fact.pinned ? "Unpin" : "Pin",
      disabled: pinning,
      onSelect: () => editFeedback.run({ id: fact.id, pinned: !fact.pinned }),
    },
    // The arrows stand on the row where there is room for them; on a phone they are here.
    ...(ordering
      ? [
          { id: "up", label: "Move up", disabled: !ordering.up || ordering.busy, onSelect: () => ordering.up?.() },
          { id: "down", label: "Move down", disabled: !ordering.down || ordering.busy, onSelect: () => ordering.down?.() },
        ]
      : []),
    {
      id: "remove",
      label: "Remove",
      tone: "danger",
      separated: true,
      disabled: pinning,
      onSelect: () => {
        remove.reset();
        setConfirming(true);
      },
    },
  ];

  return (
    <li ref={row} className="py-3">
      {editing ? (
        <form
          className="space-y-3"
          noValidate
          onSubmit={valid.onSubmit(() => {
            if (edit.isPending) return;
            edit.mutate(
              {
                id: fact.id,
                text: text.trim(),
                ...(fact.pinned ? { question: question.trim() } : {}),
              },
              { onSuccess: () => setEditing(false) },
            );
          })}
        >
          {fact.pinned ? (
            <div>
              <label htmlFor={`fact-question-${fact.id}`} className={FIELD_LABEL}>
                What callers ask (optional)
              </label>
              <input
                id={`fact-question-${fact.id}`}
                maxLength={FACT_QUESTION_MAX_CHARS}
                readOnly={edit.isPending}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                className={FIELD}
              />
            </div>
          ) : fact.question ? (
            <p className="text-meta text-ink-muted">{fact.question}</p>
          ) : null}
          <div>
            <label htmlFor={`fact-text-${fact.id}`} className={FIELD_LABEL}>
              The fact
            </label>
            <textarea
              {...valid.field("text", "Write the fact.")}
              required
              id={`fact-text-${fact.id}`}
              maxLength={FACT_MAX_CHARS}
              rows={2}
              // Words typed while it saves would go with the form when it closes.
              readOnly={edit.isPending}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className={FIELD}
            />
            {valid.error("text")}
          </div>
          {edit.error ? <ProblemNotice what="Could not save that fact." error={edit.error} /> : null}
          <div className="flex gap-2">
            <ActionButton
              type="submit"
              variant="primary-sm"
              status={editFeedback.status}
              pendingLabel="Saving…"
              successLabel="Saved"
            >
              Save
            </ActionButton>
            <ActionButton variant="secondary-sm" disabled={edit.isPending} onClick={stopEditing}>
              Cancel
            </ActionButton>
          </div>
        </form>
      ) : (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {/* A pinned "Never" line is the owner's rule for the agents, not a fact to say. */}
            {fact.is_rule || fact.question ? (
              <p className="text-meta text-ink-muted">
                {[fact.is_rule ? "Rule" : null, fact.question].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            <p className="text-body text-ink [overflow-wrap:anywhere]">
              {fact.pinned ? (
                <Pin aria-label="Pinned" className="mr-1.5 inline h-3.5 w-3.5 text-brand-strong" />
              ) : null}
              {fact.text}
            </p>
          </div>
          {canWrite ? (
            <div className="-my-1 flex shrink-0 items-center touch:-my-2.5">
              {ordering ? (
                <span className="mr-1 flex gap-1 max-sm:hidden">
                  <Arrow id={fact.id} by={-1} ordering={ordering} />
                  <Arrow id={fact.id} by={1} ordering={ordering} />
                </span>
              ) : null}
              <RowMenu label={fact.question || fact.text} items={items} busy={pinning} />
            </div>
          ) : null}
        </div>
      )}
      {edit.error && !editing ? (
        <div className="mt-2">
          <ProblemNotice
            what={fact.pinned ? "That fact was not unpinned." : "That fact was not pinned."}
            error={edit.error}
          />
        </div>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Remove this fact?"
          confirmLabel="Remove it"
          pendingLabel="Removing…"
          status={removeFeedback.status}
          successLabel="Removed"
          error={remove.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => remove.mutate(fact.id, { onSuccess: () => setConfirming(false) })}
        >
          <p className="[overflow-wrap:anywhere]">{fact.text}</p>
          <p>Your agents stop using it.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

/** Each group's element id, for the links under the list and for one from elsewhere. */
export const ANCHORS = {
  pinned: "knows-pinned",
  business: "knows-business",
  offers: "knows-offers",
  facts: "knows-facts",
  files: "knows-files",
  links: "knows-links",
  notes: "knows-notes",
  scripts: "knows-scripts",
} as const;

export interface KnowledgeTally {
  total: number;
  pinned: number;
  business: number;
  facts: number;
  /** Files in use, and how many things were read out of them. */
  files: number;
  learned: number;
  links: number;
  notes: number;
}

/**
 * HOW MUCH THE AGENTS KNOW, counted where it came from. Only what reaches them counts: a
 * file, link or note that is waiting, refused or still being read is not known yet (its
 * row says so), and facts still on their way are not either. A file counts the
 * things read out of it (`UploadOut.facts_count`), the same number its row shows; a link
 * counts once, as its agents read the page itself.
 */
export function knowledgeTally({
  pinned,
  facts,
  profile,
  files,
  links,
  notes,
}: {
  pinned: number;
  facts: number;
  profile: BusinessProfile | undefined;
  files: KbUpload[];
  links: KbUpload[];
  notes: number;
}): KnowledgeTally {
  const inUse = (u: KbUpload) => uploadState(u).tone === "ok";
  const usedFiles = files.filter(inUse);
  const learned = usedFiles.reduce((sum, u) => sum + u.facts_count, 0);
  const business = profileMatchCount(profile, "") + basicsCount(profile);
  const usedLinks = links.filter(inUse).length;
  return {
    total: pinned + business + facts + learned + usedLinks + notes,
    pinned,
    business,
    facts,
    files: usedFiles.length,
    learned,
    links: usedLinks,
    notes,
  };
}

/** The tally as jump links, one per source that holds something. */
function TallyList({ tally }: { tally: KnowledgeTally }) {
  const entries: { anchor: string; label: string }[] = [];
  if (tally.business > 0) {
    entries.push({ anchor: ANCHORS.business, label: `${formatCount(tally.business)} from your business details` });
  }
  if (tally.pinned > 0)
    entries.push({ anchor: ANCHORS.pinned, label: `${formatCount(tally.pinned)} pinned` });
  if (tally.facts > 0) {
    entries.push({
      anchor: ANCHORS.facts,
      label: formatCountOf(tally.facts, "fact you wrote", "facts you wrote"),
    });
  }
  if (tally.files > 0) {
    entries.push({
      anchor: ANCHORS.files,
      label: `${formatCount(tally.learned)} from ${formatCountOf(tally.files, "file")}`,
    });
  }
  if (tally.links > 0) entries.push({ anchor: ANCHORS.links, label: formatCountOf(tally.links, "web page") });
  if (tally.notes > 0) entries.push({ anchor: ANCHORS.notes, label: formatCountOf(tally.notes, "note") });
  if (entries.length === 0) return null;
  return (
    <ul aria-label="Where it came from" className="flex flex-wrap gap-x-4 gap-y-1">
      {entries.map((entry) => (
        <li key={entry.anchor}>
          <a
            href={`#${entry.anchor}`}
            // Said to the row as well: pressed a second time the address does not change.
            onClick={() => openFold(entry.anchor)}
            className="text-meta tabular-nums text-ink-muted underline-offset-2 hover:text-ink hover:underline touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center"
          >
            {entry.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
