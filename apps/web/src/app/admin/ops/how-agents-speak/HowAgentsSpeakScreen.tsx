"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useIsFetching } from "@tanstack/react-query";
import Link from "next/link";
import { Ear, Globe, Languages, MessageSquareQuote, Volume2 } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection, NOT_LOADED } from "@/app/c/[slug]/campaigns/FoldSection";
import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  FIELD_INLINE,
  PRIMARY_BUTTON,
  ProblemNotice,
  SECONDARY_BUTTON,
  Skeleton,
  formatCount,
  formatCountOf,
} from "@/components/ui";
import { callWordsKeys } from "@/lib/api/callWords";
import {
  reviewStamp,
  useSpokenStyle,
  useSpokenStyles,
  type EntryKind,
  type LanguageSummary,
} from "@/lib/api/spokenStyle";
import { useVoiceLines } from "@/lib/api/voiceLines";

import { LinesSection } from "./LinesSection";
import { ListeningSection } from "./ListeningSection";
import { StyleEntries } from "./StyleEntries";

const SOUND_KINDS: readonly EntryKind[] = [
  "register",
  "opening",
  "filler",
  "number_rule",
  "punctuation",
  "example",
];

export const reviewHref = (language: string, publish = false) =>
  `/admin/ops/how-agents-speak/review/${encodeURIComponent(language)}${publish ? "?publish=1" : ""}`;

