"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Check, CircleSlash, X } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NOTICE_BAR, ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import type { Session } from "@/lib/api/client";
import { useConfirmChanges, type CopilotSetResult } from "@/lib/api/copilot";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { handoffFor } from "@/lib/copilot/handoff";
import type { DraftFrame } from "@/lib/copilot/liveEvents";
import type { CopilotProposal } from "@/lib/copilot/types";
import { lookup } from "@/lib/lookup";

import { CONSEQUENTIAL, canRetry } from "./cardRules";
import { useArmed, useExpired } from "./cardTimers";
import { StepLines, isLines } from "./stepLines";

/**
 * SEVERAL CHANGES ON ONE CARD (D-1316): each with a tick, all ticked, and one button that makes
 * the ticked ones in order.
 *
 * It is `ProposalCard` for more than one, and keeps its rules: the words are the server's, it is
 * plainly a suggestion until a result has come back, the button ignores a press meant for
 * whatever was there a moment earlier, it goes away when the tokens expire, and focus moves once,
 * when the button that was pressed is gone. What calls someone, costs money or needs an emailed
 * code is never listed here; the server keeps it on a card of its own.
 *
 * EACH LINE CARRIES ITS OWN UNDO SENTENCE, because the changes differ in exactly that: one can be
 * put back with a press and the next cannot be put back at all.
 *
 * AFTERWARDS THE LIST STAYS, each line with what became of it. One that failed says why beside
 * the ones that were made, and one the person left out is still named, so the card remains a
 * true record of what was offered and what was done.
 */
