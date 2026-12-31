"use client";

import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { ResultChip } from "@/components/console/resultChip";
import type { CallDetail } from "@/lib/api/client";
import {
  callOutcome,
  callbackLine,
  goalLine,
  langAttr,
  needsAttention,
  nextStepLine,
  outcomeAside,
  verdictLead,
} from "@/lib/callReview";
import { useLook } from "@/lib/look";
import type { ResultFamily } from "@/lib/resultTone";
import { say, sayGiven, sayWith } from "@/lib/words/say";

import { OutcomeDot, isLive } from "../callColumns";

/** What the second reading adds to the verdict (`insightRowsOf`). */
export interface InsightRows {
  cameTo: string;
  family: ResultFamily;
  step: { text: string; note: string | null; callBack: boolean } | null;
}

/**
 * THE VERDICT — the screen's primary surface (UX-DOCTRINE §1): how the call ended and
 * why, what was said in a few sentences, what happens next, and the one action.
 *
 * Everything an owner opens a call to learn sits here, above the recording and the
 * transcript, so a phone shows the answer and the action without a scroll. The summary is
 * in the account's language of notes whichever language the Conversation is read in; the outcome is
 * the founder's vocabulary with a one-line reason (decision 6). The warning tone is used
 * only when the call needs a person. The call log's kind-of-ending dot sits beside
 * whichever line here says the same words as the call's row, so a colour seen in the list
 * is found again on the call.
 */
export function CallVerdict({
  detail,
  action,
  insightRows = null,
  callbackControls,
}: {
  detail: CallDetail;
  action: ReactNode;
  /** The second reading's own result and next step, in this business's words. */
  insightRows?: InsightRows | null;
  /** Move and Cancel for a call back that is still waiting, when this person may use them. */
  callbackControls?: ReactNode;
}) {
  const lead = verdictLead(detail);
  const aside = outcomeAside(detail, lead.heading);
  const warn = needsAttention(detail);
  const look = useLook();
  const live = isLive(detail);
  // Under the look the chip and the live band already say the call is on.
  const heading = lead.heading ?? (live ? (look ? say("After the call") : say("On the line now")) : detail.status === "completed" ? say("Reading this call") : say("No conversation"));
  const ended = callOutcome(detail);
  const verdict = (
    // The action follows the reason in the DOM, so on a phone it is above the fold and is
    // the first thing a keyboard reaches; from `sm` it is drawn after the summary and the
    // next steps it acts on, where a wide screen has room for all of them.
    <section aria-labelledby="call-verdict" className={`flex flex-col ${look ? "gap-4" : "gap-5"}`}>
      <div>
        <h2
          id="call-verdict"
          // Takes the keyboard when a control it describes has gone (`CallbackControls`).
          tabIndex={-1}
          className={`rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand flex items-center gap-2 text-heading ${warn && !look ? "text-warn" : "text-ink"}`}
        >
          {!look && heading === ended.words && <OutcomeDot kind={ended.kind} />}
          {heading}
        </h2>
        {live && look ? null : (
          <p className="mt-1 max-w-prose text-body text-ink-muted [text-wrap:pretty]">{lead.reason}</p>
        )}
        {aside && (
          <p className="mt-1 text-meta text-ink-muted">
            {sayWith("For your business: {part}", { part: <span className="inline-flex items-center gap-1.5 align-middle font-semibold text-ink">
              {!look && aside === ended.words && heading !== ended.words && <OutcomeDot kind={ended.kind} />}
              {aside}
            </span> })}
          </p>
        )}
      </div>

      <div className={`empty:hidden ${live ? "order-last" : "sm:order-last"}`}>{action}</div>

      <div className="empty:hidden">
        <Summary detail={detail} />
      </div>

      <div className="empty:hidden">
        <NextSteps detail={detail} lead={lead} insightRows={look ? insightRows : null} callbackControls={callbackControls} />
      </div>
    </section>
  );
  return look ? <Panel>{verdict}</Panel> : verdict;
}

/**
 * The summary, in the account's language of notes (founder, 26 Dec 2026, D-1221) while the
 * Conversation opens as spoken. The call-language summary stands in only until ours exists,
 * rather than a blank. Four states
 * the server tells apart (`summary_state`), each said in words — "still writing" is never
 * shown as "there is none", and "there is none" never as a blank.
 */
function Summary({ detail }: { detail: CallDetail }) {
  const look = useLook();
  if (isLive(detail)) {
    return <p className="text-body text-ink-muted">{say("The summary is written when the call ends.")}</p>;
  }
  if (detail.status !== "completed") return null;

  if (detail.summary_state === "pending" && !detail.summary) {
    return (
      <div role="status" aria-live="polite" className="max-w-prose space-y-2">
        <p className="text-body text-ink-muted"><span className="text-shimmer">{say("Writing the summary…")}</span></p>
        <div aria-hidden className="space-y-2">
          <div className="h-4 w-full animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-ink/[0.06] motion-reduce:animate-none" />
        </div>
      </div>
    );
  }
  if (detail.summary_state === "failed" && !detail.summary) {
    return (
      <p className="max-w-prose text-body text-ink-muted">
        {detail.transcript?.length ? say("Could not write a summary. Read the conversation.") : say("Could not write a summary.")}
      </p>
    );
  }
  if (!detail.summary && !detail.summary_local) {
    // A reading can come back with no summary while the turns exist; the chat below then
    // shows what was said, so "nothing was said" would contradict it.
    return (
      <p className="text-body text-ink-muted">
        {detail.transcript?.length
          ? say("No summary for this call. Read the conversation.")
          : say("Nothing was said, so no summary.")}
      </p>
    );
  }

  const showLocal = !detail.summary;
  return (
    <div className={`max-w-prose ${look ? "" : "rounded-md bg-surface-muted px-4 py-3"}`}>
      <p className="text-meta text-ink-muted">{say("Summary")}</p>
      <p
        lang={langAttr(showLocal ? detail.summary_language : detail.notes_language)}
        className="mt-1 text-transcript text-ink [text-wrap:pretty]"
      >
        {showLocal ? detail.summary_local : detail.summary}
      </p>
      {showLocal && <EnglishOnItsWay state={detail.translation_state} />}
    </div>
  );
}