const changes = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`;

/**
 * A link to one fold scrolls before the folds are filled, when the page is still too short to
 * move. Each list that lands puts the fold at the top again, until the reader moves the page.
 */
function useLandOnFold(landed: number) {
  const moved = useRef(false);
  useEffect(() => {
    const stop = () => {
      moved.current = true;
    };
    const on = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const name of on) window.addEventListener(name, stop, { passive: true });
    return () => {
      for (const name of on) window.removeEventListener(name, stop);
    };
  }, []);
  useEffect(() => {
    const fold = window.location.hash.slice(1);
    if (landed > 0 && fold && !moved.current) document.getElementById(fold)?.scrollIntoView?.({ block: "start" });
  }, [landed]);
}

/**
 * What stands in a row, and nothing before the row is first opened. `FoldSection` hides its body and
 * tells nobody, so the attribute is watched.
 */
function WhenOpened({ onOpen, children }: { onOpen: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const fold = box.current?.parentElement;
    if (!fold || opened) return undefined;
    const read = () => {
      if (fold.hidden) return;
      setOpened(true);
      onOpen();
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(fold, { attributes: true, attributeFilter: ["hidden"] });
    return () => watch.disconnect();
  }, [opened, onOpen]);
  return <div ref={box}>{opened ? children : null}</div>;
}

/** The one next step of the language that needs one first, beside the page's name. */
function NextStep({ row }: { row: LanguageSummary }) {
  if (row.review_left === 0) {
    return (
      <Link href={reviewHref(row.language, true)} className={PRIMARY_BUTTON}>
        Publish {row.name}
      </Link>
    );
  }
  return (
    <Link
      href={reviewHref(row.language)}
      className={PRIMARY_BUTTON}
      aria-label={`Review ${row.name}, ${row.review_left} left`}
    >
      Review {row.name}
    </Link>
  );
}

/** Every language clients can choose, on its row's one line. */
function languagesLine(inUse: readonly LanguageSummary[]): string {
  const only = inUse.length === 1 ? inUse[0]! : null;
  if (only) {
    return only.review_left > 0
      ? `${only.name}, ${only.review_total - only.review_left} of ${only.review_total} checked`
      : `${only.name}, all checked`;
  }
  const left = inUse.filter((row) => row.review_left > 0);
  return left.length === 0
    ? `${inUse.length} in use, all checked`
    : `${inUse.length} in use, ${left.map((row) => row.name).join(", ")} still to check`;
}

/** One language's standing and what can be done with it. */
function LanguageRow({ row }: { row: LanguageSummary }) {
  const done = row.review_total - row.review_left;
  const stamp = reviewStamp(row);
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body font-semibold text-ink">
          {row.name}
          {row.review_left === 0 ? <StatusPill tone="ok">All checked</StatusPill> : null}
        </p>
        <p className="text-body text-ink-muted">
          {row.review_left > 0 ? `${done} of ${row.review_total} checked. ` : null}
          {row.unpublished_changes > 0 ? (
            <b className="font-semibold text-ink">{changes(row.unpublished_changes)} not published. </b>
          ) : null}
          {stamp}
        </p>
      </div>
      <div className="flex w-full flex-wrap gap-2 sm:w-auto [&>*]:max-sm:flex-auto">
        {row.unpublished_changes > 0 ? (
          <Link
            href={reviewHref(row.language, true)}
            className={SECONDARY_BUTTON}
            aria-label={`Publish ${row.name}`}
          >
            Publish
          </Link>
        ) : null}
        {row.review_left > 0 ? (
          <Link
            href={reviewHref(row.language)}
            className={SECONDARY_BUTTON}
            aria-label={done === 0 ? undefined : `Carry on, ${row.review_left} left in ${row.name}`}
          >
            {done === 0 ? `Review ${row.name}` : `Carry on, ${row.review_left} left`}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

/**
 * Ops > How agents speak (D-1137): the words agents use, the fixed lines callers hear, how each
 * language sounds and what the call checks listen for. The way to go through a language is its
 * review (`review/ReviewScreen`); the rows here are for finding one thing and correcting it.
 */
export function HowAgentsSpeakScreen() {
  const access = useAdminAccess("ops:manage", "change how agents speak");
  const list = useSpokenStyles(!access.refused);
  // Opens on the server's first language (the one a new agent starts in) until one is picked.
  const [picked, setPicked] = useState<string | null>(null);
  const language = picked ?? list.data?.languages[0]?.language ?? null;
  const view = useSpokenStyle(language, !access.refused);
  const lines = useVoiceLines(!access.refused);
  const unwritten = lines.isSuccess
    ? lines.data.lines.flatMap((group) => group.languages).filter((row) => row.language === language && row.waiting).length
    : null;
  // The word lists are half a megabyte nobody needs until this is opened.
  const [listening, setListening] = useState(false);
  const readingWords = useIsFetching({ queryKey: callWordsKeys.all }) > 0;
  useLandOnFold([view.data, lines.data, listening && !readingWords].filter(Boolean).length);
  const inUse = list.data?.languages.filter((row) => row.in_use) ?? [];
  const later = list.data?.languages.filter((row) => !row.in_use) ?? [];
  // With no language on offer at all the line under the rows says it once for every one.
  const waits = inUse.length > 0 && later.some((row) => row.language === language);
  const next = inUse.find((row) => row.review_left > 0 || row.unpublished_changes > 0);

  const entries = (kinds: readonly EntryKind[]) =>
    view.data ? (
      <StyleEntries key={view.data.language} view={view.data} kinds={kinds} />
    ) : view.error != null ? (
      <ProblemNotice error={view.error} what="The words did not load." onRetry={() => void view.refetch()} />
    ) : (
      <Skeleton rows={4} label="Loading the words" />
    );
  const toCheck = (kinds: readonly EntryKind[]) =>
    view.data?.entries.filter((e) => kinds.includes(e.kind) && e.status === "needs_review").length ?? null;
  const unread = view.error != null && !view.data;
  const wordsLeft = toCheck(["swap"]);
  const soundLeft = toCheck(SOUND_KINDS);
  const words = view.data?.entries.filter((e) => e.kind === "swap" && e.status !== "retired").length;
  const said = lines.data?.lines.filter((group) => group.languages.some((row) => row.language === language)).length;
  const notPublished = inUse.reduce((sum, row) => sum + row.unpublished_changes, 0);
  const openListening = useCallback(() => setListening(true), []);
  const reviewable = view.data && !view.data.in_use && view.data.review_left > 0 ? view.data : null;

  return (
    <PageStack className="relative">
      <CampaignTop list />
      <PageTop actions={next && !access.refused ? <NextStep row={next} /> : undefined} />
      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : list.error != null && !list.data ? (
        <Panel>
          <ReadFailure error={list.error} what="The languages did not load." onRetry={() => void list.refetch()} />
        </Panel>
      ) : !list.data ? (
        <Panel>
          <Skeleton rows={3} label="Loading the languages" />
        </Panel>
      ) : (
        <>
          {/* With no language there is nothing to choose, and no words to list. */}
          {language !== null ? (
            <label className="block sm:w-fit lg:absolute lg:-top-13 lg:right-0" htmlFor="speak-language">
              <span className="sr-only">Show the words in</span>
              <select
                id="speak-language"
                value={language}
                onChange={(e) => setPicked(e.target.value)}
                aria-describedby={waits ? "speak-language-waits" : undefined}
                className={`${FIELD_INLINE} max-sm:w-full`}
              >
                {inUse.map((row) => (
                  <option key={row.language} value={row.language}>
                    {row.name}
                  </option>
                ))}
                {later.length > 0 ? (
                  <optgroup label="Clients cannot choose yet">
                    {later.map((row) => (
                      <option key={row.language} value={row.language}>
                        {row.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </label>
          ) : null}

          <div className="flex min-w-0 flex-col gap-3">
            <div className={OPEN_ALL_UNDER}>
              <FoldGroup rows className={EVEN_ROWS}>
                {language !== null ? (
                  <>
                    <FoldSection
                      id="words"
                      title="Words agents use"
                      tone="script"
                      icon={Languages}
                      hint="The everyday word for a formal one."
                      value={unread ? NOT_LOADED() : words === undefined ? null : `${formatCount(words)} everyday ${words === 1 ? "word" : "words"}`}
                      aside={wordsLeft ? `${wordsLeft} to check` : undefined}
                      done={wordsLeft === 0}
                    >
                      {entries(["swap"])}
                    </FoldSection>
                    <FoldSection
                      id="lines"
                      title="Lines callers hear"
                      tone="details"
                      icon={MessageSquareQuote}
                      hint="The same sentence on every call."
                      value={lines.error != null && !lines.data ? NOT_LOADED() : said === undefined ? null : formatCountOf(said, "line")}
                      // Short enough for a 320px phone beside the row's name, open or shut.
                      aside={unwritten ? `${unwritten} to write` : undefined}
                      done={unwritten === 0}
                    >
                      <LinesSection key={language} language={language} enabled />
                    </FoldSection>
                    <FoldSection
                      id="sound"
                      title="How it sounds"
                      tone="materials"
                      icon={Volume2}
                      hint="Openings, short words, numbers and sample calls."
                      value={unread ? NOT_LOADED() : "Openings, numbers, sample calls"}
                      aside={soundLeft ? `${soundLeft} to check` : undefined}
                      done={soundLeft === 0}
                    >
                      {entries(SOUND_KINDS)}
                    </FoldSection>
                  </>
                ) : null}
                <FoldSection
                  id="listening"
                  title="What we listen for"
                  tone="settings"
                  icon={Ear}
                  hint="Word lists behind the call checks, in every language."
                  value="Word lists behind the checks"
                >
                  <WhenOpened onOpen={openListening}>
                    <ListeningSection enabled />
                  </WhenOpened>
                </FoldSection>
                {inUse.length > 0 ? (
                  <FoldSection
                    id="languages"
                    title="Languages"
                    tone="add"
                    icon={Globe}
                    hint="Check a language once, then publish it. Nothing changes for callers before that."
                    value={languagesLine(inUse)}
                    aside={notPublished > 0 ? `${notPublished} not published` : undefined}
                    done={next === undefined}
                  >
                    <ul className="divide-y divide-line">
                      {inUse.map((row) => (
                        <LanguageRow key={row.language} row={row} />
                      ))}
                    </ul>
                  </FoldSection>
                ) : null}
              </FoldGroup>
            </div>
            {inUse.length === 0 || waits || reviewable ? (
              <p id="speak-language-waits" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-ink-muted">
                {inUse.length === 0
                  ? "Clients cannot choose a language yet."
                  : waits
                    ? `Clients cannot choose ${view.data?.name ?? "it"} yet.`
                    : null}
                {reviewable ? (
                  <Link href={reviewHref(reviewable.language)} className={TEXT_ACTION}>
                    Review {reviewable.name}
                  </Link>
                ) : null}
              </p>
            ) : null}
          </div>
        </>
      )}
    </PageStack>
  );
}