export function ChangeSetCard({
  session,
  changes,
  onDismiss,
  onDecided,
  onDraft,
}: {
  session: Session;
  changes: CopilotProposal[];
  onDismiss: () => void;
  onDecided?: () => void;
  onDraft?: (draft: DraftFrame) => void;
}) {
  const confirm = useConfirmChanges(session, changes);
  const feedback = useActionFeedback(confirm, { errorDisplay: "inline" });
  const card = useRef<HTMLDivElement>(null);
  const id = useId();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const armed = useArmed();
  // Minted one after another, so the first to stop verifying ends the card for all of them.
  const expired = useExpired(changes.map((change) => change.expires_at).sort()[0] ?? "");

  const ticked = changes.filter((change) => !left.has(change.token));
  const results = confirm.data;
  const sent = confirm.variables ?? [];
  const decided = results !== undefined;

  useEffect(() => {
    if (!decided) return;
    card.current?.focus();
    onDecided?.();
  }, [decided, onDecided]);

  useEffect(() => {
    for (const result of results ?? []) {
      if (result.outcome?.draft) onDraft?.(result.outcome.draft);
    }
  }, [results, onDraft]);

  const toggle = useCallback((token: string) => {
    setLeft((previous) => {
      const next = new Set(previous);
      if (!next.delete(token)) next.add(token);
      return next;
    });
  }, []);

  if (results !== undefined) {
    const made = results.filter((result) => result.status === "done" || result.status === "already").length;
    return (
      <div
        ref={card}
        tabIndex={-1}
        role="group"
        aria-labelledby={`${id}-title`}
        className={`border-l-2 ${NOTICE_BAR.neutral} py-1 pl-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`}
      >
        <p id={`${id}-title`} className="text-body font-semibold text-ink">
          {madeLine(made, results.length)}
        </p>
        <ul className="mt-2 space-y-2">
          {changes.map((change) => {
            const at = sent.indexOf(change.token);
            return (
              <ResultRow
                key={change.token}
                change={change}
                result={at === -1 ? null : (results[at] ?? null)}
                session={session}
              />
            );
          })}
        </ul>
      </div>
    );
  }

  const retryable = confirm.isError && canRetry(confirm.error);
  // Some may have been made by the press nobody heard back from, so the ticks stay as they were
  // sent: a change unticked now would read "left out" though it was made.
  const unsure = outcomeUnknown(confirm.error);
  const consequential = ticked.some((change) => lookup(CONSEQUENTIAL, change.tool) ?? false);
  const label = `Make ${countOf(ticked.length)}`;
  return (
    <div
      ref={card}
      tabIndex={-1}
      role="group"
      aria-labelledby={`${id}-title`}
      data-pip="decide"
      className={`border-l-2 ${NOTICE_BAR.neutral} py-1 pl-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`}
    >
      <p data-pip="decide-label" className="text-meta font-semibold text-ink-muted">
        {unsure
          ? "Suggestion. Some of it may have gone through."
          : "Suggestion. Nothing has happened yet."}
      </p>
      <p id={`${id}-title`} className="mt-1 text-body font-semibold text-ink">
        {countOf(changes.length)}
      </p>
      <ul className="mt-1 divide-y divide-line">
        {changes.map((change, index) => (
          <li key={change.token}>
            {/* The whole row is the box's label, so a thumb can land anywhere on it. */}
            <label
              htmlFor={`${id}-${index}`}
              className="flex cursor-pointer select-none items-start gap-2.5 py-2.5"
            >
              <input
                id={`${id}-${index}`}
                type="checkbox"
                checked={!left.has(change.token)}
                disabled={confirm.isPending || expired || unsure}
                onChange={() => toggle(change.token)}
                aria-describedby={`${id}-${index}-what`}
                className="mt-[3px] shrink-0 touch:mt-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold text-ink">{change.title}</span>
                <span id={`${id}-${index}-what`} className="mt-0.5 block text-meta text-ink-muted">
                  <Becomes change={change} />
                  <span className="mt-0.5 block text-ink-faint">{change.reversal}</span>
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {expired ? (
        <p className="mt-2 text-meta text-ink-muted">
          {unsure
            ? `These suggestions have expired. Check which were made, then ask ${ASSISTANT_NAME} for the rest.`
            : `These suggestions have expired and nothing was changed. Ask ${ASSISTANT_NAME} again.`}
        </p>
      ) : (
        (!confirm.isError || retryable) && (
          <div className="mt-2 flex flex-wrap gap-2 max-sm:*:flex-auto">
            <ActionButton
              status={retryable ? "error" : feedback.status}
              variant={consequential ? "danger" : "primary"}
              disabled={!armed}
              waitingFor={ticked.length === 0 ? "Tick at least one change." : null}
              onClick={() => feedback.run(ticked.map((change) => change.token))}
              aria-label={retryable ? `Try again: ${label}` : undefined}
              pendingLabel="Making them…"
              successLabel="Done"
            >
              {label}
            </ActionButton>
            <ActionButton
              variant="secondary"
              successLabel="Dismissed"
              disabled={confirm.isPending}
              onClick={onDismiss}
              aria-label={`Dismiss: ${countOf(changes.length)}`}
            >
              Dismiss
            </ActionButton>
          </div>
        )
      )}
      {confirm.isError && (
        <div className="mt-2 space-y-2">
          <ProblemNotice error={confirm.error} />
          {!retryable && (
            <button type="button" onClick={onDismiss} className={SECONDARY_BUTTON}>
              Dismiss
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function countOf(count: number): string {
  return count === 1 ? "1 change" : `${count} changes`;
}

function madeLine(made: number, tried: number): string {
  if (made === tried) return `${countOf(made)} made`;
  return made === 0 ? "Nothing was changed" : `${made} of ${countOf(tried)} made`;
}

/** What it is now and what it becomes, on one line, or as a list where the server sent lines. */
function Becomes({ change }: { change: CopilotProposal }) {
  if (isLines(change.proposed)) return <StepLines text={change.proposed} className="text-ink" />;
  return (
    <>
      {change.current !== null ? (
        <>
          Now <span className="text-ink">{change.current}</span>, then{" "}
        </>
      ) : (
        "Becomes "
      )}
      <span className="text-ink">{change.proposed}</span>
    </>
  );
}

/** One change after the press: made, not made and why, or left out. */
function ResultRow({
  change,
  result,
  session,
}: {
  change: CopilotProposal;
  result: CopilotSetResult | null;
  session: Session;
}) {
  const made = result?.status === "done" || result?.status === "already";
  const Icon = result === null ? CircleSlash : made ? Check : X;
  const outcome = result?.outcome ?? null;
  const handoff = outcome?.applied ? handoffFor(outcome.tool, session.orgSlug, outcome.object_id) : null;
  return (
    <li className="flex items-start gap-2">
      <Icon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${made ? "text-ink" : "text-ink-muted"}`} />
      <div className="min-w-0 flex-1">
        <p className={`text-meta font-semibold ${result === null ? "text-ink-muted" : "text-ink"}`}>
          {change.title}
          <span className="sr-only">{result === null ? ", left out" : made ? ", made" : ", not made"}</span>
        </p>
        <p className="mt-0.5 whitespace-pre-line break-words text-meta text-ink-muted [overflow-wrap:anywhere]">
          {result === null ? "You left this one out." : result.detail}
        </p>
        {handoff && (
          <Link href={handoff.path} className={`mt-1.5 ${SECONDARY_BUTTON_SM}`}>
            {handoff.label}
            <ArrowRight aria-hidden className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </li>
  );
}
