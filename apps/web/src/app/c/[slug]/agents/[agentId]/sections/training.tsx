"use client";

/**
 * WHAT IT KNOWS (the Training tab until 28 Nov 2026) — checklist first, the rest folded (D-893
 * §6, founder 26 Oct 2026; D-825, decision 5a08c365):
 *
 * 1. Questions to answer: what callers asked that it could not answer, what practice
 *    callers need and what setup leaves open, most asked first, each answered in place.
 *    Real calls first (D-826): it is the part that names something already going wrong,
 *    and the tab's badge counts it.
 * 1b. Mistakes on real calls (D-949): what it got wrong on live calls, each a rule we fix,
 *    with the last call it happened on.
 * 2. Try it, on "Just the business" (the agent with the company training and knowledge and no
 *    job's script: a chat beside a practice call on a real phone; there is no in-browser
 *    call) or on one of its Inbound lines and campaigns, whose own test call it links to
 *    (`./tryOn`, founder 16 Nov 2026).
 * 3. One line each that opens on click: what it knows, and Test your
 *    agent (one run of every test, the owner's own tests among them, D-970). It opens by
 *    itself while a run or suggested fixes are waiting, so a fix Pip prepared is never
 *    hidden.
 *
 * ONE COPILOT SURFACE. The tab is a `CopilotSurfaceScope`: the practice-call
 * number on a trial and, while open, the practice callers each declare what they own and
 * the assistant sees them merged.
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BookOpen, Pin } from "lucide-react";

import { InOrder, PageColumns, PageStack, Panel, PanelSections } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { CallMistakes } from "@/components/improvement/CallMistakes";
import { QuestionsToAnswer } from "@/components/improvement/QuestionsToAnswer";
import { SavedTests } from "@/components/improvement/SavedTests";
import { TryChat } from "@/components/improvement/TryChat";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { Disclosure, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useAgentMistakes } from "@/lib/api/callMistakes";
import { useActAccess, useWriteAccess } from "@/lib/api/hooks";
import { useKbNotes, useKbUploads } from "@/lib/api/kb";
import { useTestConversations } from "@/lib/api/script";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { useKnows, useTestCases } from "@/lib/api/teach";
import { QUESTION_PARAM, useTeachQuestions } from "@/lib/api/teachQuestions";
import { activeTrial, useWallet } from "@/lib/api/wallet";
import { CopilotSurfaceScope, useCopilotSurface } from "@/lib/copilot/registry";
import { PRACTICE_CALLERS_ANCHOR } from "@/lib/copilot/handoff";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { asText } from "@/lib/copilot/types";

import { knowledgeTally } from "../../../knowledge/WhatItKnows";
import { countsOf, lastRunLine } from "../test/testCopy";
import { TestSection } from "../test/TestSection";
import { KnownFactsPanel } from "./knownFacts";
import { TRY_PANEL_ANCHOR, showTryPanel } from "./agentSections";
import { TryIt } from "./tryIt";
import { BUSINESS, TryItOn } from "./tryOn";

/** Pinned facts shown before "and N more"; the full list is on the Knowledge page. */
const FACTS_SHOWN = 5;

export function TrainingTab({ agent, slug }: { agent: Agent; slug: string }) {
  return (
    <CopilotSurfaceScope
      route="/c/{slug}/agents/{id}"
      title={`Agent: what it knows (${agent.name})`}
      realm="client"
      facts={[
        { key: "agent_id", label: "Agent id", value: agent.id },
        { key: "name", label: "Agent name", value: agent.name },
        {
          key: "what_is_here",
          label: "What this tab holds",
          value:
            "the questions this agent needs answered, the mistakes it made on real calls (which WHYB Voice fixes), Try it (a chat and a practice call on just the business: the company training and knowledge with no script; or a link to the own test call of one of its Inbound lines or campaigns), what the agents know, with a link to teach them more, and Test your agent: one run of the questions callers asked, the owner's own tests and the rules every agent keeps",
        },
      ]}
    >
      <Training agent={agent} slug={slug} />
    </CopilotSurfaceScope>
  );
}

