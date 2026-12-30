"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Check } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { AgentMark } from "@/components/console/agentMark";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { useOpenPage } from "@/components/leaveGuard";
import { PRIMARY_BUTTON, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { isDeleted } from "@/lib/agentState";
import { useAgentLifecycle, useAgents, type Agent } from "@/lib/api/agents";
import { LifecycleError, switchedOn } from "../agents/AgentLifecycle";
import {
  useDismissGoLive,
  useFinishGoLive,
  goLiveKey,
  useGoLive,
  type GoLive,
  type GoLiveStep,
} from "@/lib/api/goLive";
import { useWriteAccess } from "@/lib/api/hooks";
import { useCheckNeedsCredit } from "@/lib/api/kyc";
import { useInboundLines } from "@/lib/api/inboundLines";
import { useClientRealm } from "@/lib/api/session";
import { useShellWallet, walletState } from "@/lib/api/wallet";
import { useFromHere } from "@/lib/useWayBack";

import { GO_LIVE_STEPS, type GoLiveStepId } from "@/lib/goLiveSteps";
import { lookup } from "@/lib/lookup";
import { lineState } from "../inbound/lineStatus";
import { GuideTop, StepRail, StepScreen } from "../agents/first/shell";
import { HERO_COPY } from "../billing/WalletHero";
import { PutLineLive } from "../inbound/PutLineLive";
import { GO_LIVE } from "../_ui/copy";
import { Why } from "@/components/why";

const ADD_CREDIT_PATH = "/billing?tab=credits";

/** The owner's steps. */
type Stage = GoLiveStepId;

/** Where a guide that is not finished picks up: the server's first step not done. */
export function stageOf(current: GoLiveStep): Stage {
  // "done", or a step this page was built before: the last one, whose own reads say what is left.
  return GO_LIVE_STEPS.find((step) => step.id === current)?.id ?? "switch_on";
}

/**
 * "GO LIVE" (D-859, founder 23 Oct 2026): the owner's guide after the first payment, on
 * "Meet your agent"'s shell (D-855): its rail, one step at a time, the action pinned in the
 * thumb's reach on a phone.
 *
 * 1. Verify your business: the business check, the agreements and the no-cold-calls pledge,
 *    each with its own button, so the list matches every gate an agent's switch asks.
 * 2. Get your number: the true reason a number cannot be bought yet, one state per gate.
 * 3. Put it live: each line on a number not yet live, then (for an account with no lines) each
 *    agent's own switch, refused in the server's words.
 *
 * Where the owner is comes from the server (`GET /v1/go-live`), so a reload or another device
 * lands on the same step. Nothing names a provider (D-679).
 */
export function GoLiveGuide({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const guide = useGoLive(session);
  const write = useWriteAccess(session, "org:manage", "go live");
  const dismiss = useDismissGoLive(session);
  const dismissFeedback = useActionFeedback(dismiss, { errorDisplay: "inline" });
  const [stage, setStage] = useState<Stage | null>(null);
  // The server's step as last read. When the poll moves it (the check passed, the number
  // was approved), an owner still on the step it moved from is taken on, as the waiting
  // steps promise; one who went Back to another step is left where they are.
  const [serverStage, setServerStage] = useState<Stage | null>(null);
  if (guide.data !== undefined) {
    const now = stageOf(guide.data.current);
    if (now !== serverStage) {
      if (stage === null || stage === serverStage) setStage(now);
      setServerStage(now);
    }
  }

  // Leaves only once it is put away: a refusal is said here, beside the button that was pressed.
  const skip = () => dismiss.mutate(undefined, { onSuccess: () => router.push(href(`/c/${slug}`)) });
  const live = stage === "switch_on" && guide.data?.switch_on === "done";
  const step = live ? GO_LIVE_STEPS.length : stage === null ? 0 : GO_LIVE_STEPS.findIndex((entry) => entry.id === stage);
  const stopped = useCallsStopped();
  const go = (to: Stage) => setStage(to);
  const from = useFromHere();
  const to = (path: string) => from(href(`/c/${slug}${path}`));

  let body: React.ReactNode;
  // A later read that fails must not take the step away.
  if (guide.isError && !guide.data) body = <Panel><ProblemNotice what="Your steps did not load." error={guide.error} onRetry={() => void guide.refetch()} /></Panel>;
  else if (guide.data === undefined || stage === null || write.unknown) body = <Panel><Skeleton rows={5} label="Checking where you are…" /></Panel>;
  else if (!write.allowed)
    body = (
      <Panel className="space-y-4">
        {live ? null : <RestrictionNote reason={write.reason} />}
        <Link href={to("")} className={SECONDARY_BUTTON}>
          {GO_LIVE.dashboard}
        </Link>
      </Panel>
    );
  else {
    const data = guide.data;
    switch (stage) {
      case "verify":
        body = <VerifyStep guide={data} to={to} onNext={() => go("number")} />;
        break;
      case "number":
        body = <NumberStep guide={data} to={to} onBack={() => go("verify")} onNext={() => go("switch_on")} />;
        break;
      default:
        body = (
          <SwitchOnStep
            guide={data}
            agentHref={(id) => to(`/agents/${id}`)}
            lineHref={(id) => to(id === null ? "/inbound" : `/inbound/${id}?from=go-live#line-numbers`)}
            newAgentHref={to("/agents/new")}
            onBack={() => go("number")}
            onFinished={() => router.push(to(""))}
          />
        );
    }
  }

  return (
    <>
      <GuideTop
        summary={!live ? GO_LIVE.subtitle : stopped ? HERO_COPY.stoppedTitle : GO_LIVE.liveHint}
        skip={
          write.allowed && !live
            ? { label: GO_LIVE.skip, pendingLabel: GO_LIVE.skipping, status: dismissFeedback.status, onClick: skip }
            : null
        }
      />
      <PageStack>
        <ProblemNotice error={dismiss.error} />
        {guide.isError && guide.data ? (
          <ProblemNotice what="Your steps did not refresh." error={guide.error} onRetry={() => void guide.refetch()} />
        ) : null}
        {/* The rail is drawn only once the page knows where the owner is, and for someone who can
            take the steps: a failed read or a colleague gets the one notice alone. */}
        {stage === null || !write.allowed || !guide.data ? (
          <section className="min-w-0" aria-label="This step">
            {body}
          </section>
        ) : (
          <PageColumns
            sideFirst
            side={
              <aside className="min-w-0" aria-label="Your progress">
                <Panel>
                  <StepRail steps={GO_LIVE_STEPS} current={step} onGo={(at) => at < step && go(GO_LIVE_STEPS[at].id)} />
                </Panel>
              </aside>
            }
          >
            <section className="min-w-0" aria-label="This step">
              {body}
            </section>
          </PageColumns>
        )}
      </PageStack>
    </>
  );
}

/**
 * Each step's words: a title, ONE short line (`hint`), and the longer reason behind a "Why?"
 * tap (`why`) for an owner who wants it ("buttons, not paragraphs").
 */
type StepCopy = { title: string; hint: string; why?: string };

/** The step's short line, with its reason behind a tap when it has one. */
function hintOf(copy: StepCopy) {
  return (
    <>
      {copy.hint}
      {copy.why ? <Why>{copy.why}</Why> : null}
    </>
  );
}

export const VERIFY_COPY: Record<GoLive["verify"], StepCopy & { action: string | null }> = {
  todo: {
    title: "Verify your business",
    hint: "A short check of who you are.",
    why: "Your own number is bought in your business's name, so this comes first.",
    action: "Verify my business",
  },
  in_review: {
    title: "We're checking your details",
    hint: "Nothing to do. This page moves on by itself.",
    action: null,
  },
  needs_attention: {
    title: "Your details need another look",
    hint: "Open it to see why, then send again.",
    why: "The check could not be finished with what was sent.",
    action: "Open my business check",
  },
  done: {
    title: "Your business is verified",
    hint: "Next, your own number.",
    action: null,
  },
};

/** A free trial whose business check opens with the first payment: that page would only say so. */
const VERIFY_NEEDS_CREDIT: StepCopy & { action: string } = {
  title: "Verify your business",
  hint: "Opens once you add credit.",
  action: "Add credit",
};

/** The three things the first step holds, as the rows the owner ticks off. */
export const VERIFY_ITEMS = {
  business: {
    label: "Business check",
    done: "Verified",
    review: "Being checked",
    refused: "Needs another look",
    todo: "To do",
  },
  agreements: { label: "Agreements", done: "Accepted", todo: "To do", action: "Read and accept" },
  pledge: {
    label: "No-cold-calls pledge",
    done: "Accepted",
    todo: "To do",
    why: "Needed before your agent calls out",
    action: "Accept the pledge",
  },
} as const;

function VerifyStep({ guide, to, onNext }: { guide: GoLive; to: (path: string) => string; onNext: () => void }) {
  const openPage = useOpenPage();
  const { session } = useClientRealm();
  const needsCredit = useCheckNeedsCredit(session, guide.verify === "todo") && guide.verify === "todo";
  const kycDone = guide.verify === "done";
  const agreementsDone = guide.agreements === "done";
  const done = kycDone && agreementsDone;
  const inReview = guide.verify === "in_review";
  // What the main button does: the business check while it is the owner's turn there, then
  // whatever else is left. While we check, the owner's own turn is the agreements, then the pledge.
  const next: "business" | "agreements" | "pledge" | null =
    !kycDone && !inReview ? "business" : !agreementsDone ? "agreements" : inReview && guide.pledge !== "done" ? "pledge" : null;
  // A state this page was built before leads to the page that knows it.
  const check = needsCredit ? VERIFY_NEEDS_CREDIT : (lookup(VERIFY_COPY, guide.verify) ?? VERIFY_COPY.todo);
  const copy: StepCopy = done
    ? VERIFY_COPY.done
    : kycDone
      ? { title: GO_LIVE.agreementsTitle, hint: GO_LIVE.agreementsHint }
      : inReview && next !== null
        ? { ...VERIFY_COPY.in_review, hint: next === "pledge" ? GO_LIVE.meanwhilePledge : GO_LIVE.meanwhileAgreements }
        : check;
  // Each opens a page that leads back here.
  const doors = {
    business: { href: to(needsCredit ? ADD_CREDIT_PATH : "/verify-business"), label: check.action ?? GO_LIVE.seeSent },
    agreements: { href: to("/agreements"), label: VERIFY_ITEMS.agreements.action },
    pledge: { href: to("/verify-business#step-pledge"), label: VERIFY_ITEMS.pledge.action },
  };
  // The row the main button already serves carries no second button for it.
  const door = (id: keyof typeof doors) => (id === next ? null : doors[id]);
  return (
    <StepScreen
      title={copy.title}
      hint={hintOf(copy)}
      primary={
        done ? (
          <>
            Get your number
            <ArrowRight aria-hidden className="h-4 w-4" />
          </>
        ) : (
          next !== null ? doors[next].label : undefined
        )
      }
      onSubmit={() => (done ? onNext() : next !== null ? openPage(doors[next].href) : undefined)}
    >
      <ul className="divide-y divide-line">
        <ItemRow
          label={VERIFY_ITEMS.business.label}
          done={kycDone}
          state={
            kycDone
              ? VERIFY_ITEMS.business.done
              : inReview
                ? VERIFY_ITEMS.business.review
                : guide.verify === "needs_attention"
                  ? VERIFY_ITEMS.business.refused
                  : VERIFY_ITEMS.business.todo
          }
          tone={kycDone ? "ok" : guide.verify === "todo" ? "neutral" : "warn"}
          action={inReview ? door("business") : null}
        />
        <ItemRow
          label={VERIFY_ITEMS.agreements.label}
          done={agreementsDone}
          state={agreementsDone ? VERIFY_ITEMS.agreements.done : VERIFY_ITEMS.agreements.todo}
          action={agreementsDone ? null : door("agreements")}
        />
        <ItemRow
          label={VERIFY_ITEMS.pledge.label}
          done={guide.pledge === "done"}
          state={guide.pledge === "done" ? VERIFY_ITEMS.pledge.done : VERIFY_ITEMS.pledge.todo}
          why={guide.pledge === "done" ? undefined : VERIFY_ITEMS.pledge.why}
          action={guide.pledge === "done" ? null : door("pledge")}
        />
      </ul>
    </StepScreen>
  );
}

/** One thing the step needs: its name, where it stands, and the button that does it. */
function ItemRow({
  label,
  done,
  state,
  tone = done ? "ok" : "neutral",
  why,
  action,
}: {
  label: string;
  done: boolean;
  state: string;
  tone?: "ok" | "warn" | "neutral";
  /** What it is needed for, under its name. */
  why?: string;
  action: { href: string; label: string } | null;
}) {
  return (
    <li className="py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          aria-hidden
          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border ${done ? "border-brand-strong bg-brand-strong text-white" : "border-line"}`}
        >
          {done ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
        </span>
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink">{label}</p>
          <StatusPill tone={tone} className="mt-1">
            {state}
          </StatusPill>
        </div>
      </div>
      {action ? (
        <Link href={action.href} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
          {action.label}
        </Link>
      ) : null}
      </div>
      {/* Under both, so a phone does not break it into a narrow column beside the button. */}
      {why ? <p className="mt-1 pl-7.5 text-meta text-ink-muted">{why}</p> : null}
    </li>
  );
}

type NumberCopy = StepCopy & {
  action: string | null;
  /** Where the action goes, as a path inside the account; null with no action. */
  path: string | null;
};

export const NUMBER_COPY: Record<GoLive["number"], NumberCopy> = {
  locked: {
    title: "Get your number",
    hint: "Opens once your business is verified.",
    action: null,
    path: null,
  },
  add_credit: {
    title: "Get your number",
    hint: "Opens once you add credit.",
    why: "Numbers are for paying accounts. Your free trial uses our shared test line.",
    action: "Add credit",
    path: ADD_CREDIT_PATH,
  },
  ask: {
    title: "Get your number",
    hint: "Ask for one. We get it in your business's name.",
    action: "Ask for a number",
    path: "/phone-number",
  },
  send_certificate: {
    title: "We need one more certificate",
    hint: "Send it, and we go on getting your number.",
    action: "Send the certificate",
    path: "/phone-number",
  },
  being_got: {
    title: "We're getting your number",
    hint: "Leave and come back any time. This page moves on by itself.",
    action: null,
    path: null,
  },
  choose: {
    title: "Choose your number",
    hint: "Your business is approved. Pick the one you want.",
    action: "Choose a number",
    path: "/phone-number",
  },
  done: {
    title: "You have your number",
    hint: "Last step: put it live.",
    action: null,
    path: null,
  },
};

function NumberStep({
  guide,
  to,
  onBack,
  onNext,
}: {
  guide: GoLive;
  to: (path: string) => string;
  onBack: () => void;
  onNext: () => void;
}) {
  const openPage = useOpenPage();
  const copy = lookup(NUMBER_COPY, guide.number) ?? NUMBER_COPY.ask;
  const done = guide.number === "done";
  const locked = guide.number === "locked";
  return (
    <StepScreen
      title={copy.title}
      hint={done && guide.switch_on === "done" ? undefined : hintOf(copy)}
      onBack={onBack}
      primary={
        done ? (
          <>
            Next
            <ArrowRight aria-hidden className="h-4 w-4" />
          </>
        ) : (
          (locked ? GO_LIVE.backToVerify : copy.action) ?? undefined
        )
      }
      onSubmit={() => (done ? onNext() : locked ? onBack() : copy.path !== null ? openPage(to(copy.path)) : undefined)}
    />
  );
}

function SwitchOnStep({
  guide,
  agentHref,
  lineHref,
  newAgentHref,
  onBack,
  onFinished,
}: {
  guide: GoLive;
  agentHref: (id: string) => string;
  /** One line's numbers, or every line (`null`) when there is a choice to make. */
  lineHref: (id: string | null) => string;
  /** Where an account with no agent makes one. */
  newAgentHref: string;
  onBack: () => void;
  onFinished: () => void;
}) {
  const { session } = useClientRealm();
  const agents = useAgents(session);
  const finish = useFinishGoLive(session);
  const finishFeedback = useActionFeedback(finish, { errorDisplay: "inline" });
  // The server's word decides "you're live"; the roster read below refreshes it after a switch.
  const live = guide.switch_on === "done";
  const listed = agents.isSuccess ? agents.data.filter((agent) => !isDeleted(agent)) : [];
  const lines = useInboundLines(session);
  // Once the account has lines a number answers with its line, and only while the line's
  // agent is switched on too, so the switches offered are those of the agents behind the
  // lines on a number. An account with no lines answers by agent, so every agent's switch.
  const onNumbers = new Set(
    lines.isSuccess ? lines.data.filter((line) => line.numbers.length > 0).map((line) => line.agent_id) : [],
  );
  // Switched on, but every line it answers is still a draft: its line's row says so, and
  // "Taking calls" under it would not be true.
  const answered = lines.isSuccess ? lines.data.filter((line) => line.numbers.length > 0) : [];
  const onlyWaiting = new Set(
    answered
      .map((line) => line.agent_id)
      .filter((id) => !answered.some((line) => line.live && line.agent_id === id)),
  );
  // An account with lines is answered only through them, so a number on none of them (bought to
  // call out from, or taken off its line) leaves nothing to switch on until it joins one.
  const numberOffLine = !live && lines.isSuccess && lines.data.length > 0 && onNumbers.size === 0;
  const switches = !lines.isSuccess
    ? []
    : lines.data.length === 0
      ? listed
      : listed.filter((agent) => onNumbers.has(agent.id) && !(agent.status === "live" && onlyWaiting.has(agent.id)));
  const toSwitch = switches.filter((agent) => agent.status !== "live").length;
  // A line waiting to be put live has the filled button (`WaitingLines`).
  const lineFirst = answered.some((line) => !line.live && lineState(line) === "not_live");
  return (
    <StepScreen
      title={live ? GO_LIVE.liveTitle : GO_LIVE.switchTitle}
      hint={live ? undefined : GO_LIVE.switchHint}
      onBack={onBack}
      primary={live ? GO_LIVE.dashboard : undefined}
      status={finishFeedback.status}
      successLabel="Done"
      onSubmit={() => finish.mutate(undefined, { onSuccess: onFinished })}
    >
      <WaitingLines lines={lines} />
      {numberOffLine ? (
        <NothingYet message={GO_LIVE.numberOffLine}>
          <Link href={lineHref(lines.data.length === 1 ? lines.data[0].id : null)} className={PRIMARY_BUTTON}>
            {GO_LIVE.putNumberOnLine}
          </Link>
        </NothingYet>
      ) : null}
      {agents.isError ? <ProblemNotice what="Your agents did not load." error={agents.error} onRetry={() => void agents.refetch()} /> : null}
      {agents.isPending ? <Skeleton rows={2} label="Getting your agents…" /> : null}
      {switches.length > 0 ? (
        <ul className="divide-y divide-line">
          {switches.map((agent) => (
            <SwitchRow key={agent.id} agent={agent} agentHref={agentHref(agent.id)} only={toSwitch === 1 && !lineFirst} />
          ))}
        </ul>
      ) : agents.isSuccess && listed.length === 0 ? (
        // Every agent deleted, or none made yet: the step has nothing to switch on, so it
        // says so and points at the one thing that gives it something.
        <NothingYet message={GO_LIVE.noAgent}>
          <Link href={newAgentHref} className={PRIMARY_BUTTON}>
            {GO_LIVE.makeAgent}
          </Link>
        </NothingYet>
      ) : null}
      {finish.error ? <ProblemNotice error={finish.error} /> : null}
    </StepScreen>
  );
}

/** A step with nothing in it yet: what is missing and the one button that gives it, at the step's own edge. */
function NothingYet({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <p className="text-body text-ink">{message}</p>
      {children}
    </div>
  );
}

/**
 * Since Inbound lines (D-997) a number answers with its line: a draft line on a number (the
 * first run's, or the first line a bought number went to) takes no calls until it is put
 * live, so it comes first and says so. A read that failed or has not arrived says that
 * rather than reading as "no line is waiting".
 */
function WaitingLines({ lines }: { lines: ReturnType<typeof useInboundLines> }) {
  if (lines.error) return <ProblemNotice what="Your lines did not load." error={lines.error} onRetry={() => void lines.refetch()} />;
  if (!lines.data) return <Skeleton rows={1} label="Getting your lines…" />;
  const waiting = lines.data.filter((line) => !line.live && line.numbers.length > 0);
  if (waiting.length === 0) return null;
  const filled = waiting.find((line) => lineState(line) === "not_live")?.id;
  return (
    <section aria-labelledby="go-live-lines" className="space-y-2">
      <h3 id="go-live-lines" className="text-heading text-ink">
        {GO_LIVE.linesTitle}
      </h3>
      <ul className="divide-y divide-line">
        {waiting.map((line) => (
          <li key={line.id} className="py-3.5 first:pt-0 last:pb-0">
            <PutLineLive line={line} guide quiet={line.id !== filled} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Out of credit, every agent is silent though its switch stands on, so none is said to take calls. */
function useCallsStopped(): boolean {
  const wallet = useShellWallet(useClientRealm().session);
  return wallet !== undefined && walletState(wallet) === "stopped";
}

/** One agent and its own switch: the server's refusal is shown as it is worded. */
function SwitchRow({
  agent,
  agentHref,
  only,
}: {
  agent: Agent;
  agentHref: string;
  /** The one agent left to switch on, so its button is the step's filled one. */
  only: boolean;
}) {
  const { session } = useClientRealm();
  const lifecycle = useAgentLifecycle(session, agent.id);
  const lifecycleFeedback = useActionFeedback(lifecycle, {
    errorDisplay: "inline",
    successToast: (result, key) => (key === "activate" ? switchedOn(result) : null),
  });
  const client = useQueryClient();
  const isLive = agent.status === "live";
  const stopped = useCallsStopped();
  return (
    <li className="space-y-2 py-3.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <AgentMark id={agent.id} name={agent.name} size="lg" />
          <div className="min-w-0">
            <Link href={agentHref} className="block break-words text-body font-semibold text-ink hover:underline touch:relative touch:after:absolute touch:after:-inset-y-3 touch:after:inset-x-0 touch:after:content-['']">
              {agent.name}
            </Link>
            {isLive ? (
              <StatusPill tone={stopped ? "stop" : "ok"} className="mt-0.5">
                {stopped ? "Calls stopped" : GO_LIVE.taking}
              </StatusPill>
            ) : (
              <p className="text-meta text-ink-muted">{GO_LIVE.off}</p>
            )}
          </div>
        </div>
        {isLive ? null : (
          <ActionButton
            variant={only ? "primary" : "secondary"}
            status={lifecycleFeedback.status}
            pendingLabel="Switching on…"
            successLabel="Switched on"
            onClick={() =>
              lifecycle.mutate("activate", {
                onSuccess: () => void client.invalidateQueries({ queryKey: goLiveKey(session.orgSlug) }),
              })
            }
          >
            Switch on
          </ActionButton>
        )}
      </div>
      <LifecycleError error={lifecycle.error} />
    </li>
  );
}