/**
 * Under a summary shown in the call's own language: its English is written after the lead
 * and the call are saved (D-931), so a short line says it is coming, and a quiet one says
 * it did not come. The page refreshes on the call's live note, and the English replaces
 * the summary above when it lands.
 */
function EnglishOnItsWay({ state }: { state: CallDetail["translation_state"] }) {
  if (state === "pending") {
    return (
      <p role="status" aria-live="polite" className="mt-2 text-meta text-ink-muted">
        <span className="text-shimmer">{say("Translating…")}</span>
      </p>
    );
  }
  if (state === "failed") {
    return <p className="mt-2 text-meta text-ink-muted">{say("No English yet.")}</p>;
  }
  return null;
}

/**
 * How the call did and what happens next: the campaign goal's verdict with its reason, the
 * next step with whose move it is, and the call back booked on this call said as what
 * will happen. A stopped call back carries the server's own sentence for why, word for
 * word (a trial account, the do-not-call list, calling hours). When the heading already
 * leads with the goal (`goalLed`), its row keeps only the aim, so the verdict and its reason
 * are not said twice, and the call log's call-back mark moves to the call back's row, the
 * one line here that still says what the list files the call under.
 */
function NextSteps({
  detail,
  lead,
  insightRows,
  callbackControls,
}: {
  detail: CallDetail;
  lead: ReturnType<typeof verdictLead>;
  insightRows: InsightRows | null;
  callbackControls?: ReactNode;
}) {
  const { goalLed, goalSaid } = lead;
  const goal = goalLine(detail.goal);
  const step = nextStepLine(detail);
  const callback = detail.callback ? callbackLine(detail.callback) : null;
  const look = useLook();
  // One "Next step": the reading's date and note stand under the sentence. A call back that is
  // booked has its own row, with its own time.
  const also = insightRows?.step && !(callback && insightRows.step.callBack) ? insightRows.step : null;
  const cameTo = insightRows && insightRows.cameTo !== lead.heading ? insightRows.cameTo : null;
  if (!goal && !step && !callback && !also && !cameTo) return null;
  return (
    <dl className="max-w-2xl divide-y divide-line border-y border-line">
      {goal && (
        <Row term={say("Goal")}>
          {!goalSaid && <span className="block font-semibold">{goal.verdict}</span>}
          {goal.goals.length === 1 ? (
            <span className="block">{goal.goals[0]}</span>
          ) : goal.goals.length > 1 ? (
            <>
              <span className="block">{say("Any of:")}</span>
              <ul className="list-disc pl-5">
                {goal.goals.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </>
          ) : null}
          {goal.reason && !goalLed && <Aside>{goal.reason}</Aside>}
        </Row>
      )}
      {cameTo && insightRows && (
        <Row term={say("Came to")}>
          <ResultChip family={insightRows.family} className="whitespace-normal!">
            {cameTo}
          </ResultChip>
        </Row>
      )}
      {(step || also) && (
        <Row term={say("Next step")}>
          {step?.text}
          {step?.note && <Aside>{step.note}</Aside>}
          {also && (step ? <Aside>{also.text}</Aside> : also.text)}
          {also?.note && <Aside>{also.note}</Aside>}
        </Row>
      )}
      {callback && (
        <Row term={say("Call-back")}>
          <span className={`tabular-nums ${callback.overdue ? "font-semibold text-warn" : ""}`}>
            {goalLed && !look && (
              <span className="mr-1.5 inline-flex align-middle">
                <OutcomeDot kind="call_back" />
              </span>
            )}
            {/* The day and time stay on one line. */}
            {callback.at ? `${callback.words} ${callback.at.replaceAll(" ", "\u00a0")}` : callback.words}
          </span>
          {callback.overdue ? <span className="block font-semibold text-warn">{say("Overdue")}</span> : null}
          {callback.why && <Aside>{callback.why}</Aside>}
          {callback.reason && <Aside>{sayGiven(callback.reason)}</Aside>}
          {callback.nextTry && <Aside>{callback.nextTry}</Aside>}
          {callbackControls}
        </Row>
      )}
    </dl>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  const look = useLook();
  return (
    <div
      className={`grid grid-cols-1 gap-y-0.5 py-3 ${look ? "gap-x-4 first:pt-0 last:pb-0 sm:grid-cols-[5.5rem_minmax(0,1fr)]" : "gap-x-6 sm:grid-cols-[9rem_minmax(0,1fr)]"}`}
    >
      <dt className="text-body text-ink-muted">{term}</dt>
      <dd className="text-body text-ink [text-wrap:pretty]">{children}</dd>
    </div>
  );
}

/**
 * A quieter line under a row's main words. The leading space is for the text, not the
 * look: drawn as a block it starts its own line, but read as text (a screen reader, a copy)
 * "...the app." and "Up to them." ran together as "app.Up to them".
 */
function Aside({ children }: { children: ReactNode }) {
  return (
    <>
      {" "}
      <span className="mt-0.5 block text-meta text-ink-muted [text-wrap:pretty]">{children}</span>
    </>
  );
}