function Training({ agent, slug }: { agent: Agent; slug: string }) {
  const session = useClientSession();
  // The routes behind the chat and the saved tests ask `agents:write`, which staff hold,
  // and refuse a view-as session the spend (`assert_view_as_may(..., "billing.ai_assist")`).
  const tryAccess = useActAccess(session, "agents:write", "billing.ai_assist", "try this agent");
  const wallet = useWallet(session);
  const trial = wallet.data ? activeTrial(wallet.data) : null;
  const onTrial = trial !== null && trial.test_calls_only === true;
  const [testNumber, setTestNumber] = useState("");
  const [tryOn, setTryOn] = useState<string>(BUSINESS);
  const focus = useSearchParams().get(QUESTION_PARAM);
  // Read only for when they have arrived: both panels stand above Try it on a phone.
  const questions = useTeachQuestions(session, agent.id);
  const mistakes = useAgentMistakes(session, agent.id);
  const settled = !questions.isLoading && !mistakes.isLoading;
  const shownTry = useRef(false);
  useEffect(() => {
    if (!settled || shownTry.current) return;
    shownTry.current = true;
    if (window.location.hash === `#${TRY_PANEL_ANCHOR}`) showTryPanel();
  }, [settled]);

  useCopilotSurface({
    route: "/c/{slug}/agents/{id}",
    title: "Practice call",
    realm: "client",
    fields: onTrial
      ? [
          {
            id: "agent-test-call-number",
            label: "Your phone number for a practice call",
            type: "text",
            value: testNumber,
            personal: "phone",
          },
        ]
      : [],
    apply: (items) => {
      for (const item of items) {
        if (item.field_id === "agent-test-call-number") setTestNumber(asText(item.value));
      }
    },
  });

  return (
    <PageStack>
      <PageColumns
        mixed
        side={
          <InOrder place={3}>
            <div id={TRY_PANEL_ANCHOR} className="scroll-mt-4">
              <Section
                panel
                headingLevel={3}
                title="Try it"
                description="Nothing here reaches a real caller."
                descriptionOnPhone
              >
                <PanelSections>
                  <TryItOn agentId={agent.id} slug={slug} value={tryOn} onChange={setTryOn} />
                  {tryOn === BUSINESS ? (
                    <TryChat agentId={agent.id} canWrite={tryAccess.allowed} bare business />
                  ) : null}
                  {tryOn === BUSINESS ? (
                    <TryIt
                      agent={agent}
                      slug={slug}
                      onTrial={onTrial}
                      number={testNumber}
                      onNumber={setTestNumber}
                      bare
                      business
                    />
                  ) : null}
                </PanelSections>
              </Section>
            </div>
          </InOrder>
        }
      >
        <InOrder place={1}>
          <QuestionsToAnswer agentId={agent.id} focus={focus} headingLevel={3} />
        </InOrder>
        <InOrder place={2}>
          <CallMistakes agentId={agent.id} headingLevel={3} />
        </InOrder>
        <InOrder place={4}>
          <Panel>
            <WhatItKnows slug={slug} agentId={agent.id} />
          </Panel>
        </InOrder>
      </PageColumns>
      {/* As broad as the page: a run's results are long lines and whole chats. */}
      <TestYourAgent agent={agent} slug={slug} canWrite={tryAccess.allowed} />
    </PageStack>
  );
}

