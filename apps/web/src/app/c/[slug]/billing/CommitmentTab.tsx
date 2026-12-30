"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { UsageMeter } from "@/components/arc/usage-meter";
import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import { WithContactLink } from "@/components/contactUs";
import { PRIMARY_BUTTON, ProblemNotice, RestrictionNote, formatIST, formatINRExact, formatISTDate } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useAnswerCommitment, type Commitment, type MyCommitment } from "@/lib/api/commitment";
import { useOwnAccess } from "@/lib/api/hooks";
import { formatPayableINR } from "@/lib/numberDisplay";
import { say } from "@/lib/words/say";

/** "Clear ₹3.75, Studio ₹5.25". */
export const pricesInOneLine = (commitment: Commitment): string =>
  commitment.voices.map((voice) => `${voice.label} ${formatINRExact(voice.price_inr_per_min)}`).join(", ");

/**
 * THE CLIENT'S COMMITMENT TO A MONTHLY AMOUNT (D-1326): the offer to answer, then the one that runs.
 * The words under the offer and the line that is ticked are the server's, which keeps them with the
 * owner's yes; nothing here rewords them. A client cannot end it here: they contact us.
 */
export function CommitmentTab({
  session,
  commitment,
  onAddCredit,
}: {
  session: Session;
  commitment: MyCommitment;
  onAddCredit: (() => void) | undefined;
}) {
  const current = commitment.current;
  if (!current) return null;
  return commitment.state === "offered" ? (
    <OfferToAnswer session={session} commitment={commitment} offer={current} />
  ) : (
    <Running commitment={commitment} running={current} onAddCredit={onAddCredit} />
  );
}

function OfferToAnswer({ session, commitment, offer }: { session: Session; commitment: MyCommitment; offer: Commitment }) {
  const write = useOwnAccess(session, "org:manage", "answer this offer");
  const answer = useAnswerCommitment(session);
  const feedback = useActionFeedback(answer, { errorDisplay: "inline" });
  const [agreed, setAgreed] = useState(false);
  const saying = answer.variables?.answer;
  const pending = answer.isPending;
  return (
    <Panel as="section">
      <div className="max-w-xl">
        <h2 className="text-heading text-ink">Your offer from WHYB Voice</h2>
        <p className="mt-0.5 text-meta text-ink-muted">Open until {formatISTDate(offer.open_until)}</p>
        <dl className="mt-4 divide-y divide-line border-y border-line text-body">
          <Line name="You add every month">
            <span className="font-semibold">{formatPayableINR(offer.monthly_inr)}</span>
          </Line>
          {offer.voices.map((voice) => (
            <Line key={voice.voice} name={voice.label}>
              {voice.standard_inr_per_min !== voice.price_inr_per_min ? (
                <s className="mr-2 text-ink-muted">
                  <span className="sr-only">Now </span>
                  {formatINRExact(voice.standard_inr_per_min)}
                </s>
              ) : null}
              <span className="font-semibold">{say("{join} a minute", { join: formatINRExact(voice.price_inr_per_min) })}</span>
            </Line>
          ))}
          <Line name="Starts">The day you accept</Line>
        </dl>
        <Words lines={commitment.words} />
        <label className="mt-4 flex items-start gap-2.5 text-body text-ink">
          <input
            type="checkbox"
            checked={agreed}
            disabled={!write.allowed || pending}
            onChange={(event) => setAgreed(event.target.checked)}
            className="mt-[3px] shrink-0 touch:mt-0"
          />
          <span>{commitment.accept_line}</span>
        </label>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <ActionButton
            status={saying === "accept" ? feedback.status : "idle"}
            pendingLabel="Accepting…"
            successLabel="Accepted"
            disabled={!write.allowed || !agreed || (pending && saying !== "accept")}
            onClick={() => feedback.run({ id: offer.id, answer: "accept" })}
          >
            Accept
          </ActionButton>
          <ActionButton
            variant="secondary"
            status={saying === "decline" ? feedback.status : "idle"}
            pendingLabel="Telling us…"
            successLabel="Told us"
            disabled={!write.allowed || (pending && saying !== "decline")}
            onClick={() => feedback.run({ id: offer.id, answer: "decline" })}
          >
            {say("Not now")}
          </ActionButton>
        </div>
        <RestrictionNote reason={write.reason} />
        {answer.error ? (
          <div className="mt-3">
            <ProblemNotice error={answer.error} />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-ink-muted">{name}</dt>
      <dd className="text-right tabular-nums text-ink">{children}</dd>
    </div>
  );
}

function Words({ lines }: { lines: string[] }) {
  return (
    <ul className="mt-4 space-y-1 rounded-lg bg-surface-muted px-4 py-3 text-body text-ink">
      {lines.map((line) => (
        <li key={line}>
          <WithContactLink text={line} />
        </li>
      ))}
    </ul>
  );
}

function Running({
  commitment,
  running,
  onAddCredit,
}: {
  commitment: MyCommitment;
  running: Commitment;
  onAddCredit: (() => void) | undefined;
}) {
  const added = running.added_inr ?? "0";
  const amount = formatPayableINR(running.monthly_inr);
  return (
    <Panel as="section">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-heading text-ink">
            {say("{minutes} a month", { minutes: amount })} <StatusPill tone="ok">Active</StatusPill>
          </h2>
          <p className="mt-1 text-body text-ink-muted">
            {pricesInOneLine(running)} a minute.
            {running.accepted_at
              ? ` Accepted${running.accepted_by_name ? ` by ${running.accepted_by_name}` : ""}, ${formatIST(running.accepted_at, { year: true })}.`
              : ""}
          </p>
        </div>
        {onAddCredit ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onAddCredit}>
            {say("Add credit")}
          </button>
        ) : null}
      </div>
      <UsageMeter
        className="mt-5"
        label="Added this month"
        // The bar's length only; what is read is the server's own figure.
        used={Number(added)}
        limit={Number(running.monthly_inr)}
        usedText={formatPayableINR(added)}
        limitText={amount}
        caption={`${formatPayableINR(added)} of ${amount} added by ${formatISTDate(running.month_last)}`}
        // Reaching the amount is the point, never a warning.
        warnAt={Number.POSITIVE_INFINITY}
      />
      <Words lines={commitment.words} />
    </Panel>
  );
}
