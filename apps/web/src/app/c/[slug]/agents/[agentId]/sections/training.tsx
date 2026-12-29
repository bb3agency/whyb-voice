"use client";

/**
 * WHAT IT KNOWS (the Training tab until 28 Nov 2026, a row of the agent's page since), redrawn on
 * 29 Dec 2026 (D-1331, founder: "needs a bigger screen space"):
 *
 * 1. Questions to answer: what callers asked that it could not answer, what practice callers need
 *    and what setup leaves open, most asked first, each answered in place. Real calls first
 *    (D-826): it is the part that names something already going wrong, and the row's chip counts it.
 * 2. The mistakes on real calls (D-949), the largest panel; beside it Try it, on the business alone
 *    or on one of its jobs (`./tryOn`), and a tile each for what it knows and its tests (one run of
 *    every test, the owner's own among them, D-970). What a card or tile opens stands under it
 *    (`OpenedPart`). The tests open by themselves while a run or suggested fixes are waiting, so a
 *    fix Pip prepared is never hidden.
 *
 * The practice-call number on a trial and, while open, the tests each declare what they own to the
 * assistant, which sees them merged with the rest of the page (`AgentWorkspace`).
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode, type Ref } from "react";
import { ChevronDown, ChevronRight, Pin, RotateCcw } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowCards, useOpenRow } from "@/components/callSentence";
import { PanelSections } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { CallMistakes } from "@/components/improvement/CallMistakes";
import { QuestionsToAnswer } from "@/components/improvement/QuestionsToAnswer";
import { SavedTests } from "@/components/improvement/SavedTests";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useActAccess, useAiWithheld, useWriteAccess } from "@/lib/api/hooks";
import { useKbNotes, useKbUploads } from "@/lib/api/kb";
import { useRunTestConversations, useTestConversations } from "@/lib/api/script";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useKnows, useTestCases } from "@/lib/api/teach";
import { QUESTION_PARAM } from "@/lib/api/teachQuestions";
import { activeTrial, useWallet } from "@/lib/api/wallet";
import { PRACTICE_CALLERS_ANCHOR } from "@/lib/copilot/handoff";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import type { Place } from "@/lib/places";
import { asText } from "@/lib/copilot/types";

import { knowledgeTally } from "../../../knowledge/WhatItKnows";
import { countsOf, lastRunScore } from "../test/testCopy";
import { TestSection } from "../test/TestSection";
import { KnownFactsPanel } from "./knownFacts";
import { useRowSurface } from "../../rowSurface";
import { BUSINESS, OpenedPart, TryCard, type TryPart } from "./tryOn";

/** Pinned facts shown before "and N more"; the full list is on the Knowledge page. */
const FACTS_SHOWN = 5;

export function TrainingTab({ agent, slug }: { agent: Agent; slug: string }) {
  const session = useClientSession();
  // The routes behind the chat and the saved tests ask `agents:write`, which staff hold,
  // and refuse a view-as session the spend (`assert_view_as_may(..., "billing.ai_assist")`).
  const tryAccess = useActAccess(session, "agents:write", "billing.ai_assist", "try this agent");
  const wallet = useWallet(session);
  const trial = wallet.data ? activeTrial(wallet.data) : null;
  const onTrial = trial !== null && trial.test_calls_only === true;
  const [testNumber, setTestNumber] = useState("");
  const [tryOn, setTryOn] = useState<string>(BUSINESS);
  const [part, setPart] = useState<TryPart>(null);
  const focus = useSearchParams().get(QUESTION_PARAM);
  useRowSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Test call",
    realm: "client",
    fields: onTrial
      ? [
          {
            id: "agent-test-call-number",
            label: "Your phone number for a test call",
            type: "text",
            value: testNumber,
            personal: "phone",
          },
        ]
      : [],
    apply: (items) => {
      for (const item of items) {
        if (item.field_id !== "agent-test-call-number") continue;
        setTestNumber(asText(item.value));
        // Pip's number is to be seen before it is rung.
        setTryOn(BUSINESS);
        setPart("call");
      }
    },
  });

  return (
    <RowCards>
      <QuestionsToAnswer agentId={agent.id} focus={focus} headingLevel={3} brief />
      <section aria-label="How it does" className="@container">
        <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-[1.45fr_0.5fr_0.5fr] @3xl:grid-rows-[auto_1fr]">
          <div className="col-span-2 @3xl:col-span-1 @3xl:row-span-2">
            <CallMistakes agentId={agent.id} />
          </div>
          <TryCard
            agent={agent}
            slug={slug}
            value={tryOn}
            onChange={setTryOn}
            part={part}
            onPart={setPart}
            canChat={tryAccess.allowed}
            onTrial={onTrial}
            number={testNumber}
            onNumber={setTestNumber}
          />
          <WhatItKnows slug={slug} agentId={agent.id} />
          <TestYourAgent agent={agent} slug={slug} canWrite={tryAccess.allowed} />
        </div>
      </section>
    </RowCards>
  );
}

