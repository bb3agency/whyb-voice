"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ClipboardCheck, ScrollText } from "lucide-react";

import { configHref } from "@/app/admin/ops/config/configTopics";
import { FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { RowValue } from "@/components/console/rowValue";
import { TEXT_ACTION_SM } from "@/components/console/section";
import {
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
  formatINRExact,
  formatIST,
} from "@/components/ui";
import {
  TRY_ENDED_WORDS,
  replayLine,
  useDecideRepair,
  useTakeBackRepair,
  type RepairAsk,
  type RepairTry,
  type Repairs,
  type SharedRule,
} from "@/lib/api/callMistakes";
import { viewAsHref } from "@/lib/api/session";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { useClientNames } from "../useClientNames";

import { Fact, RuleBox } from "./Fact";

/** The row that holds what a person decides. A mistake's own link opens it (`#said_again`). */
export const WAITING_ROW = "waiting";

/** What the row says first when it is open: how much of the work is left for a person. */
function leftLine(data: Repairs): string {
  const { found, fixed, waiting } = data.totals;
  const seen = `${formatCountOf(found, "mistake")} found in ${data.window_days} days`;
  if (found === 0) return repairsLine(data);
  return data.asks.length > 0
    ? `${formatCount(waiting)} of ${seen} ${waiting === 1 ? "needs" : "need"} a person.`
    : `${seen}, ${formatCount(fixed)} fixed by itself.`;
}

/** The healer's results in one line: what it found, and who has each one now. */
export function repairsLine(data: Repairs): string {
  const { found, fixed, proving, waiting, pip_off } = data.totals;
  if (found === 0) return `No mistake on calls in the last ${data.window_days} days.`;
  const parts = [
    `${formatCount(found)} found in ${data.window_days} days`,
    `${formatCount(fixed)} fixed by itself`,
    `${formatCount(proving)} being worked on`,
    `${formatCount(waiting)} waiting for a person`,
  ];
  if (pip_off > 0) parts.push(`${formatCount(pip_off)} waiting until Pip is on for the account`);
  return `${parts.join(" · ")}.`;
}

/**
 * What the healer did about call mistakes, and what is left for a person (D-1156): one row per
 * mistake, never per call or agent, and only once its automatic repairs are spent or several
 * agents make it. Each says what callers heard, what was tried and what each try showed, and one
 * rule to accept or leave.
 */
export function RepairsPanel({ data }: { data: Repairs }) {
  // A press that ends a row takes its button with it; the reader is put on the panel.
  const { ref, arrive } = useArrivalFocus<HTMLDivElement>();
  const waiting = data.asks.length;
  const filled = data.asks.findIndex((ask) => ask.proposal !== null);
  return (
    <FoldSection
      id={WAITING_ROW}
      title="Waiting for you"
      tone="compliance"
      icon={ClipboardCheck}
      value={
        <RowValue chip={waiting > 0 ? formatCount(waiting) : data.on ? null : "Repairs off"}>
          {waiting > 0 ? data.asks.map((ask) => ask.label).join(", ") : "Nothing"}
        </RowValue>
      }
      done={waiting === 0 && data.on}
      // What a person has to decide is the one part here that is work, so it stands open.
      defaultOpen={waiting > 0}
      info={
        <>
          <p>{repairsLine(data)}</p>
          <p>
            Each mistake is repaired by itself: in the script line that causes it, or by one rule in the agent&apos;s own
            call rules. A rule goes in only after the call it happened on was replayed with it and it clearly helped.
          </p>
          <p>
            Replays cost us {formatINRExact(data.spent_today_inr)} of {formatINRExact(data.daily_limit_inr)} allowed
            today. Clients are never charged for them.
          </p>
        </>
      }
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="group"
        aria-label={waiting > 0 ? "Waiting for you" : "Nothing is waiting for you"}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
      >
        <p className="text-body text-ink-muted">{leftLine(data)}</p>
        {data.on ? null : (
          <p className="mt-1 text-body text-ink">
            Automatic repairs are off, so nothing new is tried.{" "}
            <Link href={configHref({ topic: "repairs" })} className="font-emphasis underline underline-offset-2">
              Open the healer&apos;s settings
            </Link>
          </p>
        )}
        {waiting > 0 ? (
          <ul className="mt-1.5 divide-y divide-line" aria-label="Mistakes waiting for you">
            {data.asks.map((ask, at) => (
              <AskRow key={ask.kind} ask={ask} filled={at === filled} onDecided={arrive} />
            ))}
          </ul>
        ) : null}
      </div>
    </FoldSection>
  );
}

/** The rules every client's agents carry, each with the way to take it out again. */
export function SharedRules({ rules }: { rules: readonly SharedRule[] }) {
  const { ref, arrive } = useArrivalFocus<HTMLUListElement>();
  if (rules.length === 0) return null;
  return (
    <FoldSection id="shared-rules" title="Rules every agent has" tone="settings" icon={ScrollText} value={formatCountOf(rules.length, "rule")}>
      <ul
        ref={ref}
        tabIndex={-1}
        className="divide-y divide-line rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
        aria-label="Rules every agent has"
      >
        {rules.map((rule) => (
          <SharedRuleRow key={rule.kind} rule={rule} onTaken={arrive} />
        ))}
      </ul>
    </FoldSection>
  );
}

/** A rule accepted for every client's agents, and the way to take it out again. */
function SharedRuleRow({ rule, onTaken }: { rule: SharedRule; onTaken: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const takeBack = useTakeBackRepair();
  const feedback = useActionFeedback(takeBack, { errorDisplay: "inline", successToast: "The rule is coming out" });
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 max-w-prose flex-1 basis-60 space-y-0.5 [overflow-wrap:anywhere]">
        <p className="text-body text-ink">{`“${rule.rule}”`}</p>
        <p className="text-meta text-ink-muted">
          Against: {rule.label}. Since {formatIST(rule.accepted_at)}
          {rule.accepted_by ? `, accepted by ${rule.accepted_by}` : ""}.
        </p>
      </div>
      <button
        type="button"
        className={SECONDARY_BUTTON_SM}
        aria-label={`Take it out: ${rule.label}`}
        onClick={() => setConfirming(true)}
      >
        Take it out
      </button>
      {confirming ? (
        <ConfirmDialog
          title={`Take this rule out: ${rule.label}`}
          confirmLabel="Take it out"
          pendingLabel="Taking it out…"
          pending={takeBack.isPending}
          status={feedback.status}
          error={takeBack.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            onTaken();
            takeBack.mutate(rule.kind, { onSuccess: () => setConfirming(false) });
          }}
        >
          <div className="space-y-3">
            <RuleBox rule={rule.rule} />
            <p>Every client&apos;s agents are published again now without it.</p>
          </div>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function AskRow({
  ask,
  filled,
  onDecided,
}: {
  ask: RepairAsk;
  /** Its button is the page's one filled button: the first ask with a rule to use. */
  filled: boolean;
  onDecided: () => void;
}) {
  const [showTries, setShowTries] = useState(false);
  const triesId = useId();
  const [asking, setAsking] = useState<"accept" | "dismiss" | null>(null);
  const decide = useDecideRepair();
  const accept = useActionFeedback(decide, { errorDisplay: "inline", successToast: "The rule is going in" });
  const dismiss = useDecideRepair();
  const dismissing = useActionFeedback(dismiss, {
    errorDisplay: "inline",
    successToast: "Dismissed",
    successDescription: "If callers hear it again, the repairs start over.",
  });
  const send = (by: typeof decide, decision: "accept" | "dismiss") => {
    // Said before the answer: the list is read again first, and the row may leave with it.
    onDecided();
    by.mutate({ ask, decision }, { onSuccess: () => setAsking(null) });
  };
  const calls = ask.cases.reduce((sum, c) => sum + c.calls, 0);
  const newest = ask.cases.flatMap((c) => c.examples).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  const { proposal } = ask;
  const agents = ask.cases.map((c) => c.agent_name || "An agent");
  return (
    <li
      id={`decide-${ask.kind}`}
      tabIndex={-1}
      className="scroll-mt-24 space-y-3 rounded-sm py-4 first:pt-1.5 last:pb-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
    >
      <div className="space-y-0.5 [overflow-wrap:anywhere]">
        <h3 className="text-body font-semibold text-ink">{ask.label}</h3>
        <p className="text-meta text-ink-muted">
          Callers heard it on {formatCountOf(calls, "call")} · {agents[0]}
          {agents.length > 1 ? ` and ${agents.length - 1} more` : ""}
        </p>
        <p className="text-body text-ink">
          {ask.everyone
            ? `${formatCountOf(agents.length, "agent")} make it, so our own rules cause it. One rule stopped it on a replay.`
            : "The automatic repairs did not stop it."}
        </p>
      </div>
      {proposal ? (
        <RuleBox
          about={
            proposal.scope === "everyone"
              ? "Proposed rule for every client's agents"
              : proposal.proven
                ? "Proposed rule"
                : "Best rule tried so far"
          }
          rule={proposal.rule}
          note={replayLine(proposal)}
        />
      ) : null}
      {/* While the box below is closed this is the ask's last line, so it takes no gap for it. */}
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${showTries ? "" : "mb-0!"}`}>
        <div className="flex flex-wrap items-center gap-2">
          {proposal ? (
            <button
              type="button"
              className={filled ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM}
              aria-label={`Use this rule: ${ask.label}`}
              onClick={() => setAsking("accept")}
            >
              Use this rule
            </button>
          ) : null}
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            aria-label={`Dismiss: ${ask.label}`}
            onClick={() => setAsking("dismiss")}
          >
            Dismiss
          </button>
        </div>
        {/* On a phone these words are the ask's last line: the target's room under them would double the foot. */}
        <div className={`flex flex-wrap items-center gap-x-1 max-sm:-ml-2 ${showTries ? "" : "max-sm:touch:-mb-3"}`}>
          <button
            type="button"
            className={TEXT_ACTION_SM}
            aria-expanded={showTries}
            aria-controls={triesId}
            aria-label={`What was tried: ${ask.label}`}
            onClick={() => setShowTries((was) => !was)}
          >
            What was tried
          </button>
          {newest ? (
            <a
              href={viewAsHref(newest.client_slug, `/calls/${newest.call_id}`)}
              className={TEXT_ACTION_SM}
              aria-label={`Open the newest call: ${ask.label}`}
            >
              Open the newest call
            </a>
          ) : null}
        </div>
      </div>
      <div
        id={triesId}
        hidden={!showTries}
        className="max-w-prose space-y-3 rounded-md bg-ink/[0.03] p-3 text-meta text-ink-muted dark:bg-white/5"
      >
        <div className="space-y-1">
          <Fact name="What it should do">{ask.instead}</Fact>
          {ask.platform_rule ? <Fact name="Our rule">{ask.platform_rule}</Fact> : null}
        </div>
        <Tries ask={ask} />
      </div>
      {asking === "accept" && proposal ? (
        <ConfirmDialog
          title={`Use this rule against: ${ask.label}`}
          confirmLabel="Use this rule"
          pendingLabel="Putting it in…"
          tone="primary"
          pending={decide.isPending}
          status={accept.status}
          error={decide.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => send(decide, "accept")}
        >
          <div className="space-y-3">
            <RuleBox rule={proposal.rule} />
            <p>
              {proposal.scope === "everyone"
                ? "It goes into the call rules of every client's agents, and they are published again now."
                : `It goes into the call rules of ${agents.join(", ")}. The next calls are watched, and it comes out if it does not help.`}
            </p>
          </div>
        </ConfirmDialog>
      ) : null}
      {asking === "dismiss" ? (
        <ConfirmDialog
          title={`Dismiss: ${ask.label}`}
          confirmLabel="Dismiss"
          pendingLabel="Dismissing…"
          tone="primary"
          pending={dismiss.isPending}
          status={dismissing.status}
          error={dismiss.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => send(dismiss, "dismiss")}
        >
          <p>Every agent stays as it is. If callers hear it again, the repairs start over.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function Tries({ ask }: { ask: RepairAsk }) {
  const several = ask.cases.length > 1;
  const nameOf = useClientNames();
  return (
    <ul className="space-y-2">
      {ask.cases.map((c) => (
        <li key={c.agent_id}>
          {several ? (
            <p className="font-semibold text-ink">
              {c.agent_name || "An agent"}, {nameOf(c.client_slug) ?? c.client_slug}
            </p>
          ) : null}
          {c.tries.length === 0 ? (
            <p>{ask.everyone ? "Its repair is in." : "Nothing could be tried."}</p>
          ) : (
            <ol className="space-y-1.5">
              {c.tries.map((t, n) => (
                <TryLine key={`${t.at}-${n}`} tried={t} />
              ))}
            </ol>
          )}
        </li>
      ))}
    </ul>
  );
}

function TryLine({ tried }: { tried: RepairTry }) {
  const replay = replayLine(tried);
  return (
    <li className="[overflow-wrap:anywhere]">
      {tried.rule ? <span className="text-ink">{`“${tried.rule}” `}</span> : null}
      {!tried.rule && tried.source === "words" ? <span className="text-ink">A rule naming its own words. </span> : null}
      {tried.ended_because ? TRY_ENDED_WORDS[tried.ended_because] : null}
      {replay ? ` ${replay}.` : null} {formatIST(tried.at)}
    </li>
  );
}
