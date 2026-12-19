"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import {
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
  formatINR,
  formatIST,
} from "@/components/ui";
import { Why } from "@/components/why";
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
  if (pip_off > 0) parts.push(`${formatCount(pip_off)} waiting for the owner to turn Pip on`);
  return `${parts.join(" · ")}.`;
}

/**
 * What the healer did about call mistakes, and what is left for a person (D-1156): one row per
 * mistake, never per call or agent, and only once its automatic repairs are spent or several
 * agents make it. Each says what callers heard, what was tried and what each try showed, and one
 * rule to accept or leave.
 */
export function RepairsPanel({ data }: { data: Repairs }) {
  return (
    <Section
      panel
      title={data.asks.length > 0 ? "Waiting for you" : "Nothing is waiting for you"}
      description={repairsLine(data)}
      info={
        <>
          <p>
            Each mistake is repaired by itself: in the script line that causes it, or by one rule in the agent&apos;s own
            call rules. A rule goes in only after the call it happened on was replayed with it and it clearly helped.
          </p>
          <p>
            Replays cost us {formatINR(data.spent_today_inr)} of {formatINR(data.daily_limit_inr)} allowed today. Clients
            are never charged for them.
          </p>
        </>
      }
    >
      {data.on ? null : (
        <p className="mb-2 text-body text-ink">
          Automatic repairs are switched off in configuration, so nothing new is tried.
        </p>
      )}
      {data.asks.length > 0 ? (
        <ul className="divide-y divide-line" aria-label="Mistakes waiting for you">
          {data.asks.map((ask) => (
            <AskRow key={ask.kind} ask={ask} />
          ))}
        </ul>
      ) : null}
      {data.shared_rules.length > 0 ? (
        <Why label={`Rules every agent has (${formatCount(data.shared_rules.length)})`}>
          <ul className="space-y-2" aria-label="Rules every agent has">
            {data.shared_rules.map((rule) => (
              <SharedRuleRow key={rule.kind} rule={rule} />
            ))}
          </ul>
        </Why>
      ) : null}
    </Section>
  );
}

/** A rule accepted for every client's agents, and the way to take it out again. */
function SharedRuleRow({ rule }: { rule: SharedRule }) {
  const [confirming, setConfirming] = useState(false);
  const takeBack = useTakeBackRepair();
  const feedback = useActionFeedback(takeBack, { errorDisplay: "inline", successToast: "The rule is coming out" });
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
        <span className="text-ink">{`“${rule.rule}”`}</span> Against: {rule.label}. Since {formatIST(rule.accepted_at)}{rule.accepted_by ? `, accepted by ${rule.accepted_by}` : ""}
      </p>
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
          onConfirm={() => feedback.run(rule.kind)}
        >
          <p>Every client&apos;s agents are published again now without it.</p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function AskRow({ ask }: { ask: RepairAsk }) {
  const [confirming, setConfirming] = useState(false);
  const decide = useDecideRepair();
  const accept = useActionFeedback(decide, { errorDisplay: "inline", successToast: "The rule is going in" });
  const dismiss = useDecideRepair();
  const dismissing = useActionFeedback(dismiss, { errorDisplay: "inline" });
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
          Callers heard it on {formatCountOf(calls, "call")} · {agents.slice(0, 3).join(", ")}
          {agents.length > 3 ? ` and ${agents.length - 3} more` : ""}
        </p>
        <p className="text-body text-ink">
          {ask.everyone
            ? `${formatCountOf(agents.length, "agent")} make it, so our own rules cause it. One rule stopped it on a replay.`
            : "The automatic repairs did not stop it."}
        </p>
      </div>
      {proposal ? (
        <div className="max-w-prose rounded-md bg-ink/[0.03] p-3 dark:bg-white/5">
          <p className="text-meta text-ink-muted">
            {proposal.scope === "everyone"
              ? "Proposed rule for every client's agents"
              : proposal.proven
                ? "Proposed rule"
                : "Best rule tried so far"}
          </p>
          <p className="mt-0.5 text-body text-ink [overflow-wrap:anywhere]">
            {proposal.rule ?? "It names the agent's own words, which stay on the client's account."}
          </p>
          {replayLine(proposal) ? (
            <p className="mt-1 text-meta tabular-nums text-ink-muted">{replayLine(proposal)}</p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {proposal ? (
          <button
            type="button"
            className={PRIMARY_BUTTON_SM}
            aria-label={`Use this rule: ${ask.label}`}
            onClick={() => setConfirming(true)}
          >
            Use this rule
          </button>
        ) : null}
        <ActionButton
          variant="secondary-sm"
          aria-label={`Dismiss: ${ask.label}`}
          status={dismissing.status}
          pendingLabel="Dismissing…"
          successLabel="Dismissed"
          onClick={() => dismissing.run({ ask, decision: "dismiss" })}
        >
          Dismiss
        </ActionButton>
        {newest ? (
          <a
            href={viewAsHref(newest.client_slug, `/calls/${newest.call_id}`)}
            className={`${TEXT_ACTION_SM} max-sm:-ml-2`}
            aria-label={`Open the newest call: ${ask.label}`}
          >
            Open the newest call
          </a>
        ) : null}
      </div>
      {dismiss.error ? <ProblemNotice error={dismiss.error} /> : null}
      <Why label="What was tried">
        <Tries ask={ask} />
        <p>What it should do: {ask.instead}</p>
        {ask.platform_rule ? <p>Our own rule: {ask.platform_rule}</p> : null}
        <p>Dismiss leaves every agent as it is. If callers hear it again, the repairs start over.</p>
      </Why>
      {confirming && proposal ? (
        <ConfirmDialog
          title={`Use this rule against: ${ask.label}`}
          confirmLabel="Use this rule"
          pendingLabel="Putting it in…"
          tone="primary"
          pending={decide.isPending}
          status={accept.status}
          error={decide.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => accept.run({ ask, decision: "accept" })}
        >
          <p>
            {proposal.scope === "everyone"
              ? "It goes into the call rules of every client's agents, and they are published again now."
              : `It goes into the call rules of ${agents.join(", ")}. The next calls are watched, and it comes out if it does not help.`}
          </p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}

function Tries({ ask }: { ask: RepairAsk }) {
  const several = ask.cases.length > 1;
  return (
    <ul className="space-y-2">
      {ask.cases.map((c) => (
        <li key={c.agent_id}>
          {several ? (
            <p className="font-medium text-ink">
              {c.agent_name || "An agent"}, {c.client_slug}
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