const UNREAD = "Could not be read";

function countLine(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/** How much the business's agents know, in the Knowledge page's own count, as the folded row and
 *  the line inside it say it. */
function useKnowsLine(): string {
  const session = useClientSession();
  const knows = useKnows(session);
  const profile = useBusinessProfile(session);
  const notes = useKbNotes(session);
  const uploads = useKbUploads(session);
  if ([knows, profile, notes, uploads].some((read) => read.data === undefined && read.isError)) return UNREAD;
  if (!knows.data || !profile.data || !notes.data || !uploads.data) return "Checking…";
  const { facts } = knows.data;
  const current = uploads.data.filter((u) => u.review_state !== "archived");
  const { total } = knowledgeTally({
    pinned: facts.filter((f) => f.pinned).length,
    facts: knows.data.facts_state === "live" ? facts.filter((f) => !f.pinned).length : 0,
    profile: profile.data,
    files: current.filter((u) => u.source_kind !== "url"),
    links: current.filter((u) => u.source_kind === "url"),
    notes: notes.data.notes.filter((n) => n.state === "in_use").length,
  });
  return total === 0 ? "Nothing yet" : countLine(total, "thing", "things");
}

/** The same words on the folded row, from this chunk because the count's code is Knowledge's. */
export function KnowsLine() {
  return <>{useKnowsLine()}</>;
}

/**
 * What the business's agents know, with the way to the Knowledge page. Knowledge belongs to the
 * business and every agent answers from it (D-689), so this never offers a per-agent copy or a second
 * teach form; the teaching happens on the Knowledge page.
 */
function WhatItKnows({ slug, agentId }: { slug: string; agentId: string }) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const teach = useWriteAccess(session, "kb:write", "teach your agents");
  const knows = useKnows(session);
  const line = useKnowsLine();
  const [open, setOpen] = useState(false);

  let body;
  if (knows.isLoading) body = <Skeleton rows={3} label="Loading what your agents know" />;
  else if (!knows.data) {
    body = (
      <ProblemNotice
        what="Knowledge did not load."
        error={knows.error ?? new Error("Nothing came back.")}
        onRetry={() => void knows.refetch()}
      />
    );
  } else {
    const { facts } = knows.data;
    // Only the pinned ones here: every other fact is in one of the two lists below it, by heart or
    // looked up (`KnownFactsPanel`), and pinned facts are in neither.
    const pinned = facts.filter((f) => f.pinned);
    const shown = pinned.slice(0, FACTS_SHOWN);
    const more = pinned.length - shown.length;
    body =
      shown.length > 0 ? (
        <section className="space-y-3">
          <h4 className="text-body font-semibold text-ink">Pinned, in every call</h4>
          <ul className="divide-y divide-line">
            {shown.map((fact) => (
              <li key={fact.id} className="flex items-start gap-2 py-2.5 text-body text-ink first:pt-0">
                <Pin aria-hidden className="mt-1 h-3.5 w-3.5 shrink-0 text-brand-strong" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fact.text}</span>
              </li>
            ))}
            {more > 0 ? (
              <li className="py-2.5 text-meta text-ink-muted">
                and {countLine(more, "more fact", "more facts")}
              </li>
            ) : null}
          </ul>
        </section>
      ) : null;
  }

  return (
    <>
      <Tile place="garden" title="It knows">
        <TileFigure name="Facts and answers" open={open} onPress={() => setOpen(!open)} long={!/^\d/.test(line)}>
          {line}
        </TileFigure>
        <Link href={href(`/c/${slug}/knowledge`)} className={TILE_END}>
          <span>
            {teach.allowed ? "Teach it" : "See all"}
            <span className="sr-only">: Knowledge</span>
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0" />
        </Link>
      </Tile>
      <OpenedPart open={open}>
        <div className="space-y-6">
          {knows.data && knows.error ? <ReadAgainFailed what="Knowledge did not load again." read={knows} /> : null}
          {body}
          {/* The pinned facts above, then which of the others this agent answers at once. */}
          <KnownFactsPanel agentId={agentId} />
        </div>
      </OpenedPart>
    </>
  );
}

