"use client";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { AskUs } from "@/components/askUs/AskUs";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, formatISTDayShort } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { requestFor, useClientRequests, useTakeBackRequest } from "@/lib/api/clientRequests";
import { formatPayableINR } from "@/lib/numberDisplay";
import { say } from "@/lib/words/say";

/**
 * "Talk to us" about a lower price for a monthly amount (D-1326), and what became of the asking. Its
 * own card and not a folded row: it is an offer, and a row says what is set.
 */
export function CommitmentAsk({ session, fromInr }: { session: Session; fromInr: string }) {
  const asked = requestFor(useClientRequests(session).data, "commitment");
  const back = useTakeBackRequest(session);
  const feedback = useActionFeedback(back, { errorDisplay: "inline" });
  if (asked?.status === "open") {
    return (
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-body font-semibold text-ink">{say("We will call you soon")}</h2>
            <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
              Asked on {formatISTDayShort(asked.created_at)}.{asked.note ? ` “${asked.note}”` : ""}
            </p>
          </div>
          <ActionButton
            variant="secondary-sm"
            status={feedback.status}
            pendingLabel="Taking it back…"
            successLabel="Taken back"
            onClick={() => feedback.run(asked.id)}
          >
            {say("Take it back")}
          </ActionButton>
        </div>
        {back.error ? (
          <div className="mt-3">
            <ProblemNotice error={back.error} />
          </div>
        ) : null}
      </Panel>
    );
  }
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-body font-semibold text-ink">
            {say("Spending {amount} or more a month?", { amount: formatPayableINR(fromInr) })}
          </h2>
          <p className="text-meta text-ink-muted">{say("Commit to a monthly amount and pay less for each minute.")}</p>
        </div>
        <AskUs session={session} kind="commitment" look="button">
          {say("Talk to us")}
        </AskUs>
      </div>
    </Panel>
  );
}