function countLine(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/**
 * What the business's agents know, folded to one line, with the way to the Knowledge page. Knowledge
 * belongs to the business and every agent answers from it (D-689), so this never offers a
 * per-agent copy or a second teach form; the teaching happens on the Knowledge page.
 */
function WhatItKnows({ slug, agentId }: { slug: string; agentId: string }) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const teach = useWriteAccess(session, "kb:write", "teach your agents");
  const knows = useKnows(session);
  const profile = useBusinessProfile(session);
  const notes = useKbNotes(session);
  const uploads = useKbUploads(session);

  let line = "Checking…";
  let body;
  if (knows.isLoading) body = <Skeleton rows={3} label="Loading what your agents know" />;
  else if (!knows.data) {
    line = "Could not be read";
    body = (
      <ProblemNotice
        what="What your agents know did not load."
        error={knows.error ?? new Error("Nothing came back.")}
        onRetry={() => void knows.refetch()}
      />
    );
  } else {
    const { facts } = knows.data;
    // Counted by the Knowledge page's own `knowledgeTally` ("N things"), so the two screens
    // agree; said only once every read it adds up has answered.
    if (notes.isError || profile.isError || uploads.isError) line = "Could not be read";
    else if (notes.data && profile.data && uploads.data) {
      const current = uploads.data.filter((u) => u.review_state !== "archived");
      const { total } = knowledgeTally({
        pinned: facts.filter((f) => f.pinned).length,
        facts: knows.data.facts_state === "live" ? facts.filter((f) => !f.pinned).length : 0,
        profile: profile.data,
        files: current.filter((u) => u.source_kind !== "url"),
        links: current.filter((u) => u.source_kind === "url"),
        notes: notes.data.notes.filter((n) => n.state === "in_use").length,
      });
      line = total === 0 ? "Nothing yet" : countLine(total, "thing", "things");
    }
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
    <Disclosure variant="row" headingLevel={3} title="Facts and answers" subtitle={line}>
      <div className="space-y-6">
        {knows.data && knows.error ? <ReadAgainFailed what="What your agents know did not load again." read={knows} /> : null}
        {body}
        {/* The pinned facts above, then which of the others this agent answers at once. */}
        <KnownFactsPanel agentId={agentId} />
        <Link href={href(`/c/${slug}/knowledge`)} className={SECONDARY_BUTTON_SM}>
          <BookOpen aria-hidden className="h-4 w-4" />
          {teach.allowed ? "Teach it more" : "See all it knows"}
        </Link>
      </div>
    </Disclosure>
  );
}

/**
 * TEST YOUR AGENT, folded: one run of every test, one result per test (D-970). A run asks the
 * questions real callers asked, the owner's own tests and the rules every agent keeps
 * (`agents/test_conversations.compose_set`), so the owner's tests are listed here to make,
 * read and delete, never run on their own. Founder, 5 Nov 2026: "practice callers" and
 * "saved tests" were two rows with two run buttons for what the server runs as one set.
 * Its closed row states the last result as a fact (UX-DOCTRINE §3) and how many of the
 * tests are the owner's, and it opens by itself while a run is going or suggested fixes wait.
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
  // Null until the reader opens or closes it; until then it is open exactly when it opened
  // by itself.
  const [open, setOpen] = useState<boolean | null>(null);

  let fact = "Not run yet";
  // "Not run yet" is a claim about the agent, so it waits for the read that can make it.
  if (!tests.data) {
    fact = tests.error ? "Could not be read" : "Checking…";
  } else if (busy) fact = latest?.improving === true ? `${ASSISTANT_NAME} is fixing tests` : "Running now";
  else if (latest?.status === "failed") fact = "Did not finish";
  else if (latest?.status === "done") fact = lastRunLine(countsOf(latest.results), waiting);
  // The owner's own tests are counted only once read; a failed read says so inside.
  const subtitle =
    cases.data && cases.data.cases.length > 0
      ? `${fact} · ${countLine(cases.data.cases.length, "test of your own", "tests of your own")}`
      : fact;
  const shown = open ?? (busy || waiting);

  return (
    // The id is where Pip's hand-off after "Suggest fixes" lands (`copilot/handoff.ts`).
    <div id={PRACTICE_CALLERS_ANCHOR} className="scroll-mt-4">
      <Panel>
        <Disclosure
          variant="row"
          headingLevel={3}
          title="Test your agent"
          // Open, the run below says it.
          subtitle={shown ? undefined : subtitle}
          // `shown`, not `busy || waiting`: <details open> follows its prop, so the bare
          // condition shut the panel on the owner the moment their run finished.
          defaultOpen={shown}
          onToggle={setOpen}
        >
          <PanelSections>
            <TestSection agent={agent} slug={slug} declare={shown} />
            <SavedTests agentId={agent.id} slug={slug} canWrite={canWrite} />
          </PanelSections>
        </Disclosure>
      </Panel>
    </div>
  );
}