/** A tile of one figure and one thing to do, in its place's colour. */
function Tile({
  ref,
  id,
  place,
  title,
  children,
}: {
  ref?: Ref<HTMLElement>;
  id?: string;
  place: Place;
  title: string;
  children: ReactNode;
}) {
  return (
    <section ref={ref} id={id} data-place={place} className="flex min-h-32 min-w-0 scroll-mt-24 flex-col rounded-card bg-(--place-tint) p-3.5">
      <h3 className="text-meta font-normal! text-ink-muted">{title}</h3>
      {children}
    </section>
  );
}

/** The tile's figure, which opens what it counts. */
function TileFigure({
  name,
  open,
  long = false,
  onPress,
  children,
}: {
  name: string;
  open: boolean;
  /** Words rather than a figure, so a size that fits half a phone. */
  long?: boolean;
  onPress?: () => void;
  children: ReactNode;
}) {
  const look = `font-semibold text-(--place) [overflow-wrap:anywhere] ${long ? "text-heading" : "text-[1.625rem] leading-8 tracking-tight tabular-nums"}`;
  if (!onPress) return <p className={look}>{children}</p>;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${open ? "Close" : "Open"}: ${name}`}
      onClick={onPress}
      className={`press -mx-1.5 flex items-center justify-between gap-1 rounded-md px-1.5 text-left hover:bg-surface/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11 ${look}`}
    >
      <span className="min-w-0">{children}</span>
      <ChevronDown aria-hidden className={`size-4 shrink-0 opacity-70 ${open ? "rotate-180" : ""}`} strokeWidth={2.5} />
    </button>
  );
}

/** The one thing to do, along the tile's foot. */
const TILE_END =
  "press -mx-1.5 -mb-1.5 mt-auto flex min-h-9 items-center justify-between gap-1 rounded-md px-1.5 text-left text-body font-semibold text-ink hover:bg-surface/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11";

/**
 * ITS TESTS, one tile: one run of every test, one result per test (D-970). A run asks the
 * questions real callers asked, the owner's own tests and the rules every agent keeps
 * (`agents/test_conversations.compose_set`), so the owner's tests are listed here to make,
 * read and delete, never run on their own. Founder, 5 Nov 2026: "practice callers" and
 * "saved tests" were two rows with two run buttons for what the server runs as one set.
 * The tile states the last result as a fact (UX-DOCTRINE §3) and how many of the
 * tests are the owner's, "Test again" at its foot asks the same tests once more, and it opens by itself while a run is going or suggested fixes wait.
 */
function TestYourAgent({ agent, slug, canWrite }: { agent: Agent; slug: string; canWrite: boolean }) {
  const session = useClientSession();
  const tests = useTestConversations(session, agent.id);
  const cases = useTestCases(session, agent.id);
  const latest = tests.data?.latest ?? null;
  const busy =
    latest !== null &&
    (latest.status === "queued" || latest.status === "running" || latest.improving === true);
  const waiting =
    latest?.status === "done" && latest.improvement !== null && latest.improvement !== undefined;
  const run = useRunTestConversations(session, agent.id);
  // A refusal is said in the section "Test again" opens.
  useActionFeedback(run, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "test and improve this agent");
  const withheld = useAiWithheld(session);
  // Null until the reader opens or closes it; until then it is open exactly when it opened
  // by itself.
  const [open, setOpen] = useState<boolean | null>(null);
  // Where Pip's hand-off after "Suggest fixes" lands (`copilot/handoff.ts`).
  const [named, setNamed, row] = useOpenRow<HTMLElement>(PRACTICE_CALLERS_ANCHOR);
  useEffect(() => {
    if (!named) return;
    setNamed(false);
    setOpen(true);
  }, [named, setNamed]);
  const shown = open ?? (busy || waiting);
  // A run it opened for stays open once it is over: its result is what the owner opened it to read.
  useEffect(() => {
    if (busy || waiting) setOpen((was) => was ?? true);
  }, [busy, waiting]);

  const counts = latest?.status === "done" && !busy ? countsOf(latest.results) : null;
  const score = counts ? lastRunScore(counts) : null;
  // The owner's own tests are counted only once read; a failed read says so inside.
  const more = [
    counts && counts.unchecked > 0 ? `${counts.unchecked} to check` : null,
    cases.data && cases.data.cases.length > 0 ? countLine(cases.data.cases.length, "test of your own", "tests of your own") : null,
  ].filter((part) => part !== null);
  const again =
    latest?.status === "done" &&
    !busy &&
    !run.isPending &&
    tests.data?.available === true &&
    write.allowed &&
    withheld === null;

  let said: string;
  if (!tests.data) said = "Could not be read";
  else if (busy) said = latest?.improving === true ? `${ASSISTANT_NAME} is fixing them` : "Running now";
  else if (latest?.status === "failed") said = "Did not finish";
  else if (score) said = score.of === 0 ? "Nothing to score" : `${score.right} of ${score.of} right`;
  else said = "Not tested";
  const never = tests.data !== undefined && latest === null;

  return (
    <>
      <Tile ref={row} id={PRACTICE_CALLERS_ANCHOR} place="festival" title="Its tests">
        {!tests.data && !tests.error ? (
          <Skeleton rows={1} label="Checking its tests" />
        ) : (
          <TileFigure name="Test your agent" open={shown} long onPress={never ? undefined : () => setOpen(!shown)}>
            {said}
          </TileFigure>
        )}
        {waiting ? (
          <p className="mt-1">
            <StatusPill tone="warn">Fixes ready</StatusPill>
          </p>
        ) : null}
        {more.length > 0 ? <p className="mt-0.5 mb-1 text-meta text-ink-muted">{more.join(", ")}</p> : null}
        {again ? (
          <button
            type="button"
            className={TILE_END}
            onClick={() => {
              setOpen(true);
              run.mutate({ retest_of: latest.id, auto_improve: latest.auto_improve });
            }}
          >
            Test again
            <RotateCcw aria-hidden className="size-3.5 shrink-0" />
          </button>
        ) : never ? (
          <button type="button" aria-expanded={shown} className={TILE_END} onClick={() => setOpen(!shown)}>
            <span>
              {shown ? "Close" : "Test it"}
              <span className="sr-only">: this agent</span>
            </span>
            <ChevronDown aria-hidden className={`size-4 shrink-0 ${shown ? "rotate-180" : ""}`} />
          </button>
        ) : null}
      </Tile>
      <OpenedPart open={shown}>
        <PanelSections>
          <TestSection agent={agent} slug={slug} declare={shown} run={run} />
          <SavedTests agentId={agent.id} slug={slug} canWrite={canWrite} />
        </PanelSections>
      </OpenedPart>
    </>
  );
}
